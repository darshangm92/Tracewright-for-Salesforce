// Model client: LLM-01..05, LLM-07 (via json.js), LLM-10 interface, LLM-11 test key, LLM-12 dev base URL, and LLM-13
// (owner decision 65): the same request, retry and error rules for every cloud provider (Groq, Anthropic, OpenAI,
// Google Gemini, OpenRouter) and the local one. Anthropic's Messages API is translated in anthropic.js.
// Pure of chrome.*: storage access is injected so this module runs in Node tests.
import { NON_CHAT_MODEL_PATTERNS, TIMEOUT_DEFAULT_S, TIMEOUT_MIN_S, TIMEOUT_MAX_S } from '../../shared/constants.js';
import { redact } from '../../shared/redact.js';
import { stripThink } from './json.js';
import { outputCapFor } from './usage.js';
import { createSseParser, normalizeUsage } from './sse.js';
import { localModelName, checkLocalUrl, localModelNames, ollamaOriginsSetting } from '../../shared/local-model.js';
import { providerOf, providerInfo, providerShort, providerBaseUrl, providerModelName, providerChatModels } from '../../shared/providers.js';
import { anthropicHeaders, buildAnthropicBody, parseAnthropicMessage, createAnthropicSseParser } from './anthropic.js';

export class LlmError extends Error {
  /** @param {string} code @param {string} message @param {object} [extra] */
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    Object.assign(this, extra);
  }
}

/** LLM-12 Groq's base URL: the override is accepted only in dev mode and only for http://localhost. */
export function resolveBaseUrl(settings) {
  return providerBaseUrl('groq', settings);
}

/**
 * LLM-05 / LLM-13 Does an error answer say the key is not valid? HTTP 401 and 403 everywhere; Google answers an
 * invalid key with HTTP 400 and the reason API_KEY_INVALID.
 */
export function keyRejected(provider, status, text) {
  if (status === 401 || status === 403) return true;
  return provider === 'google' && status === 400 && /API key not valid|API_KEY_INVALID/i.test(String(text || ''));
}

/** LLM-05 / LLM-13 The error object of an answer: OpenAI-style `{error}`, Anthropic `{type:'error', error}`, Gemini `[{error}]`. */
function errorOf(payload) {
  const p = Array.isArray(payload) ? payload[0] : payload;
  return (p && typeof p.error === 'object' && p.error) || {};
}

/** LLM-03 reasoning_effort is sent only to openai/gpt-oss-* models. */
export function isReasoningModel(model) {
  return /^openai\/gpt-oss-/.test(model);
}

export function clampTimeout(s) {
  const n = Number(s) || TIMEOUT_DEFAULT_S;
  return Math.min(TIMEOUT_MAX_S, Math.max(TIMEOUT_MIN_S, n));
}

const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(new LlmError('cancelled', 'Cancelled.'));
  const t = setTimeout(resolve, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new LlmError('cancelled', 'Cancelled.')); }, { once: true });
});

/** Parse a retry-after header (seconds or HTTP date) into seconds. */
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, n);
  const d = Date.parse(value);
  if (!Number.isNaN(d)) return Math.max(0, (d - now) / 1000);
  return null;
}

const KNOWN_PARAMS = ['reasoning_effort', 'response_format', 'temperature', 'max_completion_tokens', 'max_tokens', 'stream_options', 'stream', 'top_p'];

/** LLM-05 Find which request parameter an "unsupported parameter" 400 names. */
export function unsupportedParamFrom(message, body) {
  const m = String(message || '');
  if (!/(unsupported|not supported|unknown|unrecognized|not allowed|invalid)/i.test(m)) return null;
  for (const p of KNOWN_PARAMS) {
    if (p in body && m.includes(p)) return p;
  }
  return null;
}

/**
 * LLM-01/03 Build the chat completion body.
 * @param {{model:string, system:string, user:string, json?:boolean}} req
 * @param {{temperature?:number, reasoningEffort?:string, maxTokens?:number, outputCaps?:object[]}} opts
 * @param {{unsupported?:string[]}} [caps] capability cache entry for the model
 */
export function buildRequestBody(req, opts, caps) {
  const cap = outputCapFor(req.model, opts.outputCaps);
  const body = {
    model: req.model,
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.user },
    ],
    temperature: Math.min(2, Math.max(0, opts.temperature ?? 0.2)),
    max_completion_tokens: Math.min(cap, opts.maxTokens || cap),
  };
  if (isReasoningModel(req.model) && ['low', 'medium', 'high'].includes(opts.reasoningEffort)) {
    body.reasoning_effort = opts.reasoningEffort;
  }
  if (req.json) body.response_format = { type: 'json_object' };
  for (const p of (caps && caps.unsupported) || []) delete body[p];
  return body;
}

/**
 * LLM-10 One interface for every model call.
 * callModel({task, model, system, user, json, stream, signal}) → {text, truncated, usage, durationMs}
 * LLM-06 `stream: true` reads server-sent events and reports each piece through `deps.onDelta`; only the full text is
 * parsed by the caller. A model that rejects streaming with JSON mode is retried once without streaming, and the
 * capability cache remembers it (`noStreamJson`), so later JSON calls to that model do not stream.
 * @param {{task:string, model:string, system:string, user:string, json?:boolean, stream?:boolean, signal?:AbortSignal}} req
 * @param {{apiKey:string, settings:any, fetchImpl?:typeof fetch, sleep?:Function,
 *          caps?:{get:(m:string)=>Promise<any>, set:(m:string, patch:any)=>Promise<void>},
 *          onStatus?:(s:string)=>void, onDelta?:(d:{chars:number, text:string})=>void, now?:()=>number}} deps
 */
export async function callModel(req, deps) {
  const fetchImpl = deps.fetchImpl || fetch;
  const sleep = deps.sleep || defaultSleep;
  const now = deps.now || Date.now;
  const settings = deps.settings || {};
  const onStatus = deps.onStatus || (() => {});
  // LLM-10 / owner decisions 49 and 50: a `local:` model goes to the loopback URL in Settings, with no key. The
  // request is the same masked request a cloud provider would get. A URL that is not this computer is refused before
  // any call. LLM-13: every other model goes to its provider, named in every message.
  const provider = providerOf(req.model);
  const local = provider === 'local';
  const info = local ? null : providerInfo(provider);
  const anthropic = !!(info && info.api === 'anthropic');
  const who = local ? 'Ollama' : providerShort(provider);
  let base;
  if (local) {
    if (!settings.local || !settings.local.enabled) throw new LlmError('local_off', 'Local models are off. Turn on "Local model (Ollama)" in Settings, or choose a cloud model.');
    const chk = checkLocalUrl(settings.local.url);
    if (!chk.ok) throw new LlmError('local_url', `${chk.error} Nothing was sent.`);
    base = chk.url;
  } else {
    if (!info) throw new LlmError('provider', `No provider is known for the model "${req.model}". Choose another model.`);
    if (!deps.apiKey) throw new LlmError('no_key', `No ${info.label} API key. Add it in Settings.`);
    base = providerBaseUrl(provider, settings);
  }
  const timeoutMs = clampTimeout(settings.timeoutSec) * 1000;
  const timeoutText = `${who} did not answer within ${timeoutMs / 1000} s. Lower Max cases, pick a faster model, or raise the timeout in Settings.`;
  const dropText = `The connection to ${who} dropped while reading the answer. Try again.`;
  const capEntry = deps.caps ? (await deps.caps.get(req.model)) || {} : {};
  const opts = {
    temperature: settings.temperature,
    reasoningEffort: settings.reasoningEffort,
    maxTokens: settings.maxTokens,
    outputCaps: settings.outputCaps,
  };
  const body = anthropic ? buildAnthropicBody(req, opts, capEntry) : buildRequestBody(req, opts, capEntry);
  // LLM-06 streaming, unless the cache says this model refuses it (always, or with JSON mode).
  if (req.stream && !(capEntry.unsupported || []).includes('stream') && !(req.json && capEntry.noStreamJson)) body.stream = true;
  if (local || (info && !anthropic && provider !== 'groq')) {
    // Ollama, OpenAI, Gemini and OpenRouter (OpenAI-compatible): the model by the provider's own name, the provider's
    // output limit parameter (`max_tokens` for Ollama, Gemini and OpenRouter), and usage in a streamed answer only
    // when asked for.
    body.model = local ? localModelName(req.model) : providerModelName(req.model);
    const param = local ? 'max_tokens' : info.maxTokensParam;
    if (param === 'max_tokens' && body.max_completion_tokens != null) { body.max_tokens = body.max_completion_tokens; delete body.max_completion_tokens; }
    if (body.stream && (local || info.streamUsage)) body.stream_options = { include_usage: true };
  }
  const headers = local ? { 'Content-Type': 'application/json' }
    : anthropic ? anthropicHeaders(deps.apiKey)
      : { 'Content-Type': 'application/json', Authorization: `Bearer ${deps.apiKey}` };
  const endpoint = `${base}/${anthropic ? 'messages' : 'chat/completions'}`;
  const onDelta = deps.onDelta || (() => {});

  const tries = { rate: 0, server: 0, json: 0, param: 0, stream: 0 };
  const started = now();

  for (;;) {
    if (req.signal && req.signal.aborted) throw new LlmError('cancelled', 'Cancelled.');
    const timeoutCtl = new AbortController();
    const timer = setTimeout(() => timeoutCtl.abort(), timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeoutCtl.signal]) : timeoutCtl.signal;
    let res;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
        // Owner decision 50: a local server that redirects elsewhere is not verifiably local; fail closed.
        ...(local ? { redirect: 'error' } : {}),
      });
    } catch (e) {
      clearTimeout(timer);
      if (req.signal && req.signal.aborted) throw new LlmError('cancelled', 'Cancelled.');
      if (timeoutCtl.signal.aborted) throw new LlmError('timeout', timeoutText);
      if (local) throw new LlmError('network', `Could not reach Ollama at ${base}. Start Ollama on this computer, check the URL in Settings > Local model, and try again.`);
      throw new LlmError('network', `Could not reach ${who}. Check your internet connection and try again. ` + redact(/** @type {Error} */ (e).message, [deps.apiKey]));
    }

    // LLM-06 A streamed answer: read the events as they arrive. Errors still come back as plain JSON.
    if (res.ok && body.stream && /event-stream/i.test((res.headers && res.headers.get('content-type')) || '')) {
      const parser = anthropic ? createAnthropicSseParser() : createSseParser();
      try {
        if (res.body && res.body.getReader) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            parser.feed(decoder.decode(value, { stream: true }));
            onDelta({ chars: parser.state.text.length, text: parser.state.text });
          }
          parser.feed(decoder.decode());
        } else {
          parser.feed(await res.text());
        }
        parser.end();
      } catch (e) {
        clearTimeout(timer);
        if (req.signal && req.signal.aborted) throw new LlmError('cancelled', 'Cancelled.');
        if (timeoutCtl.signal.aborted) throw new LlmError('timeout', timeoutText);
        throw new LlmError('network', dropText);
      }
      clearTimeout(timer);
      const st = parser.state;
      if (st.error) throw new LlmError('api', `${who} reported an error while streaming: ${redact(st.error.message, [deps.apiKey])}`);
      if (!st.text && !st.finishReason) throw new LlmError('bad_response', `${who} returned an empty answer. Try again.`);
      return {
        text: stripThink(st.text),
        truncated: st.finishReason === 'length',
        usage: normalizeUsage(st.usage),
        durationMs: now() - started,
        model: req.model,
        streamed: true,
        ...(local ? { local: true } : {}),
      };
    }

    let payloadText = '';
    try { payloadText = await res.text(); } catch (e) {
      clearTimeout(timer);
      if (req.signal && req.signal.aborted) throw new LlmError('cancelled', 'Cancelled.');
      if (timeoutCtl.signal.aborted) throw new LlmError('timeout', timeoutText);
      throw new LlmError('network', dropText);
    }
    clearTimeout(timer);
    let payload = null;
    try { payload = JSON.parse(payloadText); } catch { /* non-JSON error page */ }

    if (res.ok && anthropic) {
      const m = parseAnthropicMessage(payload);
      if (!m) throw new LlmError('bad_response', `${who} returned an empty answer. Try again.`);
      return {
        text: stripThink(m.text),
        truncated: m.truncated,
        usage: normalizeUsage(m.usageRaw),
        durationMs: now() - started,
        model: req.model,
      };
    }
    if (res.ok) {
      const choice = payload && payload.choices && payload.choices[0];
      if (!choice) throw new LlmError('bad_response', `${who} returned an empty answer. Try again.`);
      const usageRaw = (payload.usage && payload.usage.prompt_tokens != null ? payload.usage : null)
        || (payload.x_groq && payload.x_groq.usage) || null;
      const usage = normalizeUsage(usageRaw);
      return {
        text: stripThink((choice.message && choice.message.content) || ''),
        truncated: choice.finish_reason === 'length',
        usage,
        durationMs: now() - started,
        model: req.model,
        ...(local ? { local: true } : {}),
      };
    }

    const status = res.status;
    const err = errorOf(payload);
    const apiMsg = redact(err.message || payloadText.slice(0, 300), [deps.apiKey]);
    const code = typeof err.code === 'string' ? err.code : '';

    if (local && (status === 401 || status === 403)) {
      // Owner decision 50: Ollama answers 403 to an extension origin it was not told to allow.
      throw new LlmError('local_origin', `Ollama refused the request from this extension (HTTP ${status}). Allow this extension's origin only: set ${ollamaOriginsSetting(deps.extensionOrigin)} for Ollama, restart Ollama, and try again. Settings > Local model shows how.`, { status });
    }
    if (keyRejected(provider, status, payloadText)) throw new LlmError('auth', `${who} rejected the API key. Check it in Settings.`, { status, keyInvalid: true });
    if (status === 402) throw new LlmError('credits', `${who} says the account has no credits for this request (HTTP 402). Add credits with ${who}, or choose another model.`, { status });
    if (local && (status === 404 || code === 'model_not_found')) {
      throw new LlmError('model_not_found', `Ollama does not have the model "${body.model}". Run "ollama pull ${body.model}" on this computer, then refresh the local model list in Settings.`, { status });
    }
    if (status === 404 || code === 'model_not_found') throw new LlmError('model_not_found', 'Model not found. Refresh the model list.', { status });
    if (status === 413) {
      // Decision 82 (3): the provider's error and the request's size go with the error for the evaluation's
      // diagnostics. The extension shows the message only and stores none of this. Decision 158: the text names only
      // settings that exist, for test cases and for scripts, and holds for a local model too.
      throw new LlmError('too_large', 'Request too large for this model or plan. Mark steps you do not need "Ignore for generation". For test cases, lower Max cases; for scripts, select fewer test cases.', {
        status,
        providerError: { type: typeof err.type === 'string' ? err.type : '', code, message: apiMsg },
        request: { maxOutputTokens: body.max_completion_tokens ?? body.max_tokens ?? null, bodyBytes: new TextEncoder().encode(JSON.stringify(body)).length },
        retryAfterS: parseRetryAfter(res.headers && res.headers.get('retry-after'), now()),
      });
    }
    if (status === 429) {
      const wait = parseRetryAfter(res.headers.get('retry-after'), now());
      if (wait != null && wait <= 20 && tries.rate < 2) {
        tries.rate++;
        for (let left = Math.ceil(wait); left > 0; left--) {
          onStatus(`${who} rate limit reached. Retrying in ${left} s (attempt ${tries.rate} of 2)...`);
          await sleep(1000, req.signal);
        }
        if (wait === 0) await sleep(0, req.signal);
        continue;
      }
      const when = wait != null ? ` Try again in ${Math.ceil(wait)} s.` : ' Wait a minute and try again.';
      throw new LlmError('rate_limited', `${who} rate limit reached.` + when, { status, retryAfterS: wait });
    }
    if (status >= 500) {
      if (tries.server < 1) {
        tries.server++;
        onStatus(`${who} had a server error. Retrying in 2 s...`);
        await sleep(2000, req.signal);
        continue;
      }
      throw new LlmError('server', `${who} is having problems (HTTP ${status}). Try again in a few minutes.`, { status });
    }
    if (status === 400) {
      // LLM-06 The model refuses streaming (with JSON mode, or at all): retry once without it and remember.
      if (body.stream && /\bstream(ing)?\b/i.test(apiMsg) && tries.stream < 1) {
        tries.stream++;
        delete body.stream;
        delete body.stream_options;
        if (deps.caps) {
          if (body.response_format) {
            capEntry.noStreamJson = true;
            await deps.caps.set(req.model, { noStreamJson: true });
          } else {
            const unsupported = Array.from(new Set([...(capEntry.unsupported || []), 'stream']));
            capEntry.unsupported = unsupported;
            await deps.caps.set(req.model, { unsupported });
          }
        }
        onStatus('This model does not stream this kind of answer. Retrying without streaming...');
        continue;
      }
      if (code === 'json_validate_failed' && body.response_format && tries.json < 1) {
        tries.json++;
        delete body.response_format;
        onStatus('The model produced invalid JSON in JSON mode. Retrying without JSON mode...');
        continue;
      }
      const param = unsupportedParamFrom(apiMsg, body);
      if (param && tries.param < 3) {
        tries.param++;
        delete body[param];
        if (deps.caps) {
          const unsupported = Array.from(new Set([...(capEntry.unsupported || []), param]));
          capEntry.unsupported = unsupported;
          await deps.caps.set(req.model, { unsupported });
        }
        onStatus(`This model does not support "${param}". Retrying without it...`);
        continue;
      }
    }
    throw new LlmError('api', `${who} returned an error (HTTP ${status}): ${apiMsg || 'no details'}`, { status });
  }
}

/** LLM-02 Keep active chat models only. */
export function filterChatModels(data) {
  return (data || [])
    .filter((m) => m && m.id && m.active !== false)
    .filter((m) => !NON_CHAT_MODEL_PATTERNS.some((p) => m.id.toLowerCase().includes(p)))
    .map((m) => ({ id: m.id, ownedBy: m.owned_by || '', contextWindow: m.context_window || null, maxCompletionTokens: m.max_completion_tokens || null }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * LLM-02 refresh and LLM-11 test key: GET /models. LLM-13: for every cloud provider (`deps.provider`, default Groq).
 * Anthropic takes its key headers and pages (one page of up to 1000 is read); OpenRouter lists models without a key,
 * so its key is checked first (GET /key).
 * @param {{provider?:string, apiKey:string, settings:any, fetchImpl?:typeof fetch}} deps
 * @returns {Promise<{id:string}[]>}
 */
export async function listModels(deps) {
  const fetchImpl = deps.fetchImpl || fetch;
  const provider = deps.provider || 'groq';
  const info = providerInfo(provider);
  if (!info) throw new LlmError('provider', 'Unknown model provider.');
  const who = providerShort(provider);
  if (!deps.apiKey) throw new LlmError('no_key', `No ${info.label} API key. Add it in Settings.`);
  const base = providerBaseUrl(provider, deps.settings);
  const headers = info.api === 'anthropic' ? anthropicHeaders(deps.apiKey) : { Authorization: `Bearer ${deps.apiKey}` };
  delete headers['Content-Type'];
  const get = async (url) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20000);
    let res;
    try {
      res = await fetchImpl(url, { headers, signal: ctl.signal });
    } catch (e) {
      throw new LlmError('network', `Could not reach ${who}. Check your internet connection and try again.`);
    } finally {
      clearTimeout(t);
    }
    let text = '';
    try { text = await res.text(); } catch { /* empty */ }
    if (keyRejected(provider, res.status, text)) throw new LlmError('auth', `${who} rejected the API key. Check it in Settings.`, { status: res.status, keyInvalid: true });
    if (!res.ok) throw new LlmError('api', `${who} returned an error (HTTP ${res.status}) while listing models. Try again later.`, { status: res.status });
    try { return JSON.parse(text); } catch { throw new LlmError('bad_response', `${who} did not answer with a model list. Try again later.`); }
  };
  if (provider === 'openrouter') await get(`${base}/key`);
  const json = await get(provider === 'anthropic' ? `${base}/models?limit=1000` : `${base}/models`);
  return provider === 'groq' ? filterChatModels(json.data) : providerChatModels(provider, json);
}

/**
 * LLM-10 / owner decision 50 "Refresh local models": GET <local URL>/models from the loopback server in Settings.
 * No key is sent. A URL that is not this computer, or a redirect, fails closed.
 * @param {{settings:any, fetchImpl?:typeof fetch}} deps
 * @returns {Promise<{url:string, models:string[]}>}
 */
export async function listLocalModels(deps) {
  const fetchImpl = deps.fetchImpl || fetch;
  const l = (deps.settings && deps.settings.local) || {};
  const chk = checkLocalUrl(l.url);
  if (!chk.ok) throw new LlmError('local_url', `${chk.error} Nothing was sent.`);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  let res;
  try {
    res = await fetchImpl(`${chk.url}/models`, { signal: ctl.signal, redirect: 'error' });
  } catch {
    throw new LlmError('network', `Could not reach Ollama at ${chk.url}. Start Ollama on this computer, check the URL, and try again.`);
  } finally {
    clearTimeout(t);
  }
  if (res.status === 403) throw new LlmError('local_origin', `Ollama refused the request from this extension (HTTP 403). Allow this extension's origin only: set ${ollamaOriginsSetting(deps.extensionOrigin)} for Ollama and restart it.`);
  if (!res.ok) throw new LlmError('api', `The local server returned an error (HTTP ${res.status}) while listing models. Check that the URL is Ollama's OpenAI-compatible API (ending in /v1).`);
  let json;
  try { json = await res.json(); } catch { throw new LlmError('bad_response', 'The local server did not answer with a model list. Check that the URL is Ollama\'s OpenAI-compatible API (ending in /v1).'); }
  return { url: chk.url, models: localModelNames(json) };
}
