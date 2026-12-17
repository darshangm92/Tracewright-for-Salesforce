// EVAL-01 / owner decision 101 (2): a passive recorder of request latency and the provider's own token counts, loaded
// next to the unchanged runner: `npm run eval:live:traced -- <the options of eval:live>`. It hands every request and
// every answer through as they are. One JSON line per request goes to eval-results/trace-<start>.jsonl (git-ignored).
// Never written: the key, a header, the prompt, the answer, or a provider's message. Only times, sizes, the status, the
// model's name and the numbers of the answer's `usage` (Gemini's thinking shows only as total - input - output).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODEL_CALL = /\/(?:chat\/completions|messages)$/;

/** Decision 101 The numbers of a `usage` object, nested ones as "a.b"; text in it is left out. */
export function usageNumbers(u, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(u || {})) {
    if (typeof v === 'number') out[prefix + k] = v;
    else if (v && typeof v === 'object' && !Array.isArray(v)) usageNumbers(v, `${prefix}${k}.`, out);
  }
  return out;
}

/**
 * Decision 101 A `fetch` that reports each model call to `write`. Errors of the recorder never reach the caller.
 * @param {typeof fetch} inner @param {(row:object)=>void} write @param {()=>number} [now]
 */
export function tracingFetch(inner, write, now = Date.now) {
  const report = (row) => { try { write(row); } catch { /* a lost line must not stop a paid run */ } };
  return async (url, init) => {
    if (!MODEL_CALL.test(String(url).split('?')[0])) return inner(url, init);
    const started = now();
    const row = { at: new Date(started).toISOString(), model: '', requestBytes: 0 };
    try {
      const b = JSON.parse(init.body);
      row.model = String(b.model || '').slice(0, 100);
      row.requestBytes = new TextEncoder().encode(init.body).length;
      row.sent = { temperature: b.temperature ?? null, reasoningEffort: b.reasoning_effort ?? null, outputLimit: b.max_completion_tokens ?? b.max_tokens ?? null, responseFormat: (b.response_format && b.response_format.type) || null };
    } catch { /* not a JSON request */ }
    let res;
    try {
      res = await inner(url, init);
    } catch (e) {
      report({ ...row, status: 0, ms: now() - started, error: String((e && e.name) || 'Error') });
      throw e;
    }
    // The copy is read beside the caller's, so the caller does not wait for the recorder.
    res.clone().text().then((text) => {
      let p = null;
      try { p = JSON.parse(text); } catch { /* not JSON */ }
      const choice = p && p.choices && p.choices[0];
      report({ ...row, status: res.status, ms: now() - started, finish: (choice && String(choice.finish_reason || '')) || '', usage: usageNumbers(p && p.usage) });
    }).catch((e) => report({ ...row, status: res.status, ms: now() - started, error: String((e && e.name) || 'Error') }));
    return res;
  };
}

// Loaded with `node --import`: the main script is then another file. In a test, a plain import changes nothing.
if (process.execArgv.some((a) => /trace-fetch\.mjs$/.test(a))) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'eval-results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `trace-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
  globalThis.fetch = tracingFetch(globalThis.fetch, (row) => fs.appendFileSync(file, `${JSON.stringify(row)}\n`));
  process.stderr.write(`Latency and token counts: ${path.relative(process.cwd(), file)}\n`);
}
