#!/usr/bin/env node
// Owner decision 108: npm run eval:dom -- <archived result.json> --out <new.json>
// Checks the locators of an archived answer on the local fixtures in a real browser. Needs the free ports 4310, 4311,
// 4320 and 4321. Calls no provider, reads no key, runs no generated code, and never overwrites a result.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const argv = process.argv.slice(2);
const at = argv.indexOf('--out');
const out = at >= 0 ? argv.splice(at, 2)[1] : '';
const fail = (m) => { process.stderr.write(`${m}\n`); process.exit(2); };
if (argv.length !== 1 || !out) fail('Usage: npm run eval:dom -- <result.json> --out <new.json>');
const source = path.resolve(argv[0]);
const target = path.resolve(/\.json$/i.test(out) ? out : `${out}.json`);
for (const f of [source, source.replace(/\.json$/i, '.answers.json')]) if (!fs.existsSync(f)) fail(`${f} does not exist.`);
for (const f of [target, target.replace(/\.json$/i, '.md')]) if (fs.existsSync(f)) fail(`${path.basename(f)} exists. Earlier results are never overwritten; choose another name.`);
// Decision 117: the replay acts on the baseline fixtures only.
if (JSON.parse(fs.readFileSync(source, 'utf8')).caseSet) fail('eval:dom replays the baseline journeys only; this result is from another case set.');
fs.rmSync(path.join(root, 'test-results/eval-dom-parts'), { recursive: true, force: true });
// Evaluation keys have no business here: they are not passed on.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^TW_EVAL_/.test(k)));
const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '--config', path.join(root, 'tools/eval/dom/playwright.config.mjs')], { cwd: root, stdio: 'inherit', env: { ...env, TW_DOM_RESULT: source, TW_DOM_OUT: target } });
process.exit(r.status ?? 1);
