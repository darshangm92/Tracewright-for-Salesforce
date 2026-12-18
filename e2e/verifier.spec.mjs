// AUTO-08 locator verifier and Fix with AI (owner decision 33), AUTO-03 page objects and AUTO-04 data-driven scripts
// (owner decision 32), end to end against the fixtures and the mock Groq server. Phase 4 Done-when: the verifier
// highlights and fixes a broken locator on a fixture.
import { readFile } from 'node:fs/promises';
import { readZip } from '../tests/zip-reader.js';
import { test, expect, openFixture, openPanel, storage, waitForStorage, MOCK_BASE, FIXTURE, mockReset, mockNext, startRecording, stopRecording, clickGenerate } from './fixtures.mjs';

async function useMockGroq(panel, sw) {
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
}

/** Record the new-opportunity flow, generate 5 cases, select some for automation. */
async function recordGenerateSelect(context, sw, extensionId, consoleErrors, ids) {
  await mockReset();
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await useMockGroq(panel, sw);
  await panel.getByRole('tab', { name: /Record/ }).click();
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Mock Opp');
  await page.getByLabel('Opportunity Name').press('Tab');
  await page.getByLabel('Contact Email').fill('jane.doe@example.com');
  await page.getByLabel('Contact Email').press('Tab');
  // Decision 57: the fixture holds the save until the recording has stopped, so the recording always ends with the
  // Save click on the new-record page (the record page and its toast are never recorded, whatever the timing).
  await page.evaluate(() => { window.__twHoldSave = new Promise((resolve) => { window.__twReleaseSave = resolve; }); });
  await page.getByTestId('save-opportunity').click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click'));
  await panel.bringToFront();
  await stopRecording(panel, sw);
  await page.evaluate(() => window.__twReleaseSave());
  await page.waitForURL(/\/lightning\/r\/Opportunity\/[A-Za-z0-9]+\/view$/);
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await panel.getByLabel(/Max cases/).fill('5');
  await panel.getByLabel(/Max cases/).blur();
  await clickGenerate(panel, sw);
  await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 5, 20_000);
  await panel.getByRole('tab', { name: /Results/ }).click();
  for (const id of ids) await panel.getByLabel(`Select ${id} for automation`).check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  return { page, panel, tabId };
}

test('AUTO-08 decision 33 Done when: verify finds the broken locator, highlights, Fix with AI is accepted only once it passes on the page', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  const { page, panel } = await recordGenerateSelect(context, sw, extensionId, consoleErrors, ['TC-001']);
  const tab = panel.locator('#panel-automation');
  await tab.getByRole('button', { name: 'Generate Playwright TypeScript' }).click();
  await waitForStorage(sw, 'automation', (r) => r && r.locators && r.locators.length === 3, 20_000);

  // Decision 33 page check: Save took the fixture to the record page, so nothing passes there.
  const verify = tab.locator('#verify-section');
  const results = verify.getByRole('region', { name: 'Locator results' });
  const row = (id) => results.getByRole('row').filter({ has: panel.getByRole('rowheader', { name: new RegExp(`^${id}`) }) });
  // Decision 57: wait for the completed verification (the button is back from "Verifying…"), never a fixed delay.
  const verifyNow = async () => {
    await verify.getByRole('button', { name: 'Verify locators' }).click();
    await expect(verify.getByRole('button', { name: 'Verify locators' })).toBeEnabled();
    await expect(verify.locator('#verify-summary')).toBeVisible();
  };
  // GRD-02 / decision 72: the mock's invented test id (L2) is flagged, listed, and its code kept with a TODO above it.
  const grounding = tab.getByRole('group', { name: 'Grounding' });
  await expect(grounding).toContainText('Grounding: 2 of 3 locators from the recording.');
  await expect(grounding.getByRole('listitem')).toHaveText(['L2 [data-testid="save-opp"]: Not in the recording: "save-opp".']);
  await expect(row('L2')).toContainText('Not from the recording');
  await expect(row('L1')).not.toContainText('Not from the recording');
  expect((await storage(sw, 'automation')).files[0].content).toMatch(/\/\/ TODO: Locator L2 is not in the recording: \[data-testid="save-opp"\]\n\s+await page\.locator\('\[data-testid="save-opp"\]'\)\.click\(\);/);

  // Decision 98: six statuses; a valid answer is not execution-ready, and another page decides nothing about a locator.
  const status = tab.getByRole('group', { name: 'Validation status' });
  await expect(status).toContainText('Not execution-ready: nothing is known to be wrong, but the scripts were not compiled or run.');
  await expect(status.getByRole('term')).toHaveText(['Response format', 'Evidence grounding', 'Locator verification', 'Source syntax', 'Compilation', 'Runtime']);
  await expect(status.getByRole('definition')).toHaveText([/^accepted/, /^unverified 2 of 3 locators are from the recording/, 'unverified not checked on the page', /^unverified 1 file not parsed/, /^unverified not attempted/, 'unverified not run']);

  await verifyNow();
  await expect(status.getByRole('definition').nth(2)).toHaveText('unverified not checked on the page');
  await expect(verify.locator('#verify-summary')).toHaveText('0 of 3 locators pass on this page.');
  await expect(row('L3')).toContainText('Recorded on the new-record page of Opportunity; the tab shows the record page of Opportunity.');

  // Back on the recorded page: L1 passes (the hidden mobile Save does not count), L2 has no match, L3 passes.
  await page.goto(FIXTURE + '/lightning/o/Opportunity/new');
  await expect(page.getByRole('dialog', { name: 'New Opportunity' }).getByLabel('Contact Email')).toBeVisible(); // the form is rendered
  await expect.poll(async () => panel.evaluate(() => document.querySelector('#verify-section p.hint').textContent)).toContain('/lightning/o/Opportunity/new');
  // GRD-02 "Verify only these": the verifier runs on L2 alone; focus moves to the result line.
  await grounding.getByRole('button', { name: 'Verify only these on the page (1)' }).click();
  await expect(verify.locator('#verify-summary')).toHaveText('0 of 1 locator not from the recording pass on this page.');
  await expect(verify.locator('#verify-summary')).toBeFocused();
  await expect(row('L2')).toContainText('No match: 0 matches');
  await expect(row('L1')).toContainText('Not checked');
  await verifyNow();
  await expect(verify.locator('#verify-summary')).toHaveText('2 of 3 locators pass on this page.');
  // Decision 129: the hidden mobile copy of Save is not in the accessibility tree, so a role locator does not count it at
  // all, as getByRole does not (it was "2 matches, 1 visible" before). The recorder's own count keeps it (decision 7).
  await expect(row('L1')).toContainText('Exactly one visible match: 1 visible');
  await expect(row('L2')).toContainText('No match: 0 matches');
  await expect(row('L3')).toContainText('Exactly one visible match: 1 visible');
  await expect(row('L1').getByRole('button', { name: 'Fix L1 with AI' })).toHaveCount(0);
  await expect(status.getByRole('definition').nth(2)).toHaveText('blocked L2 did not match exactly one visible element on the recorded page');
  await expect(status).toContainText('Blocked: do not run these scripts before the points below are corrected.');

  // Highlight draws numbered outlines in a closed shadow root on the page; Clear removes them.
  await row('L1').getByRole('button', { name: 'Highlight L1' }).click();
  await expect(verify.getByText('L1: 1 match outlined and numbered on the page (dashed: hidden).')).toBeVisible(); // decision 129, see above
  expect(await page.evaluate(() => !!document.querySelector('tracewright-verify-overlay'))).toBe(true);
  await verify.getByRole('button', { name: 'Clear highlights' }).click();
  await expect.poll(() => page.evaluate(() => !!document.querySelector('tracewright-verify-overlay'))).toBe(false);

  // Fix with AI, first answer does not match on the page: Accept stays disabled; it can be kept as a suggestion.
  await mockNext(['badFix']);
  await row('L2').getByRole('button', { name: 'Fix L2 with AI' }).click();
  const fix = verify.getByRole('region', { name: 'Proposed fix for L2' });
  await expect(fix).toBeVisible({ timeout: 20_000 });
  const sent = servers.groq.requests.at(-1).messages[1].content;
  expect(sent).toContain('## Page area snapshot');
  expect(sent).toContain('save-opportunity'); // the fresh snapshot shows the real test id
  expect(sent).not.toContain('jane.doe@example.com'); // SEC-02: masked
  await expect(fix).toContainText('No match');
  await expect(fix.getByRole('button', { name: 'Accept' })).toBeDisabled();
  await fix.getByRole('button', { name: 'Save as unverified suggestion' }).click();
  await expect(verify.getByRole('heading', { name: 'Unverified suggestions' })).toBeVisible();
  let run = await storage(sw, 'automation');
  expect(run.suggestions).toHaveLength(1);
  expect(run.files[0].content).toContain('[data-testid="save-opp"]'); // nothing applied

  // Second attempt matches exactly one visible element on the right page: Accept patches the code.
  await row('L2').getByRole('button', { name: 'Fix L2 with AI' }).click();
  await expect(fix).toContainText('It can be accepted.', { timeout: 20_000 });
  await expect(fix).toContainText('Code: 1 place to change');
  await fix.getByRole('button', { name: 'Accept' }).click();
  run = await waitForStorage(sw, 'automation', (r) => r && !r.pendingFix && (r.fixes || []).length === 1);
  expect(run.files[0].content).toContain("await page.getByTestId('save-opportunity').click();");
  expect(run.files[0].content).not.toContain('save-opp"]');
  expect(run.locators.find((l) => l.id === 'L2')).toMatchObject({ strategy: 'testid', value: 'save-opportunity' });
  await expect(verify.getByText('L2 fixed: 1 place in the code changed.')).toBeVisible();
  // GRD-02: the accepted fix passed on the page, so its "not in the recording" gap and TODO are gone.
  expect(run.gaps).not.toContain('Locator L2 is not in the recording: [data-testid="save-opp"]');
  expect(run.grounding).toMatchObject({ ungrounded: 1, fixed: 1 });
  await expect(tab.getByText('L2 [data-testid="save-opp"]: fixed with AI and checked on the page.')).toBeVisible();
  await expect(tab.getByRole('button', { name: /Verify only these/ })).toHaveCount(0);
  await expect(tab.locator('pre.code').first()).toContainText("page.getByTestId('save-opportunity')");

  // Verify again: everything passes.
  await verifyNow();
  await expect(verify.locator('#verify-summary')).toHaveText('3 of 3 locators pass on this page.');
  await expect(status.getByRole('definition').nth(2)).toHaveText('accepted all 3 locators matched one visible element on their recorded page');
  await expect(status).toContainText('Not execution-ready');
  expect(consoleErrors).toEqual([]);
});

test('AUTO-08 decision 33 locators in the cross-origin line editor frame: right frame passes; wrong frame and missing shadow host fail', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/apex/sbqq__sb?id=a0x000000000001AAA');
  await expect(page.frameLocator('iframe[title="Quote Line Editor"]').getByRole('button', { name: 'Calculate' })).toBeVisible();
  const frame = [{ selector: 'iframe[name="sb-frame"]' }];
  const run = {
    id: 'auto-seeded', createdAt: Date.now(), framework: 'playwright', frameworkLabel: 'Playwright', language: 'TypeScript', caseIds: ['TC-001'],
    files: [{ path: 'tests/qle.spec.ts', name: 'qle.spec.ts', role: 'spec', content: "test('TC-001 calculate', async ({ page }) => {});\n" }],
    locators: [
      { id: 'F1', intent: 'Calculate in the line editor', strategy: 'role', value: 'button', name: 'Calculate', framePath: frame, shadowPath: [] },
      { id: 'F2', intent: 'Calculate, but looked for in the top page', strategy: 'role', value: 'button', name: 'Calculate', framePath: [], shadowPath: [] },
      { id: 'F3', intent: 'Calculate in a frame that does not exist', strategy: 'role', value: 'button', name: 'Calculate', framePath: [{ selector: 'iframe[name="nope"]' }], shadowPath: [] },
      { id: 'F4', intent: 'Behind a shadow host that does not exist', strategy: 'css', value: 'button', framePath: frame, shadowPath: [{ host: 'sb-missing-host' }] },
    ],
    gaps: [], assumptions: [], deviations: [], issues: [], missingCases: [], warnings: [], recordingGaps: [], maskMap: [],
  };
  await sw.evaluate(async (r) => chrome.storage.local.set({ automation: r }), run);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Automation' }).click();
  const verify = panel.locator('#verify-section');
  await verify.getByRole('button', { name: 'Verify locators' }).click();
  await expect(verify.locator('#verify-summary')).toHaveText('1 of 4 locators pass on this page.');
  const results = verify.getByRole('region', { name: 'Locator results' });
  const row = (id) => results.getByRole('row').filter({ has: panel.getByRole('rowheader', { name: new RegExp(`^${id}`) }) });
  await expect(row('F1')).toContainText(/Exactly one visible match: (1 visible|\d+ matches, 1 visible)/);
  await expect(row('F2')).toContainText('No match: 0 matches');
  await expect(row('F3')).toContainText('Frame not found or not accessible');
  await expect(row('F4')).toContainText('Context not accessible');
  await expect(row('F4')).toContainText('no shadow host matches "sb-missing-host"');
  // Highlight in the frame: the outline is drawn inside the frame's document.
  await row('F1').getByRole('button', { name: 'Highlight F1' }).click();
  await expect(verify.getByText(/^F1: \d+ match(es)? outlined/)).toBeVisible();
  const frameHasOverlay = async () => {
    for (const f of page.frames()) if (await f.evaluate(() => !!document.querySelector('tracewright-verify-overlay')).catch(() => false)) return f.url();
    return '';
  };
  await expect.poll(frameHasOverlay).toContain('/apex/sbqq__sb?frame=1');
  expect(consoleErrors).toEqual([]);
});

test('AUTO-03 AUTO-04 decision 32 page objects and a data file; an untraceable value falls back to separate tests', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  const { panel } = await recordGenerateSelect(context, sw, extensionId, consoleErrors, ['TC-001', 'TC-002', 'TC-003']);
  const tab = panel.locator('#panel-automation');
  await tab.getByLabel('Page objects: one class per page and object, plus one spec').check();
  await tab.getByLabel(/^Data-driven/).check();
  await expect.poll(async () => (await storage(sw, 'settings')).automation).toMatchObject({ structure: 'pom', dataDriven: true });
  await tab.getByRole('button', { name: 'Generate Playwright TypeScript' }).click();
  const run = await waitForStorage(sw, 'automation', (r) => r && r.files && r.structure === 'pom', 20_000);

  // AUTO-03: the page classes are computed in code and stated in the prompt.
  const user = servers.groq.requests.at(-1).messages[1].content;
  expect(user).toContain('- Output structure: page objects');
  expect(user).toMatch(/- OpportunityNewPage \(new-record, Opportunity\): pages\/OpportunityNewPage\.ts; owns recorded steps \d/);
  expect(servers.groq.requests.at(-1).messages[0].content).toContain('NOT YET CONFIRMED: recorded ');
  expect(run.pages.map((p) => p.className)).toEqual(['OpportunityNewPage']);
  expect(run.files.map((f) => [f.name, f.role])).toEqual([['opportunity.spec.ts', 'spec'], ['OpportunityNewPage.ts', 'page'], ['opportunity-g1.json', 'data']]);
  await expect(tab.getByRole('heading', { name: 'Page classes' })).toBeVisible();

  // AUTO-04 / decision 32: only cases with the same steps are grouped; the data file passed the checks.
  expect(user).toContain('- Data-driven: yes');
  expect(user).toContain('- G1: TC-001, TC-003');
  expect(run.dataCheck).toMatchObject({ ok: true, consolidated: ['TC-001', 'TC-003'], rows: 2 });
  await expect(tab.getByText('2 data rows for TC-001, TC-003.', { exact: false })).toBeVisible();
  // Decision 35: labeled as a test asset with exact values, not a spreadsheet-safe export.
  const dataCard = tab.getByRole('region', { name: 'opportunity-g1.json' });
  await expect(dataCard.getByText('test data', { exact: true })).toBeVisible();
  await expect(dataCard).toContainText('Not protected for spreadsheet apps');
  const [dl] = await Promise.all([panel.waitForEvent('download'), tab.getByRole('button', { name: 'Download opportunity-g1.json as .csv' }).click()]);
  expect(dl.suggestedFilename()).toBe('opportunity-g1.csv');
  const csv = await readFile(await dl.path(), 'utf8');
  expect(csv.split('\r\n')[0]).toBe('﻿"caseId","opportunityName","expectedResult"');
  expect(csv).toContain('"TC-003","Mock Opp","The opportunity record page opens"');

  // Phase 6 zip export (decision 48): every file in the folder its path names, exact data, README with the gaps.
  const [zipDl] = await Promise.all([panel.waitForEvent('download'), tab.getByRole('button', { name: 'Download all as .zip' }).click()]);
  expect(zipDl.suggestedFilename()).toMatch(/^tracewright-scripts-playwright-typescript-\d{8}-\d{4}\.zip$/);
  const zipped = readZip(await readFile(await zipDl.path())).filter((e) => !e.dir);
  expect(zipped.map((e) => e.path)).toEqual([...run.files.map((f) => `${f.path.split('/').slice(0, -1).concat(f.name).join('/')}`), 'README.txt']);
  for (const f of run.files) expect(zipped.find((e) => e.path.endsWith(`/${f.name}`)).text).toBe(f.content);
  const readme = zipped.at(-1).text;
  expect(readme.split('\n').slice(readme.split('\n').indexOf('Files'), readme.split('\n').indexOf('Files') + 4)).toEqual([
    'Files', '- tests/opportunity.spec.ts (spec)', '- pages/OpportunityNewPage.ts (page)', expect.stringMatching(/^- data\/opportunity-g1\.json \(test data/)]);
  expect(readme).toContain('Locators in the page classes are marked NOT YET CONFIRMED.');
  expect(readme).toMatch(/^Values: masked placeholders/m);

  // An invented value fails provenance: the job generates separate tests instead, in the same run.
  const before = servers.groq.requests.length;
  await mockNext(['badData']);
  await tab.getByRole('button', { name: 'Generate Playwright TypeScript' }).click();
  const fallback = await waitForStorage(sw, 'automation', (r) => r && r.id !== run.id && r.dataCheck, 20_000);
  expect(servers.groq.requests.length - before).toBe(2);
  expect(servers.groq.requests.at(-1).messages[1].content).not.toContain('- Data-driven: yes');
  expect(fallback.dataCheck.fellBack).toBe(true);
  expect(fallback.files.some((f) => f.role === 'data')).toBe(false);
  expect(fallback.calls).toHaveLength(2);
  await expect(tab.locator('.msg-warning').filter({ hasText: 'Notes on this run' })).toContainText('"Invented Corp"');
  expect(consoleErrors).toEqual([]);
});
