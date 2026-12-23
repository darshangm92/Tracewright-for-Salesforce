// SEC-02 / REC-14 / SF-06 owner decision 140 (the input shape of decision 138): a grid edit in a column that is sensitive
// by its header or by its field API name is masked, though the CPQ editor input carries no attribute of its own; in a
// screenshot, the open editor and the closed value of such a column are blacked out. Columns that are not sensitive keep
// their values. Values are synthetic: every sensitive value starts with "QX", so one check finds any copy of any of them.
// The markup is built in this test; test-pages/ stays frozen (decisions 110 and 117). Each part is marked:
// SEEN (the decision 138 trace record of 2026-12-21: Developer Edition, CPQ 240.5.0, Quantity only; results 1 to 6):
//   1 line cells are [field] elements whose class list holds td and sf-le-table-cell, with container, sf-le-table-row and
//     focusable; numeric cells add right, editable ones add editable;
//   2 header cells are div.th[field] inside sf-le-table-header, with alignment and sorting classes and never td;
//   3 sb-le-group > (open root) sf-standard-table#standardLines > (open root) div#datatable.datatable.leTable > div.tbody >
//     sf-le-table-row.row > (open root) div#content.tr > div.row > the cell;
//   4 a closed cell holds one div.r with the value as text (div.r.dirty after an edit), and the click lands on that div.r;
//   5 after one click: cell > div.w > div > sb-input > (open root) iron-input.inlineEdit >
//     input#myinput.myinput.numberInput[type=text], with no aria-*, role, name or placeholder attribute; the cell adds
//     sf-has-focus and editMode, and the row's div#content adds show;
//   6 after Tab the cell still holds the input in editMode; a click on another cell commits.
// FILLED IN: every value; every column other than Product Code, Product Name and Quantity (Additional Disc., the invented
//   sensitive columns, the checkbox columns, Net Total) and every header text; sf-le-table-header's place (first child of
//   div#datatable) and its own open root; the Additional Disc. editor (the Quantity editor again: V-59 has not read it);
//   the input-level case's aria-label; the checkbox cells; the commit and cancel handlers (a click on another cell or on
//   "After" commits, Escape reverts); the layout styles; and the whole edit-trigger grid of the alternate path (shaped
//   like a Lightning datatable's inline edit, not read on an org).
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording, storage } from './fixtures.mjs';

const COLS = [
  { field: 'SBQQ__ProductCode__c', header: 'Product Code' },
  { field: 'SBQQ__ProductName__c', header: 'Product Name' },
  { field: 'SBQQ__Quantity__c', header: 'Quantity', edit: true, right: true },
  { field: 'SBQQ__AdditionalDiscount__c', header: 'Additional Disc. (%)', edit: true, right: true },
  // Sensitive by its header only (the default pattern finds "secret"; the field does not match).
  { field: 'SBQQ__Memo1__c', header: 'Secret Code', edit: true },
  // Sensitive by its field API name only ("card", "token"; the header does not match).
  { field: 'SBQQ__CardToken__c', header: 'Reference', edit: true },
  // Ordinary column; the editor input itself is sensitive (its own aria-label): the existing input-level rule.
  { field: 'SBQQ__Note__c', header: 'Note', edit: true, ownLabel: 'Passcode' },
  { field: 'SBQQ__Flag1__c', header: 'Secret Flag', box: true },
  { field: 'SBQQ__Optional__c', header: 'Optional', box: true },
  { field: 'SBQQ__NetTotal__c', header: 'Net Total', right: true },
];
const LINES = [
  { SBQQ__ProductCode__c: 'SYN-100', SBQQ__ProductName__c: 'Synthetic Widget', SBQQ__Quantity__c: '3', SBQQ__AdditionalDiscount__c: '5', SBQQ__Memo1__c: 'QXH-OLD-1', SBQQ__CardToken__c: 'QXA-OLD-1', SBQQ__Note__c: 'QXN-OLD-1', SBQQ__Flag1__c: false, SBQQ__Optional__c: false, SBQQ__NetTotal__c: '300.00' },
  { SBQQ__ProductCode__c: 'SYN-200', SBQQ__ProductName__c: 'Synthetic Gadget', SBQQ__Quantity__c: '4', SBQQ__AdditionalDiscount__c: '8', SBQQ__Memo1__c: 'QXH-OLD-2', SBQQ__CardToken__c: 'QXA-OLD-2', SBQQ__Note__c: 'QXN-OLD-2', SBQQ__Flag1__c: true, SBQQ__Optional__c: true, SBQQ__NetTotal__c: '640.00' },
];

/** Builds the line editor (see the SEEN and FILLED IN notes above) and its page behavior, in the page. */
function buildLines({ cols, lines, colors }) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const css = '<style>.tr,.row{display:flex}.td,.th{width:112px;min-height:26px;padding:2px 4px;border:1px solid #ccc;box-sizing:border-box;font:12px sans-serif}'
    + '.r{display:block;min-height:20px}input{width:96px;box-sizing:border-box}</style>';
  const paint = (c) => (colors && colors[c.field] ? ` style="${colors[c.field]}"` : '');
  const cellClass = (c) => ['td', 'sf-le-table-cell', 'container', 'sf-le-table-row', 'focusable', c.right ? 'right' : '', c.edit || c.box ? 'editable' : ''].filter(Boolean).join(' ');
  const group = document.createElement('sb-le-group');
  document.body.prepend(group);
  const groupRoot = group.attachShadow({ mode: 'open' });
  groupRoot.innerHTML = '<sf-standard-table id="standardLines"></sf-standard-table>';
  const tableRoot = groupRoot.querySelector('sf-standard-table').attachShadow({ mode: 'open' });
  tableRoot.innerHTML = `${css}<div id="datatable" class="datatable leTable"><sf-le-table-header></sf-le-table-header><div class="tbody"></div></div>`;
  tableRoot.querySelector('sf-le-table-header').attachShadow({ mode: 'open' }).innerHTML = `${css}<div class="tr">${cols
    .map((c) => `<div class="th leftAligned arrow-on-hover sortable" field="${c.field}">${esc(c.header)}</div>`).join('')}</div>`;
  const tbody = tableRoot.querySelector('.tbody');
  let editor = null;

  function close(commit) {
    if (!editor) return;
    const { cell, input, rowRoot, old } = editor;
    editor = null;
    cell.classList.remove('editMode', 'sf-has-focus');
    rowRoot.getElementById('content').classList.remove('show');
    const changed = commit && input.value !== old;
    cell.innerHTML = `<div class="r${changed ? ' dirty' : ''}"${paint(cols.find((c) => c.field === cell.getAttribute('field')))}>${esc(changed ? input.value : old)}</div>`;
  }
  function open(cell, col, rowRoot) {
    const old = cell.querySelector('div.r').textContent;
    cell.classList.add('editMode', 'sf-has-focus');
    rowRoot.getElementById('content').classList.add('show');
    cell.innerHTML = '<div class="w"><div><sb-input></sb-input></div></div>';
    const sb = cell.querySelector('sb-input').attachShadow({ mode: 'open' });
    sb.innerHTML = `${css}<iron-input class="inlineEdit"><input id="myinput" class="myinput numberInput" type="text"${col.ownLabel ? ` aria-label="${col.ownLabel}"` : ''}${paint(col)}></iron-input>`;
    const input = sb.getElementById('myinput');
    input.value = old;
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(false); });
    editor = { cell, input, rowRoot, old };
    input.focus();
  }
  lines.forEach((l, i) => {
    const row = document.createElement('sf-le-table-row');
    row.className = 'row';
    tbody.appendChild(row);
    const rowRoot = row.attachShadow({ mode: 'open' });
    rowRoot.innerHTML = `${css}<div id="content" class="tr"><div class="row">${cols.map((c) => {
      const inner = c.box ? `<input type="checkbox"${l[c.field] ? ' checked' : ''}>` : `<div class="r"${paint(c)}>${esc(l[c.field])}</div>`;
      return `<div class="${cellClass(c)}" field="${c.field}" index="${i}" tabindex="-1">${inner}</div>`;
    }).join('')}</div></div>`;
    rowRoot.addEventListener('click', (e) => {
      const t = e.composedPath()[0];
      const value = t && t.closest ? t.closest('div.r') : null;
      if (!value) return;
      const cell = value.parentElement;
      const col = cols.find((c) => c.field === cell.getAttribute('field'));
      close(true); // a click on another cell commits the open editor (SEEN, result 6)
      if (col && col.edit) open(cell, col, rowRoot);
    });
  });
  const after = document.createElement('button');
  after.type = 'button';
  after.textContent = 'After';
  after.addEventListener('click', () => close(true));
  document.body.appendChild(after);
}

/**
 * FILLED IN: a grid with edit triggers (shaped like a Lightning datatable's inline edit, not read on an org). The pencil
 * opens an editor outside the row, inside the grid (or, `outside`, appended to the body); Enter commits, Escape cancels.
 * "Card Token" is sensitive by its header; the editor's own name ("Edit value") is not sensitive. "Secret Memo" is a
 * column in edit mode: an input always drawn in the cell, labelled "Line memo" (not sensitive), sensitive by its header.
 * Decision 141 options (FILLED IN, defaults give the markup above): `keep` leaves the editor shown after Enter and Escape
 * (Enter still writes the value back); `memoHeader` and `memoField` rename the memo column and give it a `field` API name
 * (on its header and cells); `wrap` puts a `data-target-selection-name` on the memo cell (the input's parent); `extra`
 * adds two wrapped columns ("Plain Memo", not sensitive; "Note", whose wrapper names a sensitive field) and a labelled
 * "Comment" input outside the grid; `rowPad` gives the data row a left padding that is the row's own (not a cell's).
 */
function buildTriggerGrid({ green, outside, keep = false, memoHeader = 'Secret Memo', memoField = '', wrap = '', extra = false, rowPad = false }) {
  const g = green ? ` style="${green}"` : '';
  const mf = memoField ? ` field="${memoField}"` : '';
  const host = document.createElement('div');
  host.innerHTML = `<div role="grid" aria-label="Payment Lines" id="pay">
    <div role="row"><div role="columnheader">Product Code</div><div role="columnheader">Card Token</div><div role="columnheader">Amount</div><div role="columnheader"${mf}>${memoHeader}</div>${extra ? '<div role="columnheader">Plain Memo</div><div role="columnheader">Note</div>' : ''}</div>
    <div role="row"${rowPad ? ' style="padding-left:40px" id="pay-row"' : ''}><div role="gridcell">SYN-300</div>
      <div role="gridcell"><span class="v"${g}>QXP-OLD-1</span><button type="button" class="slds-cell-edit__button" aria-label="Edit Card Token">e</button></div>
      <div role="gridcell"><span class="v">40</span><button type="button" class="slds-cell-edit__button" aria-label="Edit Amount">e</button></div>
      <div role="gridcell"${mf}${wrap ? ` data-target-selection-name="${wrap}"` : ''}><label for="memo-1">Line memo</label><input type="text" id="memo-1" value="QXM-OLD-1"></div>${extra
    ? '<div role="gridcell" data-target-selection-name="sfdc:RecordField.Example.PlainMemo__c"><label for="plain-1">Plain memo</label><input type="text" id="plain-1" value="PLAIN-MEMO-1"></div>'
      + '<div role="gridcell" data-target-selection-name="sfdc:RecordField.Example.Passcode__c"><label for="note-1">Note code</label><input type="text" id="note-1" value="QXF-OLD-1"></div>' : ''}</div>
    <section id="pop" hidden><label for="pop-input">Edit value</label><input type="text" id="pop-input"${g}></section></div>${extra
    ? '<p><label for="comment">Comment</label><input type="text" id="comment" value="PLAIN-COMMENT"></p>' : ''}`;
  document.body.appendChild(host);
  const pop = host.querySelector('#pop');
  if (outside) document.body.appendChild(pop);
  const input = pop.querySelector('#pop-input');
  let span = null;
  host.querySelector('#pay').addEventListener('click', (e) => {
    const b = e.target.closest('button.slds-cell-edit__button');
    if (!b) return;
    span = b.parentElement.querySelector('.v');
    input.value = span.textContent;
    pop.hidden = false;
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { span.textContent = input.value; if (!keep) pop.hidden = true; }
    if (e.key === 'Escape' && !keep) pop.hidden = true;
  });
}

/**
 * Opens the line editor page (a CPQ frame by its path) with the markup above; with `lightning`, a Lightning-like page that
 * holds only the edit-trigger grid (its page snapshot lists labelled fields, which the CPQ frame's does not).
 */
async function linesPage(context, sw, { colors = null, trigger = false, green = '', outside = false, lightning = false, grid = {} } = {}) {
  // /apex/sb is a CPQ line editor page by its path (sf-config cpqLineEditorPages); its fixture content is replaced here.
  const { page, tabId } = await openFixture(context, sw, lightning ? '/errors' : '/apex/sb');
  await page.evaluate(() => { document.body.innerHTML = ''; });
  if (!lightning) await page.evaluate(buildLines, { cols: COLS, lines: LINES, colors });
  if (trigger) await page.evaluate(buildTriggerGrid, { green, outside, ...grid });
  return { page, tabId };
}

/** Start recording; wait for the first snapshot (the page is recording by then) before acting. */
async function begin(context, sw, extensionId, consoleErrors, tabId, page, { maskAll = false } = {}) {
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  if (maskAll) await panel.getByLabel('Mask all typed values').check();
  await startRecording(panel, sw);
  const r = await waitForStorage(sw, 'recording', (x) => x && x.active && x.snapshots.length >= 1);
  expect(r.options.maskAllTyped).toBe(maskAll);
  await page.bringToFront();
  return panel;
}

/** The value element of a cell (SEEN: the click lands on div.r). */
const valueOf = (page, row, field) => page.locator(`sf-le-table-row >> nth=${row}`).locator(`[field="${field}"] div.r`);
const editor = (page) => page.locator('#myinput');

/** Click a closed value, type the new one, commit with a key (Tab, as the trace; or Enter). */
async function editCell(page, row, field, value, key = 'Tab') {
  await valueOf(page, row, field).click();
  await expect(editor(page)).toBeFocused();
  await editor(page).fill(value);
  await editor(page).press(key);
}

const edits = (r) => r.events.filter((e) => e.type === 'gridEdit');
/** A line snapshot taken after the last grid edit (one is also sent when the page starts recording). */
const linesAfterEdit = (r) => !!r.lineSnapshot && edits(r).length > 0 && r.lineSnapshot.takenAt > edits(r).at(-1).ts;
const gridRow = (e) => [e.rowKey, e.column, e.columnField, e.oldValue, e.newValue, !!e.masked];

/** GEN-03 The user message of "Preview what will be sent". */
async function previewText(panel) {
  await panel.getByRole('tab', { name: /^Generate/ }).click();
  await panel.getByRole('button', { name: 'Preview what will be sent' }).click();
  const dlg = panel.getByRole('dialog', { name: 'Preview what will be sent' });
  await expect(dlg).toBeVisible();
  const text = await dlg.getByRole('region', { name: 'User message' }).textContent();
  await dlg.getByRole('button', { name: 'Close' }).click();
  return text;
}

/**
 * Stop; then everything a value could reach: the stored recording (page snapshots and the line snapshot included), its
 * .json export, the preview, the automation step lines and the whole automation request (Playwright TypeScript and
 * Selenium Java, as the worker builds it), and the step list.
 */
async function everywhere(panel, sw) {
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const exported = await panel.evaluate(async (r) => (await import('/shared/recording-io.js')).recordingToJson(r, { masker: null }), rec);
  const sent = await previewText(panel);
  const auto = await panel.evaluate(async (r) => {
    const { formatAutomationStep } = await import('/background/prompts/automation.js');
    const { buildAutomationRequest } = await import('/background/automate-input.js');
    const { mergeSettings } = await import('/shared/settings.js');
    const lines = [];
    for (const [framework, language] of [['playwright', 'TypeScript'], ['selenium', 'Java']]) {
      lines.push(...r.events.map((e, i) => JSON.stringify(formatAutomationStep(e, i + 1, framework, language, {}))));
      const settings = mergeSettings({ automation: { framework, language } });
      const results = { testCases: [{ id: 'TC-001', title: 'Edit quote lines', steps: [{ step: 1, action: 'Edit the lines', expected: 'Saved' }] }] };
      const req = buildAutomationRequest(settings, r, results, ['TC-001']);
      lines.push(req.system, req.user);
    }
    return lines.join('\n');
  }, rec);
  const steps = await panel.evaluate(async (r) => {
    const { describeEvent } = await import('/shared/steps.js');
    return r.events.map((e) => describeEvent(e));
  }, rec);
  test.info().annotations.push({ type: 'steps', description: steps.join(' | ') });
  return { rec, all: [JSON.stringify(rec), exported, sent, auto, steps.join('\n')].join('\n'), steps, auto };
}

/** The step-list text and the automation action line of one event. */
async function linesOf(panel, e) {
  return panel.evaluate(async (ev) => {
    const { describeEvent } = await import('/shared/steps.js');
    const { interactionLines } = await import('/background/prompts/automation.js');
    return [describeEvent(ev), ...interactionLines(ev, 'playwright', 'TypeScript').map((x) => x.line || x.gap)].join('\n');
  }, e);
}

test('SEC-02 REC-14 decision 140 a column sensitive by its header only: the CPQ editor\'s old and new values are masked everywhere (global masking off); Escape records nothing', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  // Cancelled first (decision 134: Escape in a cell editor records nothing), then committed with Tab as in the trace.
  await valueOf(page, 0, 'SBQQ__Memo1__c').click();
  await editor(page).fill('QXH-ESC-1');
  await editor(page).press('Escape');
  await expect(valueOf(page, 0, 'SBQQ__Memo1__c')).toHaveText('QXH-OLD-1');
  await editCell(page, 0, 'SBQQ__Memo1__c', 'QXH-NEW-1');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
  // A page snapshot and a line snapshot taken while the editor is still open (SEEN, result 6: it stays after Tab).
  await page.evaluate(() => history.pushState({}, '', '/apex/sb?after=edit'));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 2 && linesAfterEdit(r));
  await page.getByRole('button', { name: 'After' }).click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && e.target && e.target.accessibleName === 'After'));
  const { rec, all, steps } = await everywhere(panel, sw);
  expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([['SYN-100', 'Secret Code', 'SBQQ__Memo1__c', '<MASKED>', '<MASKED>', true]]);
  expect(all).not.toContain('QX');
  // Field identity stays: the column, its API name and the row (products name the rows, decision 131).
  expect(steps.join('\n')).toContain('Edit "Secret Code" of line "SYN-100" (Synthetic Widget) from "<MASKED>" to "<MASKED>"');
  // The value click opens the editor and is not a step (REC-14).
  expect(rec.events.filter((e) => e.type === 'click').map((e) => e.target.accessibleName)).toEqual(['After']);
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 REC-14 decision 140 a column sensitive by its API name only: masked everywhere when the edit is committed by a click on another cell (change on blur)', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await valueOf(page, 1, 'SBQQ__CardToken__c').click();
  await expect(editor(page)).toBeFocused();
  await editor(page).fill('QXA-NEW-2');
  // No key: the click on another cell's value blurs the input (its "change") and commits the edit (SEEN, result 6).
  await valueOf(page, 1, 'SBQQ__ProductName__c').click();
  await expect(valueOf(page, 1, 'SBQQ__CardToken__c')).toHaveText('QXA-NEW-2');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
  const { rec, all, steps } = await everywhere(panel, sw);
  expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([['SYN-200', 'Reference', 'SBQQ__CardToken__c', '<MASKED>', '<MASKED>', true]]);
  expect(all).not.toContain('QX');
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 REC-14 decision 140 an ordinary column whose editor input is sensitive itself (input-level rule): still masked', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await editCell(page, 0, 'SBQQ__Note__c', 'QXN-NEW-1');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
  const { rec, all, steps } = await everywhere(panel, sw);
  expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([['SYN-100', 'Note', 'SBQQ__Note__c', '<MASKED>', '<MASKED>', true]]);
  expect(all).not.toContain('QX');
  expect(consoleErrors).toEqual([]);
});

test('REC-14 SF-06 decision 140 Quantity and Additional Disc. as separate cases, global masking off: real old and new values, one gridEdit per commit, row key from Product Code, no click step', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await editCell(page, 0, 'SBQQ__Quantity__c', '7');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
  // Additional Disc. committed with Enter (the other key path), on the second line.
  await editCell(page, 1, 'SBQQ__AdditionalDiscount__c', '12', 'Enter');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 2);
  await page.getByRole('button', { name: 'After' }).click();
  const live = await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click') && linesAfterEdit(r));
  // The line snapshot shows the quantities and the discount; the sensitive columns are not quantity or price columns.
  expect(live.lineSnapshot.lines.map((l) => [l.rowKey, l.rowLabel, l.quantity])).toEqual([['SYN-100', 'Synthetic Widget', '7'], ['SYN-200', 'Synthetic Gadget', '4']]);
  const { rec, steps } = await everywhere(panel, sw);
  expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([
    ['SYN-100', 'Quantity', 'SBQQ__Quantity__c', '3', '7', false],
    ['SYN-200', 'Additional Disc. (%)', 'SBQQ__AdditionalDiscount__c', '8', '12', false]]);
  expect(rec.events.filter((e) => e.type === 'click').map((e) => e.target.accessibleName)).toEqual(['After']);
  expect(rec.events.filter((e) => e.type === 'change' || e.type === 'keydown')).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 REC-14 decisions 125 and 140 "Mask all typed values": every typed grid value is masked, sensitive or not; a checkbox keeps its state as check steps do', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, { maskAll: true });
  await editCell(page, 0, 'SBQQ__Quantity__c', '9');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
  await editCell(page, 0, 'SBQQ__Memo1__c', 'QXH-NEW-1');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 2);
  await page.locator('sf-le-table-row >> nth=0').locator('[field="SBQQ__Optional__c"] input').check();
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 3);
  const { rec, all, steps } = await everywhere(panel, sw);
  expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([
    ['SYN-100', 'Quantity', 'SBQQ__Quantity__c', '<MASKED>', '<MASKED>', true],
    ['SYN-100', 'Secret Code', 'SBQQ__Memo1__c', '<MASKED>', '<MASKED>', true],
    ['SYN-100', 'Optional', 'SBQQ__Optional__c', 'unchecked', 'checked', false]]);
  expect(all).not.toContain('QX');
  expect(all).not.toContain('"newValue":"9"');
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 REC-14 decision 140 checkbox edits: a column sensitive by its header masks the state; an ordinary checkbox column keeps it', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const box = (row, field) => page.locator(`sf-le-table-row >> nth=${row}`).locator(`[field="${field}"] input`);
  await box(0, 'SBQQ__Flag1__c').check();
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
  await box(1, 'SBQQ__Flag1__c').uncheck();
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 2);
  await box(0, 'SBQQ__Optional__c').check();
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 3);
  const { rec, steps } = await everywhere(panel, sw);
  const [on, off, plain] = edits(rec);
  expect([on, off, plain].map(gridRow), steps.join('\n')).toEqual([
    ['SYN-100', 'Secret Flag', 'SBQQ__Flag1__c', '<MASKED>', '<MASKED>', true],
    ['SYN-200', 'Secret Flag', 'SBQQ__Flag1__c', '<MASKED>', '<MASKED>', true],
    ['SYN-100', 'Optional', 'SBQQ__Optional__c', 'unchecked', 'checked', false]]);
  // Neither the stored event nor its step or automation line says which way the sensitive box went.
  for (const e of [on, off]) {
    // target.checkState says how a box's state is read ("checked", the property), the same for every checkbox: not a value.
    expect(JSON.stringify({ ...e, target: { ...e.target, checkState: '' } })).not.toMatch(/"(checked|unchecked)"/);
    expect(await linesOf(panel, e)).not.toMatch(/\b(un)?check(ed)?\b/i);
  }
  expect(consoleErrors).toEqual([]);
});

for (const outside of [false, true]) {
  test(`SEC-02 REC-14 decision 140 the alternate path: an editor opened by an edit trigger outside the row (${outside ? 'drawn outside the grid' : 'inside the grid'}), in a column sensitive by its header, is masked; an ordinary column is not`, async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await linesPage(context, sw, { trigger: true, outside, lightning: true });
    const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
    const pop = page.locator('#pop-input');
    await page.getByRole('button', { name: 'Edit Card Token' }).click();
    await expect(pop).toBeFocused();
    await pop.fill('QXP-NEW-1');
    // A page snapshot while the editor outside the row is open (a new URL, so the worker keeps it: one per URL). It lists
    // the editor and the input in edit mode as labelled fields, their values masked by their columns.
    await page.evaluate(() => history.pushState({}, '', '/errors?editing=trigger'));
    const during = await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 2);
    expect(during.snapshots[1].fields.map((f) => [f.label, f.value])).toEqual([['Line memo', '<MASKED>'], ['Edit value', '<MASKED>']]);
    await pop.press('Enter');
    await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
    await page.getByRole('button', { name: 'Edit Amount' }).click();
    await expect(pop).toBeFocused();
    await pop.fill('45');
    await pop.press('Enter');
    await waitForStorage(sw, 'recording', (r) => edits(r).length >= 2);
    await page.evaluate(() => history.pushState({}, '', '/errors?after=edits'));
    await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 3);
    const { rec, all, steps } = await everywhere(panel, sw);
    expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([
      ['SYN-300', 'Card Token', '', '<MASKED>', '<MASKED>', true],
      ['SYN-300', 'Amount', '', '40', '45', false]]);
    expect(all).not.toContain('QX');
    expect(consoleErrors).toEqual([]);
  });
}

test('SEC-02 SF-06 decisions 131 and 140 a price column made sensitive by the pattern (open and closed): masked in the grid edit and the line snapshot; Quantity is not', async ({ context, sw, extensionId, consoleErrors }) => {
  // The user's own pattern: the default one plus "disc" (Additional Disc. becomes sensitive by its header and field).
  await sw.evaluate(async () => {
    const { settings = {} } = await chrome.storage.local.get('settings');
    const masking = { ...(settings.masking || {}), sensitiveFieldPattern: 'pass|secret|token|otp|cvv|card|ssn|iban|account.?number|disc' };
    await chrome.storage.local.set({ settings: { ...settings, masking } });
  });
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await editCell(page, 0, 'SBQQ__AdditionalDiscount__c', '17');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
  // The line snapshot while the editor is open (SEEN, result 6), then closed.
  const open = await waitForStorage(sw, 'recording', linesAfterEdit);
  await page.getByRole('button', { name: 'After' }).click();
  await editCell(page, 1, 'SBQQ__Quantity__c', '6');
  await waitForStorage(sw, 'recording', (r) => edits(r).length >= 2);
  const closed = await waitForStorage(sw, 'recording', (r) => edits(r).length >= 2 && linesAfterEdit(r));
  for (const s of [open.lineSnapshot, closed.lineSnapshot]) {
    expect(s.lines.map((l) => l.prices['Additional Disc. (%)'])).toEqual(['<MASKED>', '<MASKED>']);
  }
  expect(closed.lineSnapshot.lines.map((l) => l.quantity)).toEqual(['3', '6']);
  const { rec, all, steps } = await everywhere(panel, sw);
  expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([
    ['SYN-100', 'Additional Disc. (%)', 'SBQQ__AdditionalDiscount__c', '<MASKED>', '<MASKED>', true],
    ['SYN-200', 'Quantity', 'SBQQ__Quantity__c', '4', '6', false]]);
  expect(all).not.toContain('"newValue":"17"');
  expect(all).not.toMatch(/"Additional Disc\. \(%\)":"\d/);
  expect(consoleErrors).toEqual([]);
});

// ------------------------------------------------------------ screenshots (REC-09, decisions 130 and 140)

const GREEN = 'background:rgb(0,255,0);color:rgb(0,255,0)';
const BLUE = 'background:rgb(0,0,255);color:rgb(0,0,255)';

/** Pixels of the stored image: how many are pure-ish green or blue (as e2e/screenshot-privacy.spec.mjs counts them). */
async function pixels(panel, eventId) {
  return panel.evaluate(async (id) => {
    const { shotBlob } = await import('/sidepanel/lib/shots.js');
    const bmp = await createImageBitmap(await shotBlob(id));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    let green = 0;
    let blue = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 1] > 170 && d[i] < 110 && d[i + 2] < 110) green++;
      if (d[i + 2] > 170 && d[i] < 110 && d[i + 1] < 110) blue++;
    }
    return { green, blue };
  }, eventId);
}

function shotStatus(panel, eventId) {
  return panel.evaluate((id) => new Promise((resolve) => {
    const req = indexedDB.open('tracewright');
    req.onsuccess = () => { const g = req.result.transaction('shotMeta').objectStore('shotMeta').get(id); g.onsuccess = () => resolve(g.result ? (g.result.status === 'ok' ? 'ok' : g.result.reason) : ''); };
  }), eventId);
}

/** Viewport boxes of elements found through open shadow roots by a path of selectors (one per root). */
function deepBox(page, path) {
  return page.evaluate((p) => {
    let n = document;
    for (const sel of p) { n = (n.shadowRoot || n).querySelector(sel); if (!n) return null; }
    const b = n.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  }, path);
}
const LINE = (i) => ['sb-le-group', 'sf-standard-table', `sf-le-table-row:nth-of-type(${i + 1})`];
const covers = (r, b) => r.x <= b.x + 1 && r.y <= b.y + 1 && r.x + r.w >= b.x + b.w - 1 && r.y + r.h >= b.y + b.h - 1;
const meets = (r, b) => r.x < b.x + b.w && b.x < r.x + r.w && r.y < b.y + b.h && b.y < r.y + r.h;

test.describe('screenshots, with access to all sites', () => {
  test.use({ allUrls: true });

  for (const [maskAll, outside] of [[false, false], [false, true], [true, false]]) {
    test(`REC-09 SEC-02 decision 140 the open editor and the closed values of columns sensitive by header or API name are blacked out, edit-trigger editor ${outside ? 'drawn outside the grid' : 'inside the grid'} included${maskAll ? ' ("Mask all typed values")' : '; Quantity is not'}`, async ({ context, sw, extensionId, consoleErrors }) => {
      const colors = { SBQQ__Memo1__c: GREEN, SBQQ__CardToken__c: GREEN, SBQQ__Quantity__c: BLUE };
      const { page, tabId } = await linesPage(context, sw, { colors, trigger: true, green: GREEN, outside });
      const go = await page.evaluate(() => { const b = document.createElement('button'); b.id = 'go'; b.textContent = 'Go'; document.body.appendChild(b); return true; });
      expect(go).toBe(true);
      const panel = await openPanel(context, extensionId, tabId, consoleErrors);
      await panel.getByRole('tabpanel', { name: 'Record' }).getByLabel('Screenshots').check();
      if (maskAll) await panel.getByLabel('Mask all typed values').check();
      await expect.poll(async () => (await storage(sw, 'settings')).capture.screenshots).toBe(true);
      await startRecording(panel, sw);
      await waitForStorage(sw, 'recording', (r) => r && r.active && r.snapshots.length >= 1);
      await page.bringToFront();
      // Open both editors and leave them open: the CPQ one (in its cell), then the edit-trigger one (outside the row),
      // the text entry that takes the focus after the trigger (masked as that cell's editor even drawn outside the grid).
      await valueOf(page, 0, 'SBQQ__Memo1__c').click();
      await expect(editor(page)).toBeFocused();
      await page.getByRole('button', { name: 'Edit Card Token' }).click();
      await expect(page.locator('#pop-input')).toBeFocused();

      // A4: the content script's own list of rectangles holds the open editor and every closed sensitive value.
      const rects = await sw.evaluate(async (id) => (await chrome.scripting.executeScript({ target: { tabId: id }, func: () => globalThis.TW.screen.maskedRects() }))[0].result.rects, tabId);
      const openBox = await deepBox(page, [...LINE(0), '[field="SBQQ__Memo1__c"] sb-input', '#myinput']);
      const closedBoxes = [await deepBox(page, [...LINE(1), '[field="SBQQ__Memo1__c"] div.r']),
        await deepBox(page, [...LINE(0), '[field="SBQQ__CardToken__c"] div.r']), await deepBox(page, [...LINE(1), '[field="SBQQ__CardToken__c"] div.r'])];
      const popBox = await page.locator('#pop-input').boundingBox();
      const triggerClosed = await page.locator('#pay [role=gridcell] .v').first().boundingBox();
      for (const [name, b] of [['open editor', openBox], ['edit-trigger editor', { x: popBox.x, y: popBox.y, w: popBox.width, h: popBox.height }],
        ['edit-trigger closed value', { x: triggerClosed.x, y: triggerClosed.y, w: triggerClosed.width, h: triggerClosed.height }], ...closedBoxes.map((x, i) => [`closed value ${i}`, x])]) {
        expect(rects.some((r) => covers(r, b)), `${name} ${JSON.stringify(b)} in ${JSON.stringify(rects)}`).toBe(true);
      }
      if (!maskAll) {
        const qty = await deepBox(page, [...LINE(0), '[field="SBQQ__Quantity__c"] div.r']);
        expect(rects.some((r) => meets(r, qty)), 'Quantity is not blacked out').toBe(false);
      }

      await page.locator('#go').click();
      const rec = await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && e.target && e.target.accessibleName === 'Go'));
      const id = rec.events.find((e) => e.type === 'click' && e.target && e.target.accessibleName === 'Go').id;
      await expect.poll(() => shotStatus(panel, id), { timeout: 10_000 }).not.toBe('');
      expect(await shotStatus(panel, id)).toBe('ok');
      const px = await pixels(panel, id);
      expect(px.green, 'green (sensitive) pixels left in the stored image').toBe(0);
      // Quantity's closed values stay visible with global masking off (two cells of 112 x 26 px less borders).
      if (!maskAll) expect(px.blue, 'blue (Quantity) pixels kept').toBeGreaterThan(2500);
      await panel.bringToFront();
      await stopRecording(panel, sw);
      expect(consoleErrors).toEqual([]);
    });
  }
});

// ------------------------------------------------------------ decision 141 (review of decision 140: F1 to F3)

/** REC-05 Assert mode on, from the panel, then back to the page. */
async function assertMode(panel, sw, page) {
  await panel.bringToFront();
  await panel.getByLabel('Assert mode').check();
  await waitForStorage(sw, 'recording', (r) => r.assertMode === true);
  await page.bringToFront();
}

/** REC-05 Alt+click like a user, at the middle of a box or at a point (the menu sits in a closed shadow root). */
async function altClickAt(page, where) {
  const focused = () => page.evaluate(() => document.activeElement && document.activeElement.tagName);
  // A menu that has just closed can keep the focus for about 100 ms (see e2e/picklist-masking.spec.mjs altClick).
  await expect.poll(focused).not.toBe('TRACEWRIGHT-ASSERT');
  const p = typeof where.boundingBox === 'function' ? await where.boundingBox().then((b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })) : where;
  await page.keyboard.down('Alt');
  await page.mouse.click(p.x, p.y);
  await page.keyboard.up('Alt');
  await expect.poll(focused).toBe('TRACEWRIGHT-ASSERT');
}

/** In the open menu: pick the n-th type (menu order, 0 = Is visible), optionally type an expected value, record. */
async function recordAssertKeys(page, { type = null, typed = null } = {}) {
  if (type != null) {
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp');
    for (let i = 0; i < type; i++) await page.keyboard.press('ArrowDown');
  }
  if (typed != null) {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Control+A');
    await page.keyboard.type(typed);
  }
  await page.keyboard.press('Enter');
}
const TEXT_CONTAINS = 3;
const asserts = (r) => r.events.filter((e) => e.type === 'assert');
const assertRow = (e) => [e.assertType, e.expected, !!e.masked];

test('SEC-02 REC-05 decision 141 F1 asserts on a column sensitive by its header only (CPQ editor): Text equals, Text contains with the value typed in, Checked state are masked, expected and target; Quantity keeps its text', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await assertMode(panel, sw, page);
  // The review's reproduction: Alt+click the closed value of "Secret Code", Text equals (the type it opens on), Enter.
  await altClickAt(page, valueOf(page, 0, 'SBQQ__Memo1__c'));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 1);
  await altClickAt(page, valueOf(page, 0, 'SBQQ__Memo1__c'));
  await recordAssertKeys(page, { type: TEXT_CONTAINS, typed: 'QXH-OLD-1' });
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 2);
  // A checkbox of "Secret Flag" (checked on line 2): its state is the masked value (decision 140).
  await altClickAt(page, page.locator('sf-le-table-row >> nth=1').locator('[field="SBQQ__Flag1__c"] input'));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 3);
  await altClickAt(page, valueOf(page, 0, 'SBQQ__Quantity__c'));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 4);
  const { rec, all, steps } = await everywhere(panel, sw);
  const a = asserts(rec);
  expect(a.map(assertRow), steps.join('\n')).toEqual([['textEquals', '<MASKED>', true], ['textContains', '<MASKED>', true], ['checked', '<MASKED>', true], ['textEquals', '3', false]]);
  expect(all).not.toContain('QX');
  // The masked targets keep what holds no value: the field attribute locator of their column.
  for (const e of a.slice(0, 3)) {
    expect(e.target.text || '').not.toMatch(/QX|true|false/);
    expect((e.target.candidates || []).some((c) => c.strategy === 'text')).toBe(false);
  }
  expect(steps.slice(-4, -1).every((s) => s.includes('<MASKED>')), steps.join('\n')).toBe(true);
  // Quantity: the text, its locator and its step as before.
  expect(a[3].target.text).toBe('3');
  expect(steps.at(-1)).toContain('equals "3"');
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 REC-05 decision 141 F1 asserts on a column sensitive by its API name only (CPQ editor): the closed value and the open editor\'s value are masked; an ordinary checkbox keeps its state', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await assertMode(panel, sw, page);
  await altClickAt(page, valueOf(page, 1, 'SBQQ__CardToken__c'));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 1);
  // The open editor (an input with no attribute of its own, decision 138): Value equals, the type it opens on.
  await valueOf(page, 0, 'SBQQ__CardToken__c').click();
  await expect(editor(page)).toBeFocused();
  await altClickAt(page, editor(page));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 2);
  await altClickAt(page, page.locator('sf-le-table-row >> nth=0').locator('[field="SBQQ__Optional__c"] input'));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 3);
  const { rec, all, steps } = await everywhere(panel, sw);
  expect(asserts(rec).map(assertRow), steps.join('\n')).toEqual([['textEquals', '<MASKED>', true], ['valueEquals', '<MASKED>', true], ['checked', 'false', false]]);
  expect(all).not.toContain('QX');
  expect(edits(rec)).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 REC-05 decision 141 F1 asserts on a Lightning-like grid: a closed value with an edit trigger, an input in edit mode, and the whole row are masked; Amount keeps its text', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw, { trigger: true, lightning: true, grid: { rowPad: true } });
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await assertMode(panel, sw, page);
  await altClickAt(page, page.locator('#pay [role=gridcell] .v').first());
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 1);
  await altClickAt(page, page.locator('#memo-1'));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 2);
  // The row itself (its own padding, left of its cells): its text holds the closed value of "Card Token".
  const row = await page.locator('#pay-row').boundingBox();
  await altClickAt(page, { x: row.x + 10, y: row.y + 8 });
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 3);
  await altClickAt(page, page.locator('#pay [role=gridcell] .v').nth(1));
  await recordAssertKeys(page);
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 4);
  const { rec, all, steps } = await everywhere(panel, sw);
  const a = asserts(rec);
  expect(a.map(assertRow), steps.join('\n')).toEqual([['textEquals', '<MASKED>', true], ['valueEquals', '<MASKED>', true], ['textEquals', '<MASKED>', true], ['textEquals', '40', false]]);
  expect(a[2].target.role).toBe('row');
  expect(all).not.toContain('QX');
  // The input keeps its label, which holds no value.
  expect(a[1].target.label).toBe('Line memo');
  expect(a[3].target.text).toBe('40');
  expect(consoleErrors).toEqual([]);
});

for (const [name, grid] of [
  ['its header only ("Secret Memo")', { wrap: 'sfdc:RecordField.Example.Memo__c', extra: true }],
  ['its field API name only ("Memo", field Pay_Token__c)', { wrap: 'sfdc:RecordField.Example.Memo__c', extra: true, memoHeader: 'Memo', memoField: 'Pay_Token__c' }],
]) {
  test(`SEC-02 SF-05 decision 141 F2 a grid input inside a data-target-selection-name wrapper, in a column sensitive by ${name}: masked in the page snapshot; field-level masking and ordinary wrapped fields unchanged`, async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await linesPage(context, sw, { trigger: true, lightning: true, grid });
    const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
    const first = (await storage(sw, 'recording')).snapshots[0];
    const expected = [['Line memo', 'Memo__c', '<MASKED>'], ['Plain memo', 'PlainMemo__c', 'PLAIN-MEMO-1'], ['Note code', 'Passcode__c', '<MASKED>'], ['Comment', '', 'PLAIN-COMMENT']];
    expect(first.fields.map((f) => [f.label, f.apiName, f.value])).toEqual(expected);
    // A typed edit of the wrapped input is a grid edit of the column, masked (decision 140), then a snapshot of a new URL.
    await page.locator('#memo-1').fill('QXM-NEW-1');
    await page.locator('#comment').click();
    await waitForStorage(sw, 'recording', (r) => edits(r).length >= 1);
    await page.evaluate(() => history.pushState({}, '', '/errors?after=wrapped'));
    const later = await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 2);
    expect(later.snapshots[1].fields.map((f) => [f.label, f.apiName, f.value])).toEqual(expected);
    const { rec, all, steps } = await everywhere(panel, sw);
    expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([['SYN-300', grid.memoHeader || 'Secret Memo', grid.memoField || '', '<MASKED>', '<MASKED>', true]]);
    expect(all).not.toContain('QX');
    expect(all).toContain('PLAIN-MEMO-1');
    expect(consoleErrors).toEqual([]);
  });
}

for (const outside of [false, true]) {
  test(`SEC-02 REC-14 decision 141 F3 an edit-trigger editor that stays visible (${outside ? 'drawn outside the grid' : 'inside the grid'}) is masked after Tab, Enter, Escape and blur, and in an assert; reused for Amount it is not, and an unrelated field never is`, async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await linesPage(context, sw, { trigger: true, outside, lightning: true, grid: { keep: true, extra: true } });
    const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
    const pop = page.locator('#pop-input');
    /** A page snapshot of a new URL (the worker keeps one per URL), as label -> value. */
    const snap = async (tag) => {
      await page.evaluate((t) => history.pushState({}, '', `/errors?at=${t}`), tag);
      const r = await waitForStorage(sw, 'recording', (x) => x.snapshots.some((s) => s.url.endsWith(`at=${tag}`)));
      return Object.fromEntries(r.snapshots.find((s) => s.url.endsWith(`at=${tag}`)).fields.map((f) => [f.label, f.value]));
    };
    const trigger = (name) => page.getByRole('button', { name: `Edit ${name}` }).click();
    // Commit with Tab (the review's reproduction): the editor stays shown with the value typed.
    await trigger('Card Token');
    await expect(pop).toBeFocused();
    await pop.fill('QXP-TAB-1');
    await pop.press('Tab');
    await waitForStorage(sw, 'recording', (r) => edits(r).length === 1);
    await expect(pop).toBeVisible();
    expect((await snap('tab'))['Edit value']).toBe('<MASKED>');
    // Typed into again while it is still shown, with no edit pending: a plain change, masked by the tie.
    await pop.click();
    await pop.fill('QXP-AGN-1');
    await pop.press('Tab');
    await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change'));
    // Commit with Enter (this page writes the value back and keeps the editor shown).
    await trigger('Card Token');
    await pop.fill('QXP-ENT-1');
    await pop.press('Enter');
    await waitForStorage(sw, 'recording', (r) => edits(r).length === 2);
    expect((await snap('enter'))['Edit value']).toBe('<MASKED>');
    // Cancelled with Escape: no edit; the typed value is still in the shown editor.
    await trigger('Card Token');
    await pop.fill('QXP-ESC-1');
    await pop.press('Escape');
    expect((await snap('escape'))['Edit value']).toBe('<MASKED>');
    // Committed by blur (a click into the unrelated Comment field).
    await trigger('Card Token');
    await pop.fill('QXP-BLR-1');
    await page.locator('#comment').click();
    await waitForStorage(sw, 'recording', (r) => edits(r).length === 3);
    const blur = await snap('blur');
    expect([blur['Edit value'], blur.Comment]).toEqual(['<MASKED>', 'PLAIN-COMMENT']);
    // The same editor reused for Amount (not sensitive): its value is shown, before and after the commit.
    await trigger('Amount');
    await expect(pop).toHaveValue('40');
    await pop.fill('45');
    await pop.press('Enter');
    await waitForStorage(sw, 'recording', (r) => edits(r).length === 4);
    const reuse = await snap('reuse');
    expect([reuse['Edit value'], reuse.Comment, reuse['Plain memo']]).toEqual(['45', 'PLAIN-COMMENT', 'PLAIN-MEMO-1']);
    // Back to Card Token, cancelled again; then an assert on the editor still shown.
    await trigger('Card Token');
    await expect(pop).toHaveValue('QXP-ENT-1');
    expect((await snap('back'))['Edit value']).toBe('<MASKED>');
    await pop.press('Escape');
    await assertMode(panel, sw, page);
    await altClickAt(page, pop);
    await recordAssertKeys(page);
    await waitForStorage(sw, 'recording', (r) => asserts(r).length === 1);
    const { rec, all, steps } = await everywhere(panel, sw);
    expect(edits(rec).map(gridRow), steps.join('\n')).toEqual([
      ['SYN-300', 'Card Token', '', '<MASKED>', '<MASKED>', true],
      ['SYN-300', 'Card Token', '', '<MASKED>', '<MASKED>', true],
      ['SYN-300', 'Card Token', '', '<MASKED>', '<MASKED>', true],
      ['SYN-300', 'Amount', '', '40', '45', false]]);
    expect(asserts(rec).map(assertRow)).toEqual([['valueEquals', '<MASKED>', true]]);
    expect(rec.events.filter((e) => e.type === 'change').map((e) => [e.target.label, e.value, e.masked])).toEqual([['Edit value', '<MASKED>', true]]);
    expect(all).not.toContain('QX');
    expect(consoleErrors).toEqual([]);
  });
}

test('SEC-02 REC-14 decision 141 F3 an editor hidden after its sensitive edit is untied at the next step: shown again for other use, its value is listed', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw, { trigger: true, outside: true, lightning: true });
  await page.evaluate(() => { const b = document.createElement('button'); b.id = 'go'; b.textContent = 'Go'; document.body.appendChild(b); });
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const pop = page.locator('#pop-input');
  await page.getByRole('button', { name: 'Edit Card Token' }).click();
  await pop.fill('QXP-NEW-1');
  await pop.press('Enter'); // this page hides the editor on Enter
  await waitForStorage(sw, 'recording', (r) => edits(r).length === 1);
  await expect(pop).toBeHidden();
  await page.locator('#go').click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && e.target && e.target.accessibleName === 'Go'));
  // The page shows the same input again for something else, with no edit trigger (FILLED IN, to test the tie's end).
  await page.evaluate(() => { document.getElementById('pop-input').value = 'PLAIN-NOTE'; document.getElementById('pop').hidden = false; });
  await page.evaluate(() => history.pushState({}, '', '/errors?at=shown-again'));
  const r = await waitForStorage(sw, 'recording', (x) => x.snapshots.some((s) => s.url.endsWith('at=shown-again')));
  expect(r.snapshots.find((s) => s.url.endsWith('at=shown-again')).fields.map((f) => [f.label, f.value])).toEqual([['Line memo', '<MASKED>'], ['Edit value', 'PLAIN-NOTE']]);
  const { rec, all } = await everywhere(panel, sw);
  expect(edits(rec).map(gridRow)).toEqual([['SYN-300', 'Card Token', '', '<MASKED>', '<MASKED>', true]]);
  expect(all).not.toContain('QX');
  expect(consoleErrors).toEqual([]);
});

test.describe('decision 141 screenshots, with access to all sites', () => {
  test.use({ allUrls: true });

  for (const outside of [false, true]) {
    test(`REC-09 SEC-02 decision 141 F3 the shown edit-trigger editor (${outside ? 'drawn outside the grid' : 'inside the grid'}) is blacked out after Tab, Escape and blur; reused for Amount it is not`, async ({ context, sw, extensionId, consoleErrors }) => {
      const { page, tabId } = await linesPage(context, sw, { trigger: true, outside, lightning: true, green: GREEN, grid: { keep: true } });
      await page.evaluate(() => { const b = document.createElement('button'); b.id = 'go'; b.textContent = 'Go'; document.body.appendChild(b); });
      const panel = await openPanel(context, extensionId, tabId, consoleErrors);
      await panel.getByRole('tabpanel', { name: 'Record' }).getByLabel('Screenshots').check();
      await expect.poll(async () => (await storage(sw, 'settings')).capture.screenshots).toBe(true);
      await startRecording(panel, sw);
      await waitForStorage(sw, 'recording', (r) => r && r.active && r.snapshots.length >= 1);
      await page.bringToFront();
      const pop = page.locator('#pop-input');
      const goClicks = (r) => r.events.filter((e) => e.type === 'click' && e.target && e.target.accessibleName === 'Go');
      /** Click Go (a step with a screenshot); the green pixels of its stored image. */
      const shoot = async () => {
        const n = goClicks(await storage(sw, 'recording')).length;
        await page.locator('#go').click();
        const rec = await waitForStorage(sw, 'recording', (r) => goClicks(r).length === n + 1);
        const id = goClicks(rec).at(-1).id;
        await expect.poll(() => shotStatus(panel, id), { timeout: 10_000 }).not.toBe('');
        expect(await shotStatus(panel, id)).toBe('ok');
        return (await pixels(panel, id)).green;
      };
      const trigger = (name) => page.getByRole('button', { name: `Edit ${name}` }).click();
      await trigger('Card Token');
      await pop.fill('QXP-TAB-1');
      await pop.press('Tab');
      await waitForStorage(sw, 'recording', (r) => edits(r).length === 1);
      await expect(pop).toBeVisible();
      expect(await shoot(), 'after Tab').toBe(0);
      await trigger('Card Token');
      await pop.fill('QXP-ESC-1');
      await pop.press('Escape');
      expect(await shoot(), 'after Escape').toBe(0);
      await trigger('Card Token');
      await pop.fill('QXP-BLR-1');
      // The click on Go blurs the editor (its change commits the edit), then takes the screenshot.
      expect(await shoot(), 'after blur').toBe(0);
      expect(edits(await storage(sw, 'recording')).length).toBe(2);
      await trigger('Amount');
      await pop.fill('45');
      await pop.press('Enter');
      await waitForStorage(sw, 'recording', (r) => edits(r).length === 3);
      // The green editor shows Amount now: not blacked out (about 96 x 20 px); the closed Card Token value still is.
      expect(await shoot(), 'reused for Amount').toBeGreaterThan(800);
      await panel.bringToFront();
      const rec = await stopRecording(panel, sw);
      expect(JSON.stringify(rec)).not.toContain('QX');
      expect(consoleErrors).toEqual([]);
    });
  }
});

test('SEC-02 REC-14 decision 141 F3 an editor reused for Amount without taking the focus is untied by the edit trigger: its value is listed', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await linesPage(context, sw, { trigger: true, outside: true, lightning: true, grid: { keep: true } });
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const pop = page.locator('#pop-input');
  await page.getByRole('button', { name: 'Edit Card Token' }).click();
  await expect(pop).toBeFocused();
  await pop.fill('QXP-NEW-1');
  await pop.press('Enter'); // committed; this page keeps the editor shown
  await waitForStorage(sw, 'recording', (r) => edits(r).length === 1);
  // From now on the page opens the editor without focusing it (FILLED IN, to test the trigger's untie alone).
  await page.evaluate(() => { document.getElementById('pop-input').focus = () => {}; });
  await page.getByRole('button', { name: 'Edit Amount' }).click();
  await expect(pop).toHaveValue('40');
  await expect(pop).not.toBeFocused();
  await page.evaluate(() => history.pushState({}, '', '/errors?at=reused-unfocused'));
  const r = await waitForStorage(sw, 'recording', (x) => x.snapshots.some((s) => s.url.endsWith('at=reused-unfocused')));
  expect(r.snapshots.find((s) => s.url.endsWith('at=reused-unfocused')).fields.map((f) => [f.label, f.value])).toEqual([['Line memo', '<MASKED>'], ['Edit value', '40']]);
  const { all } = await everywhere(panel, sw);
  expect(all).not.toContain('QX');
  expect(consoleErrors).toEqual([]);
});
