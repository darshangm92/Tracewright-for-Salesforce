// Owner decision 91: one malformed locator entry is rejected by itself; the files and the other locators are kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { processAutomation, rejectedLocatorUse, filesToMarkdown, scriptArchive, mergeRuns } from '../shared/automation.js';
import { automationFromText } from '../background/parse-automation.js';
import { loadCases } from '../tools/eval/run.mjs';
import { buildAutomationRequest } from '../background/automate-input.js';
import { defaultSettings } from '../shared/settings.js';

const OPTS = { framework: 'playwright', language: 'Python', caseIds: ['TC-001'] };
const SPEC = 'def test_tc_001(page):\n    page.get_by_role("button", name="Save", exact=True).click()\n';
const loc = (id, value, name) => ({ id, intent: id, strategy: 'role', value, name, framePath: [], shadowPath: [], usedIn: ['tests/test_opportunity.py'], steps: [2] });

// The structure of PRM-01 revision 2's date-pick answer: L1 to L4, an empty string, L5 to L7.
const revision2 = () => ({
  framework: 'playwright', language: 'Python', followsReference: false,
  files: [{ path: 'tests/test_opportunity.py', role: 'spec', content: SPEC }, { path: 'conftest.py', role: 'setup', content: 'import pytest\n' }],
  locators: [
    loc('L1', 'textbox', 'Opportunity Name'), loc('L2', 'textbox', 'Close Date'), loc('L3', 'combobox', 'Lead Source'), loc('L4', 'option', 'Web'),
    '',
    loc('L5', 'button', 'Save'), { ...loc('L6'), strategy: 'css', value: 'lightning-spinner', name: undefined }, { ...loc('L7'), strategy: 'css', value: '.slds-notify_toast', name: undefined },
  ].map((l) => (typeof l === 'object' ? JSON.parse(JSON.stringify(l)) : l)),
  gaps: [], assumptions: [], deviations: [],
});

test('decision 91: revision 2\'s date-pick answer keeps both files and seven of eight locators', () => {
  const run = automationFromText(JSON.stringify(revision2()), OPTS);
  assert.deepEqual(run.files.map((f) => f.name), ['test_opportunity.py', 'conftest.py']);
  assert.deepEqual(run.locators.map((l) => l.id), ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']);
  const { generated, accepted, dropped, recovered, problems } = run.locatorReport;
  assert.deepEqual({ generated, accepted, dropped, recovered }, { generated: 8, accepted: 7, dropped: 1, recovered: 0 });
  assert.deepEqual(problems, [{ index: 5, id: '', errors: ['$: expected object, got string'], recovered: false }], 'the original position, no value');
  assert.deepEqual(run.validity, { raw: false, recovered: true, errors: ['$.locators[4]: expected object, got string'] });
  assert.match(run.warnings.join('\n'), /1 of 8 structured locator\(s\) did not match the format .*#5: \$: expected object, got string/);
  // The entry says nothing about its use, so every script is flagged as one that may depend on it; the code is kept.
  assert.deepEqual(run.files.map((f) => f.rejectedLocators), [[{ index: 5, id: '', certain: false }], [{ index: 5, id: '', certain: false }]]);
  assert.equal(run.files[0].content, SPEC);
  assert.deepEqual(run.missingCases, []);
});

test('decision 91: a valid answer is valid as given and flags nothing', () => {
  const v = revision2();
  const run = processAutomation({ ...v, locators: v.locators.filter(Boolean) }, OPTS);
  assert.deepEqual(run.validity, { raw: true, recovered: true, errors: [] });
  assert.ok(run.files.every((f) => !('rejectedLocators' in f)));
  assert.doesNotMatch(run.warnings.join(), /rejected locator/);
});

test('decision 91: every malformed kind is rejected with its position, id and errors, and never repaired or echoed', () => {
  const v = revision2();
  v.locators = [loc('L1', 'button', 'Save'), null, 7, ['x'], { id: 'L9', strategy: 'unknown', value: 'SECRET-VALUE' }, { id: 'L10', value: 'SECRET-VALUE' }, { id: 'L11', strategy: 'css', value: 5 }];
  const run = processAutomation(v, OPTS);
  assert.deepEqual(run.locators.map((l) => l.id), ['L1'], 'no replacement value, no replacement strategy');
  assert.deepEqual(run.locatorReport.problems.map((p) => [p.index, p.id]), [[2, ''], [3, ''], [4, ''], [5, 'L9'], [6, 'L10'], [7, 'L11']]);
  assert.match(run.locatorReport.problems[3].errors[0], /^\$\.strategy: must be one of /);
  assert.doesNotMatch(JSON.stringify([run.locatorReport, run.validity, run.warnings]), /SECRET-VALUE/);
});

test('decision 91: a locator recovered by decision 82 is accepted, counted apart, and flags no script', () => {
  const v = revision2();
  v.locators[4] = { id: 'L9', strategy: 'css', value: '.x', name: null, usedIn: ['conftest.py'] };
  const run = processAutomation(v, OPTS);
  const { generated, accepted, dropped, recovered } = run.locatorReport;
  assert.deepEqual({ generated, accepted, dropped, recovered }, { generated: 8, accepted: 8, dropped: 0, recovered: 1 });
  assert.ok(run.files.every((f) => !f.rejectedLocators));
});

test('decision 91: a script is flagged for certain by usedIn, by the value or by a role\'s name; data files never are', () => {
  const files = [
    { path: 'pages/login.ts', name: 'login.ts', role: 'page', content: 'this.page.locator(\'[data-x=\\"a\\"]\')' },
    { path: 'tests/a.spec.ts', name: 'a.spec.ts', role: 'spec', content: 'getByRole("button", { name: "Save" })' },
    { path: 'data/a.json', name: 'a.json', role: 'data', content: '[{"b":"Save"}]' },
  ];
  const use = (entry) => rejectedLocatorUse([{ index: 3, id: '', entry }], files).map((x) => x.map((r) => r.certain));
  assert.deepEqual(use({ strategy: 'unknown', value: 'zz-not-there', usedIn: ['pages/login.ts'] }), [[true], [], []]);
  assert.deepEqual(use({ strategy: 'bad', value: '[data-x="a"]' }), [[true], [], []]);
  assert.deepEqual(use({ strategy: 'role', value: 5, name: 'Save' }), [[], [true], []]);
  assert.deepEqual(use(''), [[false], [false], []]);
  assert.deepEqual(use({ strategy: 'bad', value: 'zz-not-there', usedIn: 'pages/login.ts' }), [[false], [false], []], 'a malformed usedIn is not trusted');
});

test('decision 91: no valid locator left: files are kept, grounding is unmeasured, never a pass', () => {
  const c = loadCases(['date-pick'])[0];
  const s = defaultSettings();
  const tc = { id: 'TC-001', title: '', steps: [], preconditions: [], testData: [], dataSetup: [], expectedResult: '' };
  const req = buildAutomationRequest(s, c.recording, { id: 'x', testCases: [tc], maskMap: [], recordingId: c.recording.id, context: null }, ['TC-001']);
  const run = processAutomation({ ...revision2(), locators: ['', null] }, { ...OPTS, grounding: req.grounding });
  assert.equal(run.files.length, 2);
  assert.equal(run.grounding.total, 0);
  assert.equal(run.validity.recovered, true);
  assert.deepEqual([run.locatorReport.accepted, run.locatorReport.dropped], [0, 2]);
});

test('decision 91: the rest of the response is still checked as before', () => {
  for (const bad of [{ locators: 'L1' }, { locators: {} }, { gaps: [5] }, { files: ['a'] }, { framework: 'cypress' }]) {
    const run = processAutomation({ ...revision2(), ...bad }, OPTS);
    assert.deepEqual([run.files.length, run.validity.recovered, run.grounding], [0, false, null], JSON.stringify(bad));
    assert.match(run.warnings[0], /does not match the script format/);
  }
  const noFiles = processAutomation({ ...revision2(), files: [{ path: 'a.py', content: '' }] }, OPTS);
  assert.equal(noFiles.validity.recovered, false, 'an answer without a usable file is not a recovered answer');
});

test('decision 91: the flags reach the Markdown file, the archive\'s README and a continued run', () => {
  const run = { ...processAutomation(revision2(), OPTS), ...OPTS, frameworkLabel: 'Playwright' };
  const line = 'test_opportunity.py: may use rejected locator #5 (the entry does not say where it is used)';
  assert.ok(filesToMarkdown(run, run.files).includes(line));
  assert.ok(scriptArchive(run, run.files).readme.includes(line));
  const more = mergeRuns(run, run);
  assert.ok(more.files.every((f) => f.rejectedLocators.length === 1));
  assert.deepEqual([more.locatorReport.generated, more.locatorReport.dropped], [16, 2]);
});
