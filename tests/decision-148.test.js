// GRD-02 owner decision 148 (assessment items 7 and 2): role words are compared without case and with the Playwright
// for .NET `AriaRole.` prefix, the origin of a recorded URL is known, and a record reference inside a URL is reported
// once, as the reference finding. Synthetic code; the recordings are the EVAL-01 benchmark recordings.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { groundLocator, groundUrls } from '../shared/grounding.js';
import { processAutomation } from '../shared/automation.js';
import { executionReadiness } from '../shared/execution-readiness.js';
import { recordingFromJson } from '../shared/recording-io.js';
import { defaultSettings } from '../shared/settings.js';
import { buildAutomationRequest } from '../background/automate-input.js';

function recording(id) {
  const r = recordingFromJson(fs.readFileSync(new URL(`./eval/cases/${id}/recording.json`, import.meta.url), 'utf8'));
  assert.ok(r.ok, r.error);
  return r.recording;
}

const CASE = { id: 'TC-001', title: 'Edit the name', type: 'Functional', priority: 'High', steps: [{ step: 1, action: 'Edit it', expected: 'Saved' }], expectedResult: 'Saved' };

/** The automation request the extension builds for the validation-error journey (it creates one Opportunity). */
function request(framework, language) {
  const s = defaultSettings();
  s.automation = { ...s.automation, framework, language };
  return buildAutomationRequest(s, recording('validation-error'), { id: 'r1', testCases: [CASE], maskMap: [] }, ['TC-001']);
}

const CS = request('playwright', 'C#');
const role = (value, name) => groundLocator({ id: 'L1', strategy: 'role', value, name, steps: [5], framePath: [], shadowPath: [], usedIn: ['Tests/OpportunityTests.cs'] }, CS.grounding);
const urls = (content, path = 'Tests/OpportunityTests.cs') => groundUrls([{ path, content }], CS.grounding).map((u) => u.value);
const strip = ({ value: _v, ...rest }) => rest;

// ------------------------------------------------------------------ item 7: role words

test('GRD-02 decision 148: button, Button, BUTTON and AriaRole.Button with a recorded name give the same verdict', () => {
  const lower = role('button', 'Save');
  assert.equal(lower.verdict, 'grounded');
  for (const v of ['Button', 'BUTTON', 'AriaRole.Button']) {
    const r = role(v, 'Save');
    assert.deepEqual(strip(r), strip(lower), v);
    assert.equal(r.value, v, 'the item keeps the role word as the answer wrote it');
  }
  // The same for a role the recording does not hold at that step but whose name is recorded (derived).
  const derived = role('link', 'Save');
  for (const v of ['Link', 'AriaRole.Link']) assert.deepEqual(strip(role(v, 'Save')), strip(derived), v);
});

test('GRD-02 decision 148: an unrecorded name stays ungrounded, and the name is never compared without case', () => {
  for (const v of ['button', 'Button', 'AriaRole.Button']) {
    const r = role(v, 'Button');
    assert.equal(r.verdict, 'ungrounded', v);
    assert.match(r.reason, /"Button"/);
  }
  assert.equal(role('Button', 'save').verdict, 'ungrounded', 'name "save" is not the recorded "Save"');
  assert.equal(role('AriaRole.Buttons', 'Save').verdict, 'ungrounded', 'not a role word');
  assert.equal(role('AriaRole.', 'Save').verdict, 'ungrounded');
});

// ------------------------------------------------------------------ item 7: recorded origin

test('GRD-02 decision 148: a base URL that is the origin of a recorded URL is not reported', () => {
  assert.deepEqual(urls('var baseUrl = "http://localhost:4310";'), []);
  assert.deepEqual(urls('var baseUrl = "http://localhost:4310/";'), []);
  assert.deepEqual(urls('BASE_URL = "http://localhost:4310"', 'tests/conftest.py'), []);
});

test('GRD-02 decision 148: another host, port or scheme, and an unrecorded path on the recorded origin, are still reported', () => {
  assert.deepEqual(urls('var baseUrl = "http://localhost:4311";'), ['http://localhost:4311']);
  assert.deepEqual(urls('var baseUrl = "https://localhost:4310";'), ['https://localhost:4310']);
  assert.deepEqual(urls('var baseUrl = "http://example.test";'), ['http://example.test']);
  assert.deepEqual(urls('await Page.GotoAsync("http://localhost:4310/lightning/o/Account/list");'), ['http://localhost:4310/lightning/o/Account/list']);
});

test('GRD-02 decision 148: a recorded path joined to a variable behaves as before', () => {
  assert.deepEqual(urls('await Page.GotoAsync(baseUrl + "/lightning/o/Opportunity/new");'), []);
  assert.deepEqual(urls('await Page.GotoAsync($"{BaseUrl}/lightning/o/Opportunity/list");'), []);
  assert.deepEqual(urls('await Page.GotoAsync(baseUrl + "/lightning/o/Account/new");'), ['/lightning/o/Account/new']);
  assert.deepEqual(urls('await Page.GotoAsync($"{BaseUrl}/lightning/o/Case/new");'), ['/lightning/o/Case/new']);
});

// ------------------------------------------------------------------ item 2: a reference inside a URL

const file = (line) => ({ path: 'Tests/OpportunityTests.cs', role: 'spec', content: `using Microsoft.Playwright;\n\npublic class OpportunityTests\n{\n    public async Task TC_001_EditName()\n    {\n        ${line}\n    }\n}\n` });
const processed = (line) => ({
  framework: 'playwright',
  language: 'C#',
  ...processAutomation({ files: [file(line)], locators: [], gaps: [] }, { framework: 'playwright', language: 'C#', caseIds: ['TC-001'], grounding: CS.grounding, recordIds: CS.recordIds }),
});
const findings = (r) => [
  ...r.grounding.items.filter((i) => i.kind === 'url' && i.verdict === 'ungrounded').map((i) => `url ${i.value}`),
  ...r.files.flatMap((f) => (f.recordIds || []).map((x) => `${x.reference ? 'reference' : 'id'} ${x.id}`)),
];

test('GRD-02 decision 148: the D100 validation-error line gives exactly one finding, the reference, and stays blocked', () => {
  const r = processed('await Page.GotoAsync("http://localhost:4310/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view");');
  assert.deepEqual(findings(r), ['reference <NEW_OPPORTUNITY_ID_1>']);
  assert.equal(executionReadiness(r).overall, 'blocked');
});

test('GRD-02 decision 148: the same reference on a base URL, or in another spelling, is one finding too', () => {
  for (const line of [
    'await Page.GotoAsync($"{BaseUrl}/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view");',
    'await Page.GotoAsync(baseUrl + "/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view");',
    'await Page.GotoAsync("http://localhost:4310/lightning/r/Opportunity/%3CNEW_OPPORTUNITY_ID_1%3E/view");',
  ]) {
    const r = processed(line);
    assert.deepEqual(findings(r), ['reference <NEW_OPPORTUNITY_ID_1>'], line);
    assert.equal(executionReadiness(r).overall, 'blocked', line);
  }
});

test('GRD-02 decision 148: a reference the request never gave is one finding; the rest of its URL is still checked', () => {
  assert.deepEqual(findings(processed('await Page.GotoAsync("http://localhost:4310/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_2>/view");')), ['reference <NEW_OPPORTUNITY_ID_2>']);
  assert.deepEqual(findings(processed('await Page.GotoAsync($"{BaseUrl}/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_2>/view");')), ['reference <NEW_OPPORTUNITY_ID_2>']);
  const other = processed('await Page.GotoAsync("http://localhost:4311/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view");');
  assert.deepEqual(findings(other), ['url http://localhost:4311/lightning/r/Opportunity/<NEW_OPPORTUNITY_ID_1>/view', 'reference <NEW_OPPORTUNITY_ID_1>'], 'another host is its own fault');
  const path = processed('await Page.GotoAsync("http://localhost:4310/lightning/r/Account/<NEW_OPPORTUNITY_ID_1>/view");');
  assert.equal(findings(path).length, 2, 'a path that no recorded URL has is its own fault');
});
