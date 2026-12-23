// Owner decision 98: six validation statuses that do not stand in for each other, the same in the extension and in the
// evaluation, and never "execution-ready" because JSON or syntax passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { executionReadiness, readinessText, mergeVerification, STAGES } from '../shared/execution-readiness.js';
import { unsupportedDependencies, importsOf } from '../shared/dependencies.js';
import { processAutomation, filesToMarkdown, scriptArchive, codeIssueLines, CODE_CHECK_TITLE } from '../shared/automation.js';
import { measureAutomation } from '../tools/eval/integrity.js';
import { FRAMEWORKS } from '../shared/constants.js';

const status = (r) => Object.fromEntries(r.stages.map((s) => [s.id, s.status]));
const grounded = { total: 1, grounded: 1, items: [{ kind: 'locator', id: 'L1', verdict: 'grounded' }], gaps: [] };
const good = (over = {}) => ({
  framework: 'playwright', frameworkLabel: 'Playwright', language: 'TypeScript', caseIds: ['TC-001'], missingCases: [], gaps: [], recordingGaps: [], issues: [], warnings: [],
  files: [{ name: 'a.spec.ts', path: 'tests/a.spec.ts', role: 'spec', content: 'test("TC-001", () => {});\n' }],
  locators: [{ id: 'L1', strategy: 'css', value: '#a' }], validity: { raw: true, recovered: true, errors: [] }, grounding: grounded, ...over,
});
const parsed = (s) => () => ({ syntax: { status: s, ...(s === 'invalid' ? { line: 3, error: 'oops' } : {}) } });
const DONE = { compilation: ['accepted', 'compiled'], runtime: ['accepted', 'passed'] };

test('decision 98: valid JSON and valid syntax are not execution-ready', () => {
  const r = executionReadiness(good(), { syntax: parsed('valid') });
  assert.deepEqual(status(r), { format: 'accepted', grounding: 'accepted', locators: 'unverified', syntax: 'accepted', compilation: 'unverified', runtime: 'unverified' });
  assert.deepEqual([r.overall, r.executionReady, r.files[0].status], ['unverified', false, 'unverified']);
  assert.match(readinessText(r).headline, /^Not execution-ready/);
  // Only when every one of the six passed and nothing is open.
  const checked = good({ verification: { results: { L1: { confirmed: true } } } });
  assert.equal(executionReadiness(checked, { syntax: parsed('valid'), ...DONE }).executionReady, true);
  assert.equal(executionReadiness(good(), { syntax: parsed('valid'), ...DONE }).executionReady, false, 'locators not checked');
  assert.equal(executionReadiness(checked, DONE).executionReady, false, 'syntax not checked');
  assert.equal(executionReadiness({ ...checked, gaps: ['A path is missing.'] }, { syntax: parsed('valid'), ...DONE }).executionReady, false, 'an open gap');
});

test('decision 158: the headline of an unverified run with code check findings says so; nothing else changes', () => {
  const CLEAN = 'Not execution-ready: nothing is known to be wrong, but the scripts were not compiled or run.';
  const FOUND = 'Not execution-ready: some lines need correction (see Code checks), and the scripts were not compiled or run.';
  const issues = [{ file: 'a.spec.ts', line: 1, check: 'first', text: 'takes the first, last or n-th match', code: 'x.first()' }];
  const clean = executionReadiness(good());
  const found = executionReadiness(good({ issues }));
  assert.equal(readinessText(clean).headline, CLEAN);
  assert.equal(readinessText(found).headline, FOUND);
  assert.deepEqual([found.overall, found.executionReady, found.stages, found.blockers], [clean.overall, clean.executionReady, clean.stages, clean.blockers]);
  // Blocked and recovered runs keep their headline.
  const blocked = readinessText(executionReadiness(good({ issues, missingCases: ['TC-002'] })));
  assert.equal(blocked.headline, readinessText(executionReadiness(good({ missingCases: ['TC-002'] }))).headline);
  assert.match(blocked.headline, /^Blocked: do not run these scripts/);
  assert.match(readinessText(executionReadiness(good({ issues, validity: { raw: false, recovered: true, errors: [] } }))).headline, /^Recovered, not execution-ready/);
  // The .zip README.txt and the Markdown download say it too, and both have the list the headline points to.
  const run = good({ issues });
  for (const [text, markdown] of [[scriptArchive(run, run.files).readme, false], [filesToMarkdown(run, run.files), true]]) {
    assert.ok(text.includes(`Validation status. ${FOUND}`), text);
    assert.ok(text.includes(CODE_CHECK_TITLE), text);
    assert.ok(text.includes(codeIssueLines(run, { markdown })[0]), text);
  }
  assert.doesNotMatch(filesToMarkdown(good(), good().files), /Code checks/);
  // Markdown: a placeholder in the code stays readable, and code with a backtick does not end the span.
  const spans = codeIssueLines({ issues: ["fill('<EMAIL_1>').first()", 'locator(`.a`).first()'].map((code) => ({ file: 'a.ts', line: 1, text: 't.', code })) }, { markdown: true });
  assert.deepEqual(spans, ["a.ts line 1: t. Code: `fill('<EMAIL_1>').first()`", 'a.ts line 1: t. Code: `` locator(`.a`).first() ``']);
});

test('decision 98: each status changes by itself', () => {
  const one = (run, ev) => status(executionReadiness(run, ev));
  const base = one(good());
  const changed = (run, ev) => { const s = one(run, ev); return Object.keys(s).filter((k) => s[k] !== base[k]).map((k) => [k, s[k]]); };
  assert.deepEqual(changed(good({ validity: { raw: false, recovered: true, errors: [] }, locatorReport: { dropped: 1 } })), [['format', 'recovered']]);
  assert.deepEqual(changed(good({ validity: undefined })), [['format', 'unverified']]);
  assert.deepEqual(changed(good({ truncated: true })), [['format', 'blocked']]);
  assert.deepEqual(changed(good({ grounding: null })), [['grounding', 'unverified']]);
  assert.deepEqual(changed(good({ escapeRecovery: { locators: [{}] } })), [['grounding', 'recovered']]);
  assert.deepEqual(changed(good({ verification: { results: { L1: { confirmed: false } } } })), [['locators', 'blocked']]);
  assert.deepEqual(changed(good(), { syntax: parsed('invalid') }), [['syntax', 'blocked']]);
  assert.deepEqual(changed(good(), { runtime: ['blocked', 'a test failed'] }), [['runtime', 'blocked']]);
});

test('decision 98: blocked, recovered and open artifacts are told apart and named', () => {
  const r = (over, ev) => executionReadiness(good(over), ev);
  const file = (over) => ({ files: [{ ...good().files[0], ...over }] });
  assert.equal(r(file({ doubleEscaped: true, recovery: { status: 'candidate', text: 'x' } })).overall, 'blocked', 'a copy nothing has parsed does not unblock');
  const rec = r(file({ doubleEscaped: true }), { syntax: () => ({ doubleEscaped: true, syntax: { status: 'invalid', error: 'one line' }, recovery: { status: 'candidate', validated: true } }) });
  assert.deepEqual([rec.overall, rec.files[0].status, rec.unresolved[0]], ['recovered', 'recovered', 'a.spec.ts: the original cannot run; only its recovered copy is valid']);
  const id = r(file({ recordIds: [{ id: '006Hn00000XyZ12IAB', object: 'Opportunity', step: 7, line: 4, use: 'navigation' }] }), { syntax: parsed('valid') });
  assert.equal(id.overall, 'blocked');
  assert.match(id.blockers[0], /^a\.spec\.ts line 4 \(navigation\): hardcoded ID/);
  const lib = r(file({ unsupportedDependencies: [{ name: 'dotenv', line: 2 }] }));
  assert.deepEqual([lib.overall, lib.blockers], ['blocked', ['a.spec.ts line 2: needs dotenv, which the Playwright setup does not bring']]);
  assert.deepEqual(r({ missingCases: ['TC-002'] }).blockers, ['No test for TC-002']);
  assert.equal(r({ files: [] }).overall, 'blocked');
  const open = r({ gaps: ['A', 'Locator L2 is not in the recording: x'], recordingGaps: ['B'], issues: [{}], grounding: { total: 2, items: [{ kind: 'locator', id: 'L2', verdict: 'ungrounded' }], gaps: ['Locator L2 is not in the recording: x'] } });
  assert.deepEqual([open.overall, open.unresolved], ['unverified', ['1 locator or URL not from the recording, each with a TODO', '1 evidence gap reported by the model, each with a TODO', '1 gap in the recording itself', '1 code check finding']]);
  // Runs stored before these checks still get an answer.
  assert.equal(executionReadiness({ files: good().files, language: 'TypeScript' }).overall, 'unverified');
});

test('decision 98: locator checks add up over pages; another page decides nothing', () => {
  const res = (id, over) => ({ at: 5, results: { [id]: { confirmed: false, status: 'none', text: 't', checks: { page: 'ok' }, ...over } } });
  const a = mergeVerification(undefined, res('L1', { confirmed: true, status: 'pass' }));
  assert.deepEqual(a.results, { L1: { confirmed: true, text: 't', at: 5 } });
  assert.deepEqual(mergeVerification(a, res('L2', { status: 'wrongPage', checks: { page: 'wrong' } })).results, a.results);
  assert.equal(mergeVerification(a, res('L2')).results.L2.confirmed, false);
  assert.equal(mergeVerification(a, res('L1')).results.L1.confirmed, true, 'gone after a save on the same page type is no failure');
  assert.equal(mergeVerification(a, res('L1', { status: 'multiple' })).results.L1.confirmed, false);
});

test('decision 98: libraries the framework pair does not bring, per language', () => {
  const foreign = (framework, language, source, over = {}) => unsupportedDependencies([{ path: over.path || 'tests/a', source, language }, ...(over.more || [])], { framework, language, reference: over.reference })[0].map((x) => [x.name, x.line]);
  assert.deepEqual(foreign('playwright', 'TypeScript', "import { test } from '@playwright/test';\nimport fs from 'fs';\nimport path from 'node:path';\nimport { P } from '../pages/p';\nimport 'dotenv/config';\nconst f = require('@faker-js/faker');\n// import x from 'lodash';\n"), [['dotenv/config', 5], ['@faker-js/faker', 6]]);
  assert.deepEqual(foreign('selenium', 'JavaScript', "const { By } = require('selenium-webdriver');\nconst assert = require('node:assert/strict');\nconst chrome = require('selenium-webdriver/chrome');\nconst { expect } = require('chai');\n"), [['chai', 4]]);
  assert.deepEqual(foreign('selenium', 'Python', 'import os, re\nimport pytest\nfrom selenium.webdriver.common.by import By\nfrom pages.login import Login\nimport requests as r\nfrom dotenv import load_dotenv\n', { more: [{ path: 'pages/login.py', source: '', language: 'Python' }] }), [['requests', 5], ['dotenv', 6]]);
  assert.deepEqual(foreign('selenium', 'Java', 'package tests;\nimport java.time.Duration;\nimport static org.junit.jupiter.api.Assertions.*;\nimport org.openqa.selenium.By;\nimport pages.LoginPage;\nimport io.github.bonigarcia.wdm.WebDriverManager;\n', { more: [{ path: 'x', source: 'package pages;\n', language: 'Java' }] }), [['io.github.bonigarcia.wdm.WebDriverManager', 6]]);
  assert.deepEqual(foreign('selenium', 'C#', 'using System;\nusing NUnit.Framework;\nusing OpenQA.Selenium.Support.UI;\nusing SeleniumExtras.WaitHelpers;\nusing Assert = NUnit.Framework.Assert;\nusing Tests.Pages;\nnamespace Tests.Pages;\n'), [['SeleniumExtras.WaitHelpers', 4]]);
  // The other framework is foreign; what the team's reference script uses is not.
  assert.deepEqual(foreign('selenium', 'Python', 'from playwright.sync_api import Page\n'), [['playwright.sync_api', 1]]);
  assert.deepEqual(foreign('playwright', 'TypeScript', "import 'dotenv/config';\n", { reference: "import 'dotenv/config';" }), []);
  assert.deepEqual(importsOf('test("import x from \'lodash\'")\n', 'Python'), []);
  for (const [fw, f] of Object.entries(FRAMEWORKS)) for (const l of f.languages) assert.deepEqual(foreign(fw, l, ''), []);
});

const ANSWER = { framework: 'playwright', language: 'Python', files: [{ path: 'tests/test_a.py', role: 'spec', content: 'import requests\n\ndef test_tc_001(page):\n    page.click("#a")\n' }], locators: [{ id: 'L1', strategy: 'css', value: '#a' }], gaps: [] };
const OPTS = { framework: 'playwright', language: 'Python', caseIds: ['TC-001'] };

test('decision 98: the extension, its exports and the evaluation give the same statuses for the same run', () => {
  const run = processAutomation(ANSWER, OPTS);
  assert.deepEqual(run.files[0].unsupportedDependencies, [{ name: 'requests', line: 1 }]);
  const stored = { ...run, ...OPTS };
  const here = executionReadiness(stored);
  const text = readinessText(here);
  const md = filesToMarkdown(stored, stored.files);
  const { readme } = scriptArchive(stored, stored.files);
  for (const l of [text.headline, ...text.stages, ...text.blockers]) { assert.ok(md.includes(l), l); assert.ok(readme.includes(l), l); }
  const there = measureAutomation({ text: JSON.stringify(ANSWER), run, caseIds: ['TC-001'], language: 'Python', expect: { forbidden: [], requiredGaps: [] }, promptUser: '', modelGaps: [], context: { framework: 'playwright' } }).validation;
  const differ = STAGES.map(([id]) => id).filter((id) => status(here)[id] !== status(there)[id]);
  assert.ok(differ.every((id) => id === 'syntax'), 'only the evidence for the syntax differs');
  assert.deepEqual([here.overall, there.overall], ['blocked', 'blocked']);
});
