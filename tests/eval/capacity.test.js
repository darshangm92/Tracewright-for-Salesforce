// EVAL-01 / owner decision 95: provider limits told apart, provider-reported and estimated numbers kept apart, cut-off
// answers found, no endless repeat of an oversized request, earlier results kept. No test calls a provider or waits.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, parseArgs, checkpointPath } from '../../tools/eval/run.mjs';
import { classifyLimit, limitHeaders, refusalRecord, refusalLine, promptParts, responseCompleteness, observingFetch } from '../../tools/eval/capacity.js';
import { preserveFile, withRetries, RETRY_DEFAULTS } from '../../tools/eval/resilience.js';
import { simulateLimits, fitsLimit, explainRequested } from '../../tools/eval/capacity-report.mjs';
import { settingsNote } from '../../tools/eval/compare.mjs';
import { mockAnswer } from '../../tools/eval/mock-answers.js';
import { startMockGroq } from '../../e2e/mock-groq.mjs';

const KEY = 'gsk_mock_key_for_tests_0001';
const MODEL = 'openai/gpt-oss-120b';
const TPM = (requested, used) => `Request too large for model \`${MODEL}\` in organization \`org_01abcdefghij\` on tokens per minute (TPM): Limit 8000, ${used ? `Used ${used}, ` : ''}Requested ${requested}. Visit https://console.groq.com/x`;

async function inDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-eval-95-'));
  const saved = process.env.TW_EVAL_GROQ_KEY;
  process.env.TW_EVAL_GROQ_KEY = KEY;
  const write = process.stderr.write;
  const out = process.stdout.write;
  const said = [];
  process.stderr.write = () => true;
  const args = (cases, extra = []) => ['--live', '--provider', 'groq', '--model', MODEL, '--cases', cases, '--out', path.join(dir, 'r.json'), '--checkpoint', path.join(dir, 'cp.json'), ...extra];
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
  /** Run `main` and keep what it prints. */
  const run = async (argv, deps) => {
    process.stdout.write = (m) => { said.push(String(m)); return true; };
    try { return await main(argv, { sleep: async () => {}, ...deps }); } finally { process.stdout.write = out; }
  };
  try { await fn({ dir, args, read, run, said }); } finally {
    process.stderr.write = write;
    process.stdout.write = out;
    if (saved === undefined) delete process.env.TW_EVAL_GROQ_KEY; else process.env.TW_EVAL_GROQ_KEY = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const ok = (init, headers = {}) => {
  const b = JSON.parse(init.body);
  return new Response(JSON.stringify({ choices: [{ message: { content: mockAnswer(b.messages[0].content, b.messages[1].content) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1443, completion_tokens: 900, completion_tokens_details: { reasoning_tokens: 300 } } }), { status: 200, headers });
};
const refuse = (status, message, headers = {}, over = {}) => new Response(JSON.stringify({ error: { message, type: 'tokens', code: 'rate_limit_exceeded', ...over } }), { status, headers });

test('EVAL-01 decision 95 limits are told apart by the provider\'s words, type or status, never by a guess', () => {
  const kind = (x) => classifyLimit(x).kind;
  assert.equal(kind({ status: 413, message: TPM(8558) }), 'tokens-per-minute');
  assert.equal(kind({ status: 429, message: 'Rate limit reached on tokens per day (TPD): Limit 200000, Used 199000, Requested 3000' }), 'tokens-per-day');
  assert.equal(kind({ status: 429, message: 'Rate limit reached on requests per minute (RPM): Limit 30' }), 'requests-per-minute');
  assert.equal(kind({ status: 429, message: 'requests per day (RPD): Limit 1000' }), 'requests-per-day');
  assert.equal(kind({ status: 400, message: 'This model\'s maximum context length is 131072 tokens.' }), 'request-size');
  assert.equal(kind({ status: 413, message: '', type: 'request_too_large' }), 'request-size');
  assert.equal(kind({ status: 503, message: 'The model is over capacity' }), 'provider-capacity');
  assert.deepEqual(classifyLimit({ status: 529 }), { kind: 'provider-capacity', basis: 'HTTP 529' });
  assert.equal(kind({ status: 429, message: 'Rate limit reached for model', type: 'tokens' }), 'temporary-rate-limit');
  // A 413 whose error only says "tokens" names no period: not called a per-minute limit.
  assert.equal(kind({ status: 413, message: 'Request too large for model', type: 'tokens', code: 'rate_limit_exceeded' }), 'undetermined');
});

test('EVAL-01 decision 95 provider-reported and estimated numbers are kept apart; nothing secret is stored', () => {
  const req = { task: 'automation', model: MODEL, system: 'a'.repeat(400), user: 'b'.repeat(800) };
  const r = refusalRecord({ status: 413, headers: { 'x-ratelimit-limit-tokens': '8000' }, outputLimit: 65536, bodyBytes: 1500, error: { type: 'tokens', code: 'rate_limit_exceeded', message: `${TPM(8558)} ${KEY}` } }, req, { secrets: [KEY] });
  assert.deepEqual([r.provider.limit, r.provider.requested, r.estimate.inputTokens, r.oversized], [8000, 8558, 300, true]);
  assert.doesNotMatch(JSON.stringify(r), /gsk_|org_01|console\.groq/);
  assert.match(refusalLine(r), /^HTTP 413 at the automation request: tokens-per-minute limit \(provider message\)\. Provider-reported: limit 8000, requested 8558; headers x-ratelimit-limit-tokens 8000; .* Estimated here: 300 input tokens\. Sent: output limit 65536, 1500 bytes$/);
  // Busy now, but small enough for the limit: waiting helps, so it is not oversized.
  assert.equal(refusalRecord({ status: 429, error: { message: TPM(4000, 5000) } }, req).oversized, false);
  const h = new Headers({ 'x-ratelimit-remaining-tokens': '12', 'x-ratelimit-reset-tokens': '7m12.5s', 'set-cookie': 'x=1', 'x-request-id': 'req_1', 'x-ratelimit-limit-note': 'your secret text' });
  assert.deepEqual(limitHeaders(h), { 'x-ratelimit-remaining-tokens': '12', 'x-ratelimit-reset-tokens': '7m12.5s' });
});

test('EVAL-01 decision 95 the observing fetch hands the answer on untouched', async () => {
  const net = observingFetch(async () => refuse(429, 'slow down', { 'retry-after': '3' }));
  const res = await net.fetch('http://x', { body: JSON.stringify({ max_tokens: 5 }) });
  assert.equal((await res.json()).error.message, 'slow down');
  assert.deepEqual([net.seen.refusals[0].error.message, net.seen.refusals[0].headers['retry-after'], net.seen.refusals[0].outputLimit], ['slow down', '3', 5]);
});

test('EVAL-01 decision 95 input tokens by part add up to the LLM-08 estimate', () => {
  const p = promptParts('s'.repeat(40), '## Target\nx\n## Salesforce context\nabcd\n## Selected test cases (1)\nefgh\n## Recorded steps (1)\n1. a\n## Page fields (x)\n- b\n## Reference script\nNone.\n');
  assert.equal(p.systemInstructions, 10);
  for (const k of ['recordingEvidence', 'generatedCases', 'reference', 'other']) assert.ok(p[k] > 0, k);
  const parts = p.recordingEvidence + p.generatedCases + p.reference + p.other + p.systemInstructions;
  assert.ok(parts - p.total >= 0 && parts - p.total <= 6, 'only rounding differs');
});

test('EVAL-01 decision 95 cut-off and unfinished answers are found, also when the provider does not say so', () => {
  const s = (t, cut) => responseCompleteness(t, cut).status;
  assert.equal(s('{"files": [{"a": "}"}]}'), 'complete');
  assert.equal(s('{"files": [1]} and some prose'), 'complete');
  assert.equal(s('{"files": [1,]}'), 'complete', 'malformed is not unfinished: scored as JSON');
  assert.equal(s('{"files": [1]}', true), 'cut-off');
  assert.equal(s('{"files": [{"a": "half a li'), 'incomplete');
  assert.equal(s('{"files": ['), 'incomplete');
  assert.equal(s('Sorry.'), 'incomplete');
  assert.equal(s('  '), 'empty');
});

test('EVAL-01 decision 95 a 429 that asks for more than the whole limit is not repeated at once', async () => {
  const waits = [];
  let n = 0;
  await assert.rejects(withRetries(async () => { n++; throw Object.assign(new Error('x'), { code: 'rate_limited', status: 429, retryAfterS: 3, oversized: true }); }, { ...RETRY_DEFAULTS }, { retries: 0, waitedMs: 0 }, { sleep: async (ms) => { waits.push(ms); } }));
  assert.deepEqual([n, waits], [1, []]);
});

test('EVAL-01 decision 95 the D93 refusal: reported in the terminal, kept over a resume, earlier result kept', () => inDir(async ({ dir, args, read, run, said }) => {
  let n = 0;
  const first = async (_u, init) => (++n === 2 ? refuse(413, TPM(8558)) : ok(init, { 'x-ratelimit-limit-tokens': '8000' }));
  assert.equal(await run(args('new-opportunity'), { fetchImpl: first }), 1);
  assert.equal(n, 2, 'one test case request, one refused script request, no repeat');
  assert.match(said.join(''), /HTTP 413 at the automation request: tokens-per-minute limit \(provider message\)\. Provider-reported: limit 8000, requested 8558.*Estimated here: \d{4} input tokens/);
  const one = JSON.parse(read('r.json'));
  assert.deepEqual(one.cases[0].requests.map((q) => [q.stage, !!q.provider, q.refusals.length]), [['testcases', true, 0], ['automation', false, 1]]);
  assert.deepEqual(one.cases[0].requests[0].provider, { inputTokens: 1443, outputTokens: 900, reasoningTokens: 300, headers: { 'x-ratelimit-limit-tokens': '8000' } });
  // Resumed: only the refused request is sent; the refusal stays in the report although this session had none.
  const sent = [];
  assert.equal(await run(args('new-opportunity', ['--resume']), { fetchImpl: async (_u, init) => { sent.push(JSON.parse(init.body)); return ok(init); } }), 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].max_completion_tokens, 65536, 'no generation setting was changed');
  const two = JSON.parse(read('r.json'));
  assert.deepEqual(two.refusals.map((r) => [r.stage, r.kind, r.provider.limit, r.provider.requested]), [['automation', 'tokens-per-minute', 8000, 8558]]);
  assert.match(read('r.md'), /Refused by the provider: 1 \(tokens-per-minute limit: 1\)\./);
  // The interrupted result was not written over.
  assert.deepEqual(JSON.parse(read('r.attempt-1.json')), one);
  assert.ok(fs.existsSync(path.join(dir, 'r.attempt-1.md')));
  assert.equal(JSON.parse(read('r.answers.json')).refusals.length, 1, 'the archive keeps it too');
  for (const f of fs.readdirSync(dir)) assert.doesNotMatch(read(f), /gsk_|org_01|console\.groq/, f);
}));

test('EVAL-01 decision 95 an identical oversized request is sent at most --max-size-attempts times, resumes included', () => inDir(async ({ args, read, run }) => {
  let sent = 0;
  const always = async (_u, init) => (/Appendix A\.2/.test(JSON.parse(init.body).messages[0].content) ? (sent++, refuse(413, TPM(9000))) : ok(init));
  const limit = ['--max-size-attempts', '2'];
  await run(args('upload', limit), { fetchImpl: always });
  await run(args('upload', [...limit, '--resume']), { fetchImpl: always });
  assert.equal(sent, 2);
  await run(args('upload', [...limit, '--resume']), { fetchImpl: always });
  assert.equal(sent, 2, 'not sent a third time');
  const c = JSON.parse(read('r.json')).cases[0];
  assert.match(c.error, /^Not sent again: the provider refused this same automation request 2 times for its size \(--max-size-attempts 2\)\.$/);
  assert.equal(c.errorKind, 'infrastructure');
  // Raising the number on purpose sends it again.
  await run(args('upload', ['--max-size-attempts', '3', '--resume']), { fetchImpl: always });
  assert.equal(sent, 3);
}));

test('EVAL-01 decision 95 through HTTP: an answer cut off at the output limit is reported and is no baseline', async () => {
  const mock = await startMockGroq(0);
  try {
    await inDir(async ({ args, read, run }) => {
      await fetch(`http://localhost:${mock.port}/__mock/next`, { method: 'POST', body: JSON.stringify({ modes: ['ok', 'truncated'] }) });
      assert.equal(await run(args('upload', ['--base-url', `http://localhost:${mock.port}/openai/v1`])), 1);
      const r = JSON.parse(read('r.json'));
      assert.equal(r.cases[0].requests[1].answer.status, 'cut-off');
      assert.ok(r.acceptance.problems.some((p) => p === '1 answer(s) not whole: upload (automation: cut-off)'));
      assert.match(read('r.md'), /\*\*1 answer\(s\) not whole:\*\* upload \(automation: cut-off\)\./);
    });
  } finally { await mock.close(); }
});

test('EVAL-01 decision 95 another output limit is explicit, has its own checkpoint and is not comparable', () => inDir(async ({ dir, args, read, run }) => {
  const live = ['--live', '--provider', 'groq', '--model', MODEL];
  assert.match(checkpointPath(parseArgs([...live, '--max-output-tokens', '4500'])), /checkpoint-groq-openai-gpt-oss-120b-out4500\.json$/);
  assert.match(checkpointPath(parseArgs(live)), /checkpoint-groq-openai-gpt-oss-120b\.json$/);
  assert.throws(() => parseArgs(['--max-output-tokens', '4500']), /for live runs/);
  let limit = 0;
  let n = 0;
  await run(args('upload', ['--max-output-tokens', '4500']), { fetchImpl: async (_u, init) => { limit = JSON.parse(init.body).max_completion_tokens; return ++n === 2 ? refuse(413, TPM(9000)) : ok(init); } });
  assert.equal(limit, 4500);
  await assert.rejects(run(args('upload', ['--resume']), { fetchImpl: async (_u, init) => ok(init) }), /made with --max-output-tokens 4500/);
  const r = JSON.parse(read('r.json'));
  assert.equal(r.settings.generation.outputLimit, 4500);
  const other = { settings: { generation: { ...r.settings.generation, outputLimit: 65536 } } };
  assert.match(settingsNote(r, other), /^NOT COMPARABLE: the generation settings differ \(outputLimit 4500 and 65536\)/);
  assert.equal(settingsNote(r, r), '');
  assert.match(settingsNote(r, { settings: {} }), /does not record its generation settings/);
  assert.ok(fs.existsSync(dir));
}));

test('EVAL-01 decision 95 earlier files are renamed, never replaced', () => inDir(async ({ dir }) => {
  const f = path.join(dir, 'a.answers.json');
  assert.equal(preserveFile(f), '');
  for (const text of ['1', '2']) { fs.writeFileSync(f, text); preserveFile(f); }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.attempt-1.answers.json', 'a.attempt-2.answers.json']);
  assert.equal(fs.readFileSync(path.join(dir, 'a.attempt-1.answers.json'), 'utf8'), '1');
}));

test('EVAL-01 decision 95 the offline analysis counts what it can know: cut-off answers, room left, and the arithmetic', () => {
  const r = (id, stage, input, output) => ({ id, stage, input, output, at: 'later' });
  const l = [r('date-pick', 'automation', 3171, 5133), r('new-opportunity', 'automation', 3425, 4053), r('upload', 'testcases', 1599, 2783)];
  assert.deepEqual(simulateLimits(l, [4500, 5500]), [{ limit: 4500, cut: ['date-pick automation'] }, { limit: 5500, cut: [] }]);
  assert.deepEqual(fitsLimit(l, 8000).over, [{ id: 'date-pick', stage: 'automation', total: 8304, room: 4829 }]);
  const x = explainRequested(l, { id: 'new-opportunity', stage: 'automation', requested: 8558 });
  assert.deepEqual([x.rest, x.sameAsOutputOf], [5133, ['date-pick automation']]);
});
