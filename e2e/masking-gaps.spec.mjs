// SEC-02 / SF-05 / SF-06 / REC-14 / owner decision 131: the masking gaps left after decisions 124 and 125. A value that is
// masked must be nowhere: not in event names or texts, locator candidates, scope or row names, assert values, drag
// metadata, page snapshots, the CPQ line snapshot, "Preview what will be sent", the stored recording or its JSON export.
// Field identity, component type and the kind of step stay. All markup here is INVENTED and lives in this test.
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording, storage } from './fixtures.mjs';

const option = (v, attrs = '') => `<div role="option" tabindex="0" ${attrs}>${v}</div>`;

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

/** Start recording (optionally with "Mask all typed values") and wait for the first snapshot before acting. */
async function begin(context, sw, extensionId, consoleErrors, tabId, page, maskAll) {
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  if (maskAll) await panel.getByLabel('Mask all typed values').check();
  await startRecording(panel, sw);
  const r = await waitForStorage(sw, 'recording', (x) => x && x.active && x.snapshots.length >= 1);
  expect(r.options.maskAllTyped).toBe(!!maskAll);
  await page.bringToFront();
  return panel;
}

/** Stop, then everything a value could leak through: the recording, its JSON export and the preview. */
async function everywhere(panel, sw) {
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  // EXP-10: the .json export (original values: "Keep masked in exports" off, the case where nothing else hides them).
  const exported = await panel.evaluate(async (r) => (await import('/shared/recording-io.js')).recordingToJson(r, { masker: null }), rec);
  const sent = await previewText(panel);
  return { rec, all: [JSON.stringify(rec), exported, sent].join('\n'), sent };
}

const LISTS = `
  <div role="listbox" aria-label="Secret Answers" style="width:200px">${option('Blue Lagoon')}${option('Red Canyon')}</div>
  <div role="listbox" aria-label="Colours" style="width:200px">${option('Teal')}${option('Ochre')}</div>
  <div data-target-selection-name="sfdc:RecordField.Contact.SSN_Options__c" class="slds-form-element">
    <span class="slds-form-element__label">Choices</span>
    <div role="group" aria-label="Choices"><ul role="listbox" aria-multiselectable="true" aria-label="Available">
      <li role="presentation" draggable="true"><div role="option" tabindex="0">Option Kappa</div></li>
      <li role="presentation" draggable="true"><div role="option" tabindex="0">Option Lambda</div></li></ul>
    <ul role="listbox" aria-multiselectable="true" aria-label="Chosen" style="min-height:40px;border:1px solid #999"></ul></div></div>
  <select multiple aria-label="Card types" style="height:60px"><option>Visa Gold</option><option>Amex Plat</option></select>`;

test('SEC-02 decision 131 options of a list no combobox owns, and multi-select lists: masked by the list\'s own evidence; an ordinary list is unchanged', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, LISTS);
  // Invented page behavior: a list accepts drops (without it the browser fires no drop event).
  await page.evaluate(() => document.addEventListener('dragover', (e) => e.preventDefault()));
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, false);
  await page.getByRole('option', { name: 'Blue Lagoon' }).click();
  await page.getByRole('option', { name: 'Teal' }).click();
  await page.getByRole('option', { name: 'Option Kappa' }).click();
  // Drag a list item of the sensitive multi-select into the other list.
  await page.locator('li[draggable]').first().dragTo(page.getByRole('listbox', { name: 'Chosen' }));
  await page.getByRole('listbox', { name: 'Card types' }).focus();
  await page.keyboard.press('ArrowDown');
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'click').length >= 3 && r.events.some((e) => e.type === 'drag'));
  const { rec, all } = await everywhere(panel, sw);
  for (const s of ['Blue Lagoon', 'Option Kappa', 'Option Lambda', 'Visa Gold', 'Amex Plat']) expect(all, s).not.toContain(s);
  const opts = rec.events.filter((e) => e.type === 'click' && e.target && e.target.role === 'option');
  // Masked: no name, no text, no locator; the list it was chosen in is kept as structure.
  expect(opts.map((e) => [e.target.accessibleName, e.masked || false, (e.target.candidates || []).length, e.optionOf || null])).toEqual([
    ['<MASKED>', true, 0, { role: 'listbox', name: 'Secret Answers' }],
    ['Teal', false, opts[1].target.candidates.length, null],
    ['<MASKED>', true, 0, { role: 'listbox', name: 'Available' }],
  ]);
  expect(opts[1].target.candidates.length).toBeGreaterThan(0);
  const drag = rec.events.find((e) => e.type === 'drag');
  expect(drag.target.masked).toBe(true);
  expect(drag.dropTarget.accessibleName).toBe('Chosen');
  expect(all).toContain('Teal');
  expect(consoleErrors).toEqual([]);
});

test('SEC-02 decisions 125 and 131 "Mask all typed values": options of any list, rich text, compound fields and multi-selects leak nowhere', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, `${LISTS}
    <div data-target-selection-name="sfdc:RecordField.Contact.Description__c" class="slds-form-element"><span class="slds-form-element__label">Description</span>
      <div class="slds-form-element__static"><div contenteditable="true" role="textbox" aria-label="Description" style="min-height:30px;border:1px solid #999">Old words</div></div></div>
    <div data-target-selection-name="sfdc:RecordField.Contact.MailingAddress" class="slds-form-element"><span class="slds-form-element__label">Mailing Address</span>
      <textarea aria-label="Street">12 Quiet Lane</textarea><input aria-label="City" value="Springfield"></div>`);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, true);
  await page.getByRole('option', { name: 'Teal' }).click();
  const rich = page.getByRole('textbox', { name: 'Description' });
  await rich.click();
  await page.keyboard.type(' Fresh phrase');
  await page.getByLabel('City').fill('Shelbyville');
  await page.getByLabel('City').press('Tab');
  // History change: a second snapshot with the typed values in place.
  await page.evaluate(() => history.pushState({}, '', '/errors?after=typing'));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 2 && r.events.some((e) => e.type === 'change'));
  const { rec, all } = await everywhere(panel, sw);
  for (const s of ['Teal', 'Ochre', 'Old words', 'Fresh phrase', '12 Quiet Lane', 'Springfield', 'Shelbyville', 'Option Kappa', 'Visa Gold']) expect(all, s).not.toContain(s);
  // Structure stays: the field names, their API names and the kind of step.
  const fields = rec.snapshots.at(-1).fields;
  expect(fields.filter((f) => ['Description', 'Mailing Address', 'Choices'].includes(f.label)).map((f) => [f.label, f.apiName, f.value])).toEqual([
    ['Choices', 'SSN_Options__c', '<MASKED>'], ['Description', 'Description__c', '<MASKED>'], ['Mailing Address', 'MailingAddress', '<MASKED>']]);
  expect(rec.events.find((e) => e.type === 'click' && e.target.role === 'option').optionOf).toEqual({ role: 'listbox', name: 'Colours' });
  expect(consoleErrors).toEqual([]);
});

test('SF-05 SEC-02 decision 131 a compound field with a sensitive part is masked in the snapshot; with global masking off, ordinary fields are not', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate(() => {
    document.body.innerHTML = `
      <div data-target-selection-name="sfdc:RecordField.Contact.Payment__c" class="slds-form-element"><span class="slds-form-element__label">Payment</span>
        <input aria-label="Card Number" value="4000 0566 5566 5556"><input aria-label="Expiry" value="12/30"></div>
      <div data-target-selection-name="sfdc:RecordField.Contact.Notes__c" class="slds-form-element"><span class="slds-form-element__label">Notes</span>
        <div class="slds-form-element__static"><div contenteditable="true" role="textbox" aria-label="Notes">Plain words</div></div></div>
      <div data-target-selection-name="sfdc:RecordField.Contact.Secret_Notes__c" class="slds-form-element"><span class="slds-form-element__label">Remarks</span>
        <div class="slds-form-element__static"><div contenteditable="true" role="textbox" aria-label="Remarks">Hidden words</div></div></div>`;
  });
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, false);
  await page.getByRole('textbox', { name: 'Remarks' }).click();
  await page.keyboard.type(' more');
  await page.evaluate(() => history.pushState({}, '', '/errors?after=typing'));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 2);
  const { rec, all } = await everywhere(panel, sw);
  for (const s of ['4000 0566', '5566 5556', 'Hidden words']) expect(all, s).not.toContain(s);
  const fields = rec.snapshots.at(-1).fields;
  expect(fields.find((f) => f.label === 'Payment').value).toBe('<MASKED>');
  expect(fields.find((f) => f.label === 'Remarks').value).toBe('<MASKED>');
  // Not sensitive, global masking off: as before.
  expect(fields.find((f) => f.label === 'Notes').value).toBe('Plain words');
  expect(consoleErrors).toEqual([]);
});

test('SF-06 REC-14 SEC-02 decision 131 CPQ line editor under "Mask all typed values": typed quantities and discounts are masked in the line snapshot and the grid edit; products still name the rows', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/apex/sbqq__sb?id=a0x000000000001AAA');
  const frame = page.frameLocator('iframe[title="Quote Line Editor"]');
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, true);
  await frame.locator('[name=disc-2]').fill('17');
  await frame.locator('[name=disc-2]').press('Tab');
  const live = await waitForStorage(sw, 'recording', (r) => r.lineSnapshot && r.lineSnapshot.lines.length === 2 && r.events.some((e) => e.type === 'gridEdit'));
  const s = live.lineSnapshot;
  expect(s.lines.map((l) => [l.rowKey, l.rowLabel, l.quantity, l.prices['Additional Disc. (%)'], typeof l.prices['Net Total']])).toEqual([
    ['WID-100', 'Widget Standard', '<MASKED>', '<MASKED>', 'string'], ['WID-200', 'Widget Premium', '<MASKED>', '<MASKED>', 'string']]);
  const edit = live.events.find((e) => e.type === 'gridEdit');
  expect([edit.rowKey, edit.column, edit.oldValue, edit.newValue, edit.masked]).toEqual(['WID-200', 'Additional Disc. (%)', '<MASKED>', '<MASKED>', true]);
  const { all } = await everywhere(panel, sw);
  expect(all).not.toMatch(/"quantity":"\d/);
  expect(all).not.toContain('"newValue":"17"');
  expect(consoleErrors).toEqual([]);
});

test('REC-14 SEC-02 decision 131 grid rows: a chosen picklist value in a cell never names the row under "Mask all typed values"', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate(() => {
    document.body.innerHTML = `<table role="grid" aria-label="Lines"><thead><tr><th>Select</th><th>Product Name</th><th>Quantity</th></tr></thead><tbody>
      <tr aria-rowindex="2"><td role="gridcell"><input type="checkbox" aria-label="Select row"></td><td role="gridcell"><button type="button" role="combobox" aria-label="Product Name">Typed Gadget</button></td><td role="gridcell"><input aria-label="Quantity" value="3"></td></tr>
      </tbody></table>`;
  });
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, true);
  await page.getByRole('checkbox', { name: 'Select row' }).check();
  // A checkbox in a data column is a grid edit (REC-14); either way the step carries the row's key.
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.rowKeyFrom));
  const { rec, all } = await everywhere(panel, sw);
  expect(all).not.toContain('Typed Gadget');
  const check = rec.events.find((e) => e.rowKeyFrom);
  expect([check.rowKey, check.rowKeyFrom]).toEqual(['row 2', 'aria-rowindex']);
  expect(consoleErrors).toEqual([]);
});

/** A row with a safe key (product code), a chosen picklist value, rich text and a computed total. Invented. */
const ROW_CELLS = (open, close) => [
  'WID-200', '<button type="button" role="combobox" aria-label="Product Name">Typed Gadget</button>',
  '<div contenteditable="true" role="textbox" aria-label="Notes">Typed remark</div>', '1062.50',
].map((c) => `${open}${c}${close}`).join('');
const ROWS_PAGE = `
  <table role="grid" aria-label="Lines"><thead><tr><th>Product Code</th><th>Product Name</th><th>Notes</th><th>Net Total</th></tr></thead>
    <tbody><tr id="g" aria-rowindex="2" tabindex="0">${ROW_CELLS('<td role="gridcell">', '</td>')}</tr></tbody></table>
  <div role="table" aria-label="Summary"><div role="row" id="t" tabindex="0" style="padding:6px">${ROW_CELLS('<div role="cell" style="display:inline-block;margin:0 8px">', '</div>')}</div></div>`;

test('REC-14 SEC-02 decision 131 a click on a whole grid row: masked editable values leak nowhere; the safe row identity and the computed total stay', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, ROWS_PAGE);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, true);
  // Whole-row clicks: on the row's own padding area next to the cells, and on a plain cell of each row.
  await page.locator('#g td').first().click();
  await page.locator('#t').click({ position: { x: 2, y: 2 } });
  await page.locator('#t [role=cell]').last().click();
  await page.evaluate(() => history.pushState({}, '', '/errors?after=rows'));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 2 && r.events.filter((e) => e.type === 'click').length >= 2);
  const { rec, all } = await everywhere(panel, sw);
  // Model-facing input of script generation: the step lines the automation prompt is built from.
  const auto = await panel.evaluate(async (r) => {
    const { formatAutomationStep } = await import('/background/prompts/automation.js');
    return r.events.map((e, i) => JSON.stringify(formatAutomationStep(e, i + 1, 'playwright', 'TypeScript', {}))).join('\n');
  }, rec);
  // The row's step is there, with its safe parts, in the recording, the preview and the script prompt's step lines.
  for (const text of [all, auto]) expect(text).toContain('WID-200');
  for (const s of ['Typed Gadget', 'Typed remark']) {
    expect(all, s).not.toContain(s);
    expect(auto, s).not.toContain(s);
  }
  const rows = rec.events.filter((e) => e.type === 'click' && e.target && e.target.role === 'row');
  expect(rows.length).toBeGreaterThan(0);
  for (const e of rows) {
    // Safe identity and the computed total stay in what the step says about the row.
    expect(e.target.text).toContain('WID-200');
    expect(e.target.text).toContain('1062.50');
    for (const c of e.target.candidates) expect(JSON.stringify(c)).not.toContain('<MASKED>');
  }
  expect(consoleErrors).toEqual([]);
});

/** A plain table row (role=table, so the click is recorded on the row itself) whose cells follow each other without spaces. */
const tightRow = (cells, attrs = '') => `<div role="table" aria-label="Summary"><div role="row" id="t" tabindex="0" style="padding:6px" ${attrs}>${cells.map((c) => `<div role="cell" style="display:inline-block">${c}</div>`).join('')}</div></div>`;

/** Click the row, then everything a value could leak through: recording, export, preview, script prompt step lines. */
async function clickRowEverywhere(context, sw, extensionId, consoleErrors, html, maskAll) {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, html);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page, maskAll);
  await page.locator('#t').click({ position: { x: 2, y: 2 } });
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && e.target && e.target.role === 'row'));
  const { rec, all } = await everywhere(panel, sw);
  const auto = await panel.evaluate(async (r) => {
    const { formatAutomationStep } = await import('/background/prompts/automation.js');
    return r.events.map((e, i) => JSON.stringify(formatAutomationStep(e, i + 1, 'playwright', 'TypeScript', {}))).join('\n');
  }, rec);
  const row = rec.events.find((e) => e.type === 'click' && e.target && e.target.role === 'row');
  return { rec, all, auto, row };
}

test('REC-14 SEC-02 decision 131 a masked one-character value right next to a safe product code and a total: no part of it stays, both safe texts do', async ({ context, sw, extensionId, consoleErrors }) => {
  // Rendered row text before the fix: "WID-20071062.50". The value "7" is a chosen picklist value (masked by the option).
  const html = tightRow(['WID-200', '<button type="button" role="combobox" aria-label="Quantity">7</button>', '1062.50']);
  const { all, auto, row } = await clickRowEverywhere(context, sw, extensionId, consoleErrors, html, true);
  for (const text of [all, auto]) {
    for (const s of ['WID-2007', '20071062', '71062.50']) expect(text, s).not.toContain(s);
    expect(text).toContain('WID-200');
  }
  expect(row.target.text).toMatch(/^WID-200 ?<MASKED> ?1062\.50$/);
  expect(row.target.accessibleName).toMatch(/^WID-200 ?<MASKED> ?1062\.50$/);
  // No locator is built from the row's rendered text.
  expect(row.target.candidates.filter((c) => c.strategy === 'text' || c.strategy === 'role')).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('REC-14 SEC-02 decision 131 a sensitive control after 300 ordinary ones in a row is still found; safe texts stay', async ({ context, sw, extensionId, consoleErrors }) => {
  const ordinary = Array.from({ length: 300 }, (_, i) => `<button type="button" role="combobox" aria-label="Choice ${i + 1}"></button>`).join('');
  const html = tightRow(['WID-300', ordinary, '<button type="button" role="combobox" aria-label="Secret Answer">Hidden Pick</button>', '88.00']);
  const { all, auto, row } = await clickRowEverywhere(context, sw, extensionId, consoleErrors, html, false);
  // The ordinary controls are empty (a row of blank picklists), so the sensitive value falls inside the recorded text.
  for (const text of [all, auto]) expect(text, 'Hidden Pick').not.toContain('Hidden Pick');
  expect(row.target.masked).toBe(true);
  expect(row.target.text).toMatch(/^WID-300 ?<MASKED> ?88\.00$/);
  expect(consoleErrors).toEqual([]);
});

test('REC-14 SEC-02 decision 131 a row too large to inspect completely: its derived text, name, copied attributes and locators are suppressed', async ({ context, sw, extensionId, consoleErrors }) => {
  const ordinary = Array.from({ length: 1001 }, (_, i) => `<button type="button" role="combobox" aria-label="Choice ${i + 1}"></button>`).join('');
  // The sensitive control lies beyond the 1,000 inspected ones, and its unique synthetic value is also in the row's
  // data-testid (rows keyed by a value): no locator or copied attribute may carry it.
  const secret = 'Zephyrine-4417';
  const html = tightRow(['WID-400', ordinary, `<button type="button" role="combobox" aria-label="Secret Answer">${secret}</button>`], `data-testid="row-${secret}"`);
  const { all, auto, row } = await clickRowEverywhere(context, sw, extensionId, consoleErrors, html, false);
  for (const text of [all, auto]) expect(text, secret).not.toContain(secret);
  expect(JSON.stringify(row), secret).not.toContain('Zephyrine');
  expect([row.target.text, row.target.accessibleName, row.target.masked]).toEqual(['<MASKED>', '<MASKED>', true]);
  expect([row.target.id, row.target.name, row.target.testAttributes, row.target.selectionName]).toEqual(['', '', {}, '']);
  // Safe structural facts stay: the event type, the role and the tag.
  expect([row.type, row.target.role, row.target.tag]).toEqual(['click', 'row', 'div']);
  // A locator survives only when it is built from tag names and positions alone (no id, class or attribute).
  for (const c of row.target.candidates) expect([c.strategy, c.css || c.value]).toEqual(['css', expect.stringMatching(/^[A-Za-z0-9_\-\s>+~*:()]+$/)]);
  expect(consoleErrors).toEqual([]);
});
