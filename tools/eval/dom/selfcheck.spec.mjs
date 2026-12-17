// Owner decision 108: controls for the live benchmark. Locators whose answer is known, one per failure the benchmark must
// be able to see, on the same fixtures. A benchmark that cannot fail these proves nothing about the generated locators.
import { test, expect, FIXTURE } from '../../../e2e/fixtures.mjs';
import { loadCases } from '../run.mjs';
import { judgeCheck } from './plan.js';
import { fence, holdTime, inFrames, tabIdOf, until, checkHere } from './replay-page.mjs';

const step = (id, n) => loadCases([id])[0].recording.events[n - 1];
const loc = (strategy, value, over = {}) => ({ strategy, value, name: '', framePath: [], shadowPath: [], ...over });

/** Open a fixture in its recorded state and return `check(event, locator)`. */
async function open({ context, sw, extensionId }, path, framework, event) {
  const foreign = await fence(context);
  await holdTime(context);
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);
  const page = await context.newPage();
  await page.goto(FIXTURE + path);
  const tabId = await tabIdOf(sw, page.url());
  const count = async () => (await inFrames(sw, tabId, 'ready', event)).filter((r) => r.mine).reduce((n, r) => n + r.count, 0);
  await until(context, async () => (await count()) >= 1, 'the fixture is ready');
  const verify = (id, locators) => ext.evaluate((m) => chrome.runtime.sendMessage(m), { type: 'verify:run', tabId: id, locators });
  const check = async (locator, act = '', fw = framework) => {
    const [r] = await checkHere({ sw, page, tabId, verify, framework: fw, url: page.url(), snapshots: [] }, { event, step: 1, isEvidence: () => true }, [{ key: 'K', locator, act }]);
    return judgeCheck(r);
  };
  return { page, check, foreign };
}

test('decision 108 controls: the dialog', async ({ context, sw, extensionId }) => {
  const save = step('date-pick', 5);
  const { page, check, foreign } = await open({ context, sw, extensionId }, '/lightning/o/Opportunity/new', 'playwright', save);
  const of = async (...a) => { const r = await check(...a); return [r.problems, r.target.verdict, r.ok]; };

  expect(await of(loc('css', '[data-testid="save-opportunity"]'), 'click')).toEqual([[], 'correct', true]);
  expect(await of(loc('role', 'button', { name: 'Save' }), 'click')).toEqual([[], 'correct', true]); // a hidden copy exists
  expect(await of(loc('css', '.no-such-thing'))).toEqual([['zero'], 'none', false]);
  expect((await check(loc('css', 'footer button'))).problems).toEqual(['multiple']);
  expect((await check(loc('css', '.mobile-footer button[name="SaveEdit"]'))).problems).toEqual(['hidden']);
  // One visible element, but another one: never a pass.
  expect(await of(loc('css', 'button[name="SaveAndNew"]'), 'click')).toEqual([['wrong-target'], 'wrong', false]);
  expect((await check(loc('css', 'button[['))).problems).toEqual(['error']);
  // A required field: its human-readable label is not its name on this page, and neither engine finds it by that label.
  // Before decision 112 the extension did ('unique' against 'zero'); results d108-dom-* and d112-*-before keep that.
  const name = await check(loc('role', 'textbox', { name: 'Opportunity Name' }));
  expect([name.extensionResult, name.engineResult, name.engineDisagrees, name.engine.inexact]).toEqual(['zero', 'zero', false, 1]);
  expect(name.problems).toEqual(['zero']);
  expect(await of(loc('role', 'textbox', { name: '*Opportunity Name' }))).toEqual([['wrong-target'], 'wrong', false]); // found by both, but this step uses Save
  // Scope: the right element, looked for in a frame or behind a host that does not hold it.
  expect((await check(loc('css', '[data-testid="save-opportunity"]', { framePath: [{ selector: 'iframe' }] }))).problems).toEqual(['scope']);
  expect((await check(loc('css', 'input', { shadowPath: [{ host: 'c-missing' }] }))).problems).toEqual(['scope']);
  // An open shadow root: Playwright enters it by itself, Selenium does not.
  expect((await check(loc('css', 'input[name="amount"]'))).extensionResult).toBe('unique');
  expect((await check(loc('css', 'input[name="amount"]'))).engineResult).toBe('unique');
  expect((await check(loc('css', 'input[name="amount"]'), '', 'selenium')).problems).toContain('scope');
  const inside = await check(loc('css', 'input[name="amount"]', { shadowPath: [{ host: 'c-amount-input' }] }), '', 'selenium');
  expect([inside.extensionResult, inside.engineResult]).toEqual(['unique', 'unique']);
  // A closed shadow root: the extension can read it, a script cannot, so it is never a pass.
  const closed = await check(loc('css', 'textarea[name="privateNote"]'), 'edit');
  expect([closed.extensionResult, closed.engineResult]).toEqual(['unique', 'zero']);
  expect(closed.problems).toContain('unsupported');
  expect(closed.ok).toBe(false);
  // Actionability: disabled, and covered by a spinner.
  await page.getByTestId('save-opportunity').evaluate((b) => { b.disabled = true; });
  expect((await check(loc('css', '[data-testid="save-opportunity"]'), 'click')).problems).toEqual(['not-actionable']);
  await page.getByTestId('save-opportunity').evaluate((b) => { b.disabled = false; document.getElementById('spinner-host').appendChild(document.createElement('lightning-spinner')); });
  expect((await check(loc('css', '[data-testid="save-opportunity"]'), 'click')).problems).toEqual(['not-actionable']);
  expect(foreign).toEqual([]);
});

test('decision 108 controls: the frame of the line editor, its shadow roots and its rows', async ({ context, sw, extensionId }) => {
  const { check, foreign } = await open({ context, sw, extensionId }, '/apex/sb?id=a0x000000000001AAA', 'playwright', step('cpq-line-editor', 2));
  const framePath = [{ selector: 'iframe[name="sb-frame"]' }];
  const all = await check(loc('role', 'spinbutton', { name: 'Quantity', framePath }), 'edit');
  expect([all.problems, all.target.verdict, all.extension.total]).toEqual([['multiple'], 'ambiguous, the recorded element is one of them', 3]);
  // The recorded row alone, and a row next to it: one match each, only one of them the recorded element.
  const row = (i) => loc('css', 'input', { framePath, shadowPath: ['sb-fixture-app', 'sf-standard-table', `sf-le-table-row[data-index="${i}"]`].map((host) => ({ host })) });
  const right = await check(row(1), 'edit');
  expect([right.problems, right.target.verdict]).toEqual([[], 'correct']);
  expect(right.target.evidence.join()).toContain('recorded row WID-200');
  expect((await check(row(0), 'edit')).problems).toEqual(['wrong-target']);
  // Right selector, top page: named as a scope fault, and not found for it.
  const top = await check(loc('role', 'button', { name: 'Calculate' }));
  expect([top.problems, top.extension.total, top.extension.elsewhere]).toEqual([['scope'], 0, ['frame iframe[name="sb-frame"]']]);
  expect(foreign).toEqual([]);
});

test('decision 108 controls: nothing outside the fixtures can be reached', async ({ context }) => {
  const foreign = await fence(context);
  const page = await context.newPage();
  await page.goto(`${FIXTURE}/errors`);
  const failed = await page.evaluate(() => fetch('https://example.com/').then(() => false, () => true));
  expect([failed, foreign]).toEqual([true, ['https://example.com']]);
});
