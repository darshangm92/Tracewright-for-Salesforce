// TOOL-02 Bug report request: the code-owned facts, masked (SEC-02), the messages and the estimate. Pure: shared by the
// job and the Tools tab (the estimate before Generate, decision 37).
import { masking } from '../shared/dual.js';
import { withoutFakePaths } from '../shared/fake-path.js';
import { recordIdEvidence } from '../shared/record-ids.js';
import { recordRefs, sendableText } from '../shared/record-refs.js';
import { bugFacts, BUG_DESCRIPTION_MAX } from '../shared/bug-report.js';
import { splitLoginSteps, withoutLoginSnapshots } from '../shared/automation.js';
import { effectiveSfConfig } from '../shared/settings.js';
import { buildBugReportPrompt } from './prompts/bugreport.js';
import { estimateRun } from './llm/usage.js';

const BUG_OUTPUT_TOKENS = 600;

function latestContext(recording) {
  const snaps = (recording && recording.snapshots) || [];
  const c = snaps.length ? snaps[snaps.length - 1].context : null;
  return { ...(c || {}), ...((recording && recording.contextOverride) || {}) };
}

/**
 * TOOL-02 Build the request.
 * @param {any} settings
 * @param {any} recording
 * @param {{from:number, to:number, shotIds?:string[], errorIds?:string[], browser?:string, description:string, date?:Date}} p
 */
export function buildBugRequest(settings, recording, p) {
  if (!recording || !recording.events || !recording.events.length) throw new Error('Record a flow first, or open one from the library.');
  const description = String(p.description || '').trim().slice(0, BUG_DESCRIPTION_MAX);
  const login = splitLoginSteps(recording.events, effectiveSfConfig(settings).login);
  const context = latestContext(withoutLoginSnapshots(recording, effectiveSfConfig(settings).login)); // decision 159
  const facts = bugFacts(recording, {
    from: p.from, to: p.to, shotIds: p.shotIds, errorIds: p.errorIds, browser: p.browser,
    loginIds: login.removed.map((e) => e.id), objectName: context.objectApiName || context.pageType || '', date: p.date,
  });
  const masker = masking.createMasker({ detectors: settings.masking.detectors });
  const factsMasked = masker.maskDeep(facts);
  const descriptionMasked = masker.maskText(description);
  const built = buildBugReportPrompt({ description: descriptionMasked, facts: factsMasked, context: masker.maskDeep({ objectApiName: context.objectApiName || '', pageType: context.pageType || '' }) });
  // Decision 100: the facts of the report keep the real record; only the message to the model does not name it.
  const refs = recordRefs(recordIdEvidence(recording.events, effectiveSfConfig(settings)).created);
  const prompt = { ...built, user: sendableText(withoutFakePaths(built.user), refs) }; // decisions 86 and 100
  const estimate = estimateRun({ system: prompt.system, user: prompt.user, expectedOutput: BUG_OUTPUT_TOKENS, model: settings.model, pricing: settings.pricing, tpmLimits: settings.tpmLimits });
  return { system: prompt.system, user: prompt.user, promptVersion: prompt.version, estimate, model: settings.model, facts: factsMasked, description: descriptionMasked, maskMap: masker.mapping(), recordRefs: refs };
}
