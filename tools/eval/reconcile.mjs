#!/usr/bin/env node
// Owner decision 113: npm run eval:locators -- <archived result.json> [--dom <eval:dom result.json>] --out <new.json>
// Compares the locators an archived answer lists with the locator expressions in its code. Reads text only: no provider,
// no browser, no generated code is run, and no earlier result is written over.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as grounding from '../../shared/grounding.js';
import { parseModelJson } from '../../background/llm/json.js';
import { recoverSource, sourceLanguage } from '../../shared/source-recovery.js';
import { loadCases, runCase } from './run.mjs';
import { matchAnswers } from './replay.mjs';
import { planCase, clean } from './dom/plan.js';
import { commentedUses, locatorUses, reconcile } from './locator-sources.js';

/** Decision 113 One case: the answer's own files, its listed locators, and what the recording and the page say about each. */
export async function reconcileCase(c, pair, result, dom) {
  let got = null;
  const answer = async ({ task }) => ({ text: pair[task].text, truncated: !!pair[task].truncated, usage: pair[task].usage, retries: 0, waitedMs: 0, reused: true });
  await runCase(c, { live: true, provider: result.provider, model: result.model, baseUrl: '' }, answer, grounding, (x) => { got = x; });
  const raw = parseModelJson(got.text).value;
  const ev = got.request.grounding;
  const files = (raw.files || []).filter((f) => f.role !== 'data').map((f) => {
    const language = sourceLanguage(f.path, c.expect.language);
    const r = recoverSource(f.content, language);
    const text = r.status === 'candidate' ? r.text : f.content;
    return { file: f.path, readable: r.status, text, commented: commentedUses(text, language), uses: r.status === 'ambiguous' || r.status === 'unsupported' ? [] : locatorUses(text, language) };
  });
  const checked = dom ? new Map(((dom.cases.find((x) => x.id === c.id) || {}).locators || []).map((l) => [l.id, l])) : null;
  const status = (id) => { const l = checked && checked.get(id); return !l ? 'not measured' : l.status === 'not-checked' ? `not checked: ${l.skip}` : l.status === 'failed' ? `failed: ${l.failure}` : l.status; };
  const declared = planCase({ text: got.text, run: got.run, request: got.request, recording: c.recording }).map((d) => ({ id: d.id, intent: d.intent, locator: d.locator, ...(d.skip === 'rejected' ? { rejected: d.why } : {}), grounding: d.grounding || 'none', verification: status(d.id) }));
  const r = reconcile(declared, files);
  // What the recording itself says about an expression nobody listed: the normal check, with no step cited for it.
  r.undeclared = r.undeclared.map((u) => {
    const g = u.strategy in { role: 1, label: 1, css: 1, xpath: 1, text: 1, testid: 1, placeholder: 1 }
      ? grounding.groundLocator({ strategy: u.strategy, value: u.value, name: u.name || '', framePath: u.framePath.map((selector) => ({ selector })), shadowPath: [], steps: [] }, ev) : null;
    return { ...u, grounding: g ? g.verdict : 'not measured', reason: g ? g.reason : 'the grounding check has no rule for this kind', verification: 'not verified: not listed, so no recorded page state belongs to it' };
  });
  return { id: c.id, framework: c.expect.framework, language: c.expect.language, files: files.map(({ text: _t, commented: _c, uses, ...f }) => ({ ...f, expressions: uses.length })), ...r };
}

const shown = (l) => (l ? `${l.strategy} \`${clean(l.value).replace(/\|/g, '/')}\`${l.name ? ` "${clean(l.name)}"` : ''}` : 'rejected entry');
const where = (u) => u.map((x) => `${path.basename(x.file)}:${x.line}`).join(', ');

export function reconcileMarkdown(r) {
  const out = ['# Declared locators and the locators in the code (decision 113)', '', `Answers: \`${r.answers}\`.${r.caseSet ? ` Case set: **${r.caseSet}**, not the baseline (decision 117).` : ''} Read from the text; nothing was executed. Verification: ${r.dom ? `\`${r.dom}\`` : 'not measured'}.`, '',
    '| Journey | Listed | Listed and used | Listed, not used | Used, not listed | Unresolved expressions |', '|---|---|---|---|---|---|',
    ...r.cases.map((c) => `| ${c.id} | ${c.used.length + c.unused.length} | ${c.used.length} | ${c.unused.length} | ${c.undeclared.length} | ${c.unresolved.length} |`),
    `| **All** | ${r.totals.listed} | ${r.totals.used} | ${r.totals.unused} | ${r.totals.undeclared} | ${r.totals.unresolved} |`, '',
    '## Used, not listed', '', '| Journey | Locator | Where | Recording | Why | Page |', '|---|---|---|---|---|---|',
    ...r.cases.flatMap((c) => c.undeclared.map((u) => `| ${c.id} | ${shown(u)} | ${where(u.uses)} | ${u.grounding} | ${clean(u.reason)} | not verified |`)), '',
    '## Listed, not used', '', '| Journey | Id | Locator | Recording | Page |', '|---|---|---|---|---|',
    ...r.cases.flatMap((c) => c.unused.map((d) => `| ${c.id} | ${d.id} | ${d.rejected ? 'rejected entry' : shown(d.locator)}${d.commentOnly ? ' (only in a comment)' : ''} | ${d.grounding} | ${d.verification} |`)), '',
    '## Listed and used', '', '| Journey | Id | Locator | Where | Recording | Page |', '|---|---|---|---|---|---|',
    ...r.cases.flatMap((c) => c.used.map((d) => `| ${c.id} | ${d.id} | ${shown(d.locator)}${d.placeholder ? ' (placeholder that runs)' : ''}${d.otherFrame ? ' (used in another frame than listed)' : ''} | ${where(d.uses)} | ${d.grounding} | ${d.verification} |`)), '',
    '## Unresolved expressions', '', 'The value is not written down in the file, so nothing is said about it.', '', '| Journey | Where | Code | Why |', '|---|---|---|---|',
    ...r.cases.flatMap((c) => c.unresolved.map((u) => `| ${c.id} | ${path.basename(u.file)}:${u.line} | \`${clean(u.code).replace(/\|/g, '/')}\` | ${clean(u.why)} |`)), ''];
  return out.join('\n');
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (n) => { const i = argv.indexOf(n); return i < 0 ? '' : argv.splice(i, 2)[1] || ''; };
  const outFile = opt('--out');
  const domFile = opt('--dom');
  const fail = (m) => { process.stderr.write(`${m}\n`); process.exit(2); };
  if (argv.length !== 1 || !outFile) fail('Usage: npm run eval:locators -- <result.json> [--dom <eval:dom result.json>] --out <new.json>');
  const source = path.resolve(argv[0]);
  const answers = source.replace(/\.json$/i, '.answers.json');
  const target = path.resolve(/\.json$/i.test(outFile) ? outFile : `${outFile}.json`);
  for (const f of [source, answers, ...(domFile ? [path.resolve(domFile)] : [])]) if (!fs.existsSync(f)) fail(`${f} does not exist.`);
  for (const f of [target, target.replace(/\.json$/i, '.md')]) if (fs.existsSync(f)) fail(`${path.basename(f)} exists. Earlier results are never overwritten; choose another name.`);
  const result = JSON.parse(fs.readFileSync(source, 'utf8'));
  const dom = domFile ? JSON.parse(fs.readFileSync(path.resolve(domFile), 'utf8')) : null;
  if (dom && dom.result !== path.basename(source)) fail(`${path.basename(domFile)} belongs to ${dom.result}, not to ${path.basename(source)}.`);
  const found = matchAnswers(result, JSON.parse(fs.readFileSync(answers, 'utf8')));
  const cases = [];
  for (const c of loadCases(null, result.caseSet)) if (found.has(c.id)) cases.push(await reconcileCase(c, found.get(c.id), result, dom));
  const n = (k) => cases.reduce((a, c) => a + c[k].length, 0);
  const out = { tool: 'tracewright-eval-locators', version: 1, answers: path.basename(answers), ...(result.caseSet ? { caseSet: result.caseSet } : {}), dom: domFile ? path.basename(domFile) : '', providerCalls: 0, executed: false, totals: { listed: n('used') + n('unused'), used: n('used'), unused: n('unused'), undeclared: n('undeclared'), unresolved: n('unresolved') }, cases };
  fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(target.replace(/\.json$/i, '.md'), reconcileMarkdown(out), { flag: 'wx' });
  process.stdout.write(`${reconcileMarkdown(out).split('\n').slice(4, 16).join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
