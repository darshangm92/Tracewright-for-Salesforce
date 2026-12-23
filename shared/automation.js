// AUTO-05, AUTO-07, AUTO-09, AUTO-10, owner decisions 13 and 16: pure helpers around generated scripts.
// No DOM, no chrome.*: used by the worker (job), the panel (tab) and the unit tests.
import { LANGUAGE_INFO } from './constants.js';
import { validate, AUTOMATION_SCHEMA, AUTOMATION_RESPONSE_SCHEMA, AUTOMATION_FILE_SCHEMA, AUTOMATION_LOCATOR_SCHEMA } from './schema.js';
import { readableText } from './escaping.js';
import { hasEscapedBreaks, recoverSource, sourceLanguage, ENCODING_LABELS } from './source-recovery.js';
import { findRecordIds, findRecordRefs } from './record-ids.js';
import { recordRefs } from './record-refs.js';
import { unsupportedDependencies } from './dependencies.js';
import { executionReadiness, readinessText } from './execution-readiness.js';
import { traceGaps } from './gap-trace.js';
import { isPlaceholderLocator } from './placeholders.js';
import { findPlaceholderUses, locatorClassLines } from './locator-classes.js';
import { groundLocators, recoverLocator, applyGrounding, groundingSummary, mergeGrounding, clearGroundingFlag, filesUsing, filesNamed, notFromRecording, citationWarning } from './grounding.js';
import { nativeFilename, slugPart, exportFilename } from './exporters/filenames.js';
import { masking } from './dual.js';
import { safeZipPath } from './zip.js';

// ------------------------------------------------------------------ login steps (AUTO-05)

function regexList(list) {
  const out = [];
  for (const src of list || []) {
    try { out.push(new RegExp(src, 'i')); } catch { /* invalid user pattern: skipped */ }
  }
  return out;
}

/** The id from a `#id` selector in the login form config. */
function idOf(sel) {
  const m = /^#([\w-]+)$/.exec(String(sel || '').trim());
  return m ? m[1] : '';
}

/**
 * AUTO-05 Is this recorded event part of a login? True on a login URL (`login.urlPatterns`), or on a login-form path
 * (`login.formPaths`) when the target is one of the standard login form controls (`login.form`).
 * @param {any} event
 * @param {{urlPatterns?:string[], formPaths?:string[], form?:Record<string,string>}} loginCfg sfConfig.login
 */
export function isLoginEvent(event, loginCfg) {
  if (!event || !loginCfg) return false;
  const url = String(event.url || '');
  if (regexList(loginCfg.urlPatterns).some((re) => re.test(url))) return true;
  let path = '';
  try { path = new URL(url).pathname; } catch { return false; }
  if (!regexList(loginCfg.formPaths).some((re) => re.test(path))) return false;
  const ids = new Set(Object.values(loginCfg.form || {}).map(idOf).filter(Boolean));
  const t = event.target;
  return !!t && (ids.has(t.id) || ids.has(t.name));
}

const pageOf = (url) => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return ''; } };

/** AUTO-05 The pages where login steps were recorded (a My Domain root before sign-in). */
function loginPagesOf(events, loginCfg) {
  return new Set(events.filter((e) => e.type !== 'navigate' && isLoginEvent(e, loginCfg)).map((e) => pageOf(e.url)).filter(Boolean));
}

/**
 * Owner decision 159 / decision 17 / AUTO-05 The recording without the page snapshots of login pages, for every request
 * to a model: such a snapshot can hold the username. A login page is a login URL, a page with recorded login steps, or a
 * login form path whose snapshot has a masked field (a form nobody used while recording). The stored recording is not
 * changed; without such a snapshot it is returned as it is.
 */
export function withoutLoginSnapshots(recording, loginCfg) {
  const snaps = (recording && recording.snapshots) || [];
  if (!snaps.length || !loginCfg) return recording;
  const pages = loginPagesOf(recording.events || [], loginCfg);
  const forms = regexList(loginCfg.formPaths);
  const isLogin = (s) => {
    if (isLoginEvent({ url: s.url }, loginCfg) || pages.has(pageOf(s.url))) return true;
    let path = '';
    try { path = new URL(s.url).pathname; } catch { return false; }
    return forms.some((re) => re.test(path)) && (s.fields || []).some((f) => f.value === masking.MASKED);
  };
  const kept = snaps.filter((s) => !isLogin(s));
  return kept.length === snaps.length ? recording : { ...recording, snapshots: kept };
}

/**
 * AUTO-05 Split recorded events into the ones to automate and the login steps the login strategy replaces.
 * Values typed during login (a username) are returned so the code checks can flag them if they leak into code.
 */
export function splitLoginSteps(events, loginCfg) {
  const all = events || [];
  // A navigation to a page where login steps happened is part of the login.
  const loginPages = loginPagesOf(all, loginCfg);
  const kept = [];
  const removed = [];
  for (const e of all) (isLoginEvent(e, loginCfg) || (e.type === 'navigate' && loginPages.has(pageOf(e.url))) ? removed : kept).push(e);
  const typed = removed
    .filter((e) => (e.type === 'change' || e.type === 'select') && !e.masked && e.value && String(e.value).length >= 3)
    .map((e) => String(e.value));
  return { kept, removed, typedValues: [...new Set(typed)] };
}

// ------------------------------------------------------------------ code checks (decision 13)

/** Owner decision 13: patterns the generated code must not contain, even when a reference script uses them. */
export const CODE_CHECKS = [
  {
    id: 'first',
    re: /\.(?:first|last)\b(?!\s*=)|\.(?:First|Last)(?:Async)?\b|\.[nN]th\s*\(/,
    text: 'takes the first, last or n-th match, so the script can act on the wrong element without failing. Remove the .first(), .last() or .nth() part. If more than one element then matches, scope the locator to its dialog, card or row; if the others are hidden, add a visibility filter.',
  },
  {
    id: 'sleep',
    re: /\b(?:waitForTimeout|wait_for_timeout|WaitForTimeoutAsync|sleep|Sleep)\s*\(|\bTask\.Delay\s*\(|(?<![.\w])setTimeout\s*\(/,
    text: 'waits a fixed time. AUTO-01: no fixed sleeps; wait for the outcome (spinner hidden, toast shown).',
  },
  {
    id: 'contains',
    re: /contains\(\s*(?:text\(\)|\.\s*,|string\(\)|normalize-space\(\s*(?:\.|text\(\))?\s*\)\s*,)/,
    text: 'matches text with XPath contains(). Decision 7: exact text with normalize-space(.)= only.',
  },
  {
    id: 'implicit',
    re: /implicitlyWait|implicitly_wait|ImplicitWait|\bimplicit\s*:/,
    text: 'sets an implicit wait. Decision 7: explicit waits only; never mix implicit and explicit waits.',
  },
  {
    id: 'session',
    re: /\/secur\/frontdoor\.jsp\?|[?&]sid=[\w!.]/,
    text: 'contains a session URL. AUTO-05: read SF_FRONTDOOR_URL from the environment.',
  },
  {
    id: 'filepath',
    re: /["'`](?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp)\/|(?:\.{0,2}\/)?path\/to\/)/,
    text: 'contains a file path that is not in the recording. Decision 86: read the path from an environment variable.',
  },
];

const ID_IN_CODE = /#([A-Za-z_][\w-]*)|\[id\s*=\s*\\?["']([^"'\\]+)|@id\s*=\s*\\?["']([^"'\\]+)|By\.(?:id|Id)\s*\(\s*["']([^"']+)|By\.ID\s*,\s*["']([^"']+)/g;

/** Decision 157 The heading of the code check findings, in the panel and in the zip's README.txt. */
export const CODE_CHECK_TITLE = 'Code checks: the scripts were generated, but correct these lines before you run them';
const ISSUE_CODE_MAX = 200;

/**
 * Decision 157 The code check findings as text: file, line, what to change and the code.
 * @param {any} run
 * @param {{markdown?:boolean}} [opts] Markdown puts the code in a code span (a placeholder such as <EMAIL_1> would vanish).
 */
export function codeIssueLines(run, opts = {}) {
  const span = (c) => (!opts.markdown ? c : c.includes('`') ? `\`\` ${c} \`\`` : `\`${c}\``);
  return ((run && run.issues) || []).map((i) => `${i.file} line ${i.line}: ${i.text}${i.code ? ` Code: ${span(i.code)}` : ''}`);
}

/**
 * Owner decision 13 / AUTO-06 / AUTO-05 Check generated code. Returns one issue per offending line, with the code
 * (decision 157) unless the line holds a login value or a session URL.
 * @param {{name:string, content:string}[]} files
 * @param {{unstablePatterns?:string[], loginValues?:string[]}} opts
 * @returns {{file:string, line:number, check:string, text:string, code?:string}[]}
 */
export function codeIssues(files, opts = {}) {
  const unstable = regexList(opts.unstablePatterns);
  const secrets = (opts.loginValues || []).filter(Boolean);
  const issues = [];
  for (const f of files || []) {
    String(f.content || '').split('\n').forEach((line, i) => {
      const code = line.replace(/^\s*(?:\/\/|#(?![\w-])|\*|\/\*).*$/, ''); // whole-line comments are not code
      if (!code.trim()) return;
      const before = issues.length;
      for (const c of CODE_CHECKS) {
        if (c.re.test(code)) issues.push({ file: f.name, line: i + 1, check: c.id, text: c.text });
      }
      for (const m of code.matchAll(ID_IN_CODE)) {
        const id = m.slice(1).find(Boolean);
        if (id && unstable.some((re) => re.test(id))) {
          issues.push({ file: f.name, line: i + 1, check: 'unstable', text: `uses the id "${id}", which matches an unstable pattern (REC-04). Use a stable attribute, role or label.` });
        }
      }
      for (const v of secrets) {
        if (code.includes(v)) issues.push({ file: f.name, line: i + 1, check: 'credential', text: 'contains a value typed on the login page. AUTO-05: credentials come from environment variables only.' });
      }
      const found = issues.slice(before);
      if (found.some((x) => x.check === 'credential' || x.check === 'session')) return;
      const shown = code.trim();
      for (const x of found) x.code = shown.length > ISSUE_CODE_MAX ? `${shown.slice(0, ISSUE_CODE_MAX - 1)}…` : shown;
    });
  }
  return issues;
}

// ------------------------------------------------------------------ gaps as TODO comments (AUTO-07)

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The text after TODO in every TODO comment of the code. */
export function todoComments(content) {
  const out = [];
  for (const m of String(content || '').matchAll(/(?:\/\/|#|\/\*|\*)\s*TODO\b[\s:().-]*([^\n]*)/g)) out.push(m[1].replace(/\*\/\s*$/, '').trim());
  return out;
}

/** Is a gap written as a TODO somewhere in the code? Compared on letters and digits, by the gap's first 40. */
export function gapHasTodo(gap, todos) {
  const g = norm(gap);
  if (!g) return true;
  const head = g.slice(0, 40);
  return todos.some((t) => {
    const n = norm(t);
    return n && (n.includes(head) || (n.length >= 20 && g.includes(n)));
  });
}

/**
 * AUTO-07 Every gap must also be a TODO comment in the code. Gaps the model left out of the code are added as TODO
 * comments at the top of the spec file (or the first file), with a warning.
 * @returns {{files:object[], added:string[]}}
 */
export function ensureGapTodos(files, gaps, language) {
  const todos = files.flatMap((f) => todoComments(f.content));
  const missing = (gaps || []).filter((g) => !gapHasTodo(g, todos));
  if (!missing.length || !files.length) return { files, added: [] };
  const c = (LANGUAGE_INFO[language] || LANGUAGE_INFO.TypeScript).comment;
  const idx = Math.max(0, files.findIndex((f) => f.role === 'spec'));
  const header = [`${c} TODO: gaps reported for this script (added by Tracewright, AUTO-07):`, ...missing.map((g) => `${c} TODO: ${String(g).replace(/\s*\n\s*/g, ' ')}`), ''].join('\n');
  const out = files.map((f, i) => (i === idx ? { ...f, content: header + '\n' + f.content } : f));
  return { files: out, added: missing };
}

// ------------------------------------------------------------------ the A.2 output

/**
 * AUTO-09 Selected case ids that no file mentions. Test names carry the case id: "TC-001" in a title, tc_001 or TC001
 * in a function or method name.
 */
export function missingCases(files, caseIds) {
  const text = (files || []).map((f) => f.content).join('\n');
  return (caseIds || []).filter((id) => {
    const m = /^([A-Za-z]+)-(\d+)$/.exec(id);
    const re = m ? new RegExp(`(?<![A-Za-z0-9])${m[1]}[-_]?${m[2]}(?!\\d)`, 'i') : new RegExp(`\\b${id.replace(/[^\w-]/g, '')}\\b`);
    return !re.test(text);
  });
}

/** Give every file its AUTO-10 native filename, unique within the run. */
function nameFiles(files, framework, language, fallbackName, taken = new Set()) {
  return files.map((f) => {
    let name = nativeFilename(f, framework, language, fallbackName);
    if (taken.has(name)) {
      const dot = name.indexOf('.') > 0 ? name.indexOf('.') : name.length;
      let n = 2;
      while (taken.has(`${name.slice(0, dot)}${language === 'Python' ? '_' : '-'}${n}${name.slice(dot)}`)) n++;
      name = `${name.slice(0, dot)}${language === 'Python' ? '_' : '-'}${n}${name.slice(dot)}`;
    }
    taken.add(name);
    return { ...f, name };
  });
}

const strList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);

/**
 * GRD-01 A locator's cited step numbers: positive integers (a digit string such as "3" counts), each once, in
 * order. An answer without `steps` (written before GRD-01) or with nothing usable gives [], "not cited".
 */
export function citedSteps(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v) {
    const n = typeof x === 'string' && /^\s*\d+\s*$/.test(x) ? Number(x) : x;
    if (Number.isInteger(n) && n >= 1 && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Decision 106: the strategies whose whole locator is `value`, so `name` is optional and says nothing. */
const NAMELESS_STRATEGIES = new Set(['css', 'xpath']);

/**
 * Decisions 82 (1) and 106 The only repair a structured locator gets before validation: an optional `name: null` on a
 * css or xpath locator is the same as no name, so the property is removed. No value is invented, and any other strategy
 * (an unsupported one, or a role, where the name is part of the locator) is returned as it is, the same object; so is
 * an entry without a selector, which no repair makes usable. The result is validated like any other locator. Used by
 * processAutomation() (the extension and the evaluation) and by Fix with AI.
 */
export function normalizeLocator(loc) {
  if (!loc || typeof loc !== 'object' || !NAMELESS_STRATEGIES.has(loc.strategy) || loc.name !== null || typeof loc.value !== 'string' || !loc.value.trim()) return loc;
  const out = { ...loc };
  delete out.name;
  return out;
}

/**
 * Decision 91 The scripts that depend on a rejected locator. `certain`: the entry names the file in `usedIn`, or its
 * value (its name, for a role) is in the code. When an entry says neither, as an empty string does, nothing shows
 * which script needed it, so every script is flagged as one that may.
 * @param {{index:number, id:string, entry:any}[]} rejected the entries as the model gave them
 * @param {{path?:string, name?:string, role?:string, content:string}[]} files
 * @returns {{index:number, id:string, certain:boolean}[][]} one list per file
 */
export function rejectedLocatorUse(rejected, files) {
  const out = files.map(() => []);
  const code = files.filter((f) => f.role !== 'data');
  for (const { index, id, entry } of rejected) {
    const l = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
    const text = l.strategy === 'role' ? l.name : l.value;
    const needles = typeof text === 'string' && text.trim().length > 2 ? [text, text.replace(/"/g, '\\"'), text.replace(/'/g, "\\'")] : [];
    const named = filesNamed({ files: code }, { usedIn: strList(l.usedIn) });
    const users = code.filter((f) => named.includes(f) || needles.some((n) => f.content.includes(n)));
    files.forEach((f, i) => { if ((users.length ? users : code).includes(f)) out[i].push({ index, id, certain: users.length > 0 }); });
  }
  return out;
}

/** Decision 91 One line per flagged script, for the notes, the Markdown file and the archive's README.txt. */
export function rejectedLocatorLines(files) {
  const names = (list) => list.map((r) => `#${r.index}${r.id ? ` ${r.id}` : ''}`).join(', ');
  return (files || []).filter((f) => f.rejectedLocators && f.rejectedLocators.length).map((f) => {
    const [sure, maybe] = [true, false].map((c) => f.rejectedLocators.filter((r) => r.certain === c));
    return `${f.name}: ${[sure.length && `uses rejected locator ${names(sure)}`, maybe.length && `may use rejected locator ${names(maybe)} (the entry does not say where it is used)`].filter(Boolean).join('; ')}`;
  });
}

/**
 * Decision 96 What is known about a file that was escaped twice, for its card, the exports and the checks. The file
 * keeps the model's text. `text` is the recovered copy with the TODO lines Tracewright added above the model's text;
 * it is a candidate that nothing in the extension has parsed.
 */
function recoveryOf(original, content, language) {
  const r = recoverSource(original, language);
  const added = content.endsWith(original) ? content.slice(0, content.length - original.length) : '';
  return { status: r.status, ...(r.encoding ? { encoding: r.encoding } : {}), ...(r.reason ? { reason: r.reason } : {}), ...(r.text != null ? { text: added + r.text } : {}) };
}

/** Decision 96 The text of a file to read and check: the recovered copy, else the plain view of an escaped file. */
export function readableSource(f) {
  return f.recovery && f.recovery.text != null ? f.recovery.text : readableText(f.content, !!f.doubleEscaped);
}

/** Decision 96 One line per file that was escaped twice, for the notes and the exports. */
export function recoveryLines(files) {
  return (files || []).filter((f) => f.doubleEscaped).map((f) => `${f.name}: blocked. Line breaks are written as "\\n", so the file cannot run as the model wrote it. ${f.recovery && f.recovery.text != null ? `A recovered copy is available (${ENCODING_LABELS[f.recovery.encoding]}). No parser has checked it here: read it, and check its syntax before you use it.` : `It could not be recovered safely${f.recovery && f.recovery.reason ? `: ${f.recovery.reason}` : ''}. Generate the scripts again.`}`);
}

/**
 * Decision 97 Note on each file the IDs of records the recording created; a file without any has no `recordIds`.
 * @param {object[]} files
 * @param {string} language the run's language
 * @param {object[]} created from recordIdEvidence()
 * Decision 104: a reference the request gave in place of such an ID is the same fault when code uses it as a value.
 */
export function markRecordIds(files, language, created) {
  const refs = recordRefs(created);
  return files.map(({ recordIds: _old, ...f }) => {
    const args = [readableSource(f), sourceLanguage(f.path || f.name, language)];
    const hits = [...findRecordIds(...args, created, f.role), ...findRecordRefs(...args, refs, f.role)].sort((a, b) => a.line - b.line);
    return hits.length ? { ...f, recordIds: hits } : f;
  });
}

/** Decision 107 Note on each file where code that runs uses a placeholder; a file without any has no `placeholderUses`. */
export function markPlaceholders(files, language) {
  return files.map(({ placeholderUses: _old, ...f }) => {
    const hits = findPlaceholderUses(readableSource(f), sourceLanguage(f.path || f.name, language), f.role);
    return hits.length ? { ...f, placeholderUses: hits } : f;
  });
}

/**
 * AUTO-07 / AUTO-09 / AUTO-10 / decision 13 Validate and normalize the Appendix A.2 output.
 * @param {any} parsed parsed model JSON (or `{files}` salvaged from truncated output)
 * @param {{framework:'playwright'|'selenium', language:string, caseIds:string[], truncated?:boolean,
 *   hasReference?:boolean, unstablePatterns?:string[], loginValues?:string[], fallbackName?:string,
 *   grounding?:ReturnType<typeof import('./grounding.js').groundingEvidence>}} opts `grounding` (GRD-02): the
 *   evidence from the request; without it the run has no grounding result (older callers).
 * Decision 91: the response and each locator are checked apart. `validity.raw` says whether the answer matched the
 * format as the model gave it, `validity.recovered` whether what is left after rejecting single entries does.
 */
export function processAutomation(parsed, opts) {
  const warnings = [];
  const rawErrors = validate(parsed, AUTOMATION_SCHEMA);
  const errs = rawErrors.length ? validate(parsed, AUTOMATION_RESPONSE_SCHEMA) : [];
  const validity = { raw: !rawErrors.length, recovered: false, errors: rawErrors.slice(0, 4) };
  if (errs.length) {
    return { validity, files: [], locators: [], gaps: [], assumptions: [], deviations: [], followsReference: false, issues: [], grounding: null, locatorReport: null, missingCases: opts.caseIds.slice(), warnings: ['The response does not match the script format: ' + errs.slice(0, 3).join('; ')] };
  }
  if (parsed.framework && parsed.framework !== opts.framework) warnings.push(`The response says framework "${parsed.framework}"; ${opts.framework} was requested.`);
  if (parsed.language && parsed.language !== opts.language) warnings.push(`The response says language "${parsed.language}"; ${opts.language} was requested.`);

  let files = [];
  parsed.files.forEach((raw, i) => {
    const f = raw && typeof raw === 'object' ? { path: String(raw.path || '').trim(), role: ['spec', 'page', 'data', 'setup'].includes(raw.role) ? raw.role : 'spec', content: typeof raw.content === 'string' ? raw.content.replace(/\r\n/g, '\n') : '' } : null;
    const e = f ? validate(f, AUTOMATION_FILE_SCHEMA) : ['not an object'];
    if (e.length) warnings.push(`Dropped file #${i + 1}: ${e.slice(0, 2).join('; ')}`);
    else files.push(f);
  });
  // Decision 81: a malformed locator is dropped from the structured list (validation is not loosened), never
  // silently: each one is reported with its schema errors (paths and types only, no values), and the counts are kept.
  // Decision 82 (1): one that is valid once normalizeLocator() has run is recovered: kept, still counted as malformed.
  const rawLocators = parsed.locators || [];
  let locators = [];
  const malformed = [];
  rawLocators.forEach((l, i) => {
    const isObj = l && typeof l === 'object' && !Array.isArray(l);
    const n = isObj ? { ...l, steps: citedSteps(l.steps) } : l;
    const e = isObj ? validate(n, AUTOMATION_LOCATOR_SCHEMA) : [`$: expected object, got ${l === null ? 'null' : Array.isArray(l) ? 'array' : typeof l}`];
    if (!e.length) { locators.push(n); return; }
    const fixed = normalizeLocator(n);
    const recovered = fixed !== n && !validate(fixed, AUTOMATION_LOCATOR_SCHEMA).length;
    if (recovered) locators.push(fixed);
    // Decision 107: a rejected entry that only says the locator is missing is told apart; its value is not stored.
    malformed.push({ index: i + 1, id: isObj && typeof l.id === 'string' ? l.id.slice(0, 24) : '', errors: e.slice(0, 4), recovered, ...(!recovered && isPlaceholderLocator(l) ? { placeholder: true } : {}) });
  });
  const dropped = malformed.filter((m) => !m.recovered);
  validity.recovered = files.length > 0 && !validate({ ...parsed, files, locators }, AUTOMATION_SCHEMA).length;
  if (dropped.length) {
    warnings.push(`${dropped.length} of ${rawLocators.length} structured locator(s) did not match the format and were dropped from the locator list (the code that uses them is kept; grounding and Verify locators cannot check them): ${dropped.map((m) => `#${m.index}${m.id ? ` ${m.id}` : ''}: ${m.errors.join('; ')}`).join(' | ')}.`);
  }
  const locatorReport = { generated: rawLocators.length, accepted: locators.length, malformed: malformed.length, recovered: malformed.length - dropped.length, dropped: dropped.length, problems: malformed };
  let gaps = strList(parsed.gaps);
  const assumptions = strList(parsed.assumptions);
  let deviations = strList(parsed.deviations);
  if (!opts.hasReference && deviations.length) {
    warnings.push('The response listed deviations, but no reference script was given. They were dropped.');
    deviations = [];
  }

  // GRD-02 / decision 72: before the gap TODOs and the code checks, so the TODOs it adds sit above the first use.
  let grounding = null;
  // Decision 87: locators whose quotes were escaped twice are corrected only where the recording confirms the result.
  // The model's own values and their grounding are kept (`escapeRecovery`). Files escaped twice are reported, not
  // changed (decision 96): the extension has no parser that could confirm a correction.
  let escapeRecovery = null;
  const escapedFiles = files.map((f) => (hasEscapedBreaks(f.content, sourceLanguage(f.path, opts.language)) ? f.content : null));
  if (opts.grounding) {
    const fixes = locators.map((l) => recoverLocator(l, opts.grounding));
    if (fixes.some(Boolean)) {
      const pick = ({ value, name, framePath, shadowPath }) => ({ value, ...(name != null ? { name } : {}), ...(framePath ? { framePath } : {}), ...(shadowPath ? { shadowPath } : {}) });
      escapeRecovery = {
        locators: fixes.flatMap((x, i) => (x ? [{ id: locators[i].id || '', fields: x.fields, raw: pick(locators[i]) }] : [])),
        rawGrounding: groundingSummary(groundLocators({ files, locators }, opts.grounding), []),
      };
      locators = locators.map((l, i) => (fixes[i] ? fixes[i].locator : l));
      warnings.push(`${escapeRecovery.locators.length} locator(s) in the locator list had quotes that were escaped twice. They were corrected because the result matches the recording: ${escapeRecovery.locators.map((x) => x.id || '(no id)').join(', ')}.`);
    }
    const items = groundLocators({ files, locators }, opts.grounding);
    const applied = applyGrounding({ files, locators }, items, opts.language);
    files = applied.files;
    gaps = [...gaps, ...applied.gaps.filter((g) => !gaps.includes(g))];
    grounding = groundingSummary(items, applied.gaps);
    // Decision 80: citation issues are a warning of their own, never a gap or TODO.
    const anyCited = (parsed.locators || []).some((l) => l && Array.isArray(l.steps));
    const cw = citationWarning(items, anyCited);
    if (cw) warnings.push(cw);
  }

  // Decision 92: a gap of the recording that neither the answer's gaps nor its TODOs report gets its own TODO. It is not
  // added to `gaps`: those are the model's (decision 78 B).
  const trace = traceGaps(opts.recordingGaps, parsed.gaps ? strList(parsed.gaps) : [], files.flatMap((f) => todoComments(f.recovery ? f.content : readableText(f.content))));
  const lost = trace.filter((t) => !t.reportedAs && !t.todo).map((t) => t.gap);
  const todo = ensureGapTodos(files, [...gaps, ...lost], opts.language);
  files = nameFiles(todo.files, opts.framework, opts.language, opts.fallbackName).map((f, i) => (escapedFiles[i] != null ? { ...f, doubleEscaped: true, recovery: recoveryOf(escapedFiles[i], f.content, sourceLanguage(f.path, opts.language)) } : f));
  // Decision 97: after every line Tracewright adds, so the line numbers are those of the file the user gets.
  const created = (opts.recordIds && opts.recordIds.created) || [];
  files = markRecordIds(files, opts.language, created);
  files = markPlaceholders(files, opts.language);
  // Decision 98: libraries the framework pair does not bring and the reference script does not use.
  const foreign = unsupportedDependencies(files.map((f) => ({ path: f.path, name: f.name, source: readableSource(f), language: sourceLanguage(f.path, opts.language) })), { framework: opts.framework, language: opts.language, reference: opts.reference });
  files = files.map((f, i) => (foreign[i].length ? { ...f, unsupportedDependencies: foreign[i] } : f));
  // Decision 91: a script that needs a rejected locator is flagged; its code is kept as the model wrote it.
  const uses = rejectedLocatorUse(dropped.map((m) => ({ index: m.index, id: m.id, entry: rawLocators[m.index - 1] })), files);
  files = files.map((f, i) => (uses[i].length ? { ...f, rejectedLocators: uses[i] } : f));
  const flagged = rejectedLocatorLines(files);
  if (flagged.length) warnings.push(`Check the locators in these scripts yourself before you run them: ${flagged.join(' | ')}.`);
  const escapedTwice = recoveryLines(files);
  if (escapedTwice.length) warnings.push(escapedTwice.join(' '));
  if (todo.added.length) warnings.push(`${todo.added.length} gap(s) had no TODO comment in the code. They were added at the top of ${files[Math.max(0, files.findIndex((f) => f.role === 'spec'))].name}.`);

  const missing = missingCases(files, opts.caseIds);
  if (opts.truncated) warnings.push('The response was cut off at the output limit. Files that were not complete were dropped.');
  if (!files.length) warnings.push('No complete file in the response.');
  if (missing.length && files.length) warnings.push(`No test was found for ${missing.join(', ')}.`);

  return {
    files,
    locators,
    gaps,
    assumptions,
    deviations,
    followsReference: !!opts.hasReference && parsed.followsReference !== false,
    issues: codeIssues(files, { unstablePatterns: opts.unstablePatterns, loginValues: opts.loginValues }),
    grounding,
    locatorReport,
    validity,
    ...(escapeRecovery ? { escapeRecovery } : {}),
    ...(created.length ? { createdRecords: created } : {}),
    ...(trace.length ? { gapTrace: trace } : {}),
    missingCases: missing,
    warnings,
  };
}

/**
 * AUTO-09 Append a follow-up run ("Generate the remaining cases") to the run it continues: files are added with
 * unique names; lists are merged without duplicates; the missing cases are the follow-up's.
 */
export function mergeRuns(prev, next) {
  const union = (a, b) => [...new Set([...(a || []), ...(b || [])])];
  const taken = new Set(prev.files.map((f) => f.name));
  const added = next.files.map((f) => {
    if (!taken.has(f.name)) { taken.add(f.name); return f; }
    const dot = f.name.indexOf('.') > 0 ? f.name.indexOf('.') : f.name.length;
    const sep = next.language === 'Python' ? '_' : '-';
    let n = 2;
    while (taken.has(`${f.name.slice(0, dot)}${sep}${n}${f.name.slice(dot)}`)) n++;
    const name = `${f.name.slice(0, dot)}${sep}${n}${f.name.slice(dot)}`;
    taken.add(name);
    return { ...f, name };
  });
  return {
    ...next,
    id: prev.id,
    createdAt: prev.createdAt,
    caseIds: union(prev.caseIds, next.caseIds),
    files: [...prev.files, ...added],
    locators: [...(prev.locators || []), ...(next.locators || [])],
    gaps: union(prev.gaps, next.gaps),
    recordingGaps: union(prev.recordingGaps, next.recordingGaps),
    assumptions: union(prev.assumptions, next.assumptions),
    deviations: union(prev.deviations, next.deviations),
    issues: [...(prev.issues || []), ...(next.issues || [])],
    ...(prev.createdRecords || next.createdRecords ? { createdRecords: next.createdRecords || prev.createdRecords } : {}),
    grounding: mergeGrounding(prev.grounding, next.grounding),
    locatorReport: prev.locatorReport && next.locatorReport ? {
      generated: prev.locatorReport.generated + next.locatorReport.generated,
      accepted: prev.locatorReport.accepted + next.locatorReport.accepted,
      malformed: prev.locatorReport.malformed + next.locatorReport.malformed,
      recovered: (prev.locatorReport.recovered || 0) + (next.locatorReport.recovered || 0),
      dropped: prev.locatorReport.dropped + next.locatorReport.dropped,
      problems: [...prev.locatorReport.problems, ...next.locatorReport.problems],
    } : next.locatorReport || prev.locatorReport || null,
    maskMap: next.maskMap && next.maskMap.length >= (prev.maskMap || []).length ? next.maskMap : prev.maskMap,
    // Owner decision 34: an unknown cost stays unknown (null), never zero.
    costUsd: prev.costUsd === null || next.costUsd === null ? null : (prev.costUsd || 0) + (next.costUsd || 0),
    calls: [...(prev.calls || []), ...(next.calls || [])],
    durationMs: (prev.durationMs || 0) + (next.durationMs || 0),
    usage: {
      inputTokens: ((prev.usage && prev.usage.inputTokens) || 0) + ((next.usage && next.usage.inputTokens) || 0),
      outputTokens: ((prev.usage && prev.usage.outputTokens) || 0) + ((next.usage && next.usage.outputTokens) || 0),
      reasoningTokens: ((prev.usage && prev.usage.reasoningTokens) || 0) + ((next.usage && next.usage.reasoningTokens) || 0),
      estimated: !!((prev.usage && prev.usage.estimated) || (next.usage && next.usage.estimated)),
    },
    continuations: (prev.continuations || 0) + 1,
  };
}

// ------------------------------------------------------------------ value mode and exports

/**
 * Owner decision 16: the files as shown and downloaded. "original" restores SEC-02 placeholders such as <EMAIL_1>
 * from the run's local mapping; `<MASKED>` has no original and stays.
 */
export function filesForMode(run, valueMode) {
  if (!run || !run.files) return [];
  if (valueMode !== 'original' || !run.maskMap || !run.maskMap.length) return run.files;
  return run.files.map((f) => ({ ...f, content: masking.unmaskText(f.content, run.maskMap), ...(f.recovery && f.recovery.text != null ? { recovery: { ...f.recovery, text: masking.unmaskText(f.recovery.text, run.maskMap) } } : {}) }));
}

function fence(content) {
  let f = '```';
  while (content.includes(f)) f += '`';
  return f;
}

/** AUTO-10 "All files as .md": one fenced block per file with its path, then gaps, assumptions and deviations. */
export function filesToMarkdown(run, files) {
  const info = LANGUAGE_INFO[run.language] || { fence: '' };
  const out = [`# Automation: ${run.frameworkLabel || run.framework} ${run.language}`, ''];
  if (run.caseIds && run.caseIds.length) out.push(`Cases: ${run.caseIds.join(', ')}`, '');
  for (const f of files) {
    const fe = fence(f.content);
    out.push(`## ${f.path || f.name}`, '', `File: \`${f.name}\` (${f.role})`, '', `${fe}${info.fence}`, f.content.replace(/\n+$/, ''), fe, '');
    // Decision 96: the model's text stays above; the copy is named for what it is.
    const copy = f.recovery && f.recovery.text;
    if (copy != null) out.push(`### Recovered copy of ${f.name} (syntax not checked)`, '', `${fence(copy)}${info.fence}`, copy.replace(/\n+$/, ''), fence(copy), '');
  }
  const section = (title, list) => { if (list && list.length) out.push(`## ${title}`, '', ...list.map((x) => `- ${x}`), ''); };
  const ready = readinessText(executionReadiness(run));
  section(`Validation status. ${ready.headline}`, ready.stages);
  section('Correct before running', ready.blockers);
  section('Still open', ready.unresolved);
  // Decision 158: the headline of an unverified run points to these.
  section(CODE_CHECK_TITLE, codeIssueLines(run, { markdown: true }));
  section('Files escaped twice: blocked', recoveryLines(run.files));
  section('Scripts that depend on a rejected locator', rejectedLocatorLines(run.files));
  section('Not from the recording', notFromRecording(run, { markdown: true }));
  section('Locators by class (diagnostic)', locatorClassLines(run));
  section('Gaps', run.gaps);
  section('Gaps in the recording', run.recordingGaps);
  section('Assumptions', run.assumptions);
  section('Deviations from reference', run.deviations);
  return out.join('\n');
}

/**
 * Phase 6 zip export (decision 48) / AUTO-03 / AUTO-10 / EXP-07: the archive file name,
 * `tracewright-scripts-<framework>-<language>-<YYYYMMDD-HHmm>.zip` (EXP-11).
 */
export function scriptZipName(run, date = new Date()) {
  const lang = String(run.language || '').replace(/#/g, 'sharp');
  return exportFilename('scripts', `${run.framework || 'scripts'}-${lang}`, 'zip', date);
}

/**
 * Phase 6 zip export (decision 48) / AUTO-03 / AUTO-10 / EXP-07: what goes into the script archive. Each file keeps
 * the folder of the path the model gave (cleaned with `safeZipPath`, so nothing lands outside the archive folder)
 * and its native name (AUTO-10). Data files keep exact values (decision 35). The files come from `filesForMode`, so
 * the value mode applies (decision 16). A README.txt lists the files, the value mode, code checks, gaps,
 * assumptions and deviations; it is named TRACEWRIGHT-README.txt when the run has its own README.txt.
 * @param {any} run the automation run
 * @param {{name:string, path?:string, role?:string, content:string}[]} files from `filesForMode(run, valueMode)`
 * @param {{valueMode?:string}} [opts]
 * @returns {{entries:{path:string, data:string}[], readme:string, renamed:string[]}}
 */
export function scriptArchive(run, files, opts = {}) {
  const taken = new Set();
  const renamed = [];
  const entries = files.map((f) => {
    const rawDir = String(f.path || '').replace(/\\/g, '/').split('/').slice(0, -1).join('/');
    const dir = safeZipPath(rawDir);
    const name = safeZipPath(f.name).replace(/\//g, '-') || 'file.txt';
    let path = dir ? `${dir}/${name}` : name;
    if (taken.has(path.toLowerCase())) {
      const dot = path.lastIndexOf('.') > path.lastIndexOf('/') + 1 ? path.lastIndexOf('.') : path.length;
      let n = 2;
      while (taken.has(`${path.slice(0, dot)}-${n}${path.slice(dot)}`.toLowerCase())) n++;
      path = `${path.slice(0, dot)}-${n}${path.slice(dot)}`;
    }
    taken.add(path.toLowerCase());
    if (dir !== rawDir.split('/').filter((s) => s && s !== '.').join('/')) renamed.push(`${f.path} -> ${path}`);
    return { path, data: f.content, role: f.role || 'spec' };
  });
  // Decision 96: a recovered copy goes beside the scripts as plain text, so no test runner picks it up by itself.
  const copies = files.filter((f) => f.recovery && f.recovery.text != null).map((f) => ({ path: `recovered/${entries[files.indexOf(f)].path}.txt`, data: f.recovery.text }));
  const readmeName = taken.has('readme.txt') ? 'TRACEWRIGHT-README.txt' : 'README.txt';
  const original = opts.valueMode === 'original' && run.maskMap && run.maskMap.length;
  const out = [`Tracewright for Salesforce: ${run.frameworkLabel || run.framework} ${run.language} scripts`, ''];
  if (run.caseIds && run.caseIds.length) out.push(`Cases: ${run.caseIds.join(', ')}`);
  if (run.model) out.push(`Model: ${run.model}`);
  out.push(original
    ? 'Values: original values restored on this computer. The model saw placeholders such as <EMAIL_1>. <MASKED> values have no original and stay masked. Share this archive only where those values may go.'
    : 'Values: masked placeholders such as <EMAIL_1>, exactly as the model wrote them. <MASKED> values have no original.', '');
  const section = (title, list, empty) => {
    if (list && list.length) out.push(title, ...list.map((x) => `- ${x}`), '');
    else if (empty) out.push(title, `- ${empty}`, '');
  };
  const ready = readinessText(executionReadiness(run));
  section(`Validation status. ${ready.headline}`, ready.stages);
  section('Correct before running', ready.blockers);
  section('Still open', ready.unresolved);
  section('Files', entries.map((e) => (e.role === 'data'
    ? `${e.path} (test data: values are exact, so a value starting with =, +, - or @ is data; not protected for spreadsheet apps, edit it in a code editor)`
    : `${e.path} (${e.role})`)));
  if (run.structure === 'pom') out.push('Locators in the page classes are marked NOT YET CONFIRMED. Add a dated CONFIRMED note after running each one on your org.', '');
  section('Not covered (generate the remaining cases in Tracewright)', run.missingCases);
  section(CODE_CHECK_TITLE, codeIssueLines(run));
  section('Files escaped twice: blocked', recoveryLines(run.files));
  section('Recovered copies (text files, syntax not checked; the original files are unchanged)', copies.map((c) => c.path));
  section('Scripts that depend on a rejected locator (check the locators in the code first)', rejectedLocatorLines(run.files));
  section('Not from the recording (GRD-02: check these on your org first)', notFromRecording(run));
  section('Locators by class (diagnostic)', locatorClassLines(run));
  section('Gaps (each is also a TODO comment in the code)', run.gaps, 'None reported.');
  section('Gaps in the recording', run.recordingGaps);
  section('Assumptions', run.assumptions);
  section('Deviations from reference', run.deviations);
  section('Folders changed so every file stays inside the archive', renamed);
  const readme = out.join('\n').replace(/\n+$/, '\n');
  return { entries: [...entries.map(({ path, data }) => ({ path, data })), ...copies, { path: readmeName, data: readme }], readme, renamed };
}

/** A name for the run's files when the model gives no usable path: the object or page from the context. */
export function fallbackScriptName(context) {
  const c = context || {};
  return slugPart([c.objectApiName, c.pageType].filter(Boolean).join(' ')) || 'salesforce-flow';
}

// ------------------------------------------------------------------ AUTO-08 Fix with AI

// AUTO-08 filesUsing() lives in grounding.js (GRD-02 places its TODOs with it); re-exported for the callers.
export { filesUsing };

/** AUTO-08 How often the old code text occurs in the files that use the locator. */
export function fixOccurrences(run, loc, oldCode) {
  if (!oldCode) return 0;
  return filesUsing(run, loc).reduce((n, f) => n + (String(f.content).split(oldCode).length - 1), 0);
}

/**
 * AUTO-08 / plan assumption 11 Apply an accepted fix by exact string replacement: every occurrence of the old code
 * text in the files that use the locator. Refused when the text is not found. The structured locator is replaced.
 * @param {any} run automation run
 * @param {{locatorId:string, locator:any, oldCode:string, newCode:string}} fix
 * @param {{unstablePatterns?:string[], loginValues?:string[]}} [checks] for the code checks
 * @returns {{ok:true, run:any, replaced:number}|{ok:false, error:string}}
 */
export function applyLocatorFix(run, fix, checks = {}) {
  const loc = (run.locators || []).find((l) => l.id === fix.locatorId);
  if (!loc) return { ok: false, error: `Locator ${fix.locatorId} is no longer in this run.` };
  const targets = new Set(filesUsing(run, loc).map((f) => f.name));
  let replaced = 0;
  const fixedFiles = run.files.map((f) => {
    if (!targets.has(f.name)) return f;
    const parts = String(f.content).split(fix.oldCode);
    if (parts.length < 2) return f;
    replaced += parts.length - 1;
    return { ...f, content: parts.join(fix.newCode) };
  });
  if (!replaced) return { ok: false, error: 'The code to replace was not found in the files that use this locator, so nothing was changed. Try again.' };
  // GRD-02 / decision 72: the fix was checked on the live page, so its "not in the recording" TODO and gap go.
  const cleared = clearGroundingFlag({ ...run, files: fixedFiles }, fix.locatorId);
  // Decision 96: a recovered copy gets the same fix, and loses the same TODO.
  const goneGaps = (run.gaps || []).filter((g) => !(cleared.gaps || []).includes(g));
  const synced = cleared.files.map((f) => (f.recovery && f.recovery.text != null ? { ...f, recovery: { ...f.recovery, text: (targets.has(f.name) ? f.recovery.text.split(fix.oldCode).join(fix.newCode) : f.recovery.text).split('\n').filter((l) => !goneGaps.some((g) => l.includes(`TODO: ${g}`))).join('\n') } } : f));
  const files = markPlaceholders(markRecordIds(synced, run.language, run.createdRecords), run.language);
  const locators = run.locators.map((l) => (l.id === fix.locatorId ? { ...fix.locator, id: l.id, usedIn: fix.locator.usedIn && fix.locator.usedIn.length ? fix.locator.usedIn : l.usedIn, fixedAt: Date.now() } : l));
  return {
    ok: true,
    replaced,
    run: {
      ...run,
      files,
      locators,
      gaps: cleared.gaps,
      grounding: cleared.grounding,
      issues: codeIssues(files, checks),
      fixes: [...(run.fixes || []), { at: Date.now(), locatorId: fix.locatorId, from: loc, to: fix.locator, oldCode: fix.oldCode, newCode: fix.newCode, replaced }],
    },
  };
}
