// Phase 5 end-to-end: REC-09 screenshots (owner decisions 38 and 39), REC-10 errors, REC-12 multi-tab, SEC-01
// encryption, TOOL-01..03 and EXP-02 (later tests in this file).
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test, expect, openFixture, openPanel, storage, waitForStorage, startRecording, stopRecording, FIXTURE, MOCK_BASE, mockReset } from './fixtures.mjs';

/** Point the extension at the mock Groq server (LLM-12 dev override) and save a test key. */
async function connectMock(panel, sw) {
  await mockReset();
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
}

test('REC-10 REC-12 errors become steps; a new tab is followed and switching back is recorded; screenshots explain before asking', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const tab = panel.getByRole('tabpanel', { name: 'Record' });

  // Owner decision 38: Screenshots first explains why it needs access to all sites; Cancel keeps it off.
  await tab.getByLabel('Screenshots').click();
  const why = tab.getByRole('group', { name: 'Why screenshots need access to all sites' });
  await expect(why).toContainText('never sent to Groq');
  await why.getByRole('button', { name: 'Cancel' }).click();
  await expect(tab.getByLabel('Screenshots')).not.toBeChecked();
  expect((await storage(sw, 'settings'))?.capture?.screenshots ?? false).toBe(false);

  await tab.getByLabel('Capture errors').check();
  await expect.poll(async () => (await storage(sw, 'settings')).capture.errors).toBe(true);
  await startRecording(panel, sw);
  await expect(tab).toContainText('Capturing console and network errors');
  await page.bringToFront();
  await page.getByRole('button', { name: 'Trigger errors' }).click();
  await page.getByRole('button', { name: 'Throw an error' }).click();
  const rec1 = await waitForStorage(sw, 'recording', (r) => r && r.events.filter((e) => e.type === 'consoleError').length >= 2 && r.events.some((e) => e.type === 'netError'));
  const cons = rec1.events.find((e) => e.type === 'consoleError' && e.kind === 'console');
  expect(cons.message).toBe('Fixture console error: something failed for jane.doe@example.com');
  expect(cons.auto).toBe(true);
  const thrown = rec1.events.find((e) => e.type === 'consoleError' && e.kind === 'error');
  expect(thrown.message).toContain('Fixture uncaught error');
  const net = rec1.events.find((e) => e.type === 'netError');
  expect(net).toMatchObject({ method: 'GET', urlWithoutQuery: `${FIXTURE}/api/fail`, status: 500 });
  expect(JSON.stringify(net)).not.toContain('sid=');

  // REC-12: the link opens a new tab; the panel asks; following it records its steps with a tab index.
  const [newPage] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: /new tab/ }).click()]);
  await newPage.waitForLoadState();
  const follow = panel.getByRole('group', { name: 'Follow new tab?' });
  await expect(follow).toBeVisible();
  await follow.getByRole('button', { name: 'Follow new tab' }).click();
  await waitForStorage(sw, 'recording', (r) => r && r.tabs && r.tabs.length === 2);
  await newPage.bringToFront();
  const name = newPage.getByLabel('Opportunity Name');
  await name.fill('From the second tab');
  await name.evaluate((el) => el.blur());
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change' && e.value === 'From the second tab'));
  await page.bringToFront();
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'switchTab').length >= 2);
  const rec = await stopRecording(panel, sw);
  const types = rec.events.map((e) => e.type);
  const opened = rec.events.find((e) => e.type === 'switchTab' && e.opened);
  expect(opened).toMatchObject({ tab: 1, from: 0 });
  expect(rec.events.find((e) => e.type === 'change').tab).toBe(1);
  expect(rec.events.filter((e) => e.type === 'switchTab').at(-1)).toMatchObject({ tab: 0 });
  expect(types.indexOf('switchTab')).toBeGreaterThan(types.indexOf('netError'));
  await expect(tab.getByText('Switch to the new tab 2 (opened by the previous step)')).toBeVisible();
  await expect(tab.getByText('Console error "Fixture console error: something failed for jane.doe@example.com"')).toBeVisible();
  await expect(tab.getByText(`Network error: GET ${FIXTURE}/api/fail returned 500`)).toBeVisible();

  // REC-10 the page-world script is registered only while recording.
  const registered = await sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id));
  expect(registered).not.toContain('tw-errors-main');
  expect(consoleErrors).toEqual([]);
});

test('REC-09 decision 38 screenshots on without the permission: recording goes on, paused status, nothing captured', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  // As if the permission was granted earlier and removed since.
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...(settings || {}), capture: { screenshots: true, errors: false, screenshotMaxMb: 200, screenshotMaxDays: 30 } } });
  });
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await expect(panel.getByRole('tabpanel', { name: 'Record' })).toContainText('Screenshots are paused');
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('No pictures');
  await page.getByLabel('Opportunity Name').evaluate((el) => el.blur());
  const rec = await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change'));
  expect(rec.options.screenshots).toBe('paused');
  await page.waitForTimeout(900);
  const shots = await panel.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('tracewright');
    req.onsuccess = () => { const d = req.result; const tx = d.transaction('shotMeta'); const g = tx.objectStore('shotMeta').getAll(); g.onsuccess = () => resolve(g.result.length); };
    req.onerror = () => resolve(-1);
  }));
  expect(shots).toBe(0);
  await stopRecording(panel, sw);
  expect(consoleErrors).toEqual([]);
});

test.describe('with access to all sites', () => {
  test.use({ allUrls: true });

  test('REC-09 decision 39 a screenshot after each step, masked fields blacked out, thumbnails open full size', async ({ context, sw, extensionId, consoleErrors }) => {
    const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
    const panel = await openPanel(context, extensionId, tabId, consoleErrors);
    const tab = panel.getByRole('tabpanel', { name: 'Record' });
    await tab.getByLabel('Screenshots').check();
    await expect.poll(async () => (await storage(sw, 'settings')).capture.screenshots).toBe(true);
    await startRecording(panel, sw);
    await page.bringToFront();
    const pw = page.getByLabel('Partner Portal Password');
    await pw.fill('hunter2-secret');
    await pw.evaluate((el) => el.blur());
    const rec = await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change' && e.masked));
    const changeId = rec.events.find((e) => e.type === 'change' && e.masked).id;
    // The field's rectangle in device pixels, then the stored image's pixel there.
    const box = await pw.evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, dpr: devicePixelRatio, vw: innerWidth }; });
    await expect.poll(() => panel.evaluate((id) => new Promise((resolve) => {
      const req = indexedDB.open('tracewright');
      req.onsuccess = () => { const g = req.result.transaction('shotMeta').objectStore('shotMeta').get(id); g.onsuccess = () => resolve(g.result ? g.result.status : ''); };
    }), changeId), { timeout: 10_000 }).toBe('ok');
    const pixels = await panel.evaluate(async ({ id, box }) => {
      const blob = await new Promise((resolve) => {
        const req = indexedDB.open('tracewright');
        req.onsuccess = () => { const g = req.result.transaction('shots').objectStore('shots').get(id); g.onsuccess = () => resolve(g.result.blob); };
      });
      const bmp = await createImageBitmap(blob);
      const scale = bmp.width / box.vw;
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const at = (x, y) => Array.from(ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3));
      return { field: at(box.x, box.y), page: at(4, box.y), type: blob.type };
    }, { id: changeId, box });
    expect(pixels.type).toBe('image/jpeg');
    expect(Math.max(...pixels.field)).toBeLessThan(40);
    expect(Math.max(...pixels.page)).toBeGreaterThan(150);
    await stopRecording(panel, sw);
    const thumb = tab.getByRole('button', { name: /Open the screenshot after step \d+/ }).first();
    await expect(thumb).toBeVisible({ timeout: 5000 });
    await thumb.click();
    const dlg = panel.getByRole('dialog', { name: /Screenshot after step/ });
    await expect(dlg.getByRole('img')).toBeVisible();
    await dlg.getByRole('button', { name: 'Close' }).click();
    // Owner decision 39: nothing was sent anywhere; Settings shows the local usage.
    await panel.getByRole('tab', { name: 'Settings' }).click();
    await expect(panel.getByRole('tabpanel', { name: 'Settings' })).toContainText(/Stored: [\d.]+ (KB|MB) in \d+ screenshots?\./);
    expect(consoleErrors).toEqual([]);
  });

  test('TOOL-02 EXP-08 decision 41 Done when: a bug report with screenshots and errors exports after review', async ({ context, sw, extensionId, consoleErrors, servers }) => {
    const { page, tabId } = await openFixture(context, sw, '/errors');
    const panel = await openPanel(context, extensionId, tabId, consoleErrors);
    await connectMock(panel, sw);
    await panel.getByRole('tab', { name: 'Record' }).click();
    const rec = panel.getByRole('tabpanel', { name: 'Record' });
    await rec.getByLabel('Screenshots').click();
    await rec.getByLabel('Capture errors').check();
    await expect.poll(async () => (await storage(sw, 'settings')).capture).toMatchObject({ screenshots: true, errors: true });
    await startRecording(panel, sw);
    await page.bringToFront();
    await page.getByRole('button', { name: 'Trigger errors' }).click();
    await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'netError') && r.events.some((e) => e.type === 'consoleError'));
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Throw an error' }).click();
    await page.waitForTimeout(900);
    await stopRecording(panel, sw);

    await panel.getByRole('tab', { name: 'Tools' }).click();
    const tool = panel.locator('#tool-bug');
    await expect(tool.getByRole('heading', { name: 'Bug report' })).toBeVisible();
    await expect(tool.getByRole('group', { name: /Errors in these steps/ })).toBeVisible();
    await expect(tool.getByRole('group', { name: /Screenshots in these steps \(2\)/ })).toBeVisible({ timeout: 5000 });
    await tool.getByLabel('What went wrong').fill('Clicking Trigger errors showed a server error. I expected nothing to fail for jane.doe@example.com.');
    await tool.getByRole('button', { name: 'Draft bug report' }).click();
    const report = await waitForStorage(sw, 'bugReport', (b) => b && b.draft, 20_000);
    // Decision 41: code owns the facts; the model drafted only the interpretive fields.
    expect(report.facts.steps.map((x) => x.text)).toEqual(['Navigate to /errors', 'Click button "Trigger errors"', 'Click button "Throw an error"']);
    // Evidence is numbered by the report's own steps: screenshots after steps 2 and 3 (the two clicks).
    expect(report.facts.evidence.filter((x) => x.kind === 'screenshot').map((x) => x.step)).toEqual([2, 3]);
    expect(report.facts.evidence.some((x) => x.kind === 'netError')).toBe(true);
    expect(report.draft.severity.value).toBe('Major');
    // Decision 39 and SEC-02: the prompt names screenshots without images; the email is masked.
    const user = servers.groq.requests.at(-1).messages[1].content;
    expect(user).toContain('the image is not available to you');
    expect(user).not.toContain('data:image');
    expect(user).not.toContain('jane.doe@example.com');
    expect(user).toContain('<EMAIL_1>');

    // Review gate before export.
    const dl = tool.getByRole('button', { name: 'Download .md' });
    await expect(dl).toBeDisabled();
    await tool.getByLabel('I reviewed this report').check();
    await expect(dl).toBeEnabled();
    const [md] = await Promise.all([panel.waitForEvent('download'), dl.click()]);
    expect(md.suggestedFilename()).toMatch(/^tracewright-bug-.+\.md$/);
    const text = await readFile(await md.path(), 'utf8');
    expect(text).toContain('## Steps to reproduce\n\n1. Navigate to /errors\n2. Click button "Trigger errors"');
    expect(text).toMatch(/Screenshot after step 2: tracewright-bug-.+-step-02\.jpg/);
    expect(text).toContain('Network error after step 2');
    expect(text).toContain('Console error after step 2');
    expect(text).toContain('Status: reviewed by the tester');
    // Decision 11: exports stay masked by default.
    expect(text).not.toContain('jane.doe@example.com');
    const [jpg] = await Promise.all([panel.waitForEvent('download'), tool.getByRole('button', { name: 'Screenshot after step 2 (.jpg)' }).click()]);
    expect(jpg.suggestedFilename()).toMatch(/-step-02\.jpg$/);
    const bytes = await readFile(await jpg.path());
    expect(bytes.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    // Decision 130: the export is the stored image itself, which was redacted before it was stored; no other copy exists.
    const shotId = report.facts.evidence.find((x) => x.kind === 'screenshot' && x.step === 2).eventId;
    const storedHash = await panel.evaluate(async (id) => {
      const { shotBlob } = await import('/sidepanel/lib/shots.js');
      const buf = await (await shotBlob(id)).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map((b) => b.toString(16).padStart(2, '0')).join('');
    }, shotId);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(storedHash);
    const [txt] = await Promise.all([panel.waitForEvent('download'), tool.getByRole('button', { name: 'Download .txt' }).click()]);
    expect(await readFile(await txt.path(), 'utf8')).toContain('STEPS TO REPRODUCE');
    expect(consoleErrors).toEqual([]);
  });
});

/** TOOL-01 a stopped recording on a Developer org, its one case, and the describe output of two objects. */
function seedForData(tabId, orgType = 'Developer') {
  const url = 'http://localhost:4310/lightning/o/Opportunity/new';
  const box = (label) => ({ tag: 'input', role: 'textbox', accessibleName: label, label, candidates: [{ strategy: 'label', value: label, exact: true, score: 85, matchCount: 1, totalCount: 1 }], shadowPath: [] });
  const ev = (id, type, extra) => ({ id, type, ts: Date.now(), url, frame: { isTop: true, frameId: 0 }, framePath: [], target: null, ...extra });
  const recording = {
    id: 'rec-data', active: false, tabId, windowId: 1, startedAt: Date.now() - 60_000, stoppedAt: Date.now(),
    org: { host: 'localhost', orgType, overridden: false }, lang: 'en', options: { maskAllTyped: false },
    events: [
      ev('d1', 'navigate', { fromUrl: '' }),
      ev('d2', 'change', { target: box('Opportunity Name'), value: 'Acme - 200 Widgets' }),
      ev('d3', 'change', { target: box('Account Name'), value: 'Acme Corp' }),
      ev('d4', 'select', { target: box('Stage'), value: 'Qualification', label: 'Qualification' }),
      ev('d5', 'pickDate', { target: box('Close Date'), value: '12/31/2026' }),
    ],
    snapshots: [{ takenAt: Date.now(), context: { pageType: 'new-record', objectApiName: 'Opportunity' }, fields: [], buttons: [], links: [] }],
    warnings: [], dropped: 0, contextOverride: null,
  };
  const tc = { id: 'TC-001', title: 'Create an opportunity for Acme Corp', module: 'Opportunities', sfObject: 'Opportunity', type: 'Functional', priority: 'High', tags: [], acceptanceCriteria: [], userContext: '', preconditions: ['An account named Acme Corp exists'], dataSetup: ['Account Acme Corp'], testData: ['-5 discount', 'Opportunity Name: Acme - 200 Widgets'], steps: [{ step: 1, action: 'Click "New"', expected: 'The form opens' }], expectedResult: 'Saved', automationCandidate: { value: true, reason: 'x' } };
  const results = { id: 'run-data', createdAt: Date.now(), updatedAt: Date.now(), model: 'openai/gpt-oss-120b', context: { objectApiName: 'Opportunity', pageType: 'new-record' }, testCases: [tc], warnings: [], maskMap: [], recordingId: 'rec-data' };
  return { recording, results };
}

const f = (name, type, extra = {}) => ({ name, label: name, type, length: null, nillable: true, createable: true, updateable: true, defaultedOnCreate: false, calculated: false, picklistValues: [], precision: null, scale: null, referenceTo: [], ...extra });
const DESCRIBE = {
  Account: { status: 0, result: { name: 'Account', label: 'Account', fields: [f('Id', 'id', { createable: false, nillable: false }), f('Name', 'string', { length: 255, nillable: false }), f('Description', 'textarea', { length: 32000 })] } },
  Opportunity: { status: 0, result: { name: 'Opportunity', label: 'Opportunity', fields: [f('Name', 'string', { length: 120, nillable: false }), f('StageName', 'picklist', { nillable: false, picklistValues: [{ value: 'Qualification', label: 'Qualification', active: true }] }), f('CloseDate', 'date', { nillable: false }), f('AccountId', 'reference', { referenceTo: ['Account'] })] } },
};

test('TOOL-01 EXP-09 decision 40 decision 45 data setup: checked records become a tree plan, setup and cleanup Apex; never executable on Production', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const seed = seedForData(tabId, 'Production');
  // An allowlisted Production host: recording is allowed there, data setup execution never is (decision 45).
  await sw.evaluate(async (s) => chrome.storage.local.set({ recording: { ...s.recording, org: { ...s.recording.org, overridden: true } }, results: s.results }), seed);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await connectMock(panel, sw);
  for (const d of Object.values(DESCRIBE)) {
    const res = await panel.evaluate((text) => chrome.runtime.sendMessage({ type: 'meta:import', host: 'localhost', text }), JSON.stringify(d));
    expect(res.ok).toBe(true);
  }
  // The Context tab refreshes the panel's metadata after an import; this test imported by message, so reload.
  await panel.reload();
  await panel.getByRole('tab', { name: 'Tools' }).click();
  const tool = panel.locator('#tool-data');
  await expect(tool).toContainText('Not executable through Tracewright.');
  await expect(tool).toContainText('(its host is allowlisted for recording)');
  // Generation and download are allowed; the worker marks the output not executable and logs the refusal.
  await tool.getByRole('button', { name: 'Plan test data' }).click();
  const prod = await waitForStorage(sw, 'dataSetup', (d) => d && d.records, 20_000);
  expect(prod.executable).toBe(false);
  expect(prod.refusal).toMatch(/never executed on Production, even when the host is allowlisted/);
  const readmeProd = tool.getByRole('region', { name: 'README.txt' });
  await expect(readmeProd).toContainText('NOT EXECUTABLE THROUGH TRACEWRIGHT');
  await expect(readmeProd).not.toContainText('sf data import tree');
  await expect(tool.getByRole('region', { name: 'setup.apex' })).toContainText('System.assert(twOrg.IsSandbox');
  await expect(tool.getByRole('region', { name: 'setup.apex' })).not.toContainText('// Run: sf apex run');
  const log = await storage(sw, 'dataSetupLog');
  expect(log.at(-1)).toMatchObject({ orgType: 'Production', overridden: true, executable: false });
  await tool.getByText(/^Data setup log \(1\)$/).click();
  await expect(tool).toContainText('Refused: The recording');

  await sw.evaluate(async () => { const { recording } = await chrome.storage.local.get('recording'); await chrome.storage.local.set({ recording: { ...recording, org: { ...recording.org, orgType: 'Developer', overridden: false }, changedAt: Date.now() } }); });
  await expect(tool).toContainText('Objects with imported metadata: Account, Opportunity.');
  await tool.getByRole('button', { name: 'Plan test data' }).click();
  const ds = await waitForStorage(sw, 'dataSetup', (d) => d && d.records && d.id !== prod.id, 20_000);
  expect(ds.executable).toBe(true);
  await expect(tool.getByRole('region', { name: 'README.txt' })).toContainText('RUN COMMANDS');
  expect((await storage(sw, 'dataSetupLog')).map((x) => x.executable)).toEqual([false, true]);
  expect(ds.records.map((r) => r.alias)).toEqual(['AccountRef1', 'OpportunityRef1']);
  expect(ds.gaps.join('\n')).toMatch(/value for Description does not come from the recording/);
  expect(ds.gaps.join('\n')).toMatch(/Opportunity\.Rating__c is not in the imported metadata/);
  // The prompt asked for records only; the metadata blocks were sent.
  const sys = servers.groq.requests.at(-1).messages[0].content;
  expect(sys).toContain('Never write Apex, SOQL, file contents or record ids.');
  expect(servers.groq.requests.at(-1).messages[1].content).toContain('### Opportunity (Opportunity)');
  await expect(tool.getByRole('heading', { name: `Run alias ${ds.alias}` })).toBeVisible();
  const setup = tool.getByRole('region', { name: 'setup.apex' });
  await expect(setup).toContainText(`Account r1 = new Account(Name = 'Acme Corp ${ds.alias}');`);
  await expect(setup).toContainText('AccountId = r1.Id');
  await expect(tool.getByRole('region', { name: 'cleanup.apex' })).toContainText(`delete [SELECT Id FROM Account WHERE Name LIKE '%${ds.alias}'];`);
  const [plan] = await Promise.all([panel.waitForEvent('download'), tool.getByRole('button', { name: 'Download plan.json' }).click()]);
  expect(plan.suggestedFilename()).toBe('plan.json');
  expect(JSON.parse(await readFile(await plan.path(), 'utf8')).map((p) => p.sobject)).toEqual(['Account', 'Opportunity']);
  const [acc] = await Promise.all([panel.waitForEvent('download'), tool.getByRole('button', { name: 'Download Opportunity.json' }).click()]);
  expect(JSON.parse(await readFile(await acc.path(), 'utf8')).records[0]).toMatchObject({ attributes: { type: 'Opportunity', referenceId: 'OpportunityRef1' }, AccountId: '@AccountRef1', CloseDate: '2026-12-31' });
  expect(consoleErrors).toEqual([]);
});

test('TOOL-03 decision 42 comparison: an independent judge or stop and ask; measures by code; open a suite as results', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const seed = seedForData(tabId);
  await sw.evaluate(async (s) => chrome.storage.local.set({ recording: s.recording, settings: { generation: { previewSeen: true, maxCases: 5 } } }), seed);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await connectMock(panel, sw);
  await panel.getByRole('tab', { name: 'Tools' }).click();
  const tool = panel.locator('#tool-compare');
  // All three configured models compared: no independent judge, so the panel stops and asks.
  await tool.getByLabel(/^openai\/gpt-oss-120b/).check();
  await tool.getByLabel(/^openai\/gpt-oss-20b/).check();
  await tool.getByLabel(/^qwen\/qwen3\.8-27b/).check();
  await expect(tool).toContainText('No independent judge is available');
  await expect(tool.getByRole('button', { name: 'Compare models' })).toBeDisabled();
  await tool.getByLabel(/^qwen\/qwen3\.8-27b/).uncheck();
  // Decision 42: the judge, its pricing status and the estimated total are shown before starting.
  await expect(tool.locator('#compare-judge')).toHaveText('Judge: qwen/qwen3.8-27b (automatic), $0.8 / $4 per 1M tokens (check pricing).');
  await expect(tool.locator('#compare-estimate')).toContainText('Estimated total: 4 calls');
  const before = servers.groq.requests.length;
  await tool.getByRole('button', { name: 'Compare models' }).click();
  const cmp = await waitForStorage(sw, 'comparison', (c) => c && c.suites, 30_000);
  expect(cmp.suites.map((s) => [s.label, s.model, s.status])).toEqual([['Suite A', 'openai/gpt-oss-120b', 'done'], ['Suite B', 'openai/gpt-oss-20b', 'done']]);
  expect(cmp.judge).toEqual({ model: 'qwen/qwen3.8-27b', auto: true });
  expect([...cmp.judgingOrder].sort()).toEqual(['Suite A', 'Suite B']);
  expect(cmp.suites[0].measures).toMatchObject({ requested: 5, valid: 5, schemaValid: true });
  expect(cmp.suites.every((s) => typeof s.review.overallScore === 'number')).toBe(true);
  const sent = servers.groq.requests.slice(before);
  expect(sent.map((b) => b.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'qwen/qwen3.8-27b']);
  // The judge never learns which model wrote a suite, and every suite gets the same system prompt.
  const judged = sent.slice(2);
  for (const b of judged) expect(JSON.stringify(b.messages)).not.toContain('gpt-oss');
  expect(judged[0].messages[0].content).toBe(judged[1].messages[0].content);
  expect(cmp.matches[0].both.length).toBe(5);
  await expect(tool.getByRole('region', { name: 'Comparison table' })).toContainText('Judge score');
  await tool.getByRole('button', { name: 'Open Suite B as current results' }).click();
  const results = await waitForStorage(sw, 'results', (r) => r && r.model === 'openai/gpt-oss-20b');
  expect(results.testCases).toHaveLength(5);
  expect(results.settingsUsed.fromComparison).toBe(cmp.id);
  expect(consoleErrors).toEqual([]);
});

test('SEC-01 passphrase encryption: only the encrypted key at rest, lock, wrong passphrase, unlock, remove', async ({ context, sw, extensionId, consoleErrors }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Settings' }).click();
  const settings = panel.getByRole('tabpanel', { name: 'Settings' });
  await settings.getByLabel('API key', { exact: true }).fill('gsk_secret_key_for_tests_0002');
  await settings.getByLabel('Passphrase (optional)').fill('short');
  await settings.getByRole('button', { name: 'Save key' }).click();
  await expect(settings).toContainText('Use at least 8 characters.');
  await settings.getByLabel('API key', { exact: true }).fill('gsk_secret_key_for_tests_0002');
  await settings.getByLabel('Passphrase (optional)').fill('correct horse battery');
  await settings.getByRole('button', { name: 'Save key' }).click();
  await expect(settings).toContainText('Key saved and encrypted.');
  await expect(settings).toContainText('encrypted with a passphrase (unlocked until the browser closes)');
  const at = await sw.evaluate(async () => ({ local: await chrome.storage.local.get(['groqKey', 'groqKeyEnc']), session: await chrome.storage.session.get('groqKey') }));
  expect(at.local.groqKey).toBeUndefined();
  expect(at.local.groqKeyEnc).toMatchObject({ v: 1, kdf: 'PBKDF2-SHA256', iterations: 600000 });
  expect(JSON.stringify(at.local)).not.toContain('gsk_secret');
  expect(at.session.groqKey).toBe('gsk_secret_key_for_tests_0002');

  await settings.getByRole('button', { name: 'Lock now' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: locked');
  await settings.getByRole('button', { name: 'Test key' }).click();
  await expect(settings).toContainText('Your Groq key is locked. Unlock it in Settings.');
  await settings.getByLabel('Passphrase', { exact: true }).fill('wrong passphrase');
  await settings.getByRole('button', { name: 'Unlock' }).click();
  await expect(settings).toContainText('Wrong passphrase.');
  await settings.getByLabel('Passphrase', { exact: true }).fill('correct horse battery');
  await settings.getByRole('button', { name: 'Unlock' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
  await settings.getByRole('button', { name: 'Remove encryption' }).click();
  await expect(settings).toContainText('A key is saved (remembered on this computer).');
  expect(await sw.evaluate(async () => (await chrome.storage.local.get('groqKeyEnc')).groqKeyEnc)).toBeUndefined();
  expect(consoleErrors).toEqual([]);
});

test('EXP-02 decision 43 Xray Cloud profile download with its mapping guide; a duplicated profile warns about required mappings', async ({ context, sw, extensionId, consoleErrors }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const seed = seedForData(tabId);
  await sw.evaluate(async (s) => chrome.storage.local.set({ recording: s.recording, results: s.results }), seed);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: /Results/ }).click();
  const tab = panel.getByRole('tabpanel', { name: /Results/ });
  await expect(tab.getByLabel('Export profile')).toHaveValue('xray-cloud');
  await expect(tab).toContainText('Xray Cloud (Test Case Importer): Built against published Xray Cloud requirements; not tenant-confirmed.');
  const downloads = [];
  panel.on('download', (d) => downloads.push(d));
  await expect(tab).toContainText('Xray import data, not spreadsheet-safe: values are exact.');
  await tab.getByRole('button', { name: 'Download profile CSV' }).click();
  // Owner decision 44: the warning comes before the download.
  const warn = panel.getByRole('dialog', { name: 'Download Xray import data?' });
  await expect(warn).toContainText('Opening and resaving it in a spreadsheet application may alter values or evaluate formula-like cells.');
  await warn.getByRole('button', { name: 'Download import file' }).click();
  await expect.poll(() => downloads.length).toBe(2);
  const [csv, guide] = downloads;
  expect(csv.suggestedFilename()).toMatch(/^tracewright-xray-cloud-import-opportunity-\d{8}-\d{4}\.csv$/);
  expect(guide.suggestedFilename()).toBe(csv.suggestedFilename().replace('.csv', '-mapping-guide.txt'));
  const text = await readFile(await csv.path(), 'utf8');
  expect(text.split('\r\n')[0]).toBe('﻿"Issue ID","Summary","Test Type","Priority","Labels","Description","Action","Data","Result"');
  expect(text).toContain('"TC-001","Create an opportunity for Acme Corp","Manual","High"');
  expect(text).toContain('"-5 discount');
  expect(text).not.toContain("'-5 discount");
  const g = await readFile(await guide.path(), 'utf8');
  expect(g).toContain('Tracewright export profile: Xray Cloud (Test Case Importer)');
  expect(g).toContain('not tenant-confirmed');
  expect(g).toContain('Xray import data, not spreadsheet-safe');
  expect(g).toContain('Issue ID -> Issue Id (required');

  await panel.getByRole('tab', { name: 'Settings' }).click();
  const profiles = panel.locator('#export-profiles');
  await profiles.getByRole('button', { name: 'Duplicate Xray Cloud (Test Case Importer)' }).click();
  await profiles.getByRole('button', { name: 'Remove column 3' }).click();
  await expect(profiles).toContainText("Xray Cloud's importer requires a mapping for Test Type");
  await profiles.getByRole('button', { name: 'Save profile' }).click();
  await expect.poll(async () => (await storage(sw, 'settings')).exportProfiles.length).toBe(1);
  expect((await storage(sw, 'settings')).exportProfiles[0].columns.map((c) => c.header)).not.toContain('Test Type');
  expect(consoleErrors).toEqual([]);
});
