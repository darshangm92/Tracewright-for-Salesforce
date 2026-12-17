// Owner decision 117: the org journeys are a case set of their own; the baseline stays the default everywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadCases, parseArgs, runCase, checkpointPath, answerer, main, markdownSummary } from '../../tools/eval/run.mjs';
import { openCheckpoint } from '../../tools/eval/resilience.js';
import { reconcileMarkdown } from '../../tools/eval/reconcile.mjs';
import { sameCaseSet } from '../../tools/eval/compare.mjs';

const root = new URL('../../', import.meta.url);
const BASELINE = ['assert-check', 'cpq-line-editor', 'date-pick', 'new-opportunity', 'related-list-new', 'tab-switch', 'upload', 'validation-error'];
const ORG = ['org-date-pick', 'org-new-opportunity', 'org-validation-error'];

test('EVAL-01 decision 117 two case sets without a common id; the baseline is the default', () => {
  assert.deepEqual(loadCases().map((c) => c.id), BASELINE);
  assert.deepEqual(loadCases(null, 'org').map((c) => c.id), ORG);
  assert.throws(() => loadCases(['org-date-pick']), /Unknown case/);
  assert.equal(parseArgs(['--case-set', 'org']).caseSet, 'org');
  assert.ok(!('caseSet' in parseArgs([])) && !('caseSet' in parseArgs(['--case-set', 'baseline'])));
  assert.throws(() => parseArgs(['--case-set', '../elsewhere']), /one of: baseline, org/);
  const live = ['--live', '--provider', 'groq', '--model', 'm'];
  assert.notEqual(checkpointPath(parseArgs(live)), checkpointPath(parseArgs([...live, '--case-set', 'org'])));
});

test('EVAL-01 decision 117 results of different sets are not compared', () => {
  assert.doesNotThrow(() => sameCaseSet([{}, {}]));
  assert.doesNotThrow(() => sameCaseSet([{ caseSet: 'org' }, { caseSet: 'org' }]));
  assert.throws(() => sameCaseSet([{}, { caseSet: 'org' }]), /different case sets \(baseline, org\)/);
});

test('EVAL-01 decisions 117 and 118 every report that takes several results refuses to mix the sets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-sets-'));
  try {
    const file = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(data)); return f; };
    const base = { tool: 'tracewright-eval', version: 3, provider: 'groq', model: 'm', startedAt: '2026-12-18T00:00:00.000Z', totals: {}, cases: [] };
    const a = file('a.json', base);
    const b = file('b.json', { ...base, caseSet: 'org' });
    const out = path.join(dir, 'report.md');
    const asked = { 'capacity-report.mjs': [a, b, '--out', out], 'compare.mjs': [a, b], 'provider-report.mjs': ['--run', `A=${a}`, '--run', `B=${b}`, '--out', out] };
    for (const [tool, args] of Object.entries(asked)) {
      const r = spawnSync(process.execPath, [fileURLToPath(new URL(`tools/eval/${tool}`, root)), ...args], { encoding: 'utf8' });
      assert.notEqual(r.status, 0, tool);
      assert.match(r.stderr, /different case sets \(baseline, org\)/, tool);
      assert.equal(r.stdout, '', tool);
      assert.equal(fs.existsSync(out), false, tool);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('EVAL-01 decision 118 a checkpoint is resumed and scored again with its own case set only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-sets-'));
  try {
    const meta = { provider: 'groq', model: 'm', resume: false };
    const req = { task: 'testcases', model: 'm', system: 's', user: 'u' };
    const baseline = path.join(dir, 'baseline.json');
    const org = path.join(dir, 'org.json');
    openCheckpoint(baseline, meta).put(req, { text: '{}' });
    openCheckpoint(org, { ...meta, caseSet: 'org' }).put(req, { text: '{}' });
    // A checkpoint without the field is a baseline one; baseline checkpoints are written as before.
    assert.equal('caseSet' in JSON.parse(fs.readFileSync(baseline, 'utf8')), false);
    assert.equal(JSON.parse(fs.readFileSync(org, 'utf8')).caseSet, 'org');
    assert.ok(openCheckpoint(baseline, { ...meta, resume: true }).get(req));
    assert.ok(openCheckpoint(org, { ...meta, resume: true, caseSet: 'org' }).get(req));
    assert.throws(() => openCheckpoint(baseline, { ...meta, resume: true, caseSet: 'org' }), /case set "baseline", not to "org"/);
    assert.throws(() => openCheckpoint(org, { ...meta, resume: true }), /case set "org", not to "baseline"/);
    // The runner passes the set on, with --resume and with --rescore, before any request is made.
    const live = ['--live', '--provider', 'groq', '--model', 'm', '--base-url', 'http://localhost:1/v1', '--quiet', '--checkpoint', baseline, '--case-set', 'org'];
    for (const how of ['--resume', '--rescore']) await assert.rejects(main([...live, how], { callModel: () => { throw new Error('no request may be made'); } }), /case set "baseline", not to "org"/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('EVAL-01 decision 118 the summaries name the case set when it is not the baseline', async () => {
  const opts = parseArgs(['--case-set', 'org', '--cases', 'org-date-pick']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-sets-'));
  try {
    const out = path.join(dir, 'r.json');
    assert.equal(await main(['--case-set', opts.caseSet, '--cases', 'org-date-pick', '--quiet', '--out', out]), 0);
    const result = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.match(fs.readFileSync(path.join(dir, 'r.md'), 'utf8'), /Case set: \*\*org\*\*\. Not the baseline/);
    const { caseSet: _set, ...asBaseline } = result;
    assert.doesNotMatch(markdownSummary(asBaseline), /[Cc]ase set/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const r = { answers: 'x.answers.json', dom: '', totals: {}, cases: [] };
  assert.match(reconcileMarkdown({ ...r, caseSet: 'org' }), /Case set: \*\*org\*\*, not the baseline/);
  assert.doesNotMatch(reconcileMarkdown(r), /[Cc]ase set/);
});

test('EVAL-01 decision 117 every org journey runs through the pipeline on the mock, from its own pages only', async () => {
  const opts = parseArgs(['--case-set', 'org']);
  for (const c of loadCases(null, 'org')) {
    const r = await runCase(c, opts, answerer(opts), await import('../../shared/grounding.js'));
    assert.equal(r.error, undefined, c.id);
    const raw = fs.readFileSync(new URL(`tests/eval/cases-org/${c.id}/recording.json`, root), 'utf8');
    for (const [, host] of raw.matchAll(/https?:\/\/([^/"\\]+)/g)) assert.equal(host, 'localhost:4312', c.id);
  }
});

test('decision 117 the org pages say what was seen and what was filled in, and hold no org data', () => {
  const js = fs.readFileSync(new URL('test-pages-org/app.js', root), 'utf8');
  assert.match(js, /SEEN:/);
  assert.match(js, /FILLED IN:/);
  for (const f of fs.readdirSync(new URL('test-pages-org/', root))) assert.doesNotMatch(fs.readFileSync(new URL(`test-pages-org/${f}`, root), 'utf8'), /force\.com|salesforce\.com|lwc-[0-9a-z]{6,}/i, f);
});
