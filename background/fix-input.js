// AUTO-08 Fix with AI: assemble the masked messages and the estimate. Pure: shared by the job and the Automation tab.
import { FIX_TOKENS } from '../shared/constants.js';
import { masking } from '../shared/dual.js';
import { withoutFakePaths } from '../shared/fake-path.js';
import { recordRefs, sendableText, resolveRecordRefs } from '../shared/record-refs.js';
import { fixOccurrences } from '../shared/automation.js';
import { buildFixPrompt } from './prompts/fix-locator.js';
import { estimateRun } from './llm/usage.js';

const GROUNDING_TODO = /^\s*(?:\/\/|#)\s*TODO: (?:Locator \S+|URL) is not in the recording: /;

/** The text to look for in the code: the role's name, or the locator value. */
function needles(loc) {
  const out = [];
  if (loc.strategy === 'role' && loc.name) out.push(String(loc.name));
  else if (loc.value) out.push(String(loc.value));
  return out.filter((n) => n.length >= 2);
}

/**
 * AUTO-08 The code lines that use a locator, in the files it is used in (all files when `usedIn` names none).
 * @returns {{file:string, line:number, text:string}[]}
 */
export function codeLinesFor(run, loc, max = 12) {
  const used = (loc.usedIn || []).map((u) => String(u).replace(/\.[a-z]+$/i, ''));
  const inUse = (f) => used.some((u) => u && (String(f.path || '').includes(u) || String(f.name || '').includes(u.split('/').pop())));
  const files = (run.files || []).filter(inUse);
  const pool = files.length ? files : run.files || [];
  const ns = needles(loc);
  const out = [];
  for (const f of pool) {
    String(f.content || '').split('\n').forEach((text, i) => {
      // GRD-02: the decision 72 TODO comment names the value but is not code that uses it.
      if (GROUNDING_TODO.test(text)) return;
      if (out.length < max && ns.some((n) => text.includes(n))) out.push({ file: f.name || f.path, line: i + 1, text: text.trim() });
    });
  }
  return out;
}

/**
 * AUTO-08 Fix request: the locator, its intent and result, the code lines, and the area snapshot, all masked with the
 * run's placeholders (SEC-02).
 * @param {any} settings
 * @param {any} run the automation run (files stored masked)
 * @param {any} loc the broken locator
 * @param {{text:string, detail?:string}} verification
 * @param {any} area the snapshot from the page (original values: masked here)
 * @param {any} [previous]
 */
export function buildFixRequest(settings, run, loc, verification, area, previous) {
  const prompt = buildFixPrompt({
    framework: run.framework,
    language: run.language,
    locator: loc,
    verification,
    codeLines: codeLinesFor(run, loc),
    // Decision 86: only the page area is cleaned; the code lines must stay exactly as they are ("oldCode").
    area: area ? JSON.parse(withoutFakePaths(JSON.stringify(area))) : area,
    previous,
  });
  const masker = masking.createMasker({ detectors: settings.masking.detectors, seed: run.maskMap || [] });
  // Decision 100: the ID may stand in the code lines of an older script; the job turns the answer's `oldCode` back.
  const refs = recordRefs(run.createdRecords);
  const user = masker.maskText(sendableText(prompt.user, refs));
  const estimate = estimateRun({ system: prompt.system, user, expectedOutput: FIX_TOKENS, model: settings.model, pricing: settings.pricing, tpmLimits: settings.tpmLimits });
  return { system: prompt.system, user, estimate, model: settings.model, maskMap: masker.mapping(), recordRefs: refs };
}

/** Decision 100 Does a fix bring a created record's reference into the code that the old code did not have? */
export function usesNewReference(value, loc, refs) {
  const had = JSON.stringify([value.oldCode, loc]);
  return (refs || []).some((r) => JSON.stringify([value.newCode, value.locator]).includes(r.placeholder) && !had.includes(r.placeholder));
}

/**
 * Decision 100 An older script may hold a created record's ID. The model saw the reference, so the code it names is found
 * in the script again by the ID. The ID was there before and stays marked as hardcoded (decision 97); nothing is added.
 */
export function fixInOldTerms(value, run, loc, refs) {
  const { oldCode, newCode, locator } = value;
  const code = resolveRecordRefs(oldCode, refs);
  return code !== oldCode && fixOccurrences(run, loc, code) ? resolveRecordRefs({ oldCode, newCode, locator }, refs) : { oldCode, newCode, locator };
}
