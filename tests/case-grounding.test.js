// GRD-03 Names in manual test cases that nothing recorded shows: hints on the case card and for the AI review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { groundCases, quotedTexts, caseHintText } from '../shared/case-grounding.js';
import { groundCases as fromGrounding } from '../shared/grounding.js';
import { buildReviewPrompt } from '../background/prompts/review.js';
import { buildReviewRequest } from '../background/quality-input.js';
import { defaultSettings } from '../shared/settings.js';
import { golden } from './helpers.js';

const REC = {
  id: 'rec-1',
  events: [
    { type: 'navigate', url: 'https://x.lightning.force.com/lightning/o/Opportunity/new' },
    { type: 'change', value: 'Acme', target: { role: 'textbox', accessibleName: 'Opportunity Name', label: 'Opportunity Name' } },
    { type: 'click', target: { role: 'button', accessibleName: 'Save', candidates: [{ strategy: 'role', name: 'Save' }] } },
    { type: 'observe', kind: 'toast', text: 'Opportunity "Acme" was created.' },
    { type: 'observe', kind: 'fieldError', field: 'Close Date', text: 'Complete this field.' },
    { type: 'gridEdit', column: 'Quantity', rowLabel: 'Widget', target: null },
  ],
  snapshots: [{ url: 'u', fields: [{ label: 'Stage', apiName: 'StageName' }], buttons: ['Clone'], links: [{ text: 'Related' }], context: { pathStages: ['Qualification'] } }],
};
const META = [{ object: { name: 'Opportunity', label: 'Opportunity' }, fields: [{ name: 'LeadSource', label: 'Lead Source', picklistValues: [{ value: 'Web', label: 'Web' }] }] }];
const CRIT = [{ id: 'AC-1', text: 'The Discount Approval banner is shown above 20 %' }];
const tc = (steps, over = {}) => ({ id: 'TC-001', title: 't', type: 'Functional', priority: 'High', steps: steps.map((s, i) => ({ step: i + 1, action: s[0] || s, expected: Array.isArray(s) ? s[1] : '' })), expectedResult: 'x', ...over });
const names = (steps, over, meta = META, crit = CRIT) => (groundCases([tc(steps, over)], REC, meta, crit)[0] || { names: [] }).names;

test('GRD-03 names from targets, snapshots, metadata, messages and criteria are known', () => {
  assert.deepEqual(names([
    ['Click "Save"', 'Toast "Opportunity "Acme" was created." appears'], ['Enter "Acme" in "Opportunity Name"', ''], ['Click "Clone"', 'Tab "Related" opens'],
    ['Set "Lead Source" to "Web"', 'The "Stage" path shows "Qualification"'], ['Edit "Quantity" of line "Widget"', ''], ['Leave "Close Date" empty', 'Error "Complete this field." appears'],
    ['Check the "Discount Approval" banner', ''], ['Click “save”', ''], ['Click "* Opportunity Name:"', ''],
  ]), []);
  assert.equal(fromGrounding, groundCases, 'the evaluation reads the same function');
});

test('GRD-03 a name nothing shows is a hint, once, as the case writes it; the source decides', () => {
  assert.deepEqual(names([['Click "Submit for Approval"', 'The "Submit for Approval" dialog opens'], ['Click "Sav"', '']]), ['Submit for Approval', 'Sav']);
  assert.deepEqual(names([['Open "Lead Source"', '']], {}, []), ['Lead Source'], 'without the metadata');
  assert.deepEqual(names([['Check the "Discount Approval" banner', '']], {}, META, []), ['Discount Approval'], 'without the criteria');
  assert.equal(caseHintText({ id: 'TC-001', names: ['Edit', 'Description'] }), '2 names not seen in the recording or metadata: "Edit", "Description"');
  assert.equal(caseHintText({ id: 'TC-001', names: ['Edit'] }), '1 name not seen in the recording or metadata: "Edit"');
});

test('GRD-03 messages: the record\'s name may differ, the message may not', () => {
  assert.deepEqual(names([['Click "Save"', 'Toast "Opportunity \\"Another deal\\" was created." appears']]), []);
  assert.deepEqual(names([['Click "Save"', 'Toast "Opportunity "Acme" was saved." appears'], ['Type a long text', 'An error "Maximum length exceeded" is shown']]), ['Opportunity "Acme" was saved.', 'Maximum length exceeded']);
});

test('GRD-03 typed values, paths, keys, dates and masked values are not names', () => {
  assert.deepEqual(names([
    ['Enter "New deal" in "Opportunity Name"', '"Opportunity Name" contains "New deal"'], ['Navigate to "/lightning/o/Opportunity/new"', 'The URL contains "/view"'],
    ['Press "Enter"', ''], ['Enter "12/15/2026" in "Close Date"', '"Close Date" = "12/15/2026"'], ['Enter "<EMAIL_1>" in "Opportunity Name"', ''],
    ['Edit "Quantity" to "abc"', 'The field contains the entered text "xyz value"'],
  ], { testData: ['Note = xyz value'] }), []);
  assert.deepEqual(names([['Enter "abc" in "Region Code"', '']], { testData: ['Region Code = abc'] }), ['Region Code'], 'the field named in the test data is still a name');
});

test('GRD-03 quotes: nested, escaped, curly, unpaired', () => {
  const q = (s) => quotedTexts(s).map((x) => x.text);
  assert.deepEqual(q('Toast "Opportunity "Mock Opp" was created." appears'), ['Opportunity "Mock Opp" was created.']);
  assert.deepEqual(q('Toast "Opportunity \\"A\\" was created."'), ['Opportunity "A" was created.']);
  assert.deepEqual(q('Click “Save” and "Cancel", then ("Close")'), ['Save', 'Cancel', 'Close']);
  assert.deepEqual(q('A 5" pipe and "Save"'), ['Save']);
  assert.deepEqual(q(undefined), []);
});

test('GRD-03 no recording to compare with: no hints, instead of a hint for every name', () => {
  assert.deepEqual(groundCases([tc([['Click "X"', '']])], null, META, CRIT), []);
  assert.deepEqual(groundCases([tc([['Click "X"', '']])], { events: [], snapshots: [] }), []);
  assert.deepEqual(groundCases([], REC), []);
});

test('GRD-03 the review message gets one block, only when there are hints (snapshot)', () => {
  const input = { cases: [tc([['Click "Submit for Approval"', '']])], events: REC.events.slice(1, 3), context: null };
  const without = buildReviewPrompt(input);
  const block = '## Names not seen in the recording or metadata\nFound by comparing texts. They are hints, not errors: judge each one under grounding.\n- TC-001: "Submit for Approval"\n\n';
  const withHints = buildReviewPrompt({ ...input, hints: [{ id: 'TC-001', names: ['Submit for Approval'] }] });
  assert.equal(withHints.system, without.system, 'the system message never changes');
  assert.equal(withHints.user.replace(block, ''), without.user);
  assert.notEqual(withHints.user, without.user);
  assert.deepEqual(buildReviewPrompt({ ...input, hints: [] }), without);
  golden('prompt-review-hints.user.txt', withHints.user);
});

test('GRD-03 the review request compares with the run\'s own recording and sends masked names only', () => {
  const s = defaultSettings();
  const results = { recordingId: 'rec-1', testCases: [tc([['Click "jane.doe@example.com inbox"', '']])], maskMap: [], rtm: { criteria: [] } };
  const r = buildReviewRequest(s, results, { ...REC, startedAt: 1 }, 'm', []);
  assert.match(r.user, /## Names not seen in the recording or metadata\n.*\n- TC-001: "<EMAIL_1> inbox"/);
  assert.doesNotMatch(r.user, /jane\.doe/);
  assert.doesNotMatch(buildReviewRequest(s, results, { ...REC, id: 'other' }, 'm', []).user, /Names not seen/);
});
