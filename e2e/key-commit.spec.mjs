// REC-01 / REC-13 / REC-14 / SEC-02 owner decision 134: Escape, Enter and Tab commit a text entry's value only when the
// value changed. Found on a real org (decision 132, T5 step 9): Escape in an untouched Close Date recorded `Enter ""`.
// The key itself stays a step. The Close Date field and its picker are the org fixtures' (SEEN, test-pages-org/); every
// other form here is INVENTED and lives in this test.
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording, storage } from './fixtures.mjs';
import { startOrgFixtureServer } from '../tools/fixture-server-org.mjs';

let server;
let base;
test.beforeAll(async () => { server = await startOrgFixtureServer(); base = `http://localhost:${server.port}`; });
test.afterAll(async () => { await server.close(); });

const NEW = '/lightning/o/Opportunity/new?count=1&useRecordTypeCheck=1';
const VALUE_STEPS = ['change', 'pickDate', 'gridEdit'];

/** Start recording and wait for the first snapshot before acting (the page may not record yet; decisions 124 to 127). */
async function begin(context, sw, extensionId, consoleErrors, tabId, page) {
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await waitForStorage(sw, 'recording', (x) => x && x.active && x.snapshots.length >= 1);
  await page.bringToFront();
  return panel;
}

/** Wait until `n` key steps are stored (a key is stored after the value it commits), then stop. */
async function finish(panel, sw, n) {
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'keydown').length >= n);
  await panel.bringToFront();
  return stopRecording(panel, sw);
}

const name = (e) => e.target.label || e.target.accessibleName;
const valueSteps = (rec) => rec.events.filter((e) => VALUE_STEPS.includes(e.type)).map((e) => [e.type, name(e), e.value ?? e.newValue]);
const keySteps = (rec) => rec.events.filter((e) => e.type === 'keydown').map((e) => [name(e), e.key]);

const FORM = `
  <label for="nick">Nickname</label><input id="nick">
  <label for="region">Region</label><input id="region" value="Prefilled Alpha">
  <label for="notes">Notes</label><textarea id="notes">Prefilled Gamma</textarea>
  <div contenteditable="true" role="textbox" aria-label="Summary" style="min-height:24px;border:1px solid #999">Prefilled Delta</div>`;

test('REC-01 decision 134 Escape, Enter and Tab in untouched empty and prefilled fields record the key only, never a value', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, FORM);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  await page.getByLabel('Nickname').click();
  // Tab moves on: Nickname > Region > Notes > Summary, each untouched.
  for (const key of ['Escape', 'Enter', 'Tab', 'Escape', 'Enter', 'Tab', 'Escape', 'Tab', 'Escape']) await page.keyboard.press(key);
  const rec = await finish(panel, sw, 9);
  expect(valueSteps(rec)).toEqual([]);
  expect(keySteps(rec)).toEqual([
    ['Nickname', 'Escape'], ['Nickname', 'Enter'], ['Nickname', 'Tab'],
    ['Region', 'Escape'], ['Region', 'Enter'], ['Region', 'Tab'],
    ['Notes', 'Escape'], ['Notes', 'Tab'], ['Summary', 'Escape'],
  ]);
  expect(consoleErrors).toEqual([]);
});

test('REC-01 decision 134 clearing, a genuine edit, refocus, an edit undone and the browser\'s own change: one value step each, in order', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, FORM);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const nick = page.getByLabel('Nickname');
  const region = page.getByLabel('Region');
  // Intentional clearing of a prefilled field: one step with the empty value; the blur's own change adds none.
  await region.fill('');
  await region.press('Tab');
  // A genuine edit committed with Enter; moving away fires the browser's change, which must not add a second step.
  await nick.fill('Typed Beta');
  await nick.press('Enter');
  await region.click();
  // Refocus without a change: the key only.
  await nick.click();
  await nick.press('Escape');
  // Typed and undone before the key: unchanged, the key only.
  await nick.press('End');
  await page.keyboard.type('x');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  // A second genuine edit of the same field.
  await page.keyboard.type(' Two');
  await page.keyboard.press('Tab');
  const rec = await finish(panel, sw, 5);
  expect(valueSteps(rec)).toEqual([['change', 'Region', ''], ['change', 'Nickname', 'Typed Beta'], ['change', 'Nickname', 'Typed Beta Two']]);
  expect(keySteps(rec)).toEqual([['Region', 'Tab'], ['Nickname', 'Enter'], ['Nickname', 'Escape'], ['Nickname', 'Escape'], ['Nickname', 'Tab']]);
  expect(consoleErrors).toEqual([]);
});

test('REC-01 SEC-02 decision 134 a sensitive field: untouched, no step and no value; a genuine edit is one masked step', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate(() => { document.body.innerHTML = '<label for="tok">API Token</label><input id="tok" value="tok-Zephyrine-4417"><label for="o">Other</label><input id="o">'; });
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const tok = page.getByLabel('API Token');
  await tok.click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await tok.fill('tok-Quillon-8812');
  await tok.press('Tab');
  const rec = await finish(panel, sw, 4);
  expect(rec.events.filter((e) => e.type === 'change').map((e) => [name(e), e.value, e.masked])).toEqual([['API Token', '<MASKED>', true]]);
  expect(keySteps(rec)).toEqual([['API Token', 'Escape'], ['API Token', 'Enter'], ['API Token', 'Tab'], ['API Token', 'Tab']]);
  const all = JSON.stringify(rec);
  for (const s of ['Zephyrine', 'Quillon']) expect(all, s).not.toContain(s);
  expect(consoleErrors).toEqual([]);
});

test('REC-01 decision 134 a field focused before recording started: an untouched key records no value, typing then a key records one', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, FORM);
  await page.getByLabel('Region').focus();
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  // No click: the focus may or may not be reported again when the page comes back to the front.
  await page.keyboard.press('Escape');
  await page.keyboard.press('End');
  await page.keyboard.type(' Typed');
  await page.keyboard.press('Enter');
  const rec = await finish(panel, sw, 2);
  expect(valueSteps(rec)).toEqual([['change', 'Region', 'Prefilled Alpha Typed']]);
  expect(keySteps(rec)).toEqual([['Region', 'Escape'], ['Region', 'Enter']]);
  expect(consoleErrors).toEqual([]);
});

test('REC-13 decision 134 date picker (org fixture, SEEN): opening and closing Close Date without a pick records no value; a pick is one step', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, NEW, base);
  await expect(page.getByRole('dialog', { name: 'New Opportunity', exact: true })).toBeVisible();
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const date = page.getByRole('textbox', { name: 'Close Date' });
  // As on the org (T5 steps 8 to 10): into the field, then Escape.
  await date.click();
  await page.keyboard.press('Escape');
  // Open the calendar, back into the field, close with Escape, then Tab out: still nothing typed or picked.
  // The button's name is its icon; its title says what it does.
  await page.getByTitle('Select a date for Close Date').click();
  await date.click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'keydown').length >= 3);
  // Then a real pick, and Escape after it: one pickDate, no second value.
  await page.locator('[data-day="15"]').click();
  await date.click();
  await page.keyboard.press('Escape');
  const rec = await finish(panel, sw, 4);
  expect(valueSteps(rec)).toEqual([['pickDate', 'Close Date', '12/15/2026']]);
  expect(keySteps(rec).map((k) => k[1])).toEqual(['Escape', 'Escape', 'Tab', 'Escape']);
  expect(consoleErrors).toEqual([]);
});

test('REC-14 decision 134 grid cell editor: Enter and Tab on an untouched value, and Escape after typing, record nothing', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate(() => {
    document.body.innerHTML = `<div role="grid" aria-label="Lines">
      <div role="row"><div role="columnheader">Product Code</div><div role="columnheader">Quantity</div></div>
      <div role="row"><div role="gridcell">WID-100</div><div role="gridcell"><input aria-label="Quantity" value="5"></div></div>
      <div role="row"><div role="gridcell">WID-200</div><div role="gridcell"><input aria-label="Quantity" value="8"></div></div></div>
      <label for="after">After</label><input id="after">`;
  });
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const qty = page.getByRole('textbox', { name: 'Quantity' });
  await qty.first().click();
  await page.keyboard.press('Enter');
  await qty.nth(1).click();
  await page.keyboard.type('9');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  // A genuine grid edit after them, so the run has something to wait for.
  await qty.first().fill('6');
  await qty.first().press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'gridEdit'));
  await page.getByLabel('After').click();
  await page.keyboard.press('Escape');
  const rec = await finish(panel, sw, 1);
  expect(rec.events.filter((e) => VALUE_STEPS.includes(e.type)).map((e) => [e.type, e.rowKey, e.oldValue, e.newValue])).toEqual([['gridEdit', 'WID-100', '5', '6']]);
  expect(consoleErrors).toEqual([]);
});

// Decision 134 correction (owner review, 2026-12-21): rich text commits 600 ms after the last input. Leaving the field and
// coming back before then must not take the edited text as the value the commit is compared with, and nothing pending
// may reach another recording.
const RICH = `
  <label for="nick">Nickname</label><input id="nick">
  <div contenteditable="true" role="textbox" aria-label="Summary" style="min-height:24px;border:1px solid #999">Prefilled Delta</div>
  <div contenteditable="true" role="textbox" aria-label="API Token" style="min-height:24px;border:1px solid #999">tok-Zephyrine-4417</div>`;
const DEBOUNCE = 600;

/** The page's own clock for each input and focusin, so a test can show its refocus came inside the debounce. */
async function watchFocus(page) {
  await page.evaluate(() => {
    const log = [];
    window.__keyCommitLog = log;
    for (const t of ['input', 'focusin']) document.addEventListener(t, (e) => log.push([t, e.target.getAttribute('aria-label') || e.target.id, performance.now()]), true);
  });
}

/** Milliseconds from the last input in a field to the next focusin on it. */
async function refocusGap(page, field) {
  const log = await page.evaluate(() => window.__keyCommitLog);
  const lastInput = log.filter(([t, f]) => t === 'input' && f === field).at(-1);
  const back = log.find(([t, f, at]) => t === 'focusin' && f === field && at > lastInput[2]);
  return back[2] - lastInput[2];
}

/** Centre of an element, read before the timed part so each mouse click is immediate. */
async function centre(locator) {
  const b = await locator.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
}

test('REC-01 SEC-02 decision 134 rich text: leaving and refocusing before the 600 ms commit keeps the edit, once; masked stays masked', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, RICH);
  await watchFocus(page);
  const panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);
  const summary = page.getByRole('textbox', { name: 'Summary' });
  const token = page.getByRole('textbox', { name: 'API Token' });
  const nickAt = await centre(page.getByLabel('Nickname'));
  const summaryAt = await centre(summary);
  const tokenAt = await centre(token);

  // A genuine edit, then away and back inside the debounce; the timer commits it.
  await summary.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Edited');
  await page.mouse.click(...nickAt);
  await page.mouse.click(...summaryAt);
  expect(await refocusGap(page, 'Summary')).toBeLessThan(DEBOUNCE);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change' && name(e) === 'Summary'));
  // Past the debounce, then a key: the edit is already committed, so the key adds no second value.
  await page.waitForTimeout(DEBOUNCE + 300);
  await page.keyboard.press('Escape');

  // A sensitive field: edit, away and back, then a key before the timer. The key commits it (masked); the timer adds nothing.
  await token.click();
  await page.keyboard.press('End');
  await page.keyboard.type('-Quillon');
  await page.mouse.click(...nickAt);
  await page.mouse.click(...tokenAt);
  await page.keyboard.press('Escape');
  expect(await refocusGap(page, 'API Token')).toBeLessThan(DEBOUNCE);
  await page.waitForTimeout(DEBOUNCE + 300);
  await page.keyboard.press('Tab');

  const rec = await finish(panel, sw, 3);
  expect(valueSteps(rec)).toEqual([['change', 'Summary', 'Prefilled Delta Edited'], ['change', 'API Token', '<MASKED>']]);
  expect(keySteps(rec)).toEqual([['Summary', 'Escape'], ['API Token', 'Escape'], ['API Token', 'Tab']]);
  const all = JSON.stringify(rec);
  for (const s of ['Zephyrine', 'Quillon']) expect(all, s).not.toContain(s);
  expect(consoleErrors).toEqual([]);
});

test('REC-01 decision 134 recording restart on the same page: nothing typed or pending in one recording reaches the next', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, RICH);
  let panel = await begin(context, sw, extensionId, consoleErrors, tabId, page);

  // Recording 1: typed into Nickname and left there, never committed (no key, no blur).
  await page.getByLabel('Nickname').click();
  await page.keyboard.type('Typed Beta');
  await panel.bringToFront();
  const first = await stopRecording(panel, sw);
  await panel.getByRole('button', { name: 'Start recording' }).click();
  if (first.events.length > 1) await panel.getByRole('dialog', { name: 'Start a new recording?' }).getByRole('button', { name: 'Start new recording' }).click();
  await waitForStorage(sw, 'recording', (r) => r && r.active && r.id !== first.id && r.snapshots.length >= 1);
  await page.bringToFront();

  // Recording 2: Tab out of Nickname (its blur fires the browser's own change). Not typed in this recording: the key only.
  await page.keyboard.press('Tab');
  const second = await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'keydown').length >= 1);
  await page.waitForTimeout(300);
  const secondNow = await storage(sw, 'recording');
  expect(secondNow.id).toBe(second.id);
  expect(valueSteps(secondNow)).toEqual([]);
  expect(keySteps(secondNow)).toEqual([['Nickname', 'Tab']]);

  // Rich text still waiting for its commit when recording 2 stops and recording 3 starts at once (messages, no clicks).
  await page.getByRole('textbox', { name: 'Summary' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Edited');
  const t0 = Date.now();
  const restarted = await panel.evaluate(async (id) => {
    await chrome.runtime.sendMessage({ type: 'rec:stop' });
    return chrome.runtime.sendMessage({ type: 'rec:start', tabId: id });
  }, tabId);
  const restartMs = Date.now() - t0;
  test.info().annotations.push({ type: 'restart', description: `stop and start took ${restartMs} ms` });
  expect(restarted.ok).toBe(true);
  await waitForStorage(sw, 'recording', (r) => r && r.active && r.id !== second.id && r.snapshots.length >= 1);

  // Recording 3: well past the debounce, nothing from recording 2 appeared; a new edit is one step with its full value.
  await page.waitForTimeout(DEBOUNCE + 400);
  expect(valueSteps(await storage(sw, 'recording'))).toEqual([]);
  await page.keyboard.type(' Two');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'change'));
  await page.keyboard.press('Escape');
  const third = await finish(panel, sw, 1);
  expect(valueSteps(third)).toEqual([['change', 'Summary', 'Prefilled Delta Edited Two']]);
  expect(keySteps(third)).toEqual([['Summary', 'Escape']]);
  expect(consoleErrors).toEqual([]);
});
