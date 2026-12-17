// AUTO-01..07, AUTO-09 automation script job. LLM-09 usage recorded after the call. Owner decisions 13 and 16.
import { STORAGE_KEYS, FRAMEWORKS } from '../shared/constants.js';
import { mergeRuns, fallbackScriptName } from '../shared/automation.js';
import { LlmError } from './llm/groq.js';
import { buildAutomationRequest } from './automate-input.js';
import { validateDataDriven } from '../shared/data-driven.js';
import { automationFromText } from './parse-automation.js';
import { getSettings, getLocal, setLocal } from './store.js';
import { openRun } from './model-call.js';
import { getRecording } from './recorder.js';

/**
 * AUTO-01..07 / AUTO-09 Automation job runner.
 * @param {{caseIds?:string[], continueRun?:boolean}} params `continueRun` appends to the current run ("Generate the
 *   remaining cases" after a truncated answer).
 * @param {{signal:AbortSignal, progress:(s:string)=>void}} ctx
 */
export async function runAutomate(params, ctx) {
  const settings = await getSettings();
  const results = await getLocal(STORAGE_KEYS.results);
  const caseIds = Array.isArray(params && params.caseIds) ? params.caseIds : [];
  if (!results || !results.testCases || !caseIds.length) throw new LlmError('no_cases', 'Select test cases on the Results tab first.');
  const recording = await getRecording();
  const req = buildAutomationRequest(settings, recording, results, caseIds);
  if (!req.cases.length) throw new LlmError('no_cases', 'The selected test cases are no longer in the results. Select them again on the Results tab.');
  const fwLabel = FRAMEWORKS[req.framework].label;
  // Owner decision 34: one run for the budget; every call recorded.
  const session = await openRun(ctx, { settings, estimate: req.estimate, approval: params && params.budget });
  ctx.progress(`Writing ${fwLabel} ${req.language} for ${req.cases.length} case(s) with ${settings.model} (about ${req.estimate.inputTokens.toLocaleString('en-US')} input tokens)...`);

  const res = await session.call({ task: 'automation', model: settings.model, system: req.system, user: req.user, json: true, label: 'Scripts' });

  ctx.progress('Checking the scripts...');
  const parse = (r, q) => automationFromText(r.text, {
    framework: q.framework,
    language: q.language,
    caseIds: q.caseIds,
    truncated: r.truncated,
    hasReference: q.hasReference,
    unstablePatterns: q.unstablePatterns,
    loginValues: q.loginValues,
    fallbackName: fallbackScriptName(q.context),
    grounding: q.grounding,
    recordIds: q.recordIds,
    reference: q.reference,
    recordingGaps: q.gapEvidence,
  });
  let run = parse(res, req);
  let truncated = res.truncated;
  // AUTO-04 / owner decision 32: code is the authority on provenance and completeness. An answer that fails the
  // checks falls back to separate tests (one more call in the same run, so the budget covers it).
  let dataCheck = null;
  if (req.dataDriven) {
    dataCheck = validateDataDriven({ files: run.files, groups: req.groups, cases: req.cases, caseIds: req.caseIds, sourceText: req.user, caseText: req.caseText, truncated: res.truncated });
    dataCheck.groups = req.groups;
    if (!dataCheck.ok) {
      ctx.progress('The data-driven answer did not pass the checks. Writing separate tests instead...');
      const plain = buildAutomationRequest(settings, recording, results, caseIds, { dataDriven: false });
      const res2 = await session.call({ task: 'automation', model: settings.model, system: plain.system, user: plain.user, json: true, label: 'Separate tests' });
      run = parse(res2, plain);
      truncated = res2.truncated;
      run.warnings.unshift(`Data-driven consolidation did not pass the checks, so the cases were generated as separate tests (owner decision 32): ${dataCheck.problems.slice(0, 5).join(' ')}${dataCheck.problems.length > 5 ? ` (${dataCheck.problems.length - 5} more)` : ''}`);
      dataCheck = { ...dataCheck, fellBack: true };
    } else if (!dataCheck.consolidated.length) {
      run.warnings.push(req.groups.length ? 'Data-driven: the model kept every case as a separate test.' : 'Data-driven: no selected cases have the same steps, so each case is a separate test.');
    }
  }
  if (!run.files.length && !truncated) {
    throw new LlmError('no_files', 'No script files in the response. ' + run.warnings.slice(0, 2).join(' ') + ' Generate again or pick another model.');
  }
  if (req.loginStepsRemoved) run.warnings.push(`${req.loginStepsRemoved} recorded login step(s) were not sent; the login strategy replaces them (AUTO-05).`);
  if (req.recordingMismatch) run.warnings.push('The test cases were generated from a different recording than the one used for locators.');

  const totals = session.summary();

  let stored = {
    id: `auto-${Date.now()}`,
    createdAt: Date.now(),
    resultsId: results.id,
    recordingId: recording ? recording.id : null,
    model: settings.model,
    framework: req.framework,
    frameworkLabel: fwLabel,
    language: req.language,
    loginStrategy: settings.automation.loginStrategy,
    caseIds: req.caseIds,
    context: req.context,
    truncated,
    // AUTO-03 / AUTO-04 what was asked and what code decided.
    structure: req.structure,
    pages: req.pages,
    dataDriven: req.dataDriven,
    dataCheck,
    ...run,
    // AUTO-07 gaps known from the recording itself (closed shadow roots, locators that are not unique or cannot be
    // expressed in the framework), listed whether or not the model repeated them.
    recordingGaps: req.stepGaps,
    ...totals,
    maskMap: req.maskMap,
  };
  const prev = await getLocal(STORAGE_KEYS.automation);
  if (params.continueRun && prev && prev.framework === stored.framework && prev.language === stored.language && prev.files) {
    stored = mergeRuns(prev, stored);
  }
  await setLocal(STORAGE_KEYS.automation, stored);
  const n = run.files.length;
  return { summaryText: `Generated ${n} script file${n === 1 ? '' : 's'}${run.missingCases.length ? `; ${run.missingCases.length} case(s) missing` : ''}.` };
}
