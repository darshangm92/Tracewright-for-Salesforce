// GEN-08 regenerate one case and GEN-09 review: assemble the masked messages and the estimates. Pure: shared by the
// jobs and the Results tab (reviewer line, budget estimates).
import { REVIEW_TOKENS_BASE, REVIEW_TOKENS_PER_CASE, CHANGE_NOTE_MAX } from '../shared/constants.js';
import { masking } from '../shared/dual.js';
import { withoutFakePaths } from '../shared/fake-path.js';
import { effectiveSfConfig } from '../shared/settings.js';
import { splitLoginSteps, withoutLoginSnapshots } from '../shared/automation.js';
import { recordIdEvidence } from '../shared/record-ids.js';
import { recordRefs, sendableText } from '../shared/record-refs.js';
import { isRequired } from '../shared/metadata.js';
import { groundCases } from '../shared/case-grounding.js';
import { buildReviewPrompt } from './prompts/review.js';
import { buildRegeneratePrompt } from './prompts/regenerate.js';
import { buildGenerationRequest, recordingObjects } from './generate-input.js';
import { estimateRun, expectedOutputTokens } from './llm/usage.js';

/** Local-only flags are not sent to the model. */
export function caseForModel(c) {
  const { edited, manual, ...rest } = c || {};
  return rest;
}

/** The recording a run came from, or null when the current recording is another one. */
function sameRecording(results, recording) {
  return recording && results && recording.id && recording.id === results.recordingId ? recording : null;
}

/** Decision 100 The created records of a run: as stored with it, and as its recording shows them. */
function refsOf(settings, results, recording) {
  return recordRefs(results.createdRecords, recording ? recordIdEvidence(recording.events, effectiveSfConfig(settings)).created : []);
}

/**
 * GEN-09 / plan assumption 7 Required field labels the judge checks for negative cases: required snapshot fields and
 * fields required on create in the imported metadata for the recording's objects.
 */
export function requiredFieldLabels(recording, metadata) {
  const out = new Set();
  for (const s of (recording && recording.snapshots) || []) for (const f of s.fields || []) if (f.required && f.label) out.add(f.label);
  const objects = new Set([...recordingObjects(recording)].map((o) => o.toLowerCase()));
  for (const m of metadata || []) {
    if (!m.object || !objects.has(String(m.object.name).toLowerCase())) continue;
    for (const f of m.fields || []) if (isRequired(f)) out.add(f.label || f.name);
  }
  return [...out];
}

/**
 * GEN-09 Review request: the masked cases (they are stored masked), the recorded steps and snapshot fields of the
 * run's recording (masked), criteria and required fields.
 * @param {any} settings
 * @param {any} results
 * @param {any} recording current recording (used only when it is the run's)
 * @param {string} model the review model (owner decision 30)
 * @param {any[]} [metadata]
 */
export function buildReviewRequest(settings, results, recording, model, metadata) {
  const rec = withoutLoginSnapshots(sameRecording(results, recording), effectiveSfConfig(settings).login); // decision 159
  const events = rec ? splitLoginSteps(rec.events || [], effectiveSfConfig(settings).login).kept : [];
  const snaps = (rec && rec.snapshots) || [];
  const snap = snaps[snaps.length - 1];
  const cases = (results.testCases || []).map(caseForModel);
  const prompt = buildReviewPrompt({
    cases,
    events,
    snapshotFields: snap ? snap.fields || [] : [],
    context: results.context || null,
    criteria: (results.rtm && results.rtm.criteria) || [],
    requiredFields: rec ? requiredFieldLabels(rec, metadata) : [],
    language: results.options && results.options.language,
    // GRD-03 compared with the run's own recording only; masked below with the rest of the message.
    hints: groundCases(cases, rec, metadata || [], (results.rtm && results.rtm.criteria) || []),
  });
  // SEC-02: everything sent is masked; the run's placeholders are reused.
  const masker = masking.createMasker({ detectors: settings.masking.detectors, seed: results.maskMap || [] });
  const user = masker.maskText(sendableText(withoutFakePaths(prompt.user), refsOf(settings, results, rec))); // decisions 86 and 100
  const estimate = estimateRun({
    system: prompt.system, user, expectedOutput: REVIEW_TOKENS_BASE + REVIEW_TOKENS_PER_CASE * cases.length,
    model, pricing: settings.pricing, tpmLimits: settings.tpmLimits,
  });
  return { system: prompt.system, user, estimate, model, caseIds: cases.map((c) => c.id), cases, maskMap: masker.mapping(), withRecording: !!rec };
}

/**
 * GEN-08 Regenerate request: the case (masked), the note (masked with the run's placeholders), and the same context
 * as generation (the generation user message for the run's recording, without its final instruction).
 * @param {any} settings
 * @param {any} results
 * @param {any} recording
 * @param {string} caseId
 * @param {string} note
 * @param {{metadata?:any[], issues?:string[]}} [extras]
 */
export function buildRegenerateRequest(settings, results, recording, caseId, note, extras = {}) {
  const c = (results.testCases || []).find((x) => x.id === caseId);
  if (!c) throw new Error(`${caseId} is no longer in the results.`);
  const rec = sameRecording(results, recording);
  let context;
  if (rec) {
    // The run's own options (language, coverage) with one case, so the context matches the generation.
    const s = { ...settings, generation: { ...settings.generation, ...(results.options || {}), maxCases: 5 } };
    const gen = buildGenerationRequest(s, rec, { metadata: extras.metadata || [], maskSeed: results.maskMap || [] });
    context = gen.user.replace(/\n*Generate exactly \d+ test cases[^\n]*$/, '');
  } else {
    const ctx = results.context || {};
    context = ['## Salesforce context', ...Object.entries(ctx).filter(([, v]) => v && typeof v !== 'object').map(([k, v]) => `- ${k}: ${v}`),
      '', 'The recording of this run is not open, so its steps are not included. Keep the case grounded in what it already says.'].join('\n');
  }
  const prompt = buildRegeneratePrompt({
    testCase: caseForModel(c),
    note: String(note || '').slice(0, CHANGE_NOTE_MAX),
    context,
    criteria: (results.rtm && results.rtm.criteria) || [],
    language: results.options && results.options.language,
    issues: extras.issues,
  });
  const masker = masking.createMasker({ detectors: settings.masking.detectors, seed: results.maskMap || [] });
  const user = masker.maskText(sendableText(withoutFakePaths(prompt.user), refsOf(settings, results, rec))); // decisions 86 and 100
  const model = results.model || settings.model;
  const estimate = estimateRun({
    system: prompt.system, user, expectedOutput: expectedOutputTokens(1, results.options && results.options.detail),
    model, pricing: settings.pricing, tpmLimits: settings.tpmLimits,
  });
  return { system: prompt.system, user, estimate, model, maskMap: masker.mapping(), noteMasked: masker.maskText(String(note || '').slice(0, CHANGE_NOTE_MAX)), withRecording: !!rec };
}
