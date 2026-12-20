// AUTO-08 owner decision 135: Highlight's outlines sit on their elements after Highlight scrolls to the target, and keep
// sitting there while the page or a scroll container scrolls and while the window or the element is resized. Found on a
// real org (decision 132, T6): in the New Opportunity dialog, whose body scrolls inside itself, the solid outline stayed
// where the element had been. Alignment is measured on rendered pixels: the outline's colour must be drawn in its 3 px
// border on all four sides of the element's own box. Decision 129's counts, boxes and target are unchanged.
// All markup here is INVENTED and lives in this test (never in test-pages/ or test-pages-org/).
import { test, expect, openFixture } from './fixtures.mjs';

/** The outline colour of a solid box (#b42318), as in content/verifier.js. */
const RED = [180, 35, 24];

/** A dialog fixed to the viewport whose body scrolls inside itself, on a page taller than the window. */
const DIALOG = `
  <style>body{margin:0;height:3000px;background:#fff} input{box-sizing:border-box;border:1px solid #888;background:#fff}</style>
  <div role="dialog" aria-modal="true" aria-label="Edit Lines" style="position:fixed;top:40px;left:10%;width:460px;height:320px;background:#fff;border:1px solid #999;display:flex;flex-direction:column">
    <h2 style="margin:0;height:40px;font:16px sans-serif">Edit Lines</h2>
    <div id="scroller" style="overflow:auto;flex:1">
      <div style="height:900px"></div>
      <label for="far" style="display:block;height:20px">Far Field</label><input id="far" style="display:block;margin-left:40px;width:200px;height:30px">
      <input id="farHidden" aria-label="Far Field" style="display:none">
      <div style="height:900px"></div>
    </div>
  </div>`;

/** A scroll container inside an open shadow root. */
const SHADOW = `
  <style>body{margin:0;background:#fff}</style>
  <div id="host" style="position:fixed;top:60px;left:60px"></div>`;

function addShadowScroller() {
  const sr = document.querySelector('#host').attachShadow({ mode: 'open' });
  sr.innerHTML = `<div id="inner" style="overflow:auto;width:400px;height:240px;border:1px solid #999;background:#fff">
    <div style="height:700px"></div><input id="deep" aria-label="Deep Field" style="display:block;margin-left:30px;width:180px;height:30px;box-sizing:border-box;border:1px solid #888;background:#fff">
    <div style="height:700px"></div></div>`;
}

/** Highlight in the extension's isolated world of the page's tab, as "Verify locators" does. */
const highlight = (sw, tabId, l) => sw.evaluate(async ({ tabId, l }) => (await chrome.scripting.executeScript({
  target: { tabId }, args: [l], func: (x) => globalThis.TW.verifier.highlight(x, { ownPath: [] }),
}))[0].result, { tabId, l });
const clear = (sw, tabId) => sw.evaluate(async (tabId) => { await chrome.scripting.executeScript({ target: { tabId }, func: () => globalThis.TW.verifier.clear() }); }, tabId);

const loc = (l) => ({ ...l, framePath: [], shadowPath: [] });

/** The element's box in CSS pixels, read where the page draws it. */
const boxOf = (page, at) => page.evaluate(({ host, sel }) => {
  const el = (host ? document.querySelector(host).shadowRoot : document).querySelector(sel);
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight };
}, at);

/**
 * Is the outline drawn around the box? Four points in the middle of the border on each side (1.5 px outside the box,
 * inside the 3 px border) must have the outline colour in a screenshot of the page as rendered.
 */
async function outlined(page, box) {
  const png = await page.screenshot();
  const pts = [
    { x: box.left - 1.5, y: (box.top + box.bottom) / 2 }, { x: box.right + 1.5, y: (box.top + box.bottom) / 2 },
    { x: (box.left + box.right) / 2, y: box.top - 1.5 }, { x: (box.left + box.right) / 2, y: box.bottom + 1.5 },
  ];
  const colours = await page.evaluate(async ({ b64, pts }) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const s = bmp.width / innerWidth;
    return pts.map((p) => Array.from(ctx.getImageData(Math.floor(p.x * s), Math.floor(p.y * s), 1, 1).data.slice(0, 3)));
  }, { b64: png.toString('base64'), pts });
  return colours.map((c) => c.every((v, i) => Math.abs(v - RED[i]) < 40));
}

const ALL = [true, true, true, true];
const NONE = [false, false, false, false];
/** Wait until the outline is drawn (or gone) around the element given by `js`. */
const expectOutline = (page, at, want, msg) => expect.poll(async () => outlined(page, await boxOf(page, at)), { message: msg, timeout: 5000 }).toEqual(want);

test('AUTO-08 decision 135 Highlight in a dialog whose body scrolls: the outline sits on the element after its own scroll and follows later scrolling and resizing', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.setViewportSize({ width: 1000, height: 600 });
  await page.evaluate((h) => { document.body.innerHTML = h; }, DIALOG);
  const out = await highlight(sw, tabId, loc({ strategy: 'label', value: 'Far Field' }));
  // Decision 129 unchanged: one visible match and one hidden copy (dashed), the visible one is the target.
  expect([out.count, out.visible, out.target, out.boxes.map((b) => [b.n, b.visible, b.tag])]).toEqual([2, 1, 1, [[1, true, 'input'], [2, false, 'input']]]);
  const far = { sel: '#far' };
  // Highlight scrolled the dialog body to the element.
  expect(await page.evaluate(() => document.querySelector('#scroller').scrollTop)).toBeGreaterThan(0);
  await expectOutline(page, far, ALL, 'after Highlight\'s own scroll');
  // The user scrolls the dialog body.
  await page.evaluate(() => { document.querySelector('#scroller').scrollTop -= 70; });
  await expectOutline(page, far, ALL, 'after scrolling the dialog body');
  // The window scrolls under the fixed dialog.
  await page.evaluate(() => scrollTo(0, 250));
  await expectOutline(page, far, ALL, 'after scrolling the window');
  // The window is resized (the dialog's left edge is a percentage, so the element moves).
  await page.setViewportSize({ width: 820, height: 600 });
  await expectOutline(page, far, ALL, 'after resizing the window');
  // The element itself is resized.
  await page.evaluate(() => { document.querySelector('#far').style.width = '300px'; });
  await expectOutline(page, far, ALL, 'after resizing the element');
  // Clear removes the outline.
  await clear(sw, tabId);
  await expectOutline(page, far, NONE, 'after Clear');
});

test('AUTO-08 decision 135 a scroll container inside an open shadow root: the outline follows it', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.setViewportSize({ width: 1000, height: 600 });
  await page.evaluate((h) => { document.body.innerHTML = h; }, SHADOW);
  await page.evaluate(`(${addShadowScroller.toString()})()`);
  const out = await highlight(sw, tabId, loc({ strategy: 'css', value: '#deep' }));
  expect([out.count, out.visible, out.target]).toEqual([1, 1, 1]);
  const deep = { host: '#host', sel: '#deep' };
  await expectOutline(page, deep, ALL, 'after Highlight\'s own scroll');
  await page.evaluate(() => { document.querySelector('#host').shadowRoot.querySelector('#inner').scrollTop += 60; });
  await expectOutline(page, deep, ALL, 'after scrolling inside the shadow root');
  await clear(sw, tabId);
});

test('AUTO-08 decision 135 Clear and a replacing Highlight remove every scroll and resize listener, observer and pending frame callback', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, DIALOG);
  await page.evaluate(`(${addShadowHostOnly.toString()})()`);
  const counts = await sw.evaluate(async ({ tabId, a, b }) => (await chrome.scripting.executeScript({ target: { tabId }, args: [a, b], func: (a, b) => {
    // Count, in the extension's isolated world (where the verifier runs), what is added and what is taken away.
    const live = new Map();
    const key = (t, type, fn, o) => { const cap = typeof o === 'boolean' ? o : !!(o && o.capture); return [t, type, fn, cap]; };
    const same = (x, y) => x.every((v, i) => v === y[i]);
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    const watched = (type) => type === 'scroll' || type === 'resize';
    EventTarget.prototype.addEventListener = function (type, fn, o) {
      if (watched(type)) { const k = key(this, type, fn, o); if (![...live.values()].some((v) => same(v, k))) live.set(Symbol('l'), k); }
      return add.call(this, type, fn, o);
    };
    EventTarget.prototype.removeEventListener = function (type, fn, o) {
      if (watched(type)) { const k = key(this, type, fn, o); for (const [s, v] of live) if (same(v, k)) live.delete(s); }
      return remove.call(this, type, fn, o);
    };
    let observing = 0;
    const RO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class extends RO {
      constructor(cb) { super(cb); this.n = 0; }
      observe(t, o) { this.n++; observing++; return super.observe(t, o); }
      disconnect() { observing -= this.n; this.n = 0; return super.disconnect(); }
    };
    const pending = new Set();
    const raf = globalThis.requestAnimationFrame;
    const caf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (cb) => { const id = raf((t) => { pending.delete(id); cb(t); }); pending.add(id); return id; };
    globalThis.cancelAnimationFrame = (id) => { pending.delete(id); return caf(id); };
    const V = globalThis.TW.verifier;
    try {
      const out = [];
      V.highlight(a, { ownPath: [] });
      out.push(['first', live.size > 0, observing > 0]);
      // A scroll queues a reposition; replacing the highlight in the same task must cancel it.
      document.querySelector('#scroller').dispatchEvent(new Event('scroll'));
      const queued = pending.size;
      V.highlight(b, { ownPath: [] });
      out.push(['queued', queued > 0]);
      document.querySelector('#scroller').dispatchEvent(new Event('scroll'));
      V.clear();
      out.push(['cleared', live.size, observing, pending.size]);
      // Clear with nothing highlighted is harmless.
      V.clear();
      out.push(['again', live.size, observing, pending.size]);
      return out;
    } finally {
      EventTarget.prototype.addEventListener = add;
      EventTarget.prototype.removeEventListener = remove;
      globalThis.ResizeObserver = RO;
      globalThis.requestAnimationFrame = raf;
      globalThis.cancelAnimationFrame = caf;
    }
  } }))[0].result, { tabId, a: loc({ strategy: 'label', value: 'Far Field' }), b: loc({ strategy: 'css', value: '#deep2' }) });
  expect(counts).toEqual([['first', true, true], ['queued', true], ['cleared', 0, 0, 0], ['again', 0, 0, 0]]);
});

/** A second target inside an open shadow root, so the replacing highlight listens in a shadow root too. */
function addShadowHostOnly() {
  const h = document.createElement('div');
  document.body.appendChild(h);
  h.attachShadow({ mode: 'open' }).innerHTML = '<div style="overflow:auto;height:80px"><input id="deep2" aria-label="Deep Two"><div style="height:300px"></div></div>';
}
