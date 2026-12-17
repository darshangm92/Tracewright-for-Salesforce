// GEN-01, GEN-02, GEN-04, GEN-05, GEN-06, GEN-10, GEN-12 test case generation job. Every call goes through the
// shared model-call wrapper (owner decision 34): budget checked before and enforced between batches, every call
// recorded. Owner decision 31: results keep the original model output, the calls and the settings used.
import { STORAGE_KEYS } from '../shared/constants.js';
import { LlmError } from './llm/groq.js';
import { addRunTotals } from './llm/run.js';
import { buildGenerationRequest, uncoveredFocus } from './generate-input.js';
import { suiteFromText } from './parse-suite.js';
import { getSettings, getLocal, setLocal } from './store.js';
import { openRun } from './model-call.js';
import { getRecording } from './recorder.js';
import { listMetadata } from './metadata.js';
import { dropUnknownCriteria, traceability } from '../shared/criteria.js';
import { formatId } from '../shared/testcases.js';
import { masking } from '../shared/dual.js';
import { effectivePacks } from './prompts/packs/index.js';

/** GEN-06 Errors after which the next batches would fail the same way: they are not attempted. */
const STOP_CODES = new Set(['auth', 'no_key', 'model_not_found', 'budget', 'cancelled', 'too_large']);

const idNum = (id) => Number(String(id).replace(/\D/g, '')) || 0;
const byId = (a, b) => idNum(a.id) - idNum(b.id);

/**
 * Generation job runner.
 * - default: a new run, in GEN-06 batches when Max cases is above the batch size.
 * - `mode: 'uncovered'` (GEN-10): one case per uncovered criterion, appended with continuing IDs.
 * - `mode: 'retryBatch'` (GEN-06): re-run one failed batch with its own ID range and distribution slice.
 * @param {{mode?:string, batchIndex?:number, budget?:{confirmed?:boolean}}} params
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 */
export async function runGenerate(params, ctx) {
  const mode = (params && params.mode) || '';
  let settings = await getSettings();
  const recording = await getRecording();
  if (!recording || !recording.events || recording.events.length === 0) {
    throw new LlmError('no_recording', 'Record a flow first.');
  }
  const metadata = recording.org && recording.org.host ? (await listMetadata(recording.org.host)).entries : [];
  let previous = null;
  let focus = null;
  let batchSpec = null;
  if (mode === 'uncovered' || mode === 'retryBatch') {
    previous = await getLocal(STORAGE_KEYS.results);
    if (!previous || !previous.testCases) throw new LlmError('no_results', 'Generate test cases first.');
    // The added cases must come from the same steps as the run they join.
    if (previous.recordingId && recording.id !== previous.recordingId) throw new LlmError('other_recording', 'Open the recording these cases came from first.');
  }
  if (mode === 'uncovered') {
    focus = uncoveredFocus(previous, recording);
    if (!focus) throw new LlmError('all_covered', 'Every acceptance criterion is already covered.');
  }
  if (mode === 'retryBatch') {
    const b = (previous.batches || []).find((x) => x.index === params.batchIndex && x.status !== 'done');
    if (!b) throw new LlmError('no_batch', 'That batch has no failed cases to retry.');
    batchSpec = { ...b, total: previous.batches.length };
    // The retry uses the run's own model and options, so the batch matches the others.
    settings = { ...settings, model: previous.model || settings.model, generation: { ...settings.generation, ...pickOptions(previous.options) } };
  }
  const model = settings.model;
  const seed = previous ? previous.maskMap : null;
  const extras = { metadata, focus, maskSeed: seed, batchSpec };
  const req = buildGenerationRequest(settings, recording, extras);
  const run = await openRun(ctx, { settings, estimate: req.estimate, approval: params && params.budget });

  const n = batchSpec ? 1 : req.batches.length;
  const multi = batchSpec ? batchSpec.total > 1 : n > 1;
  const cases = [];
  const warnings = [];
  const states = [];
  let summary = '';
  let maskMap = req.maskMap;
  let firstError = null;
  const existingTitles = previous ? previous.testCases.map((c) => c.title) : [];

  for (let i = 0; i < n; i++) {
    const spec = batchSpec || req.batches[i];
    const label = multi ? `Batch ${spec.index + 1} of ${batchSpec ? batchSpec.total : n}` : 'Answer';
    const titles = [...existingTitles, ...cases.map((c) => c.title)];
    // Batch 2 onward (and a retry) lists the titles generated so far; the first batch of a new run has none.
    const msg = (multi && titles.length) || i > 0
      ? buildGenerationRequest(settings, recording, { ...extras, batchIndex: i, avoidTitles: titles })
      : { system: req.system, user: req.user, batchEstimate: req.batchEstimate, maskMap: req.maskMap };
    maskMap = mergeMaskMaps(maskMap, msg.maskMap);
    const state = { index: spec.index, firstId: spec.firstId, count: spec.count, byType: spec.byType, byPriority: spec.byPriority };
    ctx.progress(`${label}: waiting for ${model} (about ${msg.batchEstimate.inputTokens.toLocaleString('en-US')} input tokens)...`, { batch: spec.index + 1, batches: batchSpec ? batchSpec.total : n });
    try {
      const res = await run.call({ task: 'testcases', model, system: msg.system, user: msg.user, json: true, label, data: { batch: spec.index + 1, batches: batchSpec ? batchSpec.total : n } });
      ctx.progress(`${label}: checking the response...`);
      const suite = suiteFromText(res.text, { requested: spec.count, truncated: res.truncated, startId: spec.firstId });
      // GEN-05 / GEN-10 criterion ids the model invented are removed.
      const checked = dropUnknownCriteria(suite.testCases, req.criteria);
      if (checked.removed) suite.warnings.push(`${checked.removed} unknown acceptance criterion reference(s) were removed.`);
      if (!checked.cases.length) {
        throw new LlmError('no_cases', 'No valid test cases in the response. ' + suite.warnings.slice(0, 2).join(' '));
      }
      cases.push(...checked.cases);
      if (!summary) summary = suite.summary;
      warnings.push(...suite.warnings.map((w) => (multi ? `${label}: ${w}` : w)));
      states.push({ ...state, status: 'done', received: checked.cases.length });
    } catch (e) {
      const err = /** @type {any} */ (e);
      if (!firstError) firstError = err;
      const cancelled = err.code === 'cancelled' || ctx.signal.aborted;
      states.push({ ...state, status: cancelled ? 'cancelled' : 'failed', error: cancelled ? 'Cancelled.' : err.message, code: err.code || '' });
      if (cancelled || STOP_CODES.has(err.code)) {
        for (let j = i + 1; j < n; j++) {
          const b = req.batches[j];
          states.push({ index: b.index, firstId: b.firstId, count: b.count, byType: b.byType, byPriority: b.byPriority, status: cancelled ? 'cancelled' : 'notRun', error: cancelled ? 'Cancelled.' : err.message, code: err.code || '' });
        }
        break;
      }
    }
  }

  if (!cases.length) throw firstError || new LlmError('no_cases', 'No valid test cases in the response. Generate again or pick another model.');
  const totals = run.summary();
  // Owner decision 11: results hold what was sent (masked); the panel restores values locally.
  const remask = masking.createMasker({ detectors: settings.masking.detectors, seed: maskMap });
  const sentCriteria = req.criteria.map((c) => ({ id: c.id, text: remask.maskText(c.text) }));
  const failed = states.filter((s) => s.status !== 'done');
  const failText = failed.length ? ` ${failed.length} batch${failed.length === 1 ? '' : 'es'} did not finish; retry ${failed.length === 1 ? 'it' : 'them'} on the Results tab.` : '';

  if (mode === 'retryBatch') {
    const merged = {
      ...previous,
      testCases: [...previous.testCases, ...cases].sort(byId),
      original: appendOriginal(previous, cases),
      batches: previous.batches.map((b) => (b.index === batchSpec.index ? states[0] : b)),
      warnings: [...(previous.warnings || []), ...warnings],
      maskMap: mergeMaskMaps(previous.maskMap, maskMap),
      ...addRunTotals(previous, totals),
      updatedAt: Date.now(),
      changeLog: [...(previous.changeLog || []), { at: Date.now(), kind: 'retryBatch', text: `Batch ${batchSpec.index + 1} retried: ${cases.length} case(s) added.` }],
    };
    await setLocal(STORAGE_KEYS.results, merged);
    return { summaryText: `Batch ${batchSpec.index + 1} retried: ${cases.length} case(s) added.` };
  }

  if (mode === 'uncovered') {
    // GEN-10 append to the current results; the run's usage and warnings are added to it.
    const merged = {
      ...previous,
      testCases: [...previous.testCases, ...cases],
      original: appendOriginal(previous, cases),
      rtm: { criteria: sentCriteria },
      warnings: [...(previous.warnings || []), ...warnings.map((w) => `Uncovered criteria run: ${w}`)],
      maskMap: mergeMaskMaps(previous.maskMap, maskMap),
      ...addRunTotals(previous, totals),
      updatedAt: Date.now(),
      changeLog: [...(previous.changeLog || []), { at: Date.now(), kind: 'uncovered', text: `${cases.length} case(s) added for uncovered criteria.` }],
    };
    await setLocal(STORAGE_KEYS.results, merged);
    const still = traceability(sentCriteria, merged.testCases).uncovered;
    return { summaryText: `Added ${cases.length} case(s) for uncovered criteria.${still.length ? ` Still uncovered: ${still.join(', ')}.` : ' Every criterion is now covered.'}` };
  }

  // GEN-05: when every batch finished but some returned fewer cases, the IDs are renumbered so they stay
  // consecutive. With a failed batch, its ID range stays reserved for "Retry failed batch".
  cases.sort(byId);
  if (!failed.length && cases.some((c, i) => c.id !== formatId(req.startId + i))) {
    cases.forEach((c, i) => { c.id = formatId(req.startId + i); });
    if (multi) warnings.push('Some batches returned fewer cases than asked; the IDs were renumbered to stay consecutive.');
  }
  const now = Date.now();
  const selectedPacks = new Set(settings.packs.selected || []);
  const results = {
    id: `run-${now}`,
    createdAt: now,
    updatedAt: now,
    recordingId: recording.id,
    model,
    options: req.options,
    // Owner decision 31: the model and prompt-pack settings of the run.
    settingsUsed: {
      model,
      temperature: settings.temperature,
      reasoningEffort: settings.reasoningEffort,
      promptMode: settings.generation.promptMode,
      packs: effectivePacks(settings.packs.overrides, settings.packs.custom).filter((p) => selectedPacks.has(p.id)).map((p) => p.name),
      sections: req.sections,
      batchSize: multi ? req.batches[0].count : null,
    },
    context: req.context,
    summary,
    testCases: cases,
    // Owner decision 31: the original model output stays accessible after edits.
    original: { summary, testCases: structuredClone(cases) },
    batches: multi ? states : undefined,
    // Owner decision 17: login steps never reach the model.
    warnings: req.loginStepsRemoved ? [...warnings, `${req.loginStepsRemoved} recorded login step(s) were not sent; every case starts authenticated.`] : warnings,
    ...totals,
    excludedEvents: req.excludedEvents,
    maskedValues: req.maskedValues,
    maskMap,
    // Decision 100: local only, so later requests about these cases name no created record by its ID.
    createdRecords: req.createdRecords,
    promptMode: settings.generation.promptMode,
    systemReplaced: req.systemReplaced,
    rtm: { criteria: sentCriteria },
    changeLog: [],
  };
  await setLocal(STORAGE_KEYS.results, results);
  await chrome.storage.local.remove(STORAGE_KEYS.resultsUndo);
  return { summaryText: `Generated ${cases.length} test case(s).${failText}` };
}

/** GEN-06 The options of a run, applied to the settings for a retry. */
function pickOptions(o) {
  if (!o) return {};
  const out = {};
  for (const k of ['language', 'coverage', 'priorities', 'detail']) if (o[k] != null) out[k] = o[k];
  return out;
}

/** Owner decision 31: appended and retried cases are model output too. */
function appendOriginal(previous, cases) {
  const base = previous.original || { summary: previous.summary || '', testCases: [] };
  return { summary: base.summary, testCases: [...base.testCases, ...structuredClone(cases)].sort(byId) };
}

/**
 * Owner decision 11 Placeholder maps of two runs. The second run's masker is seeded with the first run's map, so a
 * placeholder means the same value in both; only new placeholders are added.
 */
export function mergeMaskMaps(a, b) {
  const out = [...(a || [])];
  const known = new Map(out.map((x) => [x.placeholder, x.value]));
  for (const x of b || []) if (!known.has(x.placeholder)) { out.push(x); known.set(x.placeholder, x.value); }
  return out;
}
