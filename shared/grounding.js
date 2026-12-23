// GRD-02 / owner decisions 72 and 78 (C, D, E): is each locator and URL of a generated script from the recording?
// Deterministic and pure: no DOM, no chrome.*, no model call. Used by processAutomation() (the worker and the eval
// harness), the Automation tab and the exports.
//
// A locator is
// - grounded: the same as a recorded candidate of a step (the verifier's comparison, candidateMatches), the form the
//   locator hint wrote for a step (decision 78 C), a recorded observation's selector, text or dialog title, a
//   page-snapshot field's label or API name, or a Salesforce selector from sf-config.js that the prompt supplied;
// - derived: not one of those, but every literal in it (quoted text, attribute values, ids, classes) comes from the
//   recorded data (decision 78 D); the reason names the parts;
// - ungrounded: anything else, or an invented frame or shadow host.
// Decision 80: the verdict comes from the evidence alone. The citation (`steps`, GRD-01) is checked separately and a
// wrong one is a run warning, never a gap or TODO; cited steps only come first when naming the parts of a derived
// locator.
// Every quoted URL in the code must be a recorded URL, a path of one, the origin of one (decision 148), or a URL the
// prompt gave; a URL built from an environment variable is not a literal and is not checked. Decision 148: a role
// locator's role word is compared without case and with the `AriaRole.` prefix of Playwright for .NET.
// Decision 82 (2): a string with "/" between interpolated parts is checked as a URL only when something in the code
// says it is one; a formatted date is not a URL.
import { LANGUAGE_INFO } from './constants.js';
import { masking } from './dual.js';
import { withoutEscapedQuotes } from './escaping.js';
import { locatorHint } from './locator-hints.js';
import { isPlaceholderLocator } from './placeholders.js';
import { RECORD_REF } from './record-refs.js';
import { candidateMatches } from './verify-check.js';

// GRD-03 the hints for manual test cases live in their own module; the evaluation reads both from here.
export { groundCases } from './case-grounding.js';

/** WAI-ARIA role names: structural words in a locator, not recorded data. */
const ARIA_ROLES = new Set(('alert alertdialog application article banner blockquote button caption cell checkbox code '
  + 'columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure '
  + 'form generic grid gridcell group heading img insertion link list listbox listitem log main marquee math menu '
  + 'menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation '
  + 'progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton '
  + 'status strong subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree '
  + 'treegrid treeitem').split(' '));

const q = (s) => `"${s}"`;

/**
 * GRD-02 / decision 148 The ARIA role that a role locator's value names, or '' when it names none. The role word is
 * compared without case, and Playwright for .NET's `AriaRole.` prefix is accepted (`AriaRole.Button` is `button`).
 * Only the role word: an accessible name is always compared exactly.
 */
export function roleWord(value) {
  const w = String(value == null ? '' : value).replace(/^AriaRole\./i, '').toLowerCase();
  return ARIA_ROLES.has(w) ? w : '';
}

// ------------------------------------------------------------------ literals

/**
 * GRD-02 The string literals of a line of code, unescaped, with their positions. Single, double and back quotes;
 * a C# or Python prefix ($, f, @) is not part of the literal.
 * @returns {{value:string, start:number, end:number}[]}
 */
export function codeLiterals(text) {
  const out = [];
  const re = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g;
  for (const m of String(text || '').matchAll(re)) {
    const raw = m[1] ?? m[2] ?? m[3] ?? '';
    out.push({ value: raw.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c)), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/** GRD-02 The literals of a CSS selector: attribute values, ids, classes, and quoted text in pseudo-classes. */
export function cssLiterals(css) {
  const out = [];
  let rest = String(css || '');
  rest = rest.replace(/\[\s*[\w|:-]+\s*[~|^$*]?=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\]\s"']+))\s*[is]?\s*\]/g, (_, a, b, c) => {
    out.push((a ?? b ?? c ?? '').replace(/\\(.)/g, '$1'));
    return ' ';
  });
  rest = rest.replace(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g, (_, a, b) => {
    out.push((a ?? b ?? '').replace(/\\(.)/g, '$1'));
    return ' ';
  });
  for (const m of rest.matchAll(/([#.])((?:\\.|[\w-])+)/g)) out.push(m[2].replace(/\\(.)/g, '$1'));
  return out.filter((s) => s !== '');
}

/** GRD-02 The literals of an XPath expression: its quoted strings. */
export function xpathLiterals(xp) {
  const out = [];
  for (const m of String(xp || '').matchAll(/"([^"]*)"|'([^']*)'/g)) out.push(m[1] ?? m[2]);
  return out.filter((s) => s !== '');
}

/** The literals a locator's value and name are made of (decision 78 D); ARIA role words are structure. */
function locatorLiterals(loc) {
  const v = String(loc.value || '');
  let lits;
  if (loc.strategy === 'css') lits = cssLiterals(v);
  else if (loc.strategy === 'xpath') lits = xpathLiterals(v);
  else if (loc.strategy === 'role') lits = [...(ARIA_ROLES.has(v) ? [] : [v]), ...(loc.name ? [loc.name] : [])];
  else lits = v ? [v] : [];
  return [...new Set(lits.filter((s) => !ARIA_ROLES.has(s)))];
}

// ------------------------------------------------------------------ evidence

/** Recorded strings of one step, each with what it is, for the derived check. Selectors add their literals. */
function stepParts(e, framework, language) {
  const parts = [];
  const add = (text, what) => {
    if (text == null) return;
    const s = String(text).trim();
    // SEC-02 decisions 124 and 131: <MASKED> stands for a value nobody knows; a string that holds it anywhere (a name
    // with the value cut out, a selector around it) is not evidence, so a locator built from it is never grounded.
    if (s && !s.includes(masking.MASKED)) parts.push({ text: s, what });
  };
  const addCss = (css, what) => {
    add(css, what);
    for (const l of cssLiterals(css)) add(l, what);
  };
  const addTarget = (t, what) => {
    if (!t) return;
    for (const c of t.candidates || []) {
      add(c.value, what);
      add(c.name, what);
      if (c.css) addCss(c.css, what);
      if (c.scope) { addCss(c.scope.selector, 'scope'); add(c.scope.name, 'scope'); }
    }
    for (const k of ['accessibleName', 'ariaLabel', 'label', 'name', 'placeholder', 'title', 'text', 'id', 'selectionName', 'role']) add(t[k], k === 'accessibleName' || k === 'ariaLabel' ? 'name' : k);
    for (const v of Object.values(t.testAttributes || {})) add(v, 'test id');
    for (const s of t.shadowPath || []) { addCss(s.host, 'shadow host'); add(s.tag, 'shadow host'); }
  };
  // Row and cell parts first, so a derived reason names them as such (REC-14).
  add(e.rowKey, 'row key');
  add(e.rowLabel, 'row label');
  add(e.rowKeyColumn, 'key column');
  add(e.column, 'column');
  add(e.columnField, 'field');
  add(e.gridName, 'grid');
  addTarget(e.target, 'locator');
  addTarget(e.dropTarget, 'drop target');
  for (const f of e.framePath || []) {
    addCss(f.selector, 'frame');
    add(f.name, 'frame');
    add(f.title, 'frame');
    for (const c of f.candidates || []) { add(c.value, 'frame'); if (c.css) addCss(c.css, 'frame'); }
    for (const s of f.shadowPath || []) { addCss(s.host, 'shadow host'); add(s.tag, 'shadow host'); }
  }
  add(e.value, 'value');
  add(e.expected, 'expected value');
  add(e.text, 'text');
  add(e.title, 'title');
  add(e.field, 'field');
  if (e.selector) addCss(e.selector, 'observation');
  if (e.target && !(e.target.shadowPath || []).some((s) => s.closed)) {
    try {
      const h = locatorHint(e, framework, language);
      for (const line of h ? [h.code, ...h.setup] : []) for (const l of codeLiterals(line)) add(l.value, 'locator hint');
    } catch { /* an unsupported pair has no hint */ }
  }
  return parts;
}

/** String leaves of the Salesforce config that the prompt contains (selectors the prompt supplied). */
function promptSelectors(sfConfig, promptText) {
  const out = new Set();
  const text = String(promptText || '');
  const walk = (v) => {
    if (typeof v === 'string') { if (v.length > 1 && text.includes(v)) out.add(v); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(sfConfig || {});
  return out;
}

/**
 * GRD-02 / decision 78 (E) The evidence a run is checked against, from the automation request: the prompt's numbered
 * steps (step n is `steps[n - 1]`), the snapshot the prompt listed, the prompt text, the Salesforce config and the
 * masking map (the model sees placeholders; the recording holds the values).
 * @param {{steps:object[], snapshot?:object|null, promptText?:string, sfConfig?:any, maskMap?:any[],
 *   framework:string, language:string}} input
 */
export function groundingEvidence(input) {
  const steps = input.steps || [];
  const perStep = steps.map((e) => stepParts(e, input.framework, input.language));
  const fields = ((input.snapshot && input.snapshot.fields) || []).filter((f) => f && (f.label || f.apiName));
  const sel = promptSelectors(input.sfConfig, input.promptText);
  // Decision 157: only a recorded step makes an origin known; the prompt text also holds the test cases a model wrote.
  const stepUrls = new Set(steps.flatMap((e) => [e.url, e.fromUrl, e.frame && e.frame.url]).filter(Boolean).map(String));
  const urls = new Set(stepUrls);
  for (const m of String(input.promptText || '').matchAll(/https?:\/\/[^\s'"`<>)\]]+/g)) urls.add(m[0].replace(/[.,;:]+$/, ''));
  return { steps, perStep, fields, selectors: sel, urls, stepUrls, routes: urlRoutes(urls, input.sfConfig), maskMap: input.maskMap || [], framework: input.framework, language: input.language };
}

// ------------------------------------------------------------------ locators

const unmask = (s, map) => (typeof s === 'string' && map && map.length ? masking.unmaskText(s, map) : s);

function unmaskLocator(loc, map) {
  return {
    ...loc,
    value: unmask(loc.value, map),
    name: unmask(loc.name, map),
    framePath: (loc.framePath || []).map((f) => ({ ...f, selector: unmask(f && f.selector, map) })),
    shadowPath: (loc.shadowPath || []).map((s) => ({ ...s, host: unmask(s && s.host, map) })),
  };
}

/** Is the locator exactly something recorded at this step? Returns the reason or ''. */
function exactAt(loc, e, parts) {
  // Decision 131: a recorded candidate that holds <MASKED> is no evidence either.
  const holdsMask = (c) => [c.value, c.name, c.css, c.scope && c.scope.name, c.scope && c.scope.selector].some((x) => x != null && String(x).includes(masking.MASKED));
  const cands = [...((e.target && e.target.candidates) || []), ...((e.dropTarget && e.dropTarget.candidates) || [])].filter((c) => !holdsMask(c));
  for (const c of cands) {
    if (loc.strategy === 'role' ? (c.strategy === 'role' && (c.role === loc.value || c.value === loc.value) && (c.name || '') === (loc.name || '')) : candidateMatches(c, loc)) {
      return 'same as a recorded locator';
    }
  }
  if (loc.strategy === 'css' || loc.strategy === 'xpath') {
    if (parts.some((p) => p.what === 'locator hint' && p.text === loc.value)) return 'same as the locator given for the step';
  }
  if (e.type === 'observe') {
    if (loc.strategy === 'css' && e.selector && e.selector === loc.value) return 'the recorded observation\'s selector';
    if (loc.strategy === 'text' && e.text && e.text === loc.value) return 'the recorded observation\'s text';
    if (loc.strategy === 'role' && loc.value === 'dialog' && e.title && e.title === loc.name) return 'the recorded dialog';
  }
  return '';
}

function exactOther(loc, ev) {
  if (ev.selectors.has(loc.value) && (loc.strategy === 'css' || loc.strategy === 'xpath')) return 'a Salesforce selector the prompt gave';
  for (const f of ev.fields) {
    if (f.label && ((['label', 'text', 'placeholder'].includes(loc.strategy) && loc.value === f.label) || (loc.strategy === 'role' && loc.name === f.label))) return `the page field "${f.label}"`;
    if (f.apiName && loc.value === f.apiName) return `the API name of page field "${f.label || f.apiName}"`;
  }
  return '';
}

/**
 * The recorded part (with the step it comes from) holding a literal; cited steps first. `kinds` limits the search to
 * parts of those kinds (frames, shadow hosts), so they never match the snapshot or the prompt.
 */
function findPart(text, ev, order, kinds) {
  for (const n of order) {
    const p = ev.perStep[n - 1].find((x) => x.text === text && (!kinds || kinds.includes(x.what)));
    if (p) return { ...p, step: n };
  }
  if (kinds) return null;
  for (const f of ev.fields) {
    if (f.label === text) return { text, what: 'page field' };
    if (f.apiName === text) return { text, what: 'field API name' };
  }
  for (const s of ev.selectors) if (s === text || cssLiterals(s).includes(text)) return { text, what: 'prompt selector' };
  return null;
}

/** Decision 78 (D): every frame selector and shadow host must be recorded. Returns the problem or ''. */
function contextProblem(loc, ev, order) {
  for (const f of loc.framePath || []) {
    const sel = String((f && f.selector) || '').trim();
    if (!sel) continue;
    if (findPart(sel, ev, order, ['frame', 'locator hint'])) continue;
    const lits = cssLiterals(sel);
    if (lits.length && lits.every((l) => findPart(l, ev, order, ['frame']))) continue;
    return `the frame ${sel} is not in the recording`;
  }
  for (const s of loc.shadowPath || []) {
    const host = String((s && s.host) || '').trim();
    if (!host) continue;
    if (findPart(host, ev, order, ['shadow host', 'locator hint'])) continue;
    return `the shadow host ${host} is not in the recording`;
  }
  return '';
}

const partName = (p) => `${p.what} ${q(p.text)}${p.step ? ` (step ${p.step})` : ''}`;

/**
 * Decision 80 How the answer's citation compares with the steps that actually hold the evidence. Judged apart from
 * the verdict: `nonexistent` (a cited step is not in the prompt), `missing` (no step cited, the evidence is at a
 * step), `incorrect` (a cited step does not hold the evidence), `ok`; null for an ungrounded locator, whose
 * citation cannot be checked against evidence that does not exist.
 */
function citationStatus(verdict, cited, invalid, matched) {
  if (invalid.length) return 'nonexistent';
  if (verdict === 'ungrounded') return null;
  if (!matched.length) return 'ok'; // snapshot field or prompt selector: no step to cite
  if (!cited.length) return 'missing';
  return cited.every((n) => matched.includes(n)) ? 'ok' : 'incorrect';
}

/**
 * GRD-02 / decision 80 Verdict for one structured locator, from the evidence alone, and a separate citation check.
 * `steps` stays the citation as the answer gave it; `matchedSteps` are the steps whose recorded data the locator
 * comes from.
 * @returns {{id:string, kind:'locator', verdict:'grounded'|'derived'|'ungrounded', reason:string, steps:number[],
 *   matchedSteps:number[], citation:'ok'|'missing'|'incorrect'|'nonexistent'|null, value:string, name?:string,
 *   strategy:string}}
 */
export function groundLocator(loc, ev) {
  const raw = loc || {};
  const L = unmaskLocator(raw, ev.maskMap);
  // Decision 148: the role word as the recording writes it (lower case, no `AriaRole.`); the name is not touched.
  if (L.strategy === 'role' && roleWord(L.value)) L.value = roleWord(L.value);
  const cited = Array.isArray(raw.steps) ? raw.steps : [];
  const base = { id: raw.id || '', kind: 'locator', steps: cited, strategy: raw.strategy, value: raw.value, ...(raw.name ? { name: raw.name } : {}) };
  const count = ev.steps.length;
  const invalid = cited.filter((n) => !Number.isInteger(n) || n < 1 || n > count);
  const valid = cited.filter((n) => !invalid.includes(n));
  const others = [];
  for (let n = 1; n <= count; n++) if (!valid.includes(n)) others.push(n);
  const order = [...valid, ...others];
  const done = (verdict, reason, matched = []) => ({ ...base, verdict, reason, matchedSteps: matched, citation: citationStatus(verdict, cited, invalid, matched), ...(invalid.length ? { nonexistentSteps: invalid } : {}) });

  const ctx = contextProblem(L, ev, order);
  if (ctx) return done('ungrounded', `Not from the recording: ${ctx}.`);
  // Exact evidence at any step, in step order; the reason names the first.
  const exact = [];
  let why = '';
  for (let n = 1; n <= count; n++) {
    const w = exactAt(L, ev.steps[n - 1], ev.perStep[n - 1]);
    if (w) { exact.push(n); why = why || w; }
  }
  if (exact.length) return done('grounded', `Step${exact.length > 1 ? 's' : ''} ${exact.join(', ')}: ${why}.`, exact);
  const other = exactOther(L, ev);
  if (other) return done('grounded', `From ${other}.`);
  // Decision 107: a note that the locator is missing is no evidence, whatever recorded words it contains.
  if (isPlaceholderLocator(L)) return done('ungrounded', 'A placeholder: the answer says that this locator is missing.');
  const lits = locatorLiterals(L);
  const found = lits.map((l) => findPart(l, ev, order));
  if (lits.length && found.every(Boolean)) {
    const matched = [...new Set(found.map((p) => p.step).filter(Boolean))].sort((a, b) => a - b);
    return done('derived', `Built from recorded parts: ${found.map(partName).join(', ')}.`, matched);
  }
  const missing = lits.filter((_, i) => !found[i]);
  return done('ungrounded', missing.length ? `Not in the recording: ${missing.map(q).join(', ')}.` : 'Not in the recording: the value has no text, attribute value or id from a recorded step.');
}

/**
 * Decision 87 A locator whose quotes were escaped twice, corrected only where the recording confirms it: a frame or
 * shadow host must become a recorded one, and a value or name must turn an ungrounded locator into a grounded or
 * derived one. Every field is checked by itself; one that is not confirmed stays as the model wrote it.
 * @returns {{locator:object, fields:string[]}|null} null when nothing was confirmed
 */
export function recoverLocator(loc, ev) {
  if (!loc || typeof loc !== 'object') return null;
  const order = ev.steps.map((_, i) => i + 1);
  const recorded = (ctx) => !contextProblem(unmaskLocator(ctx, ev.maskMap), ev, order);
  const fields = [];
  const out = { ...loc };
  for (const [key, prop] of [['framePath', 'selector'], ['shadowPath', 'host']]) {
    if (!Array.isArray(loc[key])) continue;
    out[key] = loc[key].map((x) => {
      const fixed = withoutEscapedQuotes(x && x[prop]);
      if (fixed == null || recorded({ [key]: [x] }) || !recorded({ [key]: [{ ...x, [prop]: fixed }] })) return x;
      if (!fields.includes(key)) fields.push(key);
      return { ...x, [prop]: fixed };
    });
  }
  for (const key of ['value', 'name']) {
    const fixed = withoutEscapedQuotes(loc[key]);
    if (fixed == null || groundLocator(out, ev).verdict !== 'ungrounded') continue;
    if (groundLocator({ ...out, [key]: fixed }, ev).verdict === 'ungrounded') continue;
    out[key] = fixed;
    fields.push(key);
  }
  return fields.length ? { locator: out, fields } : null;
}

/**
 * Decision 80 The run warning for citation issues, or '' when every citation is right. An answer that cites no step
 * at all (written before GRD-01, or a model that ignores the rule) gets one short line instead of a list.
 * @param {ReturnType<typeof groundLocator>[]} items
 * @param {boolean} anyCited whether any locator of the answer had a `steps` array
 */
export function citationWarning(items, anyCited) {
  const bad = items.filter((i) => i.kind === 'locator' && i.citation && i.citation !== 'ok');
  if (!bad.length) return '';
  if (!anyCited) return 'The answer cites no recorded steps for its locators (GRD-01). Grounding was checked against the whole recording; the locators themselves are not affected.';
  const at = (i) => (i.matchedSteps.length ? `found at step ${i.matchedSteps.join(', ')}` : 'not found at any step');
  const one = (i) => {
    const id = i.id || '(no id)';
    if (i.citation === 'missing') return `${id} cites no step, ${at(i)}`;
    if (i.citation === 'nonexistent') return `${id} cites step ${(i.nonexistentSteps || []).join(', ')}, which does not exist; ${at(i)}`;
    return `${id} cites step ${i.steps.join(', ')}, ${at(i)}`;
  };
  return `Step citations that do not match the recording (decision 80: the locators are judged on the evidence, not on the citation): ${bad.map(one).join('; ')}.`;
}

// ------------------------------------------------------------------ URLs

const COMMENT_LINE = /^\s*(?:\/\/|#(?![\w-])|\*|\/\*)/;
const NAV_CALL = /(?:^|\.)(?:goto|gotoAsync|goToUrl|goToUrlAsync|navigateTo|window\.open)$/i;
const NAV_GET = /(?:driver|browser|page|navigate|navigation|request)\w*(?:\(\))?\.(?:get|to)$/i;
const MATCH_CALL = /(?:contains|match(?:es)?|regexp?)$/i;
const URL_WORDS = new Set(['url', 'uri', 'href', 'host', 'hostname', 'origin', 'domain', 'endpoint']);
const BASE_WORDS = new Set(['base', 'instance', 'site', 'server', 'org', 'lightning', 'salesforce', 'sf']);

/** Does a variable or function name say "URL"? Any URL word, or a base word at the end (BASE_URL, loginUrl, base). */
function urlName(name) {
  const words = (String(name || '').match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) || []).map((w) => w.toLowerCase());
  return words.some((w) => URL_WORDS.has(w)) || BASE_WORDS.has(words[words.length - 1]);
}

/** The names of the calls still open at the end of a piece of code, strings skipped: `page.goto(a + ` gives page.goto. */
export function openCalls(code) {
  let text = '';
  let at = 0;
  for (const l of codeLiterals(code)) { text += code.slice(at, l.start) + ' '.repeat(l.end - l.start); at = l.end; }
  text += code.slice(at);
  const open = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') open.push((/[\w$.]+(?:\(\)[\w$.]+)*$/.exec(text.slice(0, i)) || [''])[0]);
    else if (text[i] === ')') open.pop();
  }
  return open.filter(Boolean);
}

/**
 * Decision 82 (2) Does the code say that a string built from parts is a URL? One of: it is an argument of a
 * navigation or URL call; it is stored in a variable with a URL name, or in one that a navigation call takes; the
 * part before the path has a URL name or was set from one; the path starts with a route of the recorded pages or of
 * sf-config.js (`/lightning`, `/apex`). Without any of these it is ordinary text, such as a formatted date.
 * A plain quoted path (`joined` false) counts only as the argument of a navigation call or stored in a URL property.
 * @param {{joined:boolean, base:string, path:string, before:string, content:string, routes:Set<string>}} x
 */
function isUrlExpression({ joined, base, path, before, content, routes }) {
  const calls = openCalls(before);
  const nav = (c) => NAV_CALL.test(c) || NAV_GET.test(c) || (/\.(?:get|to)$/.test(c) && /\/[A-Za-z]/.test(path));
  if (calls.some(nav)) return true;
  if (!joined) return /Url\s*=\s*$/.test(before);
  if (routes.has((/^\/([\w-]+)(?=[/?#]|$)/.exec(path) || [])[1])) return true;
  // toHaveURL(...), urlToBe(...); a call that matches part of a URL (urlContains, RegExp) says nothing about a whole one.
  if (!calls.some((c) => MATCH_CALL.test(c)) && calls.some((c) => urlName(c.split('.').pop()))) return true;
  const names = (String(base || '').match(/[A-Za-z_$][\w$]*/g) || []);
  if (names.some(urlName)) return true;
  const word = (n) => n.replace(/\$/g, '\\$&');
  if (names.length === 1 && new RegExp(`(?:^|[^\\w$.])${word(names[0])}\\s*(?::\\s*\\w+\\s*)?=[^=\\n]*(?:https?://|\\w*_?URL\\b)`, 'm').test(content)) return true;
  const target = (/([A-Za-z_$][\w$]*)\s*(?::\s*\w+\s*)?[:=]\s*(?:[\w$.]+\s*\+\s*)?[$f@]*$/.exec(before) || [])[1];
  if (!target) return false;
  if (urlName(target)) return true;
  return [...content.matchAll(new RegExp(`([\\w$.]+(?:\\(\\)[\\w$.]+)*)\\(\\s*(?:[\\w$]+\\.)?${word(target)}\\b`, 'g'))].some((m) => NAV_CALL.test(m[1]) || NAV_GET.test(m[1]));
}

/** The first path segments of the recorded URLs and of the sf-config.js URL patterns. */
function urlRoutes(urls, sfConfig) {
  const first = (p) => (/^\^?\/([\w-]+)/.exec(String(p || '')) || [])[1];
  const out = new Set([...recordedPaths(urls).map(first), ...((sfConfig && sfConfig.urlPatterns) || []).map((p) => first(p && p.pattern))]);
  out.delete(undefined);
  return out;
}

/**
 * A path literal with what is joined to it by `+` on the same line: `'/r/' + id + '/edit'` is `/r/${id}/edit`. `open`:
 * the expression ends in a variable or in something not read, so only the start of the path is known.
 */
function joinedPath(path, after) {
  let rest = after;
  let open = false;
  for (;;) {
    const plus = /^\s*\+\s*/.exec(rest);
    if (!plus) break;
    rest = rest.slice(plus[0].length);
    const lit = codeLiterals(rest)[0];
    if (lit && /^[$f@]?$/.test(rest.slice(0, lit.start))) { path += lit.value; rest = rest.slice(lit.end); open = false; continue; }
    const part = /^[\w$.]+(?:\([^()]*\))?/.exec(rest);
    open = true;
    if (!part) return { path, open };
    path += `\${${part[0]}}`;
    rest = rest.slice(part[0].length);
  }
  return { path: open ? path.replace(/\$\{[^}]*\}$/, '') : path, open };
}

// Decision 148 (item 2): a record reference (`<NEW_OPPORTUNITY_ID_1>`, decision 104) stands for one path segment, like
// an interpolated part. It is reported once, by the decision 104 check, and never again as a URL not in the recording.
const ONE_REF = new RegExp(RECORD_REF.source);
const SEGMENT_PART = new RegExp(`\\$\\{[^}]*\\}|\\{[^}]*\\}|%s|${RECORD_REF.source}`);
// A URL in a string; it reads on through a reference written with angle brackets (decision 148, item 2).
const URL_IN_TEXT = /https?:\/\/(?:<NEW_[A-Z0-9_]+_ID_\d+>|[^\s'"`<>])+/g;

function pathPattern(path) {
  const parts = path.split(SEGMENT_PART);
  return parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/?#]+');
}

function recordedPaths(urls) {
  const out = [];
  for (const u of urls) {
    try {
      const x = new URL(u);
      out.push(x.pathname + x.search, x.pathname);
    } catch { /* not a URL */ }
  }
  return out;
}

/** GRD-02 / decisions 148 and 157 The scheme and host (with port) of every URL of a recorded step. */
function recordedOrigins(urls) {
  const out = new Set();
  for (const u of urls) {
    try {
      const o = new URL(u).origin;
      if (o && o !== 'null') out.add(o);
    } catch { /* not a URL */ }
  }
  return out;
}

/**
 * GRD-02 / decision 148 Is the URL only the origin of a recorded URL (a base URL such as `http://localhost:4310`, with
 * or without the final "/")? Another scheme, host or port is not; anything after the origin is checked as before.
 */
function originOnly(u, origins) {
  if (!/^https?:\/\/[^/?#]+\/?$/i.test(u)) return false;
  try {
    return origins.has(new URL(u).origin);
  } catch { return false; }
}

/**
 * GRD-02 Quoted URLs in the code that are not recorded: absolute URLs, and paths that are appended to a base (a
 * template or format placeholder, `+`, or the argument of a navigation call). A path counts when it is the path of a
 * recorded URL; `${id}`-style parts match one path segment. Decision 82 (2): a string built from parts counts only
 * when the code says it is a URL (isUrlExpression).
 * @returns {{id:string, kind:'url', verdict:'ungrounded', reason:string, value:string, file:string, line:number}[]}
 */
export function groundUrls(files, ev) {
  const out = [];
  const seen = new Set();
  const paths = recordedPaths(ev.urls);
  const origins = recordedOrigins(ev.stepUrls);
  const urlKnown = (u) => {
    const v = unmask(u, ev.maskMap);
    if (ev.urls.has(v) || ev.urls.has(v.replace(/\/$/, '')) || ev.urls.has(`${v}/`) || originOnly(v, origins)) return true;
    // Decision 148 (item 2): a reference the masking map did not turn back into its ID stands for one path segment;
    // the rest of the URL must still be recorded.
    if (!ONE_REF.test(v)) return false;
    const re = new RegExp(`^${pathPattern(v)}/?$`);
    return [...ev.urls].some((r) => re.test(r));
  };
  for (const f of files || []) {
    const content = String(f.content || '');
    const lines = content.split('\n');
    lines.forEach((line, i) => {
      if (COMMENT_LINE.test(line)) return;
      for (const lit of codeLiterals(line)) {
        const v = lit.value;
        const found = [];
        for (const m of v.matchAll(URL_IN_TEXT)) {
          const u = m[0].replace(/[.,;:)]+$/, '');
          if (!/\$\{|\{[^}]*\}|%s/.test(u) && !urlKnown(u)) found.push(u);
        }
        if (!/^https?:/.test(v)) {
          const interp = /^(?:\$\{([^}]*)\}|\{([^}]*)\}|%s)(\/[^\s]*)$/.exec(v);
          let before = line.slice(0, lit.start).replace(/[$f@]$/, '');
          // An argument or operand on its own line: the call or assignment is on the lines above.
          for (let k = i - 1; k >= 0 && k >= i - 3 && /^\s*(?:\+\s*)?$/.test(before); k--) before = `${lines[k].trimEnd()} ${before.trim()}`;
          const after = line.slice(lit.end);
          const plus = /([\w$.()\[\]'"]+)\s*\+\s*$/.exec(before);
          // `+ id + '/view'` after an earlier path: the whole expression was checked at its first part.
          const continues = plus && /["'`][^"'`]*\/[^"'`]*["'`]\s*\+\s*[^"'`+]+\+\s*$/.test(before);
          const start = continues ? null : interp ? interp[3] : (/^\/[\w-]/.test(v) && !/\s/.test(v) ? v : null);
          const { path, open } = start ? joinedPath(start, after) : { path: '', open: false };
          const joined = !!(interp || plus || /^\s*\+/.test(after));
          if (path && isUrlExpression({ joined, base: interp ? interp[1] || interp[2] : plus ? plus[1] : '', path, before, content, routes: ev.routes })) {
            const re = new RegExp(`^${pathPattern(unmask(path, ev.maskMap))}${open ? '' : '/?$'}`);
            if (!paths.some((p) => re.test(p))) found.push(path);
          }
        }
        for (const u of found) {
          if (seen.has(u)) continue;
          seen.add(u);
          out.push({ id: `U${out.length + 1}`, kind: 'url', verdict: 'ungrounded', reason: 'Not a recorded URL, a path of one, or a URL the prompt gave.', value: u, file: f.path || f.name || '', line: i + 1 });
        }
      }
    });
  }
  return out;
}

// ------------------------------------------------------------------ the run

/** AUTO-08 The files a structured locator is used in (all files when `usedIn` matches none). */
export function filesUsing(run, loc) {
  const hit = filesNamed(run, loc);
  return hit.length ? hit : run.files || [];
}

/** AUTO-08 / decision 91 Only the files the locator's `usedIn` names; none when it names none of them. */
export function filesNamed(run, loc) {
  const used = ((loc && loc.usedIn) || []).map((u) => String(u).replace(/\.[a-z]+$/i, '')).filter(Boolean);
  return (run.files || []).filter((f) => used.some((u) => String(f.path || '').includes(u) || String(f.name || '').includes(u.split('/').pop())));
}

/**
 * GRD-02 Verdicts for every structured locator and every quoted URL of a run.
 * @param {{files:object[], locators:object[]}} run
 * @param {ReturnType<typeof groundingEvidence>} ev
 */
export function groundLocators(run, ev) {
  return [...(run.locators || []).map((l) => groundLocator(l, ev)), ...groundUrls(run.files, ev)];
}

/** Decision 72 The gap sentence for an ungrounded item. */
export function groundingGap(item) {
  if (item.kind === 'url') return `URL is not in the recording: ${item.value}`;
  const shown = item.strategy === 'role' ? `role ${item.value}${item.name ? ` named "${item.name}"` : ''}` : String(item.value);
  return `Locator ${item.id || '(no id)'} is not in the recording: ${shown}`;
}

/** The code line where an ungrounded item is first used: {file index, line index} or null. */
function firstUse(files, item, run) {
  const scan = (list) => {
    const needles = item.kind === 'url'
      ? [item.value]
      : item.strategy === 'role' && item.name ? [item.name] : [String(item.value), String(item.value).replace(/"/g, '\\"'), String(item.value).replace(/'/g, "\\'")];
    for (const f of list) {
      const fi = files.indexOf(f);
      const lines = String(f.content).split('\n');
      const li = lines.findIndex((l) => !COMMENT_LINE.test(l) && needles.some((n) => n && l.includes(n)));
      if (li >= 0) return { fi, li };
    }
    return null;
  };
  if (item.kind === 'url') {
    const fi = files.findIndex((f) => (f.path || f.name) === item.file);
    return fi >= 0 && item.line ? { fi, li: item.line - 1 } : scan(files);
  }
  return scan(filesUsing({ files }, (run.locators || []).find((l) => l.id === item.id))) || scan(files);
}

/**
 * Decision 72 Keep the code; add a gap and a TODO comment above the first use of each ungrounded locator or URL.
 * A gap whose TODO cannot be placed is left to ensureGapTodos(), which adds it at the top of the spec file.
 * @returns {{files:object[], gaps:string[]}}
 */
export function applyGrounding(run, items, language) {
  const c = (LANGUAGE_INFO[language] || LANGUAGE_INFO.TypeScript).comment;
  const files = (run.files || []).map((f) => ({ ...f }));
  const inserts = [];
  const gaps = [];
  for (const it of items.filter((x) => x.verdict === 'ungrounded')) {
    const gap = groundingGap(it);
    gaps.push(gap);
    const at = firstUse(files, it, run);
    if (at) inserts.push({ ...at, gap });
  }
  inserts.sort((a, b) => b.fi - a.fi || b.li - a.li);
  for (const ins of inserts) {
    const lines = files[ins.fi].content.split('\n');
    const indent = /^\s*/.exec(lines[ins.li])[0];
    lines.splice(ins.li, 0, `${indent}${c} TODO: ${ins.gap}`);
    files[ins.fi] = { ...files[ins.fi], content: lines.join('\n') };
  }
  return { files, gaps };
}

/**
 * Decision 80 Citation counts over the locators whose citation could be checked (grounded and derived, plus any that
 * cite a step that does not exist). `accuracy` is ok / checked, null when nothing was checked.
 */
export function citationCounts(locs) {
  const checked = locs.filter((i) => i.citation);
  const n = (c) => checked.filter((i) => i.citation === c).length;
  return { checked: checked.length, ok: n('ok'), missing: n('missing'), incorrect: n('incorrect'), nonexistent: n('nonexistent'), accuracy: checked.length ? n('ok') / checked.length : null };
}

/** GRD-02 What is stored with a run: the counts, every verdict, and the gaps decision 72 added. */
export function groundingSummary(items, gaps) {
  const locs = items.filter((i) => i.kind === 'locator');
  const urls = items.filter((i) => i.kind === 'url');
  const n = (v) => locs.filter((i) => i.verdict === v).length;
  return {
    // Decision 81: zero checked locators is "not measured", never a perfect score.
    measured: locs.length > 0,
    total: locs.length,
    grounded: n('grounded'),
    derived: n('derived'),
    ungrounded: n('ungrounded'),
    urlsUngrounded: urls.length,
    fixed: items.filter((i) => i.fixedAt).length,
    citations: citationCounts(locs),
    items,
    gaps,
  };
}

/**
 * GRD-02 / AUTO-09 The grounding of a follow-up run appended to the run it continues. Item ids stay as the model
 * gave them (each run numbers its own locators).
 */
export function mergeGrounding(a, b) {
  if (!a && !b) return null;
  if (!a || !b) return a || b;
  return groundingSummary([...(a.items || []), ...(b.items || [])], [...new Set([...(a.gaps || []), ...(b.gaps || [])])]);
}

/**
 * GRD-02 / AUTO-08 A fixed locator was checked on the live page: its decision 72 TODO comment and gap are removed and
 * its verdict is marked fixed.
 * @returns {{files:object[], gaps:string[], grounding:any}}
 */
export function clearGroundingFlag(run, locatorId) {
  const g = run.grounding;
  const item = g && (g.items || []).find((i) => i.kind === 'locator' && i.id === locatorId && i.verdict === 'ungrounded' && !i.fixedAt);
  if (!item) return { files: run.files, gaps: run.gaps, grounding: g };
  const gap = groundingGap(item);
  const files = (run.files || []).map((f) => {
    const lines = String(f.content).split('\n');
    const kept = lines.filter((l) => !(COMMENT_LINE.test(l) && l.includes(`TODO: ${gap}`)));
    return kept.length === lines.length ? f : { ...f, content: kept.join('\n') };
  });
  const items = g.items.map((i) => (i === item ? { ...i, fixedAt: Date.now() } : i));
  return {
    files,
    gaps: (run.gaps || []).filter((x) => x !== gap),
    grounding: groundingSummary(items, (g.gaps || []).filter((x) => x !== gap)),
  };
}

/**
 * GRD-02 The "Not from the recording" lines of the Markdown export and the zip README: every ungrounded locator and
 * URL with its reason; a fixed locator says it was checked on the page. Empty for runs without grounding.
 * @param {{markdown?:boolean}} [opts] Markdown wraps the values in code spans.
 */
export function notFromRecording(run, opts = {}) {
  const g = run && run.grounding;
  if (!g || !g.items) return [];
  const code = (v) => (opts.markdown ? `\`${String(v).replace(/`/g, "'")}\`` : String(v));
  return g.items.filter((i) => i.verdict === 'ungrounded').map((i) => {
    const what = i.kind === 'url' ? `URL ${code(i.value)}` : `${i.id || '(no id)'} ${code(i.strategy === 'role' ? `role ${i.value}${i.name ? ` "${i.name}"` : ''}` : i.value)}`;
    return `${what}: ${i.fixedAt ? 'fixed with AI and checked on the page.' : i.reason}`;
  });
}
