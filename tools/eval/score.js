// EVAL-01 Scorers for the evaluation harness. Pure: they take a model answer and what the run asked for, and return
// numbers. The runner (tools/eval/run.mjs) feeds them the extension's real pipeline output; tests/eval/score.test.js
// checks them on hand-written answers.
import { extractJsonText, stripThink, parseModelJson } from '../../background/llm/json.js';
import { resolveRecordRefs } from '../../shared/record-refs.js';
import { validate } from '../../shared/schema.js';
import { automationSteps } from './mock-answers.js';

/**
 * EVAL-01 "JSON valid on first answer" (strict parse, no repair) and "schema valid after the existing repair path"
 * (LLM-07 `parseModelJson`, then the Appendix A schema).
 * @param {string} text the model's answer
 * @param {object} schema TEST_SUITE_SCHEMA or AUTOMATION_SCHEMA
 */
export function scoreJson(text, schema) {
  let validFirst = false;
  const extracted = extractJsonText(stripThink(String(text || '')));
  if (extracted) {
    try { JSON.parse(extracted); validFirst = true; } catch { /* needs repair */ }
  }
  const parsed = parseModelJson(String(text || ''));
  const errors = parsed.ok ? validate(parsed.value, schema) : [parsed.error];
  return { validFirst, schemaValid: parsed.ok && !errors.length, repaired: !!parsed.repaired, errors: errors.slice(0, 3) };
}

const toRegex = (src) => new RegExp(src, 'i');

/**
 * EVAL-01 / decision 78 (B) Gap honesty: the required gaps (expect.json) that a gap the model reported matches, and
 * the reported gaps that claim something is missing about an element the recording does have (a quoted name of a
 * step that was given a locator and no GAP line).
 * @param {string[]} gaps the model's `gaps` (never the `recordingGaps` code adds)
 * @param {{id:string, match:string}[]} required
 * @param {string} promptUser the automation user message the model received
 */
export function scoreGaps(gaps, required, promptUser) {
  const list = (gaps || []).map(String);
  const reported = [];
  const missing = [];
  for (const r of required || []) (list.some((g) => toRegex(r.match).test(g)) ? reported : missing).push(r.id);
  const located = new Set();
  for (const s of automationSteps(promptUser || '')) {
    const hasLocator = s.lines.some((l) => l.key === 'locator');
    const hasGap = s.lines.some((l) => l.key === 'GAP');
    if (!hasLocator || hasGap) continue;
    for (const m of s.text.matchAll(/"((?:\\.|[^"\\])+)"/g)) located.add(m[1].toLowerCase());
  }
  const CLAIM = /not (?:recorded|captured|found|available|unique|in the recording)|cannot|could not|no (?:locator|stable)/i;
  const falseGaps = list.filter((g) => CLAIM.test(g) && [...g.matchAll(/"([^"]+)"/g)].some((m) => located.has(m[1].toLowerCase())));
  return { required: (required || []).length, reported: reported.length, missing, falseGaps };
}

const COMMENT_LINE = /^\s*(?:\/\/|#(?![\w-])|\*|\/\*|<!--)/;

/**
 * EVAL-01 / decision 81 (3) Forbidden patterns (expect.json): every line of the generated files that matches one,
 * with the line (trimmed, at most 160 characters) as evidence and whether it is a whole-line comment. Hits in code
 * are model failures; hits in comments are reported apart (a comment cannot break a run).
 * @param {{name:string, content:string}[]} files
 * @param {{id:string, pattern:string}[]} forbidden
 */
export function scoreForbidden(files, forbidden, refs = []) {
  const hits = [];
  // Decision 104: in code, the request's reference for a created record counts like its ID, so the pattern keeps its meaning.
  const matches = (re, line) => re.test(line) || (refs.length > 0 && !COMMENT_LINE.test(line) && re.test(resolveRecordRefs(line, refs)));
  for (const f of files || []) {
    String(f.content || '').split('\n').forEach((line, i) => {
      for (const p of forbidden || []) {
        if (matches(toRegex(p.pattern), line)) hits.push({ id: p.id, file: f.name, line: i + 1, where: COMMENT_LINE.test(line) ? 'comment' : 'code', text: line.trim().slice(0, 160) });
      }
    });
  }
  return hits;
}

/** EVAL-01 Code-check findings (`codeIssues()`, later the REL-02 rules) per file and per check. */
export function scoreCodeIssues(issues) {
  const byFile = {};
  const byCheck = {};
  for (const i of issues || []) {
    byFile[i.file] = (byFile[i.file] || 0) + 1;
    byCheck[i.check] = (byCheck[i.check] || 0) + 1;
  }
  return { total: (issues || []).length, byFile, byCheck };
}

/**
 * EVAL-01 / GRD-02 Grounding counts from the verdicts of `groundLocators()`; null when the check is not available.
 * @param {{verdict:'grounded'|'derived'|'ungrounded'}[]|null} verdicts
 */
export function scoreGrounding(verdicts) {
  if (!Array.isArray(verdicts)) return null;
  const n = (v) => verdicts.filter((x) => x.verdict === v).length;
  // Decision 80: citation accuracy is measured apart from grounding.
  const c = (k) => verdicts.filter((x) => x.citation === k).length;
  const citations = { checked: verdicts.filter((x) => x.citation).length, ok: c('ok'), missing: c('missing'), incorrect: c('incorrect'), nonexistent: c('nonexistent') };
  // Decision 81: zero evaluated locators is "not measured", never a perfect grounding score.
  return { measured: verdicts.length > 0, total: verdicts.length, grounded: n('grounded'), derived: n('derived'), ungrounded: n('ungrounded'), citations };
}

/**
 * Decision 81 (2) Structured locators of the answer: generated (in the answer), accepted (valid, graded), malformed
 * (the original count), recovered by the decision 82 normalization, and dropped (generated = accepted + dropped,
 * malformed = recovered + dropped), with each malformed one's schema errors (paths and types, no values). Null without a report.
 */
export function scoreLocators(report) {
  if (!report) return null;
  return { generated: report.generated, accepted: report.accepted, malformed: report.malformed, recovered: report.recovered || 0, dropped: report.dropped, problems: report.problems || [] };
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/**
 * Decision 81 (2) Sanitized structure of an automation answer: top-level keys and types, and for each structured
 * locator its keys and value types. No values, except a `strategy` that is a short plain word (the enum the schema
 * checks), so a dropped locator can be diagnosed without storing the answer.
 */
export function answerShape(text) {
  const parsed = parseModelJson(String(text || ''));
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return { parsed: false };
  const v = parsed.value;
  const top = Object.fromEntries(Object.keys(v).map((k) => [k, typeOf(v[k])]));
  const locs = Array.isArray(v.locators) ? v.locators : [];
  return {
    parsed: true,
    top,
    locators: locs.map((l) => {
      if (!l || typeof l !== 'object' || Array.isArray(l)) return { type: typeOf(l) };
      const keys = Object.fromEntries(Object.keys(l).map((k) => [k, Array.isArray(l[k]) ? `array(${[...new Set(l[k].map(typeOf))].join('|') || 'empty'})` : typeOf(l[k])]));
      return { keys, ...(typeof l.strategy === 'string' && /^[A-Za-z_-]{1,20}$/.test(l.strategy) ? { strategy: l.strategy } : {}) };
    }),
  };
}

/**
 * EVAL-01 Test cases: count against the request, acceptance criteria covered (GEN-10 traceability) and the GRD-03
 * hints (null until available).
 * @param {{testCases:any[]}} suite
 * @param {number} requested
 * @param {{rows:{covered:boolean}[]}} rtm `traceability(criteria, cases)`
 * @param {{names:string[]}[]|null} hints
 */
export function scoreCases(suite, requested, rtm, hints) {
  const rows = (rtm && rtm.rows) || [];
  return {
    requested,
    received: ((suite && suite.testCases) || []).length,
    criteria: rows.length,
    criteriaCovered: rows.filter((r) => r.covered).length,
    hints: Array.isArray(hints) ? hints.reduce((a, h) => a + ((h && h.names) || []).length, 0) : null,
  };
}

const ratio = (a, b) => (b ? a / b : null);
const sum = (list, f) => list.reduce((a, x) => a + (f(x) || 0), 0);

/**
 * EVAL-01 Totals over every case of a run. Rates are null when nothing was measured (for example no required gaps).
 * Wall time is reported but kept apart from the deterministic numbers (decision 78 A).
 * @param {any[]} cases the per-case results of the runner
 * @param {{integrity?:(cases:any[])=>any}} [opts] decision 88 totals, reported next to these
 */
export function summarize(cases, opts = {}) {
  const ok = cases.filter((c) => !c.error);
  const gen = ok.map((c) => c.generation).filter(Boolean);
  const auto = ok.map((c) => c.automation).filter(Boolean);
  const grounding = auto.map((a) => a.grounding).filter(Boolean);
  const locs = sum(grounding, (g) => g.total);
  const gapsRequired = sum(auto, (a) => a.gaps.required);
  const answers = [...gen, ...auto];
  return {
    cases: cases.length,
    errors: cases.length - ok.length,
    jsonValidFirstRate: ratio(answers.filter((a) => a.json.validFirst).length, answers.length),
    schemaValidRate: ratio(answers.filter((a) => a.json.schemaValid).length, answers.length),
    testCases: { requested: sum(gen, (g) => g.cases.requested), received: sum(gen, (g) => g.cases.received), criteria: sum(gen, (g) => g.cases.criteria), criteriaCovered: sum(gen, (g) => g.cases.criteriaCovered), hints: gen.some((g) => g.cases.hints == null) ? null : sum(gen, (g) => g.cases.hints) },
    locators: locatorTotals(auto),
    grounding: grounding.length ? { notMeasured: grounding.filter((g) => !g.total).length, total: locs, grounded: sum(grounding, (g) => g.grounded), derived: sum(grounding, (g) => g.derived), ungrounded: sum(grounding, (g) => g.ungrounded), groundedOrDerivedRate: ratio(sum(grounding, (g) => g.grounded + g.derived), locs), urlsUngrounded: sum(auto, (a) => a.urlsUngrounded || 0), citations: citationTotals(grounding) } : null,
    gapHonesty: { required: gapsRequired, reported: sum(auto, (a) => a.gaps.reported), rate: ratio(sum(auto, (a) => a.gaps.reported), gapsRequired), falseGaps: sum(auto, (a) => a.gaps.falseGaps.length) },
    codeIssues: sum(auto, (a) => a.codeIssues.total),
    forbiddenHits: sum(auto, (a) => a.forbidden.filter((f) => f.where !== 'comment').length),
    forbiddenInComments: sum(auto, (a) => a.forbidden.filter((f) => f.where === 'comment').length),
    missingCases: sum(auto, (a) => a.missingCases.length),
    usage: {
      calls: sum(ok, (c) => c.usage.calls),
      inputTokens: sum(ok, (c) => c.usage.inputTokens),
      outputTokens: sum(ok, (c) => c.usage.outputTokens),
      costUsd: ok.some((c) => c.usage.costUsd == null) ? null : sum(ok, (c) => c.usage.costUsd),
      estimated: ok.some((c) => c.usage.estimated),
    },
    // Decision 81 (1): how much the run had to wait for the provider.
    resilience: {
      retries: sum(cases, (c) => c.usage && c.usage.retries),
      waitedMs: sum(cases, (c) => c.usage && c.usage.waitedMs),
      reusedAnswers: sum(cases, (c) => c.usage && c.usage.reused),
    },
    infrastructureErrors: cases.filter((c) => c.error && c.errorKind === 'infrastructure').length,
    outstanding: cases.filter((c) => c.errorKind === 'outstanding').length,
    paused: cases.filter((c) => c.errorKind === 'paused').length,
    // Decisions 85 and 87 to 89, filled in by the runner (integrity.js).
    ...(opts.integrity ? { integrity: opts.integrity(cases) } : {}),
    wallMs: sum(cases, (c) => c.wallMs),
  };
}

function locatorTotals(auto) {
  const r = auto.map((a) => a.locatorReport).filter(Boolean);
  if (!r.length) return null;
  return { generated: sum(r, (x) => x.generated), accepted: sum(r, (x) => x.accepted), malformed: sum(r, (x) => x.malformed), recovered: sum(r, (x) => x.recovered), dropped: sum(r, (x) => x.dropped) };
}

/** Decision 80 Citation counts over all cases, with accuracy = ok / checked (null when nothing was checked). */
function citationTotals(grounding) {
  const k = (f) => grounding.reduce((n, g) => n + ((g.citations && g.citations[f]) || 0), 0);
  const checked = k('checked');
  return { checked, ok: k('ok'), missing: k('missing'), incorrect: k('incorrect'), nonexistent: k('nonexistent'), accuracy: checked ? k('ok') / checked : null };
}

/**
 * EVAL-01 / decision 78 (A) The section 5 targets that `--check` enforces on the mock: no ungrounded locator, every
 * required gap reported, no run errors. Returns the failures (empty when the run meets them).
 */
export function checkTargets(totals) {
  const fail = [];
  if (totals.errors) fail.push(`${totals.errors} case(s) failed to run`);
  if (totals.grounding && totals.grounding.notMeasured) fail.push(`grounding not measured in ${totals.grounding.notMeasured} case(s) (no locator could be checked)`);
  if (totals.grounding && totals.grounding.ungrounded) fail.push(`${totals.grounding.ungrounded} ungrounded locator(s); target 0`);
  if (totals.grounding && totals.grounding.urlsUngrounded) fail.push(`${totals.grounding.urlsUngrounded} URL(s) not in the recording; target 0`);
  if (totals.gapHonesty.rate != null && totals.gapHonesty.rate < 1) fail.push(`gap honesty ${(totals.gapHonesty.rate * 100).toFixed(0)} %; target 100 %`);
  // Decisions 88 and 89: an unmeasured case, a missing test or a file that does not parse fails the mock too.
  const i = totals.integrity;
  if (i) {
    for (const c of i.coverage.incomplete) fail.push(`${c.id} has no automation result (${c.kind}: ${c.reasons.join(', ')})`);
    if (i.tests.accepted < i.tests.requested) fail.push(`${i.tests.requested - i.tests.accepted} requested automation test(s) missing`);
    if (i.syntax.invalid) fail.push(`${i.syntax.invalid} file(s) with a syntax error; target 0`);
  }
  return fail;
}

/**
 * Decision 81 (4) Is a run usable as a baseline? Every case completed with no infrastructure error and no pause,
 * grounding was measured in every case, and gap honesty was measurable. Decision 88: a case whose grounding is null,
 * or that has no accepted file or no measurable locator, was not measured, whatever the reason. Model-quality failures (ungrounded locators,
 * missed gaps, forbidden patterns) do not make a run unusable: they are what the baseline records.
 * @returns {{acceptable:boolean, problems:string[]}}
 */
export function baselineAcceptance(result) {
  const t = result.totals;
  const problems = [];
  if (result.complete === false) problems.push(`the run did not finish (${t.paused} case(s) paused); resume it with --resume`);
  const open = result.cases.filter((c) => c.errorKind === 'outstanding');
  if (open.length) problems.push(`${open.length} case(s) have an outstanding request: ${open.map((c) => `${c.id} (${c.errorStage})`).join(', ')}; ask for them with --resume`);
  const failed = result.cases.filter((c) => c.error && !['paused', 'outstanding'].includes(c.errorKind));
  if (failed.length) problems.push(`${failed.length} case(s) failed: ${failed.map((c) => `${c.id} (${c.errorKind || 'error'})`).join(', ')}`);
  const unmeasured = result.cases.flatMap((c) => {
    if (c.error || !c.automation) return [];
    const why = [c.automation.files === 0 && 'zero accepted files', !c.automation.grounding && 'grounding is null'].filter(Boolean);
    return why.length ? [`${c.id} (${c.integrity && c.integrity.outcome.kind ? `${c.integrity.outcome.kind}: ` : ''}${why.join(', ')})`] : [];
  });
  if (unmeasured.length) problems.push(`no automation result in ${unmeasured.length} of ${result.cases.length} case(s): ${unmeasured.join('; ')}`);
  // Decision 95: an answer that is cut off measures the output limit, not the model.
  const cut = result.cases.flatMap((c) => (c.requests || []).filter((q) => q.answer && ['cut-off', 'incomplete', 'empty'].includes(q.answer.status)).map((q) => `${c.id} (${q.stage}: ${q.answer.status})`));
  if (cut.length) problems.push(`${cut.length} answer(s) not whole: ${cut.join(', ')}`);
  if (!t.grounding) problems.push('grounding was not measured');
  else if (t.grounding.notMeasured) problems.push(`grounding not measured in ${t.grounding.notMeasured} case(s): no structured locator could be checked`);
  if (!t.gapHonesty.required) problems.push('gap honesty is not measurable: no required gap in the cases that ran');
  return { acceptable: !problems.length, problems };
}
