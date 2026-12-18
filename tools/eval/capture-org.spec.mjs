// Owner decision 117: records three journeys on the org fixtures (test-pages-org/) with the real extension and exports
// them to tests/eval/cases-org/<case>/recording.json. The baseline recordings (tests/eval/cases) are never written here.
// Run with `npm run eval:capture:org`. Invented data only. Each expect.json is written by hand and not touched.
// The page's fields are found by their API names, so the capture does not lean on the labels these fixtures are about.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording } from '../../e2e/fixtures.mjs';
import { recordingToJson } from '../../shared/recording-io.js';
import { startOrgFixtureServer } from '../fixture-server-org.mjs';

// TW_CAPTURE_DIR (decision 124): write elsewhere, to compare a capture with the stored recordings without changing them.
const CASES_DIR = process.env.TW_CAPTURE_DIR ? path.resolve(process.env.TW_CAPTURE_DIR) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tests/eval/cases-org');
const EXPORTED_AT = '2026-12-17T00:00:00.000Z'; // fixed, so that the files are stable between captures
const VIEW = /\/lightning\/r\/Opportunity\/006Hn00000QrStUIAZ\/view/;
let server;
test.beforeAll(async () => { server = await startOrgFixtureServer(); });
test.afterAll(async () => { await server.close(); });

async function begin({ context, sw, extensionId }, pathname) {
  const { page, tabId } = await openFixture(context, sw, pathname, `http://localhost:${server.port}`);
  const panel = await openPanel(context, extensionId, tabId);
  await startRecording(panel, sw);
  await page.bringToFront();
  return { page, panel };
}

async function save(id, { panel, page }, sw, { name, story }) {
  await expect(page).toHaveURL(VIEW);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.kind === 'toast') && r.events.some((e) => e.type === 'navigate' && VIEW.test(e.url)));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.some((s) => s.context.pageType === 'record-view'));
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const dir = path.join(CASES_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'recording.json'), recordingToJson({ ...rec, name, tags: ['eval', 'org-markup'], ...(story ? { story: { text: story } } : {}) }, { exportedAt: EXPORTED_AT }));
  return rec;
}

/** Type a value and leave the field, like a user. */
async function type(page, api, value) {
  const f = page.locator(`input[name="${api}"]`);
  await f.fill(value);
  await f.evaluate((el) => el.blur());
}

test('EVAL-01 decision 117 capture: new Opportunity on org markup', async ({ context, sw, extensionId }) => {
  const at = await begin({ context, sw, extensionId }, '/lightning/o/Opportunity/new?count=1&useRecordTypeCheck=1');
  const { page } = at;
  await type(page, 'Name', 'Acme - 200 Widgets');
  await page.getByPlaceholder('Search Accounts...').fill('Acme');
  await page.getByRole('option', { name: 'Acme Corp' }).click();
  await page.getByRole('combobox', { name: 'Stage' }).click();
  await page.getByRole('option', { name: 'Qualification' }).click();
  await page.locator('input[name="Amount"]').fill('25000');
  await page.locator('input[name="Amount"]').press('Tab');
  await page.locator('button[name="SaveEdit"]').click();
  const rec = await save('org-new-opportunity', at, sw, {
    name: 'New Opportunity with a combobox and a lookup, org markup',
    story: 'As a sales rep I want to create an opportunity for an account so that I can track the deal.\nAC1: The opportunity is saved with the chosen account and stage.\nAC2: A success message names the new opportunity.',
  });
  expect(rec.events.some((e) => e.type === 'click' && e.target && e.target.role === 'combobox')).toBe(true);
});

test('EVAL-01 decision 117 capture: date pick on org markup', async ({ context, sw, extensionId }) => {
  const at = await begin({ context, sw, extensionId }, '/lightning/o/Opportunity/new?count=1&useRecordTypeCheck=1');
  const { page } = at;
  await type(page, 'Name', 'Renewal 2027');
  await page.getByTitle('Select a date for Close Date').click();
  await page.locator('.slds-datepicker [data-day="15"]').click();
  await page.locator('button[name="SaveEdit"]').click();
  const rec = await save('org-date-pick', at, sw, { name: 'Close date picked from the calendar, org markup' });
  expect(rec.events.some((e) => e.type === 'pickDate')).toBe(true);
});

test('EVAL-01 decision 117 capture: validation error on org markup', async ({ context, sw, extensionId }) => {
  const at = await begin({ context, sw, extensionId }, '/lightning/o/Opportunity/list?filterName=Recent');
  const { page } = at;
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.locator('button[name="SaveEdit"]').click();
  await expect(page.getByText('Complete this field.')).toBeVisible();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.kind === 'fieldError') && r.events.some((e) => e.kind === 'errorSummary'));
  await type(page, 'Name', 'Observed Opp');
  await page.locator('button[name="SaveEdit"]').click();
  await save('org-validation-error', at, sw, {
    name: 'Required field error, then a successful save, org markup',
    story: 'As a sales rep I want to be told when a required field is empty.\nAC1: Saving without an opportunity name shows "Complete this field." on the field.\nAC2: After the name is entered the opportunity saves.',
  });
});
