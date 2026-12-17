// EVAL-01 / owner decision 95: what a provider said about its limits, and what one request asks for. Evaluation only:
// the extension's client and its retry rules (LLM-05, LLM-06) are not changed; this module reads the HTTP answer next
// to the client. Two kinds of numbers are never mixed: `provider` holds what the provider reported, `estimate` what is
// counted here (characters / 4, LLM-08). Nothing here changes a request, a setting or a score.
import { estimateTokens, outputCapFor } from '../../background/llm/usage.js';
import { sanitizeProviderText } from './diagnostics.js';

const num = (re, text) => { const m = re.exec(text); return m ? Number(m[1].replace(/,/g, '')) : null; };
const word = (v) => (typeof v === 'string' && /^[\w.-]{1,60}$/.test(v) ? v : '');

/** Decision 95 The kinds of limit that are told apart. `undetermined`: the provider's answer does not say. */
export const LIMIT_LABELS = Object.freeze({
  'request-size': 'request-size limit',
  'tokens-per-minute': 'tokens-per-minute limit',
  'tokens-per-day': 'tokens-per-day limit',
  'requests-per-minute': 'requests-per-minute limit',
  'requests-per-day': 'requests-per-day limit',
  'provider-capacity': 'provider out of capacity',
  'temporary-rate-limit': 'temporary rate limit, period not stated',
  undetermined: 'limit not stated by the provider',
});

const WORDS = [
  ['request-size', /context[_ ](?:length|window)|maximum context|payload too large|entity too large|request_too_large|request body|maximum (?:allowed )?(?:request )?(?:size|bytes)/i],
  ['tokens-per-day', /tokens? per day|\bTPD\b/i],
  ['requests-per-day', /requests? per day|\bRPD\b/i],
  ['tokens-per-minute', /tokens? per minute|\b[IO]?TPM\b/i],
  ['requests-per-minute', /requests? per minute|\bRPM\b/i],
  ['provider-capacity', /over capacity|at capacity|capacity exceeded|insufficient capacity|overloaded/i],
];

/**
 * Decision 95 Which limit refused a request? Only the provider's own words, error type or status decide; a token
 * count or a wait never does. An error type that says "tokens" without a period stays undetermined.
 * @returns {{kind:keyof typeof LIMIT_LABELS, basis:string}}
 */
export function classifyLimit({ status = 0, message = '', type = '', code = '' }) {
  for (const [kind, re] of WORDS) if (re.test(message)) return { kind, basis: 'provider message' };
  for (const [kind, re] of WORDS) if (re.test(`${type} ${code}`)) return { kind, basis: 'provider error type' };
  if (status === 498 || status === 503 || status === 529) return { kind: 'provider-capacity', basis: `HTTP ${status}` };
  if (status === 429) return { kind: 'temporary-rate-limit', basis: 'HTTP 429' };
  return { kind: 'undetermined', basis: 'the provider gave no reason' };
}

const LIMIT_HEADER = /^(?:x-ratelimit-(?:limit|remaining|reset)-[\w-]{1,40}|anthropic-ratelimit-[\w-]{1,60}|retry-after)$/i;

/** Decision 95 The rate-limit headers of an answer, by the provider's own names; numbers, durations and times only. */
export function limitHeaders(headers) {
  const out = {};
  if (!headers || typeof headers.forEach !== 'function') return out;
  headers.forEach((v, k) => { if (LIMIT_HEADER.test(k) && /^[\d.:a-zT+-]{1,40}$/i.test(v) && /\d/.test(v)) out[k.toLowerCase()] = v; });
  return out;
}

const REFUSED = new Set([413, 429, 498, 503, 529]);

/**
 * Decision 95 A `fetch` that keeps what the last answer said: its status, rate-limit headers, the size of the request
 * and, for a refusal, the provider's error object. The answer itself reaches the client untouched.
 */
export function observingFetch(fetchImpl) {
  const seen = { last: null, refusals: [] };
  const observed = async (url, init) => {
    const res = await fetchImpl(url, init);
    const x = { status: res.status, headers: limitHeaders(res.headers), bodyBytes: null, outputLimit: null };
    try {
      const body = JSON.parse(init.body);
      x.bodyBytes = new TextEncoder().encode(init.body).length;
      x.outputLimit = body.max_completion_tokens ?? body.max_tokens ?? null;
    } catch { /* not a JSON request */ }
    if (REFUSED.has(res.status) && typeof res.clone === 'function') {
      try {
        const p = JSON.parse(await res.clone().text());
        const e = (Array.isArray(p) ? p[0] : p).error;
        if (e && typeof e === 'object') x.error = { type: String(e.type || ''), code: String(e.code || ''), message: String(e.message || '') };
      } catch { /* no JSON error */ }
    }
    seen.last = x;
    if (REFUSED.has(res.status)) seen.refusals.push(x);
    return res;
  };
  return { fetch: observed, seen };
}

/**
 * Decision 95 The stored record of one refused request: the stage, the limit, the provider's sanitized words and
 * numbers, and the local estimate, apart. `oversized`: the provider counts more for this request alone than its limit
 * allows, so sending the same request again at once cannot help.
 * @param {{status:number, headers?:object, outputLimit?:number|null, bodyBytes?:number|null,
 *   error?:{type:string, code:string, message:string}}} x
 * @param {{task:string, model:string, system:string, user:string}} req
 */
export function refusalRecord(x, req, opts = {}) {
  const e = x.error || { type: '', code: '', message: '' };
  const raw = e.message;
  const limit = num(/\blimit:?\s*([\d,]+)/i, raw);
  const used = num(/\bused:?\s*(?:about\s*)?([\d,]+)/i, raw);
  const requested = num(/\brequested:?\s*(?:about\s*)?([\d,]+)/i, raw);
  const c = classifyLimit({ status: x.status, message: raw, type: word(e.type), code: word(e.code) });
  return {
    stage: req.task,
    status: x.status,
    ...c,
    oversized: x.status === 413 || c.kind === 'request-size' || (limit != null && requested != null && requested > limit),
    provider: {
      ...(limit != null ? { limit } : {}),
      ...(used != null ? { used } : {}),
      ...(requested != null ? { requested } : {}),
      ...(x.headers && Object.keys(x.headers).length ? { headers: x.headers } : {}),
      type: word(e.type),
      code: word(e.code),
      message: sanitizeProviderText(raw, { secrets: opts.secrets, model: String(req.model || ''), request: `${req.system}\n${req.user}` }),
    },
    estimate: { inputTokens: estimateTokens(req.system) + estimateTokens(req.user) },
    request: { outputLimit: x.outputLimit ?? null, bytes: x.bodyBytes ?? null },
  };
}

/** Decision 95 One line for the terminal and the report. */
export function refusalLine(r) {
  const p = r.provider;
  const told = [p.limit != null && `limit ${p.limit}`, p.used != null && `used ${p.used}`, p.requested != null && `requested ${p.requested}`].filter(Boolean).join(', ');
  const heads = Object.entries(p.headers || {}).map(([k, v]) => `${k} ${v}`).join(', ');
  return `HTTP ${r.status} at the ${r.stage} request: ${LIMIT_LABELS[r.kind]} (${r.basis}). Provider-reported: ${told || 'no numbers'}${heads ? `; headers ${heads}` : ''}${p.message ? `; "${p.message}"` : ''}. Estimated here: ${r.estimate.inputTokens} input tokens. Sent: output limit ${r.request.outputLimit ?? 'unknown'}${r.request.bytes != null ? `, ${r.request.bytes} bytes` : ''}`;
}

// ------------------------------------------------------------------ what a request is made of

const GROUPS = [
  ['systemInstructions', null],
  ['recordingEvidence', /^(?:Salesforce context|Recorded steps|Page fields|Page snapshot|External files|Running user|.* snapshot)/i],
  ['generatedCases', /^(?:Selected test cases|Cases that already exist)/i],
  ['reference', /^Reference script/i],
];

/**
 * Decision 95 Estimated input tokens of one request by part: the system instructions, the recording evidence, the
 * generated test cases, the reference script and the rest (story, packs, target). Estimates (characters / 4); the
 * provider's count of the whole request is reported next to them, never spread over the parts as if it were known.
 */
export function promptParts(system, user) {
  const out = { systemInstructions: estimateTokens(system), recordingEvidence: 0, generatedCases: 0, reference: 0, other: 0 };
  for (const block of String(user || '').split(/^(?=## )/m)) {
    const head = (/^## ([^\n]*)/.exec(block) || [])[1] || '';
    const g = GROUPS.find(([, re]) => re && re.test(head));
    out[g ? g[0] : 'other'] += estimateTokens(block);
  }
  return { ...out, total: estimateTokens(system) + estimateTokens(user) };
}

/**
 * Decision 95 Is an answer whole? `cut-off`: the provider says it stopped at the output limit. `incomplete`: it does
 * not say so, but the JSON object never ends (or there is none). Anything else, malformed JSON included, is `complete`:
 * its quality is scored elsewhere.
 * @returns {{status:'complete'|'cut-off'|'incomplete'|'empty', reason?:string}}
 */
export function responseCompleteness(text, truncated) {
  if (truncated) return { status: 'cut-off', reason: 'the provider stopped at the output limit' };
  const s = String(text || '');
  if (!s.trim()) return { status: 'empty', reason: 'the answer has no text' };
  const at = s.indexOf('{');
  if (at < 0) return { status: 'incomplete', reason: 'the answer has no JSON object' };
  let depth = 0;
  let str = false;
  for (let i = at; i < s.length; i++) {
    const c = s[i];
    if (str) { if (c === '\\') i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') { depth--; if (!depth) return { status: 'complete' }; }
  }
  return { status: 'incomplete', reason: str ? 'the answer ends inside a text' : 'the JSON object is not closed' };
}

/** Decision 95 The generation settings of a run: two results are comparable only when these are the same. */
export function generationSettings(settings, model) {
  const cap = outputCapFor(model, settings.outputCaps);
  return { temperature: settings.temperature, reasoningEffort: settings.reasoningEffort, outputLimit: Math.min(cap, settings.maxTokens || cap), stream: !!settings.stream };
}
