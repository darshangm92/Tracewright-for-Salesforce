// TOOL-03 Model comparison job (owner decision 42). The same generation runs for 2 or 3 models, one after another
// (rate limits respected by the client); code computes the objective measures; one independent judge scores each
// suite with the same rubric and prompt, model names hidden and the order shuffled. Everything is one budget run
// (decision 34). The result is kept apart from the current results and the history until one suite is opened.
import { STORAGE_KEYS, DEFAULT_MODELS } from '../shared/constants.js';
import { availableModels } from '../shared/local-model.js';
import { compareJudge, suiteMeasures, judgingOrder, suiteLabel, COMPARE_MODELS_MIN, COMPARE_MODELS_MAX } from '../shared/compare.js';
import { matchTitles } from '../shared/title-match.js';
import { processReview } from '../shared/review.js';
import { formatId } from '../shared/testcases.js';
import { LlmError } from './llm/groq.js';
import { parseModelJson } from './llm/json.js';
import { buildCompareRequest } from './compare-input.js';
import { buildGenerationRequest } from './generate-input.js';
import { buildReviewRequest } from './quality-input.js';
import { suiteFromText } from './parse-suite.js';
import { getSettings, getLocal, setLocal, cloudModels } from './store.js';
import { openRun } from './model-call.js';
import { getRecording } from './recorder.js';
import { listMetadata } from './metadata.js';

const STOP_CODES = new Set(['auth', 'no_key', 'budget', 'cancelled']);
/** Decision 78 (H): 2 since the test case and review prompts use the shared persona (PRM-01). */
export const COMPARE_PROMPT_VERSION = 4; // decision 100: created records are named by reference

/**
 * @param {{models:string[], review?:boolean, budget?:any}} params
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 */
export async function runCompare(params, ctx) {
  const settings = await getSettings();
  const recording = await getRecording();
  if (!recording || !recording.events || !recording.events.length) throw new LlmError('no_recording', 'Record a flow first.');
  const models = [...new Set(params.models || [])];
  if (models.length < COMPARE_MODELS_MIN || models.length > COMPARE_MODELS_MAX) throw new LlmError('bad_input', `Pick ${COMPARE_MODELS_MIN} or ${COMPARE_MODELS_MAX} different models.`);
  const cache = await getLocal(STORAGE_KEYS.models);
  // LLM-10: local models count as available when the local provider is on.
  const available = availableModels(cache, await getLocal(STORAGE_KEYS.localModels), settings, DEFAULT_MODELS, await cloudModels());
  const judge = params.review === false ? { model: null, auto: false, error: '' } : compareJudge(settings.tools.compareJudge, models, available);
  if (params.review !== false && !judge.model) throw new LlmError('judge', judge.error);
  const metadata = recording.org && recording.org.host ? (await listMetadata(recording.org.host)).entries : [];
  const plan = buildCompareRequest(settings, recording, metadata, models, judge.model);
  const run = await openRun(ctx, { settings, estimate: plan.estimate, approval: params.budget });
  const suites = [];
  let stop = null;
  for (let m = 0; m < plan.perModel.length; m++) {
    const { model, settings: s, req } = plan.perModel[m];
    const label = suiteLabel(m);
    if (stop) { suites.push({ label, model, status: 'notRun', error: stop.message, testCases: [] }); continue; }
    const cases = [];
    const warnings = [];
    const calls = [];
    try {
      for (let i = 0; i < req.batches.length; i++) {
        const b = req.batches[i];
        const msg = i === 0 ? req : buildGenerationRequest(s, recording, { metadata, batchIndex: i, avoidTitles: cases.map((c) => c.title) });
        ctx.progress(`Model ${m + 1} of ${models.length} (${model})${req.batches.length > 1 ? `, batch ${i + 1} of ${req.batches.length}` : ''}: waiting...`);
        const res = await run.call({ task: 'testcases', model, system: msg.system, user: msg.user, json: true, label: `${model}${req.batches.length > 1 ? `, batch ${i + 1}` : ''}` });
        calls.push(res.record);
        const suite = suiteFromText(res.text, { requested: b.count, truncated: res.truncated, startId: b.firstId });
        cases.push(...suite.testCases);
        warnings.push(...suite.warnings);
      }
      cases.forEach((c, i) => { c.id = formatId(i + 1); });
      const measures = suiteMeasures({ testCases: cases, warnings }, { requested: req.options.maxCases, coverage: req.options.coverage, criteria: req.criteria.map((c) => c.id), corpus: req.user });
      suites.push({
        label, model, status: cases.length ? 'done' : 'failed', error: cases.length ? '' : 'No valid test cases in the answer.', testCases: cases, warnings, measures,
        durationMs: calls.reduce((n, c) => n + (c.durationMs || 0), 0),
        usage: { inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0), outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0) },
        costUsd: calls.some((c) => c.costUsd == null) ? null : calls.reduce((n, c) => n + c.costUsd, 0),
        calls, options: req.options, context: req.context, criteria: req.criteria, maskMap: req.maskMap, createdRecords: req.createdRecords,
      });
    } catch (e) {
      const err = /** @type {any} */ (e);
      suites.push({ label, model, status: 'failed', error: err.message, testCases: cases, warnings, calls });
      if (STOP_CODES.has(err.code) || ctx.signal.aborted) stop = err;
    }
  }
  const done = suites.filter((x) => x.status === 'done');
  if (!done.length) throw stop || new LlmError('no_cases', 'No model returned usable test cases.');
  // Owner decision 42: one judge, same rubric and prompt for every suite, names hidden, order shuffled.
  const order = judgingOrder(done.length).map((i) => done[i].label);
  if (judge.model && !stop) {
    for (let k = 0; k < order.length; k++) {
      const suite = done.find((x) => x.label === order[k]);
      ctx.progress(`Judge ${judge.model}: suite ${k + 1} of ${order.length}...`);
      const rr = buildReviewRequest(settings, { testCases: suite.testCases, maskMap: suite.maskMap, createdRecords: suite.createdRecords, recordingId: recording.id, context: suite.context, rtm: { criteria: suite.criteria }, options: suite.options }, recording, judge.model, metadata);
      try {
        const res = await run.call({ task: 'review', model: judge.model, system: rr.system, user: rr.user, json: true, label: `Judge, suite ${k + 1}` });
        const parsed = parseModelJson(res.text);
        const out = parsed.ok && parsed.value ? processReview(parsed.value, rr.cases, { criteria: suite.criteria.map((c) => c.id) }) : null;
        suite.review = out ? { overallScore: out.review.overallScore, scored: Object.keys(out.review.cases).length, costUsd: res.costUsd } : { error: 'The judge\'s answer could not be read.' };
      } catch (e) {
        const err = /** @type {any} */ (e);
        suite.review = { error: err.message };
        if (STOP_CODES.has(err.code) || ctx.signal.aborted) break;
      }
    }
  }
  const matches = [];
  for (let i = 0; i < done.length; i++) {
    for (let j = i + 1; j < done.length; j++) matches.push({ a: done[i].label, b: done[j].label, ...matchTitles(done[i].testCases, done[j].testCases) });
  }
  const totals = run.summary();
  await setLocal(STORAGE_KEYS.comparison, {
    id: `cmp-${Date.now()}`, createdAt: Date.now(), recordingId: recording.id, promptVersion: COMPARE_PROMPT_VERSION,
    judge: judge.model ? { model: judge.model, auto: judge.auto } : null, judgingOrder: order, suites, matches,
    usage: totals.usage, costUsd: totals.costUsd, priceVerified: totals.priceVerified, calls: totals.calls,
    stopped: stop ? stop.message : '',
  });
  return { summaryText: `Compared ${done.length} of ${models.length} models.` };
}
