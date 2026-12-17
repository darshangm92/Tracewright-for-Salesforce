// EVAL-01 / owner decision 81 (1): rate-limit resilience for evaluation runs only. The extension's interactive retry
// rules in background/llm/groq.js (LLM-06: at most two waits of up to 20 s) are untouched; this layer sits around
// the extension's client in the developer's terminal. Requests run one at a time. A rate-limited request is retried
// up to `maxRetries` times, waiting what the provider's Retry-After asks (also over 20 s), or exponential backoff with
// jitter when there is none. A wait longer than `maxWaitS` is never shortened: the run is checkpointed and paused.
// Successful answers are kept in a checkpoint keyed by the exact request, so a resumed run asks again only for what
// failed or was never asked, and a changed prompt, model or setting can never reuse an old answer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Decision 95: `maxSizeAttempts`: how often one identical request may be refused for its size, resumed runs included.
export const RETRY_DEFAULTS = Object.freeze({ maxRetries: 5, maxWaitS: 120, paceMs: 0, baseBackoffS: 2, maxSizeAttempts: 3 });

/** Decision 81 The provider asks for a wait longer than the run allows: checkpoint and stop, never retry early. */
export class EvalPause extends Error {
  /** @param {number} waitS @param {string} message */
  constructor(waitS, message) {
    super(message);
    this.name = 'EvalPause';
    this.waitS = waitS;
  }
}

/** Is this a rate-limit error from the extension's client (LlmError code `rate_limited`, HTTP 429)? */
export function isRateLimit(e) {
  return !!e && (e.code === 'rate_limited' || e.status === 429);
}

/**
 * Decision 81 Exponential backoff with full jitter when the provider gives no Retry-After: a random wait between
 * half and all of base * 2^attempt seconds, capped at maxWaitS.
 */
export function backoffS(attempt, policy, random = Math.random) {
  const cap = Math.min(policy.maxWaitS, policy.baseBackoffS * 2 ** attempt);
  return Math.max(1, Math.round(cap * (0.5 + random() * 0.5)));
}

/**
 * Decision 81 Run one request with evaluation-level retries. Only rate-limit errors are retried; anything else is
 * thrown at once. `stats` collects `retries` and `waitedMs` (the caller adds the client's own short waits).
 * @param {() => Promise<any>} call
 * @param {{maxRetries:number, maxWaitS:number, baseBackoffS:number}} policy
 * @param {{retries:number, waitedMs:number}} stats
 * @param {{sleep:(ms:number)=>Promise<void>, random?:()=>number, log?:(s:string)=>void}} deps
 */
export async function withRetries(call, policy, stats, deps) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      // Decision 95: a request the provider counts as larger than its whole limit is not repeated at once.
      if (!isRateLimit(e) || e.oversized) throw e;
      const given = typeof e.retryAfterS === 'number' && Number.isFinite(e.retryAfterS) ? Math.max(0, e.retryAfterS) : null;
      if (given != null && given > policy.maxWaitS) {
        throw new EvalPause(given, `The provider asks to wait ${Math.ceil(given)} s, more than the ${policy.maxWaitS} s maximum (--max-wait). The run was checkpointed; resume it later with --resume.`);
      }
      if (attempt >= policy.maxRetries) {
        const err = new Error(`Rate limit: still limited after ${policy.maxRetries} retries (${Math.round(stats.waitedMs / 1000)} s waited in this case).`);
        err.code = 'rate_limited';
        err.infrastructure = true;
        throw err;
      }
      const wait = given != null ? given : backoffS(attempt, policy, deps.random);
      stats.retries++;
      stats.waitedMs += Math.ceil(wait * 1000);
      if (deps.log) deps.log(`${e.limitText || 'rate limited'}; waiting ${Math.ceil(wait)} s (retry ${attempt + 1} of ${policy.maxRetries})`);
      await deps.sleep(Math.ceil(wait * 1000));
    }
  }
}

/** Decision 81 Pacing: at least `paceMs` between the starts of two requests. */
export function pacer(paceMs, deps) {
  let last = null;
  return async () => {
    if (paceMs > 0 && last != null) {
      const left = last + paceMs - deps.now();
      if (left > 0) await deps.sleep(left);
    }
    last = deps.now();
  };
}

/**
 * Decision 95 An earlier file of this name is kept: it is renamed to `<name>.attempt-<n><ext>` before a new one is
 * written. (The result of the interrupted D93 run was lost this way: the resumed run wrote over it.)
 * @returns {string} the new name, or ''
 */
export function preserveFile(file) {
  if (!fs.existsSync(file)) return '';
  const m = /^(.*?)((?:\.answers)?\.[^.]+)$/.exec(path.basename(file));
  const name = (n) => path.join(path.dirname(file), `${m ? m[1] : path.basename(file)}.attempt-${n}${m ? m[2] : ''}`);
  let n = 1;
  while (fs.existsSync(name(n))) n++;
  fs.renameSync(file, name(n));
  return name(n);
}

/** The checkpoint key of one request: everything that decides the answer. */
export function requestKey(req) {
  return crypto.createHash('sha256').update(JSON.stringify([req.task, req.model, req.system, req.user])).digest('hex');
}

/**
 * Decision 81 A checkpoint of successful answers, written after every answer. Kept in eval-results/ (git-ignored):
 * it holds model output for masked requests, never the key.
 * @param {string} file
 * Decision 95: refusals are kept as well (`refusals`, by request), so a resumed run neither loses what the provider said
 * nor sends an oversized request again without end; and answers made with another output limit are never mixed in.
 * Decision 118: nor are answers of another case set. A checkpoint without `caseSet` belongs to the baseline.
 * @param {{provider:string, model:string, resume:boolean, maxOutputTokens?:number|null, caseSet?:string}} meta
 */
export function openCheckpoint(file, meta) {
  let data = { tool: 'tracewright-eval-checkpoint', version: 1, provider: meta.provider, model: meta.model, ...(meta.maxOutputTokens ? { maxOutputTokens: meta.maxOutputTokens } : {}), ...(meta.caseSet ? { caseSet: meta.caseSet } : {}), answers: {} };
  if (!meta.resume && fs.existsSync(file)) {
    throw new Error(`A checkpoint from an unfinished run exists (${path.basename(file)}). Resume it with --resume, or delete the file to start a fresh run.`);
  }
  if (meta.resume) {
    if (!fs.existsSync(file)) throw new Error(`No checkpoint to resume: ${path.basename(file)} does not exist.`);
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (old.provider !== meta.provider || old.model !== meta.model) {
      throw new Error(`The checkpoint is for ${old.provider} ${old.model}, not ${meta.provider} ${meta.model}. A baseline keeps the same provider and model.`);
    }
    if ((old.maxOutputTokens || null) !== (meta.maxOutputTokens || null)) {
      throw new Error(`The checkpoint was made with ${old.maxOutputTokens ? `--max-output-tokens ${old.maxOutputTokens}` : 'the default output limit'}. A run keeps its generation settings (decision 95); use the same setting or a new --checkpoint.`);
    }
    if ((old.caseSet || 'baseline') !== (meta.caseSet || 'baseline')) {
      throw new Error(`The checkpoint belongs to the case set "${old.caseSet || 'baseline'}", not to "${meta.caseSet || 'baseline'}". The sets are separate series (decision 117); use the same set or a new --checkpoint.`);
    }
    data = { ...old, answers: old.answers || {} };
  }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  };
  return {
    file,
    reused: 0,
    get(req) {
      const hit = data.answers[requestKey(req)];
      if (hit) this.reused++;
      return hit || null;
    },
    put(req, answer) {
      data.answers[requestKey(req)] = { task: req.task, at: new Date().toISOString(), ...answer };
      save();
    },
    /** Decision 95 What the provider refused, in order; the key is the request's, the record holds no request content. */
    refuse(req, record) {
      data.refusals = [...(data.refusals || []), { key: requestKey(req), at: new Date().toISOString(), ...record }];
      save();
    },
    refusals: (req) => (data.refusals || []).filter((r) => !req || r.key === requestKey(req)),
    size: () => Object.keys(data.answers).length,
    /** Decision 82 (3) The largest input the provider accepted (its own count), or null. */
    largestInput: () => Math.max(0, ...Object.values(data.answers).map((a) => (a.usage && a.usage.inputTokens) || 0)) || null,
    save,
    /**
     * Decision 82 (4) The answers are never deleted: after a finished run without errors the checkpoint moves next to
     * the results (`<results>.answers.json`), where --rescore can read it and it no longer blocks a fresh run. An
     * unfinished or failed run keeps it in place for --resume.
     */
    archive(to) { if (fs.existsSync(file)) { preserveFile(to); fs.renameSync(file, to); } },
  };
}
