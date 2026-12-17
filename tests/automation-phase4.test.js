// AUTO-03 page objects, AUTO-04 data-driven (owner decision 32), AUTO-08 verifier and Fix with AI (owner decision 33).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { golden } from './helpers.js';
import { pascalName, pageFor, pageClasses, pageFilePath } from '../shared/pom.js';
import { parseCsv, parseDataFile, rowsToCsv, rowsToJson } from '../shared/data-file.js';
import { stepSignature, dataDrivenGroups, validateDataDriven, caseIdColumn } from '../shared/data-driven.js';
import { pageKey, candidateMatches, expectedContext, mergeFrameResults, judge, acceptanceHelp, seenAsText } from '../shared/verify-check.js';
import { guardCell } from '../shared/exporters/csv.js';
import { applyLocatorFix, fixOccurrences, filesUsing } from '../shared/automation.js';
import { nativeFilename } from '../shared/exporters/filenames.js';
import { verifier, sfConfig } from '../shared/dual.js';
import { buildAutomationPrompt, formatCases } from '../background/prompts/automation.js';
import { buildFixPrompt } from '../background/prompts/fix-locator.js';
import { codeLinesFor, buildFixRequest } from '../background/fix-input.js';
import { defaultSettings, effectiveSfConfig } from '../shared/settings.js';

const cfg = effectiveSfConfig(defaultSettings());
const NEW = 'https://acme.lightning.force.com/lightning/o/Opportunity/new';
const VIEW = 'https://acme.lightning.force.com/lightning/r/Opportunity/006Hn00000AbCdEIAV/view';
const btn = (name, extra = {}) => ({ tag: 'button', role: 'button', accessibleName: name, candidates: [{ strategy: 'role', role: 'button', name, value: 'button', exact: true, score: 95, matchCount: 1, totalCount: 1, ...extra }], shadowPath: [] });

function mockCase(id, name, extra = {}) {
  return {
    id, title: `Create ${name} (${id})`, module: 'Opportunities', sfObject: 'Opportunity', type: 'Functional', priority: 'High', tags: [],
    acceptanceCriteria: [], userContext: '', preconditions: [], dataSetup: [], testData: [`Opportunity Name = ${name}`],
    steps: [{ step: 1, action: 'Open "New Opportunity"', expected: 'The dialog opens' }, { step: 2, action: `Enter "${name}" in "Opportunity Name" and click "Save"`, expected: 'Saved' }],
    expectedResult: `Toast "${name} was created." appears`, automationCandidate: { value: true, reason: '' }, ...extra,
  };
}

// ------------------------------------------------------------------ AUTO-03

test('AUTO-03 page classes: one per page type and object, CPQ line editor by frame, steps in order of first use', () => {
  const events = [
    { type: 'navigate', url: VIEW, framePath: [] },
    { type: 'click', url: VIEW, framePath: [], target: btn('New Quote') },
    { type: 'click', url: 'https://acme--sbqq.vf.force.com/apex/sbqq__sb', framePath: [{ selector: 'iframe[name="sb-frame"]', src: '/apex/sbqq__sb' }], cpqAction: 'Calculate', target: btn('Calculate') },
    { type: 'observe', kind: 'toast', framePath: [] },
    { type: 'click', url: NEW, framePath: [], target: btn('Save') },
  ];
  assert.deepEqual(pageClasses(events, cfg).map((p) => [p.className, p.steps]), [
    ['OpportunityRecordPage', [1, 2]],
    ['QuoteLineEditorPage', [3, 4]],
    ['OpportunityNewPage', [5]],
  ]);
  assert.equal(pageFor({ url: 'https://acme.lightning.force.com/lightning/r/SBQQ__Quote__c/a0x000000000001AAA/view' }, cfg).className, 'SbqqQuoteRecordPage');
  assert.equal(pascalName('my_custom_tab'), 'MyCustomTab');
  assert.equal(pageFilePath('OpportunityRecordPage', 'Python'), 'pages/opportunity_record_page.py');
  assert.equal(pageFilePath('OpportunityRecordPage', 'Java'), 'src/test/java/pages/OpportunityRecordPage.java');
});

test('AUTO-03 AUTO-04 prompts: page classes and data-driven groups stated by code (snapshots); single file unchanged', () => {
  const cases = [mockCase('TC-001', 'Acme'), mockCase('TC-002', 'Globex'), { ...mockCase('TC-003', 'Initech'), steps: [{ step: 1, action: 'Click "Save" without a name', expected: 'Error' }] }];
  const events = [{ type: 'navigate', url: NEW, framePath: [] }, { type: 'click', url: NEW, framePath: [], target: btn('Save') }];
  const base = { framework: 'playwright', language: 'TypeScript', cases, events, context: { objectApiName: 'Opportunity' }, loginStrategy: 'frontdoor', sfConfig: cfg };
  const single = buildAutomationPrompt(base);
  assert.doesNotMatch(single.system, /Page Object Model|Data-driven/);
  assert.match(single.user, /- Output structure: single file\n- Login strategy/);
  const p = buildAutomationPrompt({ ...base, structure: 'pom', dataDriven: true, recordedOn: '2026-12-04' });
  assert.deepEqual(p.pages.map((x) => x.className), ['OpportunityNewPage']);
  assert.deepEqual(p.groups, [{ id: 'G1', caseIds: ['TC-001', 'TC-002'] }]);
  assert.match(p.system, /NOT YET CONFIRMED: recorded 2026-12-04/);
  assert.match(p.system, /G1 = TC-001, TC-002/);
  assert.match(p.system, /data\/opportunity-<group id in lowercase>\.json/);
  assert.match(p.system, /"role": "spec \| page \| data \| setup"/);
  assert.match(p.user, /- OpportunityNewPage \(new-record, Opportunity\): pages\/OpportunityNewPage\.ts; owns recorded steps 1, 2/);
  golden('prompt-automation-pom-dd-playwright-ts.system.txt', p.system);
  golden('prompt-automation-pom-dd-playwright-ts.user.txt', p.user);
  const java = buildAutomationPrompt({ ...base, framework: 'selenium', language: 'Java', dataDriven: true });
  assert.match(java.system, /src\/test\/resources\/data\/opportunity-<group id in lowercase>\.csv/);
  assert.match(java.system, /@CsvFileSource/);
});

// ------------------------------------------------------------------ AUTO-04 data files

test('AUTO-04 data files: CSV with quotes and newlines, JSON arrays, round trips; no spreadsheet guard on test data', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","he said ""hi""\nthen"\n'), [['a', 'b'], ['x, y', 'he said "hi"\nthen']]);
  const j = parseDataFile('[{"caseId":"TC-001","amount":5},{"caseId":"TC-002","note":"-5 discount"}]', 'data/x.json');
  assert.deepEqual(j.columns, ['caseId', 'amount', 'note']);
  assert.deepEqual(j.rows[0], { caseId: 'TC-001', amount: '5', note: '' });
  const csv = rowsToCsv(j.columns, j.rows);
  assert.match(csv, /^﻿"caseId","amount","note"\r\n/);
  assert.match(csv, /"TC-002","","-5 discount"/, 'a leading "-" is test data, not an injection to guard');
  assert.deepEqual(parseDataFile(csv, 'x.csv').rows, j.rows);
  assert.equal(JSON.parse(rowsToJson(j.rows)).length, 2);
  assert.match(parseDataFile('{"no":1}', 'x.json').error, /not an array of rows/);
  assert.match(parseDataFile('[oops', 'x.json').error, /not valid JSON/);
  assert.equal(caseIdColumn(['Case ID', 'x']), 'Case ID');
  assert.equal(nativeFilename({ path: 'data/opportunity-g1.json', role: 'data', content: '[]' }, 'playwright', 'TypeScript'), 'opportunity-g1.json');
  assert.equal(nativeFilename({ path: 'data/rows', role: 'data', content: 'a' }, 'selenium', 'Java'), 'rows.csv');
});

test('AUTO-04 decision 35 data files keep exact values (formula-like, quoted, commas, multiline); exports keep the guard', () => {
  const values = ['=SUM(A1)', '+1 day', '-5 discount', '@mention', 'He said "yes"', 'Acme, Inc.', 'Line one\nLine two', '  padded  '];
  const rows = values.map((v, i) => ({ caseId: `TC-00${i + 1}`, value: v }));
  const csv = rowsToCsv(['caseId', 'value'], rows);
  assert.ok(!csv.includes("\"'"), 'no spreadsheet prefix in a test data file');
  assert.ok(csv.includes('"He said ""yes"""'), 'inner quotes doubled');
  assert.ok(csv.includes('"Acme, Inc."'), 'commas quoted');
  assert.ok(csv.includes('"Line one\nLine two"'), 'line breaks kept inside the quoted cell');
  assert.deepEqual(parseDataFile(csv, 'data.csv').rows, rows, 'CSV round trip gives the exact source values');
  assert.deepEqual(JSON.parse(rowsToJson(rows)), rows, 'JSON keeps them too');
  // User-facing CSV exports (test cases, RTM) keep the SEC-06 guard.
  for (const v of values.slice(0, 4)) assert.equal(guardCell(v)[0], "'", v);
});

test('AUTO-04 decision 32 step signature:own test data, placeholders and numbers ignored; different steps differ', () => {
  const a = mockCase('TC-001', 'Acme');
  const b = mockCase('TC-002', 'Globex Corporation');
  const c = { ...mockCase('TC-003', '<EMAIL_1>'), testData: [] };
  assert.equal(stepSignature(a), stepSignature(b));
  assert.equal(stepSignature(a), stepSignature(c));
  const d = { ...mockCase('TC-004', 'X'), steps: [{ step: 1, action: 'Open "New Opportunity"', expected: '' }, { step: 2, action: 'Click "Cancel"', expected: '' }] };
  assert.notEqual(stepSignature(a), stepSignature(d));
  assert.deepEqual(dataDrivenGroups([a, d, b]), [{ id: 'G1', caseIds: ['TC-001', 'TC-002'] }]);
  assert.deepEqual(dataDrivenGroups([a, d]), []);
});

function ddInput(rows, extraFiles = []) {
  const cases = [mockCase('TC-001', 'Acme'), mockCase('TC-002', 'Globex'), { ...mockCase('TC-003', 'Initech'), steps: [{ step: 1, action: 'Click "Cancel"', expected: '' }] }];
  const source = formatCases(cases) + '\n## Recorded steps\n1. Enter "Acme" in textbox "Opportunity Name"';
  return {
    files: [
      { path: 'tests/opportunity.spec.ts', role: 'spec', content: "for (const row of rows) test(`${row.caseId}`, ...);\ntest('TC-003 cancel', ...);" },
      { path: 'data/opportunity-g1.json', role: 'data', content: JSON.stringify(rows) },
      ...extraFiles,
    ],
    groups: dataDrivenGroups(cases),
    cases,
    caseIds: ['TC-001', 'TC-002', 'TC-003'],
    sourceText: source,
    caseText: (id) => formatCases(cases.filter((c) => c.id === id)),
  };
}

test('AUTO-04 decision 32 validation passes when every row maps to its case and every value traces to the inputs', () => {
  const r = validateDataDriven(ddInput([
    { caseId: 'TC-001', name: 'Acme', expectedToast: 'Toast "Acme was created." appears' },
    { caseId: 'TC-002', name: 'Globex', expectedToast: 'Globex was created.' },
  ]));
  assert.deepEqual(r, { ok: true, problems: [], rows: 2, consolidated: ['TC-001', 'TC-002'] });
});

test('AUTO-04 decision 32 validation fails on invented values, swapped expected results, unknown or ungrouped cases, missing ids', () => {
  const invented = validateDataDriven(ddInput([{ caseId: 'TC-001', name: 'Invented Corp' }, { caseId: 'TC-002', name: 'Globex' }]));
  assert.match(invented.problems.join(' '), /"Invented Corp" in "name" is not in the recording/);
  const swapped = validateDataDriven(ddInput([{ caseId: 'TC-001', name: 'Acme', expected: 'Globex was created.' }, { caseId: 'TC-002', name: 'Globex', expected: 'Acme was created.' }]));
  assert.equal(swapped.problems.filter((p) => /expected value/.test(p)).length, 2, 'an expected result belongs to its own row');
  const ungrouped = validateDataDriven(ddInput([{ caseId: 'TC-003', name: 'Initech' }]));
  assert.match(ungrouped.problems.join(' '), /TC-003 does not share its steps/);
  const unknown = validateDataDriven(ddInput([{ caseId: 'TC-009', name: 'Acme' }]));
  assert.match(unknown.problems.join(' '), /not one of the selected cases/);
  const noId = validateDataDriven(ddInput([{ name: 'Acme' }]));
  assert.match(noId.problems.join(' '), /no caseId column/);
  const omitted = ddInput([{ caseId: 'TC-001', name: 'Acme' }]);
  omitted.files[0].content = "for (const row of rows) test(`${row.caseId}`, ...);";
  assert.match(validateDataDriven(omitted).problems.join(' '), /No test and no data row for TC-002, TC-003/);
  assert.equal(validateDataDriven({ ...omitted, truncated: true }).problems.some((p) => /No test/.test(p)), false, 'a cut-off answer is AUTO-09\'s');
});

// ------------------------------------------------------------------ AUTO-08 verifier

test('AUTO-08 verifier helpers: frame path match, verdict, words for results, closeness', () => {
  const fp = [{ selector: 'iframe[name="sb-frame"]' }];
  assert.equal(verifier.framePathMatches([], []), true);
  assert.equal(verifier.framePathMatches(fp, [{ selector: 'iframe[name="sb-frame"]', src: '/apex/sbqq__sb' }]), true);
  assert.equal(verifier.framePathMatches(fp, []), false);
  assert.equal(verifier.framePathMatches([{ selector: 'iframe' }], [{ selector: 'iframe', unresolved: true }]), false);
  assert.deepEqual([verifier.classify(0, 0), verifier.classify(2, 0), verifier.classify(2, 1), verifier.classify(3, 2)], ['none', 'hidden', 'pass', 'multiple']);
  assert.deepEqual([verifier.countText(0, 0), verifier.countText(1, 1), verifier.countText(3, 1), verifier.countText(2, 0)], ['0 matches', '1 visible', '3 matches, 1 visible', '2 matches, none visible']);
  assert.equal(verifier.closeness('Save button', { accessibleName: 'Save', testAttributes: {} }), 0.5);
  assert.deepEqual(verifier.TESTID_ATTRS, ['data-testid', 'data-test', 'data-cy', 'data-id']);
});

test('AUTO-08 decision 33 expected context: page from the recorded candidate, dialog from its scope, else the one recorded page', () => {
  const rec = { events: [
    { type: 'click', url: NEW, framePath: [], target: btn('Save', { scope: { selector: '[role="dialog"]:not(#auraError)', name: 'New Opportunity' } }) },
    { type: 'click', url: VIEW, framePath: [], target: btn('Edit') },
  ] };
  assert.deepEqual(expectedContext({ strategy: 'role', value: 'button', name: 'Save', framePath: [] }, rec, cfg), { pages: ['new-record:Opportunity'], dialog: true, source: 'locator' });
  assert.deepEqual(expectedContext({ strategy: 'css', value: '#x', framePath: [] }, rec, cfg), { pages: null, dialog: null, source: 'unknown' });
  assert.deepEqual(expectedContext({ strategy: 'css', value: '#x', framePath: [] }, { events: rec.events.slice(0, 1) }, cfg).pages, ['new-record:Opportunity']);
  assert.equal(expectedContext({ strategy: 'css', value: '#x', framePath: [{ selector: 'iframe' }] }, rec, cfg).source, 'framed');
  assert.equal(pageKey(VIEW.replace('/view', '/edit'), cfg), pageKey(VIEW, cfg));
  assert.equal(candidateMatches({ strategy: 'css', css: '#a', value: '#a' }, { strategy: 'css', value: '#a' }), true);
  assert.equal(candidateMatches({ strategy: 'role', role: 'button', name: 'Save' }, { strategy: 'role', value: 'button', name: 'Save & New' }), false);
});

test('AUTO-08 decision 33 judge: pass needs one visible match on the right page and in the dialog; unknown page is not confirmed', () => {
  const one = { id: 'L1', status: 'pass', total: 2, visible: 1, text: '2 matches, 1 visible', inDialog: true };
  const exp = { pages: ['new-record:Opportunity'], dialog: true, source: 'locator' };
  assert.equal(judge(one, exp, NEW, cfg).confirmed, true);
  const wrong = judge(one, exp, VIEW, cfg);
  assert.equal(wrong.status, 'wrongPage');
  assert.match(wrong.detail, /Recorded on the new-record page of Opportunity; the tab shows the record page of Opportunity/);
  assert.equal(judge({ ...one, inDialog: false }, exp, NEW, cfg).status, 'wrongDialog');
  const unknown = judge(one, { pages: null, dialog: null, source: 'unknown' }, NEW, cfg);
  assert.equal(unknown.ok, true);
  assert.equal(unknown.confirmed, false);
  assert.equal(judge(one, { pages: null, dialog: null, source: 'framed' }, NEW, cfg).confirmed, true);
  assert.equal(judge(undefined, exp, NEW, cfg).status, 'noFrame');
  assert.equal(judge({ ...one, status: 'hidden', visible: 0, text: '2 matches, none visible' }, exp, NEW, cfg).confirmed, false);
});

test('AUTO-08 decision 36 page unknown: listed as unresolved; acceptance needs a check on the recorded page', () => {
  const one = { id: 'L1', status: 'pass', total: 1, visible: 1, text: '1 visible' };
  const unknown = judge(one, { pages: null, dialog: null, source: 'unknown' }, NEW, cfg);
  assert.match(unknown.text, /^Unresolved, page not checked/);
  assert.equal(unknown.confirmed, false);
  const help = acceptanceHelp({ checked: true, ...unknown });
  assert.match(help, /cannot be accepted on any page/);
  assert.match(help, /record that step, generate the scripts again, then verify on that page/);
  const wrong = judge(one, { pages: ['new-record:Opportunity'], dialog: null, source: 'locator' }, VIEW, cfg);
  assert.match(acceptanceHelp({ checked: true, ...wrong }), /open the page where this element was recorded, run Verify locators there/);
  assert.match(acceptanceHelp({ checked: false, ok: false, confirmed: false, status: 'unchecked' }), /open the page where this element was recorded in this tab/);
  assert.match(acceptanceHelp({ checked: true, ok: false, confirmed: false, status: 'multiple', checks: { page: 'ok' } }), /exactly one visible element on the recorded page/);
  assert.equal(acceptanceHelp({ checked: true, ...judge(one, { pages: ['new-record:Opportunity'], dialog: null, source: 'locator' }, NEW, cfg) }), '');
});

test('AUTO-08 merge: two frames with the same path add up (ambiguous); an inaccessible frame wins', () => {
  const m = mergeFrameResults([
    { results: [{ id: 'A', status: 'pass', total: 1, visible: 1, text: '1 visible' }, { id: 'B', status: 'pass', total: 1, visible: 1, text: '1 visible' }] },
    { results: [{ id: 'A', status: 'pass', total: 1, visible: 1, text: '1 visible' }, { id: 'B', status: 'inaccessible', total: 0, visible: 0, text: 'x' }] },
  ]);
  assert.equal(m.A.status, 'multiple');
  assert.equal(m.A.frames, 2);
  assert.equal(m.B.status, 'inaccessible');
});

// ------------------------------------------------------------------ AUTO-08 Fix with AI

function fixRun() {
  return {
    framework: 'playwright', language: 'TypeScript', maskMap: [{ placeholder: '<EMAIL_1>', value: 'jane@acme.com' }],
    files: [
      { path: 'tests/opportunity.spec.ts', name: 'opportunity.spec.ts', role: 'spec', content: "await page.locator('[data-testid=\"save-opp\"]').click();\nawait page.locator('[data-testid=\"save-opp\"]').isVisible();\nawait page.fill('#email', 'jane@acme.com');\n" },
      { path: 'tests/other.spec.ts', name: 'other.spec.ts', role: 'spec', content: "await page.locator('[data-testid=\"save-opp\"]').click();\n" },
    ],
    locators: [{ id: 'L2', intent: 'Save', strategy: 'css', value: '[data-testid="save-opp"]', framePath: [], shadowPath: [], usedIn: ['tests/opportunity'] }],
  };
}

test('AUTO-08 plan assumption 11 applyLocatorFix replaces every exact occurrence in the files that use the locator', () => {
  const run = fixRun();
  const fix = { locatorId: 'L2', locator: { strategy: 'testid', value: 'save-opportunity', usedIn: [] }, oldCode: "page.locator('[data-testid=\"save-opp\"]')", newCode: "page.getByTestId('save-opportunity')" };
  assert.equal(filesUsing(run, run.locators[0]).length, 1);
  assert.equal(fixOccurrences(run, run.locators[0], fix.oldCode), 2);
  const out = applyLocatorFix(run, fix);
  assert.equal(out.ok, true);
  assert.equal(out.replaced, 2);
  assert.doesNotMatch(out.run.files[0].content, /save-opp"/);
  assert.match(out.run.files[1].content, /save-opp"/, 'a file that does not use the locator is left alone');
  assert.deepEqual(out.run.locators[0].usedIn, ['tests/opportunity']);
  assert.equal(out.run.locators[0].strategy, 'testid');
  assert.equal(out.run.fixes.length, 1);
  const refused = applyLocatorFix(run, { ...fix, oldCode: 'page.locator("#nothing")' });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /not found/);
});

test('AUTO-08 Fix with AI prompt: the locator, its result, the code lines and the area; masked (snapshot)', () => {
  const run = fixRun();
  const loc = run.locators[0];
  assert.deepEqual(codeLinesFor(run, loc).map((l) => l.line), [1, 2]);
  const area = { url: NEW, matchCount: 0, matches: [], nearby: [{ tag: 'button', role: 'button', accessibleName: 'Save', testAttributes: { 'data-testid': 'save-opportunity' }, text: 'Save', visible: true, candidates: [] }, { tag: 'input', label: 'Contact Email', text: '', placeholder: 'jane@acme.com' }] };
  const p = buildFixPrompt({ framework: 'playwright', language: 'TypeScript', locator: loc, verification: { text: 'No match: 0 matches' }, codeLines: codeLinesFor(run, loc), area });
  assert.match(p.system, /You are a senior SDET fixing one broken locator/);
  golden('prompt-fix-locator.system.txt', p.system);
  golden('prompt-fix-locator.user.txt', p.user);
  const req = buildFixRequest(defaultSettings(), run, loc, { text: 'No match: 0 matches' }, area);
  assert.doesNotMatch(req.user, /jane@acme\.com/);
  assert.match(req.user, /<EMAIL_1>/);
  assert.ok(req.estimate.inputTokens > 100);
});

test('AUTO-08 decision 112 a label that is not the name: said in the panel, never in the text for Fix with AI', () => {
  const page = 'http://localhost:4310/lightning/o/Opportunity/new';
  const expected = { pages: null, dialog: null, source: 'framed' };
  const none = { id: 'L1', status: 'none', total: 0, visible: 0, text: '0 matches', seenAs: ['*Opportunity Name'] };
  const v = judge(mergeFrameResults([{ results: [none] }]).L1, expected, page, sfConfig);
  assert.deepEqual([v.ok, v.confirmed, v.text, v.detail, v.seenAs], [false, false, 'No match: 0 matches', '', ['*Opportunity Name']]);
  assert.equal(seenAsText(v), 'The page shows this label, but a script looks for the exact name, and here that is "*Opportunity Name".');
  assert.equal(seenAsText({ text: 'No match' }), '');
  const pass = judge({ ...none, status: 'pass', total: 1, visible: 1 }, expected, page, sfConfig);
  assert.equal('seenAs' in pass, false);
});

test('AUTO-08 decision 112 the verifier compares names with content/accname.js, not with the recorder label', async () => {
  const { readFileSync } = await import('node:fs');
  const { accname } = await import('../shared/dual.js');
  assert.equal(accname.flat(' \u00a0* Opportunity\n  Name\u200b '), '* Opportunity Name');
  const code = readFileSync(new URL('../content/verifier.js', import.meta.url), 'utf8');
  // The label is still used to explain a miss, after nothing was found; it never decides a match.
  for (const line of code.split('\n').filter((l) => /L\(\)\.(?:accessibleName|labelText)\(/.test(l))) assert.match(line, /!els\.length/);
  assert.doesNotMatch(readFileSync(new URL('../content/accname.js', import.meta.url), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''), /stripRequired|slds-required|accessibleName/);
});

test('AUTO-08 the verifier is a dual script loaded in every frame before content.js', async () => {
  const { CONTENT_FILES } = await import('../shared/constants.js');
  assert.ok(CONTENT_FILES.indexOf('content/verifier.js') > CONTENT_FILES.indexOf('content/locators.js'));
  assert.ok(CONTENT_FILES.indexOf('content/verifier.js') > CONTENT_FILES.indexOf('content/accname.js'));
  assert.equal(CONTENT_FILES.at(-1), 'content/content.js');
  assert.ok(sfConfig.scopeContainers.length);
});
