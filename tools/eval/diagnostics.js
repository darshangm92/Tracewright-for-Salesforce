// EVAL-01 / owner decision 82 (3): what an HTTP 413 was about, without credentials or request content. The extension's
// client attaches the provider's error object and two numbers of the request to its LlmError (code `too_large`); this
// module turns them into a record that is safe to store: sizes, the request stage, the sanitized provider message,
// and whether the evidence says provider capacity (a token rate or plan limit) or request payload (context window or
// body size). Nothing here changes a request: recordings, cases, model and prompts stay as they are.
import { redact } from '../../shared/redact.js';
import { estimateTokens } from '../../background/llm/usage.js';

const CAPACITY = /tokens? per (?:minute|hour|day)|requests? per (?:minute|hour|day)|\b[IO]?TP[MHD]\b|\bRP[MHD]\b|rate[_ ]limit|service tier|\bquota\b/i;
const PAYLOAD = /context[_ ](?:length|window)|maximum context|reduce the length of|payload too large|entity too large|request_too_large|request body|maximum (?:allowed )?(?:request )?(?:size|bytes)/i;
const ECHO = 20;

/** Does the message repeat a run of at least 20 characters of the request? */
function repeatsRequest(text, request) {
  const flat = (s) => String(s || '').replace(/\s+/g, ' ');
  const hay = flat(request);
  const t = flat(text);
  for (let i = 0; i + ECHO <= t.length; i++) if (hay.includes(t.slice(i, i + ECHO))) return true;
  return false;
}

/**
 * Decision 82 (3) A provider message that is safe to store: keys, account and request ids, URLs, email addresses, long
 * tokens and quoted text (other than the model's name) are removed; a message that repeats request content is dropped.
 * @param {string} text
 * @param {{secrets?:string[], model?:string, request?:string}} [opts]
 */
export function sanitizeProviderText(text, opts = {}) {
  let s = redact(String(text || ''), opts.secrets || []);
  if (repeatsRequest(s, opts.request)) return '[removed: the message repeats request content]';
  s = s.replace(/<[^<>]*>/g, ' ')
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b(?:sk|gsk|org|proj|project|user|acct|req|key)[-_][A-Za-z0-9_-]{6,}/g, '[id]')
    .replace(/\bAIza[\w-]{10,}/g, '[id]')
    .replace(/`([^`]*)`|"([^"]*)"|'([^']*)'(?![a-z])/g, (m, a, b, c) => ((a ?? b ?? c) === opts.model ? m : '[quoted]'))
    .replace(/\b(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}\b/g, '[id]');
  return s.replace(/\s+/g, ' ').trim().slice(0, 300);
}

const word = (v) => (typeof v === 'string' && /^[\w.-]{1,60}$/.test(v) ? v : '');
const number = (re, text) => { const m = re.exec(text); return m ? Number(m[1].replace(/,/g, '')) : null; };

/**
 * Decision 82 (3) Provider capacity or request payload? The provider's own words decide first, then its error type or
 * code, then a comparison: when a request at least as large was accepted with the same model and output limit, size
 * alone cannot be the reason. Without any of these it is `undetermined`.
 * @returns {{kind:'provider-capacity'|'request-payload'|'undetermined', basis:string}}
 */
export function classifySizeError({ message = '', type = '', code = '', estimatedInputTokens = 0, largestAcceptedInputTokens = null }) {
  if (PAYLOAD.test(message)) return { kind: 'request-payload', basis: 'provider message' };
  if (CAPACITY.test(message)) return { kind: 'provider-capacity', basis: 'provider message' };
  const tags = `${type} ${code}`;
  if (PAYLOAD.test(tags)) return { kind: 'request-payload', basis: 'provider error type' };
  if (CAPACITY.test(tags)) return { kind: 'provider-capacity', basis: 'provider error type' };
  if (largestAcceptedInputTokens != null && estimatedInputTokens > 0 && largestAcceptedInputTokens >= estimatedInputTokens) {
    return { kind: 'provider-capacity', basis: 'inferred: a request at least as large was accepted' };
  }
  return { kind: 'undetermined', basis: 'no evidence in the provider error' };
}

/**
 * Decision 82 (3) The stored record of one HTTP 413. Null for any other error.
 * @param {any} e LlmError from the extension's client
 * @param {{task:string, model:string, system:string, user:string}} req
 * @param {{secrets?:string[], largestAcceptedInputTokens?:number|null}} [opts]
 */
export function sizeErrorDiagnostics(e, req, opts = {}) {
  if (!e || (e.status !== 413 && e.code !== 'too_large')) return null;
  const p = e.providerError || {};
  const raw = String(p.message || '');
  const estimatedInputTokens = estimateTokens(req.system) + estimateTokens(req.user);
  const largest = opts.largestAcceptedInputTokens || null;
  const limit = number(/\blimit:?\s*([\d,]+)/i, raw);
  const requested = number(/\brequested:?\s*(?:about\s*)?([\d,]+)/i, raw);
  return {
    status: 413,
    stage: req.task,
    ...classifySizeError({ message: raw, type: word(p.type), code: word(p.code), estimatedInputTokens, largestAcceptedInputTokens: largest }),
    estimatedInputTokens,
    requestedOutputTokenLimit: (e.request && e.request.maxOutputTokens) ?? null,
    requestBytes: (e.request && e.request.bodyBytes) ?? null,
    largestAcceptedInputTokens: largest,
    provider: {
      type: word(p.type),
      code: word(p.code),
      message: sanitizeProviderText(raw, { secrets: opts.secrets, model: String(req.model || ''), request: `${req.system}\n${req.user}` }),
      ...(limit != null ? { limit } : {}),
      ...(requested != null ? { requested } : {}),
      ...(typeof e.retryAfterS === 'number' ? { retryAfterS: e.retryAfterS } : {}),
    },
  };
}

/** Decision 82 (3) One line for the Markdown summary and the terminal. */
export function diagnosticsLine(d) {
  const n = (v) => (v == null ? 'unknown' : v);
  const p = d.provider;
  return `HTTP 413 at the ${d.stage} request: ${d.kind} (${d.basis}); estimated input ${d.estimatedInputTokens} tokens, output limit requested ${n(d.requestedOutputTokenLimit)}, request size ${n(d.requestBytes)} bytes, largest accepted input ${n(d.largestAcceptedInputTokens)} tokens${p.limit != null ? `; provider limit ${p.limit}${p.requested != null ? `, counted ${p.requested}` : ''}` : ''}; provider error ${[p.type, p.code].filter(Boolean).join(' / ') || '(no type)'}: ${p.message || '(no message)'}`;
}
