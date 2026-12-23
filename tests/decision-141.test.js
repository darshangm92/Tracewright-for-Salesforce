// SEC-02 REC-05 owner decision 141 (F1): an assert on a masked grid value keeps <MASKED> as its expected value through the
// worker's validation, for the checked-state type too, and its step text never states a state or a value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertUi } from '../shared/dual.js';

const target = { role: 'checkbox', accessibleName: '', tag: 'input', candidates: [] };

test('SEC-02 REC-05 decision 141 a masked checked-state assert keeps <MASKED> (not turned into "true")', () => {
  const e = assertUi.normalizeAssert({ type: 'assert', assertType: 'checked', expected: '<MASKED>', masked: true, target });
  assert.equal(e.expected, '<MASKED>');
  assert.equal(e.masked, true);
  assert.equal(assertUi.describeAssert('checked', e.expected, 'checkbox'), 'Check checkbox state is "<MASKED>"');
});

test('SEC-02 REC-05 decision 141 an unmasked checked-state assert is as before ("true"/"false"; anything else is "true")', () => {
  const norm = (expected, masked = false) => assertUi.normalizeAssert({ type: 'assert', assertType: 'checked', expected, masked, target }).expected;
  assert.equal(norm('false'), 'false');
  assert.equal(norm('true'), 'true');
  assert.equal(norm('yes'), 'true');
  // <MASKED> without the masked flag is not a masked assert: validated as before.
  assert.equal(norm('<MASKED>'), 'true');
  assert.equal(assertUi.describeAssert('checked', 'false', 'checkbox'), 'Check checkbox is not checked');
  assert.equal(assertUi.describeAssert('checked', 'true', 'checkbox'), 'Check checkbox is checked');
});

test('SEC-02 REC-05 decision 141 masked text and value asserts pass validation unchanged', () => {
  for (const t of ['textEquals', 'textContains', 'valueEquals']) {
    const e = assertUi.normalizeAssert({ type: 'assert', assertType: t, expected: '<MASKED>', masked: true, target });
    assert.deepEqual([e.expected, e.masked], ['<MASKED>', true], t);
  }
});
