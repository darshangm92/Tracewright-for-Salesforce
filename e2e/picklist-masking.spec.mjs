// SEC-02 / owner decisions 124 and 125: a choice in a Lightning picklist or lookup is masked like a native <select>.
// A picklist is recorded as clicks: on its button (role combobox) and on an option of its list. When the field is
// sensitive, or "Mask all typed values" is on, the chosen value must be nowhere in the stored recording and nowhere in
// what "Preview what will be sent" shows. Not sensitive: the events stay as they were.
// All markup in this file is INVENTED (no org has shown these forms); only the shapes follow what was read on an org:
// a button of role combobox, a lookup input of role combobox, a list linked by aria-controls or in the field's wrapper.
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording } from './fixtures.mjs';

/** Invented page behavior: open and close lists, put the chosen option into the button or the lookup input. */
function installBehavior(lookupValues) {
  const listOf = (box) => { const id = box.getAttribute('aria-controls'); return id ? document.getElementById(id) : box.parentElement.querySelector('[role=listbox]'); };
  const boxOf = (list) => (list.id ? document.querySelector(`[aria-controls="${list.id}"]`) : list.parentElement.querySelector('[role=combobox]'));
  const show = (box, on) => { listOf(box).hidden = !on; box.setAttribute('aria-expanded', String(on)); };
  document.addEventListener('click', (e) => {
    const opt = e.target.closest('[role=option]');
    if (opt) {
      const box = boxOf(opt.closest('[role=listbox]'));
      if (box.tagName === 'INPUT') { box.value = opt.textContent; box.dispatchEvent(new Event('change', { bubbles: true })); } else box.textContent = opt.textContent;
      show(box, false);
      return;
    }
    const box = e.target.closest('button[role=combobox]');
    if (box) show(box, listOf(box).hidden);
  });
  document.addEventListener('input', (e) => {
    const box = e.target;
    if (!box.matches || !box.matches('input[role=combobox]')) return;
    const hits = lookupValues.filter((v) => box.value && v.toLowerCase().startsWith(box.value.toLowerCase()));
    listOf(box).innerHTML = hits.map((v) => `<div role="option">${v}</div>`).join('');
    show(box, hits.length > 0);
  });
}

async function setPage(page, html, lookupValues) {
  await page.evaluate((h) => { document.body.innerHTML = h; }, html);
  await page.evaluate(installBehavior, lookupValues);
}

/** Invented: a picklist button with its list. `list` is markup placed where the test wants it. */
const button = (attrs, value) => `<button type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" ${attrs}>${value}</button>`;
const list = (attrs, values) => `<div role="listbox" hidden ${attrs}>${values.map((v) => `<div role="option">${v}</div>`).join('')}</div>`;

const SENSITIVE_PAGE = [
  // Sensitive label. The button names itself through aria-labelledby (label + its own text); the list is linked by
  // aria-controls only and sits outside any field wrapper, at the end of the page.
  `<div><span id="sq-label">Secret Question</span>${button('id="sq" aria-labelledby="sq-label sq" aria-controls="sq-list"', 'Old Riddle')}</div>`,
  // Sensitive API name only. The list has no id and no aria-controls points to it: only the field wrapper ties them.
  `<div data-target-selection-name="sfdc:RecordField.Case.Security_Token__c"><label class="slds-form-element__label">Hint</label>${button('aria-label="Hint"', '--None--')}${list('', ['Coral Reef', 'Sand Bar'])}</div>`,
  // A lookup with a sensitive label: an input of role combobox, options filled while typing.
  '<div class="slds-form-element"><label for="ch">Card Holder</label><input id="ch" type="text" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="ch-list"><div id="ch-list" role="listbox" hidden></div></div>',
  // Not sensitive: must be recorded exactly as before.
  `<div class="slds-form-element"><label for="pr">Priority</label>${button('id="pr" aria-controls="pr-list"', 'High')}${list('id="pr-list"', ['High', 'Low'])}</div>`,
  list('id="sq-list"', ['Blue Lagoon', 'Red Canyon']),
].join('');
const SECRETS = ['Old Riddle', 'Blue Lagoon', 'Red Canyon', 'Coral Reef', 'Zeph', 'Zephyr'];

/** Open, choose, open again and close: what a user does with a picklist. */
async function choose(page, opener, option) {
  await opener.click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await opener.click();
  await opener.click();
}

const clicks = (r) => r.events.filter((e) => e.type === 'click');
const optionClicks = (r) => clicks(r).filter((e) => e.target.role === 'option');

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

test('SEC-02 decision 124 a choice in a sensitive picklist or lookup is masked: label, API name, aria-controls, wrapper, lookup; a normal picklist is unchanged', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await setPage(page, SENSITIVE_PAGE, ['Zephyr Holdings', 'Zephyr Labs']);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await waitForStorage(sw, 'recording', (r) => r.snapshots && r.snapshots.length >= 1);
  await page.bringToFront();

  await choose(page, page.locator('#sq'), 'Blue Lagoon');
  await choose(page, page.getByRole('combobox', { name: 'Hint', exact: true }), 'Coral Reef');
  const holder = page.getByRole('combobox', { name: 'Card Holder', exact: true });
  await holder.click();
  await holder.fill('Zeph');
  await page.getByRole('option', { name: 'Zephyr Holdings', exact: true }).click();
  await expect(holder).toHaveValue('Zephyr Holdings');
  await holder.click();
  await choose(page, page.getByRole('combobox', { name: 'Priority', exact: true }), 'Low');
  // An SPA navigation takes a second snapshot, now with the chosen values on the page.
  await page.evaluate(() => history.pushState({}, '', '/errors?after=choice'));
  await waitForStorage(sw, 'recording', (r) => clicks(r).length >= 15 && r.snapshots.length >= 2);
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);

  // Nowhere in the stored recording: events, targets, candidates, snapshots.
  const stored = JSON.stringify(rec);
  for (const s of SECRETS) expect(stored, s).not.toContain(s);

  // The option steps still say which field the value was chosen in, with <MASKED> as the value and no locator.
  const opts = optionClicks(rec);
  expect(opts.map((e) => [e.target.accessibleName, e.target.text, e.masked || false, e.optionOf || null])).toEqual([
    ['<MASKED>', '<MASKED>', true, { role: 'combobox', name: 'Secret Question' }],
    ['<MASKED>', '<MASKED>', true, { role: 'combobox', name: 'Hint' }],
    ['<MASKED>', '<MASKED>', true, { role: 'combobox', name: 'Card Holder' }],
    ['Low', 'Low', false, null],
  ]);
  for (const e of opts.slice(0, 3)) expect(e.target.candidates).toEqual([]);
  // Not sensitive: exactly what the recorder always stored for an option.
  const low = opts[3];
  expect(low.target.candidates[0]).toMatchObject({ strategy: 'role', role: 'option', name: 'Low', matchCount: 1 });
  expect(low.target).not.toHaveProperty('masked');

  // The picklist buttons: their own text is masked in every click on them, their field name stays.
  const onButton = (name) => clicks(rec).filter((e) => e.target.role === 'combobox' && e.target.tag === 'button' && e.target.accessibleName === name);
  expect(onButton('Secret Question').map((e) => e.target.text)).toEqual(['<MASKED>', '<MASKED>', '<MASKED>']);
  expect(onButton('Hint').map((e) => e.target.text)).toEqual(['<MASKED>', '<MASKED>', '<MASKED>']);
  expect(onButton('Priority').map((e) => e.target.text)).toEqual(['High', 'Low', 'Low']);
  expect(onButton('Priority').some((e) => e.target.masked)).toBe(false);
  // The lookup's typed text and the value it got are masked as typed values.
  expect(rec.events.filter((e) => e.type === 'change').map((e) => [e.target.accessibleName, e.value])).toEqual([['Card Holder', '<MASKED>'], ['Card Holder', '<MASKED>']]);

  // Nowhere in the text that is sent.
  const sent = await previewText(panel);
  for (const s of SECRETS) expect(sent, s).not.toContain(s);
  expect(sent).toContain('Click option "<MASKED>" in combobox "Secret Question"');
  expect(sent).toContain('Click option "<MASKED>" in combobox "Hint"');
  expect(sent).toContain('Click option "<MASKED>" in combobox "Card Holder"');
  expect(sent).toContain('Click option "Low"');
});

test('SEC-02 decision 125 "Mask all typed values" masks a choice in a picklist and a lookup whose fields are not sensitive', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await setPage(page, [
    `<div class="slds-form-element"><label for="co">Colour</label>${button('id="co" aria-controls="co-list"', 'Magenta')}${list('id="co-list"', ['Magenta', 'Ultramarine'])}</div>`,
    '<div class="slds-form-element"><label for="ac">Partner</label><input id="ac" type="text" role="combobox" aria-expanded="false" aria-controls="ac-list"><div id="ac-list" role="listbox" hidden></div></div>',
  ].join(''), ['Vandelay Industries']);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByLabel('Mask all typed values').check();
  await startRecording(panel, sw);
  // Wait for the first snapshot before acting: right after Start the page may not record yet (the known pitfall). This
  // test timed out waiting for its events in 2 of 3 full runs on 2026-12-18 and passed alone; this is the likely cause.
  expect((await waitForStorage(sw, 'recording', (r) => r && r.active && r.snapshots.length >= 1)).options.maskAllTyped).toBe(true);
  await page.bringToFront();

  await choose(page, page.getByRole('combobox', { name: 'Colour', exact: true }), 'Ultramarine');
  const partner = page.getByRole('combobox', { name: 'Partner', exact: true });
  await partner.fill('Vand');
  await page.getByRole('option', { name: 'Vandelay Industries', exact: true }).click();
  await expect(partner).toHaveValue('Vandelay Industries');
  await partner.click();
  await page.evaluate(() => history.pushState({}, '', '/errors?after=choice'));
  await waitForStorage(sw, 'recording', (r) => clicks(r).length >= 6 && r.snapshots.length >= 2);
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);

  // Nowhere in the stored recording, snapshots included (decision 125: the snapshot follows the option too). The value
  // the picklist had before the choice (the button's text in the first click, the first snapshot) is masked as well.
  const stored = JSON.stringify(rec);
  for (const s of ['Ultramarine', 'Vandelay', 'Vand', 'Magenta']) expect(stored, s).not.toContain(s);
  expect(rec.snapshots.at(-1).fields.map((f) => [f.label, f.value])).toEqual([['Colour', '<MASKED>'], ['Partner', '<MASKED>']]);
  expect(optionClicks(rec).map((e) => [e.target.text, e.masked, e.optionOf])).toEqual([
    ['<MASKED>', true, { role: 'combobox', name: 'Colour' }], ['<MASKED>', true, { role: 'combobox', name: 'Partner' }]]);
  const sent = await previewText(panel);
  for (const s of ['Ultramarine', 'Vandelay', 'Vand']) expect(sent, s).not.toContain(s);
});

/** REC-05 Alt+click like a user (the menu sits in a closed shadow root; see e2e/assert-observe.spec.mjs). */
async function altClick(page, locator) {
  const focused = () => page.evaluate(() => document.activeElement && document.activeElement.tagName);
  // A menu that has just closed with no page element to give focus back to keeps focus on its hidden select until Chrome
  // moves focus away (seen up to about 100 ms later). Its host would then pass the check below before the new menu has
  // opened, and the keys that follow would reach the closing menu. Wait until no menu holds focus first.
  await expect.poll(focused).not.toBe('TRACEWRIGHT-ASSERT');
  const b = await locator.boundingBox();
  await page.keyboard.down('Alt');
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.up('Alt');
  await expect.poll(focused).toBe('TRACEWRIGHT-ASSERT');
}

test('REC-05 SEC-02 decision 124 an assert on a masked picklist records neither its value nor its text', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await setPage(page, SENSITIVE_PAGE, []);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();
  const box = page.locator('#sq');
  await box.click();
  await page.getByRole('option', { name: 'Blue Lagoon', exact: true }).click();
  await expect(box).toHaveText('Blue Lagoon');
  await panel.bringToFront();
  await panel.getByLabel('Assert mode').check();
  await waitForStorage(sw, 'recording', (r) => r.assertMode === true);
  await page.bringToFront();
  const asserts = (r) => r.events.filter((e) => e.type === 'assert');
  // A combobox opens on "Value equals": locked and masked, as for a sensitive input.
  await altClick(page, box);
  await page.keyboard.press('Enter');
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 1);
  // "Text equals" with the value typed in by hand: still not recorded.
  await altClick(page, box);
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Blue Lagoon');
  await page.keyboard.press('Enter');
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === 2);
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  expect(asserts(rec).map((e) => [e.assertType, e.expected, e.masked, e.target.accessibleName, e.target.text])).toEqual([
    ['valueEquals', '<MASKED>', true, 'Secret Question', '<MASKED>'], ['textEquals', '<MASKED>', true, 'Secret Question', '<MASKED>']]);
  const stored = JSON.stringify(rec);
  for (const s of SECRETS) expect(stored, s).not.toContain(s);
});

test('SEC-02 decision 124 the ARIA 1.0 pattern: a combobox around a plain textbox that controls the list', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  // Invented: the sensitive label is on the textbox only; the role combobox is on an unnamed element around it.
  await setPage(page, '<div role="combobox" aria-expanded="true" aria-haspopup="listbox"><label for="sc">Secret Code</label><input id="sc" type="text" aria-controls="sc-list">'
    + '<div id="sc-list" role="listbox"><div role="option">Kestrel Nine</div></div></div>', []);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByRole('option', { name: 'Kestrel Nine', exact: true }).click();
  await expect(page.locator('#sc')).toHaveValue('Kestrel Nine');
  await waitForStorage(sw, 'recording', (r) => optionClicks(r).length === 1 && r.events.some((e) => e.type === 'change'));
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  expect(optionClicks(rec).map((e) => [e.target.text, e.target.candidates, e.masked, e.optionOf])).toEqual([['<MASKED>', [], true, { role: 'textbox', name: 'Secret Code' }]]);
  expect(JSON.stringify(rec)).not.toContain('Kestrel');
});

test('SEC-02 decision 124 a typed value is masked when only the field API name is sensitive, as in the snapshot', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  // Invented: a text field whose label says nothing; its API name matches the sensitive pattern.
  await setPage(page, '<div data-target-selection-name="sfdc:RecordField.Case.Secret_Note__c"><label class="slds-form-element__label" for="nt">Note</label><input id="nt" type="text"></div>', []);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await waitForStorage(sw, 'recording', (r) => r.snapshots && r.snapshots.length >= 1); // the page records by now
  await page.bringToFront();
  await page.getByLabel('Note', { exact: true }).fill('Typed Ghost');
  await page.getByLabel('Note', { exact: true }).press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change'));
  await page.evaluate(() => history.pushState({}, '', '/errors?after=typing'));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.length >= 2);
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  expect(rec.events.filter((e) => e.type === 'change').map((e) => [e.target.label, e.value, e.masked])).toEqual([['Note', '<MASKED>', true]]);
  expect(rec.snapshots.at(-1).fields.map((f) => [f.label, f.apiName, f.value])).toEqual([['Note', 'Secret_Note__c', '<MASKED>']]);
  expect(JSON.stringify(rec)).not.toContain('Ghost');
});
