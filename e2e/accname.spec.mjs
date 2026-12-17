// AUTO-08 / owner decision 112: the verifier against Playwright's own locator engine, in a real browser. Every case asks
// both the same question on the same page; Playwright decides what is right. No expectation here says that a required
// field has an asterisk in its name: the markup of each case decides, and both engines have to agree on it.
// These pages are fixtures. They say nothing about the names a real Salesforce org computes (sandbox runbook M1); the
// "org markup" cases repeat markup that was read on one.
import { test, expect, openFixture, openPanel, FIXTURE } from './fixtures.mjs';

/** Ask the verifier, in the extension's own world and in every frame, as "Verify locators" does. */
const verify = (sw, tabId, locators) => sw.evaluate(async ({ tabId, locators }) => {
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, args: [locators], func: (locs) => globalThis.TW.verifier.verifyHere(locs) });
  return Object.fromEntries(res.flatMap((r) => (r.result ? r.result.results : [])).map((r) => [r.id, r]));
}, { tabId, locators });

/** Ask Playwright with the exact form that generated scripts use. */
function ask(scope, loc) {
  let at = scope;
  for (const f of loc.framePath || []) at = at.frameLocator(f.selector);
  for (const s of loc.shadowPath || []) at = at.locator(s.host);
  const l = loc.strategy === 'label' ? at.getByLabel(loc.value, { exact: true }) : at.getByRole(loc.value, loc.name ? { name: loc.name, exact: true } : {});
  return l.filter({ visible: true }).count();
}

const role = (value, name, over = {}) => ({ strategy: 'role', value, name, ...over });
const label = (value, over = {}) => ({ strategy: 'label', value, ...over });
const STAR = '<abbr class="slds-required" title="required">*</abbr>';

/** Markup, then [locator, visible matches]. */
const CASES = {
  'a visible marker in the label is part of the name': [`<label for="a">${STAR}Opportunity Name</label><input id="a" required>`, [
    [role('textbox', 'Opportunity Name'), 0], [role('textbox', '*Opportunity Name'), 1], [label('Opportunity Name'), 0], [label('*Opportunity Name'), 1]]],
  'a marker after the label text': [`<label for="a">Opportunity Name ${STAR}</label><input id="a" required>`, [
    [role('textbox', 'Opportunity Name'), 0], [role('textbox', 'Opportunity Name *'), 1], [label('Opportunity Name *'), 1]]],
  'a marker hidden with aria-hidden is not in the name, but getByLabel still reads it': [`<label for="a"><abbr title="required" aria-hidden="true">*</abbr>Opportunity Name</label><input id="a" required>`, [
    [role('textbox', 'Opportunity Name'), 1], [role('textbox', '*Opportunity Name'), 0], [label('Opportunity Name'), 0], [label('*Opportunity Name'), 1]]],
  'a marker that is not displayed': [`<label for="a"><abbr title="required" style="display:none">*</abbr>Opportunity Name</label><input id="a" required>`, [
    [role('textbox', 'Opportunity Name'), 1], [role('textbox', '*Opportunity Name'), 0]]],
  'a marker drawn by CSS': [`<style>.req::before{content:"*"}</style><label for="a" class="req">Opportunity Name</label><input id="a" required>`, [
    [role('textbox', 'Opportunity Name'), 0], [role('textbox', '*Opportunity Name'), 1], [label('Opportunity Name'), 1]]],
  'required without any marker': ['<label for="a">Opportunity Name</label><input id="a" required aria-required="true">', [
    [role('textbox', 'Opportunity Name'), 1], [role('textbox', '*Opportunity Name'), 0], [label('Opportunity Name'), 1]]],
  'a marker outside the label': [`<label for="a">Opportunity Name</label>${STAR}<input id="a" required>`, [[role('textbox', 'Opportunity Name'), 1], [label('Opportunity Name'), 1]]],
  'an optional field': ['<label for="a">Account Name</label><input id="a">', [[role('textbox', 'Account Name'), 1], [role('textbox', '*Account Name'), 0], [label('Account Name'), 1]]],
  'aria-label wins over a marked label': [`<label for="a">${STAR}Close Date</label><input id="a" aria-label="Close Date">`, [
    [role('textbox', 'Close Date'), 1], [role('textbox', '*Close Date'), 0], [label('Close Date'), 1], [label('*Close Date'), 0]]],
  'aria-label with its own asterisk': ['<input aria-label="* Close Date">', [[role('textbox', 'Close Date'), 0], [role('textbox', '* Close Date'), 1], [label('* Close Date'), 1]]],
  'aria-labelledby with a marker': [`<span id="l">${STAR}Stage</span><button role="combobox" aria-labelledby="l">--None--</button>`, [
    [role('combobox', 'Stage'), 0], [role('combobox', '*Stage'), 1], [label('Stage'), 0], [label('*Stage'), 1]]],
  'aria-labelledby with two parts': ['<span id="l1">Stage</span><span id="l2">required</span><button role="combobox" aria-labelledby="l1 l2">--None--</button>', [
    [role('combobox', 'Stage'), 0], [role('combobox', 'Stage required'), 1], [label('Stage'), 1], [label('Stage required'), 0]]],
  'aria-labelledby that names a hidden element': [`<span id="l" hidden>${STAR}Stage</span><button role="combobox" aria-labelledby="l">--None--</button>`, [[role('combobox', '*Stage'), 1], [role('combobox', 'Stage'), 0]]],
  'two fields with the same label': [`<label for="a">${STAR}Name</label><input id="a"><label for="b">${STAR}Name</label><input id="b">`, [[role('textbox', '*Name'), 2], [role('textbox', 'Name'), 0], [label('*Name'), 2]]],
  'the same label, required and optional: only one is meant': [`<label for="a">${STAR}Name</label><input id="a"><label for="b">Name</label><input id="b">`, [[role('textbox', 'Name'), 1], [role('textbox', '*Name'), 1], [label('Name'), 1]]],
  'a wrapping label with a control in it': [`<label>${STAR}Private <input type="checkbox"></label>`, [[role('checkbox', '*Private'), 1], [role('checkbox', 'Private'), 0]]],
  'a real asterisk in a button': ['<button>* Required fields</button><button>Save</button>', [[role('button', '* Required fields'), 1], [role('button', 'Required fields'), 0], [role('button', 'Save'), 1]]],
  'an element drawn but hidden from the accessibility tree': ['<button aria-hidden="true">Save</button>', [[role('button', 'Save'), 0]]],
  'a hidden copy is not a second match': ['<button>Save</button><div style="display:none"><button>Save</button></div>', [[role('button', 'Save'), 1]]],
  'a cell of a grid is a gridcell': ['<table role="grid"><tr><td>Acme</td></tr></table><table><tr><td>Plain</td></tr></table>', [[role('cell', 'Acme'), 0], [role('gridcell', 'Acme'), 1], [role('cell', 'Plain'), 1]]],
  'roles that HTML gives without an attribute': ['<nav aria-label="Main">Menu</nav><table><tr><th>Stage</th><th>Amount</th></tr></table>', [[role('navigation', 'Main'), 1], [role('columnheader', 'Stage'), 1]]],
  // Markup of the New Opportunity dialog on a real Developer Edition org, read by a browser agent on 2026-12-17 and
  // sanitized. This checks what Playwright does with such markup here; it is not a test on that org.
  'org markup, Opportunity Name and Close Date: the marker is hidden': ['<label for="input-1"><abbr class="slds-required" part="required" aria-hidden="true" title="required">*</abbr>Opportunity Name</label><input id="input-1" maxlength="120" name="Name" required type="text"><label for="input-2"><abbr class="slds-required" aria-hidden="true" title="required">*</abbr>Close Date</label><input type="text" id="input-2" name="CloseDate" required>', [
    [role('textbox', 'Opportunity Name'), 1], [role('textbox', '*Opportunity Name'), 0], [role('textbox', 'Close Date'), 1], [label('Opportunity Name'), 0], [label('*Opportunity Name'), 1]]],
  'org markup, Stage: the marker is not hidden, but aria-label wins': ['<label for="combobox-button-3"><abbr class="slds-required" part="required" title="required">*</abbr>Stage</label><button id="combobox-button-3" type="button" aria-haspopup="listbox" role="combobox" aria-label="Stage" aria-required="true">--None--</button>', [
    [role('combobox', 'Stage'), 1], [role('combobox', '*Stage'), 0], [label('Stage'), 1], [label('*Stage'), 0]]],
  'org markup, Account Name and Amount': ['<label for="combobox-input-4" id="input-5">Account Name</label><input id="combobox-input-4" type="text" role="combobox" placeholder="Search Accounts..." aria-label="Account Name"><label for="input-6">Amount</label><input id="input-6" inputmode="decimal" name="Amount" role="spinbutton" step="any" type="text">', [
    [role('combobox', 'Account Name'), 1], [role('spinbutton', 'Amount'), 1], [role('textbox', 'Amount'), 0], [label('Amount'), 1]]],
  'placeholder and title as the last resort': ['<input placeholder="Search Accounts..."><input title="Amount" placeholder="0">', [[role('textbox', 'Search Accounts...'), 1], [role('textbox', 'Amount'), 1]]],
};

/** An open and a closed shadow root with a marked field each; the closed one is out of every script's reach. */
const SHADOW = (star) => {
  const host = document.createElement('c-field');
  host.attachShadow({ mode: 'open' }).innerHTML = `<label for="a">${star}Amount</label><input id="a"><label for="b">Discount</label><input id="b">`;
  document.body.replaceChildren(host);
};

test('AUTO-08 decision 112 the verifier counts what Playwright counts: markers, ARIA names, optional and duplicate labels', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  for (const [name, [html, asked]] of Object.entries(CASES)) {
    await page.evaluate((h) => { document.body.innerHTML = h; }, html);
    const locators = asked.map(([l], i) => ({ ...l, id: `Q${i}` }));
    const ours = await verify(sw, tabId, locators);
    for (const [i, [loc, want]] of asked.entries()) {
      const what = `${name}: ${loc.strategy} ${loc.value} ${loc.name || ''}`;
      expect(await ask(page, loc), `Playwright, ${what}`).toBe(want);
      expect(ours[`Q${i}`].visible, `verifier, ${what}`).toBe(want);
    }
  }
  // What the panel can say when only the human-readable label is there.
  await page.evaluate((h) => { document.body.innerHTML = h; }, CASES['a visible marker in the label is part of the name'][0]);
  const r = await verify(sw, tabId, [{ id: 'A', ...role('textbox', 'Opportunity Name') }, { id: 'B', ...role('textbox', 'No such field') }, { id: 'C', ...label('Opportunity Name') }]);
  expect([r.A.status, r.A.seenAs, r.B.status, r.B.seenAs, r.C.seenAs]).toEqual(['none', ['*Opportunity Name'], 'none', undefined, ['*Opportunity Name']]);
});

test('AUTO-08 decision 112 the same names inside shadow roots and iframes, and only there', async ({ context, sw }) => {
  const { page, tabId } = await openFixture(context, sw, '/errors');
  await page.evaluate(SHADOW, STAR);
  const inHost = { shadowPath: [{ host: 'c-field' }] };
  for (const [loc, want] of [[role('textbox', '*Amount'), 1], [role('textbox', 'Amount'), 0], [role('textbox', '*Amount', inHost), 1], [role('textbox', 'Amount', inHost), 0], [role('textbox', 'Discount', inHost), 1], [label('*Amount', inHost), 1]]) {
    expect([await ask(page, loc), (await verify(sw, tabId, [{ id: 'S', ...loc }])).S.visible], JSON.stringify(loc)).toEqual([want, want]);
  }

  // The same required field in the page and in a frame: each scope finds its own.
  await page.evaluate(({ url, star }) => { document.body.innerHTML = `<label for="a">${star}Opportunity Name</label><input id="a"><iframe name="inner" src="${url}"></iframe>`; }, { url: `${FIXTURE}/lightning/o/Opportunity/new`, star: STAR });
  const inFrame = { framePath: [{ selector: 'iframe[name="inner"]' }] };
  await expect(page.frameLocator('iframe[name="inner"]').getByLabel('Contact Email')).toBeVisible();
  for (const [loc, want] of [[role('textbox', '*Opportunity Name'), 1], [role('textbox', '*Opportunity Name', inFrame), 1], [role('textbox', 'Opportunity Name', inFrame), 0], [role('textbox', '*Close Date'), 0], [role('textbox', '*Close Date', inFrame), 1], [role('combobox', '*Stage', inFrame), 1], [role('textbox', 'Account Name', inFrame), 0], [role('combobox', 'Account Name', inFrame), 1]]) {
    const ours = async () => ((await verify(sw, tabId, [{ id: 'F', ...loc }])).F || {}).visible;
    expect(await ask(page, loc), JSON.stringify(loc)).toBe(want);
    await expect.poll(ours, { message: JSON.stringify(loc) }).toBe(want); // a new frame learns its own path a moment later
  }
});

for (const pathname of ['/lightning/o/Opportunity/new', '/lightning/o/Opportunity/list', '/lightning/r/Opportunity/006Hn00000AbCdEIAV/view', '/lightning/n/Interactions', '/apex/sb?id=a0x000000000001AAA', '/apex/sb?frame=1', '/errors']) {
  test(`AUTO-08 decision 112 every role and name on ${pathname} is the same for the verifier and Playwright`, async ({ context, sw }) => {
    const { page, tabId } = await openFixture(context, sw, pathname);
    await page.waitForTimeout(800);
    // Number every element, open shadow roots included, and let the verifier name the ones that have a role.
    const pairs = await sw.evaluate(async (id) => (await chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
      const { locators: L, accname: A, verifier: V } = globalThis.TW;
      const els = V.find({ strategy: 'css', value: '*' }).elements.filter((e) => { for (let r = e.getRootNode(); r.host; r = r.host.getRootNode()) if (r.mode === 'closed') return false; return true; });
      els.forEach((e, i) => e.setAttribute('data-tw-e', String(i)));
      const roles = ['button', 'link', 'textbox', 'searchbox', 'spinbutton', 'combobox', 'checkbox', 'radio', 'option', 'tab', 'heading', 'dialog', 'menuitem', 'listbox', 'grid', 'tablist', 'listitem', 'list', 'row', 'cell', 'gridcell', 'columnheader', 'table', 'form', 'navigation', 'img', 'switch', 'treeitem'];
      const named = els.filter((e) => roles.includes(A.roleOf(e)) && L.isVisible(e) && !A.hidden(e)).map((e) => ({ role: A.roleOf(e), name: A.nameOf(e), e: e.getAttribute('data-tw-e') }));
      const out = {};
      for (const n of named) (out[JSON.stringify([n.role, n.name])] = out[JSON.stringify([n.role, n.name])] || []).push(n.e);
      const found = Object.fromEntries(Object.keys(out).map((k) => { const [value, name] = JSON.parse(k); return [k, name ? V.find({ strategy: 'role', value, name }).elements.filter((e) => L.isVisible(e) && !A.hidden(e) && e.hasAttribute('data-tw-e')).map((e) => e.getAttribute('data-tw-e')) : out[k]]; }));
      return found;
    } }))[0].result, tabId);
    expect(Object.keys(pairs).length).toBeGreaterThan(1);
    for (const [key, ours] of Object.entries(pairs)) {
      const [r, name] = JSON.parse(key);
      const l = name ? page.getByRole(r, { name, exact: true }) : page.getByRole(r);
      const theirs = await l.filter({ visible: true }).evaluateAll((els) => els.map((e) => e.getAttribute('data-tw-e')));
      if (name) expect(theirs.sort(), key).toEqual([...ours].sort());
      else {
        // No name for the verifier: Playwright must not know one either.
        const withName = await page.getByRole(r, { name: /./ }).evaluateAll((els) => els.map((e) => e.getAttribute('data-tw-e')));
        expect(ours.filter((e) => withName.includes(e)), key).toEqual([]);
      }
    }
  });
}

test('AUTO-08 decision 112 Verify locators in the panel: the label of a required field fails and says which name the page has', async ({ context, sw, extensionId, consoleErrors }) => {
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const at = { framePath: [], shadowPath: [] };
  const run = {
    id: 'auto-names', createdAt: Date.now(), framework: 'playwright', frameworkLabel: 'Playwright', language: 'TypeScript', caseIds: ['TC-001'],
    files: [{ path: 'tests/a.spec.ts', name: 'a.spec.ts', role: 'spec', content: "test('TC-001 create', async ({ page }) => {});\n" }],
    locators: [{ id: 'N1', intent: 'Opportunity Name', ...role('textbox', 'Opportunity Name'), ...at }, { id: 'N2', intent: 'Account Name', ...role('combobox', 'Account Name'), ...at }],
    gaps: [], assumptions: [], deviations: [], issues: [], missingCases: [], warnings: [], recordingGaps: [], maskMap: [],
  };
  await sw.evaluate(async (r) => chrome.storage.local.set({ automation: r }), run);
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Automation' }).click();
  const verify = panel.locator('#verify-section');
  await verify.getByRole('button', { name: 'Verify locators' }).click();
  const row = (id) => verify.getByRole('region', { name: 'Locator results' }).getByRole('row').filter({ has: panel.getByRole('rowheader', { name: new RegExp(`^${id}`) }) });
  await expect(row('N1')).toContainText('No match: 0 matches');
  await expect(row('N1')).toContainText('The page shows this label, but a script looks for the exact name, and here that is "*Opportunity Name".');
  await expect(row('N2')).toContainText('1 visible');
  await expect(row('N2')).not.toContainText('The page shows this label');
  expect(consoleErrors).toEqual([]);
});
