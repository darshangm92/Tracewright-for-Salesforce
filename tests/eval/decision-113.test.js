// Owner decision 113: declared locators against the locator expressions that run. Nothing missing is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { locatorUses, reconcile, commentedUses } from '../../tools/eval/locator-sources.js';

const brief = (u) => [u.strategy, u.value, ...(u.name ? [u.name] : [])];
const uses = (src, lang) => locatorUses(src, lang).map((u) => (u.unresolved ? ['unresolved', u.unresolved] : brief(u)));

test('decision 113 locators of every framework and language are read from the code', () => {
  assert.deepEqual(uses(`
    const frame = page.frameLocator('iframe[name="sb"]');
    await frame.getByRole('button', { name: 'Calculate', exact: true }).click();
    await page.locator("xpath=//a[.='x']").click();
    await page.getByLabel('Amount', { exact: true }).fill('5');`, 'TypeScript'),
  [['frame', 'iframe[name="sb"]'], ['role', 'button', 'Calculate'], ['xpath', "//a[.='x']"], ['label', 'Amount']]);
  assert.deepEqual(uses('page.get_by_role("option", name="Web", exact=True).click()\nvisible_unique(driver, (By.CSS_SELECTOR, "#f > input"))\ndriver.find_element(By.XPATH, "//b")', 'Python'),
    [['role', 'option', 'Web'], ['css', '#f > input'], ['xpath', '//b']]);
  assert.deepEqual(uses('var d = Page.GetByRole(AriaRole.Dialog, new() { Name = "New Opportunity", Exact = true });\nVisibleUnique(driver, By.CssSelector("nav[role=\'navigation\']"));', 'C#'),
    [['role', 'dialog', 'New Opportunity'], ['css', "nav[role='navigation']"]]);
  assert.deepEqual(uses('page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Save").setExact(true)).click();\nd.findElements(By.cssSelector("[data-testid=\\"save\\"]"));', 'Java'),
    [['role', 'button', 'Save'], ['css', '[data-testid="save"]']]);
});

test('decision 113 comments and texts are not code; the frame and the line are kept', () => {
  const src = "// page.getByRole('button', { name: 'Old' })\nconst t = \"page.locator('x')\";\nconst f = page.frameLocator('#a');\nf.getByText('Go');";
  const found = locatorUses(src, 'TypeScript');
  assert.deepEqual(found.map((u) => [u.line, ...brief(u)]), [[3, 'frame', '#a'], [4, 'text', 'Go']]);
  assert.deepEqual(found[1].framePath, ['#a']);
  assert.deepEqual(commentedUses(src, 'TypeScript').map(brief), [['role', 'button', 'Old']]);
  assert.deepEqual(commentedUses('// verify the Quantity field', 'TypeScript'), []); // prose is no locator
});

test('decision 113 a value is followed only to one plain text in the same file; anything else stays unresolved', () => {
  assert.deepEqual(uses('source = "Web"\npage.get_by_role("option", name=source, exact=True)', 'Python'), [['role', 'option', 'Web']]);
  assert.deepEqual(locatorUses('source = "Web"\npage.get_by_role("option", name=source)', 'Python')[0].via, ['source']);
  const why = (s, l = 'TypeScript') => locatorUses(s, l)[0].unresolved;
  assert.match(why('page.locator(`#row-${i}`)'), /built from parts/);
  assert.match(why("page.locator('#row-' + i)"), /built from parts/);
  assert.match(why("let s = '#a'; s = '#b'; page.locator(s)"), /set 2 times/);
  assert.match(why('ctx.findElement(By.cssSelector(css))', 'Java'), /given by the caller/);
  assert.match(why("page.getByRole('button', { name: /save/i })"), /regular expression/);
  assert.match(why("page.getByRole('button', { name })"), /given by the caller/);
  assert.equal(locatorUses('page.locator(`#row-${i}`)', 'TypeScript')[0].value, undefined);
  // A call that cannot be read is still listed, and one after a template is not lost.
  assert.match(why("page.locator('#a'"), /does not end/);
  assert.deepEqual(uses("page.locator(`#r${f({ a: 1 })}`); page.locator('#b')", 'TypeScript').length, 2);
});

test('decision 113 the four groups: used, not used, not listed, unresolved', () => {
  const loc = (strategy, value, name = '', framePath = []) => ({ strategy, value, name, framePath, shadowPath: [] });
  const declared = [
    { id: 'L1', locator: loc('role', 'button', 'Save') },
    { id: 'L2', locator: loc('role', 'textbox', 'Close Date') },
    { id: 'L3', locator: loc('css', '/* TODO: Amount locator */') },
    { id: 'L4', locator: null, rejected: 'no value' },
    { id: 'L5', locator: loc('role', 'button', 'Calculate', [{ selector: '#sb' }]) },
    { id: 'L6', locator: loc('css', 'lightning-spinner', '', [{ selector: '#sb' }]) },
  ];
  const src = `page.getByRole('button', { name: 'Save', exact: true });
// page.getByRole('textbox', { name: 'Close Date' })
page.locator('/* TODO: Amount locator */');
page.frameLocator('#sb').getByRole('button', { name: 'Calculate' });
page.locator('lightning-spinner');
page.getByRole('button', { name: 'Edit' }); page.getByRole('button', { name: 'Edit' });
page.locator(selector);`;
  const r = reconcile(declared, [{ file: 'a.spec.ts', uses: locatorUses(src, 'TypeScript'), commented: commentedUses(src, 'TypeScript') }]);
  assert.deepEqual(r.used.map((d) => [d.id, !!d.placeholder, !!d.otherFrame]), [['L1', false, false], ['L3', true, false], ['L5', false, false], ['L6', false, true]]);
  assert.deepEqual(r.unused.map((d) => [d.id, !!d.commentOnly]), [['L2', true], ['L4', false]]);
  assert.deepEqual(r.undeclared.map((u) => [u.value, u.name, u.uses.length]), [['button', 'Edit', 2]]); // once, with both places
  assert.deepEqual(r.unresolved.map((u) => u.line), [7]);
});

test('decision 113 the tool runs nothing: it reads text and never loads a generated file', () => {
  for (const f of ['reconcile.mjs', 'locator-sources.js']) {
    const code = fs.readFileSync(new URL(`../../tools/eval/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /child_process|\beval\(|new Function|node:vm|await import\(|chromium/);
  }
});
