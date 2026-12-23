// AUTO-01, AUTO-02, AUTO-05, AUTO-06, AUTO-07, AUTO-09, AUTO-10, owner decisions 13 and 16.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRAMEWORKS, LANGUAGE_INFO, REFERENCE_MAX } from '../shared/constants.js';
import { defaultSettings, mergeSettings, effectiveSfConfig } from '../shared/settings.js';
import { sfConfig, masking } from '../shared/dual.js';
import { validate, AUTOMATION_SCHEMA } from '../shared/schema.js';
import {
  isLoginEvent, splitLoginSteps, withoutLoginSnapshots, codeIssues, todoComments, gapHasTodo, ensureGapTodos, missingCases, processAutomation,
  mergeRuns, filesForMode, filesToMarkdown, fallbackScriptName,
} from '../shared/automation.js';
import { nativeFilename, classNameIn, scriptBaseName } from '../shared/exporters/filenames.js';
import { buildAutomationPrompt, SELENIUM_HELPERS, formatAutomationStep } from '../background/prompts/automation.js';
import { buildAutomationRequest, automationTarget, expectedAutomationTokens } from '../background/automate-input.js';
import { automationFromText } from '../background/parse-automation.js';
import { buildGenerationRequest } from '../background/generate-input.js';
import { buildReviewRequest } from '../background/quality-input.js';
import { buildDataSetupRequest } from '../background/datasetup-input.js';
import { buildBugRequest } from '../background/bug-input.js';
import { AUTHENTICATED_PRECONDITION } from '../background/prompts/testcases.js';
import { locatorHint } from '../shared/locator-hints.js';
import { mockAutomation } from '../e2e/mock-groq.mjs';
import { golden } from './helpers.js';

const PAIRS = Object.entries(FRAMEWORKS).flatMap(([fw, f]) => f.languages.map((l) => [fw, l]));
const HOST = 'https://acme--uat.sandbox.lightning.force.com';
const cand = (o) => ({ matchCount: 1, totalCount: 1, ...o });

function recording() {
  return {
    id: 'rec-1',
    org: { host: 'acme--uat.sandbox.lightning.force.com', orgType: 'Sandbox' },
    lang: 'en-US',
    events: [
      { type: 'navigate', url: 'https://acme--uat.sandbox.my.salesforce.com/', target: null, framePath: [] },
      { type: 'change', url: 'https://acme--uat.sandbox.my.salesforce.com/', value: 'qa.user@acme.com', target: { tag: 'input', id: 'username', candidates: [] }, framePath: [] },
      { type: 'change', url: 'https://acme--uat.sandbox.my.salesforce.com/', value: '<MASKED>', masked: true, target: { tag: 'input', id: 'password', candidates: [] }, framePath: [] },
      { type: 'click', url: 'https://acme--uat.sandbox.my.salesforce.com/', target: { tag: 'input', id: 'Login', candidates: [] }, framePath: [] },
      { type: 'navigate', url: `${HOST}/lightning/o/Opportunity/new`, target: null, framePath: [] },
      { type: 'change', url: `${HOST}/lightning/o/Opportunity/new`, value: 'Acme - 200 Widgets', target: { tag: 'input', role: 'textbox', label: 'Opportunity Name', shadowPath: [], candidates: [cand({ strategy: 'label', value: 'Opportunity Name', exact: true }), cand({ strategy: 'name', value: 'Name', css: 'input[name="Name"]' })] }, framePath: [] },
      { type: 'change', url: `${HOST}/lightning/o/Opportunity/new`, value: 'jane@acme.com', target: { tag: 'input', role: 'textbox', label: 'Contact Email', shadowPath: [], candidates: [cand({ strategy: 'label', value: 'Contact Email', exact: true })] }, framePath: [] },
      { type: 'click', url: `${HOST}/lightning/o/Opportunity/new`, target: { tag: 'button', role: 'combobox', accessibleName: 'Stage', shadowPath: [], candidates: [cand({ strategy: 'role', role: 'combobox', name: 'Stage', exact: true })] }, framePath: [] },
      { type: 'click', url: `${HOST}/lightning/o/Opportunity/new`, target: { tag: 'div', role: 'option', accessibleName: 'Qualification', text: 'Qualification', shadowPath: [], candidates: [cand({ strategy: 'role', role: 'option', name: 'Qualification', exact: true })] }, framePath: [] },
      { type: 'check', url: `${HOST}/lightning/o/Opportunity/new`, checked: true, target: { tag: 'input', role: 'checkbox', label: 'Private', checkState: 'checked', shadowPath: [], candidates: [cand({ strategy: 'label', value: 'Private', exact: true }), cand({ strategy: 'name', value: 'IsPrivate', css: 'input[name="IsPrivate"]' })] }, framePath: [] },
      { type: 'change', url: `${HOST}/apex/sbqq__sb`, value: '12', target: { tag: 'input', shadowPath: [], candidates: [cand({ strategy: 'attr', attr: 'field', value: 'SBQQ__Quantity__c', css: '[field="SBQQ__Quantity__c"]', ancestor: true, inner: 'input', matchCount: 2, totalCount: 2 })] }, framePath: [{ selector: 'iframe[name="sb-frame"]', shadowPath: [] }] },
      { type: 'change', url: `${HOST}/lightning/o/Opportunity/new`, value: 'note', target: { tag: 'textarea', label: 'Private Note', shadowPath: [{ host: 'c-secret-note', tag: 'c-secret-note', closed: true }], candidates: [cand({ strategy: 'label', value: 'Private Note' })] }, framePath: [] },
      { type: 'click', url: `${HOST}/lightning/o/Opportunity/new`, target: { tag: 'button', text: 'Save', accessibleName: 'Save', ariaLabel: '', shadowPath: [], candidates: [cand({ strategy: 'role', role: 'button', name: 'Save', exact: true, totalCount: 2 }), cand({ strategy: 'testid', attr: 'data-testid', value: 'save-opportunity', css: '[data-testid="save-opportunity"]' })] }, framePath: [] },
      { type: 'observe', kind: 'spinner', auto: true, durationMs: 820, selector: 'lightning-spinner', target: null },
      { type: 'observe', kind: 'toast', auto: true, variant: 'success', text: 'Opportunity "Acme - 200 Widgets" was created.', selector: '.slds-notify_toast', target: null },
      { type: 'assert', assertType: 'textEquals', expected: 'Qualification', auto: false, target: { tag: 'span', text: 'Qualification', shadowPath: [], candidates: [cand({ strategy: 'text', value: 'Qualification', tag: 'span' })] }, framePath: [] },
      { type: 'assert', assertType: 'urlContains', expected: '/lightning/r/Opportunity/', auto: false, target: null, framePath: [] },
      { type: 'click', ignored: true, target: { tag: 'button', accessibleName: 'Ignored', candidates: [] }, framePath: [] },
    ],
    snapshots: [{
      context: { pageType: 'new-record', objectApiName: 'Opportunity', lang: 'en-US' },
      fields: [{ label: 'Opportunity Name', apiName: 'Name', required: true, readOnly: false, value: '' }],
    }],
  };
}

function results() {
  return {
    id: 'run-1',
    recordingId: 'rec-1',
    context: { objectApiName: 'Opportunity', pageType: 'new-record' },
    maskMap: [{ placeholder: '<EMAIL_1>', value: 'jane@acme.com' }],
    testCases: [
      { id: 'TC-001', title: 'Create an opportunity with the recorded values', type: 'Functional', priority: 'High', preconditions: ['User can create opportunities'], dataSetup: [], testData: ['Contact Email = <EMAIL_1>'], steps: [{ step: 1, action: 'Enter "Acme - 200 Widgets" in "Opportunity Name"', expected: 'The value is shown' }, { step: 2, action: 'Click "Save"', expected: 'Toast "Opportunity "Acme - 200 Widgets" was created." appears' }], expectedResult: 'The opportunity is saved' },
      { id: 'TC-002', title: 'Save is blocked without a name', type: 'Negative', priority: 'Medium', preconditions: [], dataSetup: [], testData: [], steps: [{ step: 1, action: 'Click "Save"', expected: 'Error "Complete this field."' }], expectedResult: 'The record is not saved' },
      { id: 'TC-003', title: 'Not selected', type: 'Functional', priority: 'Low', steps: [{ step: 1, action: 'x', expected: 'y' }], expectedResult: 'z' },
    ],
  };
}

function settingsFor(framework, language, patch = {}) {
  const s = defaultSettings();
  s.automation = { ...s.automation, framework, language, ...patch };
  return s;
}

// ------------------------------------------------------------------ AUTO-01

test('AUTO-01 every framework and language has default conventions, comment syntax and an extension', () => {
  assert.equal(PAIRS.length, 9);
  for (const [fw, lang] of PAIRS) {
    assert.ok(FRAMEWORKS[fw].conventions[lang], `${fw} ${lang}`);
    assert.ok(LANGUAGE_INFO[lang].comment && LANGUAGE_INFO[lang].ext && LANGUAGE_INFO[lang].fence);
  }
  for (const lang of FRAMEWORKS.selenium.languages) {
    assert.match(FRAMEWORKS.selenium.conventions[lang], /Selenium Manager/);
    assert.match(FRAMEWORKS.selenium.conventions[lang], /no implicit waits/);
  }
  assert.equal(FRAMEWORKS.playwright.languages[0], 'TypeScript');
  assert.equal(FRAMEWORKS.selenium.languages[0], 'Java');
});

test('AUTO-01 AUTO-05 decision 16 automation settings: defaults, merge, invalid pair falls back to the default', () => {
  const d = defaultSettings().automation;
  assert.deepEqual(d, { framework: 'playwright', language: 'TypeScript', loginStrategy: 'frontdoor', valueMode: 'masked', references: {}, structure: 'single', dataDriven: false });
  const m = mergeSettings({ automation: { framework: 'selenium' } });
  assert.equal(m.automation.framework, 'selenium');
  assert.equal(m.automation.valueMode, 'masked');
  assert.deepEqual(automationTarget(m), { framework: 'selenium', language: 'Java' });
  assert.deepEqual(automationTarget(settingsFor('selenium', 'TypeScript')), { framework: 'selenium', language: 'Java' });
  assert.deepEqual(automationTarget(settingsFor('cypress', 'TypeScript')), { framework: 'playwright', language: 'TypeScript' });
});

// ------------------------------------------------------------------ AUTO-05

test('AUTO-05 login steps: login URLs, the login form on a My Domain root, and the navigation to it', () => {
  const login = sfConfig.login;
  assert.equal(isLoginEvent({ type: 'navigate', url: 'https://login.salesforce.com/' }, login), true);
  assert.equal(isLoginEvent({ type: 'navigate', url: 'https://test.salesforce.com/?locale=us' }, login), true);
  assert.equal(isLoginEvent({ type: 'navigate', url: `${HOST}/secur/frontdoor.jsp?sid=x` }, login), true);
  assert.equal(isLoginEvent({ type: 'change', url: 'https://acme.my.salesforce.com/', target: { id: 'username' } }, login), true);
  assert.equal(isLoginEvent({ type: 'change', url: 'https://acme.my.salesforce.com/', target: { id: 'Name' } }, login), false);
  assert.equal(isLoginEvent({ type: 'change', url: `${HOST}/lightning/o/Opportunity/new`, target: { id: 'username' } }, login), false);
  assert.equal(isLoginEvent({ type: 'navigate', url: `${HOST}/lightning/page/home` }, login), false);
  const split = splitLoginSteps(recording().events, login);
  assert.equal(split.removed.length, 4, 'the root navigation, username, password and Login');
  assert.deepEqual(split.typedValues, ['qa.user@acme.com'], 'masked values are not kept');
  assert.equal(split.kept[0].url, `${HOST}/lightning/o/Opportunity/new`);
});

test('decision 159 AUTO-05: which page snapshots are of a login page', () => {
  const login = effectiveSfConfig(defaultSettings()).login;
  const snap = (url, fields = []) => ({ url, context: {}, fields });
  const user = { label: 'Username', value: 'qa.user@acme.com' };
  const left = (snapshots, events = []) => withoutLoginSnapshots({ events, snapshots }, login).snapshots.map((s) => s.url);
  const root = 'https://acme--uat.sandbox.my.salesforce.com/';
  const app = `${HOST}/lightning/o/Opportunity/new`;
  assert.deepEqual(left([snap('https://test.salesforce.com/', [user]), snap(`${HOST}/login`, [user]), snap(app)]), [app]);
  // A My Domain root: login steps were recorded on it (a query string does not matter), or its form shows a masked field.
  assert.deepEqual(left([snap(`${root}?ec=302`, [user]), snap(app)], recording().events), [app]);
  assert.deepEqual(left([snap(root, [user, { label: 'Password', value: '<MASKED>' }])]), []);
  // Not a login: a root without a login form, and a masked field on any other page.
  assert.deepEqual(left([snap(root), snap(app, [{ label: 'Portal Password', value: '<MASKED>' }])]), [root, app]);
  // Nothing to leave out: the same recording. The stored recording is never changed.
  const clean = { events: [], snapshots: [snap(app)] };
  assert.equal(withoutLoginSnapshots(clean, login), clean);
  assert.equal(withoutLoginSnapshots(null, login), null);
  const stored = { events: [], snapshots: [snap(`${HOST}/login`)] };
  withoutLoginSnapshots(stored, login);
  assert.equal(stored.snapshots.length, 1);
});

test('decision 159 decision 17: no request carries the snapshot of a login page, whatever its position', () => {
  const loginSnap = { url: 'https://acme--uat.sandbox.my.salesforce.com/', takenAt: 1, context: { pageType: 'other', recordName: 'qa.user@acme.com' }, fields: [{ label: 'Username', value: 'qa.user@acme.com', required: true }, { label: 'Password', value: '<MASKED>' }], buttons: ['Log In to Sandbox'], links: [] };
  const s = { ...settingsFor('playwright', 'TypeScript') };
  s.masking = { ...s.masking, detectors: [] }; // the e-mail detector must not be what hides the username
  const base = recording();
  const metadata = [{ object: { name: 'Opportunity', label: 'Opportunity' }, fields: [{ name: 'Name', label: 'Name', type: 'string' }] }];
  for (const snapshots of [[loginSnap, ...(base.snapshots || [])], [...(base.snapshots || []), loginSnap]]) {
    const rec = { ...base, snapshots };
    const run = { ...results(), recordingId: rec.id };
    const sent = {
      generate: buildGenerationRequest(s, rec),
      automate: buildAutomationRequest(s, rec, run, ['TC-001']),
      review: buildReviewRequest(s, run, rec, 'openai/gpt-oss-20b', metadata),
      data: buildDataSetupRequest(s, rec, run, metadata),
      bug: buildBugRequest(s, rec, { from: 1, to: rec.events.length, description: 'It failed.' }),
    };
    for (const [k, r] of Object.entries(sent)) assert.doesNotMatch(`${r.system}\n${r.user}`, /qa\.user@acme\.com|Log In to Sandbox|\bUsername\b/, k);
  }
});

test('AUTO-05 the prompt never carries login steps and states the login strategy per framework', () => {
  const req = buildAutomationRequest(settingsFor('playwright', 'TypeScript'), recording(), results(), ['TC-001']);
  assert.equal(req.loginStepsRemoved, 4);
  assert.doesNotMatch(req.user, /qa\.user@acme\.com|username/);
  assert.match(req.system, /global setup file \(role "setup", for example global-setup\.ts\) that opens SF_FRONTDOOR_URL/);
  assert.match(req.system, /Credentials and session URLs never appear in code/);
  const creds = buildAutomationRequest(settingsFor('selenium', 'Python', { loginStrategy: 'credentials' }), recording(), results(), ['TC-001']);
  assert.match(creds.system, /a login helper in the spec file, called before each test, that opens SF_LOGIN_URL and signs in with SF_USERNAME and SF_PASSWORD\./);
  assert.match(creds.system, /\n- Salesforce login form \(starting values, verify\): username #username, password #password, submit #Login\.\n/);
  const noRef = buildAutomationRequest(settingsFor('playwright', 'Python', { loginStrategy: 'reference' }), recording(), results(), ['TC-001']);
  assert.match(noRef.system, /cannot be used: use the frontdoor strategy/);
  assert.match(noRef.user, /Login strategy: reference \(no reference script: use frontdoor\)/);
  const ref = buildAutomationRequest(settingsFor('playwright', 'Python', { loginStrategy: 'reference', references: { 'playwright:Python': 'def test_x(page):\n    pass\n' } }), recording(), results(), ['TC-001']);
  assert.match(ref.system, /keep the reference script's existing authentication exactly as it is/);
  assert.doesNotMatch(ref.system, /SF_FRONTDOOR_URL/);
});

// ------------------------------------------------------------------ AUTO-06 / Appendix B.4

test('AUTO-06 Appendix B.4 golden: Playwright TypeScript system and user messages', () => {
  const req = buildAutomationRequest(settingsFor('playwright', 'TypeScript'), recording(), results(), ['TC-001', 'TC-002']);
  golden('prompt-automation-playwright-ts.system.txt', req.system);
  golden('prompt-automation-playwright-ts.user.txt', req.user);
});

test('AUTO-06 Appendix B.4 golden: Selenium Java system and user messages', () => {
  const req = buildAutomationRequest(settingsFor('selenium', 'Java', { loginStrategy: 'credentials' }), recording(), results(), ['TC-001']);
  golden('prompt-automation-selenium-java.system.txt', req.system);
  golden('prompt-automation-selenium-java.user.txt', req.user);
});

test('AUTO-06 every pair: locator hints per step, observations as waits, asserts, gaps for closed shadow roots', () => {
  for (const [fw, lang] of PAIRS) {
    const req = buildAutomationRequest(settingsFor(fw, lang), recording(), results(), ['TC-001']);
    assert.match(req.system, new RegExp(`writes ${FRAMEWORKS[fw].label} tests in ${lang.replace('#', '\\#')}`));
    assert.match(req.system, /Never \.first\(\)|never narrow it by position/);
    assert.match(req.user, /wait\/assert: wait until the spinner \(lightning-spinner\) is hidden or gone/);
    assert.match(req.user, /wait\/assert: wait for the toast \(\.slds-notify_toast\) and assert its message equals/);
    assert.match(req.user, /variant success: \.slds-theme--success or \.slds-theme_success/);
    assert.match(req.user, /assert: urlContains "\/lightning\/r\/Opportunity\/" \(on the page URL\)/);
    assert.match(req.user, /GAP: The element is inside a closed shadow root \(c-secret-note\)/);
    assert.match(req.user, /GAP: The best recorded locator matches 2 elements/);
    assert.doesNotMatch(req.user, /Ignored/);
    assert.ok(req.stepGaps.length >= 2);
    if (fw === 'selenium') {
      assert.ok(req.system.includes(SELENIUM_HELPERS[lang]), `helpers for ${lang}`);
      assert.match(req.user, /before: .*(switchTo\(\)\.frame|switch_to\.frame|SwitchTo\(\)\.Frame)/);
      assert.match(req.system, /never implicit waits/);
    } else {
      assert.match(req.user, /frame_locator|frameLocator|FrameLocator/);
    }
  }
});

test('AUTO-06 decision 7 check 5: the check state of a checkbox step is in the prompt', () => {
  const e = recording().events.find((x) => x.type === 'check');
  assert.match(formatAutomationStep(e, 1, 'playwright', 'TypeScript', sfConfig).text, /check state: isChecked\(\)/);
  assert.match(formatAutomationStep(e, 1, 'selenium', 'Python', sfConfig).text, /check state: is_selected\(\)/);
});

test('AUTO-02 decision 13 a reference script is a template for structure and style; the locator rules win', () => {
  const ref = "import { test } from '@playwright/test';\ntest('x', async ({ page }) => { await page.locator('.btn').first().click(); });\n";
  const req = buildAutomationRequest(settingsFor('playwright', 'TypeScript', { references: { 'playwright:TypeScript': ref } }), recording(), results(), ['TC-001']);
  assert.equal(req.hasReference, true);
  assert.match(req.system, /# Reference script \(AUTO-02, owner decision 13\)/);
  assert.match(req.system, /the locator rules below always win/);
  assert.match(req.system, /add one entry to "deviations"/);
  assert.doesNotMatch(req.system, /# Conventions \(AUTO-01/);
  assert.ok(req.user.includes(`<<<REFERENCE\n${ref.trim()}\nREFERENCE>>>`));
  const long = 'x'.repeat(REFERENCE_MAX + 50);
  const capped = buildAutomationPrompt({ framework: 'playwright', language: 'TypeScript', cases: [], events: [], context: null, reference: long, loginStrategy: 'frontdoor', sfConfig });
  assert.match(capped.user, new RegExp(`Reference script \\(TypeScript, ${REFERENCE_MAX} characters\\)`));
  const none = buildAutomationRequest(settingsFor('playwright', 'TypeScript'), recording(), results(), ['TC-001']);
  assert.match(none.system, /# Conventions \(AUTO-01, no reference script\)\n@playwright\/test in TypeScript/);
});

test('SEC-02 decision 16 the automation input is masked and continues the generation run\'s placeholders', () => {
  const req = buildAutomationRequest(settingsFor('playwright', 'TypeScript'), recording(), results(), ['TC-001']);
  assert.doesNotMatch(req.user, /jane@acme\.com/);
  assert.match(req.user, /Enter "<EMAIL_1>" in textbox "Contact Email"/);
  assert.match(req.user, /Test data: Contact Email = <EMAIL_1>/);
  assert.deepEqual(req.maskMap, [{ placeholder: '<EMAIL_1>', value: 'jane@acme.com' }]);
  assert.equal(req.maskedValues, 0);
  const m = masking.createMasker({ seed: [{ placeholder: '<EMAIL_3>', value: 'a@b.co' }, { placeholder: 'bad', value: 'x' }] });
  assert.equal(m.maskText('a@b.co and c@d.co'), '<EMAIL_3> and <EMAIL_4>');
});

test('AUTO-09 LLM-08 only the selected cases are sent; the estimate grows with the case count', () => {
  const one = buildAutomationRequest(settingsFor('playwright', 'TypeScript'), recording(), results(), ['TC-002']);
  assert.deepEqual(one.caseIds, ['TC-002']);
  assert.doesNotMatch(one.user, /TC-001|TC-003/);
  assert.match(one.user, /Write the Playwright TypeScript tests for TC-002 as one JSON object\./);
  const two = buildAutomationRequest(settingsFor('playwright', 'TypeScript'), recording(), results(), ['TC-001', 'TC-002']);
  assert.equal(two.estimate.outputTokens, expectedAutomationTokens(2));
  assert.ok(two.estimate.outputTokens > one.estimate.outputTokens);
  const other = buildAutomationRequest(settingsFor('playwright', 'TypeScript'), { ...recording(), id: 'rec-2' }, results(), ['TC-001']);
  assert.equal(other.recordingMismatch, true);
});

// ------------------------------------------------------------------ AUTO-07, decision 13

const SPEC_TS = [
  "import { test, expect } from '@playwright/test';",
  '',
  "test('TC-001 create', async ({ page }) => {",
  '  // TODO: The Stage picklist values were not recorded',
  "  await page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true }).click();",
  '});',
].join('\n');

test('AUTO-07 schema: the A.2 output with deviations[]', () => {
  assert.deepEqual(validate({ files: [], deviations: ['x'] }, AUTOMATION_SCHEMA), []);
  assert.match(validate({ files: 'x' }, AUTOMATION_SCHEMA)[0], /expected array/);
  assert.match(validate({}, AUTOMATION_SCHEMA)[0], /files: required/);
});

test('AUTO-07 gaps become TODO comments: matched loosely, otherwise added at the top in the language\'s comment syntax', () => {
  assert.deepEqual(todoComments('// TODO: one\n#   TODO - two\n/* TODO three */\nx = 1'), ['one', 'two', 'three']);
  assert.equal(gapHasTodo('The Stage picklist values were not recorded.', ['the stage picklist values were not recorded']), true);
  assert.equal(gapHasTodo('Step 9 (textarea "Private Note"): inside a closed shadow root', ['closed shadow root']), false);
  const files = [{ path: 'a.py', role: 'spec', content: 'def test_a(page):\n    pass\n' }];
  const r = ensureGapTodos(files, ['Private Note is in a closed shadow root'], 'Python');
  assert.deepEqual(r.added, ['Private Note is in a closed shadow root']);
  assert.match(r.files[0].content, /^# TODO: gaps reported for this script \(added by Tracewright, AUTO-07\):\n# TODO: Private Note is in a closed shadow root\n/);
  assert.equal(ensureGapTodos([{ path: 'a.ts', role: 'spec', content: SPEC_TS }], ['The Stage picklist values were not recorded'], 'TypeScript').added.length, 0);
});

test('AUTO-07 AUTO-10 processAutomation: files named natively, invalid files dropped, deviations need a reference', () => {
  const parsed = {
    framework: 'playwright', language: 'TypeScript', followsReference: true,
    files: [{ path: 'tests/opportunity.spec.ts', role: 'spec', content: SPEC_TS }, { path: '', content: '' }, { path: 'global-setup.ts', role: 'setup', content: 'export default async () => {};\n' }],
    locators: [{ id: 'L1', strategy: 'role', value: 'button', name: 'Save' }, { id: 'L2', strategy: 'magic', value: 'x' }],
    gaps: ['The Stage picklist values were not recorded', 'Private Note is inside a closed shadow root'],
    assumptions: ['SF_FRONTDOOR_URL is set'],
    deviations: ['The reference used .first()'],
  };
  const run = processAutomation(parsed, { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001', 'TC-002'], hasReference: false, fallbackName: 'opportunity' });
  assert.deepEqual(run.files.map((f) => [f.name, f.role]), [['opportunity.spec.ts', 'spec'], ['global-setup.ts', 'setup']]);
  assert.equal(run.locators.length, 1);
  assert.deepEqual(run.deviations, []);
  assert.equal(run.followsReference, false);
  assert.match(run.files[0].content, /^\/\/ TODO: gaps reported[^\n]*\n\/\/ TODO: Private Note is inside a closed shadow root\n/);
  assert.deepEqual(run.missingCases, ['TC-002']);
  const w = run.warnings.join('\n');
  assert.match(w, /Dropped file #2/);
  // Decision 81 (2): the warning names each malformed locator and its schema errors.
  assert.match(w, /1 of \d+ structured locator\(s\) did not match the format and were dropped .*: #\d+/);
  assert.match(w, /deviations, but no reference script/);
  assert.match(w, /1 gap\(s\) had no TODO comment in the code\. They were added at the top of opportunity\.spec\.ts/);
  assert.match(w, /No test was found for TC-002/);
  const withRef = processAutomation(parsed, { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'], hasReference: true });
  assert.deepEqual(withRef.deviations, ['The reference used .first()']);
  assert.equal(withRef.followsReference, true);
  assert.match(processAutomation({ files: 'x' }, { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'] }).warnings[0], /does not match the script format/);
});

test('decision 13 code checks: .first(), fixed sleeps, contains(), implicit waits, unstable ids, credentials, session URLs', () => {
  const lines = [
    "await page.locator('.x').first().click();",
    'page.locator(".x").first.click()',
    'await Page.Locator(".x").First.ClickAsync();',
    "await page.locator('.x').nth(1).click();",
    'await page.waitForTimeout(2000);',
    'Thread.sleep(500);',
    'time.sleep(1)',
    'await driver.sleep(1000);',
    'await Task.Delay(500);',
    'await new Promise((r) => setTimeout(r, 100));',
    'By.xpath("//span[contains(text(), \'Save\')]")',
    'By.xpath("//span[contains(normalize-space(.), \'Save\')]")',
    'driver.manage().timeouts().implicitlyWait(Duration.ofSeconds(5));',
    "page.locator('#input-123').fill('x');",
    'driver.findElement(By.id("combobox-button-45"));',
    "await page.fill('#username', 'qa.user@acme.com');",
    "await page.goto('https://x.my.salesforce.com/secur/frontdoor.jsp?sid=00D');",
  ];
  const issues = codeIssues([{ name: 'a.spec.ts', content: lines.join('\n') }], { unstablePatterns: sfConfig.unstablePatterns, loginValues: ['qa.user@acme.com'] });
  const by = (line) => issues.filter((i) => i.line === line).map((i) => i.check);
  for (const l of [1, 2, 3, 4]) assert.ok(by(l).includes('first'), `line ${l}`);
  for (const l of [5, 6, 7, 8, 9, 10]) assert.ok(by(l).includes('sleep'), `line ${l}`);
  assert.deepEqual(by(11), ['contains']);
  assert.deepEqual(by(12), ['contains']);
  assert.deepEqual(by(13), ['implicit']);
  assert.deepEqual(by(14), ['unstable']);
  assert.deepEqual(by(15), ['unstable']);
  assert.deepEqual(by(16), ['credential']);
  assert.ok(by(17).includes('session'));
  const clean = [
    "test.setTimeout(120000);",
    "page.locator('[role=\"dialog\"]:not(#auraError)');",
    'By.xpath("//article[contains(concat(\' \', normalize-space(@class), \' \'), \' slds-card \')]")',
    'const firstName = row.first_name;',
    'hits.get(0); hits[0];',
    '// await page.waitForTimeout(1000); a comment is not code',
    '# time.sleep(1) a Python comment',
    "await page.locator('#pcSave').click();",
  ];
  assert.deepEqual(codeIssues([{ name: 'b', content: clean.join('\n') }], { unstablePatterns: sfConfig.unstablePatterns }), []);
});

// ------------------------------------------------------------------ AUTO-10

test('AUTO-10 native filenames for every framework and language', () => {
  const f = (path, content = '', role = 'spec') => ({ path, content, role });
  assert.equal(nativeFilename(f('tests/Quote Pricing.spec.ts'), 'playwright', 'TypeScript'), 'quote-pricing.spec.ts');
  assert.equal(nativeFilename(f('tests/quote.ts'), 'playwright', 'TypeScript'), 'quote.spec.ts');
  assert.equal(nativeFilename(f('global-setup.ts', '', 'setup'), 'playwright', 'TypeScript'), 'global-setup.ts');
  assert.equal(nativeFilename(f('tests/quote.spec.js'), 'playwright', 'JavaScript'), 'quote.spec.js');
  assert.equal(nativeFilename(f('test/quote.js'), 'selenium', 'JavaScript'), 'quote.test.js');
  assert.equal(nativeFilename(f('tests/quote_pricing.py'), 'playwright', 'Python'), 'test_quote_pricing.py');
  assert.equal(nativeFilename(f('tests/test_quote.py'), 'selenium', 'Python'), 'test_quote.py');
  assert.equal(nativeFilename(f('conftest.py', '', 'setup'), 'playwright', 'Python'), 'conftest.py');
  const java = '// class Wrong in a comment\n/* class AlsoWrong */\npackage x;\n\npublic class QuotePricingTest {\n  class Inner {}\n}\n';
  assert.equal(nativeFilename(f('src/test/java/Whatever.java', java), 'selenium', 'Java'), 'QuotePricingTest.java');
  assert.equal(nativeFilename(f('Tests/x.cs', 'namespace T;\n[TestFixture]\npublic sealed class QuoteTests : PageTest\n{\n}\n'), 'playwright', 'C#'), 'QuoteTests.cs');
  assert.equal(nativeFilename(f('quote-pricing.java', 'no class here'), 'selenium', 'Java'), 'QuotePricing.java');
  assert.equal(nativeFilename(f(''), 'playwright', 'TypeScript', 'opportunity-new-record'), 'opportunity-new-record.spec.ts');
  assert.equal(classNameIn('internal class Foo {}'), 'Foo');
  assert.equal(scriptBaseName('a/b/test_quote.spec.py'), 'quote');
  assert.equal(fallbackScriptName({ objectApiName: 'SBQQ__Quote__c', pageType: 'visualforce' }), 'sbqq-quote-c-visualforce');
  assert.equal(fallbackScriptName(null), 'salesforce-flow');
});

test('AUTO-10 file names are unique within a run', () => {
  const run = processAutomation({ files: [{ path: 'a.spec.ts', content: 'TC-001' }, { path: 'b/a.spec.ts', content: 'TC-002' }] }, { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001', 'TC-002'] });
  assert.deepEqual(run.files.map((f) => f.name), ['a.spec.ts', 'a-2.spec.ts']);
});

test('AUTO-10 all files as Markdown: one fenced block per file with its path, then gaps, assumptions, deviations', () => {
  const run = { framework: 'playwright', frameworkLabel: 'Playwright', language: 'TypeScript', caseIds: ['TC-001'], gaps: ['g'], recordingGaps: ['Step 8: closed shadow root'], assumptions: ['a'], deviations: [] };
  const md = filesToMarkdown(run, [{ path: 'tests/x.spec.ts', name: 'x.spec.ts', role: 'spec', content: 'const s = "```";\n' }]);
  assert.match(md, /^# Automation: Playwright TypeScript\n\nCases: TC-001\n\n## tests\/x\.spec\.ts\n\nFile: `x\.spec\.ts` \(spec\)\n\n````typescript\nconst s = "```";\n````\n/);
  assert.match(md, /## Gaps\n\n- g\n\n## Gaps in the recording\n\n- Step 8: closed shadow root\n\n## Assumptions\n\n- a\n/);
  assert.doesNotMatch(md, /Deviations/);
});

// ------------------------------------------------------------------ AUTO-09, decision 16

test('AUTO-09 truncated output keeps complete files and names the missing cases; a follow-up run is merged', () => {
  const user = '- Framework: Playwright\n- Language: TypeScript\nWrite the Playwright TypeScript tests for TC-001, TC-002 as one JSON object.';
  const opts = { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001', 'TC-002'], truncated: true, fallbackName: 'opportunity' };
  const first = automationFromText(mockAutomation('truncated', user), opts);
  assert.equal(first.files.length, 1);
  assert.deepEqual(first.missingCases, ['TC-002']);
  assert.match(first.warnings[0], /incomplete JSON/);
  assert.match(first.warnings.join(' '), /cut off at the output limit/);
  assert.deepEqual(missingCases(first.files, ['TC-001', 'TC-002', 'TC-0021']), ['TC-002', 'TC-0021']);
  assert.deepEqual(missingCases([{ content: 'def test_tc_001_x(page):\n\nvoid TC002() {}\nvoid tc0031() {}' }], ['TC-001', 'TC-002', 'TC-003']), ['TC-003']);
  const followUser = user.replace('TC-001, TC-002', 'TC-002');
  const next = automationFromText(mockAutomation('ok', followUser), { ...opts, caseIds: ['TC-002'], truncated: false });
  assert.deepEqual(next.missingCases, []);
  const merged = mergeRuns({ ...first, id: 'auto-1', createdAt: 1, caseIds: ['TC-001', 'TC-002'], language: 'TypeScript', recordingGaps: ['s1'], usage: { inputTokens: 10, outputTokens: 5 }, costUsd: 0.1 },
    { ...next, id: 'auto-2', createdAt: 2, caseIds: ['TC-002'], language: 'TypeScript', recordingGaps: ['s1', 's2'], usage: { inputTokens: 20, outputTokens: 7 }, costUsd: 0.2 });
  assert.deepEqual(merged.recordingGaps, ['s1', 's2']);
  assert.equal(merged.id, 'auto-1');
  assert.deepEqual(merged.files.map((f) => f.name), ['opportunity.spec.ts', 'opportunity-2.spec.ts']);
  assert.deepEqual(merged.missingCases, []);
  assert.deepEqual(merged.usage, { inputTokens: 30, outputTokens: 12, reasoningTokens: 0, estimated: false });
  assert.equal(merged.continuations, 1);
  assert.throws(() => automationFromText('Sorry, no.', { ...opts, truncated: false }), /could not be read as scripts/);
});

test('decision 16 original values are restored locally only; <MASKED> stays', () => {
  const run = { files: [{ name: 'a', content: "fill('<EMAIL_1>'); fill('<MASKED>');" }], maskMap: [{ placeholder: '<EMAIL_1>', value: 'jane@acme.com' }] };
  assert.equal(filesForMode(run, 'masked')[0].content, "fill('<EMAIL_1>'); fill('<MASKED>');");
  assert.equal(filesForMode(run, 'original')[0].content, "fill('jane@acme.com'); fill('<MASKED>');");
  assert.equal(run.files[0].content, "fill('<EMAIL_1>'); fill('<MASKED>');", 'the stored run is not changed');
  assert.deepEqual(filesForMode(null, 'original'), []);
});

test('TEST-04 the mock automation answer is valid A.2 for every framework and language', () => {
  for (const [fw, lang] of PAIRS) {
    const user = `- Framework: ${FRAMEWORKS[fw].label}\n- Language: ${lang}\nWrite the tests for TC-001, TC-002 as one JSON object.`;
    const run = automationFromText(mockAutomation('ok', user), { framework: fw, language: lang, caseIds: ['TC-001', 'TC-002'] });
    assert.deepEqual(run.warnings, [], `${fw} ${lang}`);
    assert.deepEqual(run.missingCases, []);
    assert.deepEqual(run.issues, []);
  }
});

// ------------------------------------------------------------------ Phase 2 review: decisions 17, 18, 19

test('decision 17 GEN-01 test case generation drops recorded login steps and states the authenticated precondition', () => {
  const req = buildGenerationRequest(defaultSettings(), recording());
  assert.equal(req.loginStepsRemoved, 4);
  assert.doesNotMatch(req.user, /qa\.user@acme\.com|username|Login/);
  assert.match(req.user, /## Recorded steps \(13, 4 login steps removed\)\nRecorded login steps were removed\. Add this precondition to every case and write no login steps: "User is authenticated using the configured login method\."\n1\. Navigate to \/lightning\/o\/Opportunity\/new/);
  assert.equal(AUTHENTICATED_PRECONDITION, 'User is authenticated using the configured login method.');
  const noLogin = { ...recording(), events: recording().events.slice(4) };
  const plain = buildGenerationRequest(defaultSettings(), noLogin);
  assert.equal(plain.loginStepsRemoved, 0);
  assert.doesNotMatch(plain.user, /login steps|authenticated/);
  // The 300-step limit counts the steps that are sent, after login steps are removed (REC-11).
  const many = { ...recording(), events: [...recording().events.slice(0, 4), ...Array.from({ length: 300 }, () => recording().events[5])] };
  assert.equal(buildGenerationRequest(defaultSettings(), many).excludedEvents, 0);
});

test('decision 18 AUTO-06 a Selenium field known only by its label stays a gap with an actionable message; no XPath is made up', () => {
  const e = recording().events.find((x) => x.target && x.target.label === 'Contact Email');
  for (const lang of FRAMEWORKS.selenium.languages) {
    const h = locatorHint(e, 'selenium', lang);
    assert.equal(h.code, '');
    assert.equal(h.unique, false);
    assert.deepEqual(h.gaps, ['Field associated with label "Contact Email" could not be uniquely identified for Selenium: its label is the only recorded locator. Find a stable attribute on the field (name, id or a data-target-selection-name container) and add the locator by hand.']);
    assert.doesNotMatch(JSON.stringify(h), /following|preceding|label\[/);
  }
  assert.equal(locatorHint(e, 'playwright', 'TypeScript').code, "page.getByLabel('Contact Email', { exact: true })");
  const req = buildAutomationRequest(settingsFor('selenium', 'Java'), recording(), results(), ['TC-001']);
  assert.ok(req.stepGaps.some((g) => g.includes('Field associated with label "Contact Email"')));
});

test('decision 19 dynamic toast values: assert the fixed part, the owner\'s TODO lines, and a gap that matches the TODO', () => {
  for (const [fw, lang] of PAIRS) {
    const c = LANGUAGE_INFO[lang].comment;
    const req = buildAutomationRequest(settingsFor(fw, lang), recording(), results(), ['TC-001']);
    assert.ok(req.system.includes(`\n${c} TODO: Dynamic value omitted from assertion. Dynamic record name not available in recording.\n${c} Verify toast message manually.\n`), `${fw} ${lang}`);
    assert.match(req.system, /When the test sets the value itself \(it typed the record name\), build the expected text from that value and assert all of it\./);
    assert.match(req.user, /assert its message equals "Opportunity \\"Acme - 200 Widgets\\" was created\."; .*Apply the dynamic-value rule/);
  }
  const code = '// TODO: Dynamic value omitted from assertion. Dynamic record name not available in recording.\n// Verify toast message manually.\nawait expect(toast).toContainText(\'was created.\');\n';
  const gap = 'Dynamic value omitted from assertion. Dynamic record name not available in recording.';
  assert.equal(gapHasTodo(gap, todoComments(code)), true);
  assert.deepEqual(ensureGapTodos([{ path: 'a.spec.ts', role: 'spec', content: code }], [gap], 'TypeScript').added, []);
});

// ------------------------------------------------------------------ Phase 3 step types (REC-13, REC-14, SF-06)

function depthEvents() {
  const cand = (o) => ({ score: 95, matchCount: 1, totalCount: 1, exact: true, ...o });
  const frame = [{ selector: 'iframe[name="sb-frame"]', src: '/apex/sbqq__sb' }];
  return [
    { type: 'navigate', url: 'https://acme--uat.sandbox.lightning.force.com/apex/sbqq__sb?id=a0x000000000001AAA', target: null, framePath: [] },
    { type: 'gridEdit', framePath: frame, rowKey: 'WID-200', rowKeyFrom: 'column', rowKeyColumn: 'Product Code', rowLabel: 'Widget Premium', gridName: 'Quote Lines', column: 'Additional Disc. (%)', columnField: 'SBQQ__AdditionalDiscount__c', oldValue: '0', newValue: '15',
      target: { tag: 'input', role: 'spinbutton', accessibleName: 'Additional Disc. (%)', shadowPath: [{ host: 'sb-line-editor', tag: 'sb-line-editor', closed: false }], candidates: [cand({ strategy: 'role', role: 'spinbutton', name: 'Additional Disc. (%)', value: 'spinbutton', matchCount: 2, totalCount: 2 })] } },
    { type: 'click', cpqAction: 'Calculate', framePath: frame, target: { tag: 'paper-button', role: 'button', accessibleName: 'Calculate', shadowPath: [{ host: 'sb-line-editor', tag: 'sb-line-editor', closed: false }], candidates: [cand({ strategy: 'role', role: 'button', name: 'Calculate', value: 'button' })] } },
    { type: 'gridEdit', framePath: [], rowKey: 'row 4', rowKeyFrom: 'aria-rowindex', column: 'Quantity', columnField: '', oldValue: '1', newValue: '2',
      target: { tag: 'input', role: 'spinbutton', accessibleName: 'Quantity', shadowPath: [], candidates: [cand({ strategy: 'role', role: 'spinbutton', name: 'Quantity', value: 'spinbutton', matchCount: 3, totalCount: 3 })] } },
    { type: 'pickDate', value: '12/15/2026', framePath: [], target: { tag: 'input', role: 'textbox', label: 'Close Date', shadowPath: [], candidates: [cand({ strategy: 'label', value: 'Close Date' })] } },
    { type: 'hover', popup: 'menu', framePath: [], target: { tag: 'button', role: 'button', accessibleName: 'More actions', shadowPath: [], candidates: [cand({ strategy: 'role', role: 'button', name: 'More actions', value: 'button' })] } },
    { type: 'drag', method: 'native', framePath: [], target: { tag: 'li', role: 'listitem', text: 'Low', shadowPath: [], candidates: [cand({ strategy: 'text', tag: 'li', value: 'Low' })] },
      dropTarget: { tag: 'li', role: 'listitem', text: 'High', shadowPath: [], candidates: [cand({ strategy: 'text', tag: 'li', value: 'High' })] } },
    { type: 'upload', files: [{ name: 'quote.pdf', size: 2048 }], framePath: [], target: { tag: 'input', label: 'Attachment', shadowPath: [], candidates: [cand({ strategy: 'label', value: 'Attachment' })] } },
    { type: 'note', text: 'Approval email arrives', framePath: [], target: null },
  ];
}

test('REC-13 REC-14 SF-06 AUTO-06 automation prompt: row scope, cell, actions, drop target, upload gap (snapshot)', () => {
  const cases = [{ id: 'TC-001', title: 'Discount a line', type: 'Pricing & Calculation', priority: 'High', preconditions: [], dataSetup: [], testData: [], steps: [{ step: 1, action: 'Set discount', expected: 'Net Total changes' }], expectedResult: 'ok' }];
  const p = buildAutomationPrompt({ framework: 'playwright', language: 'TypeScript', cases, events: depthEvents(), context: null, snapshot: null, loginStrategy: 'frontdoor', sfConfig });
  assert.match(p.system, /Grid rows \(REC-14\): locate the row by its key cell/);
  assert.match(p.system, /- Upload: setInputFiles\(path\)/);
  assert.match(p.user, /row: the row of grid "Quote Lines" whose "Product Code" cell is exactly "WID-200" \(Widget Premium\)/);
  assert.match(p.user, /cell: the \[field="SBQQ__AdditionalDiscount__c"\] cell of that row/);
  assert.match(p.user, /action: set it to "15" \(was "0"\)/);
  assert.match(p.user, /note: CPQ named step "Calculate"/);
  assert.match(p.user, /drop target: page\.getByText\('High', \{ exact: true \}\)/);
  assert.ok(!p.stepGaps.some((g) => /Step 2 .*not unique/.test(g)), 'a row-scoped control need not be unique on its own');
  assert.ok(p.stepGaps.some((g) => /Step 4 .*Line known only by its position \(row 4\)/.test(g)), 'plan assumption 9');
  assert.ok(p.stepGaps.some((g) => /File to upload not recorded \(quote\.pdf\)/.test(g)), 'plan assumption 6');
  golden('prompt-automation-depth-playwright-ts.user.txt', p.user);
  const sel = buildAutomationPrompt({ framework: 'selenium', language: 'Java', cases, events: depthEvents(), context: null, snapshot: null, loginStrategy: 'frontdoor', sfConfig });
  assert.match(sel.system, /Inside shadow roots \(no XPath\): findElements on the row CSS through shadowPath/);
  assert.match(sel.system, /new Actions\(driver\)\.moveToElement/);
});

test('AUTO-06 prompts without Phase 3 steps carry no interaction rules (goldens unchanged)', () => {
  const cases = [{ id: 'TC-001', title: 'T', type: 'Functional', priority: 'High', steps: [] }];
  const p = buildAutomationPrompt({ framework: 'playwright', language: 'TypeScript', cases, events: [{ type: 'navigate', url: 'https://x/', target: null, framePath: [] }], context: null, snapshot: null, loginStrategy: 'frontdoor', sfConfig });
  assert.ok(!p.system.includes('Grid rows (REC-14)'));
  assert.ok(!p.system.includes('- Hover:'));
});
