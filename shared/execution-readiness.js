// Owner decision 98: how far a generated script has been validated. Six statuses that do not stand in for each other:
// response format, evidence grounding, locator verification, source syntax, compilation, runtime. One pure function, used
// by the Automation tab, the exports and the evaluation, so they say the same; only the evidence differs (the evaluation
// has parsers, the extension has the page).
//
// - accepted:   checked, and it passed;
// - recovered:  it passed only after a correction that was itself confirmed; the original did not;
// - unverified: not checked, or not all of it; never a pass;
// - blocked:    known to be wrong or missing.
// A script is execution-ready only when all six are accepted and nothing is open. Tracewright compiles and runs nothing,
// so it can never say that by itself.
import { recordIdLines } from './record-ids.js';
import { placeholderLines } from './locator-classes.js';
import { FRAMEWORKS } from './constants.js';

export const STAGES = Object.freeze([
  ['format', 'Response format'],
  ['grounding', 'Evidence grounding'],
  ['locators', 'Locator verification'],
  ['syntax', 'Source syntax'],
  ['compilation', 'Compilation'],
  ['runtime', 'Runtime'],
]);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const worst = (list) => ['blocked', 'unverified', 'recovered', 'accepted'].find((s) => list.includes(s)) || 'unverified';

function formatStage(run) {
  const v = run.validity;
  const dropped = (run.locatorReport && run.locatorReport.dropped) || 0;
  if (!(run.files || []).length) return ['blocked', 'no usable file in the answer'];
  if (run.truncated) return ['blocked', 'the answer was cut off at the output limit'];
  if (!v) return ['unverified', 'this run was made before the format check was recorded'];
  if (v.raw) return ['accepted', 'the answer has the requested format'];
  if (!v.recovered) return ['blocked', 'the answer does not have the requested format'];
  return ['recovered', dropped ? `usable after rejecting ${plural(dropped, 'locator entry', 'locator entries')}` : 'usable after correcting locator entries'];
}

function groundingStage(run) {
  const g = run.grounding;
  if (!g || !g.total) return ['unverified', 'no locator could be compared with the recording'];
  const open = (g.items || []).filter((i) => i.verdict === 'ungrounded' && !i.fixedAt);
  const from = g.total - open.filter((i) => i.kind !== 'url').length;
  if (open.length) return ['unverified', `${from} of ${g.total} locators are from the recording${open.some((i) => i.kind === 'url') ? `; ${plural(open.filter((i) => i.kind === 'url').length, 'URL')} not` : ''}`];
  const n = run.escapeRecovery ? run.escapeRecovery.locators.length : 0;
  return n ? ['recovered', `all ${g.total} locators are from the recording, ${n} after a correction the recording confirms`] : ['accepted', `all ${g.total} locators are from the recording`];
}

function locatorStage(run) {
  const all = run.locators || [];
  if (!all.length) return ['unverified', 'there is no structured locator to check'];
  const seen = (run.verification && run.verification.results) || {};
  const pass = all.filter((l) => l.fixedAt || (seen[l.id] && seen[l.id].confirmed)).length;
  const failed = all.filter((l) => !l.fixedAt && seen[l.id] && !seen[l.id].confirmed);
  if (failed.length) return ['blocked', `${failed.map((l) => l.id).join(', ')} did not match exactly one visible element on the recorded page`];
  // Decision 129: say how many passed only with a visibility filter, so the pass is not read as unconditional.
  const filtered = all.filter((l) => !l.fixedAt && seen[l.id] && seen[l.id].visibleOnly).length;
  if (pass === all.length) return ['accepted', `all ${all.length} locators matched one visible element on their recorded page${filtered ? `; ${filtered} of them only with a visibility filter` : ''}`];
  return ['unverified', pass ? `${pass} of ${all.length} checked on the page` : 'not checked on the page'];
}

/** The syntax status of one file, from a parser's result when there is one. */
function fileSyntax(f, checked) {
  const c = checked && checked(f);
  if (c) {
    if (c.recovery && c.recovery.validated) return ['recovered', `escaped twice; the recovered copy is valid (${c.syntax.error || 'the original is not'})`];
    if (c.syntax.status === 'invalid') return ['blocked', `syntax error${c.syntax.line ? ` at line ${c.syntax.line}` : ''}: ${c.syntax.error}`];
    if (c.doubleEscaped || c.recovery) return ['blocked', 'escaped twice'];
    return c.syntax.status === 'valid' ? ['accepted', 'parsed without an error'] : ['unverified', c.syntax.reason || 'not parsed'];
  }
  if (f.doubleEscaped) return ['blocked', f.recovery && f.recovery.text != null ? 'escaped twice; the recovered copy was not parsed' : 'escaped twice'];
  if (!String(f.content || '').trim()) return ['blocked', 'the file is empty'];
  if (/\.json$/i.test(f.name || f.path || '')) {
    try { JSON.parse(f.content); return ['accepted', 'valid JSON']; } catch { return ['blocked', 'not valid JSON']; }
  }
  return ['unverified', 'not parsed: the extension has no parser for it'];
}

/**
 * Decision 98 The validation statuses of one automation run.
 * @param {any} run a processed or stored automation run
 * @param {{syntax?:(file:object)=>any, compilation?:[string,string], runtime?:[string,string]}} [evidence] `syntax`: the
 *   parser result of a file (tools/eval/syntax.js checkFiles); the others only when something really compiled or ran it
 * @returns {{overall:'accepted'|'recovered'|'unverified'|'blocked', executionReady:boolean,
 *   stages:{id:string, label:string, status:string, detail:string}[],
 *   files:{name:string, status:string, syntax:string, reasons:string[]}[], blockers:string[], unresolved:string[], codeFindings:number}}
 */
export function executionReadiness(run, evidence = {}) {
  const setup = (FRAMEWORKS[run.framework] || {}).label || 'chosen';
  const scripts = run.files || [];
  const files = scripts.map((f) => {
    const [syntax, why] = fileSyntax(f, evidence.syntax);
    const reasons = [
      ...(syntax === 'blocked' || syntax === 'recovered' ? [why] : []),
      ...(f.recordIds || []).map((r) => `line ${r.line}: ${r.reference ? 'a name in place of the ID' : 'hardcoded ID'} of a record created while recording`),
      ...(f.placeholderUses || []).map((p) => `line ${p.line}: a placeholder used as a value (${p.use})`),
      ...(f.unsupportedDependencies || []).map((d) => `line ${d.line}: needs ${d.name}, which the ${setup} setup does not bring`),
    ];
    const bad = syntax === 'blocked' || (f.recordIds || []).length || (f.placeholderUses || []).length || (f.unsupportedDependencies || []).length;
    return { name: f.name || f.path, status: bad ? 'blocked' : syntax === 'recovered' ? 'recovered' : 'unverified', syntax, detail: why, reasons };
  });
  const count = (s) => files.filter((f) => f.syntax === s).length;
  const syntax = files.length ? [worst(files.map((f) => f.syntax)), [['accepted', 'valid'], ['recovered', 'valid only as a recovered copy'], ['unverified', 'not parsed'], ['blocked', 'cannot run']].filter(([s]) => count(s)).map(([s, t]) => `${plural(count(s), 'file')} ${t}`).join(', ')] : ['blocked', 'no file'];
  const found = {
    format: formatStage(run), grounding: groundingStage(run), locators: locatorStage(run), syntax,
    compilation: evidence.compilation || ['unverified', 'not attempted: it needs the test libraries'],
    runtime: evidence.runtime || ['unverified', 'not run'],
  };
  const stages = STAGES.map(([id, label]) => ({ id, label, status: found[id][0], detail: found[id][1] }));
  const blockers = [
    ...stages.filter((s) => s.status === 'blocked' && s.id !== 'syntax').map((s) => `${s.label}: ${s.detail}`),
    ...files.filter((f) => f.syntax === 'blocked').map((f) => `${f.name}: ${f.detail}`),
    ...((run.missingCases || []).length ? [`No test for ${run.missingCases.join(', ')}`] : []),
    ...recordIdLines(scripts),
    ...placeholderLines(scripts),
    ...files.flatMap((f) => f.reasons.filter((r) => / needs .* does not bring$/.test(r)).map((r) => `${f.name} ${r}`)),
  ];
  const open = ((run.grounding && run.grounding.items) || []).filter((i) => i.verdict === 'ungrounded' && !i.fixedAt).length;
  const ungroundedGaps = new Set((run.grounding && run.grounding.gaps) || []);
  const gaps = (run.gaps || []).filter((g) => !ungroundedGaps.has(g)).length;
  const rejected = scripts.filter((f) => (f.rejectedLocators || []).length).length;
  const unresolved = [
    ...files.filter((f) => f.syntax === 'recovered').map((f) => `${f.name}: the original cannot run; only its recovered copy is valid`),
    ...(open ? [`${plural(open, 'locator or URL', 'locators or URLs')} not from the recording, each with a TODO`] : []),
    ...(gaps ? [`${plural(gaps, 'evidence gap')} reported by the model, each with a TODO`] : []),
    ...((run.recordingGaps || []).length ? [`${plural(run.recordingGaps.length, 'gap')} in the recording itself`] : []),
    ...(rejected ? [`${plural(rejected, 'script')} may depend on a rejected locator`] : []),
    ...((run.issues || []).length ? [`${plural(run.issues.length, 'code check finding')}`] : []),
  ];
  const statuses = stages.map((s) => s.status);
  const passed = statuses.every((s) => s === 'accepted');
  const overall = blockers.length || statuses.includes('blocked') ? 'blocked' : passed && !unresolved.length ? 'accepted' : statuses.includes('recovered') ? 'recovered' : 'unverified';
  return { overall, executionReady: overall === 'accepted', stages, files, blockers, unresolved, codeFindings: (run.issues || []).length };
}

const HEADLINES = {
  blocked: 'Blocked: do not run these scripts before the points below are corrected.',
  recovered: 'Recovered, not execution-ready: parts of the answer were corrected. Check them, then compile and run the scripts yourself.',
  unverified: 'Not execution-ready: nothing is known to be wrong, but the scripts were not compiled or run.',
  accepted: 'Execution-ready: every check passed, compilation and a run included.',
};
/** Decision 158 An unverified run whose code check found lines to correct. */
const UNVERIFIED_FOUND = 'Not execution-ready: some lines need correction (see Code checks), and the scripts were not compiled or run.';

/**
 * Decision 98 The locator checks of a run, kept over several pages: a locator passes on the page where it was recorded,
 * so a check on another page neither confirms nor refutes it.
 * @param {{results:Record<string, {confirmed:boolean, text:string, at:number}>}|undefined} before
 * @param {{at:number, results:Record<string, any>}} checked the answer of the verifier (AUTO-08)
 */
export function mergeVerification(before, checked) {
  const results = { ...((before && before.results) || {}) };
  for (const [id, r] of Object.entries(checked.results || {})) {
    const here = r.checks && (r.checks.page === 'ok' || r.checks.page === 'framed');
    if (r.confirmed) results[id] = { confirmed: true, text: r.text, at: checked.at, ...(r.uniqueness === 'visibleOnly' ? { visibleOnly: true } : {}) };
    else if (here && ['none', 'hidden', 'multiple'].includes(r.status) && !(results[id] && results[id].confirmed && r.status === 'none')) results[id] = { confirmed: false, text: r.text, at: checked.at };
  }
  return { at: checked.at, results };
}

/**
 * Decisions 98 and 158 The same words everywhere: a headline, one line per status, the blockers and what is still open.
 */
export function readinessText(r) {
  return {
    headline: r.overall === 'unverified' && r.codeFindings ? UNVERIFIED_FOUND : HEADLINES[r.overall],
    stages: r.stages.map((s) => `${s.label}: ${s.status} (${s.detail})`),
    blockers: r.blockers,
    unresolved: r.unresolved,
  };
}
