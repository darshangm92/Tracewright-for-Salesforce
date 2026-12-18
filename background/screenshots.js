// REC-09 Screenshots (off by default; owner decisions 38 and 39). After each recorded user step: wait 400 ms, then
// chrome.tabs.captureVisibleTab (JPEG, quality 60), at most 2 captures per second. Masked fields are blacked out
// before anything is stored; when that cannot be established, nothing is stored (owner decision 130). Stored in IndexedDB
// keyed by the step's event id; never sent to any model provider (decision 39).
import { idbPut, idbGetAll, idbDelete, idbClear, STORES } from './idb.js';
import { frameBoundsCheck, frameCoverage, pruneShots, redactionPlan, SHOT_DELAY_MS, SHOT_MIN_GAP_MS, SHOT_QUALITY } from '../shared/screenshots.js';

/**
 * Owner decision 130: how often each window's active tab changed. A capture remembers the count when it starts and
 * compares it at the end: a change in between, even away and back, means the image may show another tab.
 * @type {Map<number, number>}
 */
const activations = new Map();
chrome.tabs.onActivated.addListener(({ windowId }) => { activations.set(windowId, (activations.get(windowId) || 0) + 1); });

/** @type {{recordingId:string, eventId:string, tabId:number, windowId:number, due:number}|null} */
let pending = null;
let timer = null;
let lastAt = 0;
let hooks = null;

/**
 * Wiring from the recorder: whether capture is still wanted for a recording, what to do when the permission is gone,
 * and the retention caps.
 * @param {{stillOn:(recordingId:string)=>Promise<boolean>, permissionLost:()=>Promise<void>, caps:()=>Promise<{maxBytes:number, maxAgeMs:number}>}} h
 */
export function setScreenshotHooks(h) { hooks = h; }

async function meta(m) {
  await idbPut(STORES.shotMeta, { size: 0, width: 0, height: 0, masked: 0, ...m, id: m.eventId, capturedAt: Date.now() });
}

/**
 * REC-09 Schedule a capture for a step. One capture waits at a time: a newer step replaces it, and the replaced step
 * is marked "no screenshot (rate)".
 */
export function scheduleCapture(job) {
  if (pending && pending.eventId !== job.eventId) meta({ recordingId: pending.recordingId, eventId: pending.eventId, status: 'skipped', reason: 'rate' }).catch(() => {});
  pending = { ...job, due: Date.now() + SHOT_DELAY_MS };
  arm();
}

function arm() {
  if (timer || !pending) return;
  const at = Math.max(pending.due, lastAt + SHOT_MIN_GAP_MS);
  timer = setTimeout(() => {
    timer = null;
    const job = pending;
    pending = null;
    if (job) capture(job).catch(() => {}).finally(arm);
  }, Math.max(0, at - Date.now()));
}

/**
 * REC-09 The reads of every frame (TW.screen.maskedRects), and whole-frame rectangles for child frames that hold a masked
 * field. A frame without the recorder answers {noScript, drawn} (owner decision 130: it cannot be checked).
 * @returns {Promise<{ok:boolean, reason?:string, reads?:object[], frameRects?:object[]}>}
 */
async function readFrames(tabId) {
  const frames = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => (globalThis.TW && globalThis.TW.screen ? globalThis.TW.screen.maskedRects()
      : { noScript: true, isTop: window === window.top, drawn: window.innerWidth > 1 && window.innerHeight > 1 }),
  });
  const reads = frames.map((f) => f.result).filter(Boolean);
  const top = frames.find((f) => f.frameId === 0);
  if (!top || !top.result || top.result.noScript) return { ok: false, reason: 'error' };
  // Decision 130: one entry per child frame that holds a masked field, with its identity (frameId, selector) and bounds.
  const frameRects = [];
  for (const f of frames) {
    if (f.frameId === 0 || !f.result || f.result.noScript || !f.result.rects.length) continue;
    const sel = f.result.framePath && f.result.framePath[0] && !f.result.framePath[0].unresolved ? f.result.framePath[0].selector : '';
    if (!sel) return { ok: false, reason: 'maskedFrame' };
    const [r] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: (s) => globalThis.TW.screen.frameRect(s), args: [sel] });
    if (!r || !r.result) return { ok: false, reason: 'maskedFrame' };
    const { matches, ...rect } = r.result;
    frameRects.push({ frameId: f.frameId, selector: sel, rect, matches });
  }
  return { ok: true, reads, frameRects };
}

/**
 * REC-09 One capture: checks, a read of every frame, the capture, a second read, then the blackout (owner decision 130:
 * redaction happens before anything is stored; when the two reads disagree or a drawn frame cannot be checked, nothing
 * is stored and the reason is recorded). The unmasked image exists only in this function's memory.
 */
async function capture(job) {
  if (!hooks || !(await hooks.stillOn(job.recordingId))) return;
  const base = { recordingId: job.recordingId, eventId: job.eventId };
  // Owner decision 38: never capture once the permission is gone; the recording goes on without screenshots.
  if (!(await chrome.permissions.contains({ origins: ['<all_urls>'] }))) {
    await meta({ ...base, status: 'skipped', reason: 'permission' });
    await hooks.permissionLost();
    return;
  }
  let tab;
  try { tab = await chrome.tabs.get(job.tabId); } catch { return; }
  if (!tab.active) { await meta({ ...base, status: 'skipped', reason: 'hidden' }); return; }
  const epoch = activations.get(tab.windowId) || 0;
  let before;
  try { before = await readFrames(job.tabId); } catch { before = { ok: false, reason: 'error' }; }
  if (!before.ok) { await meta({ ...base, status: 'skipped', reason: before.reason }); return; }
  const early = frameCoverage(before.reads);
  if (early) { await meta({ ...base, status: 'skipped', reason: early }); return; }
  let dataUrl;
  lastAt = Date.now();
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: SHOT_QUALITY });
  } catch {
    await meta({ ...base, status: 'skipped', reason: 'error' });
    return;
  }
  let after;
  try { after = await readFrames(job.tabId); } catch { after = { ok: false, reason: 'error' }; }
  // Decision 130: the window's active tab must not have changed at any moment since the first read (away and back
  // included), and must still be the recorded tab.
  let activeNow = null;
  try { [activeNow] = await chrome.tabs.query({ active: true, windowId: tab.windowId }); } catch { activeNow = null; }
  const tabChanged = (activations.get(tab.windowId) || 0) !== epoch || !activeNow || activeNow.id !== job.tabId;
  let blob = null;
  let stored = null;
  try {
    if (tabChanged) throw Object.assign(new Error('tab'), { reason: 'tabChanged' });
    if (!after.ok) throw Object.assign(new Error('read'), { reason: after.reason });
    const moved = frameBoundsCheck(before.frameRects, after.frameRects);
    if (moved) throw Object.assign(new Error('frame'), { reason: moved });
    const raw = await (await fetch(dataUrl)).blob();
    dataUrl = '';
    const bmp = await createImageBitmap(raw);
    const size = { w: bmp.width, h: bmp.height };
    const plan = redactionPlan(before.reads, after.reads, size, after.frameRects.map((f) => f.rect));
    if (plan.skip) { bmp.close(); throw Object.assign(new Error('plan'), { reason: plan.skip }); }
    blob = raw;
    if (plan.boxes.length) {
      const canvas = new OffscreenCanvas(size.w, size.h);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      ctx.fillStyle = '#000';
      for (const b of plan.boxes) ctx.fillRect(b.x, b.y, b.w, b.h);
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: SHOT_QUALITY / 100 });
    }
    bmp.close();
    stored = { size: blob.size, width: size.w, height: size.h, masked: plan.boxes.length };
  } catch (e) {
    dataUrl = '';
    await meta({ ...base, status: 'skipped', reason: (e && e.reason) || 'error' });
    return;
  }
  await idbPut(STORES.shots, { id: job.eventId, blob });
  await meta({ ...base, status: 'ok', ...stored });
  await prune();
}

/** REC-09 / SEC-08 Apply the size and age caps (metadata only). */
export async function prune() {
  if (!hooks) return;
  const caps = await hooks.caps();
  const metas = await idbGetAll(STORES.shotMeta);
  const okOnly = metas.filter((m) => m.status === 'ok');
  const drop = new Set(pruneShots(okOnly, { ...caps, now: Date.now() }));
  // Skip records ("no screenshot") follow the age cap only.
  for (const m of metas) if (m.status !== 'ok' && caps.maxAgeMs > 0 && Date.now() - m.capturedAt > caps.maxAgeMs) drop.add(m.id);
  for (const id of drop) {
    await idbDelete(STORES.shots, id);
    await idbDelete(STORES.shotMeta, id);
  }
}

/** SEC-08 Settings > "Delete all screenshots". */
export async function deleteAllShots() {
  await idbClear(STORES.shots);
  await idbClear(STORES.shotMeta);
}
