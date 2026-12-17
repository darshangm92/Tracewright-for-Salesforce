// TEST-03 fixtures: fixture and mock Groq servers, a persistent Chromium context with the extension loaded,
// helpers to drive the side panel page by its extension URL and to read extension storage.
import { test as base, chromium, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { startFixtureServers } from '../tools/fixture-server.mjs';
import { startMockGroq } from './mock-groq.mjs';

const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE = 'http://localhost:4310';
export const MOCK_BASE = 'http://localhost:4320/openai/v1';
/** LLM-10 the mock local Ollama server (OpenAI API under /v1, Ollama's origin rule). */
export const LOCAL_BASE = 'http://localhost:4321/v1';

/**
 * Owner decision 38: an E2E cannot answer Chrome's permission prompt, so tests that need the optional <all_urls>
 * permission (screenshots) load a copy of the extension whose manifest grants it at install. The product code is the
 * same; `chrome.permissions.request` then resolves true without a prompt.
 */
function extensionCopyWithAllUrls() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-allurls-'));
  const skip = /[\\/](node_modules|test-results|playwright-report|e2e|tests|docs|\.git)([\\/]|$)/;
  fs.cpSync(extDir, dir, { recursive: true, filter: (src) => !skip.test(src.slice(extDir.length)) });
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  m.host_permissions = [...m.host_permissions, '<all_urls>'];
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  return dir;
}

export const test = base.extend({
  /** Load the extension with <all_urls> granted (see extensionCopyWithAllUrls). */
  allUrls: [false, { option: true }],

  servers: [async ({}, use) => {
    const fixtures = await startFixtureServers(4310);
    const groq = await startMockGroq(4320);
    const ollama = await startMockGroq(4321, { ollama: true });
    await use({ fixtures, groq, ollama });
    await fixtures.close();
    await groq.close();
    await ollama.close();
  }, { scope: 'worker', auto: true }],

  context: async ({ allUrls }, use) => {
    const dir = allUrls ? extensionCopyWithAllUrls() : extDir;
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !process.env.HEADED,
      // Playwright passes --disable-extensions by default; the unpacked extension needs it removed.
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
    });
    await use(context);
    await context.close();
    if (dir !== extDir) fs.rmSync(dir, { recursive: true, force: true });
  },

  sw: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await use(sw);
  },

  extensionId: async ({ sw }, use) => {
    await use(new URL(sw.url()).host);
  },

  /** NFR-04: console errors from extension pages are collected and must stay empty. */
  consoleErrors: async ({}, use) => {
    await use([]);
  },
});

export { expect };

/** Open a fixture page and return it with its tab id. `base`: another fixture server (decision 117, the org fixtures). */
export async function openFixture(context, sw, pathname, base = FIXTURE) {
  const page = await context.newPage();
  await page.goto(base + pathname);
  const url = page.url();
  const tabId = await sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => x.url === u);
    return t ? t.id : null;
  }, url);
  expect(tabId).not.toBeNull();
  return { page, tabId };
}

/** Open the side panel page as a tab targeting a given tab (?tabId=), with developer options shown. */
export async function openPanel(context, extensionId, tabId, errors) {
  const panel = await context.newPage();
  if (errors) {
    panel.on('console', (m) => { if (m.type() === 'error') errors.push(`panel: ${m.text()}`); });
    panel.on('pageerror', (e) => errors.push(`panel: ${e.message}`));
  }
  await panel.goto(`chrome-extension://${extensionId}/sidepanel/index.html?tabId=${tabId}&dev=1`);
  await expect(panel.getByRole('tab', { name: /Record/ })).toBeVisible();
  return panel;
}

export async function storage(sw, key) {
  return sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
}

/** Wait until a predicate over a storage key holds. */
export async function waitForStorage(sw, key, predicate, timeout = 10_000) {
  const start = Date.now();
  for (;;) {
    const v = await storage(sw, key);
    if (predicate(v)) return v;
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for storage "${key}": ${JSON.stringify(v)?.slice(0, 500)}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** Click Start recording in the panel and wait until the worker has an active recording. */
export async function startRecording(panel, sw) {
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await waitForStorage(sw, 'recording', (r) => r && r.active);
  await expect(panel.getByRole('button', { name: 'Stop recording' })).toBeVisible();
}

/** Click Stop recording and return the stored recording. */
export async function stopRecording(panel, sw) {
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  return waitForStorage(sw, 'recording', (r) => r && !r.active);
}

/** TEST-04 Queue mock Groq modes for the next chat completion requests (see e2e/mock-groq.mjs). */
export async function mockNext(modes, retryAfter, recordId) {
  const res = await fetch(`${MOCK_BASE.replace(/\/openai\/v1$/, '')}/__mock/next`, { method: 'POST', body: JSON.stringify({ modes, retryAfter, recordId }) });
  if (!res.ok) throw new Error(`mock: ${await res.text()}`);
}

/** TEST-04 Clear queued modes and the request log of the worker-scoped mock server. */
export async function mockReset() {
  await fetch(`${MOCK_BASE.replace(/\/openai\/v1$/, '')}/__mock/reset`, { method: 'POST' });
}

/** LLM-10 Reset the mock Ollama, then allow these extra origins (like OLLAMA_ORIGINS; none by default). */
export async function ollamaOrigins(origins = []) {
  await fetch('http://localhost:4321/__mock/reset', { method: 'POST' });
  await fetch('http://localhost:4321/__mock/origins', { method: 'POST', body: JSON.stringify({ origins }) });
}

/**
 * GEN-03 Click "Generate test cases". The first time (a fresh profile), the preview opens instead; confirm it with
 * its Generate button.
 */
export async function clickGenerate(panel, sw) {
  const s = await storage(sw, 'settings');
  await panel.getByRole('button', { name: 'Generate test cases' }).click();
  if (!(s && s.generation && s.generation.previewSeen)) {
    const dlg = panel.getByRole('dialog', { name: 'Preview what will be sent' });
    await expect(dlg).toBeVisible();
    await dlg.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(dlg).toBeHidden();
  }
}
