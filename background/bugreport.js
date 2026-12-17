// TOOL-02 Bug report job: one model call through the shared wrapper (decision 34) for the interpretive fields; the
// facts come from code (decision 41). The report is stored masked with its own placeholder map (decision 11); the
// panel restores values locally. The tester reviews it before export.
import { STORAGE_KEYS } from '../shared/constants.js';
import { processBugDraft } from '../shared/bug-report.js';
import { resolveRecordRefs } from '../shared/record-refs.js';
import { LlmError } from './llm/groq.js';
import { parseModelJson } from './llm/json.js';
import { buildBugRequest } from './bug-input.js';
import { getSettings, setLocal } from './store.js';
import { openRun } from './model-call.js';
import { getRecording } from './recorder.js';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

/**
 * @param {{from:number, to:number, shotIds?:string[], errorIds?:string[], browser?:string, description:string, budget?:any}} params
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 */
export async function runBugReport(params, ctx) {
  const settings = await getSettings();
  const recording = await getRecording();
  if (!String(params.description || '').trim()) throw new LlmError('bad_input', 'Describe what went wrong first.');
  let req;
  try { req = buildBugRequest(settings, recording, params); } catch (e) { throw new LlmError('bad_input', /** @type {Error} */ (e).message); }
  const run = await openRun(ctx, { settings, estimate: req.estimate, approval: params.budget });
  ctx.progress(`Drafting the bug report with ${req.model}...`);
  const res = await run.call({ task: 'bugreport', model: req.model, system: req.system, user: req.user, json: true, label: 'Bug report' });
  const parsed = parseModelJson(res.text);
  if (!parsed.ok || !parsed.value) throw new LlmError('bad_json', 'The draft could not be read. Generate again, or choose another model.');
  // Decision 100: a defect report is about the record that was recorded, so its ID is put back for the reader.
  const out = processBugDraft(resolveRecordRefs(parsed.value, req.recordRefs));
  if (!out.ok) throw new LlmError('bad_json', out.error);
  const totals = run.summary();
  await setLocal(STORAGE_KEYS.bugReport, {
    id: uid(),
    createdAt: Date.now(),
    model: req.model,
    promptVersion: req.promptVersion,
    facts: req.facts,
    description: req.description,
    draft: out.draft,
    reviewed: false,
    edited: false,
    warnings: out.warnings,
    maskMap: req.maskMap,
    usage: totals.usage,
    costUsd: totals.costUsd,
    priceVerified: totals.priceVerified,
    calls: totals.calls,
  });
  return { ok: true };
}
