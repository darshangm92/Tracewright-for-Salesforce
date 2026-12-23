import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  callModel, listModels, buildRequestBody, resolveBaseUrl, filterChatModels, parseRetryAfter, unsupportedParamFrom, clampTimeout,
} from '../background/llm/groq.js';
import { redact } from '../shared/redact.js';
import { DEFAULT_OUTPUT_CAPS } from '../shared/constants.js';

const KEY = 'gsk_testkey1234567890abcdef';
const settings = { temperature: 0.2, reasoningEffort: 'medium', outputCaps: DEFAULT_OUTPUT_CAPS, timeoutSec: 30 };
const req = { task: 'testcases', model: 'openai/gpt-oss-120b', system: 'S', user: 'U', json: true };

/** Fake fetch returning queued responses and recording requests. */
function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    const headers = new Headers(r.headers || {});
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers,
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
      json: async () => r.body,
    };
  };
  fn.calls = calls;
  return fn;
}

const okBody = (content, finish = 'stop', usage = { prompt_tokens: 10, completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 5 } }) => ({
  choices: [{ message: { content }, finish_reason: finish }], usage,
});
const noSleep = async () => {};

test('LLM-01 POSTs to chat/completions with a Bearer key, one system and one user message', async () => {
  const f = fakeFetch([{ status: 200, body: okBody('{"a":1}') }]);
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: f, sleep: noSleep });
  assert.equal(f.calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(f.calls[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(f.calls[0].body.messages.map((m) => m.role), ['system', 'user']);
  assert.equal(r.text, '{"a":1}');
  assert.equal(r.truncated, false);
  assert.deepEqual(r.usage, { inputTokens: 10, outputTokens: 20, reasoningTokens: 5, estimated: false });
});

test('LLM-03 body: temperature, reasoning_effort only for gpt-oss, capped max_completion_tokens, json mode', () => {
  const b = buildRequestBody(req, { ...settings, maxTokens: 999999 });
  assert.equal(b.reasoning_effort, 'medium');
  assert.equal(b.max_completion_tokens, 65536);
  assert.deepEqual(b.response_format, { type: 'json_object' });
  const q = buildRequestBody({ ...req, model: 'qwen/qwen3.8-27b', json: false }, { ...settings, temperature: 5 });
  assert.equal(q.reasoning_effort, undefined);
  assert.equal(q.max_completion_tokens, 16384);
  assert.equal(q.temperature, 2);
  assert.equal(q.response_format, undefined);
  const c = buildRequestBody(req, settings, { unsupported: ['reasoning_effort', 'temperature'] });
  assert.equal(c.reasoning_effort, undefined);
  assert.equal(c.temperature, undefined);
});

test('LLM-04 think blocks are stripped and LLM-05 length finish marks truncation', async () => {
  const f = fakeFetch([{ status: 200, body: okBody('<think>x</think>{"a":1}', 'length') }]);
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: f, sleep: noSleep });
  assert.equal(r.text, '{"a":1}');
  assert.equal(r.truncated, true);
});

test('LLM-06 usage falls back to x_groq.usage', async () => {
  const body = { choices: [{ message: { content: 'x' }, finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 3, completion_tokens: 4 } } };
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: fakeFetch([{ status: 200, body }]), sleep: noSleep });
  assert.equal(r.usage.inputTokens, 3);
});

test('LLM-05 401/403 and 404/model_not_found and 413 messages', async () => {
  const run = (status, body = {}) => callModel(req, { apiKey: KEY, settings, fetchImpl: fakeFetch([{ status, body }]), sleep: noSleep });
  await assert.rejects(run(401), /Groq rejected the API key\. Check it in Settings\./);
  await assert.rejects(run(403), /Groq rejected the API key/);
  await assert.rejects(run(404), /Model not found\. Refresh the model list\./);
  await assert.rejects(run(400, { error: { code: 'model_not_found', message: 'x' } }), /Model not found/);
  // Decision 158: no screenshot setting (decision 39: screenshots are never sent); a local model gets the same advice.
  const TOO_LARGE = 'Request too large for this model or plan. Mark steps you do not need "Ignore for generation". For test cases, lower Max cases; for scripts, select fewer test cases.';
  await assert.rejects(run(413), { code: 'too_large', message: TOO_LARGE });
  await assert.rejects(callModel({ ...req, model: 'local:llama3.2:3b' }, { settings: { ...settings, local: { enabled: true, url: 'http://localhost:11434/v1' } }, fetchImpl: fakeFetch([{ status: 413, body: {} }]), sleep: noSleep }), { code: 'too_large', message: TOO_LARGE });
});

test('LLM-05 429 with retry-after ≤ 20 s waits with a countdown and retries up to 2 times', async () => {
  const f = fakeFetch([
    { status: 429, headers: { 'retry-after': '2' }, body: {} },
    { status: 429, headers: { 'retry-after': '1' }, body: {} },
    { status: 200, body: okBody('ok') },
  ]);
  const statuses = [];
  const slept = [];
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: f, sleep: async (ms) => { slept.push(ms); }, onStatus: (s) => statuses.push(s) });
  assert.equal(r.text, 'ok');
  assert.equal(f.calls.length, 3);
  assert.deepEqual(slept, [1000, 1000, 1000]);
  assert.match(statuses[0], /Retrying in 2 s \(attempt 1 of 2\)/);
});

test('LLM-05 429 after 2 retries, or with a long wait, reports the wait time', async () => {
  const long = fakeFetch([{ status: 429, headers: { 'retry-after': '45' }, body: {} }]);
  await assert.rejects(callModel(req, { apiKey: KEY, settings, fetchImpl: long, sleep: noSleep }), /Try again in 45 s/);
  const thrice = fakeFetch([1, 2, 3].map(() => ({ status: 429, headers: { 'retry-after': '1' }, body: {} })));
  await assert.rejects(callModel(req, { apiKey: KEY, settings, fetchImpl: thrice, sleep: noSleep }), /rate limit/);
  assert.equal(thrice.calls.length, 3);
});

test('LLM-05 5xx retries once after 2 s', async () => {
  const slept = [];
  const f = fakeFetch([{ status: 503, body: {} }, { status: 200, body: okBody('ok') }]);
  const r = await callModel(req, { apiKey: KEY, settings, fetchImpl: f, sleep: async (ms) => { slept.push(ms); } });
  assert.equal(r.text, 'ok');
  assert.deepEqual(slept, [2000]);
  const f2 = fakeFetch([{ status: 500, body: {} }, { status: 502, body: {} }]);
  await assert.rejects(callModel(req, { apiKey: KEY, settings, fetchImpl: f2, sleep: noSleep }), /HTTP 502/);
});

test('LLM-05 json_validate_failed retries once without response_format', async () => {
  const f = fakeFetch([{ status: 400, body: { error: { code: 'json_validate_failed', message: 'bad' } } }, { status: 200, body: okBody('{"a":1}') }]);
  await callModel(req, { apiKey: KEY, settings, fetchImpl: f, sleep: noSleep });
  assert.ok(f.calls[0].body.response_format);
  assert.equal(f.calls[1].body.response_format, undefined);
});

test('LLM-05 unsupported parameter is dropped, cached for the model, and retried once', async () => {
  const cache = {};
  const caps = { get: async (m) => cache[m], set: async (m, p) => { cache[m] = { ...(cache[m] || {}), ...p }; } };
  const f = fakeFetch([
    { status: 400, body: { error: { message: '`reasoning_effort` is not supported with this model' } } },
    { status: 200, body: okBody('ok') },
  ]);
  await callModel(req, { apiKey: KEY, settings, fetchImpl: f, sleep: noSleep, caps });
  assert.equal(f.calls[1].body.reasoning_effort, undefined);
  assert.deepEqual(cache['openai/gpt-oss-120b'].unsupported, ['reasoning_effort']);
  const f2 = fakeFetch([{ status: 200, body: okBody('ok') }]);
  await callModel(req, { apiKey: KEY, settings, fetchImpl: f2, sleep: noSleep, caps });
  assert.equal(f2.calls[0].body.reasoning_effort, undefined, 'capability cache applied on the next call');
  assert.equal(unsupportedParamFrom('property temperature is unsupported', { temperature: 1 }), 'temperature');
  assert.equal(unsupportedParamFrom('quota exceeded', { temperature: 1 }), null);
});

test('LLM-05 timeout via AbortController, and cancel', async () => {
  const hang = (url, init) => new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  await assert.rejects(callModel(req, { apiKey: KEY, settings: { ...settings, timeoutSec: 10 }, fetchImpl: hang, sleep: noSleep, now: Date.now }).catch((e) => { throw e; }), /did not answer within 10 s/);
  const ctl = new AbortController();
  const p = callModel({ ...req, signal: ctl.signal }, { apiKey: KEY, settings, fetchImpl: hang, sleep: noSleep });
  ctl.abort();
  await assert.rejects(p, (e) => e.code === 'cancelled');
  assert.equal(clampTimeout(5), 10);
  assert.equal(clampTimeout(999), 280);
});

test('LLM-05 no key and network errors', async () => {
  await assert.rejects(callModel(req, { apiKey: '', settings }), /No Groq API key/);
  await assert.rejects(callModel(req, { apiKey: KEY, settings, fetchImpl: fakeFetch([new TypeError('fetch failed')]), sleep: noSleep }), /Could not reach Groq/);
});

test('SEC-01 error messages never contain the key', async () => {
  const f = fakeFetch([{ status: 400, body: { error: { message: `invalid header Bearer ${KEY} for key ${KEY}` } } }]);
  await assert.rejects(callModel(req, { apiKey: KEY, settings, fetchImpl: f, sleep: noSleep }), (e) => !e.message.includes(KEY) && /redacted/.test(e.message));
  assert.equal(redact(`Authorization: Bearer abc.def-123 and gsk_ABCDEFGH12345678`), 'Authorization: Bearer [redacted] and [redacted]');
});

test('LLM-12 base URL override only in dev mode and only for http://localhost', () => {
  assert.equal(resolveBaseUrl({}), 'https://api.groq.com/openai/v1');
  assert.equal(resolveBaseUrl({ dev: { enabled: false, baseUrl: 'http://localhost:4320/openai/v1' } }), 'https://api.groq.com/openai/v1');
  assert.equal(resolveBaseUrl({ dev: { enabled: true, baseUrl: 'http://localhost:4320/openai/v1/' } }), 'http://localhost:4320/openai/v1');
  assert.equal(resolveBaseUrl({ dev: { enabled: true, baseUrl: 'https://evil.example.com' } }), 'https://api.groq.com/openai/v1');
  assert.equal(resolveBaseUrl({ dev: { enabled: true, baseUrl: 'http://localhost.evil.com/x' } }), 'https://api.groq.com/openai/v1');
});

test('LLM-02 model refresh keeps active chat models only', () => {
  const out = filterChatModels([
    { id: 'openai/gpt-oss-120b', active: true }, { id: 'whisper-large-v3', active: true }, { id: 'meta-llama/llama-guard-4-12b' },
    { id: 'groq/compound', active: true }, { id: 'qwen/qwen3.8-27b', active: false }, { id: 'openai/gpt-oss-20b' }, { id: 'playai-tts' },
  ]);
  assert.deepEqual(out.map((m) => m.id), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
});

test('LLM-11 test key lists models; 401 gives the key message', async () => {
  const f = fakeFetch([{ status: 200, body: { data: [{ id: 'openai/gpt-oss-20b', active: true }] } }]);
  const models = await listModels({ apiKey: KEY, settings, fetchImpl: f });
  assert.equal(models.length, 1);
  assert.equal(f.calls[0].url, 'https://api.groq.com/openai/v1/models');
  await assert.rejects(listModels({ apiKey: KEY, settings, fetchImpl: fakeFetch([{ status: 401, body: {} }]) }), /rejected the API key/);
});

test('LLM-05 retry-after parsing: seconds and HTTP dates', () => {
  assert.equal(parseRetryAfter('7'), 7);
  assert.equal(parseRetryAfter('0.5'), 0.5);
  assert.equal(parseRetryAfter(new Date(10_000).toUTCString(), 0), 10);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter('soon'), null);
});
