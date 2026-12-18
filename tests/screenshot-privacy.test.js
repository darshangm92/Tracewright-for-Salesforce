// REC-09 / SEC-02 / owner decision 130: a screenshot is stored only when every masked area can be placed on it. The pure
// decisions: did the page move between the two reads around the capture, does the image match the viewport, did every
// drawn frame answer. Each "no" omits the screenshot with a reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceRects, imageScale, layoutChanged, frameCoverage, redactionPlan, SKIP_TEXT } from '../shared/screenshots.js';

const read = (over = {}) => ({ isTop: true, rects: [{ x: 10, y: 20, w: 100, h: 30 }], viewport: { w: 800, h: 600 }, scroll: { x: 0, y: 0 }, zoom: 1, dpr: 1, drawnFrames: 0, ...over });

test('REC-09 decision 130 layoutChanged: scrolling, resizing, zoom or a moved masked area between the two reads', () => {
  assert.equal(layoutChanged([read()], [read()]), '');
  assert.equal(layoutChanged([read()], [read({ scroll: { x: 0, y: 40 } })]), 'moved');
  assert.equal(layoutChanged([read()], [read({ viewport: { w: 790, h: 600 } })]), 'moved');
  assert.equal(layoutChanged([read()], [read({ dpr: 1.5 })]), 'moved');
  assert.equal(layoutChanged([read()], [read({ zoom: 1.25 })]), 'moved');
  assert.equal(layoutChanged([read()], [read({ rects: [{ x: 10, y: 60, w: 100, h: 30 }] })]), 'moved');
  assert.equal(layoutChanged([read()], [read({ rects: [] })]), 'moved');
  // Sub-pixel noise is not a move.
  assert.equal(layoutChanged([read()], [read({ rects: [{ x: 10.4, y: 20.3, w: 100, h: 30 }] })]), '');
  // A frame that appears or goes away between the reads.
  assert.equal(layoutChanged([read()], [read(), read({ isTop: false })]), 'moved');
});

test('REC-09 decision 130 imageScale: device pixels per CSS pixel from the image, refused when width and height disagree', () => {
  assert.deepEqual(imageScale({ w: 800, h: 600 }, { w: 1600, h: 1200 }), { sx: 2, sy: 2 });
  // Browser zoom 150 %: the viewport is smaller in CSS pixels, the image is the same.
  assert.deepEqual(imageScale({ w: 1000, h: 500 }, { w: 1500, h: 750 }), { sx: 1.5, sy: 1.5 });
  assert.equal(imageScale({ w: 800, h: 600 }, { w: 1600, h: 900 }), null);
  assert.equal(imageScale({ w: 0, h: 600 }, { w: 1600, h: 1200 }), null);
});

test('REC-09 decision 130 frameCoverage: every drawn frame must answer, and answer with the recorder in it', () => {
  assert.equal(frameCoverage([read()]), '');
  assert.equal(frameCoverage([read({ drawnFrames: 1 }), read({ isTop: false })]), '');
  // A drawn frame that did not answer at all, or answered without the recorder (another site, about:blank).
  assert.equal(frameCoverage([read({ drawnFrames: 2 }), read({ isTop: false })]), 'unreadableFrame');
  assert.equal(frameCoverage([read({ drawnFrames: 1 }), { noScript: true, drawn: true }]), 'unreadableFrame');
  // A hidden child frame with the recorder does not stand in for a drawn one that stayed silent.
  assert.equal(frameCoverage([read({ drawnFrames: 1 }), read({ isTop: false, viewport: { w: 0, h: 0 } })]), 'unreadableFrame');
  // A frame without the recorder that draws nothing is not a risk.
  assert.equal(frameCoverage([read(), { noScript: true, drawn: false }]), '');
  assert.equal(frameCoverage([read({ unreliable: 'tooMany' })]), 'tooMany');
  assert.equal(frameCoverage([read({ zoom: 1, pinch: 1.5 })]), 'zoom');
});

test('REC-09 decision 130 redactionPlan: the boxes to black out, or the reason to store nothing', () => {
  const before = [read()];
  const ok = redactionPlan(before, [read()], { w: 1600, h: 1200 }, [{ x: 0, y: 0, w: 4, h: 4 }]);
  assert.equal(ok.skip, '');
  assert.deepEqual(ok.boxes, deviceRects([{ x: 0, y: 0, w: 4, h: 4 }, { x: 10, y: 20, w: 100, h: 30 }], { w: 800, h: 600 }, { w: 1600, h: 1200 }));
  assert.equal(redactionPlan(before, [read({ scroll: { x: 0, y: 5 } })], { w: 1600, h: 1200 }, []).skip, 'moved');
  assert.equal(redactionPlan(before, [read()], { w: 1600, h: 900 }, []).skip, 'scale');
  // Every reason has words for the step list.
  for (const k of ['moved', 'scale', 'zoom', 'tooMany', 'unreadableFrame']) assert.match(SKIP_TEXT[k], /^no screenshot \(/, k);
});

test('REC-09 decision 130 frameBoundsCheck: each sensitive frame keeps its identity and outer bounds between the reads', async () => {
  const { frameBoundsCheck } = await import('../shared/screenshots.js');
  const f = (over = {}) => ({ frameId: 4, selector: 'iframe[name="inner"]', rect: { x: 0, y: 0, w: 400, h: 200 }, matches: 1, ...over });
  assert.equal(frameBoundsCheck([f()], [f()]), '');
  assert.equal(frameBoundsCheck([], []), '');
  assert.equal(frameBoundsCheck([f()], [f({ rect: { x: 0, y: 0.4, w: 400, h: 200 } })]), '', 'sub-pixel noise');
  assert.equal(frameBoundsCheck([f()], [f({ rect: { x: 0, y: 140, w: 400, h: 200 } })]), 'frameMoved');
  assert.equal(frameBoundsCheck([f()], [f({ rect: { x: 0, y: 0, w: 400, h: 260 } })]), 'frameMoved', 'resized');
  assert.equal(frameBoundsCheck([f()], [f({ frameId: 9 })]), 'frameMoved', 'another frame behind the same selector');
  assert.equal(frameBoundsCheck([f()], []), 'frameMoved', 'gone');
  assert.equal(frameBoundsCheck([], [f()]), 'frameMoved', 'came');
  assert.equal(frameBoundsCheck([f()], [f({ selector: 'iframe[name="other"]' })]), 'frameMoved');
  // The selector must name exactly one element in the top document, or the frame cannot be placed.
  assert.equal(frameBoundsCheck([f({ matches: 2 })], [f({ matches: 2 })]), 'maskedFrame');
  assert.equal(frameBoundsCheck([f()], [f({ rect: null })]), 'maskedFrame');
  for (const k of ['tabChanged', 'frameMoved']) assert.match(SKIP_TEXT[k], /^no screenshot \(/, k);
});
