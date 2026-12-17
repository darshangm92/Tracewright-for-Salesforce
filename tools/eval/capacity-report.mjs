#!/usr/bin/env node
// EVAL-01 / owner decision 95: where do the tokens go, and would a smaller output limit help? Offline: it reads finished
// results and the answers kept next to them. No provider is called, no key is read, no earlier file is changed.
//   npm run eval:capacity -- <result.json> [<result.json> ...] [--limit 8000] [--refused <case>:<stage>:<requested>]
//                            [--out <report.md>]
// `--limit` and `--refused` are numbers a provider reported that no archive holds (the D93 refusal); the report says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCases, runCase } from './run.mjs';
import { matchAnswers } from './replay.mjs';
import { requestKey } from './resilience.js';
import { promptParts } from './capacity.js';
import { sameCaseSet } from './compare.mjs';

export const OUTPUT_LIMITS = [3000, 3500, 4000, 4500, 5000, 5500, 6000, 8000];

/**
 * Decision 95 The requests of a finished run with the provider's own token counts, in the order they were answered.
 * `prompt` says whether the current code still builds the same request; the parts are known only then.
 */
export async function archivedRequests(result, archive, cases = loadCases(null, result.caseSet)) {
  const pairs = matchAnswers(result, archive);
  const out = [];
  for (const [id, pair] of pairs) {
    const c = cases.find((x) => x.id === id);
    const asked = {};
    if (c) {
      const answer = async (req) => { asked[req.task] = req; return { text: pair[req.task].text, truncated: !!pair[req.task].truncated, usage: pair[req.task].usage }; };
      await runCase(c, { live: true, provider: result.provider, model: result.model, baseUrl: '' }, answer, null);
    }
    for (const stage of ['testcases', 'automation']) {
      const a = pair[stage];
      const req = asked[stage];
      const same = !!req && archive.answers[requestKey(req)] === a;
      out.push({ id, stage, at: a.at, input: a.usage.inputTokens, output: a.usage.outputTokens, reasoning: a.usage.reasoningTokens || 0, truncated: !!a.truncated, samePrompt: same, parts: same ? promptParts(req.system, req.user) : null });
    }
  }
  return out.sort((x, y) => String(x.at).localeCompare(String(y.at)));
}

/**
 * Decision 95 What a smaller output limit would have done to answers that exist: an answer with more output tokens
 * (reasoning included, the limit counts it) than the limit would have been cut off. It cannot show how the provider
 * would count the request, nor whether the model would have written less.
 */
export function simulateLimits(requests, limits = OUTPUT_LIMITS) {
  return limits.map((limit) => ({ limit, cut: requests.filter((r) => r.output > limit).map((r) => `${r.id} ${r.stage}`) }));
}

/** Decision 95 For a per-minute limit: the output that fits beside each request's input, and the answers that did not fit. */
export function fitsLimit(requests, limit) {
  const over = requests.filter((r) => r.input + r.output > limit);
  return { limit, over: over.map((r) => ({ id: r.id, stage: r.stage, total: r.input + r.output, room: limit - r.input })), largestInput: Math.max(...requests.map((r) => r.input)) };
}

/**
 * Decision 95 A refusal's "requested" number against what is archived: what is left after the request's own input, and
 * which earlier answers of the run had exactly that many output tokens.
 */
export function explainRequested(requests, { id, stage, requested }) {
  const r = requests.find((x) => x.id === id && x.stage === stage);
  if (!r) return null;
  const rest = requested - r.input;
  return { id, stage, requested, input: r.input, rest, sameAsOutputOf: requests.filter((x) => x !== r && x.output === rest).map((x) => `${x.id} ${x.stage}`), answeredLater: r.at };
}

const sum = (l, f) => l.reduce((n, x) => n + f(x), 0);
const share = (a, b) => `${((a / b) * 100).toFixed(0)} %`;

export function report(runs, { limit, refused } = {}) {
  const out = ['# Token use and output limits (decision 95)', '', 'From archived answers. "Provider" numbers are the provider\'s own counts; "estimated" ones are characters / 4.', ''];
  for (const { name, requests } of runs) {
    out.push(`## ${name}`, '');
    const known = requests.filter((r) => r.parts);
    for (const stage of ['testcases', 'automation']) {
      const l = requests.filter((r) => r.stage === stage);
      const k = known.filter((r) => r.stage === stage);
      out.push(`- ${stage}: ${l.length} answers. Provider: input ${sum(l, (r) => r.input)}, output ${sum(l, (r) => r.output)}, of which reasoning ${sum(l, (r) => r.reasoning)} (${share(sum(l, (r) => r.reasoning), sum(l, (r) => r.output))}). Largest input ${Math.max(...l.map((r) => r.input))}, largest output ${Math.max(...l.map((r) => r.output))}.`);
      if (k.length === l.length) {
        const t = sum(k, (r) => r.parts.total);
        const part = (p) => `${sum(k, (r) => r.parts[p])} (${share(sum(k, (r) => r.parts[p]), t)})`;
        out.push(`  Estimated input by part: system instructions ${part('systemInstructions')}, recording evidence ${part('recordingEvidence')}, generated test cases ${part('generatedCases')}, reference ${part('reference')}, other ${part('other')}.`);
      } else out.push('  Estimated input by part: not shown; the prompts have changed since this run.');
    }
    out.push('', '| Output limit | Archived answers it would have cut off |', '|---|---|', ...simulateLimits(requests).map((s) => `| ${s.limit} | ${s.cut.length} of ${requests.length}${s.cut.length ? `: ${s.cut.join(', ')}` : ''} |`), '');
    if (limit) {
      const f = fitsLimit(requests, limit);
      out.push(`Against ${limit} tokens per minute: ${f.over.length} accepted request(s) used more than that alone${f.over.length ? `: ${f.over.map((o) => `${o.id} ${o.stage} (${o.total} in total, ${o.room} left for output)`).join(', ')}` : ''}.`, '');
    }
    if (refused) {
      const x = explainRequested(requests, refused);
      if (x) out.push(`Refused request ${x.id} ${x.stage}, ${x.requested} tokens requested (reported by the owner, not archived): its input was ${x.input} by the provider's count, so ${x.rest} were counted for output. ${x.sameAsOutputOf.length ? `That is exactly the output of ${x.sameAsOutputOf.join(', ')} in the same run.` : 'No archived answer of this run has that output.'} The identical request was answered later (${x.answeredLater}).`, '');
    }
  }
  return `${out.join('\n').trim()}\n`;
}

async function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : ''; };
  const limit = Number(opt('--limit')) || 0;
  const out = opt('--out');
  const ref = /^([\w-]+):(testcases|automation):(\d+)$/.exec(opt('--refused')) || null;
  if (!argv.length || argv.some((a) => a.startsWith('--'))) throw new Error('Usage: npm run eval:capacity -- <result.json> [...] [--limit 8000] [--refused <case>:<testcases|automation>:<requested>] [--out <report.md>]');
  const results = argv.map((f) => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')));
  sameCaseSet(results); // decision 118: refused before anything is read further or written
  const runs = [];
  for (const [i, f] of argv.entries()) {
    const archive = path.resolve(f).replace(/\.json$/i, '.answers.json');
    runs.push({ name: path.basename(f, '.json'), requests: await archivedRequests(results[i], JSON.parse(fs.readFileSync(archive, 'utf8'))) });
  }
  // The refusal belongs to the last result named.
  const text = report(runs.map((r) => r), { limit }) + (ref ? `\n${report([runs[runs.length - 1]], { refused: { id: ref[1], stage: ref[2], requested: Number(ref[3]) } }).split('\n').filter((l) => l.startsWith('Refused request')).join('\n')}\n` : '');
  process.stdout.write(text);
  if (out) fs.writeFileSync(path.resolve(out), text, { flag: 'wx' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; });
}
