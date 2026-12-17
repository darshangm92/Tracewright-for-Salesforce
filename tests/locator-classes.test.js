// Owner decision 107: six classes of locators beside the official grounding, and placeholders that code would run. The
// positive spellings come from the archived answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlaceholder, isPlaceholderLocator, embeddedPlaceholder } from '../shared/placeholders.js';
import { findPlaceholderUses, locatorDiagnostics, locatorClassLines, placeholderLines, LOCATOR_CLASSES } from '../shared/locator-classes.js';
import { processAutomation, filesToMarkdown, scriptArchive, mergeRuns, applyLocatorFix } from '../shared/automation.js';
import { executionReadiness } from '../shared/execution-readiness.js';
import { groundingEvidence, groundLocator } from '../shared/grounding.js';
import { defaultSettings } from '../shared/settings.js';
import { buildAutomationRequest } from '../background/automate-input.js';
import { loadCases } from '../tools/eval/run.mjs';

const uses = (source, language, role) => findPlaceholderUses(source, language, role).map((p) => [p.line, p.use, p.value]);
const css = (value, over) => ({ id: 'L1', strategy: 'css', value, ...over });

/** The evidence of the date-pick recording: Opportunity Name (2), Close Date (3), Save (5), and the created record. */
function evidence(framework = 'playwright', language = 'TypeScript') {
  const [c] = loadCases(['date-pick']);
  const s = defaultSettings();
  Object.assign(s.automation, { framework, language });
  const results = { id: 'r', testCases: [{ id: 'TC-001', title: 'Create', steps: [{ action: 'Save', expected: 'A message' }] }], maskMap: [], recordingId: c.recording.id, context: {} };
  return buildAutomationRequest(s, c.recording, results, ['TC-001']);
}
const process = (answer, language = 'TypeScript', framework = 'playwright') => {
  const req = evidence(framework, language);
  return { framework, language, frameworkLabel: 'x', ...processAutomation(answer, { framework, language, caseIds: ['TC-001'], grounding: req.grounding, recordIds: req.recordIds }) };
};
const spec = (body) => ({ path: 'tests/a.spec.ts', role: 'spec', content: `test('TC-001', async ({ page }) => {\n${body}\n});\n` });

test('decision 107: every placeholder spelling of the archived answers is one', () => {
  for (const v of ['/* TODO: Account Name locator */', '<MISSING>', '<missing locator>', 'TODO: locator for Edit button', 'TODO_EDIT_ICON_SELECTOR', '<ACCOUNT_NAME_SELECTOR>', '<SPINNER_LOCATOR>', '...', '<closed shadow root>', "//lightning-base-combobox-item[@data-value='<STAGE_VALUE>']"]) assert.equal(isPlaceholderLocator(css(v)), true, v);
  assert.equal(isPlaceholderLocator({ strategy: 'placeholder', value: '<TODO>' }), true);
  assert.equal(isPlaceholderLocator({ strategy: 'role', value: 'button', name: 'TODO: name of the button' }), true);
  assert.equal(isPlaceholderLocator({ strategy: 'css | role | text', value: '<missing locator>' }), true);
});

test('decision 107: real locators, masked values and record references are no placeholders', () => {
  for (const l of [css('#todo-list'), css('[data-testid="missing-fields"]'), css('.todo'), css('todo-item'), { strategy: 'xpath', value: "//button[normalize-space(.)='Missing items']" },
    { strategy: 'text', value: 'Missing information' }, { strategy: 'role', value: 'button', name: 'TODO list' }, { strategy: 'role', value: 'button' }, { strategy: 'label', value: 'Unknown' }, css('a > b'), css(''), null]) assert.equal(isPlaceholderLocator(l), false, JSON.stringify(l));
  for (const v of ['<EMAIL_1>', '<MASKED>', '<NEW_OPPORTUNITY_ID_1>', '', 7, null]) assert.equal(isPlaceholder(v, { selector: true }), false, String(v));
  assert.equal(embeddedPlaceholder('/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view', 'url'), '', 'reported by the record check');
  assert.equal(embeddedPlaceholder('/r/(?<id>\\w+)/view', 'url'), '', 'a named group');
  assert.equal(embeddedPlaceholder('/r/(?P<id>\\w+)/view', 'url'), '');
});

test('decision 107: a placeholder never counts as grounded, even with recorded words in it', () => {
  const ev = evidence().grounding;
  assert.equal(groundLocator(css('[title="Opportunity Name"]'), ev).verdict, 'derived', 'the words are recorded');
  for (const v of ['/* TODO: [title="Opportunity Name"] */', '<MISSING "Opportunity Name">', 'TODO: [title="Opportunity Name"]']) {
    const g = groundLocator(css(v, { steps: [2] }), ev);
    assert.deepEqual([g.verdict, g.citation], ['ungrounded', null], v);
    assert.match(g.reason, /placeholder/);
  }
});

test('decision 107: an element whose recorded text looks like a placeholder is still a recorded element', () => {
  const step = { type: 'click', url: 'https://x/', target: { role: 'button', accessibleName: 'TODO', candidates: [{ strategy: 'text', value: 'TODO' }, { strategy: 'role', role: 'button', value: 'button', name: 'TODO' }] } };
  const ev = groundingEvidence({ steps: [step], framework: 'playwright', language: 'TypeScript' });
  assert.equal(groundLocator({ strategy: 'text', value: 'TODO', steps: [1] }, ev).verdict, 'grounded');
  assert.equal(groundLocator({ strategy: 'text', value: 'TODO: text', steps: [1] }, ev).verdict, 'ungrounded');
});

test('decision 107: code that runs a placeholder, per language', () => {
  assert.deepEqual(uses("test('x', async ({ page }) => {\n  const toast = frame.locator('TODO_TOAST_SELECTOR');\n  await page.getByRole('button', { name: '<MISSING>' }).click();\n});\n", 'TypeScript'), [[2, 'selector', 'TODO_TOAST_SELECTOR'], [3, 'selector', '<MISSING>']]);
  assert.deepEqual(uses('class A {\n  void t() {\n    WebElement a = visibleUnique(By.cssSelector("/* TODO: Amount locator */"));\n  }\n}\n', 'Java'), [[3, 'selector', '/* TODO: Amount locator */']]);
  assert.deepEqual(uses('def test_a(driver):\n    e = visible_unique(driver, (By.CSS_SELECTOR, "<MISSING>"))\n    e.send_keys("TODO: amount")\n', 'Python'), [[2, 'selector', '<MISSING>'], [3, 'input', 'TODO: amount']]);
  assert.deepEqual(uses('class A\n{\n  private static readonly By Save = By.CssSelector("TODO_SAVE_BUTTON_SELECTOR"); // GAP\n}\n', 'C#'), [[3, 'selector', 'TODO_SAVE_BUTTON_SELECTOR']]);
  assert.deepEqual(uses("const SAVE = '<SAVE_SELECTOR>';\n", 'JavaScript'), [[1, 'constant', '<SAVE_SELECTOR>']]);
  assert.deepEqual(uses("test('x', async ({ page }) => {\n  await page.goto('/lightning/r/Opportunity/<recordId>/view');\n  await page.goto(`${base}/r/YOUR_RECORD_ID/view`);\n});\n", 'TypeScript').map((x) => x[1]), ['navigation', 'navigation']);
  assert.deepEqual(uses('name,amount\n"Acme","TODO: amount"\n', '', 'data'), [[2, 'test data', 'TODO: amount']]);
});

test('decision 107: comments, documentation, titles, messages and stops that say something is missing are honest', () => {
  assert.deepEqual(uses("// TODO: page.locator('<MISSING>')\n/* page.goto('<URL>') */\ntest('TODO: edit the amount', async ({ page }) => {\n  test.skip(true, 'TODO: locator missing');\n  console.log('<MISSING>');\n  throw new Error('TODO: the Save locator is missing');\n});\n", 'TypeScript'), []);
  assert.deepEqual(uses('def test_a(driver):\n    """TODO: <MISSING>"""\n    # driver.find_element(By.CSS_SELECTOR, "<MISSING>")\n    raise NotImplementedError("TODO: Save & New button locator is missing.")\n', 'Python'), []);
  assert.deepEqual(uses('class A {\n  @DisplayName("TODO: amount")\n  void t() {\n    throw new IllegalStateException("TODO: amount");\n  }\n}\n', 'Java'), []);
  assert.deepEqual(uses('class A\n{\n  [Test, Description("TODO: amount")]\n  public void T() { Assert.Ignore("TODO: amount"); }\n}\n', 'C#'), []);
  // Values the application can really show, masked values, and a regular expression with a named group.
  assert.deepEqual(uses("const a = { status: 'MISSING', email: '<EMAIL_1>' };\nawait expect(page.getByRole('status')).toHaveText('MISSING');\nawait expect(page).toHaveURL(/\\/r\\/(?<id>\\w+)\\/view/);\n", 'TypeScript'), []);
});

test('decision 107: values and names the application can really show do not block a script', () => {
  assert.deepEqual(uses('name,status\nAcme,MISSING\n"Beta","TODO"\n"C","..."\n', '', 'data'), []);
  assert.deepEqual(uses("test('x', async ({ page }) => {\n  await page.getByRole('button', { name: '...' }).click();\n  await page.getByText('Missing').click();\n});\n", 'TypeScript'), []);
  assert.equal(isPlaceholderLocator({ strategy: 'role', value: 'button', name: '...' }), false);
  assert.deepEqual(uses("const a = page.locator('...');\n", 'JavaScript'), [[1, 'selector', '...']], 'dots are no CSS');
});

test('decision 107: the six classes add up to what the answer lists; the official metric still counts every accepted locator', () => {
  const run = process({
    files: [spec("  // page.locator('<MISSING>')\n  await page.locator('/* TODO: Amount */').click();")],
    locators: [
      { id: 'G', strategy: 'role', value: 'button', name: 'Save', steps: [5] },
      { id: 'D', strategy: 'css', value: '[title="Opportunity Name"]', steps: [] },
      { id: 'M', strategy: 'css', value: '<MISSING>', steps: [] },
      { id: 'X', strategy: 'css', value: '/* TODO: Amount */', steps: [] },
      { id: 'U', strategy: 'css', value: '.invented', steps: [] },
      { id: 'E', strategy: 'css', value: '', steps: [] },
      { id: 'B', strategy: 'css | role', value: '<missing locator>' },
      { id: 'R', strategy: 'role', value: 'button', name: null },
    ],
  });
  const d = locatorDiagnostics(run);
  assert.deepEqual(d.classes, { grounded: 1, derived: 1, missing: 1, malformed: 3, ungrounded: 1, misuse: 1 });
  assert.equal(Object.values(d.classes).reduce((a, b) => a + b), 8);
  assert.deepEqual([d.generated, d.malformedPlaceholders], [8, 1]);
  assert.deepEqual(d.concrete, { total: 3, fromRecording: 2, rate: 2 / 3 });
  assert.deepEqual([run.grounding.total, run.grounding.grounded, run.grounding.derived, run.grounding.ungrounded], [6, 1, 1, 4], 'official: no failed locator is left out');
  assert.equal(d.citations.missing, 1, 'citations are counted apart');
  assert.deepEqual(LOCATOR_CLASSES.map(([k]) => k), Object.keys(d.classes));
  assert.equal(locatorDiagnostics({ files: [] }), null);
});

test('decision 107: the misuse is blocked, with what to do, in the readiness, the Markdown file and the README', () => {
  const run = process({ files: [spec("  await page.locator('/* TODO: Amount */').click();")], locators: [{ id: 'X', strategy: 'css', value: '/* TODO: Amount */', name: null, steps: [] }] });
  const line = placeholderLines(run.files)[0];
  assert.match(line, /^a\.spec\.ts line \d+ \(selector\): "\/\* TODO: Amount \*\/" only says that something is missing\. The script cannot run with it\. Record a step/);
  const r = executionReadiness(run);
  assert.equal(r.overall, 'blocked');
  assert.ok(r.blockers.includes(line));
  assert.equal(r.files[0].status, 'blocked');
  const md = filesToMarkdown(run, run.files);
  const readme = scriptArchive(run, run.files).readme;
  for (const text of [md, readme]) {
    assert.ok(text.includes(line));
    assert.match(text, /Locators by class \(diagnostic\)[\s\S]*Placeholder used by code that runs: 1 \(X\)/);
    assert.match(text, /No concrete locator in the list\./);
  }
  // Kept through a follow-up run, gone after the locator was fixed on the page.
  assert.equal(executionReadiness(mergeRuns(run, { ...process({ files: [{ ...spec(''), path: 'tests/b.spec.ts' }], locators: [] }) })).overall, 'blocked');
  const fixed = applyLocatorFix(run, { locatorId: 'X', locator: { strategy: 'css', value: '#amount' }, oldCode: '/* TODO: Amount */', newCode: '#amount' });
  assert.equal(fixed.ok, true);
  assert.equal(fixed.run.files[0].placeholderUses, undefined);
  assert.ok(!executionReadiness(fixed.run).blockers.some((b) => /only says/.test(b)));
});

test('decision 107: a record reference used as a URL is misuse and stays with decision 97\'s check', () => {
  const run = process({ files: [spec("  // /lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view is the record page\n  await page.goto('/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view');")], locators: [{ id: 'G', strategy: 'role', value: 'button', name: 'Save', steps: [5] }] });
  assert.equal(run.files[0].recordIds.filter((r) => r.reference && r.use === 'navigation').length, 1, 'the comment is not counted');
  assert.equal(run.files[0].placeholderUses, undefined, 'one finding, not two');
  assert.deepEqual(locatorDiagnostics(run).misuse, { placeholders: 0, references: 1, navigation: 1 });
  assert.equal(executionReadiness(run).overall, 'blocked');
});

test('decision 107: wrong and missing citations are named apart from the classes', () => {
  const run = process({ files: [spec('')], locators: [{ id: 'A', strategy: 'role', value: 'button', name: 'Save', steps: [] }, { id: 'B', strategy: 'role', value: 'button', name: 'Save', steps: [2] }, { id: 'C', strategy: 'role', value: 'button', name: 'Save', steps: [5] }] });
  assert.ok(locatorClassLines(run).includes('Step citations: 1 of 3 right, 1 without a step, 1 with a wrong step.'));
  assert.deepEqual(locatorDiagnostics(run).concrete, { total: 3, fromRecording: 3, rate: 1 });
});

test('decision 107: the evaluation adds the classes up over the cases', async () => {
  const { runCase, parseArgs, answerer } = await import('../tools/eval/run.mjs');
  const { summarizeIntegrity } = await import('../tools/eval/integrity.js');
  const grounding = await import('../shared/grounding.js');
  const opts = parseArgs([]);
  const cases = [];
  for (const c of loadCases(['date-pick', 'upload'])) cases.push(await runCase(c, opts, answerer(opts), grounding));
  const t = summarizeIntegrity(cases).locatorClasses;
  assert.ok(LOCATOR_CLASSES.every(([k]) => Number.isInteger(t[k])), 'every class is a count');
  assert.equal(LOCATOR_CLASSES.reduce((n, [k]) => n + t[k], 0), t.generated);
  assert.equal(t.generated, cases.reduce((n, c) => n + c.automation.locatorReport.generated, 0));
  assert.deepEqual([t.concrete.rate, t.inCode], [1, { placeholders: 0, references: 0, navigation: 0 }]);
});
