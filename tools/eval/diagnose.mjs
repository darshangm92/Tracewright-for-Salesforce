#!/usr/bin/env node
// EVAL-01 / owner decision 84 (2) Why did a live result score as it did? `npm run eval:diagnose -- <result.json>`
// reads a finished result and the answers kept next to it (`<result>.answers.json`) and prints, per case: each
// forbidden pattern's matched text with its context, the gaps the model gave when a required one was not found, the
// input GAP lines that are not word for word in `gaps`, and over-escaped files and locators.
// Report only: it makes no provider call, writes nothing and changes no score. Scoring stays in score.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultSettings } from '../../shared/settings.js';
import { redact } from '../../shared/redact.js';
import { isDoubleEscaped, readableText, withoutEscapedQuotes } from '../../shared/escaping.js';
import { parseModelJson } from '../../background/llm/json.js';
import { buildAutomationRequest } from '../../background/automate-input.js';
import { automationSteps } from './mock-answers.js';
import { answerShape } from './score.js';
import { loadCases } from './run.mjs';

const AROUND = 60;

/** Decision 84 (2) Text that is safe to print: no keys, tokens or email addresses. */
const clean = (s) => redact(s).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]');

/**
 * Decision 84 (2) The text each forbidden pattern matched, with up to 60 characters on each side, and its line in the
 * readable file. `escapeArtifact`: the pattern matches only the escaped text (for example "e:\" in `else:\n`), so the
 * hit is not evidence of what the pattern looks for.
 * @param {{path?:string, name?:string, content:string}[]} files
 * @param {{id:string, pattern:string}[]} forbidden
 */
export function forbiddenContext(files, forbidden) {
  const out = [];
  for (const f of files || []) {
    const doubleEscaped = isDoubleEscaped(f.content);
    const scan = (text, re) => text.split('\n').flatMap((line, i) => {
      const m = re.exec(line);
      return m ? [{ line: i + 1, match: clean(m[0]), context: clean(line.slice(Math.max(0, m.index - AROUND), m.index + m[0].length + AROUND)).trim() }] : [];
    });
    for (const p of forbidden || []) {
      const re = new RegExp(p.pattern, 'i'); // the scorer's flags, one hit per line
      const hits = scan(readableText(f.content), re);
      const found = hits.length || !doubleEscaped ? hits : scan(String(f.content), re);
      for (const h of found) out.push({ id: p.id, file: f.path || f.name, ...h, doubleEscaped, escapeArtifact: doubleEscaped && !hits.length });
    }
  }
  return out;
}

/** Decision 84 (2) The GAP lines of the automation prompt that are not word for word inside one of the model's gaps. */
export function gapsNotCopied(gaps, promptUser) {
  const flat = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/\.$/, '').toLowerCase();
  const given = (gaps || []).map(flat);
  return automationSteps(promptUser || '').flatMap((s) => s.lines.filter((l) => l.key === 'GAP').map((l) => l.value))
    .filter((g) => !given.some((x) => x.includes(flat(g))));
}

/** Decision 87 Locators whose value, name, frame or shadow host has quotes that were escaped twice. */
export function overEscapedLocators(locators) {
  const bad = (t) => withoutEscapedQuotes(t) != null;
  return (locators || []).filter((l) => l && typeof l === 'object' && (bad(l.value) || bad(l.name) || (l.framePath || []).some((x) => x && bad(x.selector)) || (l.shadowPath || []).some((x) => x && bad(x.host)))).map((l) => l.id || '?');
}

/** The automation user message of a case; its step lines do not depend on the generated test cases. */
function automationUser(c) {
  const s = defaultSettings();
  s.automation.framework = c.expect.framework;
  s.automation.language = c.expect.language;
  s.automation.loginStrategy = 'frontdoor';
  const tc = { id: 'TC-001', title: '', steps: [], preconditions: [], testData: [], dataSetup: [], expectedResult: '' };
  return buildAutomationRequest(s, c.recording, { id: 'diagnose', testCases: [tc], maskMap: [], recordingId: c.recording.id, context: null }, ['TC-001']).user;
}

/** Decision 84 (2) The diagnosis of every case of a result, from its answers. An answer is found by its stored shape. */
export function diagnose(result, answers, cases) {
  const auto = Object.values(answers.answers || {}).filter((a) => a.task === 'automation');
  return (result.cases || []).filter((r) => r.automation).map((r) => {
    const c = cases.find((x) => x.id === r.id);
    const want = JSON.stringify(r.automation.shape);
    const hits = auto.filter((a) => {
      if (JSON.stringify(answerShape(a.text)) !== want) return false;
      const v = parseModelJson(a.text).value;
      return v.framework === r.framework && v.language === r.language;
    });
    if (!c || hits.length !== 1) return { id: r.id, problem: !c ? 'unknown case' : `${hits.length} answers fit this case` };
    const v = parseModelJson(hits[0].text).value;
    return {
      id: r.id,
      forbidden: forbiddenContext(v.files, c.expect.forbidden),
      missing: r.automation.gaps.missing,
      gaps: (v.gaps || []).map((g) => clean(g)),
      gapsNotCopied: gapsNotCopied(v.gaps, automationUser(c)).map(clean),
      doubleEscapedFiles: (v.files || []).filter((f) => isDoubleEscaped(f.content)).map((f) => f.path),
      overEscapedLocators: overEscapedLocators(v.locators),
    };
  });
}

function main(argv) {
  if (argv.length !== 1) {
    process.stderr.write('Usage: npm run eval:diagnose -- <result.json>\n');
    return 2;
  }
  const file = path.resolve(argv[0]);
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  const answersFile = file.replace(/\.json$/i, '.answers.json');
  if (!fs.existsSync(answersFile)) {
    process.stderr.write(`No answers next to this result: ${path.basename(answersFile)} does not exist.\n`);
    return 2;
  }
  const out = [`${result.provider} ${result.model} ${result.startedAt}`];
  for (const d of diagnose(result, JSON.parse(fs.readFileSync(answersFile, 'utf8')), loadCases(null, result.caseSet))) {
    out.push('', d.id);
    if (d.problem) { out.push(`  not diagnosed: ${d.problem}`); continue; }
    const before = out.length;
    for (const f of d.forbidden) out.push(`  forbidden ${f.id}, ${f.file} line ${f.line}${f.doubleEscaped ? ' (file escaped twice)' : ''}${f.escapeArtifact ? ' (matches only the escaping)' : ''}: ${JSON.stringify(f.match)} in: ${f.context}`);
    if (d.missing.length) out.push(`  required gap not matched: ${d.missing.join(', ')}. The model's gaps:`, ...d.gaps.map((g) => `    - ${g}`));
    for (const g of d.gapsNotCopied) out.push(`  input GAP not copied word for word: ${g}`);
    for (const f of d.doubleEscapedFiles) out.push(`  file escaped twice, cannot compile as given: ${f}`);
    if (d.overEscapedLocators.length) out.push(`  locators with escaped quotes: ${d.overEscapedLocators.join(', ')}`);
    if (out.length === before) out.push('  nothing to report');
  }
  process.stdout.write(`${out.join('\n')}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
