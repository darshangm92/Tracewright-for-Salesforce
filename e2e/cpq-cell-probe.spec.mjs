// TEST-03 decision 138 (V-59 follow-up, independent review 2026-12-22): the read-only console probe that a person runs on
// the CPQ line editor's open cell input. It walks up through shadow hosts to the containing cell, so an input behind an
// open shadow root inside the cell (as the Playwright trace of 2026-12-21 showed) is not mistaken for one outside it:
// a native closest() stops at the shadow root and returns null there. The probe reports "outside the cell" only when
// its walk reached the document; anything else is "unknown". Text selection is reported as booleans only. Focus is read
// from the input's own root up to the document (each root's activeElement is the input or the host it sits in), so it is
// right behind closed shadow roots too, and "unknown" when the input is in no document (independent review 2026-12-22).
// Values, ids and markup here are synthetic. No extension is loaded: the probe uses the DOM only.
import { test, expect, chromium } from '@playwright/test';

/** The probe as the manual checklist prints it; the console line is PROBE + '($0)'. Never prints a value. */
const PROBE = String.raw`((e) => {
  if (!e || e.nodeType !== 1) return JSON.stringify({ error: 'select the editor input in Elements first' });
  const doc = e.ownerDocument;
  let cell = null, hostsCrossed = 0, reached = 'unknown';
  for (let n = e; ; ) {
    let next = n.parentElement;
    if (!next) {
      const p = n.parentNode;
      if (p && p.nodeType === 11 && p.host) { next = p.host; hostsCrossed += 1; }
      else { reached = p && p.nodeType === 9 ? 'document' : 'detached'; break; }
    }
    if (next.hasAttribute('field')) { cell = next; reached = 'cell'; break; }
    n = next;
  }
  const has = (c) => !!cell && cell.classList.contains(c);
  let focused = true;
  for (let n = e; ; ) {
    const r = n.getRootNode();
    if (!r || !('activeElement' in r)) { focused = 'unknown'; break; }
    if (r.activeElement !== n) { focused = false; break; }
    if (r.nodeType === 9) break;
    n = r.host;
  }
  let s = null, t = null;
  try { s = e.selectionStart; t = e.selectionEnd; } catch (_) { /* this element has no text selection */ }
  const known = typeof s === 'number' && typeof t === 'number';
  const len = typeof e.value === 'string' ? e.value.length : 0;
  return JSON.stringify({
    tag: e.tagName.toLowerCase(), type: e.getAttribute('type') || '', display: doc.defaultView.getComputedStyle(e).display,
    connected: e.isConnected, inCell: cell ? true : reached === 'document' ? false : 'unknown', reached, shadowHostsCrossed: hostsCrossed,
    cellField: cell ? cell.getAttribute('field') : null, cellTag: cell ? cell.tagName.toLowerCase() : null,
    cellClasses: { td: has('td'), sfLeTableCell: has('sf-le-table-cell'), th: has('th'), editMode: has('editMode'), sfHasFocus: has('sf-has-focus') },
    plainClosestFound: !!e.closest('[field]'), focused, pageHasFocus: doc.hasFocus(),
    selection: { known, hasText: len > 0, any: known ? t > s : null, all: known ? len > 0 && s === 0 && t === len : null }
  });
})`;

/** Synthetic values: the output must never hold them. */
const VALUES = ['73519', '4.25'];

/**
 * Builds every case in the page and keeps each probed element on window.__els.
 * plain: ordinary DOM, input inside the Quantity cell.
 * trace: the 2026-12-21 trace's chain: sb-le-group > (open) sf-standard-table > (open) div#datatable > div.tbody >
 *   sf-le-table-row > (open) div#content.tr > div.row > the Quantity cell > div.w > div > sb-input > (open)
 *   iron-input.inlineEdit > input.
 * twoRoots: the Additional Disc. cell with two nested open shadow roots between it and the input.
 * closed: a closed shadow root between the cell and the input; closedSibling: a second input in that closed root.
 * floating: an input appended to the body, outside every cell; floatingShadow: the same behind an open shadow host.
 * detached: an input in no document. empty: an empty input inside a cell. number: a type=number input inside a cell (no selection API).
 */
function build(values) {
  const el = (tag, attrs = {}, parent = null) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const cell = (parent, field) => el('div', { class: 'td sf-le-table-cell container sf-le-table-row focusable right editable editMode sf-has-focus', field, tabindex: '-1' }, parent);
  const input = (parent, type = 'text', value = values[0]) => { const i = el('input', { id: 'myinput', class: 'myinput numberInput', type }, parent); i.value = value; return i; };
  const els = {};

  els.plain = input(el('div', {}, el('div', { class: 'w' }, cell(el('div', { class: 'row' }, document.body), 'SBQQ__Quantity__c'))));

  const group = el('sb-le-group', {}, document.body);
  const table = el('sf-standard-table', { id: 'standardLines' }, group.attachShadow({ mode: 'open' }));
  const tbody = el('div', { class: 'tbody' }, el('div', { id: 'datatable', class: 'datatable leTable' }, table.attachShadow({ mode: 'open' })));
  const row = el('sf-le-table-row', { class: 'row' }, tbody);
  const rowContent = el('div', { class: 'row' }, el('div', { id: 'content', class: 'tr show' }, row.attachShadow({ mode: 'open' })));
  el('div', { class: 'r' }, cell(rowContent, 'SBQQ__ProductCode__c')).textContent = 'SYN-1';
  const sbInput = el('sb-input', {}, el('div', {}, el('div', { class: 'w' }, cell(rowContent, 'SBQQ__Quantity__c'))));
  els.trace = input(el('iron-input', { class: 'inlineEdit' }, sbInput.attachShadow({ mode: 'open' })));

  const disc = el('sb-input', {}, el('div', { class: 'w' }, cell(rowContent, 'SBQQ__AdditionalDiscount__c')));
  const inner = el('sb-inner', {}, disc.attachShadow({ mode: 'open' }));
  els.twoRoots = input(el('iron-input', { class: 'inlineEdit' }, inner.attachShadow({ mode: 'open' })), 'text', values[1]);

  const closedHost = el('sb-input', {}, el('div', { class: 'w' }, cell(el('div', { class: 'row' }, document.body), 'SBQQ__Quantity__c')));
  const closedRoot = closedHost.attachShadow({ mode: 'closed' });
  els.closed = input(closedRoot);
  els.closedSibling = input(closedRoot);

  els.floating = input(document.body);
  els.floatingShadow = input(el('x-float', {}, document.body).attachShadow({ mode: 'open' }));
  els.detached = input(el('div'));
  els.empty = input(cell(el('div', { class: 'row' }, document.body), 'SBQQ__Quantity__c'), 'text', '');
  els.number = input(cell(el('div', { class: 'row' }, document.body), 'SBQQ__Quantity__c'), 'number', '5');
  window.__els = els;
}

let browser;
let page;
test.beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chromium', headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.evaluate(build, VALUES);
});
test.afterAll(async () => { await browser.close(); });

/** Runs the probe on one case, as the console line does with $0 (optional page action first). */
async function probe(key, before) {
  const text = await page.evaluate(({ src, key, before }) => {
    const e = window.__els[key];
    if (before) (0, eval)(before)(e);
    return (0, eval)(src)(e);
  }, { src: PROBE, key, before: before ? String(before) : null });
  for (const v of VALUES) expect(text, `case ${key} printed a value`).not.toContain(v);
  return JSON.parse(text);
}

test('TEST-03 decision 138 C3-open probe: ordinary DOM, input inside the Quantity cell', async () => {
  const r = await probe('plain');
  expect([r.inCell, r.reached, r.shadowHostsCrossed, r.cellField, r.plainClosestFound]).toEqual([true, 'cell', 0, 'SBQQ__Quantity__c', true]);
  expect([r.tag, r.type, r.connected]).toEqual(['input', 'text', true]);
  expect(r.cellClasses).toEqual({ td: true, sfLeTableCell: true, th: false, editMode: true, sfHasFocus: true });
});

test('TEST-03 decision 138 C3-open probe: the trace chain, input behind an open shadow root inside the Quantity cell (closest() returns null, the probe finds the cell)', async () => {
  const r = await probe('trace');
  // The defect the review reproduced: the earlier checklist line used closest() alone and read null as "outside the cell".
  expect(r.plainClosestFound).toBe(false);
  expect([r.inCell, r.reached, r.shadowHostsCrossed, r.cellField]).toEqual([true, 'cell', 1, 'SBQQ__Quantity__c']);
});

test('TEST-03 decision 138 C3-open probe: Additional Disc. is its own case, two nested open shadow roots inside its cell', async () => {
  const r = await probe('twoRoots');
  expect([r.inCell, r.shadowHostsCrossed, r.cellField, r.plainClosestFound]).toEqual([true, 2, 'SBQQ__AdditionalDiscount__c', false]);
});

test('TEST-03 decision 138 C3-open probe: a closed shadow root inside the cell is still walked through', async () => {
  const r = await probe('closed');
  expect([r.inCell, r.shadowHostsCrossed, r.cellField]).toEqual([true, 1, 'SBQQ__Quantity__c']);
});

test('TEST-03 decision 138 C3-open probe: an input genuinely outside every cell reads false only after reaching the document', async () => {
  for (const key of ['floating', 'floatingShadow']) {
    const r = await probe(key);
    expect([r.inCell, r.reached, r.cellField, r.connected], key).toEqual([false, 'document', null, true]);
  }
  expect((await probe('floatingShadow')).shadowHostsCrossed).toBe(1);
});

test('TEST-03 decision 138 C3-open probe: a detached input is unknown, never outside', async () => {
  const r = await probe('detached');
  expect([r.inCell, r.reached, r.connected]).toEqual(['unknown', 'detached', false]);
});

test('TEST-03 decision 138 C3-open probe: text selection as booleans only (all, part, caret, empty, no selection API), focus through shadow roots', async () => {
  const all = await probe('trace', (e) => { e.focus(); e.setSelectionRange(0, e.value.length); });
  expect(all.selection).toEqual({ known: true, hasText: true, any: true, all: true });
  expect(all.focused).toBe(true);
  expect(typeof all.pageHasFocus).toBe('boolean');
  const part = await probe('trace', (e) => { e.focus(); e.setSelectionRange(1, 3); });
  expect(part.selection).toEqual({ known: true, hasText: true, any: true, all: false });
  const caret = await probe('twoRoots', (e) => { e.focus(); e.setSelectionRange(2, 2); });
  expect(caret.selection).toEqual({ known: true, hasText: true, any: false, all: false });
  expect(caret.focused).toBe(true);
  expect((await probe('trace')).focused).toBe(false);
  const empty = await probe('empty', (e) => { e.focus(); e.setSelectionRange(0, 0); });
  expect(empty.selection).toEqual({ known: true, hasText: false, any: false, all: false });
  const number = await probe('number');
  expect([number.inCell, number.type, number.selection.known, number.selection.any, number.selection.all]).toEqual([true, 'number', false, null, null]);
});

test('TEST-03 decision 138 C3-open probe (independent review 2026-12-22): focus inside a closed shadow root is read from the input\'s own root', async () => {
  // The review's finding: a focused input in a closed root reported focused:false, although its own root's activeElement
  // was that input (the page's activeElement walk cannot enter a closed root).
  const on = await probe('closed', (e) => e.focus());
  expect(await page.evaluate(() => window.__els.closed.getRootNode().activeElement === window.__els.closed)).toBe(true);
  expect(on.focused).toBe(true);
  // Not focused: another input of the page has the focus, or another input of the same closed root.
  const elsewhere = await probe('closed', () => window.__els.plain.focus());
  expect(elsewhere.focused).toBe(false);
  const sibling = await probe('closed', () => window.__els.closedSibling.focus());
  expect(sibling.focused).toBe(false);
  // Open roots, as before: focused and not focused.
  expect((await probe('trace', (e) => e.focus())).focused).toBe(true);
  expect((await probe('trace', () => window.__els.plain.focus())).focused).toBe(false);
});

test('TEST-03 decision 138 C3-open probe: focus is "unknown" when it cannot be read (an input in no document), never false', async () => {
  const r = await probe('detached');
  expect(r.focused).toBe('unknown');
});

test('TEST-03 decision 138 C3-open probe: no element selected gives the instruction, not a result', async () => {
  const text = await page.evaluate((src) => (0, eval)(src)(undefined), PROBE);
  expect(JSON.parse(text)).toEqual({ error: 'select the editor input in Elements first' });
});
