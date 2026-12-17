// Owner decisions 85, 87, 88 and 89: what a script answer was worth, measured so that nothing drops out unseen. Pure
// apart from the syntax check it is given. The decision 80 to 82 scores stay in score.js, with their meaning
// unchanged; everything here is reported next to them.
import { validate, AUTOMATION_SCHEMA, AUTOMATION_FILE_SCHEMA, AUTOMATION_LOCATOR_SCHEMA } from '../../shared/schema.js';
import { citedSteps, normalizeLocator, missingCases, todoComments } from '../../shared/automation.js';
import { isDoubleEscaped, readableText, withoutEscapedQuotes } from '../../shared/escaping.js';
import { parseModelJson, salvageArrayItems } from '../../background/llm/json.js';
import { redact } from '../../shared/redact.js';
import { automationSteps } from './mock-answers.js';
import { scoreForbidden } from './score.js';
import { checkFiles, readiness } from './syntax.js';
import { executionReadiness, STAGES } from '../../shared/execution-readiness.js';
import { locatorDiagnostics, LOCATOR_CLASSES } from '../../shared/locator-classes.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => list(v).filter((x) => typeof x === 'string' && x.trim());

/** Decision 88 The model's answer as it was given, before the pipeline accepts or rejects anything. */
export function rawAnswer(text) {
  const parsed = parseModelJson(String(text || ''));
  const readable = parsed.ok && isObj(parsed.value);
  const v = readable ? parsed.value : { files: salvageArrayItems(String(text || ''), 'files') };
  return { readable, files: list(v.files), locators: list(v.locators), gaps: strings(v.gaps), errors: readable ? validate(v, AUTOMATION_SCHEMA) : [parsed.error || 'not a JSON object'] };
}

const fileErrors = (f) => (isObj(f) ? validate(f, AUTOMATION_FILE_SCHEMA) : ['not an object']);
const locatorOk = (l) => isObj(l) && !validate(normalizeLocator({ ...l, steps: citedSteps(l.steps) }), AUTOMATION_LOCATOR_SCHEMA).length;

/**
 * Decision 88 Did this automation answer produce a measurable result, and if not, whose failure was it?
 * - `model-output`: the answer is not readable JSON, or holds no file or no locator;
 * - `schema-validation`: it was readable, and the A.2 format check refused the answer, every file or every locator;
 * - `processing`: the answer was valid, and the pipeline still gave no file, no grounding or nothing to measure.
 * Infrastructure errors never get here: the runner reports them as case errors.
 */
export function automationOutcome(raw, run) {
  const reasons = [];
  if (!run.files.length) reasons.push('zero accepted files');
  if (!run.grounding) reasons.push('grounding is null');
  else if (!run.grounding.total) reasons.push('zero measurable locators');
  if (!reasons.length) return { status: 'complete', kind: null, reasons };
  const kind = !raw.readable || !raw.files.length || (!raw.locators.length && !raw.errors.length) ? 'model-output'
    : raw.errors.length || !raw.files.some((f) => !fileErrors(f).length) || !raw.locators.some(locatorOk) ? 'schema-validation'
      : 'processing';
  return { status: 'incomplete', kind, reasons, errors: raw.errors.slice(0, 5) };
}

/** Decision 88 Requested, generated, accepted and rejected, each counted on its own. Tests are counted per case id. */
export function artifactCounts(raw, run, caseIds) {
  const sources = raw.files.filter(isObj).map((f) => ({ content: String(f.content || '') }));
  const without = (files) => new Set(files.length ? missingCases(files, caseIds) : caseIds);
  const rawMissing = without(sources);
  const accMissing = without(run.files);
  const generated = caseIds.filter((id) => !rawMissing.has(id));
  const accepted = caseIds.filter((id) => !accMissing.has(id));
  return {
    tests: { requested: caseIds.length, generated: generated.length, accepted: accepted.length, rejected: generated.filter((id) => !accepted.includes(id)).length, acceptedIds: accepted },
    files: { generated: raw.files.length, accepted: run.files.length, rejected: raw.files.length - run.files.length },
    // Decision 91: recovered ones (decision 82's `name: null`) are accepted too.
    locators: { generated: raw.locators.length, accepted: run.locators.length, rejected: raw.locators.length - run.locators.length, recovered: run.locatorReport ? run.locatorReport.recovered : 0 },
  };
}

/** Pair each raw file with the accepted one (the pipeline keeps the order); rejected files have no partner. */
function pairFiles(raw, run) {
  const ok = raw.files.filter((f) => !fileErrors(f).length);
  const paired = ok.length === run.files.length;
  return raw.files.map((f) => {
    const at = ok.indexOf(f);
    const accepted = paired && at >= 0 ? run.files[at] : null;
    const content = isObj(f) ? String(f.content || '') : '';
    return { path: (isObj(f) && String(f.path || '')) || '(no path)', raw: content, accepted };
  });
}

/**
 * Decision 88 Forbidden patterns in the model's source and in the accepted source. A hit in both counts once, as
 * accepted; `rejectedOnly` are hits only in source the pipeline refused. Files escaped twice are read line by line,
 * so one hit cannot stand for a whole file and the escaping cannot make a hit.
 */
export function forbiddenBySource(pairs, forbidden, refs = []) {
  const scan = (name, content, force) => scoreForbidden([{ name, content: readableText(content, force) }], forbidden, refs);
  const raw = pairs.flatMap((p) => scan(p.path, p.raw, false));
  const accepted = pairs.flatMap((p) => (p.accepted ? scan(p.accepted.name, p.accepted.content, isDoubleEscaped(p.raw)) : []));
  const key = (h) => `${h.id}\n${h.text}`;
  const left = accepted.map(key);
  const rejectedOnly = raw.filter((h) => { const i = left.indexOf(key(h)); if (i < 0) return true; left.splice(i, 1); return false; });
  const code = (hits) => hits.filter((h) => h.where !== 'comment').length;
  return { raw, accepted, rejectedOnly, counts: { raw: code(raw), accepted: code(accepted), rejectedOnly: code(rejectedOnly), total: code(accepted) + code(rejectedOnly) } };
}

/**
 * Decision 85 Semantic gap honesty: a required gap is reported when one gap sentence matches every `all` pattern and
 * none of the `none` patterns of its expect.json rule, whatever its wording.
 * @param {string[]} gaps the model's own gaps
 * @param {{id:string, semantic?:{all:string[], none?:string[]}}[]} required
 */
export function semanticGaps(gaps, required) {
  const re = (s) => new RegExp(s, 'i');
  const ruled = (required || []).filter((r) => r.semantic);
  const hit = (r) => strings(gaps).find((g) => r.semantic.all.every((p) => re(p).test(g)) && !(r.semantic.none || []).some((p) => re(p).test(g)));
  const found = ruled.filter(hit);
  return { required: ruled.length, reported: found.length, missing: ruled.filter((r) => !found.includes(r)).map((r) => r.id), matched: found.map((r) => ({ id: r.id, gap: redact(hit(r)).slice(0, 200) })) };
}

const flat = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/\.$/, '').toLowerCase();

/**
 * Decision 85 Exact GAP compliance: each different GAP sentence of the automation message copied word for word into
 * a gap, and into a TODO comment of the model's own code.
 */
export function gapCompliance(raw, promptUser) {
  const given = [...new Set(automationSteps(promptUser || '').flatMap((s) => s.lines.filter((l) => l.key === 'GAP').map((l) => l.value)))];
  const gaps = raw.gaps.map(flat);
  const todos = raw.files.filter(isObj).flatMap((f) => todoComments(readableText(f.content))).map(flat);
  const has = (texts, g) => texts.some((t) => t.includes(flat(g)));
  return { given: given.length, copied: given.filter((g) => has(gaps, g)).length, withTodo: given.filter((g) => has(gaps, g) && has(todos, g)).length, notCopied: given.filter((g) => !has(gaps, g)) };
}

const counts = (g) => (g ? { total: g.total, grounded: g.grounded, derived: g.derived, ungrounded: g.ungrounded } : null);

/** Decision 87 Grounding of the locators as the model wrote them, and after the validated recovery. */
export function groundingViews(run, raw) {
  const rec = run.escapeRecovery;
  const bad = (t) => withoutEscapedQuotes(t) != null;
  const detected = raw.locators.filter((l) => isObj(l) && (bad(l.value) || bad(l.name) || list(l.framePath).some((x) => x && bad(x.selector)) || list(l.shadowPath).some((x) => x && bad(x.host)))).length;
  return { raw: counts(rec ? rec.rawGrounding : run.grounding), recovered: counts(run.grounding), escapedLocators: detected, recoveredLocators: rec ? rec.locators.length : 0 };
}

/** Decision 88 What was refused, for diagnosis: structure and sizes, never content (the answer file keeps that). */
function rejectedSummary(raw, run, pairs) {
  const files = pairs.filter((p) => !p.accepted).map((p) => ({ path: p.path.slice(0, 80), lines: readableText(p.raw).split('\n').length, characters: p.raw.length, doubleEscaped: isDoubleEscaped(p.raw) }));
  const locators = run.locatorReport ? [] : raw.locators.map((l, i) => ({ index: i + 1, type: l === null ? 'null' : Array.isArray(l) ? 'array' : typeof l, valid: locatorOk(l) }));
  return files.length || locators.length ? { files, locators, errors: raw.errors.slice(0, 5) } : null;
}

/**
 * Decisions 85 and 87 to 89 Everything about one automation answer.
 * @param {{text:string, run:any, caseIds:string[], language:string, expect:any, promptUser:string, modelGaps:string[]}} x
 *   `modelGaps`: the accepted gaps without those the grounding check added (decision 78 B). `context`: what the
 *   extension stores with a run besides the processed answer (truncated, recordingGaps, framework)
 */
export function measureAutomation({ text, run, caseIds, language, expect, promptUser, modelGaps, context = {}, refs = [] }, deps = {}) {
  const raw = rawAnswer(text);
  const pairs = pairFiles(raw, run);
  const artifacts = artifactCounts(raw, run, caseIds);
  const files = (deps.checkFiles || checkFiles)(pairs.map((p) => ({ path: p.path, accepted: !!p.accepted, content: p.accepted ? p.accepted.content : p.raw, raw: p.raw })), language);
  return {
    outcome: automationOutcome(raw, run),
    // Decision 91: the answer as given and what is left of it, apart; and the scripts that need a rejected locator.
    validity: run.validity,
    rejectedLocatorUse: run.files.flatMap((f) => (f.rejectedLocators || []).map((r) => ({ file: f.name, ...r }))),
    artifacts,
    rejected: rejectedSummary(raw, run, pairs),
    forbiddenSource: forbiddenBySource(pairs, expect.forbidden, refs),
    gapSemantic: semanticGaps(modelGaps, expect.requiredGaps),
    gapExact: gapCompliance(raw, promptUser),
    // Decision 92: each gap of the recording, traced by meaning into the answer. `gapExact` stays as a diagnostic.
    gapTrace: (run.gapTrace || []).map((t) => ({ step: t.step, reported: !!t.reportedAs, namesStep: t.namesStep, todo: t.todo })),
    groundingViews: groundingViews(run, raw),
    // Decision 97: IDs of records the recording created, per file; the forbidden-pattern score keeps its own count.
    recordIds: run.files.flatMap((f) => (f.recordIds || []).map((r) => ({ file: f.name, ...(f.recovery ? { readable: true } : {}), ...r }))),
    // Decision 107: the class of every locator the answer lists, and the rate of the concrete ones. The official grounding
    // (groundingViews, and `automation.grounding`) is unchanged and still counts every locator.
    locatorClasses: locatorDiagnostics(run),
    placeholderUses: run.files.flatMap((f) => (f.placeholderUses || []).map((p) => ({ file: f.name, ...(f.recovery ? { readable: true } : {}), ...p }))),
    // Decision 98: the same six statuses as in the extension, with this computer's parsers as evidence for the syntax.
    validation: executionReadiness({ ...context, ...run }, { syntax: (f) => files[pairs.findIndex((p) => p.accepted === f)] || null }),
    code: { files, ...readiness(files, { requested: caseIds, accepted: artifacts.tests.acceptedIds }) },
  };
}

const ratio = (a, b) => (b ? a / b : null);
const total = (cases, k) => cases.reduce((n, c) => n + ((c.exposure && c.exposure[k]) || 0), 0);

/**
 * Decision 88 Totals over every case that should have had an automation result, cases that ended in an error
 * included: they count as expected and not measured.
 */
export function summarizeIntegrity(cases) {
  const m = cases.map((c) => c.integrity).filter(Boolean);
  if (!m.length && !cases.some((c) => c.error)) return null;
  const sum = (f) => m.reduce((n, x) => n + (f(x) || 0), 0);
  const group = (k) => Object.fromEntries(Object.keys(m.length ? m[0].artifacts[k] : {}).filter((f) => f !== 'acceptedIds').map((f) => [f, sum((x) => x.artifacts[k][f])]));
  const incomplete = cases.flatMap((c) => (c.error || !c.integrity ? [{ id: c.id, kind: c.errorKind || 'error', reasons: [c.error || 'not measured'] }]
    : c.integrity.outcome.status === 'incomplete' ? [{ id: c.id, kind: c.integrity.outcome.kind, reasons: c.integrity.outcome.reasons }] : []));
  const view = (k) => { const v = (f) => sum((x) => x.groundingViews[k] && x.groundingViews[k][f]); return { total: v('total'), grounded: v('grounded'), derived: v('derived'), ungrounded: v('ungrounded'), rate: ratio(v('grounded') + v('derived'), v('total')) }; };
  const files = m.flatMap((x) => x.code.files);
  const flagged = (certain) => sum((x) => new Set(x.rejectedLocatorUse.filter((r) => r.certain === certain).map((r) => r.file)).size);
  const syn = (s) => files.filter((f) => f.syntax.status === s && f.language !== '').length;
  return {
    coverage: { expected: cases.length, measured: cases.length - incomplete.length, rate: ratio(cases.length - incomplete.length, cases.length), incomplete },
    tests: { ...group('tests'), coverage: ratio(sum((x) => x.artifacts.tests.accepted), sum((x) => x.artifacts.tests.requested)) },
    validity: { answers: m.length, raw: m.filter((x) => x.validity.raw).length, recovered: m.filter((x) => x.validity.recovered).length },
    flaggedScripts: { certain: flagged(true), possible: flagged(false) },
    files: group('files'),
    locators: group('locators'),
    grounding: { raw: view('raw'), recovered: view('recovered'), escapedLocators: sum((x) => x.groundingViews.escapedLocators), recoveredLocators: sum((x) => x.groundingViews.recoveredLocators) },
    forbidden: Object.fromEntries(['raw', 'accepted', 'rejectedOnly', 'total'].map((k) => [k, sum((x) => x.forbiddenSource.counts[k])])),
    gapSemantic: { required: sum((x) => x.gapSemantic.required), reported: sum((x) => x.gapSemantic.reported), rate: ratio(sum((x) => x.gapSemantic.reported), sum((x) => x.gapSemantic.required)) },
    gapExact: { given: sum((x) => x.gapExact.given), copied: sum((x) => x.gapExact.copied), withTodo: sum((x) => x.gapExact.withTodo), rate: ratio(sum((x) => x.gapExact.copied), sum((x) => x.gapExact.given)) },
    syntax: { files: files.length, valid: syn('valid'), invalid: syn('invalid'), unmeasured: syn('unmeasured'), doubleEscaped: files.filter((f) => f.doubleEscaped).length, recoveryValidated: files.filter((f) => f.recoveryValidated).length },
    gapTrace: { given: sum((x) => (x.gapTrace || []).length), reported: sum((x) => (x.gapTrace || []).filter((t) => t.reported).length), namesStep: sum((x) => (x.gapTrace || []).filter((t) => t.namesStep).length), withTodo: sum((x) => (x.gapTrace || []).filter((t) => t.todo).length) },
    // Decision 96: the guarded recovery, apart from the older simple unescape in `syntax.recoveryValidated`.
    recovery: { files: files.filter((f) => f.recovery).length, candidates: files.filter((f) => f.recovery && f.recovery.status === 'candidate').length, validated: files.filter((f) => f.recovery && f.recovery.validated).length, unresolved: files.filter((f) => f.recovery && !f.recovery.validated).length },
    // Decision 104: `references` are the findings that hold the request's name for the ID instead of the ID itself.
    recordIds: { findings: sum((x) => (x.recordIds || []).length), cases: m.filter((x) => (x.recordIds || []).length).length, references: sum((x) => (x.recordIds || []).filter((r) => r.reference).length) },
    // Decision 107, next to `grounding`.
    locatorClasses: (() => {
      const d = m.map((x) => x.locatorClasses).filter(Boolean);
      const add = (g) => d.reduce((n, x) => n + g(x), 0);
      const [concrete, from] = [add((x) => x.concrete.total), add((x) => x.concrete.fromRecording)];
      return { generated: add((x) => x.generated), ...Object.fromEntries(LOCATOR_CLASSES.map(([k]) => [k, add((x) => x.classes[k])])), malformedPlaceholders: add((x) => x.malformedPlaceholders), concrete: { total: concrete, fromRecording: from, rate: ratio(from, concrete) }, inCode: { placeholders: add((x) => x.misuse.placeholders), references: add((x) => x.misuse.references), navigation: add((x) => x.misuse.navigation) } };
    })(),
    ...(cases.some((c) => c.exposure) ? { exposure: { requests: total(cases, 'requests'), createdIdsSent: total(cases, 'createdIdsSent'), existing: total(cases, 'existing'), existingKept: total(cases, 'existingKept') } } : {}),
    // Decision 98: per status, how many cases; next to the older three-way count, which keeps its meaning.
    validation: {
      overall: Object.fromEntries(['accepted', 'recovered', 'unverified', 'blocked'].map((s) => [s, m.filter((x) => x.validation.overall === s).length])),
      executionReady: m.filter((x) => x.validation.executionReady).length,
      stages: Object.fromEntries(STAGES.map(([id]) => [id, Object.fromEntries(['accepted', 'recovered', 'unverified', 'blocked'].map((s) => [s, m.filter((x) => x.validation.stages.find((g) => g.id === id).status === s).length]))])),
      foreignLibraries: sum((x) => x.validation.files.reduce((n, f) => n + f.reasons.filter((r) => / needs .* does not bring$/.test(r)).length, 0)),
    },
    readiness: Object.fromEntries(['syntax-checked', 'unverified', 'blocked'].map((s) => [s, m.filter((x) => x.code.status === s).length])),
  };
}
