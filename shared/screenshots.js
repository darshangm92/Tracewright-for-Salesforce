// REC-09 Pure helpers for screenshots: blackout rectangles in image pixels, retention pruning, file names. No chrome.*.

/** REC-09 defaults (both editable in Settings, SEC-08). */
export const SHOT_MAX_MB_DEFAULT = 200;
export const SHOT_MAX_DAYS_DEFAULT = 30;
export const SHOT_DELAY_MS = 400;
/** Chrome's quota: at most 2 captureVisibleTab calls per second. */
export const SHOT_MIN_GAP_MS = 500;
export const SHOT_QUALITY = 60;

/**
 * REC-09 Viewport rectangles (CSS pixels) to image rectangles (device pixels), padded, clipped to the image, rounded
 * outward. Rectangles fully outside the image are dropped.
 * @param {{x:number, y:number, w:number, h:number}[]} rects
 * @param {{w:number, h:number}} viewport
 * @param {{w:number, h:number}} image
 * @param {number} [pad] CSS pixels added on every side
 */
export function deviceRects(rects, viewport, image, pad = 2) {
  const sx = viewport && viewport.w ? image.w / viewport.w : 1;
  const sy = viewport && viewport.h ? image.h / viewport.h : sx;
  const out = [];
  for (const r of rects || []) {
    const x0 = Math.max(0, Math.floor((r.x - pad) * sx));
    const y0 = Math.max(0, Math.floor((r.y - pad) * sy));
    const x1 = Math.min(image.w, Math.ceil((r.x + r.w + pad) * sx));
    const y1 = Math.min(image.h, Math.ceil((r.y + r.h + pad) * sy));
    if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return out;
}

/** Rounded rectangles, for comparing two reads without sub-pixel noise. */
function rectKey(rects) {
  return (rects || []).map((r) => [r.x, r.y, r.w, r.h].map((v) => Math.round(v)).join(',')).sort().join(';');
}

/** What must stay the same for a masked area to be in the same place on the image. */
function readKey(r) {
  if (!r || r.noScript) return JSON.stringify(r || null);
  return JSON.stringify([!!r.isTop, r.viewport && [r.viewport.w, r.viewport.h], r.scroll && [Math.round(r.scroll.x), Math.round(r.scroll.y)], r.dpr, r.zoom, r.pinch, rectKey(r.rects)]);
}

/**
 * REC-09 / owner decision 130 Did the page move between the read before the capture and the read after it? Scrolling,
 * resizing, zoom, a frame that came or went, or a masked area that moved by a pixel or more: the image cannot be matched
 * to either read, so nothing may be stored ('moved'). '' when both reads agree.
 * @param {object[]} before the frames' reads (TW.screen.maskedRects) before the capture
 * @param {object[]} after the same after the capture
 */
export function layoutChanged(before, after) {
  const a = (before || []).map(readKey).sort();
  const b = (after || []).map(readKey).sort();
  return a.length === b.length && a.every((k, i) => k === b[i]) ? '' : 'moved';
}

/**
 * REC-09 / owner decision 130 Device pixels per CSS pixel from the image and the viewport. Browser zoom and the device
 * pixel ratio both show up here. null when width and height disagree by more than 2 % (the image is not this viewport).
 * @param {{w:number, h:number}} viewport CSS pixels
 * @param {{w:number, h:number}} image device pixels
 */
export function imageScale(viewport, image) {
  if (!viewport || !image || !(viewport.w > 0) || !(viewport.h > 0) || !(image.w > 0) || !(image.h > 0)) return null;
  const sx = image.w / viewport.w;
  const sy = image.h / viewport.h;
  return Math.abs(sx - sy) / Math.max(sx, sy) > 0.02 ? null : { sx, sy };
}

/**
 * REC-09 / owner decision 130 Can masking be established from these reads? Each frame that the recorder runs in reports
 * how many drawn frames it holds; every one of them must have answered with the recorder in it. A drawn frame that answered
 * without it (another site, about:blank) or did not answer cannot be checked. Also refused: too many fields to check, and
 * a pinch-zoomed page. '' when masking can be established.
 * @param {object[]} reads one per frame that answered: a maskedRects() result, or {noScript, drawn}
 */
export function frameCoverage(reads) {
  const list = reads || [];
  for (const r of list) if (r && r.unreliable) return r.unreliable;
  for (const r of list) if (r && !r.noScript && r.pinch && Math.abs(r.pinch - 1) > 0.001) return 'zoom';
  if (list.some((r) => r && r.noScript && r.drawn)) return 'unreadableFrame';
  const expected = list.reduce((n, r) => n + ((r && !r.noScript && r.drawnFrames) || 0), 0);
  // A hidden child frame (no viewport) does not stand in for a drawn one that stayed silent.
  const answered = list.filter((r) => r && !r.noScript && !r.isTop && !(r.viewport && (r.viewport.w < 2 || r.viewport.h < 2))).length;
  return answered < expected ? 'unreadableFrame' : '';
}

/**
 * REC-09 / owner decision 130 Do the sensitive frames keep their identity and outer bounds between the read before the
 * capture and the read after it? Each entry is one child frame holding a masked field: its frameId, the selector that
 * places it in the top document, how many elements that selector matches there, and its rectangle in top-frame CSS
 * pixels. 'maskedFrame' when a frame cannot be placed (no rectangle, or the selector is not unique); 'frameMoved' when a
 * frame came, went, was replaced (another frameId behind the selector) or moved or resized by a pixel or more.
 * @param {{frameId:number, selector:string, rect:{x:number, y:number, w:number, h:number}|null, matches:number}[]} before
 * @param {{frameId:number, selector:string, rect:{x:number, y:number, w:number, h:number}|null, matches:number}[]} after
 */
export function frameBoundsCheck(before, after) {
  const a = before || [];
  const b = after || [];
  if ([...a, ...b].some((f) => !f || !f.rect || f.matches !== 1)) return 'maskedFrame';
  const key = (f) => `${f.frameId}|${f.selector}`;
  const was = new Map(a.map((f) => [key(f), f]));
  if (was.size !== a.length || a.length !== b.length) return 'frameMoved';
  for (const f of b) {
    const g = was.get(key(f));
    if (!g || rectKey([f.rect]) !== rectKey([g.rect])) return 'frameMoved';
  }
  return '';
}

/**
 * REC-09 / owner decision 130 The boxes to black out on a captured image, or the reason to store nothing.
 * @param {object[]} before frame reads before the capture
 * @param {object[]} after frame reads after the capture
 * @param {{w:number, h:number}} image the captured image's size
 * @param {{x:number, y:number, w:number, h:number}[]} frameRects whole child frames to black out, in top-frame CSS pixels
 * @returns {{skip:string, boxes:{x:number, y:number, w:number, h:number}[]}}
 */
export function redactionPlan(before, after, image, frameRects) {
  const problem = frameCoverage(before) || frameCoverage(after) || layoutChanged(before, after);
  if (problem) return { skip: problem, boxes: [] };
  const top = (after || []).find((r) => r && r.isTop);
  if (!top || !imageScale(top.viewport, image)) return { skip: 'scale', boxes: [] };
  return { skip: '', boxes: deviceRects([...(frameRects || []), ...top.rects], top.viewport, image) };
}

/**
 * REC-09 / SEC-08 Which screenshots to delete: older than the age cap, then the oldest until the total fits the size
 * cap. Metadata only (the images are never loaded for this).
 * @param {{id:string, size:number, capturedAt:number}[]} metas
 * @param {{maxBytes:number, maxAgeMs:number, now:number}} caps
 * @returns {string[]}
 */
export function pruneShots(metas, caps) {
  const list = (metas || []).slice().sort((a, b) => a.capturedAt - b.capturedAt);
  const drop = new Set();
  for (const m of list) if (caps.maxAgeMs > 0 && caps.now - m.capturedAt > caps.maxAgeMs) drop.add(m.id);
  let total = list.filter((m) => !drop.has(m.id)).reduce((n, m) => n + (m.size || 0), 0);
  for (const m of list) {
    if (total <= caps.maxBytes) break;
    if (drop.has(m.id)) continue;
    drop.add(m.id);
    total -= m.size || 0;
  }
  return [...drop];
}

/** SEC-08 "34 MB in 412 screenshots". */
export function shotUsageText(metas) {
  const ok = (metas || []).filter((m) => m.status === 'ok');
  const bytes = ok.reduce((n, m) => n + (m.size || 0), 0);
  const size = bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${size} in ${ok.length} screenshot${ok.length === 1 ? '' : 's'}`;
}

/** REC-09 Why a step has no screenshot, in words for the step list. */
export const SKIP_TEXT = {
  rate: 'no screenshot (steps came faster than Chrome allows captures)',
  hidden: 'no screenshot (the tab was not visible)',
  permission: 'no screenshot (access to all sites is not granted)',
  maskedFrame: 'no screenshot (a masked field in a frame could not be located, so nothing was stored)',
  // Owner decision 130: where masking cannot be established, nothing is stored.
  moved: 'no screenshot (the page moved while it was taken, so masked fields could not be placed; nothing was stored)',
  scale: 'no screenshot (the image did not match the page\'s size, so masked fields could not be placed; nothing was stored)',
  zoom: 'no screenshot (the page is pinch-zoomed, so masked fields could not be placed; nothing was stored)',
  tooMany: 'no screenshot (the page has too many fields to check for masking; nothing was stored)',
  unreadableFrame: 'no screenshot (a frame from another site or a blank frame is shown, and its fields cannot be checked for masking; nothing was stored)',
  tabChanged: 'no screenshot (another tab was shown in the window while it was taken, so the image may not be this page; nothing was stored)',
  frameMoved: 'no screenshot (a frame with a masked field moved or was replaced while it was taken; nothing was stored)',
  error: 'no screenshot (the capture failed)',
};
