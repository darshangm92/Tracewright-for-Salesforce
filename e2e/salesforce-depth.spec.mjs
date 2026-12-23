// Phase 3 end-to-end: step editor (REC-07), recordings library (REC-08) and recording exports (EXP-10).
import { readFileSync } from 'node:fs';
import { test, expect, openFixture, openPanel, storage, waitForStorage, startRecording, stopRecording, MOCK_BASE, mockReset, clickGenerate } from './fixtures.mjs';

/** Record a short flow on the new-opportunity fixture: name, email, password. */
async function recordShortFlow(context, sw, extensionId, consoleErrors) {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  page.on('pageerror', (e) => consoleErrors.push(`page: ${e.message}`));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Acme - 200 Widgets');
  await page.getByLabel('Opportunity Name').press('Tab');
  await page.getByLabel('Contact Email').fill('jane.doe@example.com');
  await page.getByLabel('Contact Email').press('Tab');
  await page.getByLabel('Partner Portal Password').fill('S3cret!pass');
  await page.getByLabel('Partner Portal Password').press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'change').length === 3);
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  return { page, panel, rec };
}

const steps = (panel) => panel.getByRole('list', { name: 'Recorded steps' });
const stepItem = (panel, n) => steps(panel).locator(':scope > li').nth(n - 1);

test('REC-07 step editor: edit value, comment, ignore, reorder by keyboard and drag, note, delete, undo', async ({ context, sw, extensionId, consoleErrors }) => {
  const { panel, rec } = await recordShortFlow(context, sw, extensionId, consoleErrors);
  const names = () => storage(sw, 'recording').then((r) => r.events.map((e) => e.type + ':' + (e.value || e.text || '')));
  expect(rec.events.filter((e) => e.type === 'change')).toHaveLength(3);
  const changeIdx = rec.events.findIndex((e) => e.type === 'change') + 1;

  // Edit the value of the first change step.
  await stepItem(panel, changeIdx).getByRole('button', { name: `Edit step ${changeIdx}` }).click();
  const editor = panel.getByRole('group', { name: `Edit step ${changeIdx}` });
  await editor.getByLabel('Value').fill('Globex - 50 Widgets');
  await editor.getByRole('button', { name: 'Save value' }).click();
  await waitForStorage(sw, 'recording', (r) => r.events[changeIdx - 1].value === 'Globex - 50 Widgets' && r.events[changeIdx - 1].edited);
  await expect(stepItem(panel, changeIdx).getByText('edited', { exact: true })).toBeVisible();

  // Comment and ignore.
  await editor.getByLabel('Comment for the generator').fill('this should fail when the name is empty');
  await editor.getByRole('button', { name: 'Save comment' }).click();
  await expect(stepItem(panel, changeIdx).getByText('Comment: this should fail when the name is empty')).toBeVisible();
  await editor.getByLabel('Ignore for generation').check();
  await waitForStorage(sw, 'recording', (r) => r.events[changeIdx - 1].ignored === true);
  await expect(stepItem(panel, changeIdx).getByText('ignored, not sent')).toBeVisible();

  // Undo restores the state before the last edit (one level).
  await panel.getByRole('button', { name: /^Undo: Ignore step/ }).click();
  await waitForStorage(sw, 'recording', (r) => !r.events[changeIdx - 1].ignored && r.events[changeIdx - 1].comment);
  await expect(panel.getByRole('button', { name: /^Undo/ })).toHaveCount(0);

  // Masked step: the value cannot be edited.
  const pwIdx = (await storage(sw, 'recording')).events.findIndex((e) => e.masked) + 1;
  await stepItem(panel, pwIdx).getByRole('button', { name: `Edit step ${pwIdx}` }).click();
  await expect(panel.getByText('This value was masked when it was recorded')).toBeVisible();
  await expect(panel.getByRole('group', { name: `Edit step ${pwIdx}` }).getByLabel('Value')).toHaveCount(0);

  // Keyboard reorder: Alt+ArrowUp on the Edit button moves the step up and keeps focus on it.
  const before = await names();
  await panel.getByRole('button', { name: `Close editor for step ${pwIdx}` }).press('Alt+ArrowUp');
  await waitForStorage(sw, 'recording', (r) => r.events[pwIdx - 2].masked);
  const after = await names();
  expect(after[pwIdx - 2]).toBe(before[pwIdx - 1]);
  await expect(panel.locator('.step-edit-btn:focus')).toHaveCount(1);

  // Drag to reorder: the last step onto the second (editor closed, so the list fits without scrolling mid-drag).
  await panel.getByRole('button', { name: /^Close editor for step/ }).click();
  const total = after.length;
  await stepItem(panel, total).dragTo(stepItem(panel, 2));
  await waitForStorage(sw, 'recording', (r) => r.events[1].type + ':' + (r.events[1].value || r.events[1].text || '') === after[total - 1]);

  // Insert a note after step 1, then delete it.
  await stepItem(panel, 1).getByRole('button', { name: 'Edit step 1' }).click();
  await panel.getByRole('group', { name: 'Edit step 1' }).getByLabel('New note after this step').fill('Check the approval email by hand');
  await panel.getByRole('group', { name: 'Edit step 1' }).getByRole('button', { name: 'Add note' }).click();
  await waitForStorage(sw, 'recording', (r) => r.events[1].type === 'note' && r.events[1].text === 'Check the approval email by hand');
  await expect(stepItem(panel, 2).getByText('Note: Check the approval email by hand')).toBeVisible();
  await panel.getByRole('group', { name: 'Edit step 2' }).getByRole('button', { name: 'Delete step' }).click();
  await waitForStorage(sw, 'recording', (r) => !r.events.some((e) => e.type === 'note'));
  expect(consoleErrors).toEqual([]);
});

test('REC-08 EXP-10 library: save, export masked .json and .md, duplicate, combine, open, import, delete', async ({ context, sw, extensionId, consoleErrors }) => {
  const { panel } = await recordShortFlow(context, sw, extensionId, consoleErrors);
  await panel.locator('#library summary').click();
  const lib = panel.locator('#library');
  // Decision 57: a rebuild of the drawer while the user types (the list arriving, a settings change) keeps the focus
  // and every typed character. Wait for the list first, then force two rebuilds mid-typing.
  await expect(lib.getByRole('heading', { name: /Saved recordings/ })).toBeVisible();
  await lib.getByLabel('Name', { exact: true }).click();
  await panel.keyboard.type('New ');
  const flipMasked = async (expected) => {
    await sw.evaluate(async () => {
      const settings = (await chrome.storage.local.get('settings')).settings || {};
      const cur = settings.results ? settings.results.keepMaskedInExports !== false : true;
      settings.results = { ...(settings.results || {}), keepMaskedInExports: !cur };
      await chrome.storage.local.set({ settings });
    });
    await expect(lib.getByText(expected)).toBeVisible();
  };
  await flipMasked(/^Exports hold original values/);
  await panel.keyboard.type('opp');
  await flipMasked(/^Exports are masked/);
  await panel.keyboard.type('ortunity');
  await expect(lib.getByLabel('Name', { exact: true })).toHaveValue('New opportunity');
  await expect(lib.getByLabel('Name', { exact: true })).toBeFocused();
  await lib.getByLabel('Tags').fill('smoke, opportunity');
  await lib.getByRole('button', { name: 'Save to library' }).click();
  await expect(lib.getByText('Saved "New opportunity" to the library.')).toBeVisible();
  await expect(lib.getByText('Saved in the library.')).toBeVisible();
  const saved = await storage(sw, 'recording');
  expect(saved.libraryId).toBeTruthy();
  expect(saved.name).toBe('New opportunity');

  // EXP-10 / decision 22: exports are masked by default and say so.
  const [jsonDl] = await Promise.all([panel.waitForEvent('download'), lib.getByRole('button', { name: 'Export .json' }).first().click()]);
  expect(jsonDl.suggestedFilename()).toMatch(/^tracewright-recording-[a-z0-9-]+-\d{8}-\d{4}\.json$/);
  const jsonText = readFileSync(await jsonDl.path(), 'utf8');
  const file = JSON.parse(jsonText);
  expect(file.format).toBe('tracewright-recording');
  expect(file.valuesMasked).toBe(true);
  expect(jsonText).not.toContain('jane.doe@example.com');
  expect(jsonText).not.toContain('S3cret!pass');
  expect(jsonText).toContain('<EMAIL_1>');
  const [mdDl] = await Promise.all([panel.waitForEvent('download'), lib.getByRole('button', { name: 'Export .md' }).first().click()]);
  const md = readFileSync(await mdDl.path(), 'utf8');
  expect(md).toContain('# Recording: New opportunity');
  expect(md).toContain('Values: masked');
  expect(md).not.toContain('jane.doe@example.com');

  // Duplicate, then combine the two.
  await lib.getByRole('button', { name: 'Duplicate New opportunity' }).click();
  await expect(lib.getByRole('list', { name: 'Saved recordings' }).getByText('New opportunity (copy)', { exact: true })).toBeVisible();
  await lib.getByText('Combine two recordings').click();
  await lib.getByRole('button', { name: 'Combine', exact: true }).click();
  await expect(lib.getByText(/^Combined into ".+ \+ .+"/)).toBeVisible();
  await expect(lib.getByRole('list', { name: 'Saved recordings' }).locator(':scope > li')).toHaveCount(3);

  // Open the combined recording: it becomes the current one (no confirmation, the current one is saved).
  const steps = saved.events.length;
  await lib.getByRole('button', { name: /^Open .+ \+ / }).click();
  await waitForStorage(sw, 'recording', (r) => r.events.length === steps * 2 && / \+ /.test(r.name));

  // Edit the opened recording, then open another: a confirmation appears.
  await panel.getByRole('button', { name: 'Edit step 1', exact: true }).click();
  await panel.getByRole('group', { name: 'Edit step 1' }).getByRole('button', { name: 'Delete step' }).click();
  await waitForStorage(sw, 'recording', (r) => r.events.length === steps * 2 - 1);
  await lib.getByRole('button', { name: 'Open New opportunity', exact: true }).click();
  await expect(panel.getByRole('dialog', { name: 'Replace the current recording?' })).toBeVisible();
  await panel.getByRole('dialog').getByRole('button', { name: 'Open' }).click();
  await waitForStorage(sw, 'recording', (r) => r.name === 'New opportunity' && r.events.length === steps);

  // Import the masked .json. Owner decision 64: it is added to the library and opened as the current recording.
  const before = await storage(sw, 'recording');
  await lib.getByLabel('Recording file (.json)').setInputFiles(await jsonDl.path());
  await expect(lib.getByText(/Imported and opened ".+" \(its values are masked\)/)).toBeVisible();
  await expect(lib.getByRole('list', { name: 'Saved recordings' }).locator(':scope > li')).toHaveCount(4);
  await waitForStorage(sw, 'recording', (r) => r.libraryId && r.libraryId !== before.libraryId && r.events.length === steps);
  await expect(panel.locator('#steps-title')).toBeFocused();

  // Delete with confirmation.
  await lib.getByRole('button', { name: 'Delete New opportunity (copy)', exact: true }).click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(lib.getByRole('list', { name: 'Saved recordings' }).locator(':scope > li')).toHaveCount(3);
  expect(consoleErrors).toEqual([]);
});

/** LLM-12 developer base URL pointing at the mock, and a fake key (the mock accepts any gsk_ key). */
async function useMockGroq(panel, sw) {
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
}

const DESCRIBE = {
  status: 0,
  result: {
    name: 'Opportunity', label: 'Opportunity',
    fields: [
      { name: 'Name', label: 'Opportunity Name', type: 'string', length: 120, nillable: false, createable: true, updateable: true, defaultedOnCreate: false },
      { name: 'Amount', label: 'Amount', type: 'currency', precision: 18, scale: 2, nillable: true, createable: true, updateable: true },
      { name: 'StageName', label: 'Stage', type: 'picklist', nillable: false, createable: true, updateable: true, defaultedOnCreate: false,
        picklistValues: [{ value: 'Prospecting', label: 'Prospecting', active: true }, { value: 'Qualification', label: 'Qualification', active: true }] },
      { name: 'Other__c', label: 'Other', type: 'string', length: 10, nillable: true, createable: true, updateable: true },
    ],
  },
};

test('GEN-10 SF-08 SF-10 EXP-05 EXP-06 story, running user and metadata reach the prompt; RTM, uncovered run, Gherkin and RTM exports', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  await mockReset();
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await useMockGroq(panel, sw);
  await panel.getByRole('tab', { name: /Record/ }).click();
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Mock Opp');
  await page.getByLabel('Opportunity Name').press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change'));
  await panel.bringToFront();
  await stopRecording(panel, sw);
  await waitForStorage(sw, 'recording', (r) => r.snapshots.length > 0);

  // GEN-10 / SF-10 on the Context tab: saved with the recording (decision 21).
  await panel.getByRole('tab', { name: 'Context' }).click();
  await panel.getByLabel('Story and criteria').fill('As a sales rep I want to create opportunities.\nAC1: Required fields are enforced\nGiven a new opportunity\nWhen I save\nThen the stage is saved');
  await expect(panel.getByText('2 criteria found.')).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Parsed acceptance criteria' }).getByText('Given a new opportunity When I save Then the stage is saved')).toBeVisible();
  await panel.getByLabel('Profile').fill('Sales User');
  await waitForStorage(sw, 'recording', (r) => r.story.text.includes('AC1') && r.runningUser.profile === 'Sales User');

  // SF-08 import, then select one optional field (decision 23).
  await panel.getByLabel('Describe output (JSON)').fill(JSON.stringify(DESCRIBE));
  await panel.getByRole('button', { name: 'Import pasted JSON' }).click();
  // Scoped to the tab: the hidden #announcer repeats the message 30 ms later (the owner's private build notes, "Hidden announcer in E2E").
  await expect(panel.getByRole('tabpanel', { name: 'Context' }).getByText('Imported Opportunity (Opportunity): 4 fields.')).toBeVisible();
  const entry = panel.locator('details.meta-entry');
  // Decision 27: Name was typed in (observed), Stage is required; Amount is only shown on the page, so it is not sent.
  await expect(entry.locator('summary')).toHaveText('Opportunity (Opportunity): 2 of 4 fields sent');
  await entry.locator('summary').click();
  await expect(entry.getByLabel('Send Opportunity Name (Name)')).toBeDisabled();
  await entry.getByLabel('Send Other (Other__c)').check();
  await expect(panel.locator('details.meta-entry summary')).toHaveText('Opportunity (Opportunity): 3 of 4 fields sent');
  await expect(panel.locator('input[data-field="Other__c"]')).toBeFocused();

  // Generate: the estimate names the criteria and metadata; the prompt carries them.
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await panel.getByLabel(/Max cases/).fill('5');
  await panel.getByLabel(/Max cases/).blur();
  await expect(panel.getByText(/2 acceptance criteria\. Field metadata: Opportunity 3 of 4 fields\./)).toBeVisible();
  await clickGenerate(panel, sw);
  await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 5);
  const sent = servers.groq.requests.at(-1);
  expect(sent.messages[0].content).toContain('"acceptanceCriteria" lists the ids');
  expect(sent.messages[1].content).toContain('- AC-1: Required fields are enforced');
  expect(sent.messages[1].content).toContain('- Profile: Sales User');
  expect(sent.messages[1].content).toContain('- Opportunity Name (Name, string 120): required on create; boundaries: 120 characters (maximum); 121 characters');
  expect(sent.messages[1].content).toContain('Other__c');
  expect(sent.messages[1].content).not.toContain('Amount (Amount'); // decision 27: shown, not touched

  // GEN-10 RTM view: AC-2 uncovered, then the uncovered run appends TC-006.
  await panel.getByRole('tab', { name: /Results/ }).click();
  const rtm = panel.locator('#rtm-section');
  await expect(rtm.getByText('1 of 2 criteria covered.')).toBeVisible();
  await expect(rtm.getByRole('row', { name: /AC-2/ }).getByText('Not covered')).toBeVisible();
  await expect(rtm.getByRole('cell', { name: 'AC-1 covered by TC-001' })).toHaveText('✓');
  await rtm.getByRole('button', { name: 'Generate cases for uncovered criteria (1)' }).click();
  const after = await waitForStorage(sw, 'results', (r) => r.testCases.length === 6);
  expect(after.testCases[5]).toMatchObject({ id: 'TC-006', acceptanceCriteria: ['AC-2'] });
  expect(servers.groq.requests.at(-1).messages[0].content).toContain('IDs are consecutive: TC-006 to TC-006');
  expect(servers.groq.requests.at(-1).messages[1].content).toContain('## Cases that already exist (do not repeat these)');
  await expect(rtm.getByText('2 of 2 criteria covered.')).toBeVisible();
  await expect(rtm.getByText(/Added 1 case\(s\) for uncovered criteria\. Every criterion is now covered\./)).toBeVisible();

  // EXP-05 one .feature per module (decision 24) and EXP-06 RTM CSV.
  const [feat] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'Download Gherkin' }).click()]);
  expect(feat.suggestedFilename()).toBe('opportunities.feature');
  const featText = readFileSync(await feat.path(), 'utf8');
  expect(featText).toMatch(/^Feature: Opportunities\n/);
  expect(featText).toContain('@TC-001 @High @Functional @AC-1');
  const [rtmDl] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'RTM CSV' }).click()]);
  expect(rtmDl.suggestedFilename()).toMatch(/^tracewright-rtm-opportunity-\d{8}-\d{4}\.csv$/);
  const csv = readFileSync(await rtmDl.path(), 'utf8');
  expect(csv).toContain('"AC-2","Given a new opportunity When I save Then the stage is saved","Covered","TC-006"');
  expect(consoleErrors).toEqual([]);
});

test('TOOL-04 decision 26 pack editor: edit, reset, add custom, export without the clause, import with confirmation', async ({ context, sw, extensionId, consoleErrors }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Tools' }).click();
  const tools = panel.getByRole('tabpanel', { name: 'Tools' });
  await expect(tools.locator('#evidence-clause')).toHaveText(/^Only generate tests for functionality that is visible, executed, or clearly evidenced in the recording\./);

  // Edit a built-in pack; the clause is not in the editable text.
  await tools.locator('details[data-pack="sales-cloud"] summary').click();
  const area = tools.getByLabel('Focus areas for Sales Cloud');
  await expect(area).not.toHaveValue(/Only generate tests/);
  await area.fill('Sales Cloud focus areas.\nFocus on:\n- territory assignment');
  await tools.locator('details[data-pack="sales-cloud"]').getByRole('button', { name: 'Save pack' }).click();
  await expect(tools.getByText('Saved "Sales Cloud".')).toBeVisible();
  await expect.poll(async () => (await storage(sw, 'settings')).packs.overrides['sales-cloud'].text).toBe('Sales Cloud focus areas.\nFocus on:\n- territory assignment');
  await expect(tools.locator('details[data-pack="sales-cloud"] summary')).toHaveText('Sales Cloud (edited)');
  await tools.locator('details[data-pack="sales-cloud"]').getByRole('button', { name: 'Reset to default' }).click();
  await expect.poll(async () => (await storage(sw, 'settings')).packs.overrides['sales-cloud']).toBeUndefined();

  // Add a custom pack, then export all packs.
  await tools.getByLabel('Pack name').fill('Discount approvals');
  await tools.getByLabel('Focus areas', { exact: true }).fill('Discount approval focus areas.\nFocus on:\n- approval above 50%');
  await tools.getByRole('button', { name: 'Add pack' }).click();
  await expect(tools.getByText('Added "Discount approvals". Select it on the Context tab.')).toBeVisible();
  const [dl] = await Promise.all([panel.waitForEvent('download'), tools.getByRole('button', { name: 'Export all packs (.md)' }).click()]);
  const md = readFileSync(await dl.path(), 'utf8');
  expect(md).toContain('## Discount approvals\n\nDiscount approval focus areas.');
  expect(md).not.toContain('Only generate tests for functionality');

  // Import: a new pack is added; an existing name asks first.
  const file = `## Discount approvals\nChanged by import.\n\n## Partner pricing\nPartner pricing focus areas.\n`;
  await tools.getByLabel('Import packs (.md)').setInputFiles({ name: 'packs.md', mimeType: 'text/markdown', buffer: Buffer.from(file) });
  await expect(panel.getByRole('dialog', { name: 'Replace this pack?' })).toBeVisible();
  await panel.getByRole('dialog').getByRole('button', { name: 'Replace' }).click();
  await expect(tools.getByText('Imported 1 new pack, replaced 1.')).toBeVisible();
  const custom = (await storage(sw, 'settings')).packs.custom;
  expect(custom.map((c) => [c.name, c.body])).toEqual([['Discount approvals', 'Changed by import.'], ['Partner pricing', 'Partner pricing focus areas.']]);

  // The custom pack can be selected on the Context tab (it is listed with the built-in ones).
  await panel.getByRole('tab', { name: 'Context' }).click();
  await panel.getByRole('button', { name: 'Partner pricing' }).click();
  await expect.poll(async () => (await storage(sw, 'settings')).packs.selected).toContain(custom[1].id);
  expect(consoleErrors).toEqual([]);
});
