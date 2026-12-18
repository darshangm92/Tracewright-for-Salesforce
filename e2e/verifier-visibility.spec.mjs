// AUTO-08 / owner decision 129: the verifier counts a match as visible as the script's engine does. Playwright is the
// independent comparison: for every locator here both the total and the visible count must be what Playwright counts,
// on the org fixtures (markup read on a Developer Edition org, decisions 117 and 127) and on invented markup that is
// written into the test (never into test-pages/ or test-pages-org/). The recorder's own counts are not changed by this
// decision (matchCount, candidate ranking) and are not asserted here, except to state that they still differ.
import { test, expect, openFixture, openPanel } from './fixtures.mjs';
import { startOrgFixtureServer } from '../tools/fixture-server-org.mjs';

let server;
let base;
test.beforeAll(async () => { server = await startOrgFixtureServer(); base = `http://localhost:${server.port}`; });
test.afterAll(async () => { await server.close(); });

const NEW = '/lightning/o/Opportunity/new?count=1&useRecordTypeCheck=1';

/** Ask the verifier in every frame, as "Verify locators" does. */
const verify = (sw, tabId, locators) => sw.evaluate(async ({ tabId, locators }) => {
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, args: [locators], func: (locs) => globalThis.TW.verifier.verifyHere(locs) });
  return Object.fromEntries(res.flatMap((r) => (r.result ? r.result.results : [])).map((r) => [r.id, r]));
}, { tabId, locators });

/** The same locator in Playwright's engine, unfiltered. */
function pw(page, loc) {
  if (loc.strategy === 'role') return page.getByRole(loc.value, loc.name ? { name: loc.name, exact: true } : {});
  if (loc.strategy === 'label') return page.getByLabel(loc.value, { exact: true });
  if (loc.strategy === 'xpath') return page.locator(`xpath=${loc.value}`);
  if (loc.strategy === 'text') return page.getByText(loc.value, { exact: true });
  return page.locator(loc.value);
}

/** [total, visible] as Playwright counts them. */
async function counted(page, loc) {
  const l = pw(page, loc);
  return [await l.count(), await l.filter({ visible: true }).count()];
}

const role = (value, name) => ({ strategy: 'role', value, name });
const label = (value) => ({ strategy: 'label', value });
const css = (value) => ({ strategy: 'css', value });
const xpath = (value) => ({ strategy: 'xpath', value });

/** Compare total and visible counts with Playwright for each locator; returns the verifier's results by index. */
async function compare(page, sw, tabId, locs, what) {
  const ours = await verify(sw, tabId, locs.map((l, i) => ({ ...l, id: `Q${i}`, framePath: [], shadowPath: [] })));
  for (const [i, loc] of locs.entries()) {
    const key = `${what}: ${loc.strategy} ${loc.value} ${loc.name || ''}`;
    const r = ours[`Q${i}`];
    expect([r.total, r.visible], key).toEqual(await counted(page, loc));
  }
  return locs.map((_, i) => ours[`Q${i}`]);
}

test('AUTO-08 decision 129 org markup: zero-height column headers, hidden lists and required markers are counted as Playwright counts them', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, NEW, base);
  await expect(page.getByRole('dialog', { name: 'New Opportunity', exact: true })).toBeVisible();
  const locs = [
    label('Stage'), label('Account Name'), label('Opportunity Name'), label('*Opportunity Name'), label('Close Date'),
    role('combobox', 'Stage'), role('combobox', 'Account Name'), role('textbox', 'Opportunity Name'), role('textbox', '*Opportunity Name'),
    role('columnheader', 'Stage'), role('listbox', 'Stage'), css('[aria-label="Stage"]'), css('input[name="Name"]'), xpath('//*[@aria-label="Account Name"]'),
  ];
  const r = await compare(page, sw, tabId, locs, 'org New Opportunity');
  // The numbers the owner's Playwright reproduction found (decision 129): Stage 3 total, 1 visible.
  expect([r[0].total, r[0].visible, r[0].status, r[0].uniqueness]).toEqual([3, 1, 'pass', 'visibleOnly']);
  expect([r[1].total, r[1].visible, r[1].uniqueness]).toEqual([3, 1, 'visibleOnly']);
  // Opportunity Name without the marker matches only the zero-height header: before decision 129 this was "1 visible".
  expect([r[2].total, r[2].visible, r[2].status]).toEqual([1, 0, 'hidden']);
  expect([r[3].status, r[3].uniqueness]).toEqual(['pass', 'unique']);
  expect([r[5].status, r[5].uniqueness, r[6].uniqueness, r[7].uniqueness]).toEqual(['pass', 'unique', 'unique', 'unique']);
  expect(r[8].status).toBe('none');
  // The header is in the accessibility tree but has no height; the closed list is not in the tree at all, so getByRole
  // does not find it (no match), while a CSS or XPath locator finds it hidden.
  expect([r[9].status, r[10].status]).toEqual(['hidden', 'none']);
  // Matches without a size are reported apart from the hidden ones.
  expect(r[0].sizeless).toBe(1);
  expect(r[11].total - r[11].visible).toBe(2);
});

test('AUTO-08 decision 129 a visibility-filtered locator: Playwright\'s strict mode fails without the filter, the verifier says so', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, NEW, base);
  const stage = page.getByLabel('Stage', { exact: true });
  await expect(stage).toHaveCount(3);
  // The owner's reproduction: an unfiltered click is a strict-mode violation.
  const err = await stage.click({ timeout: 1500 }).then(() => null, (e) => String(e.message));
  expect(err).toMatch(/strict mode violation/);
  await stage.filter({ visible: true }).click();
  const box = page.getByRole('combobox', { name: 'Stage', exact: true });
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  // While the list is open it carries the same aria-label and is drawn: the label locator then finds two visible elements.
  await expect(stage.filter({ visible: true })).toHaveCount(2);
  expect((await verify(sw, tabId, [{ id: 'O', ...label('Stage'), framePath: [], shadowPath: [] }])).O.visible).toBe(2);
  await box.click();
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  const [res] = Object.values(await verify(sw, tabId, [{ id: 'S', ...label('Stage'), framePath: [], shadowPath: [] }]));
  expect([res.total, res.visible, res.uniqueness]).toEqual([3, 1, 'visibleOnly']);
  const role1 = await verify(sw, tabId, [{ id: 'R', ...role('combobox', 'Stage'), framePath: [], shadowPath: [] }]);
  expect([role1.R.total, role1.R.visible, role1.R.uniqueness]).toEqual([1, 1, 'unique']);
  // The recorder's own count is not changed by decision 129: it still counts the zero-height header.
  const recorder = await sw.evaluate(async (id) => (await chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
    const th = document.querySelector('th[aria-label="Stage"]');
    return globalThis.TW.locators.isVisible(th);
  } }))[0].result, tabId);
  expect(recorder).toBe(true);
});

test('AUTO-08 decision 129 org markup: a zero-sized calendar host is not the target, the day buttons inside it are', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, NEW, base);
  // The button is named by its glyph; its title says what it is for.
  await page.getByTitle('Select a date for Close Date').click();
  await expect(page.getByRole('gridcell', { name: '15', exact: true })).toBeVisible();
  const r = await compare(page, sw, tabId, [css('lightning-calendar'), role('gridcell', '15'), role('grid', 'December 2026'), css('lightning-calendar [data-day="15"]')], 'calendar');
  expect([r[0].total, r[0].visible, r[0].status]).toEqual([1, 0, 'hidden']);
  // The host has visible content: the result says so, so the panel can point at the control inside.
  expect(r[0].hosts).toBe(1);
  expect([r[1].status, r[1].uniqueness, r[3].status]).toEqual(['pass', 'unique', 'pass']);
  expect(r[1].hosts).toBeUndefined();
});

/** Invented markup, then the locators to compare. Each case runs on the plain /errors page of the baseline fixtures. */
const CASES = {
  // A grid as on the org (decision 127, check C). A table of one header row and no body is no column header to Playwright.
  'a zero-height column header beside the control': ['<table role="grid"><thead><tr><th role="columnheader" aria-label="Stage" style="height:0;padding:0;border:0;font-size:0;line-height:0"><span>Stage</span></th></tr></thead><tbody><tr><td role="gridcell">x</td></tr></tbody></table><button role="combobox" aria-label="Stage">--None--</button><div role="listbox" aria-label="Stage" style="display:none"></div>',
    [label('Stage'), role('columnheader', 'Stage'), role('combobox', 'Stage'), role('listbox', 'Stage'), css('[aria-label="Stage"]'), xpath('//*[@aria-label="Stage"]')]],
  'a hidden list that keeps its options after closing': ['<button role="combobox" aria-label="Stage" aria-controls="l">--None--</button><div id="l" role="listbox" aria-label="Stage" style="display:none;visibility:hidden"><div role="option">Prospecting</div><div role="option">Closed Won</div></div>',
    [role('option', 'Prospecting'), role('listbox', 'Stage'), label('Stage'), css('[role=option]')]],
  'a required marker shown and hidden': ['<label for="a"><abbr title="required">*</abbr>Opportunity Name</label><input id="a" required><label for="b"><abbr title="required" aria-hidden="true">*</abbr>Close Date</label><input id="b" required>',
    [label('Opportunity Name'), label('*Opportunity Name'), role('textbox', 'Opportunity Name'), role('textbox', '*Opportunity Name'), label('Close Date'), label('*Close Date'), role('textbox', 'Close Date')]],
  'a visible control behind an open dialog': ['<label for="p">Name</label><input id="p"><div role="dialog" aria-modal="true" aria-label="Edit"><label for="d">Name</label><input id="d"></div>',
    [label('Name'), role('textbox', 'Name'), role('dialog', 'Edit'), css('input')]],
  'nested dialogs': ['<label for="p">Name</label><input id="p"><div role="dialog" aria-label="Edit"><label for="d1">Name</label><input id="d1"><div role="dialog" aria-label="Pick"><label for="d2">Name</label><input id="d2"></div></div>',
    [label('Name'), role('textbox', 'Name'), role('dialog', 'Pick')]],
  'display: contents is judged by what it holds': ['<div role="group" aria-label="Filled" style="display:contents"><button>Go</button></div><div role="group" aria-label="Empty" style="display:contents"></div><div role="group" aria-label="Text" style="display:contents">Only text</div>',
    [role('group', 'Filled'), role('group', 'Empty'), role('group', 'Text'), role('button', 'Go')]],
  'SVG elements with and without a size': ['<svg width="20" height="20" role="img" aria-label="Icon"><circle cx="10" cy="10" r="5"></circle></svg><svg width="20" height="0" role="img" aria-label="Flat"></svg><svg width="30" height="10"><line role="img" aria-label="Rule" x1="0" y1="5" x2="30" y2="5" stroke="black"></line></svg>',
    [role('img', 'Icon'), role('img', 'Flat'), role('img', 'Rule'), css('svg')]],
  'a zero-sized host with a drawn picker inside': ['<x-calendar style="display:block;width:0;height:0"><div style="position:absolute;width:200px;height:60px;background:#eee"><button>15</button></div></x-calendar><x-empty style="display:block;width:0;height:0"></x-empty>',
    [css('x-calendar'), css('x-empty'), role('button', '15'), xpath('//x-calendar//button')]],
  'existing behavior: transparent, hidden, off-screen and plain elements': ['<button style="opacity:0">Clear</button><button style="visibility:hidden">Hidden</button><button style="position:absolute;left:-9999px">Away</button><button>Save</button><button aria-hidden="true">Save</button><input placeholder="Search">',
    [role('button', 'Clear'), role('button', 'Hidden'), role('button', 'Away'), role('button', 'Save'), css('button'), xpath('//button[text()="Save"]'), { strategy: 'placeholder', value: 'Search' }]],
};

test('AUTO-08 decision 129 invented markup: total and visible counts equal Playwright\'s for every strategy', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  for (const [name, [html, locs]] of Object.entries(CASES)) {
    await page.evaluate((h) => { document.body.innerHTML = h; }, html);
    // Placeholders are compared through a CSS attribute selector in Playwright; the verifier has its own strategy.
    const asked = locs.map((l) => (l.strategy === 'placeholder' ? l : l));
    const ours = await verify(sw, tabId, asked.map((l, i) => ({ ...l, id: `Q${i}`, framePath: [], shadowPath: [] })));
    for (const [i, loc] of asked.entries()) {
      const theirs = loc.strategy === 'placeholder' ? await counted(page, css(`[placeholder="${loc.value}"]`)) : await counted(page, loc);
      expect([ours[`Q${i}`].total, ours[`Q${i}`].visible], `${name}: ${loc.strategy} ${loc.value} ${loc.name || ''}`).toEqual(theirs);
    }
  }
});

test('AUTO-08 decision 129 dialogs: the verifier says how many visible matches are in the open dialog and how many behind it', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate((h) => { document.body.innerHTML = h; }, CASES['a visible control behind an open dialog'][0]);
  let r = await verify(sw, tabId, [{ id: 'A', ...label('Name'), framePath: [], shadowPath: [] }]);
  expect([r.A.status, r.A.visible, r.A.inActiveDialog]).toEqual(['multiple', 2, 1]);
  await page.evaluate((h) => { document.body.innerHTML = h; }, CASES['nested dialogs'][0]);
  r = await verify(sw, tabId, [{ id: 'A', ...label('Name'), framePath: [], shadowPath: [] }]);
  // The last dialog is the active one: one match in it, two behind it (the page and the outer dialog).
  expect([r.A.status, r.A.visible, r.A.inActiveDialog]).toEqual(['multiple', 3, 1]);
  await page.evaluate(() => { document.body.innerHTML = '<label for="p">Name</label><input id="p">'; });
  r = await verify(sw, tabId, [{ id: 'A', ...label('Name'), framePath: [], shadowPath: [] }]);
  expect([r.A.status, r.A.uniqueness, r.A.inActiveDialog]).toEqual(['pass', 'unique', undefined]);
});

test('AUTO-08 decision 129 Highlight marks the element the count calls visible, and scrolls to it', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, NEW, base);
  await expect(page.getByRole('dialog', { name: 'New Opportunity', exact: true })).toBeVisible();
  const hl = (loc) => sw.evaluate(async ({ id, loc }) => (await chrome.scripting.executeScript({ target: { tabId: id }, args: [loc], func: (l) => {
    const out = globalThis.TW.verifier.highlight(l, { ownPath: [] });
    globalThis.TW.verifier.clear();
    return out;
  } }))[0].result, { id: tabId, loc: { ...loc, framePath: [], shadowPath: [] } });
  const stage = await hl(label('Stage'));
  // Three boxes: the zero-height header dashed, the button solid, the closed list dashed; the button is the target.
  expect(stage.count).toBe(3);
  expect(stage.boxes.map((b) => [b.n, b.visible, b.tag])).toEqual([[1, false, 'th'], [2, true, 'button'], [3, false, 'div']]);
  expect(stage.target).toBe(2);
  const name = await hl(label('Opportunity Name'));
  expect([name.count, name.boxes.map((b) => b.visible), name.target]).toEqual([1, [false], null]);
});

test('AUTO-08 decision 129 Verify locators in the panel: a locator that needs a visibility filter is not shown as an unconditional pass', async ({ context, sw, extensionId, consoleErrors }) => {
  const { tabId } = await openFixture(context, sw, NEW, base);
  const at = { framePath: [], shadowPath: [] };
  const run = {
    id: 'auto-d129', createdAt: Date.now(), framework: 'playwright', frameworkLabel: 'Playwright', language: 'TypeScript', caseIds: ['TC-001'],
    files: [{ path: 'tests/a.spec.ts', name: 'a.spec.ts', role: 'spec', content: "test('TC-001 create', async ({ page }) => {});\n" }],
    locators: [{ id: 'S1', intent: 'Stage', ...label('Stage'), ...at }, { id: 'S2', intent: 'Stage', ...role('combobox', 'Stage'), ...at }, { id: 'S3', intent: 'Opportunity Name', ...label('Opportunity Name'), ...at }],
    gaps: [], assumptions: [], deviations: [], issues: [], missingCases: [], warnings: [], recordingGaps: [], maskMap: [],
  };
  await sw.evaluate(async (r) => chrome.storage.local.set({ automation: r }), run);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Automation' }).click();
  const section = panel.locator('#verify-section');
  await section.getByRole('button', { name: 'Verify locators' }).click();
  const row = (id) => section.getByRole('region', { name: 'Locator results' }).getByRole('row').filter({ has: panel.getByRole('rowheader', { name: new RegExp(`^${id}`) }) });
  await expect(row('S1')).toContainText('3 matches, 1 visible');
  await expect(row('S1')).toContainText('Only with a visibility filter');
  await expect(row('S1')).toContainText('strict mode');
  await expect(row('S2')).toContainText('1 visible');
  await expect(row('S2')).not.toContainText('visibility filter');
  await expect(row('S3')).toContainText('1 matches, none visible');
  await expect(row('S3')).toContainText('no width or no height');
  // Highlight names the box Verify counted as visible.
  await row('S1').getByRole('button', { name: 'Highlight S1' }).click();
  await expect(section.getByText('S1: 3 matches outlined and numbered on the page (dashed: hidden). Number 2 is the visible one.')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});
