// AUTO-08 / owner decision 112: every role and name on a page, element by element, for the verifier and for Playwright.
import { expect } from './fixtures.mjs';

const ROLES = ['button', 'link', 'textbox', 'searchbox', 'spinbutton', 'combobox', 'checkbox', 'radio', 'option', 'tab', 'heading', 'dialog', 'menuitem', 'listbox', 'grid', 'tablist', 'listitem', 'list', 'row', 'cell', 'gridcell', 'columnheader', 'table', 'form', 'navigation', 'img', 'switch', 'treeitem'];

/**
 * Both engines must name the same elements.
 * @param {{boxRule?:boolean}} [opts] boxRule (decision 118): the page has elements without a size. The extension counts
 *   them as visible (decision 7), Playwright does not, so the extension's side gets Playwright's rule as well: an element
 *   counts when its box has a width and a height. What this leaves out is listed by `withoutSize()`.
 */
export async function compareEveryName(page, sw, tabId, { boxRule = false } = {}) {
  // Number every element, open shadow roots included, and let the verifier name the ones that have a role.
  const pairs = await sw.evaluate(async ({ id, roles, boxRule }) => (await chrome.scripting.executeScript({ target: { tabId: id }, args: [roles, boxRule], func: (roles, boxRule) => {
    const { locators: L, accname: A, verifier: V } = globalThis.TW;
    const els = V.find({ strategy: 'css', value: '*' }).elements.filter((e) => { for (let r = e.getRootNode(); r.host; r = r.host.getRootNode()) if (r.mode === 'closed') return false; return true; });
    els.forEach((e, i) => e.setAttribute('data-tw-e', String(i)));
    const counts = (e) => { const b = e.getBoundingClientRect(); return L.isVisible(e) && !A.hidden(e) && (!boxRule || (b.width > 0 && b.height > 0)); };
    const named = els.filter((e) => roles.includes(A.roleOf(e)) && counts(e)).map((e) => ({ role: A.roleOf(e), name: A.nameOf(e), e: e.getAttribute('data-tw-e') }));
    const out = {};
    for (const n of named) (out[JSON.stringify([n.role, n.name])] = out[JSON.stringify([n.role, n.name])] || []).push(n.e);
    const found = Object.fromEntries(Object.keys(out).map((k) => { const [value, name] = JSON.parse(k); return [k, name ? V.find({ strategy: 'role', value, name }).elements.filter((e) => counts(e) && e.hasAttribute('data-tw-e')).map((e) => e.getAttribute('data-tw-e')) : out[k]]; }));
    return found;
  } }))[0].result, { id: tabId, roles: ROLES, boxRule });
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
}

/**
 * Decisions 118 and 123: the elements with a role that the extension counts as visible although their box has no width or no
 * height, as "role name", sorted. Whether they should count is an open owner decision.
 */
export async function withoutSize(sw, tabId) {
  return sw.evaluate(async ({ id, roles }) => (await chrome.scripting.executeScript({ target: { tabId: id }, args: [roles], func: (roles) => {
    const { locators: L, accname: A, verifier: V } = globalThis.TW;
    const empty = (e) => { const b = e.getBoundingClientRect(); return !(b.width > 0 && b.height > 0); };
    return V.find({ strategy: 'css', value: '*' }).elements.filter((e) => roles.includes(A.roleOf(e)) && L.isVisible(e) && !A.hidden(e) && empty(e)).map((e) => `${A.roleOf(e)} ${A.nameOf(e)}`.trim()).sort();
  } }))[0].result, { id: tabId, roles: ROLES });
}
