// Owner decision 82: locator normalization, HTTP 413 diagnostics, and re-scoring from the checkpoint. The decision 82
// URL tests are in tests/grounding.test.js. No test calls a provider or waits for real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../../tools/eval/run.mjs';
import { mockAnswer } from '../../tools/eval/mock-answers.js';
import { sanitizeProviderText, classifySizeError, sizeErrorDiagnostics } from '../../tools/eval/diagnostics.js';
import { processAutomation, normalizeLocator, mergeRuns } from '../../shared/automation.js';
import { startMockGroq } from '../../e2e/mock-groq.mjs';

const KEY = 'gsk_mock_key_for_tests_0001';
const MODEL = 'openai/gpt-oss-120b';
const FILE = { path: 'src/test/java/OpportunityTests.java', role: 'spec', content: 'class OpportunityTests { @Test void tc001() {} }\n' };
const noSleep = { sleep: async () => {} };

/** Run `main` in a temporary folder with the key set (or not) and stderr captured. */
async function inDir(fn, key = KEY) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-eval-82-'));
  const saved = process.env.TW_EVAL_GROQ_KEY;
  if (key) process.env.TW_EVAL_GROQ_KEY = key; else delete process.env.TW_EVAL_GROQ_KEY;
  const write = process.stderr.write;
  process.stderr.write = () => true;
  const args = (cases, extra = []) => ['--live', '--provider', 'groq', '--model', MODEL, '--cases', cases, '--out', path.join(dir, 'r.json'), '--checkpoint', path.join(dir, 'cp.json'), '--quiet', ...extra];
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
  try { await fn({ dir, args, read }); } finally {
    process.stderr.write = write;
    if (saved === undefined) delete process.env.TW_EVAL_GROQ_KEY; else process.env.TW_EVAL_GROQ_KEY = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ (1) normalization

test('GRD-02 decision 82 normalizeLocator: only `name: null` on a css locator (decision 106: and xpath); nothing else changes', () => {
  const css = { id: 'L1', strategy: 'css', value: '#a', name: null };
  assert.deepEqual(normalizeLocator(css), { id: 'L1', strategy: 'css', value: '#a' });
  assert.equal(css.name, null, 'the input is not changed');
  for (const same of [
    { strategy: 'css', value: '#a', name: '' },
    { strategy: 'css', value: '#a', name: 7 },
    { strategy: 'css', value: '#a' },
    { strategy: 'role', value: 'button', name: null },
    { strategy: 'unknown', value: '<closed shadow root>', name: null },
    { value: '#a', name: null },
    null,
    'css',
  ]) assert.equal(normalizeLocator(same), same);
});

test('GRD-02 decision 82 recovered locators are kept and still counted as malformed; the rest is dropped', () => {
  const run = processAutomation({
    files: [FILE],
    locators: [
      { id: 'L1', strategy: 'css', value: '#ok' },
      { id: 'L2', strategy: 'css', value: '#recovered', name: null },
      { id: 'L3', strategy: 'css', name: null },
      { id: 'L4', strategy: 'role', value: 'button', name: null },
      { id: 'L5', strategy: 'unknown', value: '<closed shadow root>', name: 'Private Note' },
      { id: 'L6', strategy: 'css', value: '#two-problems', name: null, intent: null },
    ],
  }, { framework: 'selenium', language: 'Java', caseIds: ['TC-001'] });
  const r = run.locatorReport;
  assert.deepEqual(run.locators.map((l) => [l.id, 'name' in l]), [['L1', false], ['L2', false]]);
  assert.deepEqual([r.generated, r.accepted, r.malformed, r.recovered, r.dropped], [6, 2, 5, 1, 4]);
  assert.equal(r.generated, r.accepted + r.dropped);
  assert.equal(r.malformed, r.recovered + r.dropped);
  assert.deepEqual(r.problems[0], { index: 2, id: 'L2', errors: ['$.name: expected string, got null'], recovered: true });
  assert.deepEqual(r.problems.map((p) => p.recovered), [true, false, false, false, false]);
  const w = run.warnings.find((x) => /did not match the format/.test(x));
  assert.match(w, /^4 of 6 structured locator\(s\)/);
  assert.doesNotMatch(w, /L2/, 'a recovered locator is not reported as dropped');
  // AUTO-09 A follow-up adds the counts; a run stored before decision 82 has no recovered count.
  const older = { ...run, locatorReport: { generated: 1, accepted: 1, malformed: 0, dropped: 0, problems: [] } };
  assert.equal(mergeRuns(older, run).locatorReport.recovered, 1);
});

// ------------------------------------------------------------------ (3) HTTP 413 diagnostics

const TPM = `Request too large for model \`${MODEL}\` in organization \`org_01abcdefghij\` service tier \`on_demand\` on tokens per minute (TPM): Limit 8,000, Requested 9234, please reduce your message size and try again. Need more tokens? Visit https://console.groq.com/settings/billing`;

test('EVAL-01 decision 82 413 classification: provider words, then error type, then a comparison, else undetermined', () => {
  const kind = (x) => { const r = classifySizeError(x); return [r.kind, r.basis.split(':')[0]]; };
  assert.deepEqual(kind({ message: TPM }), ['provider-capacity', 'provider message']);
  assert.deepEqual(kind({ message: 'This model\'s maximum context length is 131072 tokens.' }), ['request-payload', 'provider message']);
  assert.deepEqual(kind({ message: 'Request Entity Too Large' }), ['request-payload', 'provider message']);
  assert.deepEqual(kind({ message: 'Request too large', type: 'request_too_large' }), ['request-payload', 'provider error type']);
  assert.deepEqual(kind({ message: 'Request too large for model', type: 'tokens', code: 'rate_limit_exceeded' }), ['provider-capacity', 'provider error type']);
  assert.deepEqual(kind({ message: 'Request too large', estimatedInputTokens: 1487, largestAcceptedInputTokens: 2912 }), ['provider-capacity', 'inferred']);
  assert.deepEqual(kind({ message: 'Request too large', estimatedInputTokens: 3000, largestAcceptedInputTokens: 2912 }), ['undetermined', 'no evidence in the provider error']);
  assert.deepEqual(kind({}), ['undetermined', 'no evidence in the provider error']);
});

test('EVAL-01 decision 82 provider messages are stored without keys, ids, URLs, addresses or request content', () => {
  const clean = sanitizeProviderText(TPM, { model: MODEL });
  assert.equal(clean, `Request too large for model \`${MODEL}\` in organization [quoted] service tier [quoted] on tokens per minute (TPM): Limit 8,000, Requested 9234, please reduce your message size and try again. Need more tokens? Visit [url]`);
  const odd = sanitizeProviderText(`<b>Key</b> ${KEY} sk-ant-api03-abcdef12345 org-Abc123456 pat@example.com 0a1b2c3d4e5f60718293a4b5c6d7 "Acme Corp"`, { secrets: [KEY] });
  assert.doesNotMatch(odd, /gsk_|sk-ant|Abc123456|example\.com|0a1b2c|Acme|<b>/);
  assert.match(sanitizeProviderText('Too large: Step 3: type Acme - 200 Widgets here', { request: 'x\nStep 3: type  Acme - 200 Widgets\ny' }), /^\[removed: the message repeats request content\]$/);
  assert.ok(sanitizeProviderText('word '.repeat(200)).length <= 300);
  assert.equal(sizeErrorDiagnostics({ code: 'rate_limited', status: 429 }, { task: 'testcases', model: MODEL, system: '', user: '' }), null);
});

test('EVAL-01 decision 82 a 413 through the extension client: stage, sizes and cause in the results, no key or content', () => inDir(async ({ args, read }) => {
  // The test case request is answered; the automation request gets a 413 whose message carries ids and the key.
  let n = 0;
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (++n === 1) return new Response(JSON.stringify({ choices: [{ message: { content: mockAnswer(body.messages[0].content, body.messages[1].content) } }], usage: { prompt_tokens: 1443, completion_tokens: 900 } }), { status: 200 });
    return new Response(JSON.stringify({ error: { message: `${TPM} ${KEY}`, type: 'tokens', code: 'rate_limit_exceeded' } }), { status: 413 });
  };
  assert.equal(await main(args('upload'), { fetchImpl, ...noSleep }), 1);
  assert.equal(n, 2, 'a 413 is not retried and the request is not changed');
  const c = JSON.parse(read('r.json')).cases[0];
  assert.deepEqual([c.errorKind, c.errorStage], ['infrastructure', 'automation']);
  const d = c.diagnostics;
  assert.deepEqual([d.stage, d.kind, d.basis, d.requestedOutputTokenLimit, d.largestAcceptedInputTokens], ['automation', 'provider-capacity', 'provider message', 65536, 1443]);
  assert.deepEqual([d.provider.type, d.provider.code, d.provider.limit, d.provider.requested], ['tokens', 'rate_limit_exceeded', 8000, 9234]);
  assert.ok(d.estimatedInputTokens > 1000 && d.requestBytes > d.estimatedInputTokens);
  for (const name of ['r.json', 'r.md', 'cp.json']) assert.doesNotMatch(read(name), /gsk_|org_01|console\.groq/);
  assert.match(read('r.md'), /## Request size errors \(decision 82\)\n\n- upload: HTTP 413 at the automation request: provider-capacity \(provider message\)/);
  assert.equal(Object.keys(JSON.parse(read('cp.json')).answers).length, 1, 'the test case answer is kept for --resume');
}));

// ------------------------------------------------------------------ (4) re-score and resume

test('EVAL-01 decision 82 through HTTP: 413, re-score offline without a key, then resume asks only for what is missing', async () => {
  const mock = await startMockGroq(0);
  try {
    await inDir(async ({ dir, args, read }) => {
      const base = ['--base-url', `http://localhost:${mock.port}/openai/v1`];
      await fetch(`http://localhost:${mock.port}/__mock/next`, { method: 'POST', body: JSON.stringify({ modes: ['ok', 'ok', 'tooLarge'] }) });
      assert.equal(await main(args('date-pick,upload', base), noSleep), 1);
      const first = JSON.parse(read('r.json'));
      assert.deepEqual(first.cases.map((c) => [c.id, c.errorStage || 'ok']), [['date-pick', 'ok'], ['upload', 'testcases']]);
      assert.deepEqual([first.cases[1].diagnostics.kind, first.cases[1].diagnostics.basis], ['provider-capacity', 'provider error type']);
      const checkpoint = read('cp.json');

      // Re-score: no key in the environment, any call would throw, the checkpoint stays byte for byte the same.
      delete process.env.TW_EVAL_GROQ_KEY;
      const never = () => { throw new Error('a provider call was made'); };
      assert.equal(await main(args('date-pick,upload', ['--rescore']), { callModel: never, fetchImpl: never }), 1);
      process.env.TW_EVAL_GROQ_KEY = KEY;
      const again = JSON.parse(read('r.json'));
      assert.equal(again.rescored, true);
      assert.deepEqual(again.cases[0].automation, first.cases[0].automation, 'same answers, same pipeline, same scores');
      assert.deepEqual([again.cases[1].errorKind, again.cases[1].errorStage, again.totals.outstanding], ['outstanding', 'testcases', 1]);
      assert.deepEqual(again.acceptance.problems.slice(0, 1), ['1 case(s) have an outstanding request: upload (testcases); ask for them with --resume']);
      assert.equal(read('cp.json'), checkpoint);

      // Resume: the two outstanding requests of upload, the two answers of date-pick from the checkpoint.
      await main(args('date-pick,upload', [...base, '--resume']), noSleep);
      const done = JSON.parse(read('r.json'));
      assert.deepEqual([done.totals.errors, done.totals.resilience.reusedAnswers], [0, 2]);
      const kept = JSON.parse(read('r.answers.json')).answers;
      assert.equal(Object.keys(kept).length, 4);
      for (const [k, v] of Object.entries(JSON.parse(checkpoint).answers)) assert.deepEqual(kept[k], v, 'earlier answers are unchanged');
      assert.ok(!fs.existsSync(path.join(dir, 'cp.json')));
    });
  } finally { await mock.close(); }
});
