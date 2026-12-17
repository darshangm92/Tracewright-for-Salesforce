// GRD-01 evidence links in the automation output; GRD-02 grounding check (owner decisions 72 and 78 C, D, E).
// The recordings are the EVAL-01 benchmark recordings, captured from the fixtures with the real extension.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validate, AUTOMATION_LOCATOR_SCHEMA, AUTOMATION_SCHEMA } from '../shared/schema.js';
import { processAutomation, citedSteps, mergeRuns, applyLocatorFix, filesToMarkdown } from '../shared/automation.js';
import {
  groundLocator, groundUrls, groundingEvidence, codeLiterals, cssLiterals, xpathLiterals, applyGrounding, groundingGap,
} from '../shared/grounding.js';
import { recordingFromJson } from '../shared/recording-io.js';
import { defaultSettings } from '../shared/settings.js';
import { buildAutomationRequest } from '../background/automate-input.js';
import { automationFromText } from '../background/parse-automation.js';
import { mockAutomation } from '../e2e/mock-groq.mjs';
import { codeLinesFor } from '../background/fix-input.js';

function recording(id) {
  const r = recordingFromJson(fs.readFileSync(new URL(`./eval/cases/${id}/recording.json`, import.meta.url), 'utf8'));
  assert.ok(r.ok, r.error);
  return r.recording;
}

const CASE = { id: 'TC-001', title: 'Create', type: 'Functional', priority: 'High', steps: [{ step: 1, action: 'Create it', expected: 'Created' }], expectedResult: 'Created' };

/** The automation request exactly as the extension builds it for a benchmark recording. */
function request(id, framework, language) {
  const s = defaultSettings();
  s.automation = { ...s.automation, framework, language };
  return buildAutomationRequest(s, recording(id), { id: 'r1', testCases: [CASE], maskMap: [] }, ['TC-001']);
}

const OPP = request('new-opportunity', 'playwright', 'TypeScript');
const CPQ = request('cpq-line-editor', 'selenium', 'Java');
const REL = request('related-list-new', 'selenium', 'Python');
const loc = (o) => ({ id: 'L1', framePath: [], shadowPath: [], usedIn: ['tests/x'], steps: [], ...o });

// ------------------------------------------------------------------ GRD-01

test('GRD-01 schema: steps is an optional array of positive integers', () => {
  const base = { strategy: 'css', value: '#a' };
  assert.deepEqual(validate(base, AUTOMATION_LOCATOR_SCHEMA), []);
  assert.deepEqual(validate({ ...base, steps: [] }, AUTOMATION_LOCATOR_SCHEMA), []);
  assert.deepEqual(validate({ ...base, steps: [1, 12] }, AUTOMATION_LOCATOR_SCHEMA), []);
  assert.match(validate({ ...base, steps: [0] }, AUTOMATION_LOCATOR_SCHEMA)[0], /below 1/);
  assert.match(validate({ ...base, steps: [1.5] }, AUTOMATION_LOCATOR_SCHEMA)[0], /expected integer/);
  assert.match(validate({ ...base, steps: 'x' }, AUTOMATION_LOCATOR_SCHEMA)[0], /expected array/);
  assert.deepEqual(validate({ files: [], locators: [{ ...base, steps: [3] }] }, AUTOMATION_SCHEMA), []);
});

test('GRD-01 citedSteps: integers and digit strings, once each; anything else is "not cited"', () => {
  assert.deepEqual(citedSteps([3, '4', 3, ' 5 ']), [3, 4, 5]);
  assert.deepEqual(citedSteps([0, -1, 2.5, 'two', null, 7]), [7]);
  assert.deepEqual(citedSteps(undefined), []);
  assert.deepEqual(citedSteps('3'), []);
});

test('GRD-01 processAutomation keeps older answers without steps (not cited) and normalizes the cited ones', () => {
  const opts = { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'] };
  const files = [{ path: 'tests/a.spec.ts', role: 'spec', content: "test('TC-001 a', async () => {});\n" }];
  const run = processAutomation({ files, locators: [{ id: 'L1', strategy: 'css', value: '#a' }, { id: 'L2', strategy: 'css', value: '#b', steps: ['2', 2, 0] }] }, opts);
  assert.deepEqual(run.locators.map((l) => [l.id, l.steps]), [['L1', []], ['L2', [2]]]);
  assert.equal(run.grounding, null, 'no evidence given: no grounding result');
  assert.deepEqual(run.warnings, []);
});

test('GRD-01 the automation prompt asks for steps, numbered as in "Recorded steps"', () => {
  assert.match(OPP.system, /"usedIn": \["tests\/<name>"\], "steps": \[3\]\}/);
  assert.match(OPP.system, /- "steps" lists the numbers of the recorded steps .* has "steps": \[\] and an entry in "assumptions"/);
  assert.match(OPP.user, /^12\. Click button "Save"$/m);
  assert.equal(OPP.grounding.steps.length, 15);
  assert.equal(OPP.grounding.steps[11].type, 'click', 'step 12 is the Save click');
});

// ------------------------------------------------------------------ GRD-02 literals

test('GRD-02 literals of code, CSS and XPath', () => {
  assert.deepEqual(codeLiterals(`page.getByRole('button', { name: "Say \\"hi\\"" })`).map((l) => l.value), ['button', 'Say "hi"']);
  assert.deepEqual(cssLiterals('lightning-input[data-name="Close Date"] input.slds-input#x1'), ['Close Date', 'slds-input', 'x1']);
  assert.deepEqual(cssLiterals("[field='SBQQ__Quantity__c'] input"), ['SBQQ__Quantity__c']);
  assert.deepEqual(xpathLiterals("//article[.//*[normalize-space(.)='Quotes']]//button[@title=\"New\"]"), ['Quotes', 'New']);
});

// ------------------------------------------------------------------ GRD-02 verdicts

test('GRD-02 grounded: the recorded role and exact name of the cited step', () => {
  const v = groundLocator(loc({ strategy: 'role', value: 'textbox', name: 'Opportunity Name', steps: [2] }), OPP.grounding);
  assert.equal(v.verdict, 'grounded');
  assert.equal(v.reason, 'Step 2: same as a recorded locator.');
  assert.deepEqual(v.steps, [2]);
});

test('GRD-02 ungrounded: a recorded label renamed by one character', () => {
  const v = groundLocator(loc({ strategy: 'role', value: 'textbox', name: 'Opportunity Names', steps: [2] }), OPP.grounding);
  assert.equal(v.verdict, 'ungrounded');
  assert.equal(v.reason, 'Not in the recording: "Opportunity Names".');
  const label = groundLocator(loc({ strategy: 'label', value: 'Close Dates' }), OPP.grounding);
  assert.equal(label.verdict, 'ungrounded');
});

// ------------------------------------------------------------------ decision 80: citations apart from grounding

const cite = (o) => { const v = groundLocator(loc(o), OPP.grounding); return [v.verdict, v.citation, v.matchedSteps, v.steps]; };

test('GRD-02 decision 80 citation ok: the cited step holds the evidence', () => {
  assert.deepEqual(cite({ strategy: 'role', value: 'textbox', name: 'Opportunity Name', steps: [2] }), ['grounded', 'ok', [2], [2]]);
  // A locator used at two steps may cite either.
  const amount = groundLocator(loc({ strategy: 'role', value: 'spinbutton', name: 'Amount', steps: [9] }), OPP.grounding);
  assert.deepEqual([amount.verdict, amount.citation, amount.matchedSteps, amount.reason], ['grounded', 'ok', [8, 9], 'Steps 8, 9: same as a recorded locator.']);
});

test('GRD-02 decision 80 citation missing: an exact recorded match with no citation stays grounded', () => {
  const v = groundLocator(loc({ strategy: 'role', value: 'button', name: 'Save' }), OPP.grounding);
  assert.deepEqual([v.verdict, v.citation, v.matchedSteps, v.steps, v.reason], ['grounded', 'missing', [12], [], 'Step 12: same as a recorded locator.']);
});

test('GRD-02 decision 80 citation incorrect: the cited step does not hold the evidence; still grounded', () => {
  assert.deepEqual(cite({ strategy: 'role', value: 'button', name: 'Save', steps: [2] }), ['grounded', 'incorrect', [12], [2]]);
  assert.deepEqual(cite({ strategy: 'role', value: 'button', name: 'Save', steps: [12, 2] }), ['grounded', 'incorrect', [12], [12, 2]]);
});

test('GRD-02 decision 80 citation nonexistent: a cited step that is not in the prompt; the original citation is kept', () => {
  const v = groundLocator(loc({ strategy: 'role', value: 'textbox', name: 'Opportunity Name', steps: [2, 16] }), OPP.grounding);
  assert.deepEqual([v.verdict, v.citation, v.matchedSteps, v.steps, v.nonexistentSteps], ['grounded', 'nonexistent', [2], [2, 16], [16]]);
  assert.deepEqual(cite({ strategy: 'role', value: 'button', name: 'Save', steps: [99] }), ['grounded', 'nonexistent', [12], [99]]);
});

test('GRD-02 decision 80 derived locators: citations checked against the steps of their parts', () => {
  const row = { strategy: 'xpath', value: "//*[@role='row' or self::tr][.//*[normalize-space(.)='WID-200']]//*[@field='SBQQ__Quantity__c']//input" };
  const at = (steps) => { const v = groundLocator(loc({ ...row, steps }), CPQ.grounding); return [v.verdict, v.citation, v.matchedSteps]; };
  assert.deepEqual(at([2]), ['derived', 'ok', [2]]);
  assert.deepEqual(at([]), ['derived', 'missing', [2]]);
  assert.deepEqual(at([3]), ['derived', 'incorrect', [2]]);
  assert.deepEqual(at([7]), ['derived', 'nonexistent', [2]]);
});

test('GRD-02 decision 80 evidence that is not a step (snapshot field, prompt selector) needs no citation', () => {
  assert.deepEqual(cite({ strategy: 'label', value: 'Close Date' }), ['grounded', 'ok', [], []]);
  assert.deepEqual(cite({ strategy: 'css', value: '.slds-theme_success', steps: [15] }), ['grounded', 'ok', [], [15]]);
});

test('GRD-02 decision 80 fabricated locators: ungrounded whatever they cite; a nonexistent step is still reported', () => {
  assert.deepEqual(cite({ strategy: 'css', value: '[data-testid="save-opp"]', steps: [12] }), ['ungrounded', null, [], [12]]);
  assert.deepEqual(cite({ strategy: 'css', value: '[data-testid="save-opp"]' }), ['ungrounded', null, [], []]);
  assert.deepEqual(cite({ strategy: 'css', value: '[data-testid="save-opp"]', steps: [40] }), ['ungrounded', 'nonexistent', [], [40]]);
});

test('GRD-02 grounded: a page-snapshot field label or API name, and a Salesforce selector the prompt gave', () => {
  assert.equal(groundLocator(loc({ strategy: 'label', value: 'Close Date' }), OPP.grounding).reason, 'From the page field "Close Date".');
  assert.equal(groundLocator(loc({ strategy: 'role', value: 'textbox', name: 'Close Date' }), OPP.grounding).verdict, 'grounded');
  assert.equal(groundLocator(loc({ strategy: 'css', value: '.slds-theme_success' }), OPP.grounding).reason, 'From a Salesforce selector the prompt gave.');
  assert.equal(groundLocator(loc({ strategy: 'css', value: 'lightning-spinner', steps: [13] }), OPP.grounding).reason, 'Step 13: the recorded observation\'s selector.');
  // A Salesforce selector the prompt did not give is not evidence.
  assert.equal(groundLocator(loc({ strategy: 'css', value: '.slds-datepicker' }), OPP.grounding).verdict, 'ungrounded');
});

test('GRD-02 grounded: the Selenium form the locator hint wrote for the cited step (decision 78 C)', () => {
  const scoped = groundLocator(loc({ strategy: 'xpath', value: "//article[.//*[normalize-space(.)='Quotes']]", steps: [7] }), REL.grounding);
  assert.equal(scoped.reason, 'Step 7: same as the locator given for the step.');
  const inner = groundLocator(loc({ strategy: 'xpath', value: ".//button[normalize-space(.)='New']", steps: [7] }), REL.grounding);
  assert.equal(inner.verdict, 'grounded');
  const cell = groundLocator(loc({ strategy: 'css', value: '[field="SBQQ__Quantity__c"] input', steps: [2], framePath: [{ selector: 'iframe[name="sb-frame"]' }], shadowPath: [{ host: 'html > body > sb-fixture-app' }, { host: 'sf-standard-table' }, { host: 'sf-le-table-row' }] }), CPQ.grounding);
  assert.equal(cell.verdict, 'grounded', cell.reason);
});

test('GRD-02 derived: a row-scoped grid cell built from the recorded row key and field (decision 78 D)', () => {
  const v = groundLocator(loc({ strategy: 'xpath', value: "//*[@role='row' or self::tr][.//*[normalize-space(.)='WID-200']]//*[@field='SBQQ__Quantity__c']//input", steps: [2] }), CPQ.grounding);
  assert.equal(v.verdict, 'derived');
  assert.equal(v.reason, 'Built from recorded parts: row key "WID-200" (step 2), field "SBQQ__Quantity__c" (step 2).');
  const typed = groundLocator(loc({ strategy: 'text', value: 'Acme - 200 Widgets', steps: [2] }), OPP.grounding);
  assert.equal(typed.verdict, 'derived', 'a value the test typed');
  assert.match(typed.reason, /value "Acme - 200 Widgets" \(step 2\)/);
});

test('GRD-02 ungrounded: an invented frame or shadow host, even around a recorded locator (decision 78 D)', () => {
  const frame = groundLocator(loc({ strategy: 'css', value: '[field="SBQQ__Quantity__c"] input', steps: [2], framePath: [{ selector: 'iframe[name="cpq-frame"]' }] }), CPQ.grounding);
  assert.equal(frame.verdict, 'ungrounded');
  assert.equal(frame.reason, 'Not from the recording: the frame iframe[name="cpq-frame"] is not in the recording.');
  const host = groundLocator(loc({ strategy: 'css', value: '#mainButton', steps: [3], framePath: [{ selector: 'iframe[name="sb-frame"]' }], shadowPath: [{ host: 'sb-line-editor' }] }), CPQ.grounding);
  assert.equal(host.reason, 'Not from the recording: the shadow host sb-line-editor is not in the recording.');
});

test('GRD-02 ungrounded: a structural locator with no recorded part', () => {
  const v = groundLocator(loc({ strategy: 'css', value: 'div > button' }), OPP.grounding);
  assert.equal(v.verdict, 'ungrounded');
  assert.equal(v.reason, 'Not in the recording: the value has no text, attribute value or id from a recorded step.');
});

test('GRD-02 masked values: a placeholder is compared with the recorded value it stands for (SEC-02)', () => {
  const steps = [{ type: 'input', value: 'pat@example.com', target: { candidates: [{ strategy: 'label', value: 'Email', matchCount: 1, totalCount: 1 }] } }];
  const ev = groundingEvidence({ steps, framework: 'playwright', language: 'TypeScript', maskMap: [{ placeholder: '<EMAIL_1>', value: 'pat@example.com' }] });
  assert.equal(groundLocator(loc({ strategy: 'text', value: '<EMAIL_1>', steps: [1] }), ev).verdict, 'derived');
  assert.equal(groundLocator(loc({ strategy: 'text', value: '<EMAIL_2>', steps: [1] }), ev).verdict, 'ungrounded');
});

// ------------------------------------------------------------------ GRD-02 URLs

test('GRD-02 URLs: recorded paths and environment reads pass; invented URLs and paths are flagged', () => {
  const content = [
    "await page.goto(process.env.SF_FRONTDOOR_URL);",
    "await page.goto(process.env.SF_INSTANCE_URL + '/lightning/o/Opportunity/new');",
    'await page.goto(`${base}/lightning/r/Opportunity/${id}/view`);',
    "await page.goto('http://localhost:4310/lightning/o/Opportunity/new');",
    "await page.goto('https://acme.my.salesforce.com/lightning/page/home');",
    "await page.goto(base + '/lightning/o/Account/new');",
    "await page.locator('//div[@id=\"a\"]').click();",
    "// see 'https://example.com/docs' (comments are not code)",
    "const file = '/tmp/quote.pdf';",
  ].join('\n');
  const found = groundUrls([{ path: 'tests/a.spec.ts', content }], OPP.grounding);
  assert.deepEqual(found.map((u) => [u.id, u.value, u.line]), [['U1', 'https://acme.my.salesforce.com/lightning/page/home', 5], ['U2', '/lightning/o/Account/new', 6]]);
  const py = groundUrls([{ path: 't.py', content: 'driver.get(f"{BASE}/lightning/o/Opportunity/new")\ndriver.get(f"{BASE}/lightning/o/Case/new")' }], OPP.grounding);
  assert.deepEqual(py.map((u) => u.value), ['/lightning/o/Case/new']);
});

const urlsOf = (content, path = 'tests/a.spec.ts') => groundUrls([{ path, content }], OPP.grounding).map((u) => u.value);

test('GRD-02 decision 82 URLs: ordinary interpolation and concatenation is not a URL', () => {
  for (const code of [
    // The confirmed false positive (live run 2026-12-15, tab-switch).
    'const formattedDate = `${month}/${day}/${year}`;',
    'await page.getByLabel("Close Date").fill(`${month}/${day}/${year}`);',
    'close_date = f"{month}/{day}/{year}"',
    'var date = $"{month}/{day}/{year}";',
    'String date = month + "/" + day + "/" + year;',
    'String date = month + "/" + day + "/2026";',
    'const progress = `${done}/${total}`;',
    'await input.setInputFiles(`${__dirname}/fixtures/quote.pdf`);',
    'const label = cache.get(`${first}/${last}`);',
    'wait.until(ExpectedConditions.urlContains("/view"));',
    'await expect(page).toHaveURL(new RegExp(`${id}/view`));',
  ]) assert.deepEqual(urlsOf(code), [], code);
});

test('GRD-02 decision 82 URLs: unrecorded navigation URLs are still detected, however they are built', () => {
  for (const [code, value] of [
    ['await page.goto(`${x}/custom/page`);', '/custom/page'],
    ['await page.goto(`${a}/${b}`);', '/${b}'],
    ['await page.goto(\n  `${x}/custom/page`\n);', '/custom/page'],
    ['const target = `${x}/custom/page`;\nawait page.goto(target);', '/custom/page'],
    ['const url = `${x}/custom/page`;', '/custom/page'],
    ['const root = process.env.SF_INSTANCE_URL;\nconst next = `${root}/custom`;', '/custom'],
    ['await openTab(`${x}/lightning/o/Account/new`);', '/lightning/o/Account/new'],
    ['await expect(page).toHaveURL(`${baseUrl}/custom`);', '/custom'],
    ['page.goto(f"{BASE_URL}/lightning/o/Account/new")', '/lightning/o/Account/new'],
    ['driver.get(baseUrl + "/lightning/o/Account/new");', '/lightning/o/Account/new'],
    ['driver.get(baseUrl + "/lightning/r/Opportunity/" + id + "/edit");', '/lightning/r/Opportunity/${id}/edit'],
    ['driver.Navigate().GoToUrl(b + "/custom");', '/custom'],
    ['driver.navigate().to(b + "/custom");', '/custom'],
    ['driver.Url = "/custom";', '/custom'],
    ['wd.get("/custom/page")', '/custom/page'],
  ]) assert.deepEqual(urlsOf(code), [value], code);
  // The same expressions with recorded paths pass; a path joined with `+` is judged as a whole.
  assert.deepEqual(urlsOf('driver.get(baseUrl + "/lightning/r/Opportunity/" + id + "/view");'), []);
  assert.deepEqual(urlsOf('const target = `${x}/lightning/o/Opportunity/new`;\nawait page.goto(target);'), []);
});

test('GRD-02 decision 82 the TODO of a joined URL is placed above its line', () => {
  const run = oppRun({ ...OPP_ANSWER, locators: [], files: [{ ...OPP_ANSWER.files[0], content: 'const d = `${m}/${day}/${y}`;\n  await page.goto(base + "/lightning/r/Opportunity/" + id + "/edit");\n' }] });
  assert.deepEqual(run.gaps, ['URL is not in the recording: /lightning/r/Opportunity/${id}/edit']);
  assert.deepEqual(run.files[0].content.split('\n').slice(0, 3), ['const d = `${m}/${day}/${y}`;', '  // TODO: URL is not in the recording: /lightning/r/Opportunity/${id}/edit', '  await page.goto(base + "/lightning/r/Opportunity/" + id + "/edit");']);
});

// ------------------------------------------------------------------ decision 72 in processAutomation

const OPP_ANSWER = {
  framework: 'playwright',
  language: 'TypeScript',
  files: [{
    path: 'tests/opportunity.spec.ts',
    role: 'spec',
    content: [
      "import { test, expect } from '@playwright/test';",
      '',
      "test('TC-001 create', async ({ page }) => {",
      "  await page.goto(process.env.SF_INSTANCE_URL + '/lightning/o/Opportunity/new');",
      "  await page.getByRole('textbox', { name: 'Opportunity Name', exact: true }).fill('Acme - 200 Widgets');",
      "  await page.locator('[data-testid=\"save-opp\"]').click();",
      "  await page.goto('https://acme.my.salesforce.com/lightning/page/home');",
      '});',
      '',
    ].join('\n'),
  }],
  locators: [
    { id: 'L1', intent: 'Name', strategy: 'role', value: 'textbox', name: 'Opportunity Name', usedIn: ['tests/opportunity'], steps: [2] },
    { id: 'L2', intent: 'Save', strategy: 'css', value: '[data-testid="save-opp"]', usedIn: ['tests/opportunity'], steps: [12] },
  ],
  gaps: [],
  assumptions: [],
};

function oppRun(answer = OPP_ANSWER) {
  return automationFromText(JSON.stringify(answer), { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'], grounding: OPP.grounding });
}

test('GRD-02 decision 72: an ungrounded locator keeps its code, gets a gap and a TODO above its first use', () => {
  const run = oppRun();
  assert.equal(run.files.length, 1, 'no file is dropped');
  assert.deepEqual(run.gaps, ['Locator L2 is not in the recording: [data-testid="save-opp"]', 'URL is not in the recording: https://acme.my.salesforce.com/lightning/page/home']);
  const lines = run.files[0].content.split('\n');
  const i = lines.findIndex((l) => l.includes("page.locator('[data-testid=\"save-opp\"]')"));
  assert.equal(lines[i - 1], '  // TODO: Locator L2 is not in the recording: [data-testid="save-opp"]');
  const u = lines.findIndex((l) => l.includes("goto('https://acme"));
  assert.equal(lines[u - 1], '  // TODO: URL is not in the recording: https://acme.my.salesforce.com/lightning/page/home');
  assert.ok(!run.warnings.some((w) => /had no TODO/.test(w)), 'the TODOs are where the code uses them, not added at the top');
  assert.deepEqual({ total: run.grounding.total, grounded: run.grounding.grounded, derived: run.grounding.derived, ungrounded: run.grounding.ungrounded, urls: run.grounding.urlsUngrounded }, { total: 2, grounded: 1, derived: 0, ungrounded: 1, urls: 1 });
  assert.deepEqual(run.grounding.gaps, run.gaps);
});

test('GRD-02 decision 80: citation issues are one run warning, never a gap or TODO; fabricated locators keep decision 72', () => {
  const answer = {
    ...OPP_ANSWER,
    files: [{ ...OPP_ANSWER.files[0], content: OPP_ANSWER.files[0].content.replace("  await page.goto('https://acme.my.salesforce.com/lightning/page/home');\n", "  await page.getByRole('button', { name: 'Save', exact: true }).click();\n") }],
    locators: [
      { id: 'L1', strategy: 'role', value: 'textbox', name: 'Opportunity Name', usedIn: ['tests/opportunity'] },
      { id: 'L2', strategy: 'css', value: '[data-testid="save-opp"]', usedIn: ['tests/opportunity'], steps: [12] },
      { id: 'L3', strategy: 'role', value: 'button', name: 'Save', usedIn: ['tests/opportunity'], steps: [99] },
      { id: 'L4', strategy: 'label', value: 'Close Date', usedIn: ['tests/opportunity'], steps: [] },
    ],
  };
  const run = oppRun(answer);
  assert.deepEqual(run.gaps, ['Locator L2 is not in the recording: [data-testid="save-opp"]'], 'only the fabricated locator is a gap');
  assert.equal((run.files[0].content.match(/TODO: Locator/g) || []).length, 1);
  assert.deepEqual(run.locators.map((l) => l.steps), [[], [12], [99], []], 'citations are kept as the answer gave them');
  assert.deepEqual(run.warnings, ['Step citations that do not match the recording (decision 80: the locators are judged on the evidence, not on the citation): L1 cites no step, found at step 2; L3 cites step 99, which does not exist; found at step 12.']);
  assert.deepEqual({ ...run.grounding.citations }, { checked: 3, ok: 1, missing: 1, incorrect: 0, nonexistent: 1, accuracy: 1 / 3 });
  assert.deepEqual([run.grounding.grounded, run.grounding.ungrounded], [3, 1]);
});

test('GRD-02 decision 80: an answer that cites no steps at all (before GRD-01) gets one short warning and no gaps', () => {
  const answer = { ...OPP_ANSWER, locators: OPP_ANSWER.locators.filter((l) => l.id === 'L1').map(({ steps, ...l }) => l) };
  answer.files = [{ ...answer.files[0], content: answer.files[0].content.split('\n').filter((l) => !/save-opp|acme\.my/.test(l)).join('\n') }];
  const run = oppRun(answer);
  assert.deepEqual(run.gaps, []);
  assert.deepEqual(run.warnings, ['The answer cites no recorded steps for its locators (GRD-01). Grounding was checked against the whole recording; the locators themselves are not affected.']);
  assert.equal(run.grounding.grounded, 1);
  assert.equal(run.grounding.citations.missing, 1);
});

test('GRD-02 decision 72: a TODO that cannot be placed goes to the top of the spec, like any gap', () => {
  const answer = { ...OPP_ANSWER, locators: [{ id: 'L9', strategy: 'label', value: 'Nowhere Field', usedIn: ['tests/opportunity'] }] };
  const run = oppRun(answer);
  assert.ok(run.gaps.includes('Locator L9 is not in the recording: Nowhere Field'));
  assert.match(run.files[0].content, /^\/\/ TODO: gaps reported for this script[^\n]*\n\/\/ TODO: Locator L9 is not in the recording: Nowhere Field/);
});

test('GRD-02 decision 72: Python comments and indentation', () => {
  const files = [{ path: 'tests/t.py', content: 'def test_tc_001(page):\n    page.locator("#ghost").click()\n' }];
  const out = applyGrounding({ files, locators: [{ id: 'L1', strategy: 'css', value: '#ghost' }] }, [{ id: 'L1', kind: 'locator', verdict: 'ungrounded', strategy: 'css', value: '#ghost' }], 'Python');
  assert.equal(out.files[0].content, 'def test_tc_001(page):\n    # TODO: Locator L1 is not in the recording: #ghost\n    page.locator("#ghost").click()\n');
  assert.equal(groundingGap({ kind: 'locator', id: 'L4', strategy: 'role', value: 'button', name: 'Sav' }), 'Locator L4 is not in the recording: role button named "Sav"');
});

test('GRD-02 the E2E mock answer: its invented test id locator is flagged; its Save locator is grounded', () => {
  const run = automationFromText(mockAutomation('ok', OPP.user), { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'], grounding: OPP.grounding });
  const by = Object.fromEntries(run.grounding.items.filter((i) => i.kind === 'locator').map((i) => [i.id, i.verdict]));
  // L3 (Contact Email) is a field of the E2E fixture, not of this benchmark recording.
  assert.deepEqual(by, { L1: 'grounded', L2: 'ungrounded', L3: 'ungrounded' });
  assert.ok(run.gaps.includes('Locator L2 is not in the recording: [data-testid="save-opp"]'));
});

test('GRD-02 / AUTO-09 a follow-up run adds its grounding to the run it continues', () => {
  const a = { ...oppRun(), id: 'a', createdAt: 1, files: [{ ...oppRun().files[0], name: 'opportunity.spec.ts' }] };
  const b = { ...oppRun(), id: 'b', createdAt: 2, files: [{ ...oppRun().files[0], name: 'opportunity.spec.ts' }] };
  const m = mergeRuns(a, b);
  assert.equal(m.grounding.total, 4);
  assert.equal(m.grounding.ungrounded, 2);
  assert.equal(mergeRuns({ ...a, grounding: null }, b).grounding.total, 2);
  assert.equal(mergeRuns({ ...a, grounding: undefined }, { ...b, grounding: null }).grounding, null);
});

test('GRD-02 / AUTO-08 an accepted fix removes the decision 72 TODO and gap and marks the locator fixed', () => {
  const run = oppRun();
  const fixed = applyLocatorFix(run, { locatorId: 'L2', locator: { strategy: 'testid', value: 'save-opportunity', usedIn: ['tests/opportunity'] }, oldCode: "page.locator('[data-testid=\"save-opp\"]')", newCode: "page.getByTestId('save-opportunity')" });
  assert.ok(fixed.ok, fixed.error);
  assert.doesNotMatch(fixed.run.files[0].content, /Locator L2 is not in the recording/);
  assert.match(fixed.run.files[0].content, /URL is not in the recording/, 'other flags stay');
  assert.deepEqual(fixed.run.gaps, ['URL is not in the recording: https://acme.my.salesforce.com/lightning/page/home']);
  const l2 = fixed.run.grounding.items.find((i) => i.id === 'L2');
  assert.equal(l2.verdict, 'ungrounded');
  assert.ok(l2.fixedAt);
  assert.equal(fixed.run.grounding.fixed, 1);
});

test('GRD-02 / AUTO-08 Fix with AI is sent the code that uses the locator, not the decision 72 TODO above it', () => {
  const run = oppRun();
  const l2 = run.locators.find((l) => l.id === 'L2');
  assert.deepEqual(codeLinesFor(run, l2).map((l) => l.text), ["await page.locator('[data-testid=\"save-opp\"]').click();"]);
});

test('GRD-02 the Markdown export lists what is not from the recording', () => {
  const run = { ...oppRun(), frameworkLabel: 'Playwright', caseIds: ['TC-001'] };
  const md = filesToMarkdown(run, run.files);
  assert.match(md, /## Not from the recording\n\n- L2 `\[data-testid="save-opp"\]`: Not in the recording: "save-opp"\.\n- URL `https:\/\/acme\.my\.salesforce\.com\/lightning\/page\/home`: Not a recorded URL/);
});
