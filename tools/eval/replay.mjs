#!/usr/bin/env node
// EVAL-01 / owner decision 90 Score the archived answers of a finished live run again with the current pipeline:
//   npm run eval:replay -- <result.json> --out <new.json> [--answers <file.answers.json>]
// The checkpoint's --rescore finds an answer by a hash of the prompt, so it only works while the prompts are the same.
// A replay finds it by what the original result recorded about it (token counts of both requests and the structure of
// the script answer), so it works for any earlier prompt version. No provider is called and no key is read. Neither
// the original result nor its answers are changed, and an existing output file is never overwritten.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerShape, summarize, baselineAcceptance } from './score.js';
import { summarizeIntegrity } from './integrity.js';
import { loadCases, runCase, markdownSummary } from './run.mjs';
import { compareResults } from './compare.mjs';
import * as grounding from '../../shared/grounding.js';

/**
 * Decision 90 The archived answers of each case: the one pair of a test case and a script answer whose tokens add up
 * to the case's recorded usage and whose script answer has the recorded structure. Not exactly one: an error, no guess.
 * @returns {Map<string, {testcases:any, automation:any}>}
 */
export function matchAnswers(result, archive) {
  const all = Object.values(archive.answers || {});
  const tokens = (a, k) => (a.usage && a.usage[k]) || 0;
  const out = new Map();
  for (const c of (result.cases || []).filter((x) => !x.error)) {
    const shape = JSON.stringify(c.automation.shape);
    const scripts = all.filter((a) => a.task === 'automation' && JSON.stringify(answerShape(a.text)) === shape);
    const pairs = scripts.flatMap((automation) => all.filter((t) => t.task === 'testcases'
      && tokens(t, 'inputTokens') + tokens(automation, 'inputTokens') === c.usage.inputTokens
      && tokens(t, 'outputTokens') + tokens(automation, 'outputTokens') === c.usage.outputTokens).map((testcases) => ({ testcases, automation })));
    if (pairs.length !== 1) throw new Error(`${c.id}: ${pairs.length} archived answer pairs fit the result; exactly one is needed.`);
    out.set(c.id, pairs[0]);
  }
  return out;
}

/** Only what the original measured: later measures are not a difference between the two scorings. */
const originalOnly = (o, n) => {
  if (!o || typeof o !== 'object' || Array.isArray(o) || !n || typeof n !== 'object') return n;
  // GRD-03 hints were null (not measured) before it was built: a new measure, not a changed one.
  return Object.fromEntries(Object.keys(o).map((k) => [k, k === 'hints' && o[k] === null ? null : originalOnly(o[k], n[k])]));
};

/**
 * Decision 90 Replay a finished result. `replay.differences` lists every original number that the current pipeline
 * scores differently, so a correction cannot change an old score unseen.
 */
export async function replay(result, archive, cases = loadCases(null, result.caseSet)) {
  const found = matchAnswers(result, archive);
  const opts = { live: true, provider: result.provider, model: result.model, baseUrl: '' };
  const scored = [];
  for (const old of result.cases) {
    const c = cases.find((x) => x.id === old.id);
    if (!c) throw new Error(`${old.id}: no such benchmark case.`);
    if (old.error) { scored.push(old); continue; }
    const pair = found.get(old.id);
    const answer = async ({ task }) => ({ text: pair[task].text, truncated: !!pair[task].truncated, usage: pair[task].usage, retries: 0, waitedMs: 0, reused: true });
    const r = await runCase(c, opts, answer, grounding);
    // The rebuilt requests are not the ones that were sent, so what they hold says nothing about the old run.
    const { exposure: _rebuilt, ...kept } = r;
    scored.push({ ...kept, ...(old.exposure ? { exposure: old.exposure } : {}), usage: old.usage, wallMs: old.wallMs });
  }
  const out = {
    tool: result.tool, version: 3, provider: result.provider, model: result.model, startedAt: result.startedAt, ...(result.caseSet ? { caseSet: result.caseSet } : {}),
    complete: result.complete, settings: result.settings, totals: summarize(scored, { integrity: summarizeIntegrity }), cases: scored,
  };
  out.acceptance = baselineAcceptance(out);
  const differences = compareResults(result, { totals: originalOnly(result.totals, out.totals), cases: scored.map((c, i) => originalOnly(result.cases[i], c)) });
  out.replay = { at: new Date().toISOString(), providerCalls: 0, originalAcceptance: result.acceptance, differences };
  return out;
}

async function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : ''; };
  const out = opt('--out');
  const answers = opt('--answers');
  if (argv.length !== 1 || !out) throw new Error('Usage: npm run eval:replay -- <result.json> --out <new.json> [--answers <file.answers.json>]');
  const source = path.resolve(argv[0]);
  const target = path.resolve(/\.json$/i.test(out) ? out : `${out}.json`);
  const summary = target.replace(/\.json$/i, '.md');
  for (const f of [target, summary]) if (fs.existsSync(f)) throw new Error(`${path.basename(f)} exists. Earlier results are never overwritten; choose another name.`);
  const archive = answers ? path.resolve(answers) : source.replace(/\.json$/i, '.answers.json');
  const result = await replay(JSON.parse(fs.readFileSync(source, 'utf8')), JSON.parse(fs.readFileSync(archive, 'utf8')));
  result.replay = { source: path.basename(source), answers: path.basename(archive), ...result.replay };
  fs.writeFileSync(target, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  const d = result.replay.differences;
  fs.writeFileSync(summary, markdownSummary(result).replace('\n## Totals', `\nArchived answers of \`${result.replay.source}\` scored again (decision 90): no provider call was made. ${d.length ? `${d.length} original number(s) are scored differently: ${d.map((r) => `${r[0]} ${r[1]} -> ${r[2]}`).join('; ')}.` : 'Every original number is the same.'}\n\n## Totals`), { flag: 'wx' });
  process.stdout.write(`Replayed ${result.cases.length} cases. Original numbers scored differently: ${d.length}${d.length ? `\n${d.map((r) => `  ${r.join('  ')}`).join('\n')}` : ''}\nUsable as a baseline: ${result.acceptance.acceptable ? 'yes' : `no. ${result.acceptance.problems.join('; ')}`}\nWritten: ${path.basename(target)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; });
}
