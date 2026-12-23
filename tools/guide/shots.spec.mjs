// User guide screenshots: one example journey on the fixture pages (New Opportunity), with the example model server
// (tools/guide/example-model.mjs) standing in for Groq. Saves PNGs to docs/guide/img. Run: npm run guide:shots
// Set GUIDE_FULL=1 to also save full-page captures of the panel to test-results/guide-full (for choosing crops).
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { test as base, expect, openFixture, storage, waitForStorage, FIXTURE } from '../../e2e/fixtures.mjs';
import { startExampleModel } from './example-model.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const IMG = path.join(root, 'docs', 'guide', 'img');
const FULL = path.join(root, 'test-results', 'guide-full');
const EXAMPLE_BASE = 'http://localhost:4330/openai/v1';
const PANEL = { width: 380, height: 720 };

const test = base.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !process.env.HEADED,
      deviceScaleFactor: 2,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
    });
    await use(context);
    await context.close();
  },
});

async function shot(page, name, opts = {}) {
  fs.mkdirSync(IMG, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(IMG, `${name}.png`), ...opts });
  if (process.env.GUIDE_FULL && !opts.clip) {
    fs.mkdirSync(FULL, { recursive: true });
    await page.screenshot({ path: path.join(FULL, `${name}.png`), fullPage: true });
  }
}

/** Scroll an element to the top of its scroll container, leaving `offset` px above it. */
async function scrollTo(locator, offset = 8) {
  await locator.evaluate((el, off) => {
    let p = el.parentElement;
    while (p && !(p.scrollHeight > p.clientHeight && /(auto|scroll)/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
    const box = el.getBoundingClientRect();
    if (p) p.scrollTop += box.top - p.getBoundingClientRect().top - off;
    else window.scrollBy(0, box.top - off - 0);
  }, offset);
}

async function scrollTop(panel) {
  await panel.evaluate(() => { document.querySelectorAll('*').forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }); window.scrollTo(0, 0); });
}

async function altClick(page, locator) {
  const b = await locator.boundingBox();
  await page.keyboard.down('Alt');
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.up('Alt');
}

const fld = (name, type, extra = {}) => ({ name, label: name.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2'), type, nillable: true, createable: true, updateable: true, length: 0, picklistValues: [], referenceTo: [], ...extra });
/** Field metadata as `sf sobject describe --json` returns it, trimmed to the fields of the example. */
const DESCRIBE = {
  Account: { status: 0, result: { name: 'Account', label: 'Account', fields: [fld('Id', 'id', { createable: false, nillable: false }), fld('Name', 'string', { length: 255, nillable: false })] } },
  Opportunity: { status: 0, result: { name: 'Opportunity', label: 'Opportunity', fields: [fld('Name', 'string', { length: 120, nillable: false }), fld('StageName', 'picklist', { nillable: false, picklistValues: ['Prospecting', 'Qualification', 'Needs Analysis', 'Proposal', 'Closed Won', 'Closed Lost'].map((v) => ({ value: v, label: v, active: true })) }), fld('CloseDate', 'date', { nillable: false }), fld('AccountId', 'reference', { referenceTo: ['Account'] }), fld('Amount', 'currency'), fld('Description', 'textarea', { length: 32000 })] } },
};

const STORY = `As a sales rep, I want to create an opportunity from the New Opportunity form so that I can track the deal.
AC1: Given every required field is filled, when I click Save, then the opportunity is created and its record page opens.
AC2: Given a required field is empty, when I click Save, then an error names the field and nothing is saved.
AC3: Given I pick an account in Account Name, then the opportunity is linked to that account.`;

test('guide screenshots', async ({ context, sw, extensionId }) => {
  const model = await startExampleModel(4330);
  try {
    await sw.evaluate(async (base) => chrome.storage.local.set({ settings: { dev: { enabled: true, baseUrl: base } } }), EXAMPLE_BASE);
    const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
    await page.setViewportSize({ width: 960, height: 640 });
    const panel = await context.newPage();
    await panel.setViewportSize(PANEL);
    await panel.goto(`chrome-extension://${extensionId}/sidepanel/index.html?tabId=${tabId}`);
    await expect(panel.getByRole('tab', { name: /Record/ })).toBeVisible();
    const tab = (name) => panel.getByRole('tab', { name });

    // 1. First run: the Get started card.
    await expect(panel.getByRole('region', { name: 'Get started' })).toBeVisible();
    await shot(panel, 'first-run');
    await panel.getByRole('region', { name: 'Get started' }).getByRole('button', { name: 'Dismiss' }).click();

    // 2. Settings: save a Groq key (any gsk_ key works with the example server).
    await tab('Settings').click();
    await panel.getByLabel('API key', { exact: true }).fill('gsk_example_key_for_the_user_guide_01');
    await panel.getByRole('button', { name: 'Save key' }).click();
    await expect(panel.locator('#key-pill')).toHaveText('Groq key: saved');
    await panel.getByRole('button', { name: 'Test key' }).click();
    await expect(panel.getByRole('tabpanel', { name: 'Settings' }).getByText(/Key works/)).toBeVisible();
    await scrollTop(panel);
    await shot(panel, 'settings-key');

    // 3. Record the example journey.
    await tab(/Record/).click();
    await shot(panel, 'record-ready');
    await panel.getByRole('button', { name: 'Start recording' }).click();
    await waitForStorage(sw, 'recording', (r) => r && r.active);
    await page.bringToFront();
    await page.getByLabel('Opportunity Name').fill('Acme - 200 Widgets');
    await page.getByLabel('Opportunity Name').press('Tab');
    await page.getByRole('combobox', { name: 'Account Name' }).pressSequentially('Acme', { delay: 30 });
    await page.getByRole('option', { name: 'Acme Corp' }).click();
    await page.getByTitle('Select a date for Close Date').click();
    await page.getByRole('gridcell', { name: '31', exact: true }).click();
    await page.evaluate(() => { const c = document.querySelector('.calendar'); if (c) c.hidden = true; });
    await page.getByRole('combobox', { name: /Stage/ }).click();
    await page.getByRole('option', { name: 'Qualification' }).click();
    await page.getByLabel('Contact Email').fill('jane.doe@example.com');
    await page.getByLabel('Contact Email').press('Tab');
    await page.getByLabel('Partner Portal Password').fill('S3cret!pass');
    await page.getByLabel('Partner Portal Password').press('Tab');
    await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.target && /Partner Portal Password/.test(JSON.stringify(e.target))));

    await panel.bringToFront();
    await panel.waitForTimeout(400);
    await shot(panel, 'record-recording');

    // Assert mode: Alt+click the Opportunity Name field and add a "Value equals" check.
    await panel.getByLabel('Assert mode').check();
    await waitForStorage(sw, 'recording', (r) => r.assertMode === true);
    await page.bringToFront();
    await altClick(page, page.getByLabel('Opportunity Name'));
    await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.tagName)).toBe('TRACEWRIGHT-ASSERT');
    await page.waitForTimeout(300);
    await shot(page, 'page-assert');
    await page.keyboard.press('Enter');
    await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'assert'));
    await panel.bringToFront();
    await panel.getByLabel('Assert mode').uncheck();
    await page.bringToFront();
    await page.getByTestId('save-opportunity').click();
    await expect(page).toHaveURL(/\/view$/);
    await waitForStorage(sw, 'recording', (r) => r.events.some((e) => JSON.stringify(e).includes('was created')));
    await page.waitForTimeout(600);
    await panel.bringToFront();
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await waitForStorage(sw, 'recording', (r) => r && !r.active);
    await panel.waitForTimeout(400);
    for (const d of Object.values(DESCRIBE)) {
      const r = await panel.evaluate((text) => chrome.runtime.sendMessage({ type: 'meta:import', host: 'localhost', text }), JSON.stringify(d));
      expect(r.ok).toBe(true);
    }
    await panel.reload();
    await expect(panel.locator('#panel-record')).toBeVisible();
    await scrollTo(panel.getByRole('heading', { name: /^Steps/ }));
    await shot(panel, 'record-steps');

    // 4. Context: detected context, user story, running user.
    await tab(/^Context/).click();
    await scrollTop(panel);
    await shot(panel, 'context-detected');
    const ctx = panel.locator('#panel-context');
    await ctx.getByLabel('Story and criteria').fill(STORY);
    await expect(ctx.getByText('3 criteria found.')).toBeVisible();
    await ctx.getByLabel('Profile').fill('Sales User');
    await ctx.getByLabel('Role').fill('Account Executive');
    await panel.waitForTimeout(600);
    await scrollTo(ctx.getByRole('heading', { name: 'User story and acceptance criteria' }));
    await shot(panel, 'context-story');

    // 5. Generate: options, estimate, preview.
    await tab('Generate').click();
    await panel.getByLabel(/Max cases/).fill('8');
    await panel.getByLabel(/Max cases/).blur();
    await expect(panel.getByText(/Input ~/)).toBeVisible();
    await scrollTop(panel);
    await shot(panel, 'generate');
    await panel.getByRole('button', { name: 'Generate test cases' }).click();
    const dlg = panel.getByRole('dialog', { name: 'Preview what will be sent' });
    await expect(dlg).toBeVisible();
    await shot(panel, 'generate-preview');
    await dlg.getByRole('button', { name: 'Generate', exact: true }).click();
    await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 8, 30_000);

    // 6. Results: list, one case open, review.
    await expect(panel.getByRole('heading', { name: '8 test cases' })).toBeVisible();
    await scrollTop(panel);
    await shot(panel, 'results-list');
    const res = panel.locator('#panel-results');
    await res.locator('[data-toggle="TC-001"]').click();
    await scrollTo(res.getByRole('listitem').filter({ hasText: 'TC-001' }));
    await shot(panel, 'results-case');
    await res.locator('[data-toggle="TC-001"]').click();
    const review = res.locator('#review-section');
    await review.getByRole('button', { name: 'Review suite' }).click();
    await waitForStorage(sw, 'results', (r) => r.review && r.review.overallScore != null, 30_000);
    await expect(review.locator('#overall-score')).toBeVisible();
    await scrollTo(review);
    await shot(panel, 'results-review');
    const exportsHeading = res.getByRole('heading', { name: /^Export/ }).first();
    if (await exportsHeading.count()) { await scrollTo(exportsHeading); await shot(panel, 'results-export'); }

    // 7. Automation: two cases, page objects, Playwright TypeScript; verify and fix a locator.
    await res.getByLabel('Select TC-001 for automation').check();
    await res.getByLabel('Select TC-002 for automation').check();
    await tab('Automation').click();
    const auto = panel.locator('#panel-automation');
    await auto.getByLabel('Framework').selectOption('playwright');
    await auto.getByLabel('Language').selectOption('TypeScript');
    await scrollTop(panel);
    await shot(panel, 'automation-options');
    await auto.getByRole('button', { name: 'Generate Playwright TypeScript' }).click();
    await waitForStorage(sw, 'automation', (a) => a && a.files && a.files.length >= 2, 30_000);
    await panel.waitForTimeout(400);
    await scrollTo(auto.getByRole('heading', { name: /Playwright TypeScript:/ }));
    await shot(panel, 'automation-status');
    // The example answer takes a first match on purpose, so the guide can show what a code check finding looks like.
    await scrollTo(auto.getByText(/^Code checks:/).first(), 60);
    await shot(panel, 'automation-checks');
    await scrollTo(auto.locator('.file-name').first(), 16);
    await shot(panel, 'automation-files');
    await page.goto(FIXTURE + '/lightning/o/Opportunity/new');
    await expect(page.getByRole('dialog', { name: 'New Opportunity' })).toBeVisible();
    const verify = auto.locator('#verify-section');
    await expect.poll(async () => panel.evaluate(() => (document.querySelector('#verify-section p.hint') || {}).textContent || '')).toContain('/lightning/o/Opportunity/new');
    await verify.getByRole('button', { name: 'Verify locators' }).click();
    await expect(verify.locator('#verify-summary')).toBeVisible();
    await scrollTo(verify);
    await shot(panel, 'automation-verify');
    const fixBtn = verify.getByRole('button', { name: /^Fix L4 with AI/ });
    if (await fixBtn.count()) {
      await fixBtn.click();
      const fix = verify.getByRole('region', { name: /Proposed fix for/ });
      await expect(fix).toBeVisible({ timeout: 30_000 });
      await scrollTo(fix, 60);
      await shot(panel, 'automation-fix');
      if (await fix.getByRole('button', { name: 'Accept' }).isEnabled()) await fix.getByRole('button', { name: 'Accept' }).click();
    }

    // 8. Tools: bug report and test data setup.
    await tab('Tools').click();
    const bug = panel.locator('#tool-bug');
    await bug.getByLabel('What went wrong').fill('Saving without a name shows "We hit a snag" at the top; I expected only the field error.');
    await bug.getByRole('button', { name: 'Draft bug report' }).click();
    await waitForStorage(sw, 'bugReport', (b) => b && b.draft, 30_000);
    await panel.waitForTimeout(400);
    await scrollTo(bug);
    await shot(panel, 'tools-bug');
    const data = panel.locator('#tool-data');
    const plan = data.getByRole('button', { name: 'Plan test data' });
    if (await plan.isEnabled()) {
      await plan.click();
      await waitForStorage(sw, 'dataSetup', (d) => d && d.records, 30_000);
      await panel.waitForTimeout(400);
      await scrollTo(data);
      await shot(panel, 'tools-data');
    }
    const cmp = panel.locator('#tool-compare');
    await scrollTo(cmp);
    await cmp.getByLabel(/^openai\/gpt-oss-120b/).check();
    await cmp.getByLabel(/^openai\/gpt-oss-20b/).check();
    await panel.waitForTimeout(300);
    await scrollTo(cmp);
    await shot(panel, 'tools-compare');

    // 9. Recordings library and Settings.
    await tab(/^Record/).click();
    const lib = panel.locator('summary').filter({ hasText: 'Recordings library' });
    await lib.click();
    const save = panel.getByRole('button', { name: 'Save to library' });
    if (await save.count()) {
      await panel.getByLabel('Name', { exact: true }).fill('New opportunity for Acme Corp');
      await panel.getByLabel('Tags', { exact: true }).fill('opportunity, smoke');
      await save.click();
      await expect(panel.getByText(/Saved recordings \(1\)/)).toBeVisible();
    }
    await scrollTo(panel.getByText(/Saved recordings \(1\)/), 8);
    await shot(panel, 'library-saved');
    await tab('Settings').click();
    await scrollTop(panel);
    const budget = panel.getByRole('heading', { name: /Budget/ }).first();
    if (await budget.count()) { await scrollTo(budget); await shot(panel, 'settings-budget'); }
    const masking = panel.getByRole('heading', { name: /Masking/ }).first();
    if (await masking.count()) {
      await panel.locator('summary').filter({ hasText: /^Masking/ }).click();
      await scrollTo(masking);
      await shot(panel, 'settings-masking');
    }

    expect(await storage(sw, 'results')).toBeTruthy();
  } finally {
    await model.close();
  }
});
