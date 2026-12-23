// TEST-04 / LLM-05 / LLM-07 end to end: what the panel shows for Groq errors, retries and broken output.
import { test, expect, openFixture, openPanel, storage, waitForStorage, MOCK_BASE, mockNext, mockReset } from './fixtures.mjs';

/** A small stopped recording, stored directly: these tests are about the Groq call, not the recorder. */
function seededRecording(tabId) {
  const url = 'http://localhost:4310/lightning/o/Opportunity/new';
  const target = { tag: 'button', role: 'button', accessibleName: 'Save', candidates: [{ strategy: 'role', role: 'button', name: 'Save', exact: true, value: 'button', score: 95, matchCount: 1, totalCount: 1 }], shadowPath: [] };
  return {
    id: 'rec-seeded', active: false, tabId, windowId: 1, startedAt: Date.now() - 60_000, stoppedAt: Date.now(),
    org: { host: 'localhost', orgType: 'Not Salesforce', overridden: false }, lang: 'en', options: { maskAllTyped: false },
    events: [
      { id: 'e1', type: 'navigate', ts: Date.now() - 50_000, url, fromUrl: '', frame: { isTop: true, frameId: 0 }, framePath: [], target: null },
      { id: 'e2', type: 'click', ts: Date.now() - 40_000, url, frame: { isTop: true }, framePath: [], target },
    ],
    snapshots: [], warnings: [], dropped: 0, contextOverride: null,
  };
}

async function setup(context, sw, extensionId, consoleErrors) {
  await mockReset();
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  await sw.evaluate(async (rec) => chrome.storage.local.set({ recording: rec }), seededRecording(tabId));
  // These tests are about one Groq call: one batch (GEN-06) and no first-run preview (GEN-03).
  await sw.evaluate(async () => chrome.storage.local.set({ settings: { generation: { batchSize: 25, previewSeen: true } } }));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await panel.getByLabel('API key', { exact: true }).fill('gsk_mock_key_for_tests_0001');
  await panel.getByRole('button', { name: 'Save key' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await expect(panel.getByRole('button', { name: 'Generate test cases' })).toBeEnabled();
  return panel;
}

async function generateAndFail(panel, sw) {
  await panel.getByRole('button', { name: 'Generate test cases' }).click();
  const job = await waitForStorage(sw, 'job', (j) => j && j.status === 'failed', 20_000);
  await expect(panel.getByRole('alert').filter({ hasText: job.error })).toBeVisible();
  return job;
}

test('TEST-04 LLM-05 a 401 from Groq shows the key message in place', async ({ context, sw, extensionId, consoleErrors }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  await mockNext(['unauthorized']);
  const job = await generateAndFail(panel, sw);
  expect(job.error).toBe('Groq rejected the API key. Check it in Settings.');
  expect(await storage(sw, 'results')).toBeFalsy();
  expect(consoleErrors).toEqual([]);
});

test('TEST-04 LLM-05 a 413 from Groq tells the user how to shrink the request', async ({ context, sw, extensionId, consoleErrors }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  await mockNext(['tooLarge']);
  const job = await generateAndFail(panel, sw);
  expect(job.error).toBe('Request too large for this model or plan. Mark steps you do not need "Ignore for generation". For test cases, lower Max cases; for scripts, select fewer test cases.');
  expect(consoleErrors).toEqual([]);
});

test('TEST-04 LLM-05 a 429 with retry-after shows a countdown, retries and succeeds', async ({ context, sw, extensionId, consoleErrors }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  await mockNext(['rateLimit', 'ok'], 2);
  await panel.getByRole('button', { name: 'Generate test cases' }).click();
  await expect(panel.locator('#job-text')).toHaveText(/Groq rate limit reached\. Retrying in [12] s \(attempt 1 of 2\)\.\.\./, { timeout: 10_000 });
  const results = await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 15, 20_000);
  expect(results.testCases[0].id).toBe('TC-001');
  expect((await storage(sw, 'job')).status).toBe('done');
  expect(consoleErrors).toEqual([]);
});

test('TEST-04 LLM-07 GEN-05 truncated output keeps the complete cases and warns', async ({ context, sw, extensionId, consoleErrors }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  await mockNext(['truncated']);
  await panel.getByRole('button', { name: 'Generate test cases' }).click();
  const results = await waitForStorage(sw, 'results', (r) => r && r.testCases, 20_000);
  expect(results.testCases.map((c) => c.id)).toEqual(['TC-001', 'TC-002', 'TC-003']);
  await expect(panel.getByRole('heading', { name: '3 test cases' })).toBeVisible();
  const notes = panel.locator('.msg-warning').filter({ hasText: 'Notes on this run' });
  await expect(notes).toContainText('incomplete JSON');
  await expect(notes).toContainText('The response was cut off at the output limit. Some cases may be missing.');
  await expect(notes).toContainText('Received 3 of 15 requested cases.');
  expect(consoleErrors).toEqual([]);
});

test('TEST-04 LLM-07 invalid JSON is repaired with a note; prose-only output fails with a clear message', async ({ context, sw, extensionId, consoleErrors }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  await mockNext(['invalidJson']);
  await panel.getByRole('button', { name: 'Generate test cases' }).click();
  const results = await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 15, 20_000);
  expect(results.warnings.join(' ')).toMatch(/JSON repair/);

  await panel.getByRole('tab', { name: 'Generate' }).click();
  await mockNext(['garbage']);
  const job = await generateAndFail(panel, sw);
  expect(job.error).toMatch(/could not be read as test cases/);
  expect((await storage(sw, 'results')).id).toBe(results.id); // the earlier results are kept
  expect(consoleErrors).toEqual([]);
});
