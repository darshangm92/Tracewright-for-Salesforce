// Owner decision 89: syntax checks for generated files, with each language's own parser. Generated code is only ever
// parsed: it is handed over as text (or written to a temporary file for `node --check`), never imported or run.
//   Python: ast.parse in an isolated interpreter (-I -S). JavaScript: node --check. TypeScript: Node's built-in
//   TypeScript parser. Java: the JDK parser (ParseOnly.java). JSON: JSON.parse. C#: Roslyn (decision 93, csharp.js).
// A missing tool gives "unmeasured" with the reason, never "valid". Compilation needs the test libraries and is not
// attempted; running is not either. Both are reported apart from syntax.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCSharp } from './csharp.js';
import { isDoubleEscaped, readableText } from '../../shared/escaping.js';
import { recoverSource, sourceLanguage } from '../../shared/source-recovery.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = { encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true };
const short = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 160);
const valid = { status: 'valid' };
const invalid = (line, error) => ({ status: 'invalid', ...(line ? { line: Number(line) } : {}), error: short(error) });

/** Decision 89 The language of a generated file (shared with the extension since decision 96). */
export const languageOf = sourceLanguage;

/** One interpreter call for all sources of a language: JSON in, JSON out; null when the tool cannot be used. */
function jsonTool(commands, args, sources) {
  for (const cmd of commands) {
    const r = spawnSync(cmd, args, { ...RUN, input: JSON.stringify(sources) });
    if (r.error || r.status !== 0) continue;
    try {
      const out = JSON.parse(r.stdout);
      if (Array.isArray(out) && out.length === sources.length) return out.map((x) => (x ? invalid(x[0], x[1]) : valid));
    } catch { /* not this command */ }
  }
  return null;
}

const PY = [
  'import ast, json, sys, warnings',
  'warnings.simplefilter("ignore")',
  'out = []',
  'for s in json.loads(sys.stdin.buffer.read().decode("utf-8")):',
  '    try:',
  '        ast.parse(s); out.append(None)',
  '    except (SyntaxError, ValueError) as e:',
  '        out.append([getattr(e, "lineno", None), getattr(e, "msg", None) or str(e)])',
  'print(json.dumps(out))',
].join('\n');

const TS = `
const { stripTypeScriptTypes } = require('node:module');
const out = JSON.parse(require('node:fs').readFileSync(0, 'utf8')).map((s) => {
  try { stripTypeScriptTypes(s, { mode: 'transform' }); return null; } catch (e) { return [null, e.message]; }
});
console.log(JSON.stringify(out));`;

function javascript(sources) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-syntax-'));
  try {
    return sources.map((s) => {
      // A module when it has import or export statements; else a CommonJS file, like the Playwright runner reads it.
      const file = path.join(dir, /^\s*(?:import[\s{*'"]|export\s)/m.test(s) ? 'source.mjs' : 'source.cjs');
      fs.writeFileSync(file, s);
      const r = spawnSync(process.execPath, ['--check', file], RUN);
      if (r.error) return null;
      if (r.status === 0) return valid;
      const err = String(r.stderr);
      return invalid((/source\.[cm]js:(\d+)/.exec(err) || [])[1], (/^\w*Error: .*$/m.exec(err) || [err])[0]);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function java(sources) {
  const r = spawnSync('java', [path.join(HERE, 'ParseOnly.java')], { ...RUN, input: sources.map((s) => Buffer.from(s, 'utf8').toString('base64')).join('\n') + '\n' });
  const lines = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
  if (r.error || r.status !== 0 || lines.length !== sources.length) return null;
  return lines.map((l) => { const [k, line, ...msg] = l.split('\t'); return k === 'ok' ? valid : invalid(line, msg.join(' ')); });
}

/**
 * Decision 93 C# with Roslyn. Only errors make a file invalid; the first 20 diagnostics are kept with code, severity,
 * line and column, their number always, and which Roslyn gave them.
 */
export function csharp(sources, parse = parseCSharp) {
  const answer = parse(sources);
  if (!answer) return null;
  return answer.results.map((all) => {
    const first = all.find((d) => d.severity === 'error');
    const diagnostics = all.slice(0, 20).map((d) => ({ code: d.code, severity: d.severity, line: d.line, column: d.column, message: short(d.message) }));
    return {
      ...(first ? { status: 'invalid', line: first.line, column: first.column, error: short(`${first.code}: ${first.message}`) } : valid),
      ...(all.length ? { diagnostics, diagnosticCount: all.length } : {}),
      validator: answer.validator,
    };
  });
}

const PARSERS = {
  Python: { run: (s) => jsonTool(['python3', 'python', 'py'], ['-I', '-S', '-c', PY], s), tool: 'Python' },
  TypeScript: { run: (s) => jsonTool([process.execPath], ['--no-warnings', '-e', TS], s), tool: 'Node 22.13 or later' },
  JavaScript: { run: javascript, tool: 'Node' },
  Java: { run: java, tool: 'a JDK' },
  'C#': { run: (s) => csharp(s), tool: 'Roslyn (a .NET SDK or PowerShell 7)' },
  JSON: { run: (s) => s.map((x) => { try { JSON.parse(x); return valid; } catch (e) { return invalid(0, /** @type {Error} */ (e).message); } }), tool: '' },
};

/**
 * Decision 89 Syntax status of sources of one language: valid, invalid (line and message) or unmeasured (reason).
 * @param {string} language
 * @param {string[]} sources
 * @param {typeof PARSERS} [parsers] test seam
 * @returns {{status:'valid'|'invalid'|'unmeasured', line?:number, column?:number, error?:string, reason?:string,
 *   diagnostics?:object[], diagnosticCount?:number, validator?:string}[]}
 */
export function parseSources(language, sources, parsers = PARSERS) {
  if (!sources.length) return [];
  const p = parsers[language];
  const none = (reason) => sources.map(() => ({ status: 'unmeasured', reason }));
  if (!p) return none('no parser for this file type');
  const out = p.run(sources);
  return out ? out.map((x) => x || { status: 'unmeasured', reason: `${p.tool} could not be run` }) : none(`${p.tool} could not be run`);
}

/**
 * Decision 89 / 87 Check every file of a script answer. `content` is what the user would get (or the raw text of a
 * rejected file). A file escaped twice also gets `recovered`: the syntax of its unescaped text. It counts as recovered
 * only when the parser refuses the text as given and accepts the unescaped one. That measure keeps its meaning.
 * Decision 96: `recovery` is the guarded one: one safe reading of the file or none, its own syntax result, and
 * `validated` when the parser refuses the original and accepts the recovered text. The original result is `syntax`.
 * @param {{path:string, content:string, accepted:boolean, raw?:string}[]} files `raw`: the model's own text
 * @param {string} language
 * @param {typeof PARSERS} [parsers]
 */
export function checkFiles(files, language, parsers = PARSERS) {
  const list = files.map((f) => {
    const raw = String(f.raw ?? f.content ?? '');
    const content = String(f.content ?? '');
    const lang = languageOf(f.path, language);
    return { path: f.path, accepted: !!f.accepted, language: lang, empty: !raw.trim(), doubleEscaped: isDoubleEscaped(raw), content, raw, recover: recoverSource(raw, lang) };
  });
  const jobs = list.flatMap((f, i) => (f.empty ? [] : [{ i, key: 'syntax', language: f.language, text: f.content }, ...(f.doubleEscaped ? [{ i, key: 'recovered', language: f.language, text: readableText(f.raw) }] : []), ...(f.recover.text != null ? [{ i, key: 'guarded', language: f.language, text: f.recover.text }] : [])]));
  for (const lang of new Set(jobs.map((j) => j.language))) {
    const mine = jobs.filter((j) => j.language === lang);
    parseSources(lang, mine.map((j) => j.text), parsers).forEach((r, k) => { list[mine[k].i][mine[k].key] = r; });
  }
  return list.map(({ content, raw, recover, guarded, ...f }) => ({
    ...f,
    ...(f.empty ? { syntax: { status: 'invalid', error: 'the file is empty' } } : {}),
    ...(f.doubleEscaped ? { recoveryValidated: f.syntax.status === 'invalid' && f.recovered.status === 'valid' } : {}),
    ...(recover.status !== 'none' ? { recovery: { status: recover.status, ...(recover.encoding ? { encoding: recover.encoding } : {}), ...(recover.reason ? { reason: recover.reason } : {}), ...(guarded ? { syntax: guarded, validated: f.syntax.status === 'invalid' && guarded.status === 'valid' } : { validated: false }) } } : {}),
  }));
}

/**
 * Decision 89 Can these scripts be handed over to run? `blocked` with the reasons when something required is missing
 * or invalid, `unverified` when a file's syntax could not be measured, else `syntax-checked`. Never "ready": nothing
 * was compiled or run, and both are reported as such.
 * @param {ReturnType<typeof checkFiles>} files
 * @param {{requested:string[], accepted:string[]}} tests case ids
 */
export function readiness(files, tests) {
  const reasons = [];
  const missing = tests.requested.filter((id) => !tests.accepted.includes(id));
  if (!files.some((f) => f.accepted)) reasons.push('no accepted file');
  if (missing.length) reasons.push(`no accepted test for ${missing.join(', ')}`);
  for (const f of files) {
    if (!f.accepted) reasons.push(`${f.path}: rejected`);
    if (f.empty) reasons.push(`${f.path}: empty`);
    else if (f.doubleEscaped || (f.recovery && f.recovery.status !== 'none')) reasons.push(`${f.path}: escaped twice`);
    else if (f.syntax.status === 'invalid') reasons.push(`${f.path}: syntax error${f.syntax.line ? ` at line ${f.syntax.line}${f.syntax.column ? `, column ${f.syntax.column}` : ''}` : ''}: ${f.syntax.error}`);
  }
  const open = files.filter((f) => f.syntax.status === 'unmeasured' && f.language !== '').map((f) => `${f.path}: ${f.syntax.reason}`);
  return {
    status: reasons.length ? 'blocked' : open.length ? 'unverified' : 'syntax-checked',
    reasons, unmeasured: open,
    compilation: 'unmeasured: needs the test libraries; not attempted',
    runtime: 'not run',
  };
}
