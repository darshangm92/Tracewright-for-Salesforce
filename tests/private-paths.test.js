// Owner decision 150: no tracked text file names a private working document. The repository is public; SPEC.md,
// PROGRESS.md, CLAUDE.md, AGENTS.md, the phase plans and reports, the real-org reports, the strategy file, the session
// prompts and docs/screenshots/ are git-ignored and stay local. Provenance is written in plain text instead ("the
// owner's private report of <date>"). Exceptions: .gitignore (it lists them), this file (it holds the patterns) and
// test-pages/line-editor-sb.html (a frozen fixture whose hash is in the decision 110 baseline).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PRIVATE = [
  /\bSPEC\.md\b/,
  /\bPROGRESS\.md\b/,
  /\bCLAUDE\.md\b/,
  /\bAGENTS\.md\b/,
  /\bdocs\/phase-/,
  /\bphase-\d[\w-]*\.md\b/,
  /\bdocs\/real-org-/,
  /\breal-org-[\w-]*\.md\b/,
  /SALESFORCE_LOCATOR_STRATEGY/,
  /next-session-prompt/,
  /owner-tasks-/,
  /d94-d99/,
  /d138-impact/,
  /\bdocs\/screenshots\//,
];

const ALLOWED = new Set(['.gitignore', 'tests/private-paths.test.js', 'test-pages/line-editor-sb.html']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'eval-results', 'test-results', 'playwright-report', '.claude']);

/** Files that are private by .gitignore ("Working documents"); only used when git is not available. */
function privateFile(rel) {
  if (['CLAUDE.md', 'AGENTS.md', 'PROGRESS.md', 'SPEC.md'].includes(rel)) return true;
  if (rel.startsWith('docs/screenshots/')) return true;
  return rel.startsWith('docs/') && rel.endsWith('.md') && !['docs/locator-strategy.md', 'docs/sandbox-validation.md'].includes(rel);
}

function walk(dir, out) {
  for (const d of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${d.name}` : d.name;
    if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) walk(rel, out); } else if (d.isFile() && !privateFile(rel)) out.push(rel);
  }
  return out;
}

/** Decision 150 The files to check: tracked and new files git would add, or, without git, the tree less what is ignored. */
function repositoryFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const files = out.split('\0').filter(Boolean);
    if (files.length) return { how: 'git', files: files.filter((f) => !SKIP_DIRS.has(f.split('/')[0])) };
  } catch { /* no git, or not a repository: walk the tree */ }
  return { how: 'walk', files: walk('', []) };
}

/** A text file: no NUL byte in its first 8 KB. */
function readText(rel) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return null; // deleted in the working tree
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, 8192).includes(0)) return null;
  return buf.toString('utf8');
}

test('decision 150: no tracked text file names a private working document', () => {
  const { how, files } = repositoryFiles();
  assert.ok(files.length > 100, `${how}: found only ${files.length} files`);
  assert.ok(files.includes('README.md') && files.includes('shared/sf-config.js'), how);
  const hits = [];
  for (const rel of files) {
    if (ALLOWED.has(rel)) continue;
    const text = readText(rel);
    if (text == null) continue;
    text.split('\n').forEach((line, i) => {
      for (const re of PRIVATE) if (re.test(line)) hits.push(`${rel}:${i + 1} ${re}`);
    });
  }
  assert.deepEqual(hits, []);
});

test('decision 150: the guard patterns catch each private name and leave plain-text provenance alone', () => {
  const caught = (s) => PRIVATE.some((re) => re.test(s));
  for (const s of ['see SPEC.md section 17', 'PROGRESS.md, "Pitfalls"', 'CLAUDE.md', 'AGENTS.md', 'docs/phase-8-report.md',
    'the checklists of `phase-1-report.md`', 'docs/real-org-findings-2026-12-12.md', 'real-org-rechecks-2026-12-21.md',
    'docs/SALESFORCE_LOCATOR_STRATEGY.md', 'docs/next-session-prompt.md', 'docs/owner-tasks-release-8.1-2026-12-23.md',
    'docs/d94-d99-defect-assessment-2026-12-23.md', 'docs/d138-impact-assessment-2026-12-22.md', 'docs/screenshots/a.png']) {
    assert.ok(caught(s), s);
  }
  for (const s of ['the owner\'s private report of 2026-12-12 (Developer Edition org with CPQ)', 'SPEC section 16',
    'owner decision 150', 'docs/locator-strategy.md', 'docs/sandbox-validation.md', 'Phase 5 report, section 7']) {
    assert.ok(!caught(s), s);
  }
});

test('decision 150: the frozen fixture is the one exception, and the Zephyr check file is git-ignored', () => {
  const fixture = readText('test-pages/line-editor-sb.html');
  assert.ok(fixture && /docs\/real-org-/.test(fixture), 'the exception still names the report (frozen, hashed)');
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/);
  assert.ok(ignore.includes('docs/tracewright-zephyr-scale-import-check.csv'));
});
