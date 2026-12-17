// Owner decision 86: a browser's fake file path reaches no model, the file name stays, external files are named, and a
// file path in generated code is flagged. Deterministic: says nothing about how a live model behaves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hasFakePath, withoutFakePaths } from '../shared/fake-path.js';
import { buildGenerationRequest } from '../background/generate-input.js';
import { buildAutomationRequest } from '../background/automate-input.js';
import { buildReviewRequest, buildRegenerateRequest } from '../background/quality-input.js';
import { buildFixRequest } from '../background/fix-input.js';
import { buildBugRequest } from '../background/bug-input.js';
import { buildDataSetupRequest } from '../background/datasetup-input.js';
import { codeIssues } from '../shared/automation.js';
import { defaultSettings } from '../shared/settings.js';
import { loadCases } from '../tools/eval/run.mjs';

const FAKE = 'C:\\fakepath\\quote.pdf';
const CASE = { id: 'TC-001', title: 'Upload', type: 'Functional', priority: 'High', steps: [{ step: 1, action: 'Upload', expected: FAKE }], preconditions: [], testData: [`Attachment = ${FAKE}`], dataSetup: [`File ${FAKE}`], acceptanceCriteria: [], expectedResult: 'Done' };

/** The upload benchmark recording, with the fake path also in an assertion on the file input. */
function recording() {
  const rec = structuredClone(loadCases(['upload'])[0].recording);
  const up = rec.events.find((e) => e.type === 'upload');
  rec.events.push({ ...structuredClone(up), id: 'assert-1', type: 'assert', assertType: 'valueEquals', expected: FAKE, files: undefined });
  return rec;
}
const results = (rec) => ({ id: 'r', testCases: [CASE], maskMap: [], recordingId: rec.id, context: null, options: defaultSettings().generation });

test('decision 86: the fake path is removed in every spelling; real text and the file name stay', () => {
  assert.equal(withoutFakePaths(FAKE), 'quote.pdf');
  assert.equal(withoutFakePaths(JSON.stringify({ value: FAKE })), '{"value":"quote.pdf"}');
  assert.equal(withoutFakePaths('c:/FakePath/a b.docx and D:\\real\\x.txt'), 'a b.docx and D:\\real\\x.txt');
  assert.equal(withoutFakePaths(null), null);
  assert.deepEqual([hasFakePath(FAKE), hasFakePath(FAKE), hasFakePath('quote.pdf')], [true, true, false]);
});

test('decision 86: no prompt of any job holds the fake path, and the file name is still there', () => {
  const rec = recording();
  const s = defaultSettings();
  const res = results(rec);
  const run = { framework: 'playwright', language: 'TypeScript', files: [{ name: 'a.spec.ts', path: 'a', content: "page.locator('#att')" }], maskMap: [] };
  const loc = { id: 'L1', intent: 'File', strategy: 'css', value: '#att', usedIn: ['a'] };
  const field = { name: 'Name', label: 'Name', type: 'string', length: 120, nillable: false, createable: true, updateable: true, defaultedOnCreate: false, calculated: false, picklistValues: [], referenceTo: [] };
  const meta = { object: { name: 'Opportunity', label: 'Opportunity' }, fields: [field], selected: ['Name'] };
  const prompts = {
    testcases: buildGenerationRequest(s, rec, {}),
    regenerate: buildRegenerateRequest(s, res, rec, 'TC-001', 'shorter'),
    review: buildReviewRequest(s, res, rec, 'm', []),
    automation: buildAutomationRequest(s, rec, res, ['TC-001']),
    fix: buildFixRequest(s, run, loc, { text: 'No match' }, { nearby: [{ tag: 'input', value: FAKE }] }),
    bugreport: buildBugRequest(s, rec, { from: 1, to: rec.events.length, description: `Upload of ${FAKE} failed` }),
    datasetup: buildDataSetupRequest(s, rec, res, [meta]),
  };
  for (const [job, p] of Object.entries(prompts)) {
    assert.doesNotMatch(`${p.system}\n${p.user}`, /fakepath/i, job);
    assert.match(p.user, /quote\.pdf/, job);
  }
});

test('decision 86: Fix with AI keeps the code lines exactly as they are', () => {
  const line = `await page.locator('#att').setInputFiles('${FAKE}');`;
  const run = { framework: 'playwright', language: 'TypeScript', files: [{ name: 'a.spec.ts', path: 'a', content: line }], maskMap: [] };
  const p = buildFixRequest(defaultSettings(), run, { id: 'L1', strategy: 'css', value: '#att', usedIn: ['a'] }, { text: 'No match' }, { nearby: [] });
  assert.ok(p.user.includes(line));
});

test('decision 86: external files are listed with a numbered variable, only when the recording has an upload', () => {
  const s = defaultSettings();
  const rec = recording();
  rec.events.find((e) => e.type === 'upload').files = [{ name: 'quote.pdf', size: 2048 }, { name: 'jane@acme.com.txt', size: 5 }];
  for (const [framework, language] of [['playwright', 'TypeScript'], ['selenium', 'C#']]) {
    s.automation.framework = framework;
    s.automation.language = language;
    const p = buildAutomationRequest(s, rec, results(rec), ['TC-001']);
    assert.match(p.user, /## External files[^\n]*\n- quote\.pdf \(2 KB\), step 5: path from the environment variable UPLOAD_FILE_1\.\n- [^\n]*step 5: [^\n]*UPLOAD_FILE_2\./);
    assert.doesNotMatch(p.user, /jane@acme/, 'the name is masked like any value');
    assert.match(p.system, /Never write a file path in code, not even as a placeholder\./);
    assert.doesNotMatch(p.system, /constant marked TODO/);
    assert.match(p.user, /Assert that the value ends with the file name/);
  }
  const none = loadCases(['date-pick'])[0].recording;
  const p = buildAutomationRequest(s, none, results(none), ['TC-001']);
  assert.doesNotMatch(`${p.system}${p.user}`, /External files|UPLOAD_FILE/);
});

test('decision 86: a literal file path in generated code is flagged; a variable, a URL and a comment are not', () => {
  const at = (content) => codeIssues([{ name: 'a', content }]).filter((i) => i.check === 'filepath').length;
  for (const c of ['string p = @"C:\\path\\to\\quote.pdf";', "const p = '/home/me/a.pdf';", "p = 'path/to/a.pdf'", 'String p = "/tmp/a.pdf";']) assert.equal(at(c), 1, c);
  for (const c of ["const p = process.env.UPLOAD_FILE_1;", "goto('https://x.example/home/a')", "goto('/lightning/o/Opportunity/new')", "expect(t).toBe('a: b')", '// "C:\\a"']) assert.equal(at(c), 0, c);
});
