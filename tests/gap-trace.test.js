// Owner decision 92: a gap of the recording keeps its meaning, its step and its TODO in any wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { traceGaps, reportsGap, stepsNamed, parseRecordingGap } from '../shared/gap-trace.js';
import { processAutomation } from '../shared/automation.js';
import { SCRIPT_EVIDENCE_RULES } from '../background/prompts/persona.js';
import { buildAutomationRequest } from '../background/automate-input.js';
import { defaultSettings } from '../shared/settings.js';
import { loadCases } from '../tools/eval/run.mjs';

const UPLOAD = 'Step 5 (input "Attachment"): File to upload not recorded (quote.pdf): only names and sizes are captured. Provide a test file path.';
const NOTE = 'Step 10 (textbox "Private Note"): The element is inside a closed shadow root (c-secret-note). Playwright cannot reach it.';

test('decision 92: a gap is recognized in any truthful wording', () => {
  // Sentences of the four archived live runs, and the form the prompt now asks for.
  for (const s of ['TODO: Provide the absolute path to quote.pdf via environment variable QUOTE_PDF_PATH', 'File path for attachment not provided; need a real file path for upload.', 'Step 5: the path of the file for "Attachment" is missing; set UPLOAD_FILE_1 to a test file.', UPLOAD]) assert.ok(reportsGap(s, UPLOAD), s);
  for (const s of ['Private Note field is inside a closed shadow root and cannot be accessed.', 'The element is inside a closed shadow root (c-secret-note). Playwright cannot reach it.', 'Steps 10 and 11: Private Note has no reachable locator; ask the developers for an open shadow root.']) assert.ok(reportsGap(s, NOTE), s);
});

test('decision 92: another gap, another file, a bare step number or a denial does not count', () => {
  for (const s of ['Missing file path for newquote.pdf: provide UPLOAD_FILE_2.', 'Step 5: the toast text was not recorded.', 'Locator for the "Edit" icon is not recorded.', 'The attachment path is not needed.', 'No gap: quote.pdf is available on the test machine.']) assert.ok(!reportsGap(s, UPLOAD), s);
  assert.ok(!reportsGap('No recorded locator for Stage field on record view.', NOTE));
});

test('decision 92: steps are read from singular, lists and ranges', () => {
  assert.deepEqual(stepsNamed('Step 5 fails; steps 10 and 11, then Steps 2-4.'), [5, 10, 11, 2, 3, 4]);
  assert.deepEqual(parseRecordingGap(UPLOAD).names, ['Attachment', 'quote.pdf']);
  const t = traceGaps([UPLOAD, NOTE], ['Step 5: no path for quote.pdf, provide a file.'], ['Private Note is in a closed shadow root.']);
  assert.deepEqual(t.map((x) => [x.step, !!x.reportedAs, x.namesStep, x.todo]), [[5, true, true, false], [10, false, false, true]]);
});

const answer = (gaps, code) => processAutomation({ framework: 'selenium', language: 'C#', files: [{ path: 'tests/A.cs', role: 'spec', content: code || 'class A { void TC_001() { } }\n' }], locators: [], gaps }, { framework: 'selenium', language: 'C#', caseIds: ['TC-001'], recordingGaps: [UPLOAD] });

test('decision 92: a gap the answer leaves out becomes a TODO with the recording\'s own sentence; nothing is invented', () => {
  const lost = answer([]);
  assert.ok(lost.files[0].content.includes(`// TODO: ${UPLOAD}\n`));
  assert.deepEqual(lost.gaps, [], 'the model\'s gaps stay the model\'s');
  assert.deepEqual(lost.gapTrace.map((t) => [t.step, t.reportedAs, t.todo]), [[5, null, false]]);
  // Reported in other words: the model's sentence is the TODO, the recording's is not repeated.
  const told = answer(['Step 5: provide a path for quote.pdf.']);
  assert.ok(told.files[0].content.includes('// TODO: Step 5: provide a path for quote.pdf.'));
  assert.ok(!told.files[0].content.includes('only names and sizes'));
  const inCode = answer([], '// TODO: set the path of quote.pdf for the upload\nclass A { void TC_001() { } }\n');
  assert.ok(!inCode.files[0].content.includes('only names and sizes'));
});

test('decision 104: the accepted D93 GAP rule is back, word for word, and the other six rules are unchanged', () => {
  const now = readFileSync(new URL('./golden/prompt-automation-playwright-ts.system.txt', import.meta.url), 'utf8');
  assert.ok(now.includes('- Copy every GAP of the input word for word into "gaps", each with its TODO comment.\n'));
  assert.doesNotMatch(now, /in your own words/);
  const line = SCRIPT_EVIDENCE_RULES.find((r) => /every GAP/.test(r));
  // Revision 2's other six rules, unchanged and in order.
  assert.deepEqual(SCRIPT_EVIDENCE_RULES.filter((r) => r !== line), [
    '- A recorded example value is not automatically reusable test data.',
    '- Never hardcode a Salesforce record ID for a record created during the test. Capture generated identifiers at run time from evidence the application shows.',
    '- Never invent a file path, credential, record identifier, configuration value or missing test data.',
    '- Use only the locator strategies listed in the output shape.',
    '- Never invent an iframe or shadow root selector to reach an element.',
    '- When evidence is insufficient, name the missing evidence in "gaps" instead of guessing.',
  ]);
});

test('decision 92: a gap that can end up in the code is masked like the message', () => {
  const c = structuredClone(loadCases(['upload'])[0]);
  c.recording.events.find((e) => e.type === 'upload').files = [{ name: 'jane.doe@example.com.pdf', size: 3 }];
  const r = buildAutomationRequest(defaultSettings(), c.recording, { id: 'r', testCases: [{ id: 'TC-001', title: 'x', steps: [], expectedResult: '' }], maskMap: [], recordingId: c.recording.id }, ['TC-001']);
  assert.match(r.gapEvidence[0], /<EMAIL_1>/);
  assert.doesNotMatch(r.gapEvidence.join(), /jane\.doe/);
  assert.ok(r.maskMap.some((m) => m.placeholder === '<EMAIL_1>'));
});
