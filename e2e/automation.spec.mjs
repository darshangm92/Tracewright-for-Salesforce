// AUTO-01, AUTO-02, AUTO-07, AUTO-09, AUTO-10, owner decisions 13 and 16: generate scripts for every framework and
// language from a fixture recording, against the mock Groq server (TEST-04).
import { readFile } from 'node:fs/promises';
import { test, expect, openFixture, openPanel, storage, waitForStorage, MOCK_BASE, mockReset, mockNext, startRecording, stopRecording, clickGenerate } from './fixtures.mjs';

const PAIRS = [
  ['playwright', 'TypeScript', 'opportunity.spec.ts'],
  ['playwright', 'JavaScript', 'opportunity.spec.js'],
  ['playwright', 'Python', 'test_opportunity.py'],
  ['playwright', 'Java', 'OpportunityTest.java'],
  ['playwright', 'C#', 'OpportunityTests.cs'],
  ['selenium', 'Java', 'OpportunityTest.java'],
  ['selenium', 'Python', 'test_opportunity.py'],
  ['selenium', 'JavaScript', 'opportunity.test.js'],
  ['selenium', 'C#', 'OpportunityTests.cs'],
];

/** LLM-12 Dev mode, the mock base URL and a fake key. */
async function useMockGroq(panel, sw) {
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
}

/** Dev mode, the mock base URL and a fake key; record a short flow; generate 6 cases. */
async function recordAndGenerate(context, sw, extensionId, consoleErrors, until) {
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
  await page.getByTestId('save-opportunity').click();
  await waitForStorage(sw, 'recording', until || ((r) => r.events.some((e) => e.type === 'click')));
  await panel.bringToFront();
  await stopRecording(panel, sw);

  await panel.getByRole('tab', { name: 'Generate' }).click();
  await panel.getByLabel(/Max cases/).fill('6');
  await panel.getByLabel(/Max cases/).blur();
  await clickGenerate(panel, sw);
  await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 6, 20_000);
  return { page, panel };
}

/** Pick a framework and language on the Automation tab, generate, and return the stored run. */
async function generateFor(panel, sw, fw, lang) {
  const tab = panel.locator('#panel-automation');
  await tab.getByLabel('Framework').selectOption(fw);
  await tab.getByLabel('Language').selectOption(lang);
  await expect.poll(async () => (await storage(sw, 'settings')).automation).toMatchObject({ framework: fw, language: lang });
  const before = ((await storage(sw, 'automation')) || {}).createdAt || 0;
  const label = { playwright: 'Playwright', selenium: 'Selenium' }[fw];
  await tab.getByRole('button', { name: `Generate ${label} ${lang}` }).click();
  return waitForStorage(sw, 'automation', (a) => a && a.framework === fw && a.language === lang && a.createdAt > before, 20_000);
}

test('decision 91 one malformed locator entry does not cost the user the scripts: the rest is kept, checked and flagged', async ({ context, sw, extensionId, consoleErrors }) => {
  test.setTimeout(90_000);
  const { panel } = await recordAndGenerate(context, sw, extensionId, consoleErrors);
  const tab = panel.locator('#panel-automation');
  await panel.getByRole('tab', { name: /Results/ }).click();
  await panel.getByLabel('Select TC-001 for automation').check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  await mockNext(['strayLocator']);
  const run = await generateFor(panel, sw, 'playwright', 'TypeScript');
  expect(run.files.map((f) => f.name)).toEqual(['opportunity.spec.ts']);
  expect(run.locators.map((l) => l.id)).toEqual(['L1', 'L2', 'L3']);
  expect(run.locatorReport).toMatchObject({ generated: 4, accepted: 3, dropped: 1, problems: [{ index: 2, errors: ['$: expected object, got string'] }] });
  expect(run.validity).toMatchObject({ raw: false, recovered: true });
  await expect(tab.getByText('Grounding: 2 of 3 locators from the recording.')).toBeVisible();
  await expect(tab.getByText(/1 of 4 structured locator\(s\) did not match the format/)).toBeVisible();
  await expect(tab.getByRole('region', { name: 'opportunity.spec.ts' }).getByText('may use rejected locator #2', { exact: false })).toBeVisible();
});

test('decisions 106 and 107: an XPath with a null name is kept; a placeholder that code runs blocks the script, one in a comment does not', async ({ context, sw, extensionId, consoleErrors }) => {
  test.setTimeout(90_000);
  const { panel } = await recordAndGenerate(context, sw, extensionId, consoleErrors, (r) => r.events.length > 0);
  const tab = panel.locator('#panel-automation');
  await panel.getByRole('tab', { name: /Results/ }).click();
  await panel.getByLabel('Select TC-001 for automation').check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  await mockNext(['placeholderLocator']);
  const run = await generateFor(panel, sw, 'playwright', 'TypeScript');
  expect(run.locators.map((l) => l.id)).toEqual(['L1', 'L2', 'L3', 'L8', 'L9', 'L10']);
  expect(run.locatorReport).toMatchObject({ malformed: 2, recovered: 2, dropped: 0 });
  expect(run.files[0].placeholderUses).toMatchObject([{ value: '/* TODO: Amount locator */', use: 'selector' }]);
  const status = tab.getByRole('group', { name: 'Validation status' });
  await expect(status.getByText(/^Blocked: do not run/)).toBeVisible();
  await expect(status.getByText(/"\/\* TODO: Amount locator \*\/" only says that something is missing\..*Record a step on this element/)).toBeVisible();
  await expect(tab.getByRole('region', { name: 'opportunity.spec.ts' }).getByText('needs correction')).toBeVisible();
  await tab.getByText('Locators by class (diagnostic)').click();
  await expect(tab.getByText('Placeholder used by code that runs: 1 (L8)')).toBeVisible();
  await expect(tab.getByText('Reported as missing (placeholder, not used by code that runs): 1 (L9)')).toBeVisible();
  await expect(tab.getByText(/^Concrete locators from the recording: \d of 4\./)).toBeVisible();
});

/** The ID of the Opportunity the fixture made while recording. */
async function createdId(sw) {
  const r = await waitForStorage(sw, 'recording', (x) => x.events.length);
  return /\/lightning\/r\/Opportunity\/([a-zA-Z0-9]{15,18})\/view/.exec(r.events.map((e) => e.url).join('\n'))[1];
}

test('decisions 100 and 104: the ID of the created record never leaves the computer; the recording keeps it; a copied reference is blocked', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  test.setTimeout(90_000);
  const { panel } = await recordAndGenerate(context, sw, extensionId, consoleErrors, (r) => r.events.some((e) => e.type === 'navigate' && /\/lightning\/r\/Opportunity\//.test(e.url)));
  const id = await createdId(sw);
  const tab = panel.locator('#panel-automation');
  await panel.getByRole('tab', { name: /Results/ }).click();
  await panel.getByLabel('Select TC-001 for automation').check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  await mockNext(['recordRef']);
  const run = await generateFor(panel, sw, 'playwright', 'TypeScript');
  // Everything the extension sent since the recording started, as it went over the wire.
  expect(servers.groq.requests.length).toBeGreaterThanOrEqual(2);
  for (const body of servers.groq.requests) {
    expect(JSON.stringify(body).toLowerCase()).not.toContain(id.slice(0, 15).toLowerCase());
    expect(body.messages[1].content).toContain('Navigate to /lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view');
  }
  const kept = await waitForStorage(sw, 'recording', (x) => x.events.length);
  expect(JSON.stringify(kept)).toContain(`/lightning/r/Opportunity/${id}/view`);
  expect(run.files[0].recordIds).toMatchObject([{ id: '<NEW_OPPORTUNITY_ID_1>', use: 'navigation', object: 'Opportunity', reference: true }]);
  const status = tab.getByRole('group', { name: 'Validation status' });
  await expect(status).toContainText('Blocked: do not run these scripts');
  await expect(status.getByRole('listitem').filter({ hasText: /is only a name for the ID of the Opportunity record created while recording, not a value/ })).toHaveCount(1);
});

test('decisions 96 and 97: an escaped file stays blocked with a copy to look at; a hardcoded record ID needs correction', async ({ context, sw, extensionId, consoleErrors }) => {
  test.setTimeout(90_000);
  const { panel } = await recordAndGenerate(context, sw, extensionId, consoleErrors, (r) => r.events.some((e) => e.type === 'navigate' && /\/lightning\/r\/Opportunity\//.test(e.url)));
  const tab = panel.locator('#panel-automation');
  await panel.getByRole('tab', { name: /Results/ }).click();
  await panel.getByLabel('Select TC-001 for automation').check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  const id = await createdId(sw);
  await mockNext(['escapedRecordId'], undefined, id);
  const run = await generateFor(panel, sw, 'playwright', 'TypeScript');
  expect(run.files[0]).toMatchObject({ doubleEscaped: true, recovery: { status: 'candidate', encoding: 'line-breaks' }, recordIds: [{ use: 'navigation', object: 'Opportunity' }] });
  const file = tab.getByRole('region', { name: 'opportunity.spec.ts' });
  await expect(file.getByText('blocked', { exact: true })).toBeVisible();
  await expect(file.getByText('needs correction', { exact: true })).toBeVisible();
  const status = tab.getByRole('group', { name: 'Validation status' });
  await expect(status).toContainText('Blocked: do not run these scripts');
  await expect(status.getByRole('listitem').filter({ hasText: /\(navigation\): hardcoded ID \w{18} of the Opportunity record that was created while recording/ })).toHaveCount(1);
  await expect(status.getByRole('definition').nth(3)).toHaveText('blocked 1 file cannot run');
  if (process.env.TW_SHOT) { await panel.setViewportSize({ width: 360, height: 900 }); await status.scrollIntoViewIfNeeded(); await panel.screenshot({ path: process.env.TW_SHOT }); }
  // The original is shown first; the copy only when asked for, and it says that nothing checked it.
  const code = file.locator('pre');
  await expect(code).toContainText("import { test } from '@playwright/test';\\n");
  await file.getByRole('button', { name: 'Show recovered copy of opportunity.spec.ts' }).click();
  await expect(code).not.toContainText('\\n');
  await expect(code).toContainText('page.locator("[data-testid=\\"save-opp\\"]")');
  await expect(file.getByText('Shown: the recovered copy. Its syntax was not checked here.')).toBeVisible();
  const [download] = await Promise.all([panel.waitForEvent('download'), file.getByRole('button', { name: 'Download opportunity.spec.ts', exact: true }).click()]);
  expect(await readFile(await download.path(), 'utf8')).toBe(run.files[0].content);
});

test('AUTO-01 AUTO-07 AUTO-09 AUTO-10 decision 16 one script per framework and language, with gaps, downloads and value modes', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  test.setTimeout(120_000);
  const { panel } = await recordAndGenerate(context, sw, extensionId, consoleErrors);
  const tab = panel.locator('#panel-automation');

  // Empty state until cases are selected.
  await panel.getByRole('tab', { name: 'Automation' }).click();
  await expect(tab.getByText('No cases selected.')).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Generate Playwright TypeScript' })).toBeDisabled();
  await expect(tab.getByText('Select test cases on the Results tab first.')).toBeVisible();

  // AUTO-09: more than 5 selected shows the batch warning.
  await panel.getByRole('tab', { name: /Results/ }).click();
  await panel.getByLabel(/Select all visible/).check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  await expect(tab.getByText('6 cases selected. Smaller batches give more complete scripts: select 5 or fewer.')).toBeVisible();
  await panel.getByRole('tab', { name: /Results/ }).click();
  await panel.getByLabel(/Select all visible/).uncheck();
  await panel.getByLabel('Select TC-001 for automation').check();
  await panel.getByLabel('Select TC-002 for automation').check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  await expect(tab.getByText('2 cases selected on the Results tab:')).toBeVisible();
  await expect(tab.getByText(/Smaller batches/)).toHaveCount(0);
  await expect(tab.getByText(/^Input ~/)).toBeVisible(); // LLM-08 estimate

  for (const [fw, lang, name] of PAIRS) {
    const run = await generateFor(panel, sw, fw, lang);
    // AUTO-10 native filename, AUTO-07 gaps and TODO comments, both cases covered.
    expect(run.files.map((f) => f.name), `${fw} ${lang}`).toEqual([name]);
    expect(run.caseIds).toEqual(['TC-001', 'TC-002']);
    expect(run.missingCases).toEqual([]);
    // GRD-02 / decision 72: only the Playwright TypeScript answer holds the mock's invented L2; it becomes a gap.
    const invented = fw === 'playwright' && lang === 'TypeScript';
    expect(run.gaps).toEqual(['The Stage picklist values were not recorded', ...(invented ? ['Locator L2 is not in the recording: [data-testid="save-opp"]'] : [])]);
    expect(run.grounding).toMatchObject({ ungrounded: invented ? 1 : 0, urlsUngrounded: 0 });
    await expect(tab.getByText(invented ? 'Grounding: 2 of 3 locators from the recording.' : 'Grounding: 1 of 1 locator from the recording.')).toBeVisible();
    expect(Array.isArray(run.recordingGaps)).toBe(true); // AUTO-07 gaps known from the recording
    expect(run.files[0].content).toContain('TODO: The Stage picklist values were not recorded');
    await expect(tab.getByRole('heading', { name: `${fw === 'playwright' ? 'Playwright' : 'Selenium'} ${lang}: 1 file` })).toBeVisible();
    await expect(tab.locator('.file-name')).toHaveText(name);
    await expect(tab.getByText('The Stage picklist values were not recorded', { exact: true })).toBeVisible();
    // Appendix B.4 prompt for this pair; SEC-02 / decision 16: masked input only.
    const req = servers.groq.requests.at(-1);
    expect(req.messages[0].content).toContain(`writes ${fw === 'playwright' ? 'Playwright' : 'Selenium'} tests in ${lang}`);
    expect(req.messages[1].content).toContain('<EMAIL_1>');
    expect(req.messages[1].content).not.toContain('jane.doe@example.com');
    expect(req.response_format).toEqual({ type: 'json_object' });
  }

  // Decision 16: masked by default; "Original values" restores the email on this computer only.
  const last = await storage(sw, 'automation');
  expect(last.maskMap).toEqual([{ placeholder: '<EMAIL_1>', value: 'jane.doe@example.com' }]);
  await tab.getByLabel('Framework').selectOption('playwright');
  await tab.getByLabel('Language').selectOption('TypeScript');
  await generateFor(panel, sw, 'playwright', 'TypeScript');
  const code = tab.getByRole('region', { name: 'opportunity.spec.ts' }).locator('pre');
  await expect(code).toContainText("fill('<EMAIL_1>')");
  await tab.getByLabel('Original values (local only)').check();
  await expect(code).toContainText("fill('jane.doe@example.com')");
  await expect(tab.getByText('Showing original values.', { exact: false })).toBeVisible();

  // AUTO-10 downloads: native name, .txt, all files as .md (original values in this mode).
  const [dl] = await Promise.all([panel.waitForEvent('download'), tab.getByRole('button', { name: 'Download opportunity.spec.ts', exact: true }).click()]);
  expect(dl.suggestedFilename()).toBe('opportunity.spec.ts');
  expect(await readFile(await dl.path(), 'utf8')).toContain("fill('jane.doe@example.com')");
  const [txt] = await Promise.all([panel.waitForEvent('download'), tab.getByRole('button', { name: 'Download opportunity.spec.ts as .txt' }).click()]);
  expect(txt.suggestedFilename()).toBe('opportunity.spec.ts.txt');
  await tab.getByLabel('Masked values (default)').check();
  await expect(code).toContainText("fill('<EMAIL_1>')");
  const [md] = await Promise.all([panel.waitForEvent('download'), tab.getByRole('button', { name: 'All files as .md' }).click()]);
  expect(md.suggestedFilename()).toMatch(/^tracewright-automation-[a-z0-9-]+-\d{8}-\d{4}\.md$/);
  const mdText = await readFile(await md.path(), 'utf8');
  expect(mdText).toContain('## tests/opportunity.spec.ts');
  expect(mdText).toContain('```typescript\n');
  expect(mdText).toContain('## Gaps\n\n- The Stage picklist values were not recorded');
  expect(mdText).not.toContain('jane.doe@example.com');

  expect(consoleErrors).toEqual([]);
});

test('AUTO-02 decision 13 AUTO-09 a reference script is sent with deviations shown; truncated output offers the remaining cases', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  test.setTimeout(90_000);
  const { panel } = await recordAndGenerate(context, sw, extensionId, consoleErrors);
  const tab = panel.locator('#panel-automation');
  await panel.getByRole('tab', { name: /Results/ }).click();
  await panel.getByLabel('Select TC-001 for automation').check();
  await panel.getByLabel('Select TC-002 for automation').check();
  await panel.getByRole('tab', { name: 'Automation' }).click();

  // AUTO-05: the reference's own login needs a reference script.
  await expect(tab.getByLabel("The reference script's own login")).toBeDisabled();

  // AUTO-02: a reference saved per framework and language.
  const ref = "import { test } from '@playwright/test';\ntest('x', async ({ page }) => {\n  await page.locator('.save').first().click();\n});\n";
  await tab.getByLabel(/Reference script for Playwright TypeScript/).fill(ref);
  await expect.poll(async () => (await storage(sw, 'settings')).automation.references['playwright:TypeScript']).toBe(ref);
  await expect(tab.getByLabel("The reference script's own login")).toBeEnabled();
  await tab.getByLabel("The reference script's own login").check();
  await expect.poll(async () => (await storage(sw, 'settings')).automation.loginStrategy).toBe('reference');
  await tab.getByLabel('Language').selectOption('Python');
  await expect(tab.getByLabel(/Reference script for Playwright Python/)).toHaveValue('');
  await tab.getByLabel('Language').selectOption('TypeScript');
  await expect(tab.getByLabel(/Reference script for Playwright TypeScript/)).toHaveValue(ref);

  const run = await generateFor(panel, sw, 'playwright', 'TypeScript');
  const req = servers.groq.requests.at(-1);
  expect(req.messages[1].content).toContain(`<<<REFERENCE\n${ref.trim()}\nREFERENCE>>>`);
  expect(req.messages[0].content).toContain('the locator rules below always win');
  expect(req.messages[0].content).toContain("keep the reference script's existing authentication");
  expect(run.followsReference).toBe(true);
  expect(run.deviations).toEqual(['The reference uses .first(); the script filters on visibility instead.']);
  await expect(tab.getByRole('heading', { name: 'Deviations from reference' })).toBeVisible();
  await expect(tab.getByText('The reference uses .first(); the script filters on visibility instead.')).toBeVisible();

  // Without a reference the stored choice is kept, but the frontdoor login is used (AUTO-05).
  await tab.getByRole('button', { name: 'Clear reference' }).click();
  await expect(tab.getByText('No reference script for this language: the frontdoor login (SF_FRONTDOOR_URL) is used instead.')).toBeVisible();
  await tab.getByLabel(/Frontdoor URL/).check();
  await expect(tab.getByLabel("The reference script's own login")).toBeDisabled();

  // AUTO-09: a truncated answer keeps TC-001 and offers TC-002; the follow-up is merged into the same run.
  await mockNext(['truncated']);
  const cut = await generateFor(panel, sw, 'playwright', 'TypeScript');
  expect(cut.truncated).toBe(true);
  expect(cut.files).toHaveLength(1);
  expect(cut.missingCases).toEqual(['TC-002']);
  await expect(tab.getByText('No script for TC-002. The answer was cut off at the output limit.')).toBeVisible();
  await tab.getByRole('button', { name: 'Generate the remaining cases (1)' }).click();
  const merged = await waitForStorage(sw, 'automation', (a) => a && a.continuations === 1, 20_000);
  expect(merged.id).toBe(cut.id);
  expect(merged.caseIds).toEqual(['TC-001', 'TC-002']);
  expect(merged.files.map((f) => f.name)).toEqual(['opportunity.spec.ts', 'opportunity-2.spec.ts']);
  expect(merged.missingCases).toEqual([]);
  expect(servers.groq.requests.at(-1).messages[1].content).toContain('tests for TC-002 as one JSON object');
  await expect(tab.getByRole('heading', { name: 'Playwright TypeScript: 2 files' })).toBeVisible();
  await expect(tab.getByText(/No script for/)).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});

test('decision 17 AUTO-05 GEN-01 recorded login steps are marked on the Record tab and never sent; cases start authenticated', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  await mockReset();
  const { page, tabId } = await openFixture(context, sw, '/login');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await useMockGroq(panel, sw);
  await panel.getByRole('tab', { name: /Record/ }).click();
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByLabel('Username').fill('qa.fixture.user');
  await page.getByLabel('Username').press('Tab');
  // Decision 159: a snapshot met the login page while the username was in it. Taken on purpose, so it does not depend on
  // timing: the recording keeps it, no request uses it.
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'rec:snapshot' }));
  await waitForStorage(sw, 'recording', (r) => r.snapshots.some((s) => new URL(s.url).pathname === '/login' && s.fields.some((f) => f.value === 'qa.fixture.user')));
  await page.getByLabel('Password').fill('not-a-real-secret');
  await page.getByLabel('Password').press('Tab');
  await page.getByRole('button', { name: 'Log In' }).click();
  await page.waitForURL('**/lightning/o/Opportunity/new');
  await page.getByLabel('Opportunity Name').fill('Mock Opp');
  await page.getByLabel('Opportunity Name').press('Tab');
  await page.getByTestId('save-opportunity').click();
  // The Save click on the Lightning-like page (after the sign-in navigation).
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click' && String(e.url).includes('/lightning/')));
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  expect(rec.events.some((e) => e.type === 'change' && e.value === 'qa.fixture.user')).toBe(true);

  // Record tab: the login steps are shown, tagged, and do not count toward the 300-step limit.
  const loginTags = panel.locator('#panel-record .tag', { hasText: 'login, not sent' });
  await expect.poll(() => loginTags.count()).toBeGreaterThanOrEqual(3);

  // Generate: no login step or typed username reaches the model; the precondition does.
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await panel.getByLabel(/Max cases/).fill('5');
  await panel.getByLabel(/Max cases/).blur();
  await expect(panel.getByText(/recorded login step\(s\) will not be sent; every case starts authenticated/)).toBeVisible();
  await clickGenerate(panel, sw);
  const results = await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 5, 20_000);
  const sent = servers.groq.requests.at(-1).messages[1].content;
  expect(sent).not.toContain('qa.fixture.user');
  expect(sent).not.toContain('Username');
  expect(sent).toContain('User is authenticated using the configured login method.');
  expect(sent).toMatch(/login steps removed/);
  expect(results.warnings.join(' ')).toMatch(/recorded login step\(s\) were not sent/);

  // Automation: the same steps are removed (one rule for the whole product).
  await panel.getByLabel('Select TC-001 for automation').check();
  await panel.getByRole('tab', { name: 'Automation' }).click();
  await generateFor(panel, sw, 'playwright', 'TypeScript');
  const script = servers.groq.requests.at(-1).messages[1].content;
  expect(script).not.toContain('qa.fixture.user');
  expect(script).toMatch(/login step\(s\) removed/);

  expect(consoleErrors).toEqual([]);
});
