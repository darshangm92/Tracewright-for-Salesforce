// Phase 5: SEC-01 encryption, REC-09 screenshots, REC-10 errors, REC-12 tabs, TOOL-01..03, EXP-02, EXP-08, EXP-09.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptKey, decryptKey, passphraseProblem, KDF_ITERATIONS, SALT_BYTES, IV_BYTES } from '../shared/crypto-key.js';

const KEY = 'gsk_testkey1234567890abcdef';

// ------------------------------------------------------------------ SEC-01

test('SEC-01 encryption: AES-GCM with PBKDF2-SHA256 at 600,000 iterations, 16-byte salt, 12-byte IV; round trip', async () => {
  const blob = await encryptKey(KEY, 'correct horse');
  assert.equal(blob.v, 1);
  assert.equal(blob.kdf, 'PBKDF2-SHA256');
  assert.equal(blob.iterations, KDF_ITERATIONS);
  assert.equal(KDF_ITERATIONS, 600000);
  assert.equal(atob(blob.salt).length, SALT_BYTES);
  assert.equal(atob(blob.iv).length, IV_BYTES);
  assert.ok(!JSON.stringify(blob).includes(KEY), 'the key is not in the blob');
  assert.equal(await decryptKey(blob, 'correct horse'), KEY);
});

test('SEC-01 encryption: a wrong passphrase or damaged blob fails with a plain message; salt and IV are random', async () => {
  const a = await encryptKey(KEY, 'passphrase-1', { iterations: 1000 });
  const b = await encryptKey(KEY, 'passphrase-1', { iterations: 1000 });
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
  await assert.rejects(decryptKey(a, 'passphrase-2'), /^Error: Wrong passphrase\.$/);
  await assert.rejects(decryptKey({ ...a, data: a.data.slice(4) }, 'passphrase-1'), /Wrong passphrase/);
  await assert.rejects(decryptKey(null, 'x'), /cannot be read/);
  assert.match(passphraseProblem('short'), /at least 8/);
  assert.equal(passphraseProblem('long enough'), '');
  await assert.rejects(encryptKey(KEY, 'short'), /at least 8/);
});

// ------------------------------------------------------------------ REC-09 screenshots

import { deviceRects, pruneShots, shotUsageText, SKIP_TEXT } from '../shared/screenshots.js';

test('REC-09 masked-field rectangles become padded device-pixel boxes, clipped to the image', () => {
  const boxes = deviceRects([{ x: 10, y: 20, w: 100, h: 30 }, { x: -50, y: -50, w: 20, h: 20 }, { x: 790, y: 590, w: 40, h: 40 }], { w: 800, h: 600 }, { w: 1600, h: 1200 });
  assert.deepEqual(boxes[0], { x: 16, y: 36, w: 208, h: 68 }, '2x scale, 2 CSS px padding on every side');
  assert.equal(boxes.length, 2, 'a rectangle outside the viewport is dropped');
  assert.deepEqual(boxes[1], { x: 1576, y: 1176, w: 24, h: 24 }, 'clipped at the right and bottom edges');
});

test('REC-09 SEC-08 pruning: older than the age cap first, then the oldest until the size cap fits', () => {
  const day = 86400000;
  const now = 100 * day;
  const metas = [
    { id: 'a', size: 50, capturedAt: now - 40 * day },
    { id: 'b', size: 50, capturedAt: now - 3 * day },
    { id: 'c', size: 50, capturedAt: now - 2 * day },
    { id: 'd', size: 50, capturedAt: now - day },
  ];
  assert.deepEqual(pruneShots(metas, { maxBytes: 1000, maxAgeMs: 30 * day, now }), ['a']);
  assert.deepEqual(pruneShots(metas, { maxBytes: 100, maxAgeMs: 30 * day, now }).sort(), ['a', 'b']);
  assert.deepEqual(pruneShots(metas, { maxBytes: 1000, maxAgeMs: 0, now }), [], 'no age cap');
  assert.equal(shotUsageText([{ status: 'ok', size: 2 * 1024 * 1024 }, { status: 'skipped', size: 0 }]), '2.0 MB in 1 screenshot');
  assert.match(SKIP_TEXT.maskedFrame, /nothing was stored/);
});

// ------------------------------------------------------------------ REC-10 errors, REC-12 tabs

import { netErrorEvent, urlWithoutQuery } from '../background/net-errors.js';
import { normalizeEvent, mergeTarget } from '../background/events.js';
import { describeEvent } from '../shared/steps.js';
import { formatAutomationStep } from '../background/prompts/automation.js';

test('REC-10 network errors: status 400 or more, or a failure that is not a cancel; no query; repeats within 2 s dropped', () => {
  const seen = new Map();
  assert.equal(netErrorEvent({ url: 'https://x.my.salesforce.com/a', statusCode: 200, method: 'GET' }, seen), null);
  const e = netErrorEvent({ url: 'https://x.my.salesforce.com/aura?r=1&sid=00D!x#f', statusCode: 500, method: 'POST', type: 'xmlhttprequest', timeStamp: 1000 }, seen);
  assert.deepEqual(e, { type: 'netError', auto: true, method: 'POST', urlWithoutQuery: 'https://x.my.salesforce.com/aura', status: 500, error: '', resourceType: 'xmlhttprequest', ts: 1000 });
  assert.equal(netErrorEvent({ url: 'https://x.my.salesforce.com/aura?r=2', statusCode: 500, method: 'POST', timeStamp: 1500 }, seen), null, 'same request and result within 2 s');
  assert.ok(netErrorEvent({ url: 'https://x.my.salesforce.com/aura', statusCode: 500, method: 'POST', timeStamp: 4000 }, seen));
  assert.equal(netErrorEvent({ url: 'https://x/a', error: 'net::ERR_ABORTED' }, seen), null, 'a cancelled request is not an error');
  assert.equal(netErrorEvent({ url: 'https://x/b', error: 'net::ERR_NAME_NOT_RESOLVED', timeStamp: 1 }, seen).error, 'net::ERR_NAME_NOT_RESOLVED');
  assert.equal(urlWithoutQuery('not a url?x=1'), 'not a url');
});

test('REC-10 REC-12 events: errors are cut and automatic, never the last change; tab steps read as tab numbers', () => {
  const ce = normalizeEvent({ type: 'consoleError', kind: 'weird', message: 'x'.repeat(400), target: { tag: 'div' } });
  assert.equal(ce.kind, 'console');
  assert.equal(ce.message.length, 300);
  assert.equal(ce.auto, true);
  assert.equal(ce.target, null);
  const change = { type: 'change', value: 'a' };
  assert.equal(mergeTarget([change, { type: 'netError' }, { type: 'consoleError' }, { type: 'observe' }]), change);
  assert.equal(describeEvent({ type: 'consoleError', kind: 'rejection', message: 'boom' }), 'Unhandled promise rejection "boom"');
  assert.equal(describeEvent({ type: 'netError', method: 'GET', urlWithoutQuery: 'https://h/p', status: 404 }), 'Network error: GET https://h/p returned 404');
  assert.equal(describeEvent({ type: 'netError', method: 'GET', urlWithoutQuery: 'https://h/p', status: 0, error: 'net::ERR_FAILED' }), 'Network error: GET https://h/p failed (net::ERR_FAILED)');
  assert.equal(describeEvent({ type: 'switchTab', tab: 1, opened: true }), 'Switch to the new tab 2 (opened by the previous step)');
  assert.equal(describeEvent({ type: 'switchTab', tab: 0 }), 'Switch to tab 1');
  assert.equal(describeEvent({ type: 'closeTab', tab: 2 }), 'Close tab 3');
  const pw = formatAutomationStep({ type: 'switchTab', tab: 1, opened: true }, 4, 'playwright', 'TypeScript', {}).text;
  assert.match(pw, /tab: the previous step opens tab 2\. Start waiting for it before that step \(context\.waitForEvent\('page'\)/);
  assert.match(formatAutomationStep({ type: 'switchTab', tab: 0 }, 5, 'selenium', 'Java', {}).text, /switchTo\(\)\.window/);
  assert.match(formatAutomationStep({ type: 'netError', method: 'GET', urlWithoutQuery: 'u', status: 500 }, 6, 'selenium', 'Java', {}).text, /Informational only: do not assert on console or network errors/);
});

// ------------------------------------------------------------------ TOOL-01 data setup (owner decision 40)

import { validateDataSetup, buildDataArtifacts, buildCorpus, runAlias, dataSetupText, CPQ_NOTE } from '../shared/data-tree.js';
import { validate, DATA_SETUP_SCHEMA } from '../shared/schema.js';

const fld = (name, type, extra = {}) => ({ name, label: name, type, length: null, nillable: true, createable: true, updateable: true, defaultedOnCreate: false, calculated: false, picklistValues: [], precision: null, scale: null, referenceTo: [], cascadeDelete: false, ...extra });
const OBJECTS = {
  Account: { object: { name: 'Account' }, fields: [fld('Id', 'id', { createable: false, nillable: false }), fld('Name', 'string', { length: 255, nillable: false }), fld('Industry', 'picklist', { picklistValues: [{ value: 'Energy', label: 'Energy' }, { value: 'Banking', label: 'Banking' }] }), fld('AnnualRevenue', 'currency', { precision: 18, scale: 0 }), fld('OwnerId', 'reference', { referenceTo: ['User'] })] },
  Opportunity: { object: { name: 'Opportunity' }, fields: [fld('Name', 'string', { length: 120, nillable: false }), fld('StageName', 'picklist', { nillable: false, picklistValues: [{ value: 'Qualification', label: 'Qualification' }] }), fld('CloseDate', 'date', { nillable: false }), fld('Amount', 'currency', { precision: 16, scale: 2 }), fld('AccountId', 'reference', { referenceTo: ['Account'] }), fld('ExpectedRevenue', 'currency', { createable: false, calculated: true })] },
  Contact: { object: { name: 'Contact' }, fields: [fld('LastName', 'string', { length: 80, nillable: false }), fld('Email', 'email', { length: 80 }), fld('AccountId', 'reference', { referenceTo: ['Account'] })] },
  OpportunityContactRole: { object: { name: 'OpportunityContactRole' }, fields: [fld('OpportunityId', 'reference', { referenceTo: ['Opportunity'], nillable: false, cascadeDelete: true }), fld('ContactId', 'reference', { referenceTo: ['Contact'], nillable: false }), fld('Role', 'picklist', { picklistValues: [{ value: 'Decision Maker', label: 'Decision Maker' }] })] },
};
const CORPUS = buildCorpus(['1. Enter "O\'Brien Corp" in textbox "Account Name"\n2. Enter "Acme - 200 Widgets" in textbox "Opportunity Name"\n3. Enter "25,000" in textbox "Amount"\n4. Pick date "12/31/2026" in textbox "Close Date"\n5. Enter "Doe" in textbox "Last Name"\n6. Enter "<EMAIL_1>" in textbox "Email"', '[{"id":"TC-001"}]']);
const ANSWER = {
  records: [
    { ref: 'A1', sobject: 'Account', fields: [{ name: 'Name', value: "O'Brien Corp", source: 'step 1' }, { name: 'Industry', value: 'Energy' }, { name: 'Id', value: '001000000000001AAA' }, { name: 'Rating', value: 'Hot' }, { name: 'AnnualRevenue', value: '999999' }, { name: 'OwnerId', value: '005000000000001' }], cases: ['TC-001', 'TC-999'] },
    { ref: 'O1', sobject: 'Opportunity', fields: [{ name: 'Name', value: 'Acme - 200 Widgets' }, { name: 'StageName', value: 'Qualification' }, { name: 'CloseDate', value: '12/31/2026' }, { name: 'Amount', value: '25000' }, { name: 'ExpectedRevenue', value: '1' }], lookups: [{ field: 'AccountId', ref: 'A1' }], cases: ['TC-001'] },
    { ref: 'OCR1', sobject: 'OpportunityContactRole', fields: [{ name: 'Role', value: 'Decision Maker' }], lookups: [{ field: 'OpportunityId', ref: 'O1' }, { field: 'ContactId', ref: 'C1' }] },
    { ref: 'C1', sobject: 'Contact', fields: [{ name: 'LastName', value: 'Doe' }, { name: 'Email', value: '<EMAIL_1>' }], lookups: [{ field: 'AccountId', ref: 'A1' }] },
    { ref: 'L1', sobject: 'Lead', fields: [{ name: 'LastName', value: 'Doe' }] },
    { ref: 'O2', sobject: 'Opportunity', fields: [{ name: 'Name', value: 'Doe' }, { name: 'StageName', value: 'Closed Won' }, { name: 'CloseDate', value: '2026-12-31' }] },
  ],
  todos: ['Make sure the running user can see the Energy industry.'],
};

test('TOOL-01 decision 40 validation: metadata, createable, disallowed, types, picklists, provenance, required, lookups', () => {
  assert.deepEqual(validate(ANSWER, DATA_SETUP_SCHEMA), []);
  const out = validateDataSetup(ANSWER, { objects: OBJECTS, corpus: CORPUS, caseIds: ['TC-001'], alias: 'TWALIAS1' });
  const by = Object.fromEntries(out.records.map((r) => [r.alias, r]));
  assert.deepEqual(out.records.map((r) => r.alias), ['AccountRef1', 'OpportunityRef1', 'ContactRef1', 'OpportunityContactRoleRef1']);
  const acc = by.AccountRef1;
  assert.deepEqual(acc.fields.map((f) => f.name), ['Name', 'Industry']);
  assert.equal(acc.fields[0].value, "O'Brien Corp TWALIAS1", 'the run alias marks the record for cleanup');
  assert.deepEqual(acc.cases, ['TC-001'], 'unknown case ids are dropped');
  const opp = by.OpportunityRef1;
  assert.deepEqual(opp.fields.find((f) => f.name === 'CloseDate'), { name: 'CloseDate', type: 'date', kind: 'date', value: '2026-12-31', text: undefined, from: 'input' });
  assert.deepEqual(opp.lookups, [{ field: 'AccountId', alias: 'AccountRef1' }]);
  assert.equal(by.OpportunityContactRoleRef1.cascadeFrom, 'OpportunityRef1', 'no name field: deleted with its parent');
  const gaps = out.gaps.join('\n');
  assert.match(gaps, /Account\.Rating is not in the imported metadata/);
  assert.match(gaps, /Id is set by the org/);
  assert.match(gaps, /OwnerId is set by the org/);
  assert.match(gaps, /value for AnnualRevenue does not come from the recording/);
  assert.match(gaps, /ExpectedRevenue cannot be set on create/);
  assert.match(gaps, /no imported metadata for Lead/);
  assert.match(gaps, /"Closed Won" is not an active picklist value/);
  assert.match(gaps, /Opportunity "O2" was left out: required field StageName has no traceable value/);
  assert.deepEqual(out.todos, ['Make sure the running user can see the Energy industry.']);
});

test('TOOL-01 decision 40 artifacts: plan, tree files, setup and cleanup Apex from the same records, in dependency order', () => {
  const out = validateDataSetup(ANSWER, { objects: OBJECTS, corpus: CORPUS, caseIds: ['TC-001'], alias: 'TWALIAS1' });
  const { files, commands } = buildDataArtifacts(out.records, { alias: 'TWALIAS1', cpq: true, gaps: out.gaps, todos: out.todos, executable: true });
  const get = (p) => files.find((f) => f.path === p).content;
  assert.deepEqual(files.map((f) => f.path), ['plan.json', 'Account.json', 'Opportunity.json', 'Contact.json', 'OpportunityContactRole.json', 'setup.apex', 'cleanup.apex', 'README.txt']);
  assert.deepEqual(JSON.parse(get('plan.json')).map((p) => [p.sobject, p.resolveRefs, p.files[0]]), [['Account', false, 'Account.json'], ['Opportunity', true, 'Opportunity.json'], ['Contact', true, 'Contact.json'], ['OpportunityContactRole', true, 'OpportunityContactRole.json']]);
  assert.deepEqual(JSON.parse(get('Opportunity.json')).records[0], { attributes: { type: 'Opportunity', referenceId: 'OpportunityRef1' }, Name: 'Acme - 200 Widgets TWALIAS1', StageName: 'Qualification', CloseDate: '2026-12-31', Amount: 25000, AccountId: '@AccountRef1' });
  const setup = get('setup.apex');
  assert.match(setup, /Account r1 = new Account\(Name = 'O\\'Brien Corp TWALIAS1', Industry = 'Energy'\);\ninsert r1;/);
  assert.match(setup, /Opportunity r2 = new Opportunity\(Name = 'Acme - 200 Widgets TWALIAS1', StageName = 'Qualification', CloseDate = Date\.newInstance\(2026, 12, 31\), Amount = 25000, AccountId = r1\.Id\);/);
  assert.match(setup, /OpportunityContactRole r4 = new OpportunityContactRole\(Role = 'Decision Maker', OpportunityId = r2\.Id, ContactId = r3\.Id\);/);
  assert.ok(setup.indexOf('insert r1') < setup.indexOf('insert r2') && setup.indexOf('insert r3') < setup.indexOf('insert r4'));
  assert.match(setup, new RegExp(`// CPQ: ${CPQ_NOTE.replace(/[.()]/g, '\\$&')}`));
  const cleanup = get('cleanup.apex');
  assert.deepEqual(cleanup.split('\n').filter((l) => l.startsWith('delete')), [
    "delete [SELECT Id FROM Contact WHERE LastName LIKE '%TWALIAS1'];",
    "delete [SELECT Id FROM Opportunity WHERE Name LIKE '%TWALIAS1'];",
    "delete [SELECT Id FROM Account WHERE Name LIKE '%TWALIAS1'];",
  ]);
  assert.match(cleanup, /Deleted with their parent record: OpportunityContactRoleRef1/);
  assert.deepEqual(commands.slice(0, 3), ['sf data import tree --plan plan.json --target-org <alias>', 'sf apex run --file setup.apex --target-org <alias>', 'sf apex run --file cleanup.apex --target-org <alias>']);
  const txt = get('README.txt');
  assert.match(txt, /Tree import: sf data import tree --plan plan\.json/);
  assert.match(txt, /GAPS \(left out by the checks\)/);
  assert.match(txt, /CPQ\n- Records created by DML may not match Quote Line Editor calculation/);
});

test('TOOL-01 decision 40 safe fallbacks: cycles, a child without a cleanup marker, lengths, nothing valid gives a visible gap', () => {
  const objs = {
    Account: OBJECTS.Account,
    Thing__c: { object: { name: 'Thing__c' }, fields: [fld('Code__c', 'string', { length: 3 }), fld('Account__c', 'reference', { referenceTo: ['Account'] })] },
    Loop__c: { object: { name: 'Loop__c' }, fields: [fld('Name', 'string', { length: 80 }), fld('Other__c', 'reference', { referenceTo: ['Loop__c'], nillable: false })] },
  };
  const corpus = buildCorpus(['Enter "ABCD" in Code', 'Enter "Acme" in Name', 'Enter "Loop A" "Loop B"']);
  const out = validateDataSetup({ records: [
    { ref: 'A', sobject: 'Account', fields: [{ name: 'Name', value: 'Acme' }] },
    { ref: 'T', sobject: 'Thing__c', fields: [{ name: 'Code__c', value: 'ABCD' }], lookups: [{ field: 'Account__c', ref: 'A' }] },
    { ref: 'L1', sobject: 'Loop__c', fields: [{ name: 'Name', value: 'Loop A' }], lookups: [{ field: 'Other__c', ref: 'L2' }] },
    { ref: 'L2', sobject: 'Loop__c', fields: [{ name: 'Name', value: 'Loop B' }], lookups: [{ field: 'Other__c', ref: 'L1' }] },
  ] }, { objects: objs, corpus, caseIds: [], alias: 'TWX' });
  assert.deepEqual(out.records.map((r) => r.alias), ['AccountRef1']);
  const gaps = out.gaps.join('\n');
  assert.match(gaps, /Code__c is 4 characters; the field allows 3/);
  assert.match(gaps, /Thing__c "T" was left out: it has no name field for the run alias and is not deleted with a marked parent/);
  assert.match(gaps, /Loop__c "L1" was left out: its lookups form a cycle/);
  const none = buildDataArtifacts([], { alias: 'TWX', gaps: ['x'] });
  assert.deepEqual(none.files.map((f) => f.path), ['README.txt']);
  assert.match(none.files[0].content, /No record passed the checks, so no setup or cleanup was generated/);
  assert.match(runAlias(new Date(Date.UTC(2026, 11, 5))), /^TW[0-9A-Z]{8}$/);
  assert.match(dataSetupText({ alias: 'TWX', records: [], todos: ['a'], gaps: [], notes: [] }), /TODO\n- a/);
});

// ------------------------------------------------------------------ EXP-02 test management profiles (owner decision 43)

import { PRESETS, profileToCsv, validateProfile, mappingGuide, duplicateProfile, allProfiles } from '../shared/exporters/tm-profiles.js';
import { golden, sampleSuite } from './helpers.js';

test('EXP-02 decision 43 decision 44 the Xray Cloud profile: named so, one row per step, Issue ID on every row, exact values (golden)', () => {
  const xray = PRESETS.find((p) => p.id === 'xray-cloud');
  assert.equal(xray.name, 'Xray Cloud (Test Case Importer)');
  assert.match(xray.status, /not tenant-confirmed/);
  assert.match(xray.status, /Not for Xray Server \/ Data Center/);
  const cases = sampleSuite().testCases;
  const csv = profileToCsv(cases, xray, {});
  golden('tm-xray-cloud.csv', csv);
  const rows = csv.replace(/^﻿/, '').split('\r\n').filter(Boolean);
  assert.equal(rows[0], '"Issue ID","Summary","Test Type","Priority","Labels","Description","Action","Data","Result"');
  const steps = cases.reduce((n, c) => n + c.steps.length, 0);
  assert.ok(csv.split('"TC-001"').length - 1 === cases[0].steps.length, 'Issue ID repeats on every step row of its test');
  assert.ok(steps >= cases.length);
  assert.ok(csv.includes('"=SUM(A1) formula-like title | with a pipe"'), 'decision 44: importer files keep exact values, no spreadsheet prefix');
  assert.deepEqual(validateProfile(xray), { errors: [], warnings: [] });
  const guide = mappingGuide(xray, { file: 'x.csv', count: 2 });
  golden('tm-xray-cloud-guide.txt', guide);
  assert.match(guide, /Issue ID -> Issue Id \(required/);
  assert.match(guide, /Record the mapping that worked/);
});

test('EXP-02 A11 decision 139 the Zephyr Scale preset: confirmed on Zephyr Scale Cloud, headers the wizard maps by itself, guide with Medium to Normal (golden)', () => {
  const z = PRESETS.find((p) => p.id === 'zephyr-scale');
  assert.match(z.status, /^Confirmed with a Zephyr Scale Cloud import/);
  assert.match(z.status, /Not confirmed for Zephyr Scale Data Center; not for Zephyr Squad/);
  // The headers the Cloud wizard mapped automatically on 2026-12-22: changing one breaks the automatic mapping.
  assert.deepEqual(z.columns.map((c) => c.header), ['Name', 'Objective', 'Precondition', 'Folder', 'Priority', 'Labels',
    'Test Script (Step-by-Step) - Step', 'Test Script (Step-by-Step) - Test Data', 'Test Script (Step-by-Step) - Expected Result']);
  assert.equal(z.layout, 'rows');
  assert.equal(z.stepsOnFirstRow, true);
  assert.ok(z.columns.every((c) => !c.repeat), 'an empty Name continues the case above, so no column repeats');
  const guide = mappingGuide(z, { file: 'z.csv', count: 3 });
  golden('tm-zephyr-scale-guide.txt', guide);
  assert.match(guide, /Test Cases > More > Import from File > Excel CSV/);
  assert.match(guide, /maps Medium to Normal/);
  assert.match(guide, /- Test Script \(Step-by-Step\) - Test Data -> Test Script \(Step-by-Step\) - Test Data \(from: /);
  assert.doesNotMatch(guide, /the field your project uses/);
  const copy = duplicateProfile(z, new Set(allProfiles([]).map((p) => p.id)));
  assert.match(copy.status, /verify with your tool's import wizard/, 'an edited copy is not the confirmed preset');
  assert.doesNotMatch(mappingGuide(PRESETS.find((p) => p.id === 'testrail'), { file: 't.csv', count: 1 }), /Zephyr/);
});

test('EXP-02 the other presets and both layouts (goldens); user profiles are validated', () => {
  const cases = sampleSuite().testCases;
  for (const id of ['testrail', 'zephyr-scale', 'azure-devops']) {
    const p = PRESETS.find((x) => x.id === id);
    if (id !== 'zephyr-scale') assert.match(p.status, /Verify with your tool's import wizard/);
    golden(`tm-${id}.csv`, profileToCsv(cases, p, {}));
  }
  const ado = profileToCsv(cases, PRESETS.find((x) => x.id === 'azure-devops'), {}).split('\r\n');
  assert.match(ado[1], /^"","Test Case","Create an opportunity with all required fields","","","","1",/, 'the work item row comes before its step rows; High is priority 1');
  assert.match(ado[2], /^"","","","1",/);
  const copy = duplicateProfile(PRESETS[0], new Set(allProfiles([]).map((p) => p.id)));
  assert.equal(copy.builtIn, false);
  assert.equal(copy.tool, 'xray-cloud');
  copy.columns = copy.columns.filter((c) => c.header !== 'Test Type').map((c) => ({ ...c, repeat: false }));
  const v = validateProfile(copy);
  assert.deepEqual(v.errors, []);
  assert.match(v.warnings.join('\n'), /requires a mapping for Test Type/);
  assert.match(v.warnings.join('\n'), /Mark the Issue ID column "Repeat"/);
  assert.deepEqual(validateProfile({ name: '', layout: 'x', columns: [{ header: 'A', source: 'id' }, { header: 'a', source: 'nope' }] }).errors, ['Give the profile a name.', 'Choose a layout.', 'The header "a" is used twice.', 'Column 2 has an unknown source.']);
});

// ------------------------------------------------------------------ TOOL-03 comparison (owner decision 42)

import { compareJudge, suiteMeasures, judgingOrder, suiteLabel } from '../shared/compare.js';
import { matchTitles, titleSimilarity } from '../shared/title-match.js';

test('TOOL-03 decision 42 judge: never a compared model; automatic picks an independent one or stops', () => {
  const avail = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
  assert.deepEqual(compareJudge('auto', ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b'], avail), { model: 'openai/gpt-oss-120b', auto: true, error: '' });
  assert.equal(compareJudge('auto', ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'], avail).model, 'qwen/qwen3.8-27b');
  const none = compareJudge('auto', avail, avail);
  assert.equal(none.model, null);
  assert.match(none.error, /No independent judge is available/);
  assert.match(compareJudge('openai/gpt-oss-20b', ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'], avail).error, /is one of the compared models/);
  assert.match(compareJudge('other/model', ['a', 'b'], avail).error, /not in your model list/);
});

test('TOOL-03 decision 55 judge: a compared model is recognized by provider-and-model identity', () => {
  const avail = ['openai/gpt-oss-120b', 'local:llama3.2:latest', 'local:qwen3:8b'];
  assert.match(compareJudge('local:llama3.2:latest', ['local:llama3.2', 'local:qwen3:8b'], avail).error, /is one of the compared models/);
  assert.equal(compareJudge('auto', ['openai/gpt-oss-120b', 'local:llama3.2'], avail).model, 'local:qwen3:8b');
  assert.equal(compareJudge('auto', ['openai/gpt-oss-120b', 'local:llama3.2', 'local:qwen3:8b'], avail).model, null);
  assert.equal(compareJudge('openai/gpt-oss-120b', ['local:openai/gpt-oss-120b', 'local:qwen3:8b'], avail).model, 'openai/gpt-oss-120b');
});

test('TOOL-03 decision 42 objective measures: schema, unsupported quoted values, coverage, criteria, vague phrases, duplicates', () => {
  const c = (id, title, type, action, extra = {}) => ({ id, title, type, acceptanceCriteria: [], preconditions: [], testData: [], expectedResult: 'Saved', steps: [{ step: 1, action, expected: 'ok' }], ...extra });
  const suite = { testCases: [
    c('TC-001', 'Create an opportunity with required fields', 'Functional', 'Click "Save"', { acceptanceCriteria: ['AC-1'] }),
    c('TC-002', 'Create opportunity with the required fields', 'Functional', 'Click "Submit for Approval"', { expectedResult: 'It works correctly, etc.' }),
    c('TC-003', 'Leave the name empty', 'Negative', 'Enter "TBD" in "Name"'),
  ], warnings: ['Dropped case #4: $.title: required'] };
  const m = suiteMeasures(suite, { requested: 4, coverage: ['Functional', 'Negative', 'Boundary'], criteria: ['AC-1', 'AC-2'], corpus: '1. Click button "Save"\nName' });
  assert.equal(m.valid, 3);
  assert.equal(m.dropped, 1);
  assert.equal(m.schemaValid, false);
  assert.equal(m.unsupportedValues, 2);
  assert.deepEqual(m.unsupportedExamples, ['TC-002: "Submit for Approval"', 'TC-003: "TBD"']);
  assert.deepEqual(m.missingTypes, ['Boundary']);
  assert.equal(m.criteriaCovered, 1);
  assert.deepEqual(m.prohibited, { '"etc."': 1, '"works correctly / properly / fine"': 1, 'TBD or TODO': 1 });
  assert.equal(m.nearDuplicates, 1);
  let x = 0.99;
  assert.deepEqual(judgingOrder(3, () => { x = (x * 7) % 1; return x; }).sort(), [0, 1, 2]);
  assert.equal(suiteLabel(2), 'Suite C');
});

test('TOOL-03 title matching: best pairs first, one match each, only-in lists', () => {
  assert.equal(titleSimilarity('Save the record', 'save record'), 1);
  const a = [{ id: 'A1', title: 'Create an opportunity' }, { id: 'A2', title: 'Close date in the past is rejected' }, { id: 'A3', title: 'Delete a quote line' }];
  const b = [{ id: 'B1', title: 'Opportunity creation works' }, { id: 'B2', title: 'Close date in past rejected' }, { id: 'B3', title: 'Create an opportunity' }];
  const m = matchTitles(a, b);
  assert.deepEqual(m.both.map((p) => [p.a, p.b]), [['A1', 'B3'], ['A2', 'B2']]);
  assert.deepEqual(m.onlyA.map((x) => x.id), ['A3']);
  assert.deepEqual(m.onlyB.map((x) => x.id), ['B1']);
});

// ------------------------------------------------------------------ TOOL-02 facts and prompts (owner decision 41)

import { bugFacts, processBugDraft, bugReportMarkdown, shotFileName } from '../shared/bug-report.js';
import { buildBugReportPrompt } from '../background/prompts/bugreport.js';
import { buildDataSetupPrompt } from '../background/prompts/datasetup.js';

const BUG_REC = {
  id: 'rec-1', name: 'New opportunity', org: { host: 'acme--uat.sandbox.my.salesforce.com', orgType: 'Sandbox' }, options: { captureErrors: true },
  runningUser: { profile: 'Sales User', role: 'AE', permissionSets: 'CPQ User' },
  events: [
    { id: 'l1', type: 'change', url: 'https://acme--uat.sandbox.my.salesforce.com/', value: 'me@acme.com', target: { role: 'textbox', label: 'Username' } },
    { id: 'e1', type: 'navigate', url: 'https://acme--uat.sandbox.my.salesforce.com/lightning/o/Opportunity/new?x=1' },
    { id: 'e2', type: 'change', url: 'u', value: 'Acme', target: { role: 'textbox', label: 'Opportunity Name' } },
    { id: 'e3', type: 'change', url: 'u', value: '<MASKED>', masked: true, target: { role: 'textbox', label: 'Card' } },
    { id: 'e4', type: 'click', url: 'u', target: { role: 'button', accessibleName: 'Save' } },
    { id: 'e5', type: 'observe', kind: 'toast', variant: 'error', text: 'We hit a snag.', auto: true },
    { id: 'e6', type: 'netError', method: 'POST', urlWithoutQuery: 'https://acme/aura', status: 500, auto: true },
    { id: 'e7', type: 'click', url: 'u', ignored: true, target: { role: 'button', accessibleName: 'Cancel' } },
  ],
};

test('TOOL-02 decision 41 facts come from the recording: steps word for word, evidence, preconditions, gaps', () => {
  const f = bugFacts(BUG_REC, { from: 1, to: 8, shotIds: ['e4'], errorIds: ['e6'], browser: 'Chrome 131', loginIds: ['l1'], objectName: 'Opportunity', date: new Date(2026, 11, 5, 9, 30) });
  assert.deepEqual(f.steps.map((s) => s.text), ['Navigate to /lightning/o/Opportunity/new?x=1', 'Enter "Acme" in textbox "Opportunity Name"', 'Enter "<MASKED>" in textbox "Card"', 'Click button "Save"']);
  assert.deepEqual(f.evidence.map((x) => [x.kind, x.step, x.recorded]), [['screenshot', 4, 5], ['observation', 4, 6], ['netError', 4, 7]]);
  assert.equal(f.evidence[0].file, 'tracewright-bug-opportunity-20261205-0930-step-04.jpg');
  assert.deepEqual(f.environment, { orgType: 'Sandbox', host: 'acme--uat.sandbox.my.salesforce.com', browser: 'Chrome 131', userContext: 'Profile: Sales User; Role: AE; Permission sets: CPQ User' });
  assert.deepEqual(f.preconditions, ['User is authenticated using the configured login method.', 'The user has this access: Profile: Sales User; Role: AE; Permission sets: CPQ User.', 'Start on /.']);
  const gaps = f.gaps.join('\n');
  assert.match(gaps, /1 recorded login step is not listed/);
  assert.match(gaps, /1 step marked "ignore for generation" is left out/);
  assert.match(gaps, /1 step has a value masked/);
  assert.equal(shotFileName('', 3, new Date(2026, 0, 2, 3, 4)), 'tracewright-bug-page-20260102-0304-step-03.jpg');
});

test('TOOL-02 decision 41 the draft: shape checked, empty parts need confirmation; Markdown export (golden)', () => {
  assert.equal(processBugDraft({ title: 'x' }).ok, false);
  const d = processBugDraft({ title: 'Saving an opportunity shows a server error', expected: { text: '', needsConfirmation: false }, actual: { text: 'A "We hit a snag." toast appears.', needsConfirmation: false }, severity: { value: 'Major', reason: 'Core flow fails.' } });
  assert.equal(d.ok, true);
  assert.deepEqual(d.draft.expected, { text: 'Needs confirmation.', needsConfirmation: true });
  assert.match(d.warnings[0], /left the expected result empty/);
  const facts = bugFacts(BUG_REC, { from: 2, to: 8, shotIds: ['e4'], errorIds: ['e6'], browser: 'Chrome 131', loginIds: ['l1'], objectName: 'Opportunity', date: new Date(2026, 11, 5, 9, 30) });
  const md = bugReportMarkdown({ id: 'bug-1', createdAt: Date.UTC(2026, 11, 5, 9, 30), model: 'openai/gpt-oss-120b', facts, draft: d.draft, description: 'Save fails with an error toast.', reviewed: true });
  golden('bug-report.md', md);
  assert.match(md, /## Expected result\n\nNeeds confirmation\. \(needs confirmation\)/);
});

test('TOOL-02 TOOL-01 prompts (golden): facts fixed and screenshots by name only; records only, never Apex', () => {
  const facts = bugFacts(BUG_REC, { from: 2, to: 8, shotIds: ['e4'], errorIds: ['e6'], browser: 'Chrome 131', loginIds: ['l1'], objectName: 'Opportunity', date: new Date(2026, 11, 5, 9, 30) });
  const bug = buildBugReportPrompt({ description: 'Save fails.', facts, context: { objectApiName: 'Opportunity', pageType: 'new-record' } });
  golden('prompt-bugreport.system.txt', bug.system);
  golden('prompt-bugreport.user.txt', bug.user);
  assert.match(bug.user, /Screenshot after step 4: tracewright-bug-opportunity-20261205-0930-step-04\.jpg \(the image is not available to you\)/);
  assert.doesNotMatch(bug.user, /data:image|base64/);
  const data = buildDataSetupPrompt({ objectBlocks: ['### Account (Account): 1 of 1 fields\n- Account Name (Name, string 255): required on create'], steps: '1. Enter "Acme" in textbox "Account Name"', cases: [{ id: 'TC-001', title: 'Create', preconditions: ['Account exists'], dataSetup: [], testData: ['Name: Acme'] }], context: { orgType: 'Sandbox', objectApiName: 'Opportunity' } });
  golden('prompt-datasetup.system.txt', data.system);
  golden('prompt-datasetup.user.txt', data.user);
  assert.match(data.system, /Never write Apex, SOQL, file contents or record ids\./);
});

// ------------------------------------------------------------------ EXP-02 owner decision 44

import { testCasesToCsv } from '../shared/exporters/csv.js';
import { rtmToCsv } from '../shared/exporters/rtm.js';
import { parseCsv } from '../shared/data-file.js';
import { importLabel, importWarning, importArtifact } from '../shared/exporters/tm-profiles.js';

test('EXP-02 decision 44 importer files keep exact values (= + - @, quotes, commas, line breaks); human exports stay guarded', () => {
  const values = ['=SUM(A1)', '+1 day', '-5 discount', '@mention', 'He said "yes"', 'Acme, Inc.', 'Line one\nLine two'];
  const cases = values.map((v, i) => ({ id: `TC-00${i + 1}`, title: v, module: 'M', sfObject: 'Opportunity', type: 'Functional', priority: 'High', tags: [], acceptanceCriteria: ['AC-1'], userContext: '', preconditions: [], dataSetup: [], testData: [v], steps: [{ step: 1, action: v, expected: v }], expectedResult: v, automationCandidate: { value: false, reason: '' } }));
  for (const p of PRESETS) {
    const csv = profileToCsv(cases, p, {});
    const rows = parseCsv(csv);
    const header = rows[0];
    const titleCol = header.findIndex((h, i) => p.columns[i].source === 'title');
    const actionCol = header.findIndex((h, i) => p.columns[i].source === 'stepAction' || p.columns[i].source === 'stepsAll');
    const titles = rows.slice(1).map((r) => r[titleCol]).filter(Boolean);
    assert.deepEqual(titles, values, `${p.name}: titles round-trip exactly`);
    const actions = rows.slice(1).map((r) => r[actionCol]).filter(Boolean).map((a) => a.replace(/^1\. /, ''));
    assert.deepEqual(actions, values, `${p.name}: step text round-trips exactly`);
    assert.ok(!csv.includes("\"'"), `${p.name}: no spreadsheet prefix`);
  }
  // Human-oriented exports keep the formula guard (decision 35).
  assert.match(testCasesToCsv(cases), /"'=SUM\(A1\)"/);
  assert.match(rtmToCsv([{ id: 'AC-1', text: '-5 discount' }], cases), /"'-5 discount"/);
  const xray = PRESETS[0];
  assert.equal(importLabel(xray), 'Xray import data');
  assert.match(importWarning(xray), /not a spreadsheet-safe export.*Opening and resaving it in a spreadsheet application may alter values or evaluate formula-like cells/);
  assert.equal(importArtifact(xray), 'xray-cloud-import');
  assert.match(mappingGuide(xray, { file: 'x.csv', count: 1 }), /Xray import data, not spreadsheet-safe \(owner decision 44\)/);
});

// ------------------------------------------------------------------ TOOL-01 owner decision 45

import { dataSetupExecution, apexOrgGuard } from '../shared/data-tree.js';

test('TOOL-01 decision 45 execution: never on Production (even allowlisted) or an unclassified org; no bypass', () => {
  assert.deepEqual(dataSetupExecution({ orgType: 'Sandbox' }), { executable: true, refusal: '' });
  assert.equal(dataSetupExecution({ orgType: 'Scratch' }).executable, true);
  const prod = dataSetupExecution({ orgType: 'Production', overridden: true });
  assert.equal(prod.executable, false);
  assert.match(prod.refusal, /is Production \(its host is allowlisted for recording\)\. Owner decision 45: data setup is never executed on Production, even when the host is allowlisted\./);
  for (const t of ['Not Salesforce', '', undefined]) {
    const x = dataSetupExecution({ orgType: t });
    assert.equal(x.executable, false);
    assert.match(x.refusal, /could not be identified as non-Production/);
  }
  assert.equal(dataSetupExecution(null).executable, false);
  assert.equal(dataSetupExecution({ orgType: 'Production' }, { executableOrgTypes: ['Production'] }).executable, false, 'not even a config override');
});

test('TOOL-01 decision 45 artifacts: every Apex file checks the org; refused output is labeled, review only, no commands', () => {
  const out = validateDataSetup(ANSWER, { objects: OBJECTS, corpus: CORPUS, caseIds: ['TC-001'], alias: 'TWALIAS1' });
  const guard = apexOrgGuard({ allowedOrganizationTypes: ['Developer Edition'] });
  assert.equal(guard[1], 'Organization twOrg = [SELECT IsSandbox, OrganizationType FROM Organization LIMIT 1];');
  assert.match(guard[2], /^System\.assert\(twOrg\.IsSandbox \|\| new Set<String>\{'Developer Edition'\}\.contains\(twOrg\.OrganizationType\), 'Tracewright data setup refused/);
  for (const executable of [true, false]) {
    const { files, commands } = buildDataArtifacts(out.records, { alias: 'TWALIAS1', executable, refusal: "The recording's org is Production.", generatedFor: { host: 'acme.my.salesforce.com', orgType: 'Production', at: '2026-12-05T00:00:00.000Z' } });
    const get = (p) => files.find((f) => f.path === p).content;
    for (const apex of ['setup.apex', 'cleanup.apex']) {
      const text = get(apex);
      assert.ok(text.indexOf(guard[2]) > 0, `${apex} checks the org`);
      const firstDml = text.search(/\n(insert|delete) /);
      assert.ok(text.indexOf(guard[2]) < firstDml, `${apex}: the check runs before any insert or delete`);
    }
    const readme = get('README.txt');
    if (executable) {
      assert.match(readme, /RUN COMMANDS/);
      assert.match(readme, /Mandatory before a tree import \(owner decision 47\): the tree file cannot check the org itself and is not Production-safe on its own/);
      assert.match(readme, /Check the org first: sf data query --query "SELECT IsSandbox, OrganizationType FROM Organization"/);
      assert.equal(commands.length, 4);
    } else {
      assert.deepEqual(commands, []);
      assert.doesNotMatch(readme, /RUN COMMANDS|sf data import tree|sf apex run/);
      assert.match(readme, /NOT EXECUTABLE THROUGH TRACEWRIGHT\n- The recording's org is Production\./);
      assert.match(readme, /GENERATED FOR: acme\.my\.salesforce\.com \(Production\), 2026-12-05T00:00:00\.000Z\. Executable through Tracewright: no/);
      assert.match(get('setup.apex'), /^\/\/ NOT EXECUTABLE THROUGH TRACEWRIGHT: The recording's org is Production\. For review only/);
      assert.doesNotMatch(get('setup.apex'), /\/\/ Run: sf apex run/);
    }
  }
  // Without an explicit `executable: true`, the files are refused (safe default).
  assert.deepEqual(buildDataArtifacts(out.records, { alias: 'X' }).commands, []);
});
