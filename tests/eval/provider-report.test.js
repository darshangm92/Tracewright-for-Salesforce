// EVAL-01 / owner decision 101: the passive request recorder and the provider scorecard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tracingFetch, usageNumbers } from '../../tools/eval/trace-fetch.mjs';
import { traceSummary, scoreOf, providerReport } from '../../tools/eval/provider-report.mjs';
import { loadCases, runCase } from '../../tools/eval/run.mjs';
import { mockAnswer } from '../../tools/eval/mock-answers.js';
import * as grounding from '../../shared/grounding.js';

const URL_G = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const settle = () => new Promise((r) => setTimeout(r, 20));
const mockRun = async (ids, name) => {
  const cases = [];
  for (const c of loadCases().filter((x) => ids.includes(x.id))) cases.push(await runCase(c, { live: false }, async ({ system, user }) => ({ text: mockAnswer(system, user), truncated: false, usage: { inputTokens: 100, outputTokens: 50 } }), grounding));
  return { provider: name, model: 'm', startedAt: 't', settings: { generation: { temperature: 0.2 } }, cases };
};

test('EVAL-01 decision 101: the recorder passes the answer through and keeps numbers only, never key, prompt or answer', async () => {
  const rows = [];
  const body = JSON.stringify({ model: 'gemini-3.8-flash', temperature: 0.2, max_tokens: 32768, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: 'PROMPT-TEXT' }] });
  const payload = { choices: [{ finish_reason: 'stop', message: { content: 'ANSWER-TEXT' } }], usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 75, note: 'TEXT' } };
  let t = 1000;
  const init = { method: 'POST', headers: { Authorization: 'Bearer SECRET-KEY' }, body };
  let seen = null;
  const f = tracingFetch(async (url, i) => { seen = i; t += 1500; return new Response(JSON.stringify(payload), { status: 200 }); }, (r) => rows.push(r), () => t);
  const res = await f(URL_G, init);
  assert.deepEqual(await res.json(), payload);
  assert.equal(seen, init, 'the request is handed on as it is');
  await settle();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ms, 1500);
  assert.deepEqual(rows[0].usage, { prompt_tokens: 10, completion_tokens: 20, total_tokens: 75 });
  assert.deepEqual(rows[0].sent, { temperature: 0.2, reasoningEffort: null, outputLimit: 32768, responseFormat: 'json_object' });
  assert.doesNotMatch(JSON.stringify(rows), /SECRET|PROMPT-TEXT|ANSWER-TEXT|Bearer/);
});

test('EVAL-01 decision 101: errors reach the caller, other requests are not recorded, a failing recorder harms nothing', async () => {
  const rows = [];
  const broken = tracingFetch(async () => { throw new TypeError('fetch failed SECRET'); }, (r) => rows.push(r));
  await assert.rejects(broken(URL_G, { body: '{}' }), /fetch failed/);
  assert.equal(rows[0].status, 0);
  assert.equal(rows[0].error, 'TypeError');
  const ok = tracingFetch(async () => new Response('{"models":[]}'), () => { throw new Error('disk full'); });
  assert.equal((await ok('https://api.groq.com/openai/v1/models')).status, 200);
  assert.equal((await ok(URL_G, { body: '{}' })).status, 200);
  await settle();
});

test('EVAL-01 decision 101: thinking tokens hidden from the output count are found; failures are not latency', () => {
  assert.deepEqual(usageNumbers({ a: 1, d: { b: 2, t: 'x' }, l: [3] }), { a: 1, 'd.b': 2 });
  const s = traceSummary([
    { status: 503, ms: 10, usage: {} },
    { status: 200, ms: 3000, finish: 'stop', usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 75 } },
    { status: 200, ms: 1000, finish: 'length', usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } },
  ]);
  assert.deepEqual(s, { answered: 2, failed: 1, medianMs: 2000, maxMs: 3000, inputTokens: 20, outputTokens: 85, hiddenTokens: 45, truncated: 1 });
});

test('EVAL-01 decision 101: only the cases every result has are compared, by the same measures for each provider', async () => {
  const a = await mockRun(['date-pick', 'upload'], 'one');
  const b = await mockRun(['date-pick'], 'two');
  const md = providerReport([{ name: 'A', result: a }, { name: 'B', result: b }]);
  assert.match(md, /Cases in every result: 1 \(date-pick\)\. \*\*Left out, not in every result:\*\* upload/);
  assert.deepEqual(scoreOf(a, ['date-pick'])['Grounding'], scoreOf(b, ['date-pick'])['Grounding']);
  assert.doesNotMatch(md, /undefined|NaN|\[object/);
  assert.throws(() => providerReport([{ name: 'A', result: a }]), /two or more/);
});

test('EVAL-01 decision 101: cost uses all billed tokens when the trace fits, else it says lower bound; old runs say what is unknown', async () => {
  const r = await mockRun(['date-pick'], 'x');
  const row = (opt, cat, label) => scoreOf(r, ['date-pick'], opt)[cat].find(([l]) => l.startsWith(label))[1];
  const trace = { inputTokens: 200, outputTokens: 400, hiddenTokens: 300, medianMs: 1000, maxMs: 2000 };
  assert.match(row({ trace, price: [0, 1000] }, 'Tokens and cost', 'Cost'), /\$0\.4000$/);
  assert.match(row({ price: [0, 1000] }, 'Tokens and cost', 'Cost'), /\$0\.1000 \(lower bound/);
  assert.match(row({ trace: { ...trace, inputTokens: 999 }, price: [0, 1000] }, 'Tokens and cost', 'Cost'), /lower bound/, 'a trace of other requests is not used');
  assert.equal(row({}, 'Reliability', 'Refused'), 'none');
  r.settings = {};
  assert.match(row({}, 'Reliability', 'Refused'), /not recorded/);
});

test('EVAL-01 decision 101: quality counts only the cases every result finished; the failed one still shows in reliability', async () => {
  const a = await mockRun(['date-pick', 'new-opportunity'], 'one');
  const b = await mockRun(['date-pick', 'new-opportunity'], 'two');
  b.cases = b.cases.map((c) => (c.id === 'date-pick' ? { id: c.id, usage: c.usage, requests: [], error: 'HTTP 503', errorKind: 'infrastructure' } : c));
  const md = providerReport([{ name: 'A', result: a }, { name: 'B', result: b }]);
  assert.match(md, /compared over the 1 case\(s\) every result finished: new-opportunity\..*Unfinished/);
  assert.match(md, /\| Test cases received \/ requested \| 5 \/ 5 \(100\.0 %\) \| 5 \/ 5 \(100\.0 %\) \|/, 'the finished case only, for both');
  assert.match(md, /\| Cases finished \| 2 \/ 2 \(100\.0 %\) \| 1 \/ 2 \(50\.0 %\) \|/);
  assert.match(md, /\| Failed cases \| none \| date-pick \(infrastructure\) \|/);
  const given = a.cases.find((c) => c.id === 'new-opportunity').integrity.gapTrace;
  const n = (k) => given.filter((g) => g[k]).length;
  assert.ok(n('todo') > 0, 'the mock writes a TODO for its gaps');
  assert.ok(md.includes(`| ${n('reported')} / ${n('namesStep')} / ${n('todo')} of ${given.length} |`), 'the TODO count is the measured one');
});

test('EVAL-01 decision 101: a script answer refused as a whole counts against the model and does not stop the report', async () => {
  const a = await mockRun(['new-opportunity'], 'one');
  const c = loadCases().find((x) => x.id === 'new-opportunity');
  const bad = await runCase(c, { live: false }, async ({ task, system, user }) => ({ text: task === 'testcases' ? mockAnswer(system, user) : '{"framework":"playwright","language":"TypeScript","files":["{path"]}', truncated: false, usage: { inputTokens: 1, outputTokens: 1 } }), grounding);
  const md = providerReport([{ name: 'A', result: a }, { name: 'B', result: { ...a, cases: [bad] } }]);
  assert.match(md, /every result finished: new-opportunity/);
  assert.match(md, /\| Automated tests accepted \/ requested \| 2 \/ 2 \(100\.0 %\) \| 0 \/ 2 \(0\.0 %\) \|/);
  assert.match(md, /\| Required gaps reported, any truthful wording \| 1 \/ 1 \(100\.0 %\) \| 0 \/ 1 \(0\.0 %\) \|/);
  assert.doesNotMatch(md, /undefined|NaN|\[object/);
});
