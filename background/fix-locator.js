// AUTO-08 "Fix with AI" job. Sends the locator, its intent, the code that uses it and a fresh area snapshot (masked);
// the answer is checked against LOCATOR_FIX_SCHEMA and then verified live in the tab before the panel shows it.
// Owner decision 33: it can be accepted only with exactly one visible match in the right frame, page and dialog
// context; otherwise it can be copied or kept as an unverified suggestion. Owner decision 34: one budgeted run.
import { STORAGE_KEYS } from '../shared/constants.js';
import { validate, LOCATOR_FIX_SCHEMA } from '../shared/schema.js';
import { fixOccurrences, normalizeLocator } from '../shared/automation.js';
import { LlmError } from './llm/groq.js';
import { parseModelJson } from './llm/json.js';
import { addRunTotals } from './llm/run.js';
import { buildFixRequest, fixInOldTerms, usesNewReference } from './fix-input.js';
import { verifyTab } from './verify.js';
import { getSettings, getLocal, setLocal, serial } from './store.js';
import { openRun } from './model-call.js';

/**
 * @param {{locatorId:string, tabId:number, area:any, verification:{text:string, detail?:string}, previous?:any, budget?:any}} params
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 */
export async function runFixLocator(params, ctx) {
  const settings = await getSettings();
  const run = await getLocal(STORAGE_KEYS.automation);
  const loc = run && (run.locators || []).find((l) => l.id === params.locatorId);
  if (!loc) throw new LlmError('no_locator', 'That locator is no longer in the scripts. Verify again.');
  const req = buildFixRequest(settings, run, loc, params.verification || { text: 'not verified' }, params.area || null, params.previous || null);
  const session = await openRun(ctx, { settings, estimate: req.estimate, approval: params.budget });
  ctx.progress(`Asking ${req.model} for a better locator for ${loc.id}...`);
  const res = await session.call({ task: 'fixLocator', model: req.model, system: req.system, user: req.user, json: true, label: `Fix ${loc.id}` });
  const parsed = parseModelJson(res.text);
  // Decision 82 (1): the same normalization as the locators of a generated script.
  const answer = parsed.ok ? parsed.value : null;
  const value = answer && answer.locator ? { ...answer, locator: normalizeLocator(answer.locator) } : answer;
  if (value && usesNewReference(value, loc, req.recordRefs)) throw new LlmError('bad_fix', 'The fix uses the recorded record as if its ID were fixed. Try again.');
  if (value) Object.assign(value, fixInOldTerms(value, run, loc, req.recordRefs));
  const errs = value ? validate(value, LOCATOR_FIX_SCHEMA) : ['not JSON'];
  if (errs.length) throw new LlmError('bad_fix', `The fix could not be read (${errs.slice(0, 2).join('; ')}). Try again.`);
  // The fix stays in the old locator's frame and shadow path unless the answer gives its own.
  const proposal = {
    ...value.locator,
    id: loc.id,
    intent: value.locator.intent || loc.intent || '',
    framePath: value.locator.framePath || loc.framePath || [],
    shadowPath: value.locator.shadowPath || loc.shadowPath || [],
    usedIn: value.locator.usedIn && value.locator.usedIn.length ? value.locator.usedIn : loc.usedIn || [],
  };
  const sameFrame = JSON.stringify((proposal.framePath || []).map((f) => f.selector)) === JSON.stringify((loc.framePath || []).map((f) => f.selector));
  ctx.progress('Checking the new locator on the page...');
  let verification;
  const live = params.tabId != null ? await verifyTab(params.tabId, [proposal], { expectedFrom: { [loc.id]: loc } }) : { ok: false, error: 'No tab to check.' };
  if (live.ok) verification = { checked: true, url: live.url, originWarning: live.originWarning, ...live.results[loc.id] };
  else verification = { checked: false, ok: false, confirmed: false, status: 'unchecked', text: 'Not checked', detail: live.error };
  if (verification.checked && !sameFrame) {
    verification = { ...verification, ok: false, confirmed: false, status: 'wrongFrame', text: 'Wrong frame', detail: 'The new locator names a different frame from the one it replaces.' };
  }
  const occurrences = fixOccurrences(run, loc, value.oldCode);
  const totals = session.summary();
  await serial(async () => {
    const cur = await getLocal(STORAGE_KEYS.automation);
    if (!cur || cur.id !== run.id) throw new LlmError('run_changed', 'The scripts changed while the fix was prepared. Verify again.');
    await setLocal(STORAGE_KEYS.automation, {
      ...cur,
      pendingFix: { locatorId: loc.id, old: loc, locator: proposal, oldCode: value.oldCode, newCode: value.newCode, reason: value.reason || '', occurrences, verification, at: Date.now(), attempt: params.previous ? (params.previous.attempt || 1) + 1 : 1 },
      ...addRunTotals(cur, totals),
    });
  });
  const verdict = verification.confirmed ? 'it matches exactly one visible element' : `it is not confirmed (${verification.text})`;
  return { summaryText: `A fix for ${loc.id} is ready: ${verdict}.` };
}
