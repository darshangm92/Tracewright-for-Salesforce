// LLM-06 streaming, GEN-11 / owner decision 34 budget, the shared model-call wrapper, GEN-06 batching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSseParser, streamCounters } from '../background/llm/sse.js';
import { callModel } from '../background/llm/groq.js';
import { budgetCheck, runAllowance, budgetStop, sumCost, monthSpent, budgetText, monthKey, estimateCostText, unpricedNote } from '../background/llm/usage.js';
import { createRun, addRunTotals } from '../background/llm/run.js';
import { planBatches, spreadSequence, clampBatchSize } from '../shared/batching.js';
import { computeDistribution } from '../shared/distribution.js';
import { DEFAULT_OUTPUT_CAPS, DEFAULT_PRICING } from '../shared/constants.js';
import { defaultSettings } from '../shared/settings.js';

const KEY = 'gsk_testkey1234567890abcdef';
const settings = { temperature: 0.2, reasoningEffort: 'medium', outputCaps: DEFAULT_OUTPUT_CAPS, timeoutSec: 30 };
const req = { task: 'testcases', model: 'openai/gpt-oss-120b', system: 'S', user: 'U', json: true, stream: true };

const sse = (obj) => `data: ${JSON.stringify(obj)}\n\n`;
const delta = (content, finish = null) => sse({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] });

/** A fetch whose answer body is streamed in the given string pieces. */
function streamingFetch(pieces, { contentType = 'text/event-stream', status = 200 } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const enc = new TextEncoder();
    const stream = new ReadableStream({ start(c) { for (const p of pieces) c.enqueue(enc.encode(p)); c.close(); } });
    return { ok: status === 200, status, headers: new Headers({ 'content-type': contentType }), body: stream, text: async () => pieces.join('') };
  };
  fn.calls = calls;
  return fn;
}

// ------------------------------------------------------------------ LLM-06 SSE parser

test('LLM-06 SSE parser joins deltas split at awkward places, reads finish reason and x_groq usage, stops at [DONE]', () => {
  const body = delta('{"testCases":[{"id":') + delta('"TC-001"}]}') + sse({ choices: [{ delta: {}, finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 7, completion_tokens: 9 } } }) + 'data: [DONE]\n\n';
  const p = createSseParser();
  for (let i = 0; i < body.length; i += 7) p.feed(body.slice(i, i + 7)); // splits inside "data:", JSON and newlines
  p.end();
  assert.equal(p.state.text, '{"testCases":[{"id":"TC-001"}]}');
  assert.equal(p.state.finishReason, 'stop');
  assert.deepEqual(p.state.usage, { prompt_tokens: 7, completion_tokens: 9 });
  assert.equal(p.state.done, true);
});

test('LLM-06 SSE parser prefers top-level usage, ignores comments and malformed events, keeps a stream error', () => {
  const p = createSseParser();
  p.feed(': keep-alive\r\n' + delta('a') + 'data: {not json}\n\n' + sse({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 }, x_groq: { usage: { prompt_tokens: 99 } } }));
  p.feed(sse({ error: { message: 'overloaded', code: 'x' } }));
  assert.equal(p.state.text, 'a');
  assert.equal(p.state.usage.prompt_tokens, 1);
  assert.equal(p.state.error.message, 'overloaded');
});

test('GEN-12 stream counters: characters, "id": "TC- occurrences and file paths', () => {
  assert.deepEqual(streamCounters('{"testCases":[{"id": "TC-001"},{"id":"TC-002"'), { chars: 45, cases: 2, files: 0 });
  assert.equal(streamCounters('{"files":[{"path":"a"},{"path": "b"').files, 2);
});

// ------------------------------------------------------------------ LLM-06 callModel streaming

test('LLM-06 callModel streams: stream:true in the body, onDelta per piece, full text and usage at the end', async () => {
  const f = streamingFetch([delta('{"a":'), delta('1}'), sse({ choices: [{ delta: {}, finish_reason: 'length' }], x_groq: { usage: { prompt_tokens: 3, completion_tokens: 4 } } }), 'data: [DONE]\n\n']);
  const seen = [];
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: f, onDelta: (d) => seen.push(d.chars) });
  assert.equal(f.calls[0].body.stream, true);
  assert.equal(r.text, '{"a":1}');
  assert.equal(r.truncated, true);
  assert.equal(r.streamed, true);
  assert.deepEqual(r.usage, { inputTokens: 3, outputTokens: 4, reasoningTokens: 0, estimated: false });
  assert.ok(seen.length >= 2 && seen[seen.length - 1] === 7);
});

test('LLM-06 a streamed answer without usage returns usage null (the caller estimates); a JSON answer is still read', async () => {
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: streamingFetch([delta('x', 'stop'), 'data: [DONE]\n\n']) });
  assert.equal(r.usage, null);
  const plain = streamingFetch([JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })], { contentType: 'application/json' });
  const r2 = await callModel(req, { apiKey: KEY, settings, fetchImpl: plain });
  assert.equal(r2.text, 'ok');
});

test('LLM-06 an error inside the stream fails the call with Groq\'s message', async () => {
  await assert.rejects(callModel(req, { apiKey: KEY, settings, fetchImpl: streamingFetch([delta('{'), sse({ error: { message: 'Service unavailable' } })]) }), /Service unavailable/);
});

test('LLM-06 a model that rejects streaming with JSON mode is retried without streaming and noStreamJson is cached', async () => {
  const calls = [];
  const f = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.stream) {
      return { ok: false, status: 400, headers: new Headers(), text: async () => JSON.stringify({ error: { message: 'stream is not supported with response_format json_object' } }) };
    }
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify({ choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] }) };
  };
  const store = {};
  const caps = { get: async (m) => store[m], set: async (m, patch) => { store[m] = { ...(store[m] || {}), ...patch }; } };
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: f, caps });
  assert.equal(r.text, '{}');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].stream, undefined);
  assert.ok(calls[1].response_format, 'JSON mode is kept; streaming is what goes');
  assert.equal(store['openai/gpt-oss-120b'].noStreamJson, true);
  // The next JSON call does not ask to stream; a non-JSON call still may.
  await callModel(req, { apiKey: KEY, settings, fetchImpl: f, caps });
  assert.equal(calls[2].stream, undefined);
  assert.equal(calls.length, 3);
});

// ------------------------------------------------------------------ GEN-11 / decision 34 budget

test('GEN-11 decision 34 budgetCheck: no caps is ok; unpriced asks; over the run or month cap reports the action', () => {
  assert.equal(budgetCheck({ estimateUsd: 5, budget: {} }).status, 'ok');
  assert.equal(budgetCheck({ estimateUsd: null, budget: { perRunUsd: 1 } }).status, 'unpriced');
  const run = budgetCheck({ estimateUsd: 0.5, budget: { perRunUsd: 0.1, action: 'block' } });
  assert.equal(run.status, 'over');
  assert.equal(run.action, 'block');
  assert.deepEqual(run.over, [{ cap: 'run', capUsd: 0.1, amountUsd: 0.5 }]);
  const month = budgetCheck({ estimateUsd: 0.5, monthSpentUsd: 9.8, budget: { monthlyUsd: 10 } });
  assert.deepEqual(month.over.map((o) => o.cap), ['month']);
  assert.equal(month.action, 'confirm');
  assert.equal(budgetCheck({ estimateUsd: 0.05, monthSpentUsd: 1, budget: { perRunUsd: 0.1, monthlyUsd: 10 } }).status, 'ok');
  assert.equal(budgetCheck({ estimateUsd: 1, budget: { perRunUsd: '', monthlyUsd: -3 } }).status, 'ok', 'empty or invalid caps are no caps');
});

test('decision 34 unpriced text states the cap cannot be verified and shows the token estimate', () => {
  const t = budgetText(budgetCheck({ estimateUsd: null, budget: { monthlyUsd: 5 } }), { inputTokens: 1200, outputTokens: 800 });
  assert.match(t, /cannot be verified/);
  assert.match(t, /2,000 tokens \(1,200 in, 800 out\)/);
  assert.match(t, /recorded as unknown/);
});

test('GEN-11 decision 37 unpriced models: no question without a cap, one with a cap; the cost is shown as unknown, never $0', async () => {
  const unpriced = { inputTokens: 1200, outputTokens: 800, costUsd: null, priceKnown: false };
  assert.equal(budgetCheck({ estimateUsd: null, budget: {} }).status, 'ok', 'no monetary cap: no confirmation');
  assert.equal(budgetCheck({ estimateUsd: null, budget: { perRunUsd: 1 } }).status, 'unpriced', 'a cap: confirm before the operation');
  assert.equal(estimateCostText(unpriced), 'unknown (price unavailable for this model)');
  assert.equal(estimateCostText({ costUsd: 0, priceKnown: false }), 'unknown (price unavailable for this model)');
  assert.equal(estimateCostText({ costUsd: 0.0123, priceKnown: true, priceVerified: true }), '$0.01');
  const pricing = defaultSettings().pricing;
  assert.match(unpricedNote('vendor/unpriced-model', pricing), /^Price unavailable for vendor\/unpriced-model: .*recorded as unknown/);
  assert.equal(unpricedNote(pricing[0].model, pricing), '');
  // One confirmation covers every batch of the operation: the confirmed run makes all its calls without asking again.
  const { run } = fakeRun({ settings: { budget: { perRunUsd: 1, monthlyUsd: null, action: 'confirm' } }, estimate: unpriced, approval: { confirmed: true } });
  for (const label of ['Batch 1 of 3', 'Batch 2 of 3', 'Batch 3 of 3']) await run.call({ task: 'testcases', model: 'vendor/unpriced-model', system: 's', user: 'u', label });
  const s = run.summary();
  assert.equal(s.calls.length, 3);
  assert.equal(s.costUsd, null);
  assert.ok(s.calls.every((c) => c.model === 'vendor/unpriced-model' && c.inputTokens > 0 && c.costUsd === null));
});

test('decision 34 allowance:the cap, or the confirmed estimate when the user went over; enforcement on actual spend', () => {
  const check = budgetCheck({ estimateUsd: 0.3, monthSpentUsd: 1, budget: { perRunUsd: 0.1, monthlyUsd: 2 } });
  const a = runAllowance(check, { estimateUsd: 0.3, monthSpentUsd: 1, confirmed: true });
  assert.deepEqual(a, { runUsd: 0.3, monthUsd: 2 });
  assert.equal(budgetStop(a, { runSpentUsd: 0.2, monthSpentUsd: 1.2 }), '');
  assert.match(budgetStop(a, { runSpentUsd: 0.31, monthSpentUsd: 1.31 }), /above its limit/);
  assert.match(budgetStop(a, { runSpentUsd: 0.1, monthSpentUsd: 2.5 }), /monthly limit/);
  assert.equal(budgetStop(a, { runSpentUsd: null, monthSpentUsd: 1 }), '', 'an unknown cost cannot be enforced');
});

test('decision 34 sumCost: unknown stays unknown, never zero; monthSpent reads this month', () => {
  assert.equal(sumCost(0.1, 0.2), 0.3);
  assert.equal(sumCost(0.1, null), null);
  assert.equal(sumCost(undefined, 0.2), 0.2);
  assert.equal(monthSpent({ months: { [monthKey()]: { costUsd: 1.5 } } }), 1.5);
  assert.equal(monthSpent(undefined), 0);
});

// ------------------------------------------------------------------ shared model-call wrapper

function fakeRun(over = {}) {
  const usage = [];
  const s = { ...defaultSettings(), ...over.settings };
  const answers = over.answers || [];
  const calls = [];
  const run = createRun({
    settings: s,
    apiKey: KEY,
    monthSpentUsd: over.monthSpentUsd || 0,
    estimate: over.estimate || { inputTokens: 100, outputTokens: 100, costUsd: 0.0001, priceKnown: true },
    approval: over.approval,
    callModel: async (r, d) => {
      calls.push({ r, d });
      d.onDelta({ chars: 10, text: '{"id":"TC-001"' });
      const a = answers.shift() || { text: '{}', usage: { inputTokens: 1000, outputTokens: 1000, reasoningTokens: 0, estimated: false } };
      return { truncated: false, durationMs: 5, ...a };
    },
    recordUsage: async (rec) => { usage.push(rec); },
    progress: over.progress,
    throttleMs: 0,
  });
  return { run, usage, calls };
}

test('decision 34 wrapper: every call streams when the setting is on, is recorded with model and cost, and adds up', async () => {
  const progress = [];
  const { run, usage, calls } = fakeRun({ progress: (t, d) => progress.push([t, d]) });
  await run.call({ task: 'testcases', model: 'openai/gpt-oss-120b', system: 's', user: 'u', label: 'Batch 1 of 2', data: { batch: 1, batches: 2 } });
  await run.call({ task: 'testcases', model: 'openai/gpt-oss-120b', system: 's', user: 'u', label: 'Batch 2 of 2' });
  assert.equal(calls[0].r.stream, true);
  assert.equal(usage.length, 2);
  assert.equal(usage[0].model, 'openai/gpt-oss-120b');
  const sum = run.summary();
  assert.equal(sum.calls.length, 2);
  assert.equal(sum.usage.inputTokens, 2000);
  assert.equal(sum.costUsd, Math.round(2 * (1000 * 0.33 + 1000 * 0.71) / 1e6 * 1e6) / 1e6);
  assert.match(progress[0][0], /^Batch 1 of 2: receiving, 14 characters, 1 case/);
  assert.equal(progress[0][1].batch, 1);
});

test('decision 34 wrapper: streaming off in settings sends stream:false; a missing usage is estimated and flagged', async () => {
  const { run, calls } = fakeRun({ settings: { stream: false }, answers: [{ text: 'x'.repeat(400), usage: null }] });
  const r = await run.call({ task: 'review', model: 'openai/gpt-oss-20b', system: 'abcd', user: 'efgh' });
  assert.equal(calls[0].r.stream, false);
  assert.deepEqual(r.usage, { inputTokens: 2, outputTokens: 100, reasoningTokens: 0, estimated: true });
});

test('decision 34 wrapper: a model without a price records the cost as unknown (null), never zero', async () => {
  const { run, usage } = fakeRun();
  const r = await run.call({ task: 'testcases', model: 'vendor/unpriced-model', system: 's', user: 'u' });
  assert.equal(r.costUsd, null);
  assert.equal(usage[0].costUsd, null);
  assert.equal(run.summary().costUsd, null);
  assert.equal(addRunTotals({ costUsd: 0.2, usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0 } }, run.summary()).costUsd, null);
});

test('GEN-11 decision 34 wrapper refuses to start: block over the cap; confirm without approval; unpriced without approval', () => {
  const budget = (b) => ({ settings: { budget: { perRunUsd: null, monthlyUsd: null, action: 'confirm', ...b } } });
  assert.throws(() => fakeRun({ ...budget({ perRunUsd: 0.00001, action: 'block' }) }), /blocked/);
  assert.throws(() => fakeRun({ ...budget({ perRunUsd: 0.00001 }) }), /Confirm the run/);
  assert.doesNotThrow(() => fakeRun({ ...budget({ perRunUsd: 0.00001 }), approval: { confirmed: true } }));
  assert.throws(() => fakeRun({ ...budget({ monthlyUsd: 1 }), estimate: { inputTokens: 1, outputTokens: 1, costUsd: null, priceKnown: false } }), /cannot be verified/);
  assert.doesNotThrow(() => fakeRun({ ...budget({ perRunUsd: 0.00001, action: 'block' }), estimate: { inputTokens: 1, outputTokens: 1, costUsd: null, priceKnown: false }, approval: { confirmed: true } }), 'unpriced asks even on block');
});

test('decision 34 wrapper enforces the cap on actual usage as calls complete: the next call is refused', async () => {
  // Estimate under the cap, but each call actually costs 0.00104; the cap is 0.0015.
  const { run } = fakeRun({ settings: { budget: { perRunUsd: 0.0015, monthlyUsd: null, action: 'confirm' } } });
  await run.call({ task: 'testcases', model: 'openai/gpt-oss-120b', system: 's', user: 'u' });
  await run.call({ task: 'testcases', model: 'openai/gpt-oss-120b', system: 's', user: 'u' });
  await assert.rejects(run.call({ task: 'testcases', model: 'openai/gpt-oss-120b', system: 's', user: 'u' }), (e) => e.code === 'budget' && /above its limit/.test(e.message));
  assert.equal(run.summary().calls.length, 2, 'each underlying call is still recorded');
});

// ------------------------------------------------------------------ GEN-06 batching

test('GEN-06 batching and distribution: batch counts add up to the totals for every type and priority', () => {
  for (const total of [11, 15, 25, 37, 50]) {
    for (const size of [5, 10, 25]) {
      const dist = computeDistribution(total, ['Functional', 'Negative', 'Boundary', 'Edge Case'], ['High', 'Medium', 'Low']);
      const plan = planBatches(total, size, dist);
      assert.equal(plan.reduce((a, b) => a + b.count, 0), total);
      assert.ok(plan.every((b) => b.count <= size));
      for (const key of ['byType', 'byPriority']) {
        const sum = {};
        for (const b of plan) {
          assert.equal(Object.values(b[key]).reduce((x, y) => x + y, 0), b.count, `${key} of batch ${b.index}`);
          for (const [k, v] of Object.entries(b[key])) sum[k] = (sum[k] || 0) + v;
        }
        assert.deepEqual(sum, dist[key]);
      }
      plan.forEach((b, i) => assert.equal(b.firstId, 1 + plan.slice(0, i).reduce((a, x) => a + x.count, 0)));
    }
  }
});

test('GEN-06 one batch when the total fits; IDs continue from startId; the batch size is clamped', () => {
  const dist = computeDistribution(8, ['Functional'], ['High']);
  assert.deepEqual(planBatches(8, 10, dist, 16), [{ index: 0, firstId: 16, count: 8, byType: { Functional: 8 }, byPriority: { High: 8 } }]);
  assert.equal(clampBatchSize(2), 5);
  assert.equal(clampBatchSize(99), 25);
  assert.equal(clampBatchSize('x'), 10);
});

test('GEN-06 spreadSequence interleaves types so each batch gets a fair slice, happy path first', () => {
  const seq = spreadSequence({ Functional: 2, Negative: 2, Boundary: 2 });
  assert.equal(seq[0], 'Functional');
  assert.deepEqual([...new Set(seq.slice(0, 3))].sort(), ['Boundary', 'Functional', 'Negative']);
});

test('LLM-09 default pricing stays in the table (wrapper costs rely on it)', () => {
  assert.ok(DEFAULT_PRICING.some((p) => p.model === 'openai/gpt-oss-120b'));
});
