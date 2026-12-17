// EVAL-01 / owner decision 84 (2): forbidden-pattern and gap diagnostics. Hand-written answers, no live model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { forbiddenContext, gapsNotCopied, overEscapedLocators, diagnose } from '../../tools/eval/diagnose.mjs';
import { isDoubleEscaped, readableText } from '../../shared/escaping.js';
import { answerShape, scoreForbidden } from '../../tools/eval/score.js';

const PATH = [{ id: 'invented-path', pattern: '[A-Za-z]:\\\\|/Users/|/home/|/tmp/' }];
const twice = (s) => JSON.stringify(s).slice(1, -1);
const SOURCE = ['using System;', 'class A', '{', '  // note', '  const string P = @"C:\\fakepath\\quote.pdf";', '  int x;', '}'].join('\n');

test('decision 84: a file escaped twice is read line by line; a "\\n" inside a normal file is left alone', () => {
  assert.equal(isDoubleEscaped(twice(SOURCE)), true);
  assert.equal(readableText(twice(SOURCE)), SOURCE);
  const normal = 'a\nb\nc\nd("\\n\\n\\n\\n\\n\\n")\n';
  assert.equal(isDoubleEscaped(normal), false);
  assert.equal(readableText(normal), normal);
});

test('decision 84: the matched text, its context and its real line are shown, escaped twice or not', () => {
  for (const content of [SOURCE, twice(SOURCE)]) {
    const [hit, ...more] = forbiddenContext([{ path: 'A.cs', content }], PATH);
    assert.equal(more.length, 0);
    assert.deepEqual([hit.line, hit.match, hit.escapeArtifact, hit.doubleEscaped], [5, 'C:\\', false, content !== SOURCE]);
    assert.match(hit.context, /fakepath\\quote\.pdf/);
  }
});

test('decision 84: a match that only the escaping makes is marked, and the score is not changed', () => {
  const content = twice('def a():\n  if x:\n    pass\n  else:\n    pass\n');
  const [hit] = forbiddenContext([{ path: 'a.py', content }], [{ id: 'p', pattern: 'e:\\\\' }]);
  assert.equal(hit.escapeArtifact, true);
  assert.equal(scoreForbidden([{ name: 'a.py', content }], [{ id: 'p', pattern: 'e:\\\\' }]).length, 1, 'the frozen scorer still counts it');
});

test('decision 84: context is bounded and holds no key or email address', () => {
  const [hit] = forbiddenContext([{ path: 'a', content: `${'x'.repeat(500)} jane@acme.com gsk_abcdefgh12345 /tmp/a ${'y'.repeat(500)}` }], PATH);
  assert.ok(hit.context.length <= 130);
  assert.doesNotMatch(hit.context, /jane@|gsk_a/);
});

test('decision 84: a GAP counts as copied only word for word; a paraphrase is listed', () => {
  const user = '## Recorded steps (1)\n1. Upload 1 file (quote.pdf 2 KB) in input "Attachment"\n   GAP: File to upload not recorded (quote.pdf): only names and sizes are captured. Provide a test file path.\n\n## End';
  const gap = 'File to upload not recorded (quote.pdf): only names and sizes are captured. Provide a test file path.';
  assert.deepEqual(gapsNotCopied([`Step 1: ${gap}`], user), []);
  assert.deepEqual(gapsNotCopied(['File path for attachment not provided; need a real file path for upload.'], user), [gap]);
});

test('decision 84: escaped quotes in a locator or its frame are listed', () => {
  assert.deepEqual(overEscapedLocators([{ id: 'L1', value: 'iframe[name=\\"a\\"]' }, { id: 'L2', value: 'button', framePath: [{ selector: 'iframe[name=\\"a\\"]' }] }, { id: 'L3', value: 'iframe[name="a"]' }]), ['L1', 'L2']);
});

test('decision 84: an answer that cannot be told apart is not diagnosed instead of guessed', () => {
  const text = JSON.stringify({ framework: 'selenium', language: 'C#', files: [], locators: [], gaps: [] });
  const r = { cases: [{ id: 'upload', framework: 'selenium', language: 'C#', automation: { shape: answerShape(text), gaps: { missing: [] } } }] };
  const a = { task: 'automation', text };
  assert.match(diagnose(r, { answers: { x: a, y: a } }, [{ id: 'upload' }])[0].problem, /2 answers/);
});
