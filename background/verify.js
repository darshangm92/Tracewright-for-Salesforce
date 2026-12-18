// AUTO-08 Locator verifier, worker side: runs TW.verifier in every frame of the tab with
// chrome.scripting.executeScript({allFrames: true}) (one result per frame, no new permission), then judges each
// locator in its context (owner decision 33). Warns when the tab's origin differs from the recording's.
import { CONTENT_FILES } from '../shared/constants.js';
import { effectiveSfConfig } from '../shared/settings.js';
import { expectedContext, mergeFrameResults, judge } from '../shared/verify-check.js';
import { getSettings } from './store.js';
import { getRecording } from './recorder.js';

function origin(url) {
  try { return new URL(url).origin; } catch { return ''; }
}

/** The recording's origin: its first top-frame URL. */
function recordingOrigin(recording) {
  const e = ((recording && recording.events) || []).find((x) => x.url && !(x.framePath && x.framePath.length));
  return e ? origin(e.url) : '';
}

/** Run a function in every frame; inject the content scripts first when the tab has none (opened before install). */
async function inFrames(tabId, func, args) {
  const run = () => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func, args });
  let res = await run();
  if (!res.some((r) => r && r.result && r.result.ready)) {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: CONTENT_FILES });
    // The frame path handshake needs a moment in child frames.
    await new Promise((r) => setTimeout(r, 700));
    res = await run();
  }
  return res.map((r) => r && r.result).filter((r) => r && r.ready);
}

/**
 * AUTO-08 Verify locators in a tab.
 * @param {number} tabId
 * @param {object[]} locators structured locators (Appendix A.2)
 * @param {{expectedFrom?:Record<string, object>}} [opts] judge a locator with another one's expected context (a fix
 *   is judged where the locator it replaces was used)
 */
export async function verifyTab(tabId, locators, opts = {}) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return { ok: false, error: 'The tab to check is closed. Open the Salesforce page and try again.' }; }
  const settings = await getSettings();
  const cfg = effectiveSfConfig(settings);
  const recording = await getRecording();
  let frames;
  try {
    frames = await inFrames(tabId, (locs) => {
      const v = globalThis.TW && globalThis.TW.verifier;
      const fp = globalThis.TW && globalThis.TW.frame;
      if (!v || !fp) return { ready: false };
      return { ready: true, ...v.verifyHere(locs) };
    }, [locators]);
  } catch (e) {
    return { ok: false, error: `This page cannot be checked: ${/** @type {Error} */ (e).message}. Open the Salesforce page in this tab.` };
  }
  if (!frames.length) return { ok: false, error: 'This page cannot be checked: the extension cannot run on it.' };
  const merged = mergeFrameResults(frames);
  const results = {};
  for (const loc of locators) {
    const ctxFrom = (opts.expectedFrom && opts.expectedFrom[loc.id]) || loc;
    results[loc.id] = judge(merged[loc.id], expectedContext(ctxFrom, recording, cfg), tab.url, cfg);
  }
  const recOrigin = recordingOrigin(recording);
  const tabOrigin = origin(tab.url);
  return {
    ok: true,
    at: Date.now(),
    url: tab.url,
    frames: frames.length,
    results,
    originWarning: recOrigin && tabOrigin && recOrigin !== tabOrigin ? `This tab is on ${tabOrigin}, but the recording was made on ${recOrigin}. Results may not apply.` : '',
  };
}

/** AUTO-08 Numbered outlines over one locator's matches (every frame clears its old outlines first). */
export async function highlightTab(tabId, loc) {
  try {
    const res = await inFrames(tabId, (l) => {
      const v = globalThis.TW && globalThis.TW.verifier;
      if (!v || !globalThis.TW.frame) return { ready: false };
      return { ready: true, ...v.highlight(l) };
    }, [loc]);
    const count = res.reduce((a, r) => a + (r.count || 0), 0);
    // Decision 129: which numbered box is the one Verify counted as visible (when there is one, in one frame).
    const visible = res.reduce((a, r) => a + (r.visible || 0), 0);
    const withTarget = res.filter((r) => r.target);
    return { ok: true, count, visible, target: visible === 1 && withTarget.length === 1 ? withTarget[0].target : null, inFrame: res.some((r) => r.inFrame) };
  } catch (e) {
    return { ok: false, error: `This page cannot be highlighted: ${/** @type {Error} */ (e).message}` };
  }
}

export async function clearTab(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => { const v = globalThis.TW && globalThis.TW.verifier; if (v) v.clear(); return true; } });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: /** @type {Error} */ (e).message };
  }
}

/** AUTO-08 / plan assumption 10 A fresh snapshot of the locator's area, from the frame it belongs to. */
export async function areaTab(tabId, loc) {
  let res;
  try {
    res = await inFrames(tabId, (l) => {
      const v = globalThis.TW && globalThis.TW.verifier;
      if (!v || !globalThis.TW.frame) return { ready: false };
      return { ready: true, area: v.areaSnapshot(l) };
    }, [loc]);
  } catch (e) {
    return { ok: false, error: `This page cannot be read: ${/** @type {Error} */ (e).message}` };
  }
  const hit = res.find((r) => r.area);
  if (!hit) return { ok: false, error: 'No frame on this page matches the locator\'s frame path, so its area cannot be read.' };
  return { ok: true, area: hit.area };
}
