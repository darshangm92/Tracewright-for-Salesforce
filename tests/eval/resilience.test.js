// EVAL-01 / owner decision 81: rate-limit resilience, checkpoint and resume, locator measurement integrity,
// forbidden-pattern evidence and baseline acceptance. No test waits for real: every sleep is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withRetries, backoffS, pacer, EvalPause, openCheckpoint, RETRY_DEFAULTS } from '../../tools/eval/resilience.js';
import { answerer, runCase, loadCases, main } from '../../tools/eval/run.mjs';
import { mockAnswer } from '../../tools/eval/mock-answers.js';
import { answerShape, scoreLocators, baselineAcceptance, summarize } from '../../tools/eval/score.js';
import { startMockGroq } from '../../e2e/mock-groq.mjs';
import { processAutomation } from '../../shared/automation.js';

const POLICY = { maxRetries: RETRY_DEFAULTS.maxRetries, maxWaitS: RETRY_DEFAULTS.maxWaitS, baseBackoffS: RETRY_DEFAULTS.baseBackoffS };
const limited = (retryAfterS) => Object.assign(new Error('Groq rate limit reached.'), { code: 'rate_limited', status: 429, retryAfterS });
const fakeSleep = () => { const waits = []; return { waits, sleep: async (ms) => { waits.push(ms); } }; };

// ------------------------------------------------------------------ (1) retries

test('EVAL-01 decision 81 retries honor Retry-After, also over the 20 s the interactive client accepts', async () => {
  const s = fakeSleep();
  const stats = { retries: 0, waitedMs: 0 };
  let n = 0;
  const out = await withRetries(async () => { if (n++ === 0) throw limited(38); return 'answer'; }, POLICY, stats, s);
  assert.equal(out, 'answer');
  assert.deepEqual(s.waits, [38000]);
  assert.deepEqual(stats, { retries: 1, waitedMs: 38000 });
});

test('EVAL-01 decision 81 at most five retries, then an infrastructure error (not a model failure)', async () => {
  const s = fakeSleep();
  const stats = { retries: 0, waitedMs: 0 };
  await assert.rejects(withRetries(async () => { throw limited(3); }, POLICY, stats, s), (e) => e.infrastructure === true && e.code === 'rate_limited' && /after 5 retries/.test(e.message));
  assert.equal(s.waits.length, 5);
  assert.deepEqual(stats, { retries: 5, waitedMs: 15000 });
});

test('EVAL-01 decision 81 a wait longer than the maximum pauses the run instead of retrying early', async () => {
  const s = fakeSleep();
  const stats = { retries: 0, waitedMs: 0 };
  await assert.rejects(withRetries(async () => { throw limited(200); }, POLICY, stats, s), (e) => e instanceof EvalPause && e.waitS === 200 && /more than the 120 s maximum/.test(e.message));
  assert.deepEqual(s.waits, [], 'never retried early');
  // A larger --max-wait accepts it.
  let n = 0;
  await withRetries(async () => { if (n++ === 0) throw limited(200); return 1; }, { ...POLICY, maxWaitS: 300 }, stats, s);
  assert.deepEqual(s.waits, [200000]);
});

test('EVAL-01 decision 81 exponential backoff with jitter when there is no Retry-After', async () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((a) => backoffS(a, POLICY, () => 1)), [2, 4, 8, 16, 32]);
  assert.deepEqual([0, 1, 2, 3, 4].map((a) => backoffS(a, POLICY, () => 0)), [1, 2, 4, 8, 16]);
  assert.equal(backoffS(9, POLICY, () => 1), 120, 'capped at the maximum wait');
  const s = fakeSleep();
  let n = 0;
  await withRetries(async () => { if (n++ < 2) throw limited(null); return 1; }, POLICY, { retries: 0, waitedMs: 0 }, { ...s, random: () => 1 });
  assert.deepEqual(s.waits, [2000, 4000]);
});

test('EVAL-01 decision 81 only rate limits are retried', async () => {
  const s = fakeSleep();
  await assert.rejects(withRetries(async () => { throw Object.assign(new Error('rejected the API key'), { code: 'auth' }); }, POLICY, { retries: 0, waitedMs: 0 }, s), /API key/);
  assert.deepEqual(s.waits, []);
});

test('EVAL-01 decision 81 pacing keeps a minimum time between request starts', async () => {
  const s = fakeSleep();
  let t = 1000;
  const pace = pacer(1000, { sleep: async (ms) => { s.waits.push(ms); t += ms; }, now: () => t });
  await pace();
  t += 300;
  await pace();
  await pace();
  assert.deepEqual(s.waits, [700, 1000]);
});

// ------------------------------------------------------------------ (1) only the failed request; checkpoint, resume

function withKey(fn) {
  return async () => {
    const saved = process.env.TW_EVAL_GROQ_KEY;
    process.env.TW_EVAL_GROQ_KEY = 'gsk_mock_key_for_tests_0001';
    try { await fn(); } finally { if (saved === undefined) delete process.env.TW_EVAL_GROQ_KEY; else process.env.TW_EVAL_GROQ_KEY = saved; }
  };
}

/** A fake of the extension's client: the evaluation mock's answers, with scripted failures per task. */
function fakeClient(plan = {}) {
  const calls = [];
  const fn = async (req) => {
    calls.push(req.task);
    const left = plan[req.task];
    if (left && left.length) throw left.shift()();
    return { text: mockAnswer(req.system, req.user), truncated: false, usage: { inputTokens: 10, outputTokens: 5 } };
  };
  return { fn, calls };
}

const LIVE = { live: true, provider: 'groq', model: 'openai/gpt-oss-120b', maxRetries: 5, maxWaitS: 120, paceMs: 0 };

test('EVAL-01 decision 81 a rate-limited automation request is retried alone; the generation answer is kept', withKey(async () => {
  const client = fakeClient({ automation: [() => limited(38)] });
  const s = fakeSleep();
  const c = loadCases(['upload'])[0];
  const out = await runCase(c, LIVE, answerer(LIVE, { callModel: client.fn, ...s }), null);
  assert.equal(out.error, undefined);
  assert.deepEqual(client.calls, ['testcases', 'automation', 'automation']);
  assert.deepEqual([out.usage.calls, out.usage.retries, out.usage.waitedMs], [2, 1, 38000]);
}));

test('EVAL-01 decision 81 an exhausted retry budget is an infrastructure error of that case, with its retries', withKey(async () => {
  const client = fakeClient({ automation: Array.from({ length: 6 }, () => () => limited(10)) });
  const out = await runCase(loadCases(['upload'])[0], LIVE, answerer(LIVE, { callModel: client.fn, ...fakeSleep() }), null);
  assert.equal(out.errorKind, 'infrastructure');
  assert.match(out.error, /after 5 retries/);
  assert.deepEqual([out.usage.retries, out.usage.waitedMs], [5, 50000]);
  assert.ok(out.generation, 'the generation result is kept');
}));

test('EVAL-01 decision 81 checkpoint and resume: a long wait pauses; resuming asks only for what is missing', withKey(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-eval-resume-'));
  const args = (extra = []) => ['--live', '--provider', 'groq', '--model', 'openai/gpt-oss-120b', '--cases', 'date-pick,upload', '--out', path.join(dir, 'r.json'), '--checkpoint', path.join(dir, 'cp.json'), '--quiet', ...extra];
  const errs = [];
  const write = process.stderr.write;
  process.stderr.write = (m) => { errs.push(String(m)); return true; };
  try {
    // date-pick runs; upload's automation request is told to wait 500 s: paused, exit 3.
    let n = 0;
    const first = fakeClient();
    const pausing = async (req) => { if (req.task === 'automation' && ++n === 2) throw limited(500); return first.fn(req); };
    assert.equal(await main(args(), { callModel: pausing, ...fakeSleep() }), 3);
    const partial = JSON.parse(fs.readFileSync(path.join(dir, 'r.json'), 'utf8'));
    assert.equal(partial.complete, false);
    assert.deepEqual(partial.paused.waitS, 500);
    assert.deepEqual(partial.cases.map((c) => [c.id, c.errorKind || 'ok']), [['date-pick', 'ok'], ['upload', 'paused']]);
    assert.equal(partial.acceptance.acceptable, false);
    assert.match(errs.join(''), /Resume: npm run eval:live -- --provider groq --model openai\/gpt-oss-120b --resume/);
    // A fresh run refuses to overwrite the unfinished checkpoint.
    await assert.rejects(main(args(), { callModel: fakeClient().fn, ...fakeSleep() }), /checkpoint from an unfinished run exists/);
    // Resume: three answers come from the checkpoint; only upload's automation request is sent.
    const second = fakeClient();
    assert.equal(await main(args(['--resume']), { callModel: second.fn, ...fakeSleep() }), 0);
    assert.deepEqual(second.calls, ['automation']);
    const done = JSON.parse(fs.readFileSync(path.join(dir, 'r.json'), 'utf8'));
    assert.equal(done.complete, true);
    assert.equal(done.totals.resilience.reusedAnswers, 3);
    assert.equal(done.acceptance.acceptable, true);
    // Decision 82 (4): the answers of a finished run are kept next to its results, not deleted.
    assert.ok(!fs.existsSync(path.join(dir, 'cp.json')));
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'r.answers.json'), 'utf8')).answers).length, 4);
    // The checkpoint belongs to one provider and model.
    fs.writeFileSync(path.join(dir, 'cp.json'), JSON.stringify({ provider: 'groq', model: 'other', answers: {} }));
    assert.throws(() => openCheckpoint(path.join(dir, 'cp.json'), { provider: 'groq', model: 'openai/gpt-oss-120b', resume: true }), /same provider and model/);
  } finally {
    process.stderr.write = write;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}));

test('EVAL-01 decision 81 through the extension client and an HTTP 429: long Retry-After retried by the runner, short one by the client', withKey(async () => {
  const mock = await startMockGroq(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-eval-429-'));
  const next = (modes, retryAfter) => fetch(`http://localhost:${mock.port}/__mock/next`, { method: 'POST', body: JSON.stringify({ modes, retryAfter }) });
  const args = (name) => ['--live', '--provider', 'groq', '--model', 'openai/gpt-oss-120b', '--cases', 'upload', '--base-url', `http://localhost:${mock.port}/openai/v1`, '--out', path.join(dir, name), '--checkpoint', path.join(dir, 'cp.json'), '--quiet'];
  try {
    await next(['rateLimit'], 30); // over the client's 20 s: the client gives up, the runner waits 30 s and retries
    const s1 = fakeSleep();
    await main(args('long.json'), s1);
    const long = JSON.parse(fs.readFileSync(path.join(dir, 'long.json'), 'utf8'));
    assert.equal(long.totals.errors, 0);
    assert.deepEqual([long.totals.resilience.retries, long.totals.resilience.waitedMs], [1, 30000]);
    assert.deepEqual(s1.waits, [30000]);
    await next(['rateLimit'], 5); // within 20 s: the client's own retry (LLM-06, unchanged), counted by the runner
    const s2 = fakeSleep();
    await main(args('short.json'), s2);
    const short = JSON.parse(fs.readFileSync(path.join(dir, 'short.json'), 'utf8'));
    assert.equal(short.totals.errors, 0);
    assert.deepEqual([short.totals.resilience.retries, short.totals.resilience.waitedMs], [1, 5000]);
  } finally {
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}));

// ------------------------------------------------------------------ (2) locator measurement integrity

const AUTO_OPTS = { framework: 'selenium', language: 'Java', caseIds: ['TC-001'] };
const FILE = { path: 'src/test/java/OpportunityTests.java', role: 'spec', content: 'class OpportunityTests { @Test void tc001() {} }\n' };

test('EVAL-01 / GRD-02 decision 81 malformed locators are reported with their schema errors, never silently dropped', () => {
  const run = processAutomation({
    files: [FILE],
    locators: [
      { id: 'L1', strategy: 'css', value: '#ok' },
      { id: 'L2', strategy: 'role', value: 'SECRET-VALUE-1', name: null },
      { id: 'L3', strategy: 'id', value: 'SECRET-VALUE-2' },
      { id: 'L4', intent: 'no strategy or value' },
    ],
  }, AUTO_OPTS);
  assert.deepEqual(run.locators.map((l) => l.id), ['L1'], 'validation is not loosened');
  assert.deepEqual({ ...run.locatorReport, problems: run.locatorReport.problems.length }, { generated: 4, accepted: 1, malformed: 3, recovered: 0, dropped: 3, problems: 3 });
  const w = run.warnings.find((x) => /did not match the format/.test(x));
  assert.equal(w, '3 of 4 structured locator(s) did not match the format and were dropped from the locator list (the code that uses them is kept; grounding and Verify locators cannot check them): #2 L2: $.name: expected string, got null | #3 L3: $.strategy: must be one of css, xpath, testid, role, label, placeholder, text | #4 L4: $.strategy: required; $.value: required.');
  assert.doesNotMatch(w, /SECRET-VALUE/, 'no values in the diagnostics');
  assert.deepEqual(scoreLocators(run.locatorReport).problems.map((p) => p.index), [2, 3, 4]);
});

test('EVAL-01 decision 81 sanitized answer structure: keys and types, never values', () => {
  const text = JSON.stringify({ framework: 'selenium', files: [{ path: 'a', content: 'SECRET-CODE' }], locators: [{ id: 'L1', strategy: 'css', value: 'SECRET-SELECTOR', name: null, steps: [3, '4'] }, { strategy: 'By.cssSelector("SECRET")' }, 7] });
  const shape = answerShape(text);
  assert.deepEqual(shape, {
    parsed: true,
    top: { framework: 'string', files: 'array', locators: 'array' },
    locators: [
      { keys: { id: 'string', strategy: 'string', value: 'string', name: 'null', steps: 'array(number|string)' }, strategy: 'css' },
      { keys: { strategy: 'string' } },
      { type: 'number' },
    ],
  });
  assert.doesNotMatch(JSON.stringify(shape), /SECRET/);
  assert.deepEqual(answerShape('not json at all'), { parsed: false });
});

test('EVAL-01 decision 81 zero evaluated locators is "not measured" and blocks a baseline; model failures do not', () => {
  const gen = { json: { validFirst: true, schemaValid: true }, cases: { requested: 5, received: 5, criteria: 0, criteriaCovered: 0, hints: null } };
  const usage = { calls: 2, inputTokens: 1, outputTokens: 1, costUsd: 0, retries: 0, waitedMs: 0, reused: 0 };
  const auto = (over) => ({ json: gen.json, locatorReport: { generated: 4, accepted: 4, malformed: 0, dropped: 0 }, grounding: { total: 4, grounded: 2, derived: 0, ungrounded: 2, citations: {} }, gaps: { required: 1, reported: 0, missing: ['x'], falseGaps: [] }, codeIssues: { total: 3 }, forbidden: [{ where: 'code' }], missingCases: [], ...over });
  const result = (cases, extra = {}) => { const r = { complete: true, cases, ...extra }; r.totals = summarize(cases); return baselineAcceptance(r); };
  // Ungrounded locators, a missed gap, code findings and a forbidden hit are model failures: still a usable baseline.
  assert.deepEqual(result([{ id: 'a', generation: gen, automation: auto(), usage }]), { acceptable: true, problems: [] });
  // All locators malformed: grounding not measured.
  const none = auto({ locatorReport: { generated: 4, accepted: 0, malformed: 4, dropped: 4 }, grounding: { total: 0, grounded: 0, derived: 0, ungrounded: 0, citations: {} } });
  assert.deepEqual(result([{ id: 'a', generation: gen, automation: none, usage }]).problems, ['grounding not measured in 1 case(s): no structured locator could be checked']);
  // Infrastructure errors and pauses.
  const r = result([{ id: 'a', generation: gen, automation: auto(), usage }, { id: 'b', error: 'Groq rate limit reached.', errorKind: 'infrastructure', usage }, { id: 'c', error: 'not run', errorKind: 'paused', usage }], { complete: false });
  assert.deepEqual(r.problems, ['the run did not finish (1 case(s) paused); resume it with --resume', '1 case(s) failed: b (infrastructure)']);
  // No required gap among the cases that ran: gap honesty is not measurable.
  assert.deepEqual(result([{ id: 'a', generation: gen, automation: auto({ gaps: { required: 0, reported: 0, missing: [], falseGaps: [] } }), usage }]).problems, ['gap honesty is not measurable: no required gap in the cases that ran']);
});
