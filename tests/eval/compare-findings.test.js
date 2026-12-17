// EVAL-01 / owner decision 83: eval:compare lists the individual benchmark findings of two results.
import test from 'node:test';
import assert from 'node:assert/strict';
import { caseFindings, compareFindings } from '../../tools/eval/compare.mjs';

const auto = (o = {}) => ({ json: { validFirst: true }, ungrounded: [], locatorReport: { problems: [] }, forbidden: [], gaps: { missing: [], falseGaps: [] }, codeIssues: { total: 0, byFile: {}, byCheck: {} }, missingCases: [], ...o });
const c = (id, o) => ({ id, generation: { json: { validFirst: true } }, automation: auto(o) });
const loc = (id, value) => ({ id, kind: 'locator', value, reason: 'r' });

test('decision 83: gone, new and shared findings per case; locator ids and line numbers do not matter', () => {
  const hit = (line) => ({ id: 'new-record-id', where: 'code', file: 'a.py', line, text: 'page.goto("x")' });
  const a = { cases: [c('one', { ungrounded: [loc('L1', '#a'), loc('L2', '#b'), loc('L3', '#b')], forbidden: [hit(4)] })] };
  const b = { cases: [c('one', { ungrounded: [loc('L9', '#b'), loc('L2', '#c')], forbidden: [hit(90)] }), c('two')] };
  assert.deepEqual(compareFindings(a, b), [
    { id: 'one', gone: ['ungrounded #a: r', 'ungrounded #b: r'], added: ['ungrounded #c: r'], same: ['ungrounded #b: r', 'forbidden new-record-id in code: page.goto("x")'] },
    { id: 'two', gone: ['case missing'], added: [], same: [] },
  ]);
});

test('decision 83: every kind of finding is listed, errors included', () => {
  const x = c('one', {
    json: { validFirst: false }, ungrounded: [{ ...loc('', 'http://x'), kind: 'url' }],
    locatorReport: { problems: [{ index: 1, recovered: false, errors: ['$.strategy: bad'] }] },
    gaps: { missing: ['step 3'], falseGaps: ['no Save'] }, codeIssues: { byCheck: { sleep: 2 } }, missingCases: ['TC-002'],
  });
  assert.deepEqual(caseFindings(x), [
    'first automation answer is not valid JSON', 'ungrounded URL http://x: r', 'malformed locator (dropped): $.strategy: bad',
    'required gap not reported: step 3', 'false gap: no Save', 'code check sleep: 2', 'case without a test: TC-002',
  ]);
  assert.deepEqual(caseFindings({ id: 'two', error: 'timeout', errorKind: 'infrastructure' }), ['infrastructure: timeout']);
});
