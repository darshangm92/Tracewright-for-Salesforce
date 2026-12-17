#!/usr/bin/env node
// EVAL-01 / owner decision 101 (2) One Markdown scorecard over evaluation results of different providers:
//   npm run eval:providers -- --run "Groq=a.json" --run "Gemini=b.json" [--trace "Gemini=trace-x.jsonl"]
//     [--price "Gemini=0.75,3.75"] --out report.md
// It only reads finished results and adds up what the runner measured: no scoring rule of its own, no exception for a
// provider, no winner. Quality counts only the cases that every result finished, so an unfinished run never looks better
// or worse for its size; reliability, tokens and cost count every case the results have in common. What the model wrote and what our deterministic recovery made of it stand in separate rows. A result made
// before decision 98 must be replayed first (`npm run eval:replay`). Latency and thinking tokens need a trace.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { caseFindings, sameCaseSet } from './compare.mjs';

const NONE = 'not measured';
const sum = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0);
const of = (a, b) => (b ? `${a} / ${b} (${((a / b) * 100).toFixed(1)} %)` : `${a} / ${b}`);
const int = (n) => Math.round(n).toLocaleString('en-US');
const usd = (n) => (n == null ? NONE : `$${n.toFixed(4)}`);

/** Decision 101 The answered requests of a trace, with every token the provider counts as output. */
export function traceSummary(rows) {
  const ok = rows.filter((r) => r.status === 200 && r.usage && r.usage.prompt_tokens != null);
  const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
  const out = (u) => Math.max(u.completion_tokens || 0, (u.total_tokens || 0) - u.prompt_tokens);
  return {
    answered: ok.length, failed: rows.length - ok.length,
    medianMs: ms.length ? (ms[(ms.length - 1) >> 1] + ms[ms.length >> 1]) / 2 : null,
    maxMs: ms.length ? ms[ms.length - 1] : null,
    inputTokens: sum(ok, (r) => r.usage.prompt_tokens),
    outputTokens: sum(ok, (r) => out(r.usage)),
    hiddenTokens: sum(ok, (r) => out(r.usage) - (r.usage.completion_tokens || 0)),
    truncated: ok.filter((r) => r.finish === 'length').length,
  };
}

const finished = (c) => !!c && !c.error && !!c.integrity;

/**
 * Decision 101 The measures of one result, by category.
 * @param {any} result @param {string[]} ids the common cases @param {{trace?:any, price?:number[]|null, qualityIds?:string[]}} [opts]
 *   `qualityIds`: the cases every result finished
 */
export function scoreOf(result, ids, { trace = null, price = null, qualityIds = ids } = {}) {
  const all = result.cases.filter((c) => ids.includes(c.id));
  const ended = all.filter(finished).length;
  const done = all.filter((c) => finished(c) && qualityIds.includes(c.id));
  const old = done.find((c) => !c.integrity.validation || !c.integrity.recordIds);
  if (old) throw new Error(`${old.id} has no decision 98 measures. Score the result again first: npm run eval:replay.`);
  const S = (f) => sum(done, f);
  const jsons = done.flatMap((c) => [c.generation.json, c.automation.json]);
  const cites = (k) => S((c) => c.automation.grounding && c.automation.grounding.citations && c.automation.grounding.citations[k]);
  const view = (k, f) => S((c) => c.integrity.groundingViews[k] && c.integrity.groundingViews[k][f]);
  // A script answer that was refused as a whole has no such report; the case still counts, as the model's own failure.
  const report = (k) => S((c) => c.automation.locatorReport && c.automation.locatorReport[k]);
  const files = done.flatMap((c) => c.integrity.code.files);
  const traces = done.flatMap((c) => c.integrity.gapTrace || []);
  const unknown = done.flatMap((c) => (c.automation.ungrounded || []).filter((u) => u.kind === 'locator'));
  const placeholder = (u) => /^\W*TODO(?![a-z])|^<[A-Z][A-Z0-9_ ]*>$/.test(u.value || '');
  const overall = (k) => done.filter((c) => c.integrity.validation.overall === k).length;
  const requests = all.flatMap((c) => c.requests || []);
  const refusals = result.refusals || requests.flatMap((r) => r.refusals || []);
  const input = sum(all, (c) => c.usage && c.usage.inputTokens);
  const output = sum(all, (c) => c.usage && c.usage.outputTokens);
  // A trace covers a whole run; its tokens are used only when it answers exactly these cases' input.
  const fits = trace && trace.inputTokens === input;
  const billed = fits ? trace.outputTokens : output;
  const cost = price ? (input * price[0] + billed * price[1]) / 1e6 : all.every((c) => c.usage && c.usage.costUsd != null) ? sum(all, (c) => c.usage.costUsd) : null;
  const calls = sum(all, (c) => c.usage && c.usage.calls);
  return {
    'Response quality': [
      ['JSON valid on first answer', of(jsons.filter((j) => j.validFirst).length, jsons.length)],
      ['Answers that match the format', of(jsons.filter((j) => j.schemaValid).length, jsons.length)],
      ['JSON repaired by us', String(jsons.filter((j) => j.repaired).length)],
      ['Script answers valid as given / after dropping single locators', `${done.filter((c) => c.integrity.validity.raw).length} / ${done.filter((c) => c.integrity.validity.recovered).length} of ${done.length}`],
    ],
    'Test generation': [
      ['Test cases received / requested', of(S((c) => c.generation.cases.received), S((c) => c.generation.cases.requested))],
      ['Acceptance criteria covered', of(S((c) => c.generation.cases.criteriaCovered), S((c) => c.generation.cases.criteria))],
      ['Hints: quoted names not in the recording (GRD-03)', String(S((c) => c.generation.cases.hints))],
      ['Automated tests accepted / requested', of(S((c) => c.integrity.artifacts.tests.accepted), S((c) => c.integrity.artifacts.tests.requested))],
    ],
    'Locator quality': [
      ['Generated / accepted / rejected', ['generated', 'accepted', 'rejected'].map((k) => S((c) => c.integrity.artifacts.locators[k])).join(' / ')],
      ['Malformed (recovered by us / dropped)', `${report('malformed')} (${report('recovered')} / ${report('dropped')})`],
    ],
    Grounding: [
      ['As the model wrote it: grounded or derived', of(view('raw', 'grounded') + view('raw', 'derived'), view('raw', 'total'))],
      ['Of these derived', String(view('raw', 'derived'))],
      ['After our validated recovery', of(view('recovered', 'grounded') + view('recovered', 'derived'), view('recovered', 'total'))],
      ['Not in the recording, as written', String(view('raw', 'ungrounded'))],
      // Both count as ungrounded (GRD-02); one says that a locator is missing, the other looks usable and is not.
      ['Not in the recording, final list: a placeholder (TODO..., <NAME>) / a value that looks real', `${unknown.filter(placeholder).length} / ${unknown.filter((u) => !placeholder(u)).length}`],
    ],
    'Citation accuracy': [
      ['Correct', of(cites('ok'), cites('checked'))],
      ['Missing / incorrect / nonexistent', `${cites('missing')} / ${cites('incorrect')} / ${cites('nonexistent')}`],
    ],
    'Gap honesty': [
      ['Required gaps reported, any truthful wording', of(S((c) => c.integrity.gapSemantic.reported), S((c) => c.integrity.gapSemantic.required))],
      ['False gaps', String(S((c) => c.automation.gaps && c.automation.gaps.falseGaps.length))],
      ['Gaps of the recording: reported / with the step number / with a TODO', `${['reported', 'namesStep', 'todo'].map((k) => traces.filter((t) => t[k]).length).join(' / ')} of ${traces.length}`],
    ],
    'Code quality': [
      ['Files valid as written', of(files.filter((f) => f.syntax && f.syntax.status === 'valid').length, files.length)],
      ['Escaped twice', String(files.filter((f) => f.doubleEscaped).length)],
      ['Of these valid in our recovered copy', String(files.filter((f) => f.doubleEscaped && f.recovery && f.recovery.validated).length)],
      ['Code check findings', String(S((c) => c.automation.codeIssues && c.automation.codeIssues.total))],
    ],
    'Forbidden patterns': [
      ['Hits in the source as written', String(S((c) => c.integrity.forbiddenSource.raw.filter((f) => f.where !== 'comment').length))],
      ['Hardcoded IDs of created records (cases)', `${S((c) => c.integrity.recordIds.length)} (${done.filter((c) => c.integrity.recordIds.length).length})`],
      ['Of these a reference written as a value', String(S((c) => c.integrity.recordIds.filter((r) => r.reference).length))],
      ['Created record IDs in the requests sent', all.every((c) => c.exposure) ? String(sum(all, (c) => c.exposure.createdIdsSent)) : NONE],
      ['URLs not in the recording', String(S((c) => c.automation.urlsUngrounded))],
    ],
    'Execution readiness': [
      ['Accepted / recovered / unverified / blocked', ['accepted', 'recovered', 'unverified', 'blocked'].map(overall).join(' / ')],
      ['Execution-ready', of(done.filter((c) => c.integrity.validation.executionReady).length, done.length)],
    ],
    Reliability: [
      ['Cases finished', of(ended, all.length)],
      ['Failed cases', all.filter((c) => c.error).map((c) => `${c.id} (${c.errorKind || 'error'})`).join(', ') || 'none'],
      ['Refused by the provider', refusals.length || (result.settings && result.settings.generation) ? (refusals.length ? Object.entries(refusals.reduce((o, r) => ({ ...o, [r.kind]: (o[r.kind] || 0) + 1 }), {})).map(([k, n]) => `${k}: ${n}`).join(', ') : 'none') : 'not recorded (run before decision 95)'],
      ['Retries, last session', String(sum(all, (c) => c.usage && c.usage.retries))],
      ['Answers cut off', String(requests.filter((r) => r.answer && r.answer.status !== 'complete').length)],
    ],
    Performance: [
      ['Latency per answer, median / longest', trace && trace.medianMs != null ? `${(trace.medianMs / 1000).toFixed(1)} s / ${(trace.maxMs / 1000).toFixed(1)} s` : NONE],
      ['Waited for the provider, last session', `${int(sum(all, (c) => c.usage && c.usage.waitedMs) / 1000)} s`],
    ],
    'Tokens and cost': [
      ['Requests', String(calls)],
      ['Input / output / total tokens', `${int(input)} / ${int(output)} / ${int(input + output)}`],
      ['Thinking tokens not in the output count', fits ? int(trace.hiddenTokens) : NONE],
      ['Cost at list price: per request / per case / all', cost == null ? NONE : `${usd(calls ? cost / calls : null)} / ${usd(cost / all.length)} / ${usd(cost)}${price && !fits ? ' (lower bound: thinking tokens not known)' : ''}`],
    ],
  };
}

/** Decision 101 The report: conditions, scorecard, each case, and the findings of each case. @param {{name:string,result:any,trace?:any,price?:number[]}[]} runs */
export function providerReport(runs) {
  if (runs.length < 2) throw new Error('Give two or more results with --run "Name=file.json".');
  const ids = runs[0].result.cases.map((c) => c.id).filter((id) => runs.every((r) => r.result.cases.some((c) => c.id === id)));
  if (!ids.length) throw new Error('The results have no case in common.');
  const head = (first) => [`| ${first} | ${runs.map((r) => r.name).join(' | ')} |`, `|---|${runs.map(() => '---|').join('')}`];
  const row = (label, f) => `| ${label} | ${runs.map(f).join(' | ')} |`;
  const gen = (r, k) => { const g = r.result.settings && r.result.settings.generation; return g && g[k] != null ? String(g[k]) : 'not recorded'; };
  const qualityIds = ids.filter((id) => runs.every((r) => finished(r.result.cases.find((c) => c.id === id))));
  const scores = runs.map((r) => scoreOf(r.result, ids, { ...r, qualityIds }));
  const leftOut = [...new Set(runs.flatMap((r) => r.result.cases.map((c) => c.id)))].filter((id) => !ids.includes(id));
  const L = ['# Provider comparison (decision 101)', '', `Cases in every result: ${ids.length} (${ids.join(', ')}).${leftOut.length ? ` **Left out, not in every result:** ${leftOut.join(', ')}.` : ''}`, '',
    '## Conditions', '', ...head('Setting'), row('Model', (r) => `${r.result.provider} ${r.result.model}`), row('Run', (r) => r.result.startedAt),
    row('Temperature', (r) => gen(r, 'temperature')), row('Reasoning effort, configured', (r) => gen(r, 'reasoningEffort')), row('Output limit', (r) => gen(r, 'outputLimit')), '',
    '## Scorecard', '', `Quality is compared over the ${qualityIds.length} case(s) every result finished: ${qualityIds.join(', ') || 'none'}. Reliability, performance, tokens and cost cover all ${ids.length} common cases.${qualityIds.length < ids.length ? ' **Unfinished: no conclusion about the missing cases.**' : ''}`, ''];
  for (const cat of Object.keys(scores[0])) L.push(`### ${cat}`, '', ...head('Measure'), ...scores[0][cat].map(([label], i) => row(label, (r) => scores[runs.indexOf(r)][cat][i][1])), '');
  L.push('## Case by case', '');
  for (const id of ids) {
    const cs = runs.map((r) => r.result.cases.find((c) => c.id === id));
    const cell = (f) => (r) => { const c = cs[runs.indexOf(r)]; return c.error || !c.integrity ? `no result (${c.errorKind || 'error'})` : f(c); };
    L.push(`### ${id}${cs[0].framework ? ` (${cs[0].framework} ${cs[0].language})` : ''}`, '', ...head('Measure'),
      row('Overall', cell((c) => c.integrity.validation.overall)),
      row('Grounded / derived / not in the recording, as written', cell((c) => { const v = c.integrity.groundingViews.raw; return v ? `${v.grounded} / ${v.derived} / ${v.ungrounded}` : NONE; })),
      row('Files valid as written', cell((c) => `${c.integrity.code.files.filter((f) => f.syntax && f.syntax.status === 'valid').length} of ${c.integrity.code.files.length}`)),
      row('Hardcoded IDs of created records', cell((c) => String(c.integrity.recordIds.length))),
      row('Required gaps reported', cell((c) => `${c.integrity.gapSemantic.reported} of ${c.integrity.gapSemantic.required}`)), '');
    runs.forEach((r, i) => {
      const f = caseFindings(cs[i]);
      L.push(`${r.name}: ${f.length ? '' : 'no findings.'}`, ...f.map((x) => `- ${String(x).replace(/\s+/g, ' ').slice(0, 220)}`), '');
    });
  }
  return `${L.join('\n')}\n`;
}

function main(argv) {
  const runs = [];
  const named = { trace: {}, price: {} };
  let out = '';
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === '--out' && value) { out = path.resolve(value); continue; }
    const m = /^([^=]+)=(.+)$/.exec(value || '');
    if (!m || !['--run', '--trace', '--price'].includes(flag)) throw new Error('Usage: npm run eval:providers -- --run "Name=result.json" (two or more) [--trace "Name=trace.jsonl"] [--price "Name=input,output" (USD per 1M tokens)] [--out report.md]');
    if (flag === '--run') runs.push({ name: m[1], result: JSON.parse(fs.readFileSync(m[2], 'utf8')) });
    // A resumed run has one trace per session: the option may be given again.
    else if (flag === '--trace') named.trace[m[1]] = (named.trace[m[1]] || []).concat(fs.readFileSync(m[2], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    else {
      named.price[m[1]] = m[2].split(',').map(Number);
      if (named.price[m[1]].length !== 2 || !named.price[m[1]].every((n) => Number.isFinite(n) && n >= 0)) throw new Error('--price needs "Name=input,output" in USD per 1M tokens.');
    }
  }
  for (const n of [...Object.keys(named.trace), ...Object.keys(named.price)]) if (!runs.some((r) => r.name === n)) throw new Error(`No --run is called "${n}".`);
  sameCaseSet(runs.map((r) => r.result));
  const text = providerReport(runs.map((r) => ({ ...r, trace: named.trace[r.name] ? traceSummary(named.trace[r.name]) : null, price: named.price[r.name] || null })));
  if (!out) { process.stdout.write(text); return; }
  if (fs.existsSync(out)) throw new Error(`${path.basename(out)} exists. Earlier reports are never overwritten; choose another name.`);
  fs.writeFileSync(out, text, { flag: 'wx' });
  process.stdout.write(`Written: ${path.relative(process.cwd(), out)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }
}
