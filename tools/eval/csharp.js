// Owner decision 93: C# syntax checks with Roslyn, wherever this computer already has it. Generated code is handed over
// as text and only parsed. Looked for in this order, and the first one that works is used:
//   1. TW_PWSH: a PowerShell 7 executable named by the user;
//   2. a .NET SDK (`dotnet --list-sdks`): its compiler builds our own ParseOnly.cs into a temporary folder;
//   3. PowerShell 7, which ships Roslyn: `pwsh` on the PATH, then its standard installation folders;
//   4. Windows: a PowerShell 7 copy inside the user's cache or application data folders, found by its files, and
//      used only when Microsoft's signature on it is valid.
// None found, or none works: null, and the caller reports the syntax as unmeasured.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROSLYN = ['Microsoft.CodeAnalysis.dll', 'Microsoft.CodeAnalysis.CSharp.dll'];
const RUN = { encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024, windowsHide: true };
const PWSH = process.platform === 'win32' ? 'pwsh.exe' : 'pwsh';
const SEARCH = { depth: 7, ms: 20000 };

const entries = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const hasAll = (dir, names) => names.every((n) => fs.existsSync(path.join(dir, n)));
const newestFirst = (a, b) => b.localeCompare(a, 'en', { numeric: true });

/** Decision 93 The installed .NET SDKs that hold Roslyn, newest first: {dotnet root, compiler folder}. */
export function parseSdks(listing) {
  return String(listing || '').split(/\r?\n/).map((l) => /^(\S+)\s+\[(.+)\]\s*$/.exec(l)).filter(Boolean)
    .sort((a, b) => newestFirst(a[1], b[1]))
    .map((m) => ({ root: path.dirname(m[2]), version: m[1], roslyn: path.join(m[2], m[1], 'Roslyn', 'bincore') }));
}

/**
 * Decision 93 Folders below `roots` that hold PowerShell 7 with its Roslyn, by file names only: nearest first, links
 * not followed, limited in depth and time.
 */
export function findPowerShell(roots, { depth = SEARCH.depth, ms = SEARCH.ms, exe = PWSH } = {}) {
  const end = Date.now() + ms;
  const found = [];
  for (const root of roots) {
    for (let level = [root], d = 0; level.length && d <= depth; d++) {
      const next = [];
      for (const dir of level) {
        if (Date.now() > end) return found;
        const list = entries(dir);
        const files = new Set(list.filter((e) => e.isFile()).map((e) => e.name));
        if ([exe, ...ROSLYN].every((n) => files.has(n))) { found.push(dir); continue; }
        for (const e of list) if (e.isDirectory() && e.name !== 'node_modules') next.push(path.join(dir, e.name));
      }
      level = next;
    }
  }
  return found;
}

/** Decision 93 Is every file there signed by Microsoft, with a valid signature? For copies found by searching only. */
function signedByMicrosoft(dir) {
  const script = "$ok = $true; foreach ($f in $env:TW_SIGNED_FILES -split '\\|') { $s = Get-AuthenticodeSignature -LiteralPath $f; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation,') { $ok = $false } }; if ($ok) { 'signed' }";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { ...RUN, env: { ...process.env, PSModulePath: '', TW_SIGNED_FILES: [PWSH, ...ROSLYN].map((n) => path.join(dir, n)).join('|') } });
  return !r.error && String(r.stdout).trim() === 'signed';
}

/** One JSON answer of either validator, or null when it is not one for these sources. */
function readAnswer(r, count, host) {
  if (r.error || r.status !== 0) return null;
  try {
    const v = JSON.parse(r.stdout);
    return Array.isArray(v.results) && v.results.length === count ? { validator: `Roslyn ${v.roslyn} (${host})`, results: v.results.map((x) => (Array.isArray(x) ? x : [])) } : null;
  } catch { return null; }
}

const powerShell = (exe) => (input, count) => readAnswer(spawnSync(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', path.join(HERE, 'ParseOnly.ps1')], { ...RUN, input }), count, 'PowerShell 7');

const sdk = ({ root, version, roslyn }) => (input, count) => {
  if (!hasAll(roslyn, [...ROSLYN, 'csc.dll', 'csc.runtimeconfig.json'])) return null;
  const packs = path.join(root, 'packs', 'Microsoft.NETCore.App.Ref');
  const pack = entries(packs).map((e) => e.name).sort(newestFirst).map((v) => path.join(packs, v, 'ref')).flatMap((p) => entries(p).map((e) => path.join(p, e.name)))[0];
  if (!pack) return null;
  const dotnet = path.join(root, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-roslyn-'));
  try {
    for (const n of ROSLYN) fs.copyFileSync(path.join(roslyn, n), path.join(dir, n));
    const config = path.join(dir, 'ParseOnly.runtimeconfig.json');
    fs.copyFileSync(path.join(roslyn, 'csc.runtimeconfig.json'), config);
    const refs = [...entries(pack).map((e) => e.name).filter((n) => n.endsWith('.dll')).map((n) => path.join(pack, n)), ...ROSLYN.map((n) => path.join(dir, n))];
    const out = path.join(dir, 'ParseOnly.dll');
    const built = spawnSync(dotnet, [path.join(roslyn, 'csc.dll'), '-nologo', '-noconfig', '-nostdlib+', '-target:exe', `-out:${out}`, ...refs.map((f) => `-r:${f}`), path.join(HERE, 'ParseOnly.cs')], RUN);
    if (built.error || built.status !== 0) return null;
    return readAnswer(spawnSync(dotnet, [out], { ...RUN, input }), count, `.NET SDK ${version}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** Decision 93 Every way to run Roslyn here, in order, found only as far as it is needed. */
function* candidates(env) {
  if (env.TW_PWSH) yield powerShell(env.TW_PWSH);
  const listed = spawnSync('dotnet', ['--list-sdks'], { ...RUN, env });
  for (const s of listed.error ? [] : parseSdks(listed.stdout)) yield sdk(s);
  yield powerShell('pwsh');
  const installed = [env.ProgramFiles && path.join(env.ProgramFiles, 'PowerShell'), '/opt/microsoft/powershell', '/usr/local/microsoft/powershell'].filter(Boolean);
  for (const base of installed) for (const v of entries(base).map((e) => e.name).sort(newestFirst)) if (hasAll(path.join(base, v), ROSLYN)) yield powerShell(path.join(base, v, PWSH));
  if (process.platform !== 'win32') return;
  for (const root of [path.join(os.homedir(), '.cache'), env.LOCALAPPDATA, env.APPDATA].filter(Boolean)) for (const dir of findPowerShell([root])) if (signedByMicrosoft(dir)) yield powerShell(path.join(dir, PWSH));
}

let working = null;
let searched = false;

/**
 * Decision 93 The Roslyn syntax diagnostics of C# sources, or null when no Roslyn can be run here. The validator that
 * worked is remembered for the rest of the process.
 * @param {string[]} sources
 * @param {Iterable<(input:string, count:number)=>any>} [hosts] test seam; nothing is remembered for these
 * @returns {{validator:string, results:{code:string, severity:string, line:number, column:number, message:string}[][]}|null}
 */
export function parseCSharp(sources, hosts) {
  const input = sources.map((s) => Buffer.from(s, 'utf8').toString('base64')).join('\n') + '\n';
  if (hosts) {
    for (const run of hosts) { const answer = run(input, sources.length); if (answer) return answer; }
    return null;
  }
  if (working) return working(input, sources.length);
  if (searched) return null;
  for (const run of candidates(process.env)) {
    const answer = run(input, sources.length);
    if (answer) { working = run; return answer; }
  }
  searched = true;
  return null;
}
