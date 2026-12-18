// AUTO-08 / owner decision 129: total and visible matches stay apart; a locator that finds one visible element among
// several is told apart from a unique one and never reads as an unconditional pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, mergeFrameResults, visibilityNote } from '../shared/verify-check.js';
import { mergeVerification, executionReadiness } from '../shared/execution-readiness.js';
import { verifier, sfConfig } from '../shared/dual.js';

const NEW = 'https://x.lightning.force.com/lightning/o/Opportunity/new';
const exp = { pages: ['new-record:Opportunity'], dialog: null, source: 'locator' };
const r = (total, visible, extra = {}) => ({ id: 'L1', total, visible, status: verifier.classify(total, visible), text: verifier.countText(total, visible), ...extra });

test('AUTO-08 decision 129 judge: one match of one is unique; one visible of three passes only with a visibility filter', () => {
  const one = judge(r(1, 1), exp, NEW, sfConfig);
  assert.deepEqual([one.status, one.ok, one.confirmed, one.uniqueness, one.text], ['pass', true, true, 'unique', 'Exactly one visible match: 1 visible']);
  const filtered = judge(r(3, 1), exp, NEW, sfConfig);
  assert.deepEqual([filtered.status, filtered.ok, filtered.confirmed, filtered.uniqueness], ['pass', true, true, 'visibleOnly']);
  assert.equal(filtered.text, 'One visible match, only with a visibility filter: 3 matches, 1 visible');
  assert.doesNotMatch(filtered.text, /^Exactly one/);
  // Total and visible stay apart in the verdict.
  assert.deepEqual([filtered.total, filtered.visible], [3, 1]);
  // Unknown page: still unresolved, and still says the filter is needed.
  const unknown = judge(r(3, 1), { pages: null, dialog: null, source: 'unknown' }, NEW, sfConfig);
  assert.equal(unknown.uniqueness, 'visibleOnly');
  assert.match(unknown.text, /^Unresolved, page not checked: 3 matches, 1 visible/);
  for (const [t, v] of [[0, 0], [2, 0], [2, 2]]) assert.equal(judge(r(t, v), exp, NEW, sfConfig).uniqueness, null, `${t}/${v}`);
});

test('AUTO-08 decision 129 visibilityNote: what a script needs, per framework, without first(), last() or positions', () => {
  const filtered = judge(r(3, 1, { sizeless: 1 }), exp, NEW, sfConfig);
  const note = visibilityNote(filtered);
  assert.match(note, /3 elements match, 1 of them visible/);
  assert.match(note, /strict mode/);
  assert.match(note, /\.filter\(\{ visible: true \}\)/);
  assert.match(note, /Selenium/);
  assert.doesNotMatch(note, /first\(|last\(|nth|\[\d+\]/);
  assert.equal(visibilityNote(judge(r(1, 1), exp, NEW, sfConfig)), '');
  assert.equal(visibilityNote(undefined), '');
  // Sizeless matches and component hosts are named when the verifier found them.
  assert.match(visibilityNote(judge(r(1, 0, { sizeless: 1 }), exp, NEW, sfConfig)), /no width or no height/);
  assert.match(visibilityNote(judge(r(1, 0, { hosts: 1 }), exp, NEW, sfConfig)), /component around the control/);
  // Visible matches behind an open dialog.
  assert.match(visibilityNote(judge(r(2, 2, { inActiveDialog: 1 }), exp, NEW, sfConfig)), /1 of the 2 visible matches is in the open dialog/);
});

test('AUTO-08 decision 129 frames: counts add up, the verdict is taken from the sums', () => {
  const m = mergeFrameResults([{ results: [r(2, 1, { sizeless: 1 })] }, { results: [r(1, 0, { hosts: 1 })] }]);
  assert.deepEqual([m.L1.total, m.L1.visible, m.L1.status, m.L1.sizeless, m.L1.hosts], [3, 1, 'pass', 1, 1]);
  assert.equal(judge(m.L1, { pages: null, dialog: null, source: 'framed' }, NEW, sfConfig).uniqueness, 'visibleOnly');
});

test('AUTO-08 decision 98 decision 129 execution readiness keeps which locators passed only with a visibility filter', () => {
  const checked = { at: 1, results: { L1: judge(r(1, 1), exp, NEW, sfConfig), L2: judge(r(3, 1), exp, NEW, sfConfig) } };
  const v = mergeVerification(undefined, checked);
  assert.deepEqual([v.results.L1.visibleOnly, v.results.L2.visibleOnly], [undefined, true]);
  const run = { locators: [{ id: 'L1' }, { id: 'L2' }], verification: v, files: [] };
  const stage = executionReadiness(run).stages.find((s) => s.id === 'locators');
  assert.equal(stage.status, 'accepted');
  assert.equal(stage.detail, 'all 2 locators matched one visible element on their recorded page; 1 of them only with a visibility filter');
});
