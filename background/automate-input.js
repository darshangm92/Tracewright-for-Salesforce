// AUTO-01, AUTO-02, AUTO-05, AUTO-09, owner decision 16: assemble the automation input from settings, the recording
// and the selected cases. Pure: shared by the automate job and the Automation tab estimate.
import { FRAMEWORKS, AUTOMATION_TOKENS_BASE, AUTOMATION_TOKENS_PER_CASE } from '../shared/constants.js';
import { masking } from '../shared/dual.js';
import { withoutFakePaths } from '../shared/fake-path.js';
import { effectiveSfConfig } from '../shared/settings.js';
import { splitLoginSteps, withoutLoginSnapshots } from '../shared/automation.js';
import { groundingEvidence } from '../shared/grounding.js';
import { recordIdEvidence } from '../shared/record-ids.js';
import { recordRefs, sendableText, withoutCreatedIds, refMaskEntries } from '../shared/record-refs.js';
import { buildAutomationPrompt, formatCases } from './prompts/automation.js';
import { generationContext } from './generate-input.js';
import { estimateRun } from './llm/usage.js';

/** Effective Salesforce config (shared with test case generation, owner decision 17). */
export const effectiveConfig = effectiveSfConfig;

/** AUTO-01 The framework and language to generate, falling back to the defaults when the stored pair is invalid. */
export function automationTarget(settings) {
  const a = settings.automation || {};
  const framework = FRAMEWORKS[a.framework] ? a.framework : 'playwright';
  const langs = FRAMEWORKS[framework].languages;
  const language = langs.includes(a.language) ? a.language : langs[0];
  return { framework, language };
}

/** AUTO-02 The saved reference script for a framework and language. */
export function referenceKey(framework, language) {
  return `${framework}:${language}`;
}

/** AUTO-09 Expected output tokens: a base for imports and helpers plus a share per case. */
export function expectedAutomationTokens(caseCount) {
  return AUTOMATION_TOKENS_BASE + AUTOMATION_TOKENS_PER_CASE * caseCount;
}

/**
 * AUTO-01..07 / SEC-02 / decision 16 / LLM-08 Build the masked automation messages and the pre-flight estimate.
 * The masker continues the generation run's mapping, so a value keeps its placeholder from the test cases.
 * @param {any} settings merged settings
 * @param {any} stored current recording
 * @param {any} results current test case results
 * @param {string[]} caseIds selected case ids
 * @param {{dataDriven?:boolean}} [over] AUTO-04 / decision 32 fallback: generate again without data-driven
 */
export function buildAutomationRequest(settings, stored, results, caseIds, over = {}) {
  const { framework, language } = automationTarget(settings);
  const cfg = effectiveConfig(settings);
  const recording = withoutLoginSnapshots(stored, cfg.login); // decision 159
  const wanted = new Set(caseIds || []);
  const cases = ((results && results.testCases) || []).filter((c) => wanted.has(c.id));
  const reference = String(((settings.automation || {}).references || {})[referenceKey(framework, language)] || '');
  const split = splitLoginSteps((recording && recording.events) || [], cfg.login);
  const snaps = (recording && recording.snapshots) || [];
  const context = generationContext(recording) || (results && results.context) || null;
  const snapshot = snaps[snaps.length - 1] || null;
  const prompt = buildAutomationPrompt({
    framework,
    language,
    cases,
    events: split.kept,
    loginStepsRemoved: split.removed.length,
    context,
    snapshot,
    reference,
    loginStrategy: (settings.automation || {}).loginStrategy || 'frontdoor',
    sfConfig: cfg,
    // AUTO-03 / AUTO-04 options.
    structure: (settings.automation || {}).structure === 'pom' ? 'pom' : 'single',
    dataDriven: over.dataDriven != null ? over.dataDriven : !!(settings.automation || {}).dataDriven,
    recordedOn: recording && recording.startedAt ? new Date(recording.startedAt).toISOString().slice(0, 10) : '',
  });
  const masker = masking.createMasker({ detectors: settings.masking.detectors, seed: (results && results.maskMap) || [] });
  // Decision 100: what is sent names no created record by its ID. `evidenceText` is the same message with the recorded
  // values; the local checks read it, so cleaning the request cannot make an answer look better supported.
  const recordIds = recordIdEvidence((recording && recording.events) || [], cfg);
  const refs = recordRefs(results && results.createdRecords, recordIds.created);
  const evidenceText = masker.maskText(withoutFakePaths(prompt.user)); // decision 86
  const user = masker.maskText(sendableText(withoutFakePaths(prompt.user), refs));
  const system = withoutCreatedIds(prompt.system, refs);
  // Decision 92: masked like the message, because one without a sentence in the answer becomes a TODO in the code.
  const gapEvidence = prompt.stepGaps.map((g) => masker.maskText(withoutCreatedIds(withoutFakePaths(g), refs)));
  const estimate = estimateRun({
    system,
    user,
    expectedOutput: expectedAutomationTokens(cases.length),
    model: settings.model,
    pricing: settings.pricing,
    tpmLimits: settings.tpmLimits,
  });
  return {
    framework,
    language,
    system,
    user,
    cases,
    caseIds: prompt.caseIds,
    hasReference: prompt.hasReference,
    loginStepsRemoved: split.removed.length,
    loginValues: split.typedValues,
    stepGaps: prompt.stepGaps,
    gapEvidence,
    excludedEvents: prompt.excludedEvents,
    context,
    unstablePatterns: cfg.unstablePatterns,
    estimate,
    // Owner decision 16: kept locally with the scripts to restore values in "Original values" mode; never sent.
    maskMap: masker.mapping(),
    maskedValues: masker.mapping().length - ((results && results.maskMap) || []).length,
    recordingMismatch: !!(results && recording && results.recordingId && recording.id && results.recordingId !== recording.id),
    // AUTO-03 / AUTO-04 (owner decision 32): what code decided, for the run and the checks.
    structure: prompt.structure,
    pages: prompt.pages,
    dataDriven: prompt.dataDriven,
    groups: prompt.groups,
    // GRD-02 / decision 78 (E): what the grounding check compares the answer with. Local only, never sent.
    grounding: groundingEvidence({ steps: prompt.stepEvents, snapshot, promptText: `${prompt.system}\n${evidenceText}`, sfConfig: cfg, maskMap: [...masker.mapping(), ...refMaskEntries(refs)], framework, language }),
    // Owner decision 97: the records this recording created, for the hardcoded ID check. Local only, never sent.
    // Decision 98: the libraries of the team's reference script are not foreign. Local only (the prompt has it already).
    reference: prompt.hasReference ? reference : '',
    recordIds,
    // Decision 100: which reference stands for which record. Local only, never sent.
    recordRefs: refs,
    // Owner decision 32: one case's own text (masked like the prompt), for expected-result columns.
    caseText: (id) => masker.maskText(formatCases(cases.filter((c) => c.id === id))),
  };
}
