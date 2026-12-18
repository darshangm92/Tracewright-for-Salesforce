// AUTO-08 "Verify locators" on the Automation tab: one row per structured locator with its result on the page in this
// tab, numbered highlights, Clear, and Fix with AI with a code diff. Owner decision 33: Accept is enabled only when the
// replacement matches exactly one visible element in the right frame, page and dialog context; otherwise the fix can
// be copied or saved as an unverified suggestion, and the locator stays a gap. Owner decision 36: when the page cannot
// be established, the panel says what acceptance needs (a check on the recorded page); the user's word never replaces
// it. Owner decision 37: an unknown price is said before Fix with AI is called.
import { STORAGE_KEYS } from '../../../shared/constants.js';
import { applyLocatorFix } from '../../../shared/automation.js';
import { acceptanceHelp, seenAsText, visibilityNote } from '../../../shared/verify-check.js';
import { mergeVerification } from '../../../shared/execution-readiness.js';
import { masking } from '../../../shared/dual.js';
import { buildFixRequest } from '../../../background/fix-input.js';
import { h, setChildren, message, copyText, announce } from '../../lib/ui.js';
import { state, sendMessage, jobRunning, setLocal, effectiveSfConfig, keyBlock } from '../../lib/store.js';
import { startModelJob } from '../../lib/budget.js';
import { unpricedNote } from '../../../background/llm/usage.js';

/** Panel-only state: the last verification of this run, and what is in progress. */
const ui = { runId: null, result: null, busy: '', msg: null, highlighted: '', subset: 0 };
let lastKey = '';

function locText(l) {
  if (l.strategy === 'role') return `role ${l.value}${l.name ? ` name "${l.name}"` : ''}`;
  return `${l.strategy} ${l.value}`;
}

function show(v) {
  const run = state.automation;
  return state.settings.automation.valueMode === 'original' && run && run.maskMap ? masking.unmaskText(v, run.maskMap) : v;
}

/** AUTO-08 Render (or refresh) the section into its container. */
export function verifySection(container) {
  const run = state.automation;
  if (run && run.id !== ui.runId) { ui.runId = run.id; ui.result = null; ui.msg = null; }
  const job = state.job;
  const key = JSON.stringify([run && run.id, run && run.locators, run && run.pendingFix && run.pendingFix.at, run && (run.suggestions || []).length, ui, state.tab.id, state.tab.url, jobRunning(), job && job.kind === 'fixLocator' && [job.status, job.progress, job.error], state.settings.automation.valueMode]);
  if (key === lastKey && container.childNodes.length) return;
  lastKey = key;
  if (!run || !run.files || !(run.locators || []).length) {
    setChildren(container, h('h2', { text: 'Verify locators' }), h('p', { class: 'hint', text: 'Generate scripts first. Their structured locators can then be checked on the page.' }));
    return;
  }
  const r = ui.result;
  const busy = !!ui.busy || jobRunning();
  const canRun = state.tab.id != null && !busy;
  const rows = run.locators.map((l) => {
    const res = r && r.results[l.id];
    const fixed = (run.fixes || []).some((f) => f.locatorId === l.id);
    const suggested = !fixed && (run.suggestions || []).some((x) => x.locatorId === l.id);
    const flagged = flaggedIds(run).includes(l.id);
    const cls = !res ? 'verify-unknown' : res.confirmed ? 'verify-pass' : res.ok ? 'verify-unknown' : 'verify-fail';
    return h('tr', {},
      h('th', { scope: 'row' }, h('strong', { text: l.id || '?' }), l.intent ? h('div', { class: 'hint', text: l.intent }) : null, fixed ? h('div', { class: 'hint', text: 'Fixed with AI' }) : null, flagged ? h('div', { class: 'hint', text: 'Not from the recording' }) : null, suggested ? h('div', { class: 'hint', text: 'Unresolved; unverified suggestion saved' }) : null),
      h('td', { class: 'mono', text: show(locText(l)) + ((l.framePath || []).length ? ` (frame ${l.framePath.map((f) => f.selector).join(' > ')})` : '') }),
      h('td', {}, h('span', { class: cls, text: res ? res.text : 'Not checked' }), res && res.detail ? h('div', { class: 'hint', text: res.detail }) : null, seenAsText(res) ? h('div', { class: 'hint', text: seenAsText(res) }) : null, visibilityNote(res) ? h('div', { class: 'hint', text: visibilityNote(res) }) : null),
      h('td', {}, h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small', text: 'Highlight', 'aria-label': `Highlight ${l.id}`, disabled: !canRun, on: { click: () => highlight(l) } }),
        res && !res.confirmed ? h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Fix with AI', 'aria-label': `Fix ${l.id} with AI`, disabled: !canRun || !!keyBlock([state.settings.model]), on: { click: () => fix(l, res) } }) : null)));
  });
  const failed = job && job.kind === 'fixLocator' && job.status === 'failed' ? message('error', job.error || 'Fix with AI failed.') : null;
  const running = job && job.kind === 'fixLocator' && jobRunning() ? h('p', { class: 'hint', role: 'status', text: job.progress }) : null;
  const priceNote = unpricedNote(state.settings.model, state.settings.pricing);
  setChildren(container,
    h('h2', { text: 'Verify locators' }),
    h('p', { class: 'hint', text: `Checks the page open in this tab${state.tab.url ? ` (${state.tab.url})` : ''}. A locator passes with exactly one visible match in its frame, on the page where it was recorded.` }),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', text: ui.busy === 'verify' ? 'Verifying…' : 'Verify locators', disabled: !canRun, on: { click: () => verify() } }),
      h('button', { type: 'button', class: 'btn', text: 'Clear highlights', disabled: state.tab.id == null, on: { click: clear } })),
    priceNote ? h('p', { class: 'hint', text: `Fix with AI: ${priceNote}` }) : null,
    ui.msg ? message(ui.msg[0], ui.msg[1]) : null,
    r && r.originWarning ? message('warning', r.originWarning) : null,
    r ? h('p', { role: 'status', id: 'verify-summary', tabindex: '-1', text: summaryText(r, run) }) : null,
    h('div', { class: 'rtm-scroll', role: 'region', 'aria-label': 'Locator results', tabindex: '0' },
      h('table', { class: 'verify-table' },
        h('caption', { class: 'visually-hidden', text: 'Structured locators and their results on the page' }),
        h('thead', {}, h('tr', {}, ['Locator', 'How', 'Result', 'Actions'].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', {}, rows))),
    failed, running,
    pendingView(run),
    suggestionsView(run));
}

function setMsg(kind, text) { ui.msg = [kind, text]; announce(text); }

/** GRD-02 The ids of the locators the grounding check flagged and no accepted fix has resolved. */
export function flaggedIds(run) {
  const items = (run && run.grounding && run.grounding.items) || [];
  return items.filter((i) => i.kind === 'locator' && i.verdict === 'ungrounded' && !i.fixedAt && i.id).map((i) => i.id);
}

function summaryText(r, run) {
  const pass = Object.values(r.results).filter((x) => x.confirmed).length;
  if (!ui.subset) return `${pass} of ${run.locators.length} locators pass on this page.`;
  return `${pass} of ${ui.subset} locator${ui.subset === 1 ? '' : 's'} not from the recording ${pass === 1 && ui.subset === 1 ? 'passes' : 'pass'} on this page.`;
}

/** AUTO-08 Run the verifier on every locator, or (GRD-02) on just the given ones. */
async function verify(subset) {
  const run = state.automation;
  const list = subset || run.locators;
  ui.busy = 'verify';
  ui.msg = null;
  refresh();
  const res = await sendMessage({ type: 'verify:run', tabId: state.tab.id, locators: list });
  ui.busy = '';
  if (res.ok) {
    ui.result = res;
    ui.subset = subset ? list.length : 0;
    // Decision 98: kept with the run, so the validation status and the exports know what was checked on the page.
    const cur = state.automation;
    if (cur && cur.id === run.id) await setLocal(STORAGE_KEYS.automation, { ...cur, verification: mergeVerification(cur.verification, res) });
    announce(summaryText(res, run));
  } else setMsg('error', res.error || 'The page could not be checked.');
  refresh();
}

/**
 * GRD-02 "Verify only these": run the verifier on the locators that are not from the recording, then move focus to
 * the result line of the Verify locators section.
 */
export async function verifyOnly(ids) {
  const run = state.automation;
  const list = ((run && run.locators) || []).filter((l) => ids.includes(l.id));
  if (!list.length || ui.busy || jobRunning()) return;
  if (state.tab.id == null) {
    setMsg('error', 'No page to check: open the recorded Salesforce page in this tab, then verify.');
    refresh();
    return;
  }
  await verify(list);
  const el = document.getElementById('verify-summary');
  if (el) el.focus();
}

async function highlight(l) {
  const res = await sendMessage({ type: 'verify:highlight', tabId: state.tab.id, locator: l });
  if (!res.ok) setMsg('error', res.error);
  // Decision 129: dashed means not visible to a script (hidden, or no width or height); the target is named when one is.
  else setMsg('info', res.count ? `${l.id}: ${res.count} match${res.count === 1 ? '' : 'es'} outlined and numbered on the page (dashed: hidden).${res.count > 1 && res.target ? ` Number ${res.target} is the visible one.` : ''}` : `${l.id}: nothing to outline${res.inFrame ? '' : '; its frame is not on this page'}.`);
  refresh();
}

async function clear() {
  await sendMessage({ type: 'verify:clear', tabId: state.tab.id });
  setMsg('info', 'Highlights cleared.');
  refresh();
}

/** AUTO-08 Fix with AI: read the area, check the budget (decision 34), start the job. */
async function fix(l, res, previous) {
  const run = state.automation;
  ui.busy = 'area';
  refresh();
  const area = await sendMessage({ type: 'verify:area', tabId: state.tab.id, locator: l });
  ui.busy = '';
  if (!area.ok) { setMsg('error', area.error || 'The page area could not be read.'); refresh(); return; }
  const verification = { text: res.text, detail: res.detail || '' };
  const req = buildFixRequest(state.settings, run, l, verification, area.area, previous);
  const started = await startModelJob('fixLocator', { locatorId: l.id, tabId: state.tab.id, area: area.area, verification, previous }, req.estimate, `Fix ${l.id} with ${req.model}`);
  if (!started.ok) setMsg('error', started.error || 'Fix with AI could not start.');
  else ui.msg = null;
  refresh();
}

function refresh() {
  lastKey = '';
  const el = document.getElementById('verify-section');
  if (el) verifySection(el);
}

async function saveRun(next) {
  await setLocal(STORAGE_KEYS.automation, next);
}

/** Owner decision 33 The proposed fix: code diff, live result, Accept only when confirmed. */
function pendingView(run) {
  const p = run.pendingFix;
  if (!p) return null;
  const v = p.verification || {};
  const acceptable = !!v.confirmed && p.occurrences > 0;
  const help = v.confirmed ? '' : acceptanceHelp(v);
  const why = !v.checked ? `The page could not be checked: ${v.detail || 'unknown reason'}.`
    : !v.confirmed ? `${v.text}${v.detail ? `. ${v.detail}` : ''}`
      : p.occurrences === 0 ? 'The code to replace was not found in the files that use this locator.' : '';
  const accept = async () => {
    if (!acceptable) return; // decisions 33 and 36: never patch the code without a confirmed live check
    const cfg = effectiveSfConfig();
    const out = applyLocatorFix(run, { locatorId: p.locatorId, locator: p.locator, oldCode: p.oldCode, newCode: p.newCode }, { unstablePatterns: cfg.unstablePatterns });
    if (!out.ok) { setMsg('error', out.error); refresh(); return; }
    await saveRun({ ...out.run, pendingFix: undefined });
    if (ui.result) ui.result.results[p.locatorId] = { ...v, text: `${v.text} (fixed)` };
    setMsg('ok', `${p.locatorId} fixed: ${out.replaced} place${out.replaced === 1 ? '' : 's'} in the code changed.`);
    refresh();
  };
  const reject = async () => { await saveRun({ ...run, pendingFix: undefined }); setMsg('info', 'Fix rejected.'); refresh(); };
  const keep = async () => {
    await saveRun({ ...run, pendingFix: undefined, suggestions: [...(run.suggestions || []), { at: Date.now(), locatorId: p.locatorId, locator: p.locator, oldCode: p.oldCode, newCode: p.newCode, reason: p.reason, verification: { status: v.status, text: v.text, detail: v.detail } }] });
    setMsg('info', `Saved as an unverified suggestion, not applied to the code. ${p.locatorId} stays unresolved until a fix passes on the recorded page.`);
    refresh();
  };
  const again = () => fix(p.old, { text: (ui.result && ui.result.results[p.locatorId] && ui.result.results[p.locatorId].text) || 'not passing', detail: '' }, { locator: p.locator, oldCode: p.oldCode, newCode: p.newCode, result: `${v.text}${v.detail ? `. ${v.detail}` : ''}`, attempt: p.attempt || 1 });
  return h('section', { class: 'section diff-section', 'aria-label': `Proposed fix for ${p.locatorId}` },
    h('h3', { text: `Proposed fix for ${p.locatorId}${p.attempt > 1 ? ` (attempt ${p.attempt})` : ''}` }),
    p.reason ? h('p', { text: show(p.reason) }) : null,
    h('div', { class: 'diff' },
      h('div', { class: 'diff-row changed' },
        h('div', { class: 'diff-tag', text: 'Locator: changed' }),
        h('div', { class: 'diff-cols' },
          h('div', {}, h('div', { class: 'hint', text: 'Current' }), h('pre', { text: show(locText(p.old)) })),
          h('div', {}, h('div', { class: 'hint', text: 'Proposed' }), h('pre', { text: show(locText(p.locator)) })))),
      h('div', { class: 'diff-row changed' },
        h('div', { class: 'diff-tag', text: `Code: ${p.occurrences} place${p.occurrences === 1 ? '' : 's'} to change` }),
        h('div', { class: 'diff-cols' },
          h('div', {}, h('div', { class: 'hint', text: 'Current' }), h('pre', { text: show(p.oldCode) })),
          h('div', {}, h('div', { class: 'hint', text: 'Proposed' }), h('pre', { text: show(p.newCode) }))))),
    h('p', { role: 'status' }, h('strong', { text: 'On the page: ' }), h('span', { class: acceptable ? 'verify-pass' : 'verify-fail', text: acceptable ? `${v.text}. It can be accepted.` : why })),
    acceptable ? null : h('p', { class: 'hint', text: `${help ? `${help} Confirming the page yourself cannot replace this check. ` : ''}You can copy the fix or keep it as an unverified suggestion; ${p.locatorId} stays unresolved.` }),
    h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Accept', disabled: !acceptable, 'aria-describedby': 'fix-why', on: { click: accept } }),
      acceptable ? null : h('button', { type: 'button', class: 'btn', text: 'Try again', disabled: jobRunning() || !!keyBlock([state.settings.model]), on: { click: again } }),
      h('button', { type: 'button', class: 'btn', text: 'Copy fix', on: { click: () => copyText(show(p.newCode), 'Fix') } }),
      acceptable ? null : h('button', { type: 'button', class: 'btn', text: 'Save as unverified suggestion', on: { click: keep } }),
      h('button', { type: 'button', class: 'btn', text: 'Reject', on: { click: reject } })),
    h('span', { id: 'fix-why', class: 'visually-hidden', text: acceptable ? '' : why }));
}

function suggestionsView(run) {
  const list = run.suggestions || [];
  if (!list.length) return null;
  return h('div', { class: 'section' }, h('h3', { text: 'Unverified suggestions' }),
    h('p', { class: 'hint', text: 'Not applied to the code. Check them on the page before using them.' }),
    h('ul', {}, list.map((s, i) => h('li', {},
      `${s.locatorId}: ${show(locText(s.locator))} (${s.verification ? s.verification.text : 'not checked'}) `,
      h('button', { type: 'button', class: 'btn btn-small', text: 'Copy', 'aria-label': `Copy suggestion for ${s.locatorId}`, on: { click: () => copyText(show(s.newCode), 'Suggestion') } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Remove', 'aria-label': `Remove suggestion for ${s.locatorId}`, on: { click: async () => { await saveRun({ ...run, suggestions: list.filter((_, j) => j !== i) }); refresh(); } } })))));
}
