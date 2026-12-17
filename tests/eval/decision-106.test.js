// Owner decision 106: `name: null` is removed from XPath locators too, and nothing else is loosened. The two XPath entries
// are copied from the archived D100 answer for the upload journey.
import test from 'node:test';
import assert from 'node:assert/strict';
import { processAutomation, normalizeLocator } from '../../shared/automation.js';
import { validate, AUTOMATION_LOCATOR_SCHEMA } from '../../shared/schema.js';
import { sfConfig } from '../../shared/dual.js';
import { defaultSettings } from '../../shared/settings.js';
import { buildAutomationRequest } from '../../background/automate-input.js';
import { loadCases } from '../../tools/eval/run.mjs';
import { rawAnswer, artifactCounts } from '../../tools/eval/integrity.js';

const FILE = { path: 'tests/InteractionsTests.cs', role: 'spec', content: 'public class InteractionsTests { public void tc_001() { By.XPath("//a"); } }\n' };
const CHANGE_OWNER = { id: 'L2', intent: 'Change Owner menu item', strategy: 'xpath', value: "//button[normalize-space(.)='Change Owner']", name: null, framePath: [], shadowPath: [], usedIn: ['tests/InteractionsTests.cs'], steps: [3] };
const OPPORTUNITIES = { id: 'L5', intent: 'Opportunities link', strategy: 'xpath', value: "//a[normalize-space(.)='Opportunities']", name: null, framePath: [], shadowPath: [], usedIn: ['tests/InteractionsTests.cs'], steps: [] };

/** The evidence of the upload benchmark recording, as the extension builds it for a request. */
function uploadEvidence() {
  const [c] = loadCases(['upload']);
  const settings = defaultSettings();
  settings.automation.framework = 'selenium';
  settings.automation.language = 'C#';
  const results = { id: 'r', testCases: [{ id: 'TC-001', title: 'Change the owner', steps: [{ action: 'Click Change Owner', expected: 'A message' }] }], maskMap: [], recordingId: c.recording.id, context: {} };
  return buildAutomationRequest(settings, c.recording, results, ['TC-001']).grounding;
}

const run = (locators, over = {}) => processAutomation({ files: [FILE], locators }, { framework: 'selenium', language: 'C#', caseIds: ['TC-001'], ...over });
const counts = (r) => { const x = r.locatorReport; return [x.generated, x.accepted, x.malformed, x.recovered, x.dropped]; };

test('decision 106: both D100 upload XPath locators are kept; only the null name goes', () => {
  for (const raw of [CHANGE_OWNER, OPPORTUNITIES]) {
    const { name, ...rest } = raw;
    assert.equal(name, null);
    assert.deepEqual(normalizeLocator(raw), rest, 'strategy, value, id, steps, intent and usedIn are unchanged');
    assert.equal(raw.name, null, 'the input is not changed');
    assert.deepEqual(validate(normalizeLocator(raw), AUTOMATION_LOCATOR_SCHEMA), []);
  }
  const r = run([CHANGE_OWNER, OPPORTUNITIES]);
  assert.deepEqual(r.locators.map((l) => [l.id, l.strategy, l.value, l.steps]), [['L2', 'xpath', CHANGE_OWNER.value, [3]], ['L5', 'xpath', OPPORTUNITIES.value, []]]);
  assert.deepEqual(counts(r), [2, 2, 2, 2, 0], 'still counted as malformed, reported as recovered');
  assert.deepEqual(r.locatorReport.problems.map((p) => [p.id, p.errors, p.recovered]), [['L2', ['$.name: expected string, got null'], true], ['L5', ['$.name: expected string, got null'], true]]);
  assert.ok(!r.warnings.some((w) => /did not match the format/.test(w)));
});

test('decision 106: recovery says nothing about grounding or the citation; both are judged on the recording', () => {
  const evidence = uploadEvidence();
  const r = run([CHANGE_OWNER, { ...CHANGE_OWNER, id: 'L9', steps: [2] }, { ...CHANGE_OWNER, id: 'L10', value: "//button[normalize-space(.)='Not Recorded']" }], { grounding: evidence, sfConfig });
  const [own, wrongStep, invented] = r.grounding.items;
  assert.deepEqual([own.verdict, own.matchedSteps.includes(3), own.citation], ['grounded', true, 'ok']);
  assert.deepEqual([wrongStep.verdict, wrongStep.citation], ['grounded', 'incorrect']);
  assert.deepEqual([invented.verdict, invented.citation], ['ungrounded', null], 'a recovered locator is not grounded for being recovered');
  assert.equal(r.grounding.total, 3, 'and it counts in the official metric');
});

test('decision 106: valid CSS and XPath locators are untouched, an empty optional name included', () => {
  for (const ok of [
    { id: 'A', strategy: 'css', value: '#att' },
    { id: 'B', strategy: 'xpath', value: '//a' },
    { id: 'C', strategy: 'css', value: '#att', name: '' },
    { id: 'D', strategy: 'xpath', value: '//a', name: 'Opportunities' },
  ]) {
    assert.equal(normalizeLocator(ok), ok, 'the same object');
    assert.deepEqual(counts(run([ok])), [1, 1, 0, 0, 0]);
  }
});

test('decision 106: every other fault still rejects the locator', () => {
  const x = (over) => ({ id: 'L1', strategy: 'xpath', value: '//a', name: null, ...over });
  const without = (key) => { const l = x(); delete l[key]; return l; };
  for (const [what, loc] of [
    ['empty XPath value', x({ value: '' })],
    ['empty CSS value', x({ strategy: 'css', value: '' })],
    ['blank XPath value', x({ value: '  ' })],
    ['unsupported strategy', x({ strategy: 'id' })],
    ['the format\'s own list of choices', x({ strategy: 'css | role | text', value: '<missing locator>' })],
    ['strategy in another letter case', x({ strategy: 'XPath' })],
    ['value of another type', x({ value: 7 })],
    ['value null', x({ value: null })],
    ['name of another type', x({ name: 7 })],
    ['name a list', x({ name: [] })],
    ['intent null', x({ intent: null })],
    ['frame path of another type', x({ framePath: 'iframe' })],
    ['value missing', without('value')],
    ['strategy missing', without('strategy')],
    ['role with a null name', x({ strategy: 'role', value: 'button' })],
    ['role with a name of another type', x({ strategy: 'role', value: 'button', name: 7 })],
    ['text with a null name', x({ strategy: 'text', value: 'Save' })],
    ['null name, null value and null intent', x({ value: null, intent: null })],
    ['null name, unsupported strategy and empty value', x({ strategy: 'link', value: '' })],
  ]) {
    const r = run([{ id: 'OK', strategy: 'css', value: '#att' }, loc]);
    assert.deepEqual(counts(r), [2, 1, 1, 0, 1], what);
    assert.deepEqual(r.locators.map((l) => l.id), ['OK'], what);
    assert.ok(r.locatorReport.problems[0].errors.length, `${what}: the fault is named`);
  }
  // The schema itself is unchanged: an empty value without a null name is accepted as before, and never grounded.
  const empty = run([{ id: 'E', strategy: 'xpath', value: '', steps: [3] }], { grounding: uploadEvidence() });
  assert.deepEqual([counts(empty), empty.grounding.items[0].verdict], [[1, 1, 0, 0, 0], 'ungrounded']);
});

test('decision 106: several faults in one locator are all reported; removing the null name does not hide the rest', () => {
  const r = run([{ id: 'L1', strategy: 'xpath', value: 7, name: null, intent: null }]);
  assert.deepEqual(r.locatorReport.problems[0].errors.map((e) => e.split(':')[0]).sort(), ['$.intent', '$.name', '$.value']);
  assert.equal(r.locatorReport.problems[0].recovered, false);
});

test('decision 106: the evaluation counts the same locators as the extension', () => {
  const answer = { files: [FILE], locators: [CHANGE_OWNER, OPPORTUNITIES, { ...OPPORTUNITIES, id: 'L6', value: '' }] };
  const r = run(answer.locators);
  const c = artifactCounts(rawAnswer(JSON.stringify(answer)), r, ['TC-001']).locators;
  assert.deepEqual(c, { generated: 3, accepted: 2, rejected: 1, recovered: 2 });
});
