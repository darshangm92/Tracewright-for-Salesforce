// Release 7.1 end to end (SPEC section 18, owner decisions 58 to 64): UX-01 ready line, UX-02 getting-started card,
// UX-03 tab indicators and Next step, UX-04 key pill and "Key rejected", UX-05 recording options at 360 x 640, UX-06
// empty state with the library. With TW_SCREENSHOTS=1 the 360 px screenshots for the owner's private Phase 7 report are saved.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect, openFixture, openPanel, storage, waitForStorage, startRecording, stopRecording, MOCK_BASE, mockReset, mockNext, clickGenerate } from './fixtures.mjs';

const SHOTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'screenshots', 'release-7-1');
async function shot(page, name) {
  if (!process.env.TW_SCREENSHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

const recordTab = (panel) => panel.getByRole('tabpanel', { name: 'Record' });
const card = (panel) => panel.getByRole('region', { name: 'Get started' });
const stepRow = (panel, n) => card(panel).locator('li').nth(n - 1);

/** UX-01: no visible bordered section without content, in any tab shown. */
async function emptySections(panel) {
  return panel.evaluate(() => [...document.querySelectorAll('.section')].filter((e) => e.offsetParent !== null && !e.children.length && !e.textContent.trim()).length);
}

/** Record three edits on the new-opportunity fixture (three steps or more), then stop. */
async function recordThree(page, panel, sw) {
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
  return stopRecording(panel, sw);
}

async function devMock(panel, sw, key) {
  await mockReset();
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
  await panel.getByLabel('API key', { exact: true }).fill(key);
  await panel.getByRole('button', { name: 'Save key' }).click();
}

test('UX-01 UX-02 UX-04 decisions 58 to 62 first run: ready line, getting-started card with durable ticks, key pill and Key rejected', async ({ context, sw, extensionId, consoleErrors }) => {
  // One model call per generation, so a queued mock answer decides the whole run.
  await sw.evaluate(async () => chrome.storage.local.set({ settings: { generation: { batchSize: 25 } } }));
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.setViewportSize({ width: 360, height: 640 });

  // UX-01 / decision 58: the approved local fixture reads "Ready · Local test page"; no empty band anywhere.
  await expect(recordTab(panel).locator('#ready-line')).toHaveText('Ready · Local test page');
  await expect(recordTab(panel)).toContainText('Steps appear below as you work.');
  expect(await emptySections(panel)).toBe(0);

  // UX-02: a fresh profile shows the card; decisions 59 and 65: only the API key and local model paths.
  await expect(card(panel)).toBeVisible();
  await expect(card(panel)).toContainText('0 of 4 done');
  await expect(stepRow(panel, 3)).toContainText('Recording works without a key. To generate, add a key for Groq (free tier), Anthropic (Claude), OpenAI, Google Gemini or OpenRouter, or use a model on this computer (Ollama, no key).');
  await expect(card(panel)).not.toContainText(/paste|keyless/i);
  // Decision 63: the open card causes no horizontal scrolling at 360 px.
  expect(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await shot(panel, 'record-first-run');

  // UX-04 / decision 65: no key reads "Add API key", neutral (not red).
  const pill = panel.locator('#key-pill');
  await expect(pill).toHaveText('Add API key');
  await expect(pill).toHaveClass(/pill-neutral/);

  // The card's step 3 button goes to Settings > API keys, focused on the provider choice (decision 65).
  await stepRow(panel, 3).getByRole('button', { name: 'Add an API key' }).click();
  await expect(panel.getByRole('tab', { name: /^Settings/ })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByLabel('Provider', { exact: true })).toBeFocused();
  await expect(panel.getByLabel('Provider', { exact: true })).toHaveValue('groq');

  // Decision 62: Groq answers 401 to Test key, so the background marks the saved key rejected (red).
  await devMock(panel, sw, 'not_a_groq_key_0001');
  await expect(pill).toHaveText('Groq key: saved');
  await panel.getByRole('button', { name: 'Test key' }).click();
  await expect(pill).toHaveText('Key rejected');
  await expect(pill).toHaveClass(/pill-error/);
  await expect(panel.getByRole('tabpanel', { name: 'Settings' })).toContainText('Groq rejected this key the last time it was used.');
  const ks = await storage(sw, 'keyState');
  expect(Object.keys(ks).sort()).toEqual(['rejected', 'version']); // no key material, no response content
  await shot(panel, 'pill-key-rejected');
  // Saving a new key clears it.
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(pill).toHaveText('Groq key: saved');
  await expect(pill).toHaveClass(/pill-ok/);

  // Step 3 is ticked (and stored as a milestone).
  await panel.getByRole('tab', { name: /^Record/ }).click();
  await expect(stepRow(panel, 3)).toContainText('(done)');
  await waitForStorage(sw, 'milestones', (m) => m && m.done && m.done.provider);

  // Step 2: a stopped recording with at least 3 steps.
  await expect(stepRow(panel, 2)).toContainText('(to do)');
  await recordThree(page, panel, sw);
  await expect(stepRow(panel, 2)).toContainText('(done)');

  // Step 4: a successful generation (mock Groq).
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await clickGenerate(panel, sw);
  await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length > 0, 30_000);
  await waitForStorage(sw, 'milestones', (m) => m.done.generated);
  // UX-03 on Results (a tab that rebuilds its panel): the count and "Generate scripts" as the last element.
  const cases = (await storage(sw, 'results')).testCases.length;
  await expect(panel.getByRole('tab', { name: `Results, ${cases} cases` })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('#panel-results > :last-child')).toHaveId('next-results');
  await panel.locator('#next-results').getByRole('button', { name: 'Generate scripts' }).click();
  await expect(panel.locator('#panel-automation')).toBeFocused();
  await panel.getByRole('tab', { name: /^Record/ }).click();
  await expect(card(panel)).toContainText('3 of 4 done');

  // Decision 62: a rate limit or server error never marks the key rejected; a 401 from a generation does.
  await mockNext(['serverError', 'serverError']);
  await panel.getByRole('tab', { name: 'Generate' }).click();
  let prev = (await storage(sw, 'job')).id;
  await clickGenerate(panel, sw);
  await waitForStorage(sw, 'job', (j) => j && j.id !== prev && j.status === 'failed', 30_000);
  expect((await storage(sw, 'keyState')).rejected).toBe(false);
  await expect(pill).toHaveText('Groq key: saved');
  await mockNext(['unauthorized']);
  prev = (await storage(sw, 'job')).id;
  await clickGenerate(panel, sw);
  await waitForStorage(sw, 'job', (j) => j && j.id !== prev && j.status === 'failed' && /rejected the API key/.test(j.error), 30_000);
  await expect(pill).toHaveText('Key rejected');
  // A later authenticated request with the same key that succeeds clears it.
  await panel.getByRole('tab', { name: /^Settings/ }).click();
  await panel.getByRole('button', { name: 'Test key' }).click();
  await expect(pill).toHaveText('Groq key: saved');

  // Decision 60: clearing the recording does not untick step 2.
  await panel.getByRole('tab', { name: /^Record/ }).click();
  await recordTab(panel).getByRole('button', { name: 'Clear recording' }).click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Clear' }).click();
  await waitForStorage(sw, 'recording', (r) => !r || !r.events.length);
  await expect(stepRow(panel, 2)).toContainText('(done)');

  // Dismiss persists across panel reloads; Settings > Help > Show getting started brings it back, ticks kept.
  await card(panel).getByRole('button', { name: 'Dismiss getting started' }).click();
  await expect(card(panel)).toHaveCount(0);
  await panel.reload();
  await expect(panel.getByRole('tab', { name: /^Record/ })).toBeVisible();
  await expect(recordTab(panel).locator('#ready-line')).toBeVisible();
  await expect(card(panel)).toHaveCount(0);
  await panel.getByRole('tab', { name: /^Settings/ }).click();
  await panel.getByRole('button', { name: 'Show getting started' }).click();
  await expect(card(panel)).toBeVisible();
  await expect(panel.locator('#getting-started-title')).toBeFocused();
  await expect(card(panel)).toContainText('3 of 4 done');
  expect(consoleErrors).toEqual([]);
});

test('UX-01 UX-02 decisions 58 and 60 other sites are never ready; an existing user does not get the card', async ({ context, sw, extensionId, consoleErrors }) => {
  // An existing user: a recording from before this version, and no milestones record yet. (The worker creates the
  // record at start; wait for that, then remove it, so the panel's request creates it from this evidence.)
  await waitForStorage(sw, 'milestones', (x) => !!x);
  await sw.evaluate(async () => {
    await chrome.storage.local.remove('milestones');
    await chrome.storage.local.set({ recording: { id: 'old', active: false, startedAt: 1, stoppedAt: 2, org: { host: 'localhost', orgType: 'Not Salesforce' }, events: [{ id: 'a', type: 'click' }, { id: 'b', type: 'click' }], snapshots: [], warnings: [], story: { text: '' } } });
  });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4320/not-a-fixture');
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.startsWith('http://127.0.0.1:4320/')).id);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await expect(recordTab(panel)).toContainText('This page is not on a Salesforce host.');
  await expect(recordTab(panel).locator('#ready-line')).toHaveCount(0);
  expect(await emptySections(panel)).toBe(0);
  const m = await waitForStorage(sw, 'milestones', (x) => !!x);
  expect(m.existingUser).toBe(true);
  expect(m.done).toEqual({}); // nothing fabricated
  await expect(card(panel)).toHaveCount(0);
  // UX-03: counts and states for every flow tab are in the accessible name.
  await expect(panel.getByRole('tab', { name: 'Record, 2 steps' })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Context, no user story or field metadata yet' })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Automation, no scripts yet' })).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('UX-03 decision 61 counts update live while recording; Record to Generate through Next step only', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Acme');
  await page.getByLabel('Opportunity Name').press('Tab');
  // Decision 118: the Tab key is recorded as two steps, the change and then the keydown. Count after the later one.
  const keys = (n) => (r) => r.events.filter((e) => e.type === 'keydown').length === n;
  const n1 = (await waitForStorage(sw, 'recording', keys(1))).events.length;
  await expect(panel.getByRole('tab', { name: `Record, ${n1} step${n1 === 1 ? '' : 's'}` })).toBeVisible();
  await expect(panel.locator('#count-record')).toHaveText(String(n1));
  await page.getByLabel('Contact Email').fill('jane.doe@example.com');
  await page.getByLabel('Contact Email').press('Tab');
  const n2 = (await waitForStorage(sw, 'recording', keys(2))).events.length;
  expect(n2).toBeGreaterThan(n1);
  await expect(panel.locator('#count-record')).toHaveText(String(n2));
  await expect(panel.getByRole('tab', { name: `Record, ${n2} steps` })).toBeVisible();
  await panel.bringToFront();
  // No Next step while recording.
  await expect(panel.locator('#next-record')).toBeHidden();
  await stopRecording(panel, sw);

  // Next step only: Record > Context > Generate; each moves focus to the target tab panel.
  const next = panel.locator('#next-record');
  await expect(next.getByRole('button')).toHaveText(['Check context', 'Generate now']);
  await expect(next.getByRole('button', { name: 'Check context' })).toHaveClass(/btn-primary/);
  await next.getByRole('button', { name: 'Check context' }).click();
  await expect(panel.getByRole('tab', { name: /^Context/ })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('#panel-context')).toBeFocused();
  await panel.locator('#next-context').getByRole('button', { name: 'Go to Generate' }).click();
  await expect(panel.getByRole('tab', { name: 'Generate' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('#panel-generate')).toBeFocused();
  await expect(panel.getByRole('button', { name: 'Generate test cases' })).toBeVisible();
  // The Context state: a user story marks it complete.
  await sw.evaluate(async () => { const { recording } = await chrome.storage.local.get('recording'); await chrome.storage.local.set({ recording: { ...recording, story: { text: 'As a sales rep I create an opportunity.' } } }); });
  await expect(panel.getByRole('tab', { name: 'Context, user story added' })).toBeVisible();
  await expect(panel.locator('#count-context')).toHaveText('✓');
  expect(consoleErrors).toEqual([]);
});

test('UX-04 a local model without a Groq key reads "Local model" and opens Settings > Local model; with a key, both', async ({ context, sw, extensionId, consoleErrors }) => {
  const url = 'http://localhost:4321/v1';
  await sw.evaluate(async (u) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...(settings || {}), local: { enabled: true, url: u } }, localModelCache: { url: u, models: ['llama3.2:3b'], fetchedAt: Date.now() } });
  }, url);
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const pill = panel.locator('#key-pill');
  await expect(pill).toHaveText('Local model');
  await expect(pill).toHaveClass(/pill-neutral/);
  // UX-02 step 3 ticks from the ready local model.
  await expect(stepRow(panel, 3)).toContainText('(done)');
  await pill.click();
  await expect(panel.getByRole('tab', { name: /^Settings/ })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByLabel('Use local models on this computer (Ollama)')).toBeFocused();
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(pill).toHaveText('Groq key: saved · Local model');
  expect(consoleErrors).toEqual([]);
});

test('UX-05 decision 63 at 360 x 640 with the card dismissed: status, recording control and first steps without scrolling', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.setViewportSize({ width: 360, height: 640 });
  const opts = recordTab(panel).locator('details#rec-options');
  // Open by default until the first recording is made; the summary shows the values as chips.
  await expect(opts).toHaveAttribute('open', '');
  await expect(opts.locator('summary .chip')).toHaveText(['Mask: sensitive fields', 'Screenshots off', 'Errors off']);
  await card(panel).getByRole('button', { name: 'Dismiss getting started' }).click();
  await expect(card(panel)).toHaveCount(0);
  await shot(panel, 'record-ready-options-open');

  await recordThree(page, panel, sw);
  // Closed by default after the first recording; the user's choice is remembered across reloads.
  await expect(opts).not.toHaveAttribute('open', '');
  await shot(panel, 'record-stopped');

  // A new recording: the status, Stop recording and the first two steps are in view, nothing scrolled.
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByRole('dialog', { name: 'Start a new recording?' }).getByRole('button', { name: 'Start new recording' }).click();
  await waitForStorage(sw, 'recording', (r) => r && r.active && r.events.length <= 1);
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Globex');
  await page.getByLabel('Opportunity Name').press('Tab');
  await page.getByLabel('Contact Email').fill('ann@example.com');
  await page.getByLabel('Contact Email').press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.active && r.events.length >= 2 && r.events.filter((e) => e.type === 'change').length === 2);
  await panel.bringToFront();
  await panel.evaluate(() => window.scrollTo(0, 0));
  const inView = async (loc) => {
    const b = await loc.boundingBox();
    return !!b && b.y >= 0 && b.y + b.height <= 640 && b.x >= 0 && b.x + b.width <= 360;
  };
  const steps = panel.getByRole('list', { name: 'Recorded steps' }).locator(':scope > li');
  expect(await inView(recordTab(panel).getByText('Recording.', { exact: false }).first())).toBe(true);
  expect(await inView(panel.getByRole('button', { name: 'Stop recording' }))).toBe(true);
  expect(await inView(steps.nth(0))).toBe(true);
  expect(await inView(steps.nth(1))).toBe(true);
  expect(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await shot(panel, 'record-recording-360');
  await stopRecording(panel, sw);
  // After stopping: Start recording, the first two steps and the Next step are in view.
  expect(await inView(panel.getByRole('button', { name: 'Start recording' }))).toBe(true);
  expect(await inView(steps.nth(1))).toBe(true);
  expect(await inView(panel.locator('#next-record').getByRole('button', { name: 'Check context' }))).toBe(true);
  const barTop = (await panel.locator('#next-record').boundingBox()).y;
  const s2 = await steps.nth(1).boundingBox();
  expect(s2.y + s2.height).toBeLessThanOrEqual(barTop + 1);

  // The user opens the options; that is remembered. The screenshot flow inside is unchanged (decision 38).
  await opts.locator('summary').click();
  await expect(opts).toHaveAttribute('open', '');
  await expect.poll(async () => (await storage(sw, 'panelState')).recOptionsOpen).toBe(true);
  await opts.getByLabel('Capture errors').check();
  await expect(opts.locator('summary')).toContainText('Errors on');
  await expect(opts.getByLabel('Capture errors')).toBeFocused();
  await panel.reload();
  await expect(recordTab(panel).locator('details#rec-options')).toHaveAttribute('open', '');
  // Keyboard: focus moved by Tab is brought into view.
  await panel.locator('#rec-start').focus();
  for (let i = 0; i < 12; i++) {
    await panel.keyboard.press('Tab');
    const ok = await panel.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return true;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight;
    });
    expect(ok).toBe(true);
  }
  expect(consoleErrors).toEqual([]);
});

test('UX-06 decision 64 empty state: open a saved recording after a reload; import opens it; cancel and errors change nothing', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const rec = await recordThree(page, panel, sw);

  // Save it to the library, then export the .json for the import below.
  const lib = recordTab(panel).locator('#library');
  await lib.locator('summary').click();
  await lib.getByLabel('Name').fill('Opportunity basics');
  await lib.getByRole('button', { name: 'Save to library' }).click();
  await expect(lib.getByText('Saved "Opportunity basics" to the library.')).toBeVisible();
  const [jsonDl] = await Promise.all([panel.waitForEvent('download'), lib.getByRole('button', { name: 'Export .json' }).first().click()]);
  const jsonPath = await jsonDl.path();

  // Clear, reload, and open it from the empty state.
  await recordTab(panel).getByRole('button', { name: 'Clear recording' }).click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Clear' }).click();
  await waitForStorage(sw, 'recording', (r) => !r || !r.events.length);
  await panel.setViewportSize({ width: 360, height: 640 });
  await panel.reload();
  const empty = panel.getByRole('list', { name: 'Recorded steps' });
  await expect(empty).toContainText('No steps yet');
  const recent = panel.getByRole('list', { name: 'Recently saved recordings' });
  await expect(recent.locator('li')).toHaveCount(1);
  await expect(recent).toContainText('Opportunity basics');
  await expect(recent).toContainText(`${rec.events.length} steps`);
  await recent.scrollIntoViewIfNeeded();
  await shot(panel, 'record-empty-state');
  await recent.getByRole('button', { name: 'Open Opportunity basics' }).click();
  await waitForStorage(sw, 'recording', (r) => r && r.name === 'Opportunity basics' && r.events.length === rec.events.length);
  await expect(panel.locator('#steps-title')).toBeFocused();
  await expect(panel.locator('#steps-title')).toHaveText(`Steps (${rec.events.length})`);

  // "Open a saved recording" opens the library drawer with focus in it.
  await recordTab(panel).getByRole('button', { name: 'Clear recording' }).click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Clear' }).click();
  await waitForStorage(sw, 'recording', (r) => !r || !r.events.length);
  await empty.getByRole('button', { name: 'Open a saved recording' }).click();
  await expect(lib).toHaveAttribute('open', '');
  await expect(lib.locator('summary')).toBeFocused();

  // A file that does not validate: an error, the current recording unchanged, nothing added.
  await panel.locator('#empty-import-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"something else"}') });
  await expect(empty.getByRole('alert')).toBeVisible();
  expect(await storage(sw, 'recording')).toBeFalsy();
  await expect(empty.getByRole('button', { name: 'Import recording (.json)' })).toBeFocused();
  await expect(lib.getByRole('list', { name: 'Saved recordings' }).locator(':scope > li')).toHaveCount(1);

  // A valid file from the empty state: added to the library and opened, focus on the opened recording.
  await panel.locator('#empty-import-file').setInputFiles(jsonPath);
  await waitForStorage(sw, 'recording', (r) => r && r.events.length === rec.events.length);
  await expect(panel.locator('#steps-title')).toBeFocused();
  await expect(lib.getByRole('list', { name: 'Saved recordings' }).locator(':scope > li')).toHaveCount(2);

  // Unsaved changes, then an import from the drawer: Cancel leaves everything as it was.
  await panel.getByRole('button', { name: 'Edit step 1', exact: true }).click();
  await panel.getByRole('group', { name: 'Edit step 1' }).getByRole('button', { name: 'Delete step' }).click();
  const edited = await waitForStorage(sw, 'recording', (r) => r.events.length === rec.events.length - 1);
  await lib.getByLabel('Recording file (.json)').setInputFiles(jsonPath);
  const dlg = panel.getByRole('dialog', { name: 'Replace the current recording?' });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(lib.getByLabel('Recording file (.json)')).toBeFocused();
  const after = await storage(sw, 'recording');
  expect(after.events.length).toBe(edited.events.length);
  expect(after.changedAt).toBe(edited.changedAt);
  await expect(lib.getByRole('list', { name: 'Saved recordings' }).locator(':scope > li')).toHaveCount(2);
  expect(consoleErrors).toEqual([]);
});
