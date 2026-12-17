#!/usr/bin/env node
// EVAL-01 Compare two evaluation results: `npm run eval:compare -- a.json b.json [--wall] [--findings] [--fail-on-change]`.
// Prints the metric deltas, total and per case. Wall time is left out unless --wall is given (decision 78 A: it is
// reported, not part of the two-run stability check). --fail-on-change exits 1 when any other number differs.
// Decision 90: three or more files print one Markdown table with a column per result (`--out <file.md>` writes it, never
// over an existing file), with the cases no result misses compared apart.
// Decision 83: --findings also lists the individual findings of each case that are gone, new or in both results.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Decision 95 Are two results comparable? Only when the generation settings are the same. Results from before decision
 * 95 did not record them; they were all made with the defaults, which is said and not assumed silently.
 * @returns {string} '' when they are known to be the same
 */
export function settingsNote(a, b) {
  const [x, y] = [a, b].map((r) => r.settings && r.settings.generation);
  if (!x && !y) return '';
  if (!x || !y) return 'Note: one result was made before decision 95 and does not record its generation settings.';
  const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => x[k] !== y[k]);
  return keys.length ? `NOT COMPARABLE: the generation settings differ (${keys.map((k) => `${k} ${x[k]} and ${y[k]}`).join('; ')}). Make a baseline with the same settings first (decision 95).` : '';
}

/** Decision 117 Results of different case sets are separate series: they are never put side by side. */
export function sameCaseSet(results) {
  const sets = [...new Set(results.map((r) => r.caseSet || 'baseline'))];
  if (sets.length > 1) throw new Error(`These results come from different case sets (${sets.join(', ')}) and are not compared (decision 117).`);
}

/** EVAL-01 Flatten the numbers of an object to "a.b.c" keys (arrays count as their length). */
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'number') out[key] = v;
    else if (typeof v === 'boolean') out[key] = v ? 1 : 0;
    else if (Array.isArray(v)) out[`${key}.length`] = v.length;
    else if (v && typeof v === 'object') flatten(v, key, out);
  }
  return out;
}

const PER_CASE = ['generation', 'automation', 'usage', 'wallMs'];

/** EVAL-01 The differences between two results: rows of [metric, a, b, delta]; wall time only when asked. */
export function compareResults(a, b, { wall = false } = {}) {
  const keep = (k) => wall || !/(^|\.)wallMs$/.test(k);
  const rows = [];
  const diff = (label, x, y) => {
    for (const k of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
      if (!keep(k)) continue;
      const va = x[k];
      const vb = y[k];
      if (va === vb) continue;
      rows.push([`${label}${k}`, va ?? '-', vb ?? '-', typeof va === 'number' && typeof vb === 'number' ? +(vb - va).toFixed(6) : '']);
    }
  };
  diff('', flatten(a.totals), flatten(b.totals));
  const ids = [...new Set([...(a.cases || []).map((c) => c.id), ...(b.cases || []).map((c) => c.id)])].sort();
  for (const id of ids) {
    const pick = (r) => {
      const c = (r.cases || []).find((x) => x.id === id);
      if (!c) return { missing: 1 };
      return flatten(Object.fromEntries(PER_CASE.map((k) => [k, c[k]]).concat([['error', c.error ? 1 : 0]])));
    };
    diff(`${id}: `, pick(a), pick(b));
  }
  return rows;
}

/**
 * Decision 83 The individual findings of one case, as text: the same ones the Markdown summary lists, plus false gaps
 * and code checks. Line numbers are left out: they move between answers. Locator ids too, because each answer numbers
 * its own.
 */
export function caseFindings(c) {
  if (!c) return ['case missing'];
  if (c.error) return [`${c.errorKind || 'error'}: ${c.error}`];
  const a = c.automation || {};
  const g = c.generation;
  return [
    ...[['test cases', g && g.json], ['automation', a.json]].filter(([, j]) => j && j.validFirst === false).map(([n]) => `first ${n} answer is not valid JSON`),
    ...(a.ungrounded || []).map((u) => `ungrounded ${u.kind === 'url' ? 'URL ' : ''}${u.value}${u.name ? ` "${u.name}"` : ''}: ${u.reason}`),
    ...(((a.locatorReport || {}).problems) || []).map((m) => `malformed locator (${m.recovered ? 'recovered' : 'dropped'}): ${m.errors.join('; ')}`),
    ...(a.forbidden || []).map((f) => `forbidden ${f.id} in ${f.where || 'code'}: ${f.text || f.file}`),
    ...(((a.gaps || {}).missing) || []).map((m) => `required gap not reported: ${m}`),
    ...(((a.gaps || {}).falseGaps) || []).map((m) => `false gap: ${typeof m === 'string' ? m : JSON.stringify(m)}`),
    ...Object.entries((a.codeIssues || {}).byCheck || {}).map(([check, n]) => `code check ${check}: ${n}`),
    ...(a.missingCases || []).map((m) => `case without a test: ${m}`),
  ];
}

/** Decision 83 Per case, the findings only in a (gone), only in b (new) and in both; repeats are counted. */
export function compareFindings(a, b) {
  const byId = (r) => new Map((r.cases || []).map((c) => [c.id, c]));
  const [ma, mb] = [byId(a), byId(b)];
  return [...new Set([...ma.keys(), ...mb.keys()])].sort().map((id) => {
    const left = caseFindings(mb.get(id));
    const gone = [];
    const same = [];
    for (const f of caseFindings(ma.get(id))) {
      const i = left.indexOf(f);
      if (i < 0) gone.push(f); else { same.push(f); left.splice(i, 1); }
    }
    return { id, gone, added: left, same };
  });
}

const num = (v, d = 0) => (v == null ? 'not measured' : d ? v.toFixed(d) : String(v));
const pct = (v) => (v == null ? 'not measured' : `${(v * 100).toFixed(1)} %`);

/** Decision 90 Grounding of some cases only, as written by the model and after the validated recovery. */
function groundingOf(result, ids) {
  const out = {};
  for (const k of ['raw', 'recovered']) {
    const v = result.cases.filter((c) => ids.includes(c.id) && c.integrity && c.integrity.groundingViews[k]).map((c) => c.integrity.groundingViews[k]);
    const s = (f) => v.reduce((n, x) => n + x[f], 0);
    out[k] = s('total') ? `${s('grounded') + s('derived')} / ${s('total')} (${pct((s('grounded') + s('derived')) / s('total'))})` : 'not measured';
  }
  return out;
}

/**
 * Decision 90 One table over several replayed results. A case without an automation result is named, and grounding is
 * also given for only those cases every result measured, so a missing case cannot make a run look better.
 * @param {{name:string, result:any}[]} runs results with decision 88 totals
 */
export function comparisonTable(runs) {
  const old = runs.find((r) => !r.result.totals.integrity);
  if (old) throw new Error(`${old.name} has no decision 88 measures. Score it again first: npm run eval:replay.`);
  const T = (f) => runs.map((r) => f(r.result.totals, r.result));
  const I = (f) => runs.map((r) => f(r.result.totals.integrity, r.result));
  const missing = new Set(runs.flatMap((r) => r.result.totals.integrity.coverage.incomplete.map((c) => c.id)));
  const common = runs[0].result.cases.map((c) => c.id).filter((id) => !missing.has(id) && runs.every((r) => r.result.cases.some((c) => c.id === id)));
  const same = runs.map((r) => groundingOf(r.result, common));
  const g = (v) => `${v.grounded + v.derived} / ${v.total} (${pct(v.rate)})`;
  const rows = [
    ['Usable as a baseline', ...runs.map((r) => (r.result.acceptance.acceptable ? 'yes' : '**no**'))],
    ['Automation cases measured', ...I((i) => `${i.coverage.measured} / ${i.coverage.expected}`)],
    ['Cases without an automation result', ...I((i) => i.coverage.incomplete.map((c) => `${c.id} (${c.kind})`).join(', ') || 'none')],
    ['JSON valid on first answer', ...T((t) => pct(t.jsonValidFirstRate))],
    ['Answers that pass the format check', ...T((t) => pct(t.schemaValidRate))],
    ['Gap honesty, original matcher', ...T((t) => `${t.gapHonesty.reported} / ${t.gapHonesty.required}`)],
    ['Gap honesty, any truthful wording (decision 85)', ...I((i) => `${i.gapSemantic.reported} / ${i.gapSemantic.required}`)],
    ['GAP sentences copied word for word (decision 85)', ...I((i) => `${i.gapExact.copied} / ${i.gapExact.given}`)],
    ['Gaps of the recording reported in any wording, with the step number (decision 92)', ...I((i) => (i.gapTrace ? `${i.gapTrace.reported} / ${i.gapTrace.given}, ${i.gapTrace.namesStep} with the step` : 'not measured'))],
    ['False gaps', ...T((t) => num(t.gapHonesty.falseGaps))],
    ['Grounded or derived, as written', ...I((i) => g(i.grounding.raw))],
    ['Grounded or derived, after validated recovery (decision 87)', ...I((i) => g(i.grounding.recovered))],
    [`The same ${common.length} cases, as written`, ...same.map((x) => x.raw)],
    [`The same ${common.length} cases, after recovery`, ...same.map((x) => x.recovered)],
    ['Locators generated / accepted / rejected', ...I((i) => `${i.locators.generated} / ${i.locators.accepted} / ${i.locators.rejected}`)],
    ['Locators recovered (decision 82), counted as accepted', ...I((i) => num(i.locators.recovered))],
    ['Script answers valid as given / after rejecting single locators (decision 91)', ...I((i) => (i.validity ? `${i.validity.raw} / ${i.validity.recovered} of ${i.validity.answers}` : 'not measured'))],
    ['Scripts that use / may use a rejected locator (decision 91)', ...I((i) => (i.flaggedScripts ? `${i.flaggedScripts.certain} / ${i.flaggedScripts.possible}` : 'not measured'))],
    ['Citation accuracy', ...T((t) => pct(t.grounding && t.grounding.citations.accuracy))],
    ['Forbidden hits: accepted + only in rejected source', ...I((i) => `${i.forbidden.accepted} + ${i.forbidden.rejectedOnly} = ${i.forbidden.total}`)],
    ['URLs not in the recording', ...T((t) => num(t.grounding && t.grounding.urlsUngrounded))],
    ['Generated test cases received / requested', ...T((t) => `${t.testCases.received} / ${t.testCases.requested}`)],
    ['Names in test cases not seen in the recording (GRD-03 hints)', ...T((t) => num(t.testCases.hints))],
    ['Automation tests accepted / requested', ...I((i) => `${i.tests.accepted} / ${i.tests.requested}`)],
    ['Files: syntax valid / invalid / unmeasured', ...I((i) => `${i.syntax.valid} / ${i.syntax.invalid} / ${i.syntax.unmeasured}`)],
    ['Files escaped twice', ...I((i) => num(i.syntax.doubleEscaped))],
    ['Escaped twice: confirmed by the parser after guarded recovery (decision 96)', ...I((i) => (i.recovery ? `${i.recovery.validated} / ${i.recovery.files}` : 'not measured'))],
    ['Hardcoded IDs of created records (decision 97)', ...I((i) => (i.recordIds ? `${i.recordIds.findings} in ${i.recordIds.cases} case(s)` : 'not measured'))],
    ['Cases syntax-checked / unverified / blocked', ...I((i) => `${i.readiness['syntax-checked']} / ${i.readiness.unverified} / ${i.readiness.blocked}`)],
    ['Validation, overall: accepted / recovered / unverified / blocked (decision 98)', ...I((i) => (i.validation ? ['accepted', 'recovered', 'unverified', 'blocked'].map((s) => i.validation.overall[s]).join(' / ') : 'not measured'))],
    ['Compilation, runtime', ...runs.map(() => 'unmeasured, not run')],
    ['Input / output tokens', ...T((t) => `${t.usage.inputTokens} / ${t.usage.outputTokens}`)],
    ['Cost', ...T((t) => (t.usage.costUsd == null ? 'unknown' : `$${num(t.usage.costUsd, 4)}`))],
  ];
  const line = (r) => `| ${r.join(' | ')} |`;
  return [line(['Measure', ...runs.map((r) => r.name)]), line(['---', ...runs.map(() => '---')]), ...rows.map(line)].join('\n');
}

function printFindings(a, b) {
  process.stdout.write('\nFindings (- only in A, + only in B, = in both)\n');
  for (const c of compareFindings(a, b)) {
    process.stdout.write(`\n${c.id}: ${c.gone.length} gone, ${c.added.length} new, ${c.same.length} in both\n`);
    for (const [sign, list] of [['-', c.gone], ['+', c.added], ['=', c.same]]) for (const f of list) process.stdout.write(`  ${sign} ${f}\n`);
  }
}

function main(argv) {
  const at = argv.indexOf('--out');
  const out = at >= 0 ? path.resolve(argv.splice(at, 2)[1]) : '';
  const files = argv.filter((x) => !x.startsWith('--'));
  if (files.length > 2) {
    const runs = files.map((f) => ({ name: path.basename(f, '.json'), result: JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')) }));
    sameCaseSet(runs.map((r) => r.result));
    const table = `${comparisonTable(runs)}\n`;
    process.stdout.write(table);
    if (out) fs.writeFileSync(out, `# Comparison\n\n${table}`, { flag: 'wx' });
    return 0;
  }
  if (files.length !== 2) {
    process.stderr.write('Usage: npm run eval:compare -- <a.json> <b.json> [--wall] [--findings] [--fail-on-change]\n');
    return 2;
  }
  const [a, b] = files.map((f) => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')));
  sameCaseSet([a, b]);
  const rows = compareResults(a, b, { wall: argv.includes('--wall') });
  process.stdout.write(`A: ${a.provider} ${a.model} ${a.startedAt}\nB: ${b.provider} ${b.model} ${b.startedAt}\n\n`);
  const note = settingsNote(a, b);
  if (note) process.stdout.write(`${note}\n\n`);
  if (!rows.length) {
    process.stdout.write('No differences.\n');
    if (argv.includes('--findings')) printFindings(a, b);
    return 0;
  }
  const w = [0, 1, 2, 3].map((i) => Math.max(...[['Metric', 'A', 'B', 'Delta'], ...rows].map((r) => String(r[i]).length)));
  for (const r of [['Metric', 'A', 'B', 'Delta'], ...rows]) process.stdout.write(r.map((x, i) => String(x).padEnd(w[i])).join('  ') + '\n');
  if (argv.includes('--findings')) printFindings(a, b);
  return argv.includes('--fail-on-change') ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { process.stderr.write(`${e.message}\n`); process.exitCode = 2; }
}
