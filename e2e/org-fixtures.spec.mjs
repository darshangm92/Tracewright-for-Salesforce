// Owner decisions 117 and 118: the org fixtures (test-pages-org/) keep the counts that were read on a Developer Edition org
// on 2026-12-17, each in the place it was read for (the page, the dialog, the five fields). If a page changes so that one
// differs, the page is wrong, not the number. The pages were built to give these numbers, so this says nothing new about
// the org; it keeps the pages honest. What was not read is not asserted here. How Stage's closed list is hidden was read on
// 2026-12-18 (check B, owner decision 127) and is asserted below.
import { test, expect, openFixture } from './fixtures.mjs';
import { compareEveryName, withoutSize } from './accname-compare.mjs';
import { startOrgFixtureServer } from '../tools/fixture-server-org.mjs';

let server;
let base;
test.beforeAll(async () => { server = await startOrgFixtureServer(); base = `http://localhost:${server.port}`; });
test.afterAll(async () => { await server.close(); });

const NEW = '/lightning/o/Opportunity/new?count=1&useRecordTypeCheck=1';

/** Field, role, then total/visible matches on the page: role + name, label; label inside the dialog (total); "*label". */
const SEEN = [
  ['Opportunity Name', 'textbox', '1/1', '1/0', 0, '1/1'],
  ['Close Date', 'textbox', '1/1', '1/0', 0, '1/1'],
  ['Stage', 'combobox', '1/1', '3/1', 2, '0/0'],
  ['Account Name', 'combobox', '1/1', '3/1', 2, null],
  ['Amount', 'spinbutton', '1/1', '1/1', 1, null],
];

test('decisions 117 and 118 the New Opportunity fixture keeps the match counts that were read on the org', async ({ context, sw }) => {
  const { page } = await openFixture(context, sw, NEW, base);
  const box = page.getByRole('dialog', { name: 'New Opportunity', exact: true });
  await expect(box).toBeVisible();
  const count = async (l) => `${await l.count()}/${await l.filter({ visible: true }).count()}`;
  for (const [name, role, byRole, byLabel, inDialog, starred] of SEEN) {
    const target = page.getByRole(role, { name, exact: true });
    expect(await count(target), `role ${name}`).toBe(byRole);
    expect(await box.getByRole(role, { name, exact: true }).count(), `role ${name} is in the dialog`).toBe(1);
    expect(await count(page.getByLabel(name, { exact: true })), `label ${name}`).toBe(byLabel);
    expect(await box.getByLabel(name, { exact: true }).count(), `label ${name} in the dialog`).toBe(inDialog);
    if (starred === null) continue;
    expect(await page.getByRole(role, { name: `*${name}`, exact: true }).count(), `role *${name}`).toBe(0);
    expect(await count(page.getByLabel(`*${name}`, { exact: true })), `label *${name}`).toBe(starred);
  }
  // The other facts of the evidence that a locator can lean on, read for the whole page.
  for (const [css, n] of [['input[name="Name"]', 1], ['input[name="CloseDate"]', 1], ['input[name="Amount"]', 1], ['[name="StageName"], [name="AccountId"]', 0],
    ['[data-target-selection-name="sfdc:RecordField.Opportunity.StageName"] button[role="combobox"]', 1], ['records-record-layout-item[field-label="Stage"] button', 1], ['[aria-label="Stage"]', 3],
    ...['Opportunity Name', 'Account Name', 'Stage', 'Close Date'].map((c) => [`input[type="range"][aria-label="${c} column width"]`, 1]), ['div.auraErrorBox[role="dialog"]', 1]]) {
    expect(await page.locator(css).count(), css).toBe(n);
  }
  // Read for the dialog only: the org's page has 6 native shadow roots elsewhere, which the fixture does not imitate.
  expect(await box.evaluate((d) => [d, ...d.querySelectorAll('*')].filter((e) => e.shadowRoot).length), 'native shadow roots in the dialog').toBe(0);
  expect(await box.locator('iframe').count(), 'iframes in the dialog').toBe(0);
  // Read for the five fields only.
  for (const api of ['Name', 'CloseDate', 'StageName', 'AccountId', 'Amount']) {
    const field = page.locator(`[data-target-selection-name="sfdc:RecordField.Opportunity.${api}"]`);
    expect(await field.count(), api).toBe(1);
    expect(await field.evaluate((e) => e.matches('[data-testid]') || !!e.querySelector('[data-testid]')), `data-testid on ${api}`).toBe(false);
  }
  const stage = page.locator('td[role="gridcell"]').filter({ hasText: /^(Prospecting|Qualification|Needs Analysis|Proposal|Closed Won|Closed Lost)$/ });
  expect(await stage.count(), 'Stage cells').toBe(14);
});

test('decision 117 M4 on org markup: page name, verifier and recorder agree on the five fields, as on the org', async ({ context, sw }) => {
  const { tabId } = await openFixture(context, sw, NEW, base);
  const got = await sw.evaluate(async (id) => (await chrome.scripting.executeScript({ target: { tabId: id }, func: () => ['input[name="Name"]', 'input[name="CloseDate"]', 'button[aria-label="Stage"]', 'input[aria-label="Account Name"]', 'input[name="Amount"]'].map((css) => {
    const el = document.querySelector(css);
    const { accname: A, locators: L } = globalThis.TW;
    return [[A.nameOf(el), A.roleOf(el)], [L.accessibleName(el), L.roleOf(el)]];
  }) }))[0].result, tabId);
  expect(got).toEqual(SEEN.map(([name, role]) => [[name, role], [name, role]]));
});

for (const pathname of [NEW, '/lightning/o/Opportunity/list?filterName=Recent', '/lightning/o/Case/new', '/lightning/r/Opportunity/006Hn00000Row01IAV/view']) {
  test(`AUTO-08 decision 117 every role and name on org markup ${pathname.split('?')[0]} is the same for the verifier and Playwright`, async ({ context, sw }) => {
    const { page, tabId } = await openFixture(context, sw, pathname, base);
    await page.waitForTimeout(800);
    await compareEveryName(page, sw, tabId, { boxRule: true });
  });
}

test('AUTO-08 decisions 118, 123, 127 and 129 elements without a size: the recorder still counts them as visible; the verifier and Playwright do not', async ({ context, sw }) => {
  // Decision 127: the closed lists are display:none, as read on the org (checks B and C), so they are not on this list; on
  // the org, too, the extension did not count them. The zero-height column headers it did count (check C). Decision 129
  // changed the verifier only: the recorder's rule (matchCount, candidate ranking) still counts these elements.
  const { page, tabId } = await openFixture(context, sw, NEW, base);
  await expect(page.getByRole('dialog', { name: 'New Opportunity', exact: true })).toBeVisible();
  const verifierSees = await sw.evaluate(async (id) => (await chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
    const { verifier: V } = globalThis.TW;
    return [...document.querySelectorAll('th[role=columnheader], thead tr')].filter((e) => V.drawn(e)).length;
  } }))[0].result, tabId);
  expect(verifierSees).toBe(0);
  expect(await withoutSize(sw, tabId)).toEqual([
    'columnheader Account Name', 'columnheader Close Date', 'columnheader Opportunity Name', 'columnheader Stage',
    'row Opportunity Name Account Name Stage Close Date',
  ]);
  for (const [role, name, n] of [['columnheader', 'Stage', 1], ['listbox', 'Stage', 0], ['listbox', 'Account Name', 0]]) {
    const l = page.getByRole(role, { name, exact: true });
    expect([await l.count(), await l.filter({ visible: true }).count()], `${role} ${name}`).toEqual([n, 0]);
  }
});

test('decision 127 check B: Stage\'s closed list as it was read on the org, before and after it was opened', async ({ context, sw }) => {
  const { page } = await openFixture(context, sw, NEW, base);
  const field = page.locator('[role=dialog] [data-target-selection-name$=".StageName"]');
  await expect(field).toBeVisible();
  // The same reads as the owner's console line (no field values).
  const read = () => field.evaluate((c) => {
    const b = c.querySelector('button[role=combobox]');
    const l = c.querySelector('[role=listbox]');
    const s = l && getComputedStyle(l);
    const r = l && l.getBoundingClientRect();
    return { controls: c.querySelectorAll('input,select,textarea').length, wrapperClass: c.querySelectorAll('.test-id__field-value').length, expanded: b.getAttribute('aria-expanded'),
      listFound: !!l, listDisplay: s.display, listVisibility: s.visibility, listOverflow: s.overflow, listSize: `${r.width}x${r.height}`, options: l.querySelectorAll('[role=option]').length };
  });
  const closed = { controls: 0, wrapperClass: 1, expanded: 'false', listFound: true, listDisplay: 'none', listVisibility: 'hidden', listOverflow: 'visible', listSize: '0x0' };
  expect(await read(), 'B1, before it was opened').toEqual({ ...closed, options: 0 });
  const stage = page.getByRole('combobox', { name: 'Stage', exact: true });
  await stage.click();
  await expect(stage).toHaveAttribute('aria-expanded', 'true');
  await stage.click();
  await expect(stage).toHaveAttribute('aria-expanded', 'false');
  // The org's list kept 11 options; this one has the 6 FILLED IN values, and keeps them.
  expect(await read(), 'B2, after it was opened and closed').toEqual({ ...closed, options: 6 });
  await expect(stage).toHaveText('--None--');
});
