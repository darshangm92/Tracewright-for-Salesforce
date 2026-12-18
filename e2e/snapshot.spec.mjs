// SF-05 / owner decision 120: picklists in the page snapshot. A picklist is a button of role combobox, not a <select>. Its
// value is the button's own text and its state the button's own state, inside and outside field wrappers.
// The org fixtures have it inside a wrapper (seen on an org), the baseline New dialog outside one. Markup written in this
// file is invented: no org has shown it.
import { test, expect, openFixture } from './fixtures.mjs';
import { startOrgFixtureServer } from '../tools/fixture-server-org.mjs';

let server;
let base;
test.beforeAll(async () => { server = await startOrgFixtureServer(); base = `http://localhost:${server.port}`; });
test.afterAll(async () => { await server.close(); });

/** The snapshot as the recorder asks for it. */
const snapshot = (sw, tabId) => sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'sw:snapshot' }, { frameId: 0 }), tabId);
const fields = async (sw, tabId) => (await snapshot(sw, tabId)).fields;
const row = (f) => [f.label, f.apiName, f.required, f.readOnly, f.value];

const NEW = '/lightning/o/Opportunity/new?count=1&useRecordTypeCheck=1';

test('SF-05 decision 120 a picklist in a field wrapper: own value, editable, read-only only when disabled', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, NEW, base);
  const button = page.getByRole('combobox', { name: 'Stage', exact: true });
  await expect(button).toBeVisible();
  const stage = async () => { const l = (await fields(sw, tabId)).filter((f) => f.label === 'Stage'); expect(l).toHaveLength(1); return l[0]; };
  const want = { label: 'Stage', apiName: 'StageName', object: 'Opportunity', required: true, readOnly: false, value: '--None--' };
  expect(await stage()).toEqual(want);

  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(await stage(), 'list open').toEqual(want);
  await page.getByRole('option', { name: 'Qualification', exact: true }).click();
  expect(await stage(), 'after a choice').toEqual({ ...want, value: 'Qualification' });
  await button.click();
  expect(await stage(), 'chosen, list open again').toEqual({ ...want, value: 'Qualification' });
  await button.click();

  // Invented: an error text inside the wrapper, and both ways to disable the button.
  await button.evaluate((b) => b.closest('lightning-combobox').insertAdjacentHTML('beforeend', '<div class="slds-form-element__help">Complete this field.</div>'));
  expect(await stage(), 'with an error text').toEqual({ ...want, value: 'Qualification' });
  await button.evaluate((b) => b.setAttribute('aria-disabled', 'true'));
  expect((await stage()).readOnly, 'aria-disabled').toBe(true);
  await button.evaluate((b) => { b.setAttribute('aria-disabled', 'false'); b.disabled = true; });
  expect((await stage()).readOnly, 'disabled').toBe(true);

  // The other four fields are what they were.
  expect((await fields(sw, tabId)).filter((f) => f.label !== 'Stage').map(row)).toEqual([
    ['Opportunity Name', 'Name', true, false, ''], ['Account Name', 'AccountId', false, false, ''], ['Close Date', 'CloseDate', true, false, ''], ['Amount', 'Amount', false, false, '']]);
});

test('SF-05 decision 120 a picklist outside a wrapper is in the snapshot once; inputs and selects stay as they are', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  await expect(page.getByRole('dialog', { name: 'New Opportunity' })).toBeVisible();
  const all = (stage) => [
    ['Opportunity Name', '', true, false, ''], ['Account Name', '', false, false, ''], ['Close Date', '', true, false, ''], ['Stage', '', true, false, stage],
    ['Description', '', false, false, ''], ['Contact Email', '', false, false, ''], ['Partner Portal Password', '', false, false, '<MASKED>'], ['Private', '', false, false, 'unchecked'],
    ['Lead Source', '', false, false, '--None--'], ['Amount', '', false, false, ''], ['Private Note', '', false, false, '']];
  expect((await fields(sw, tabId)).map(row)).toEqual(all('--None--'));
  await page.getByRole('combobox', { name: /Stage/ }).click();
  expect((await fields(sw, tabId)).map(row), 'list open').toEqual(all('--None--'));
  await page.getByRole('option', { name: 'Qualification' }).click();
  expect((await fields(sw, tabId)).map(row)).toEqual(all('Qualification'));
});

test('SF-05 decision 120 the fields of a record page are unchanged on both fixture sets', async ({ context, sw }) => {
  const a = await openFixture(context, sw, '/lightning/r/Opportunity/006Hn00000AbCdEIAV/view');
  await expect(a.page.locator('[data-target-selection-name]').first()).toBeVisible();
  expect((await fields(sw, a.tabId)).map(row)).toEqual([
    ['Opportunity Name', 'Name', true, false, 'Acme - 200 Widgets'], ['Account Name', 'AccountId', false, false, 'Acme Corp'], ['Amount', 'Amount', false, false, '25000'],
    ['Close Date', 'CloseDate', true, false, '12/31/2026'], ['Stage', 'StageName', true, false, 'Qualification'], ['Probability (%)', 'Probability', false, true, '20']]);
  const b = await openFixture(context, sw, '/lightning/r/Opportunity/006Hn00000Row01IAV/view', base);
  await expect(b.page.locator('[data-target-selection-name]').first()).toBeVisible();
  expect((await fields(sw, b.tabId)).map(row)).toEqual([
    ['Opportunity Name', 'Name', false, false, 'Sample deal 1'], ['Account Name', 'AccountId', false, false, 'Acme Industries'], ['Close Date', 'CloseDate', false, false, '12/11/2026'],
    ['Stage', 'StageName', false, false, 'Qualification'], ['Amount', 'Amount', false, false, '1000']]);
});

/** Invented markup: one field wrapper, and a picklist button. */
const wrapper = (api, label, inner) => `<div data-target-selection-name="sfdc:RecordField.Case.${api}"><label class="slds-form-element__label">${label}</label><span class="test-id__field-value">${inner}</span></div>`;
const pick = (value, attrs = '') => `<button type="button" role="combobox" aria-haspopup="listbox" ${attrs}>${value}</button>`;

test('SF-05 SEC-02 decisions 120 and 124 a picklist with a sensitive label or API name is masked, inside and outside a wrapper, also in the button names', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, [
    wrapper('Type__c', 'Card Type', pick('Hidden one', 'aria-label="Card Type"')),
    wrapper('Token_Kind__c', 'Kind', pick('Hidden two', 'aria-label="Kind"')),
    `<label for="p">Secret Question</label>${pick('Hidden three', 'id="p"')}`,
    `<label for="q">Priority</label>${pick('High', 'id="q"')}`,
    // Decision 124: a button that names itself through aria-labelledby (its label, then its own text).
    `<span id="sa">Secret Answer</span>${pick('Hidden four', 'id="sb" aria-labelledby="sa sb"')}`,
  ].join(''));
  const snap = await snapshot(sw, tabId);
  expect(snap.fields.map((f) => [f.label, f.value])).toEqual([['Card Type', '<MASKED>'], ['Kind', '<MASKED>'], ['Secret Question', '<MASKED>'], ['Priority', 'High'], ['Secret Answer', '<MASKED>']]);
  expect(snap.buttons).toContain('Secret Answer');
  expect(JSON.stringify(snap)).not.toContain('Hidden');
});

test('SF-05 decision 120 no picklist is listed twice, none without a label, and an input comes first', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  const show = async (html) => { await page.evaluate((h) => { document.body.innerHTML = h; }, html); return (await fields(sw, tabId)).map((f) => [f.label, f.apiName, f.readOnly, f.value]); };
  // A wrapper with an input and a picklist of the same name: the input is the field.
  expect(await show(wrapper('WhatId', 'Related To', `<input value="Acme"><label for="k">Related To</label>${pick('Accounts', 'id="k"')}`))).toEqual([['Related To', 'WhatId', false, 'Acme']]);
  // The same field in a second wrapper, as in an Edit dialog over the record page. Decision 124: the dialog's value.
  expect(await show(`${wrapper('Status', 'Status', 'New')}<div role="dialog">${wrapper('Status', 'Status', `<label for="s">Status</label>${pick('Closed', 'id="s"')}`)}</div>`)).toEqual([['Status', 'Status', false, 'Closed']]);
  // Two picklists with one label outside any wrapper: once, as for inputs. Without a label: not at all.
  expect(await show(`<label for="a">Origin</label>${pick('Web', 'id="a"')}<label for="b">Origin</label>${pick('Phone', 'id="b"')}${pick('10')}`)).toEqual([['Origin', '', false, 'Web']]);
  // A label that contains the button, or names it as a part: the value does not become part of the label.
  expect(await show(`<label>Language ${pick('English')}</label><span id="l">Time Zone</span>${pick('UTC', 'id="z" aria-labelledby="l z"')}`)).toEqual([['Language', '', false, 'English'], ['Time Zone', '', false, 'UTC']]);
  // A hidden copy does not count.
  expect(await show(`<div style="display:none"><label for="h">Origin</label>${pick('Web', 'id="h"')}</div>`)).toEqual([]);
});

/** Invented: a record page field as Details shows it (no control), and the same field in an Edit dialog. */
const shown = (object, api, label, value) => `<div data-target-selection-name="sfdc:RecordField.${object}.${api}"><span class="test-id__field-label">${label}</span><span class="test-id__field-value"><lightning-formatted-text>${value}</lightning-formatted-text></span><button title="Edit ${label}">Edit</button></div>`;
const editText = (object, api, label, value, id) => `<div data-target-selection-name="sfdc:RecordField.${object}.${api}"><label class="slds-form-element__label" for="${id}">${label}</label><input id="${id}" name="${api}" value="${value}"></div>`;
const editPick = (object, api, label, value, id) => `<div data-target-selection-name="sfdc:RecordField.${object}.${api}"><label class="slds-form-element__label" for="${id}">${label}</label>${pick(value, `id="${id}" aria-label="${label}"`)}</div>`;
const RECORD_PAGE = [['Name', 'Opportunity Name', 'Old deal'], ['StageName', 'Stage', 'Prospecting'], ['CloseDate', 'Close Date', '12/01/2026'], ['Amount', 'Amount', '5000']]
  .map(([api, label, value]) => shown('Opportunity', api, label, value)).join('');
const editDialog = (attrs, name, stage, date) => `<div role="dialog" aria-label="Edit deal" ${attrs}>${editText('Opportunity', 'Name', 'Opportunity Name', name, 'n')}${editPick('Opportunity', 'StageName', 'Stage', stage, 'st')}${editText('Opportunity', 'CloseDate', 'Close Date', date, 'cd')}</div>`;

test('SF-05 decision 124 an Edit dialog over the record page: its fields come first, once, with the dialog\'s values', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  const show = async (html) => { await page.evaluate((h) => { document.body.innerHTML = h; }, html); return (await fields(sw, tabId)).map(row); };
  // Org check A (decision 127): the record page's wrappers come first in the page, the dialog's after them.
  expect(await show(RECORD_PAGE + editDialog('', 'New deal', 'Closed Won', '12/24/2026')), 'one dialog').toEqual([
    ['Opportunity Name', 'Name', false, false, 'New deal'], ['Stage', 'StageName', false, false, 'Closed Won'], ['Close Date', 'CloseDate', false, false, '12/24/2026'],
    ['Amount', 'Amount', false, false, '5000']]);
  // A hidden dialog changes nothing: the record page as Details shows it.
  const details = [['Opportunity Name', 'Name', false, false, 'Old deal'], ['Stage', 'StageName', false, false, 'Prospecting'], ['Close Date', 'CloseDate', false, false, '12/01/2026'], ['Amount', 'Amount', false, false, '5000']];
  expect(await show(RECORD_PAGE), 'no dialog').toEqual(details);
  expect(await show(RECORD_PAGE + editDialog('style="display:none"', 'New deal', 'Closed Won', '12/24/2026')), 'hidden dialog').toEqual(details);
  // Two dialogs: the last one comes first; what only the first has follows.
  const second = `<div role="dialog" aria-label="Quick edit">${editText('Opportunity', 'Name', 'Opportunity Name', 'Newest deal', 'n2')}</div>`;
  expect(await show(RECORD_PAGE + editDialog('', 'New deal', 'Closed Won', '12/24/2026') + second), 'two dialogs').toEqual([
    ['Opportunity Name', 'Name', false, false, 'Newest deal'], ['Stage', 'StageName', false, false, 'Closed Won'], ['Close Date', 'CloseDate', false, false, '12/24/2026'],
    ['Amount', 'Amount', false, false, '5000']]);
});
