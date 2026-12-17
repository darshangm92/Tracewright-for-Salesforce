// Owner decisions 100 and 104: the IDs of records the recorded journey created never reach a model, the recording and the
// local checks keep them, and a reference written as a value is reported like a hardcoded ID.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordRefs, withoutCreatedIds, sendableText, exposedRecordIds, resolveRecordRefs, idSuffix } from '../shared/record-refs.js';
import { recordIdEvidence, findRecordIds, findRecordRefs, recordIdLines } from '../shared/record-ids.js';
import { processAutomation } from '../shared/automation.js';
import { groundCases } from '../shared/case-grounding.js';
import { executionReadiness } from '../shared/execution-readiness.js';
import { buildGenerationRequest } from '../background/generate-input.js';
import { buildAutomationRequest } from '../background/automate-input.js';
import { buildReviewRequest, buildRegenerateRequest } from '../background/quality-input.js';
import { buildFixRequest, fixInOldTerms, usesNewReference } from '../background/fix-input.js';
import { buildBugRequest } from '../background/bug-input.js';
import { buildDataSetupRequest } from '../background/datasetup-input.js';
import { defaultSettings } from '../shared/settings.js';
import { sfConfig } from '../shared/dual.js';
import { loadCases, runCase } from '../tools/eval/run.mjs';
import * as grounding from '../shared/grounding.js';

const ID = '006Hn00000XyZ12IAB';
const REF = '<NEW_OPPORTUNITY_ID_1>';
const CREATING = ['assert-check', 'date-pick', 'new-opportunity', 'related-list-new', 'validation-error'];
const byId = (id) => structuredClone(loadCases([id])[0]);
const opp = [{ id: ID, object: 'Opportunity' }];
const tc = (over = {}) => ({ id: 'TC-001', title: 'Open the record', preconditions: [`The record /lightning/r/Opportunity/${ID}/view exists`], dataSetup: [], testData: [`Id = ${ID}`], steps: [{ step: 1, action: `Navigate to "/lightning/r/Opportunity/${ID}/view"`, expected: `The page of ${ID.slice(0, 15)} opens` }], expectedResult: `The URL contains ${ID}`, ...over });
const META = [{ object: { name: 'Opportunity', label: 'Opportunity' }, fields: [{ name: 'Name', label: 'Opportunity Name', type: 'string', createable: true }], selected: [] }];

/** Every request the extension can send about a recording, as the final text. */
function everyRequest(recording, { cases = [tc()], createdRecords } = {}) {
  const s = defaultSettings();
  s.generation.maxCases = 5;
  const gen = buildGenerationRequest(s, recording, { metadata: META });
  const results = { id: 'r', recordingId: recording.id, testCases: cases, maskMap: gen.maskMap, context: gen.context, options: gen.options, rtm: { criteria: [] }, createdRecords: createdRecords || gen.createdRecords };
  const auto = buildAutomationRequest(s, recording, results, cases.map((c) => c.id));
  const run = { framework: 'playwright', language: 'TypeScript', createdRecords: auto.recordIds.created, maskMap: [], files: [{ name: 'a.spec.ts', path: 'a.spec.ts', content: `await page.goto('/lightning/r/Opportunity/${ID}/view'); await page.locator('#x').click();` }], locators: [] };
  const loc = { id: 'L1', strategy: 'css', value: '#x', intent: `Open ${ID}`, usedIn: ['a.spec.ts'] };
  const last = recording.events.length;
  const reqs = {
    testcases: gen,
    automation: auto,
    review: buildReviewRequest(s, results, recording, s.model, META),
    reviewWithoutRecording: buildReviewRequest(s, results, null, s.model, META),
    regenerate: buildRegenerateRequest(s, results, recording, cases[0].id, `Use ${ID}`, {}),
    regenerateWithoutRecording: buildRegenerateRequest(s, results, null, cases[0].id, '', {}),
    fix: buildFixRequest(s, run, loc, { text: 'No match' }, { url: `/lightning/r/Opportunity/${ID}/view`, elements: [] }),
    bug: buildBugRequest(s, recording, { from: 1, to: last, description: `Record ${ID} is wrong` }),
    datasetup: buildDataSetupRequest(s, recording, results, META),
  };
  return Object.fromEntries(Object.entries(reqs).map(([k, r]) => [k, `${r.system}\n${r.user}`]));
}

test('decision 100: no request of any kind holds the ID of a created record, for all five benchmark journeys that create one', () => {
  for (const id of CREATING) {
    const c = byId(id);
    const before = JSON.stringify(c.recording);
    assert.ok(before.includes(ID), id);
    for (const [kind, text] of Object.entries(everyRequest(c.recording))) {
      assert.ok(!/006hn00000xyz12/i.test(text), `${id} ${kind}`);
      assert.deepEqual(exposedRecordIds(text, recordRefs(opp)), [], `${id} ${kind}`);
      assert.ok(text.includes(REF), `${id} ${kind}: the reference is there`);
      assert.equal(text.split('## Records created while recording').length, 2, `${id} ${kind}: explained once`);
    }
    assert.equal(JSON.stringify(c.recording), before, `${id}: the recording is not changed`);
  }
});

test('decision 100: the object, the route and the navigation stay, and the note is the only added text', () => {
  const c = byId('date-pick');
  const s = defaultSettings();
  const { user } = buildGenerationRequest(s, c.recording, {});
  assert.match(user, new RegExp(`^\\d+\\. Navigate to /lightning/r/Opportunity/${REF}/view$`, 'm'));
  assert.match(user, new RegExp(`^- Record id: ${REF} \\(prefix 006\\)$`, 'm'));
  const raw = structuredClone(c.recording);
  const plain = resolveRecordRefs(user.slice(user.indexOf('## Salesforce context')), recordRefs(opp));
  // The same recording, its record opened and not created: nothing is replaced, and the rest of the message is equal.
  raw.events = raw.events.map((e) => (e.type === 'click' ? { ...e, target: { ...e.target, role: 'link' } } : e));
  const kept = buildGenerationRequest(s, raw, {}).user;
  assert.ok(kept.includes(ID) && !kept.includes('NEW_OPPORTUNITY'));
  assert.equal(plain.split('\n').filter((l) => !/Click/.test(l)).join('\n'), kept.split('\n').filter((l) => !/Click/.test(l)).join('\n'));
});

test('decision 100: the CPQ quote that existed before, and recordings that create nothing, are sent as they were', () => {
  for (const id of ['cpq-line-editor', 'tab-switch', 'upload']) {
    const c = byId(id);
    const { user, createdRecords } = buildGenerationRequest(defaultSettings(), c.recording, {});
    assert.deepEqual(createdRecords, []);
    assert.doesNotMatch(user, /<NEW_|Records created while recording/, id);
    if (id === 'cpq-line-editor') assert.ok(user.includes('/apex/sb?id=a0x000000000001AAA'));
  }
});

test('decision 100: a record of unknown origin keeps its ID, next to a created one', () => {
  const c = byId('date-pick');
  const other = '001Hn00000AbCdEIAV';
  c.recording.snapshots.at(-1).links = [{ text: 'Acme', href: `/lightning/r/Account/${other}/view` }];
  const org = 'http://localhost:4310';
  c.recording.events.unshift({ ...c.recording.events[0], type: 'navigate', url: `${org}/lightning/r/Account/${other}/view` });
  const { user } = buildGenerationRequest(defaultSettings(), c.recording, {});
  assert.ok(user.includes(`/lightning/r/Account/${other}/view`));
  assert.ok(!user.includes(ID) && user.includes(REF));
});

const ORG = 'https://acme--dev.sandbox.lightning.force.com';
const nav = (url, fromUrl) => ({ type: 'navigate', url, ...(fromUrl ? { fromUrl } : {}) });
const save = (url) => ({ type: 'click', url, target: { role: 'button', tag: 'button', accessibleName: 'Save' } });
const rec = (o, id, rest = '/view') => `${ORG}/lightning/r/${o}/${id}${rest}`;
const create = (o, id, query = '') => { const at = `${ORG}/lightning/o/${o}/new${query}`; return [nav(at), save(at), nav(rec(o, id), at)]; };

test('decision 100: several new records of one object, a child of a new parent, and repeated mentions keep their names', () => {
  const [a, b, q, acc] = ['006Hn00000AAAaaIAB', '006Hn00000BBBbbIAB', '0Q0Hn00000CCCccIAB', '001Hn00000AbCdEIAV'];
  const parent = btoa(JSON.stringify({ type: 'standard__recordPage', attributes: { recordId: a } }));
  const events = [nav(rec('Account', acc)), ...create('Opportunity', a), ...create('Quote', q, `?inContextOfRef=1.${parent}&ws=${encodeURIComponent(`/lightning/r/Opportunity/${a}/view`)}`), ...create('Opportunity', b), nav(rec('Opportunity', a), rec('Opportunity', b))];
  const ids = recordIdEvidence(events, sfConfig);
  assert.deepEqual(ids.existing.map((x) => x.id), [acc]);
  const refs = recordRefs(ids.created);
  assert.deepEqual(refs.map((r) => [r.placeholder, r.id]), [['<NEW_OPPORTUNITY_ID_1>', a], ['<NEW_QUOTE_ID_1>', q], ['<NEW_OPPORTUNITY_ID_2>', b]]);
  const text = events.filter((e) => e.type === 'navigate').map((e) => e.url).join('\n');
  const out = withoutCreatedIds(text, refs);
  assert.deepEqual(exposedRecordIds(text, refs).sort(), [q, a, b].sort(), 'the check sees IDs in encoded links too');
  assert.deepEqual(exposedRecordIds(out, refs), []);
  assert.ok(out.includes(`/lightning/r/Account/${acc}/view`));
  assert.ok(out.includes('/lightning/o/Quote/new?inContextOfRef=1.<NEW_OPPORTUNITY_ID_1>&ws=%2Flightning%2Fr%2FOpportunity%2F<NEW_OPPORTUNITY_ID_1>%2Fview'), 'the child still says whose child it is');
  assert.equal(out.split('<NEW_OPPORTUNITY_ID_1>').length - 1, 4);
  assert.equal(out.split('<NEW_OPPORTUNITY_ID_2>').length - 1, 1);
  // An encoded link about another record is left as it is.
  const foreign = `x=1.${btoa(JSON.stringify({ attributes: { recordId: acc } }))}`;
  assert.equal(withoutCreatedIds(foreign, refs), foreign);
});

test('decision 100: the 15 and 18 character forms are one record; unrelated identifiers are not touched', () => {
  assert.equal(idSuffix('001D000000IqhSL'), 'IAZ'); // Salesforce's checksum, worked out by hand: LSHQI DL SLhqI
  const core = '001D000000IqhSL';
  for (const recorded of [core, `${core}IAZ`]) {
    const refs = recordRefs([{ id: recorded, object: 'Account' }]);
    assert.equal(withoutCreatedIds(`${core} ${core}IAZ /${core}/ id=${core}IAZ&x %2F${core}IAZ%2F ${core.toLowerCase()}iaz`, refs), '<NEW_ACCOUNT_ID_1> <NEW_ACCOUNT_ID_1> /<NEW_ACCOUNT_ID_1>/ id=<NEW_ACCOUNT_ID_1>&x %2F<NEW_ACCOUNT_ID_1>%2F <NEW_ACCOUNT_ID_1>');
    // Letter case tells two 15 character IDs apart; these are other records or no IDs at all.
    const others = '001D000000IqhSl 001D000000IqhSM 001D000000IqhSMIAZ abcdefghijklmno SBQQ__Quantity__c 12/15/2026 a0x000000000001AAA';
    assert.equal(withoutCreatedIds(others, refs), others);
  }
  assert.deepEqual(recordRefs([{ id: core, object: 'Account' }], [{ id: `${core}IAZ`, object: 'Account' }]).length, 1);
  assert.equal(recordRefs([{ id: core, object: 'SBQQ__Quote__c' }])[0].placeholder, '<NEW_SBQQ__QUOTE__C_ID_1>');
  assert.equal(recordRefs([{ id: core, object: '' }])[0].placeholder, '<NEW_RECORD_ID_1>');
  for (const same of ['no id here', '', null]) assert.equal(sendableText(same, recordRefs(opp)), same);
});

const script = (url) => ({ framework: 'playwright', language: 'Python', files: [{ path: 'tests/test_a.py', role: 'spec', content: `def test_tc_001(page):\n    # ${REF} is created by this test\n    page.goto("${url}")\n` }], locators: [], gaps: [] });
const process = (url) => {
  const c = byId('date-pick');
  const s = defaultSettings();
  s.automation = { ...s.automation, framework: 'playwright', language: 'Python' };
  const a = buildAutomationRequest(s, c.recording, { id: 'r', recordingId: c.recording.id, testCases: [tc()], maskMap: [] }, ['TC-001']);
  return { framework: 'playwright', language: 'Python', ...processAutomation(script(url), { framework: 'playwright', language: 'Python', caseIds: ['TC-001'], grounding: a.grounding, recordIds: a.recordIds }) };
};

test('decision 104: a reference written as a value blocks the script like the ID does, and is grounded no better', () => {
  const withId = process(`/lightning/r/Opportunity/${ID}/view`);
  const withRef = process(`/lightning/r/Opportunity/${REF}/view`);
  const [x, y] = [withId, withRef].map((r) => r.files[0].recordIds);
  assert.deepEqual(y.map((r) => [r.id, r.line, r.use, r.reference]), [[REF, x[0].line, 'navigation', true]], 'the comment is no finding');
  assert.equal(x[0].id, ID);
  assert.equal(x[0].reference, undefined);
  const verdicts = (r) => r.grounding.items.map((i) => [i.kind, i.verdict]);
  assert.deepEqual(verdicts(withRef), verdicts(withId));
  assert.match(recordIdLines(withRef.files)[0], /is only a name for the ID of the Opportunity record created while recording, not a value\. The script cannot run with it\./);
  const ready = executionReadiness(withRef);
  assert.equal(ready.overall, 'blocked');
  assert.ok(withRef.files[0].content.includes(REF), 'the code is not changed');
});

test('decision 104: references are found in the spellings a model may use; the independent ID check does not depend on them', () => {
  const at = (s, l = 'TypeScript', role) => findRecordRefs(s, l, recordRefs(opp), role).map((r) => [r.id, r.line]);
  assert.deepEqual(at(`page.goto('/r/Opportunity/%3CNEW_OPPORTUNITY_ID_1%3E/view');\npage.goto('/r/Opportunity/NEW_OPPORTUNITY_ID_1/view');\nconst a = '<NEW_QUOTE_ID_7>';`), [[REF, 1], [REF, 2], ['<NEW_QUOTE_ID_7>', 3]]);
  assert.deepEqual(at(`// ${REF}\nconst id = process.env.NEW_OPPORTUNITY_ID;\nconst r = /\\/Opportunity\\/\\w{15,18}\\/view/;`), []);
  assert.deepEqual(at(`caseId,id\nTC-001,${REF}\n`, '', 'data'), [[REF, 2]]);
  assert.equal(findRecordIds(`page.goto('/r/${ID}')`, 'TypeScript', opp).length, 1);
  assert.equal(findRecordIds(`page.goto('/r/${REF}')`, 'TypeScript', opp).length, 0);
});

test('decision 104: the case hints are the same for a case with the ID and for one with the reference', () => {
  const c = byId('date-pick');
  const hints = (id) => groundCases([tc({ steps: [{ step: 1, action: `Open "${id}" and click "Nowhere"`, expected: `"/lightning/r/Opportunity/${id}/view" opens` }] })], c.recording, [], []);
  assert.deepEqual(hints(REF), hints(ID));
  assert.deepEqual(hints(REF)[0].names, ['Nowhere']);
});

test('decision 104: the evaluation counts a reference like the ID in the forbidden pattern and shows what was sent', async () => {
  const c = byId('date-pick');
  const cases = JSON.stringify({ summary: '', testCases: [1, 2, 3, 4, 5].map((n) => ({ id: `TC-00${n}`, title: `Case ${n}`, module: 'm', sfObject: 'Opportunity', type: 'Functional', priority: 'High', tags: [], acceptanceCriteria: [], userContext: '', preconditions: [], dataSetup: [], testData: [], steps: [{ step: 1, action: 'Open', expected: 'Opens' }], expectedResult: 'ok', automationCandidate: { value: true, reason: 'r' } })) });
  const run = (url) => runCase(c, { live: false }, async ({ task }) => ({ text: task === 'testcases' ? cases : JSON.stringify(script(url)), truncated: false, usage: {} }), grounding);
  const [withId, withRef] = [await run(`/lightning/r/Opportunity/${ID}/view`), await run(`/lightning/r/Opportunity/${REF}/view`)];
  const forbidden = (r) => [r.automation.forbidden.filter((f) => f.where === 'code').map((f) => f.id), r.integrity.forbiddenSource.counts];
  assert.deepEqual(forbidden(withRef)[0], forbidden(withId)[0]);
  assert.equal(withRef.integrity.forbiddenSource.counts.raw, withId.integrity.forbiddenSource.counts.raw);
  assert.ok(forbidden(withId)[0].includes('new-record-id'));
  assert.equal(withRef.integrity.recordIds.length, 1);
  assert.deepEqual(withRef.exposure, { requests: 2, createdIdsSent: 0, existing: 0, existingKept: 0 });
});

test('decision 100 Fix with AI: old code with the ID is found again; a fix never brings a reference into the code', () => {
  const refs = recordRefs(opp);
  const loc = { id: 'L1', strategy: 'css', value: '#x', usedIn: ['a.spec.ts'] };
  const run = (content) => ({ files: [{ name: 'a.spec.ts', path: 'a.spec.ts', content }] });
  const line = (id, sel) => `await page.locator('[data-id="${id}"] ${sel}').click();`;
  const fix = (oldCode, newCode) => ({ oldCode, newCode, locator: { strategy: 'css', value: '#y' }, reason: '' });
  // The script holds the ID, the model names the reference: the replacement fits the script, and no ID is added.
  const back = fixInOldTerms(fix(line(REF, '#x'), line(REF, '#y')), run(line(ID, '#x')), loc, refs);
  assert.deepEqual([back.oldCode, back.newCode], [line(ID, '#x'), line(ID, '#y')]);
  // The script holds the reference itself: the answer already fits.
  assert.equal(fixInOldTerms(fix(line(REF, '#x'), line(REF, '#y')), run(line(REF, '#x')), loc, refs).oldCode, line(REF, '#x'));
  // No created record: the answer is handed on as it is.
  assert.equal(fixInOldTerms(fix('a', 'b'), run('a'), loc, []).newCode, 'b');
  assert.equal(usesNewReference(fix(line(REF, '#x'), line(REF, '#y')), loc, refs), false);
  assert.equal(usesNewReference(fix("page.locator('#x')", line(REF, '#y')), loc, refs), true);
  assert.equal(usesNewReference({ ...fix('a', 'b'), locator: { strategy: 'css', value: `[href*="${REF}"]` } }, loc, refs), true);
});
