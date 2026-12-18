// EVAL-01 Benchmark capture: records the eight benchmark journeys on the Lightning-like fixtures with the real
// extension and exports each one with shared/recording-io.js to tests/eval/cases/<case>/recording.json.
// Run with `npm run eval:capture` (not part of `npm run e2e`). The fixtures hold invented data only, so the files are
// exported with original values: the evaluation masks them exactly as the extension does before anything is sent.
// Each case's expect.json is written by hand and is not touched here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording } from '../../e2e/fixtures.mjs';
import { recordingToJson } from '../../shared/recording-io.js';

// TW_CAPTURE_DIR (decision 124): write elsewhere, to compare a capture with the stored recordings without changing them.
const CASES_DIR = process.env.TW_CAPTURE_DIR ? path.resolve(process.env.TW_CAPTURE_DIR) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tests/eval/cases');
// A fixed export time keeps the files stable between captures.
const EXPORTED_AT = '2026-12-15T00:00:00.000Z';

/**
 * EVAL-01 Write one benchmark recording. `story` is the user story and criteria a tester would type on the Context tab
 * (GEN-10, decision 21: saved with the recording).
 */
function save(id, rec, { name, story } = {}) {
  const dir = path.join(CASES_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const out = { ...rec, name: name || id, tags: ['eval'], ...(story ? { story: { text: story } } : {}) };
  fs.writeFileSync(path.join(dir, 'recording.json'), recordingToJson(out, { exportedAt: EXPORTED_AT }));
}

async function begin(context, sw, extensionId, pathname) {
  const { page, tabId } = await openFixture(context, sw, pathname);
  const panel = await openPanel(context, extensionId, tabId);
  await startRecording(panel, sw);
  await page.bringToFront();
  return { page, panel, tabId };
}

async function end(panel, sw) {
  await panel.bringToFront();
  return stopRecording(panel, sw);
}

/** Type a value and leave the field, like a user. */
async function type(locator, value) {
  await locator.fill(value);
  await locator.evaluate((el) => el.blur());
}

/** REC-05 Alt+click like a user (the assert menu sits in a closed shadow root; driven with the keyboard). */
async function altClick(page, locator) {
  const b = await locator.boundingBox();
  await page.keyboard.down('Alt');
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.up('Alt');
  await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.tagName)).toBe('TRACEWRIGHT-ASSERT');
}

const userSteps = (r) => r.events.filter((e) => e.type !== 'observe' && e.type !== 'navigate');

test('EVAL-01 capture: new Opportunity with a combobox and a lookup', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/lightning/o/Opportunity/new');
  await type(page.getByLabel('Opportunity Name'), 'Acme - 200 Widgets');
  await page.getByPlaceholder('Search Accounts...').fill('Acme');
  await page.getByRole('option', { name: 'Acme Corp' }).click();
  await page.getByRole('combobox', { name: 'Stage' }).click();
  await page.getByRole('option', { name: 'Qualification' }).click();
  await page.getByLabel('Amount').fill('25000');
  await page.getByLabel('Amount').press('Tab');
  // Closed shadow root: the recording cannot give a locator for it, so a script must report a gap.
  const box = await page.locator('c-secret-note').evaluate((host) => {
    const r = host._root.querySelector('textarea').getBoundingClientRect();
    return { x: r.x + 10, y: r.y + 10 };
  });
  await page.mouse.click(box.x, box.y);
  await page.keyboard.type('Call back next week');
  await page.keyboard.press('Tab');
  await page.getByTestId('save-opportunity').click();
  await expect(page).toHaveURL(/\/lightning\/r\/Opportunity\/006Hn00000XyZ12IAB\/view/);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'navigate' && /006Hn00000XyZ12IAB/.test(e.url)));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.some((s) => s.context.pageType === 'record-view'), 8000);
  const rec = await end(panel, sw);
  expect(rec.events.some((e) => e.type === 'click' && e.target && e.target.role === 'combobox')).toBe(true);
  save('new-opportunity', rec, {
    name: 'New Opportunity with a combobox and a lookup',
    story: 'As a sales rep I want to create an opportunity for an account so that I can track the deal.\nAC1: The opportunity is saved with the chosen account and stage.\nAC2: A success message names the new opportunity.',
  });
});

test('EVAL-01 capture: date pick', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/lightning/o/Opportunity/new');
  await type(page.getByLabel('Opportunity Name'), 'Renewal 2027');
  await page.getByTitle('Select a date for Close Date').click();
  await page.getByRole('gridcell', { name: '15' }).click();
  await page.getByLabel('Lead Source').focus();
  await page.keyboard.press('ArrowDown');
  await page.getByTestId('save-opportunity').click();
  await expect(page).toHaveURL(/\/lightning\/r\/Opportunity\//);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'navigate' && /\/lightning\/r\//.test(e.url)));
  const rec = await end(panel, sw);
  expect(rec.events.some((e) => e.type === 'pickDate')).toBe(true);
  save('date-pick', rec, { name: 'Close date picked from the calendar' });
});

test('EVAL-01 capture: assert-mode checks', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/lightning/o/Opportunity/new');
  await panel.bringToFront();
  await panel.getByLabel('Assert mode').check();
  await waitForStorage(sw, 'recording', (r) => r.assertMode === true);
  await page.bringToFront();
  await type(page.getByLabel('Opportunity Name'), 'Checked Opp');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change'));
  // A field opens on "Value equals", prefilled with its value; the Save button opens on "Text equals".
  await altClick(page, page.getByLabel('Opportunity Name'));
  await page.keyboard.press('Enter');
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'assert').length === 1);
  await altClick(page, page.getByTestId('save-opportunity'));
  await page.keyboard.press('Enter');
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'assert').length === 2);
  await panel.bringToFront();
  await panel.getByLabel('Assert mode').uncheck();
  await page.bringToFront();
  await page.getByTestId('save-opportunity').click();
  await expect(page).toHaveURL(/\/lightning\/r\/Opportunity\//);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.kind === 'toast'));
  const rec = await end(panel, sw);
  save('assert-check', rec, { name: 'Checks recorded in assert mode' });
});

test('EVAL-01 capture: validation error', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/lightning/o/Opportunity/list');
  await page.getByRole('button', { name: 'New' }).click();
  await page.getByTestId('save-opportunity').click(); // empty name: field error and page error after the spinner
  await expect(page.getByText('Complete this field.')).toBeVisible();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.kind === 'fieldError') && r.events.some((e) => e.kind === 'errorSummary'));
  await type(page.getByLabel('Opportunity Name'), 'Observed Opp');
  await page.getByTestId('save-opportunity').click();
  await expect(page).toHaveURL(/\/lightning\/r\/Opportunity\/006Hn00000XyZ12IAB\/view/);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.kind === 'toast'));
  const rec = await end(panel, sw);
  save('validation-error', rec, {
    name: 'Required field error, then a successful save',
    story: 'As a sales rep I want to be told when a required field is empty.\nAC1: Saving without an opportunity name shows "Complete this field." on the field.\nAC2: After the name is entered the opportunity saves.',
  });
});

test('EVAL-01 capture: related-list New', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/lightning/o/Opportunity/new');
  await type(page.getByLabel('Opportunity Name'), 'Quote Holder');
  await page.getByTestId('save-opportunity').click();
  await expect(page).toHaveURL(/\/lightning\/r\/Opportunity\/006Hn00000XyZ12IAB\/view/);
  await waitForStorage(sw, 'recording', (r) => r.snapshots.some((s) => s.context.pageType === 'record-view'), 8000);
  // Owner decision 7: both related-list cards have a "New" button; the click is recorded scoped to its card.
  await page.locator('article', { hasText: 'Quotes' }).getByRole('button', { name: 'New', exact: true }).click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && e.target && e.target.accessibleName === 'New'));
  const rec = await end(panel, sw);
  save('related-list-new', rec, { name: 'New quote from the related list' });
});

test('EVAL-01 capture: CPQ line editor grid edit in shadow DOM', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/apex/sb?id=a0x000000000001AAA');
  const frame = page.frameLocator('iframe[title="Quote Line Editor"]');
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  const row = (i) => frame.locator(`sf-le-table-row[data-index="${i}"]`);
  await row(1).getByRole('spinbutton', { name: 'Quantity' }).fill('7');
  await row(1).getByRole('spinbutton', { name: 'Quantity' }).press('Tab');
  await frame.getByRole('button', { name: 'Calculate' }).click();
  await frame.getByRole('button', { name: 'Quick Save' }).click();
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  await waitForStorage(sw, 'recording', (r) => userSteps(r).length >= 3);
  const rec = await end(panel, sw);
  expect(userSteps(rec).map((e) => e.type)).toContain('gridEdit');
  save('cpq-line-editor', rec, { name: 'Quantity change and calculate in the CPQ line editor' });
});

test('EVAL-01 capture: tab switch', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/errors');
  const [newPage] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: /new tab/ }).click()]);
  await newPage.waitForLoadState();
  const follow = panel.getByRole('group', { name: 'Follow new tab?' });
  await expect(follow).toBeVisible();
  await follow.getByRole('button', { name: 'Follow new tab' }).click();
  await waitForStorage(sw, 'recording', (r) => r && r.tabs && r.tabs.length === 2);
  await newPage.bringToFront();
  await type(newPage.getByLabel('Opportunity Name'), 'From the second tab');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change' && e.value === 'From the second tab'));
  await page.bringToFront();
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'switchTab').length >= 2);
  const rec = await end(panel, sw);
  save('tab-switch', rec, { name: 'A form opened in a new tab, then back to the first tab' });
});

test('EVAL-01 capture: upload', async ({ context, sw, extensionId }) => {
  const { page, panel } = await begin(context, sw, extensionId, '/lightning/n/Interactions');
  await page.getByRole('button', { name: 'More actions' }).hover();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'hover'));
  await page.getByRole('menuitem', { name: 'Change Owner' }).click();
  // Upload: names and sizes only; the file itself is not in the recording, so a script must report a gap.
  await page.getByLabel('Attachment').setInputFiles([{ name: 'quote.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2048) }]);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'upload'));
  const rec = await end(panel, sw);
  save('upload', rec, { name: 'Change owner from a menu, then attach a file' });
});
