// TOOL-01 Data setup request: the masked inputs, the provenance corpus (owner decision 40), the messages and the
// estimate. Pure: shared by the job and the Tools tab (estimate before Generate, decision 37).
import { masking } from '../shared/dual.js';
import { withoutFakePaths } from '../shared/fake-path.js';
import { recordIdEvidence } from '../shared/record-ids.js';
import { recordRefs, sendableText } from '../shared/record-refs.js';
import { formatMetadataBlock, observedFields } from '../shared/metadata.js';
import { splitLoginSteps, withoutLoginSnapshots } from '../shared/automation.js';
import { effectiveSfConfig } from '../shared/settings.js';
import { formatSteps } from './prompts/testcases.js';
import { buildDataSetupPrompt } from './prompts/datasetup.js';
import { estimateRun } from './llm/usage.js';
import { dataSetupExecution } from '../shared/data-tree.js';

const DATA_OUTPUT_TOKENS = 1500;

function latestContext(recording) {
  const snaps = (recording && recording.snapshots) || [];
  const c = snaps.length ? snaps[snaps.length - 1].context : null;
  return { ...(c || {}), ...((recording && recording.contextOverride) || {}) };
}

/** SF-06 / TOOL-01 the CPQ note applies when the recording or context is CPQ. */
export function isCpq(recording, context) {
  const prod = (recording && recording.contextOverride && recording.contextOverride.product) || (recording && recording.detectedProduct) || (context && context.product) || '';
  return prod === 'cpq' || /^SBQQ__/i.test((context && context.objectApiName) || '');
}

/**
 * TOOL-01 Build the request. Refused without imported metadata. Owner decision 45: generation is allowed on any org;
 * `execution` says whether the output may be executed through Tracewright (never on Production or an unclassified
 * org).
 * @param {any} settings
 * @param {any} stored the recording
 * @param {any} results current results (cases are stored masked with results.maskMap), or null
 * @param {any[]} metadataEntries imported metadata for the recording's org host
 */
export function buildDataSetupRequest(settings, stored, results, metadataEntries) {
  const recording = withoutLoginSnapshots(stored, effectiveSfConfig(settings).login); // decision 159
  if (!recording || !recording.events || !recording.events.length) throw new Error('Record a flow first, or open one from the library.');
  const entries = metadataEntries || [];
  if (!entries.length) throw new Error('Import field metadata for the objects to create on the Context tab first ("sf sobject describe"). Field API names come only from imported metadata.');
  const masker = masking.createMasker({ detectors: settings.masking.detectors, seed: (results && results.maskMap) || [] });
  const login = splitLoginSteps(recording.events, effectiveSfConfig(settings).login);
  const steps = masker.maskText(withoutFakePaths(formatSteps(login.kept.filter((e) => !e.ignored)))); // decision 86
  const context = latestContext(recording);
  const contextMasked = masker.maskDeep({ orgType: (recording.org && recording.org.orgType) || '', objectApiName: context.objectApiName || '', recordName: context.recordName || '', product: isCpq(recording, context) ? 'cpq' : (context.product || '') });
  const cases = ((results && results.testCases) || []).slice(0, 50).map((c) => ({ id: c.id, title: c.title, preconditions: c.preconditions || [], dataSetup: c.dataSetup || [], testData: c.testData || [] }));
  const objectBlocks = entries.map((e) => {
    const obs = observedFields(recording, e.object.name);
    return masker.maskText(formatMetadataBlock(e, { observedNames: obs.names, observedLabels: obs.labels, selected: e.selected || [] }).text);
  });
  const built = buildDataSetupPrompt({ objectBlocks, steps, cases, context: contextMasked });
  // Decision 100: the message only; the provenance corpus below keeps the recorded values.
  const refs = recordRefs(results && results.createdRecords, recordIdEvidence(recording.events, effectiveSfConfig(settings)).created);
  const prompt = { ...built, user: sendableText(withoutFakePaths(built.user), refs) };
  // Owner decision 40 provenance: recorded steps and values, the cases, the context and snapshot values, masked alike.
  const snapValues = ((recording.snapshots || []).flatMap((s) => (s.fields || []).map((f) => `${f.label}: ${f.value || ''}`)));
  const corpusTexts = [steps, withoutFakePaths(JSON.stringify(cases)), JSON.stringify(contextMasked), masker.maskText(withoutFakePaths(snapValues.join('\n')))];
  const estimate = estimateRun({ system: prompt.system, user: prompt.user, expectedOutput: DATA_OUTPUT_TOKENS, model: settings.model, pricing: settings.pricing, tpmLimits: settings.tpmLimits });
  return {
    system: prompt.system, user: prompt.user, promptVersion: prompt.version, estimate, model: settings.model,
    maskMap: masker.mapping(), corpusTexts, caseIds: cases.map((c) => c.id), objects: entries.map((e) => e.object.name), cpq: isCpq(recording, context),
    execution: dataSetupExecution(recording.org, effectiveSfConfig(settings).dataSetup),
    apexGuard: (effectiveSfConfig(settings).dataSetup || {}).apexGuard || null,
  };
}
