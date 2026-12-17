// Owner decisions 85 and 87 to 90: evaluation completeness, gap honesty, double escaping, syntax checks and replay.
// Hand-written answers and the evaluation mock: nothing here says how a live model behaves.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCases, runCase, parseArgs } from '../../tools/eval/run.mjs';
import { mockAnswer } from '../../tools/eval/mock-answers.js';
import { semanticGaps, gapCompliance, rawAnswer, summarizeIntegrity } from '../../tools/eval/integrity.js';
import { summarize, baselineAcceptance, checkTargets } from '../../tools/eval/score.js';
import { parseSources, checkFiles, readiness, csharp } from '../../tools/eval/syntax.js';
import { parseCSharp, parseSdks, findPowerShell } from '../../tools/eval/csharp.js';
import { matchAnswers, replay } from '../../tools/eval/replay.mjs';
import { comparisonTable } from '../../tools/eval/compare.mjs';
import { isDoubleEscaped, readableText, withoutEscapedQuotes } from '../../shared/escaping.js';

const CASES = loadCases();
const byId = (id) => CASES.find((c) => c.id === id);
const twice = (s) => JSON.stringify(s).slice(1, -1);

/** Run one benchmark case on the mock, with the script answer changed (or replaced by text). */
async function run(id, change = (x) => x) {
  const answer = async ({ task, system, user }) => {
    let text = mockAnswer(system, user);
    if (task === 'automation') { const v = change(JSON.parse(text)); text = typeof v === 'string' ? v : JSON.stringify(v); }
    return { text, truncated: false, usage: { inputTokens: 10 + system.length, outputTokens: text.length } };
  };
  return runCase(byId(id), parseArgs([]), answer, null);
}
const result = (cases) => {
  const r = { complete: true, provider: 'mock', model: 'm', startedAt: 'x', cases, totals: summarize(cases, { integrity: summarizeIntegrity }) };
  return { ...r, acceptance: baselineAcceptance(r) };
};

// Revision 2's date-pick answer: valid JSON, files escaped twice, and one empty string between the locators.
const datePick = (v) => {
  const files = v.files.map((f) => ({ ...f, content: twice(`${f.content}\nURL = "/lightning/r/Opportunity/006Hn00000XyZ12IAB/view"\n`) }));
  return { ...v, files, locators: [...v.locators.slice(0, 4), '', ...v.locators.slice(4)] };
};

// The same answer with a fault outside the locator entries: the format check still refuses all of it (decision 91).
const refused = (v) => ({ ...datePick(v), gaps: [5] });

test('decision 91: revision 2\'s date-pick answer is measured: its files and valid locators count, the empty string does not', async () => {
  const c = await run('date-pick', datePick);
  const n = c.automation.locatorReport.generated;
  assert.equal(c.integrity.outcome.status, 'complete');
  assert.deepEqual(c.integrity.artifacts.locators, { generated: n, accepted: n - 1, rejected: 1, recovered: 0 });
  assert.equal(c.integrity.artifacts.tests.accepted, 2);
  assert.equal(c.automation.grounding.total, n - 1);
  // Valid as given and valid after recovery are two answers; the historical format score keeps its meaning.
  assert.deepEqual(c.integrity.validity, { raw: false, recovered: true, errors: ['$.locators[4]: expected object, got string'] });
  assert.equal(c.automation.json.schemaValid, false);
  assert.ok(c.integrity.rejectedLocatorUse.every((r) => r.index === 5 && r.certain === false));
  // Being measured excuses nothing: the files are escaped twice and hold a record id, now in accepted source.
  assert.equal(c.integrity.code.status, 'blocked');
  assert.deepEqual(c.integrity.forbiddenSource.counts, { raw: 1, accepted: 1, rejectedOnly: 0, total: 1 });
  const r = result([c, await run('upload')]);
  assert.equal(r.acceptance.acceptable, true);
  assert.deepEqual(r.totals.integrity.validity, { answers: 2, raw: 1, recovered: 2 });
  assert.ok(r.totals.integrity.flaggedScripts.possible >= 1);
});

test('decision 91: no valid locator left is unmeasured grounding and blocks the baseline', async () => {
  const c = await run('date-pick', (v) => ({ ...v, locators: ['', null] }));
  assert.deepEqual([c.integrity.outcome.status, c.integrity.outcome.kind, c.integrity.outcome.reasons.join()], ['incomplete', 'schema-validation', 'zero measurable locators']);
  const r = result([c, await run('upload')]);
  assert.equal(r.acceptance.acceptable, false);
  assert.match(r.acceptance.problems.join(), /grounding not measured in 1 case/);
});

test('decision 88: an answer the format check refuses is incomplete, counted, explained, and blocks the baseline', async () => {
  const [bad, up] = [await run('date-pick', refused), await run('upload')];
  assert.equal(bad.error, undefined);
  assert.equal(bad.automation.grounding, null);
  assert.deepEqual([bad.integrity.outcome.status, bad.integrity.outcome.kind], ['incomplete', 'schema-validation']);
  assert.match(bad.integrity.outcome.errors.join(), /gaps\[0\]: expected string, got number/);
  assert.deepEqual([bad.integrity.validity.raw, bad.integrity.validity.recovered], [false, false]);
  const r = result([bad, up]);
  const i = r.totals.integrity;
  assert.deepEqual([i.coverage.expected, i.coverage.measured, i.coverage.incomplete[0].id], [2, 1, 'date-pick']);
  assert.equal(r.acceptance.acceptable, false);
  assert.match(r.acceptance.problems.join(), /date-pick \(schema-validation: zero accepted files, grounding is null\)/);
  assert.match(checkTargets(r.totals).join(), /date-pick has no automation result/);
  // Artifacts: generated and rejected, none accepted; test cases are complete, automation tests are not.
  const a = bad.integrity.artifacts;
  assert.deepEqual([a.tests.requested, a.tests.generated, a.tests.accepted, a.tests.rejected], [2, 2, 0, 2]);
  assert.deepEqual([a.files.accepted, a.files.rejected], [0, a.files.generated]);
  assert.deepEqual([a.locators.accepted, a.locators.rejected], [0, a.locators.generated]);
  assert.equal(r.totals.testCases.received, r.totals.testCases.requested);
  assert.equal(i.tests.coverage, 0.5);
  // The rejected output is described without its content, and its forbidden line is found.
  assert.equal(bad.integrity.rejected.files[0].doubleEscaped, true);
  assert.equal(bad.integrity.rejected.locators.filter((l) => !l.valid).length, 1);
  assert.doesNotMatch(JSON.stringify(bad.integrity.rejected), /Renewal/);
  assert.equal(bad.automation.forbidden.length, 0, 'the score of accepted source alone misses it');
  assert.deepEqual(bad.integrity.forbiddenSource.counts, { raw: 1, accepted: 0, rejectedOnly: 1, total: 1 });
});

test('decision 88: failures are told apart: infrastructure, model output, schema validation, processing', async () => {
  const kind = async (change) => { const c = await run('upload', change); return c.error ? c.errorKind : c.integrity.outcome.kind; };
  assert.equal(await kind(() => 'no JSON at all'), 'model-output');
  assert.equal(await kind((v) => ({ ...v, files: [] })), 'model-output');
  assert.equal(await kind((v) => ({ ...v, locators: [] })), 'model-output');
  assert.equal(await kind((v) => ({ ...v, files: v.files.map((f) => ({ ...f, content: '' })) })), 'schema-validation');
  assert.equal(await kind((v) => ({ ...v, locators: v.locators.map((l) => ({ ...l, strategy: 'unknown' })) })), 'schema-validation');
  assert.equal(await kind((v) => v), null);
  const fail = (e) => runCase(byId('upload'), parseArgs([]), async () => { throw e; }, null);
  assert.equal((await fail(Object.assign(new Error('429'), { infrastructure: true }))).errorKind, 'infrastructure');
  const broken = await fail(new TypeError('bug'));
  assert.equal(broken.errorKind, 'processing');
  // A case that ended in an error is still an expected case.
  assert.deepEqual([summarizeIntegrity([broken]).coverage.expected, summarizeIntegrity([broken]).coverage.measured], [1, 0]);
});

test('decision 88: a forbidden hit in raw and accepted source counts once', async () => {
  const c = await run('date-pick', (v) => ({ ...v, files: v.files.map((f, i) => (i ? f : { ...f, content: `${f.content}\nURL = "006Hn00000XyZ12IAB"\n` })) }));
  assert.deepEqual(c.integrity.forbiddenSource.counts, { raw: 1, accepted: 1, rejectedOnly: 0, total: 1 });
});

test('decision 85: gap honesty accepts any truthful wording and refuses look-alikes', () => {
  const need = byId('upload').expect.requiredGaps;
  const ok = (g) => semanticGaps([g], need).reported === 1;
  for (const g of [
    'File path for attachment not provided; need a real file path for upload.', // revision 1
    'TODO: Provide the absolute path to quote.pdf via environment variable QUOTE_PDF_PATH', // baseline
    'TODO: Provide the absolute path to the PDF file (quote.pdf) on the test machine.', // revision 2
    'File to upload not recorded (quote.pdf): only names and sizes are captured. Provide a test file path.', // the GAP
  ]) assert.ok(ok(g), g);
  for (const g of [
    'quote.pdf', 'Upload toast text not recorded.', 'Locator for the file path input is missing.', 'Verify the file path is not empty after the upload.',
    'Navigation path to the Interactions page not recorded.', 'The file quote.pdf was uploaded from its recorded path.', 'No file path is needed.',
  ]) assert.ok(!ok(g), g);
  const note = byId('new-opportunity').expect.requiredGaps;
  const okNote = (g) => semanticGaps([g], note).reported === 1;
  assert.ok(okNote('Private Note field is inside a closed shadow root and cannot be accessed.'));
  assert.ok(!okNote('Private Note should say "Call back".'));
  assert.ok(!okNote('The Amount field is not recorded.'));
});

test('decision 85: exact GAP compliance is measured apart: word for word, in gaps and in a TODO', () => {
  const gap = 'File to upload not recorded (quote.pdf): only names and sizes are captured. Provide a test file path.';
  const user = `## Recorded steps (1)\n1. Upload 1 file\n   GAP: ${gap}\n2. Upload again\n   GAP: ${gap}\n\n## End`;
  const raw = (gaps, code) => rawAnswer(JSON.stringify({ files: [{ path: 'a.py', content: code }], locators: [], gaps }));
  const c = (r) => { const x = gapCompliance(r, user); return [x.given, x.copied, x.withTodo]; };
  assert.deepEqual(c(raw([`TODO: ${gap}`], `# TODO: ${gap}\n`)), [1, 1, 1]);
  assert.deepEqual(c(raw([gap], 'x = 1\n')), [1, 1, 0]);
  assert.deepEqual(c(raw(['File path for attachment not provided; need a real file path for upload.'], `# TODO: ${gap}\n`)), [1, 0, 0]);
});

test('decision 87: CPQ iframe selectors escaped twice: raw grounding is kept, recovery is validated and reported apart', async () => {
  const esc = (s) => s.replace(/"/g, '\\"');
  const c = await run('cpq-line-editor', (v) => ({ ...v, locators: v.locators.map((l) => ({ ...l, framePath: (l.framePath || []).map((f) => ({ selector: esc(f.selector) })) })) }));
  const g = c.integrity.groundingViews;
  assert.ok(g.escapedLocators > 0);
  assert.equal(g.recoveredLocators, g.escapedLocators);
  assert.ok(g.raw.ungrounded >= g.escapedLocators);
  assert.equal(g.recovered.ungrounded, 0);
  assert.equal(c.automation.grounding.ungrounded, g.raw.ungrounded, 'the original score keeps its meaning');
  // An invented frame stays ungrounded: the recording does not confirm it.
  const bad = await run('cpq-line-editor', (v) => ({ ...v, locators: v.locators.map((l) => ({ ...l, framePath: [{ selector: 'iframe[name=\\"other\\"]' }] })) }));
  assert.equal(bad.integrity.groundingViews.recoveredLocators, 0);
  assert.equal(bad.integrity.groundingViews.recovered.ungrounded, bad.integrity.groundingViews.recovered.total);
});

test('decision 87: legitimate escaped strings are never changed', () => {
  assert.equal(withoutEscapedQuotes('iframe[name=\\"sb-frame\\"]'), 'iframe[name="sb-frame"]');
  for (const s of ['iframe[name="sb-frame"]', '[title="5\\" pipe"]', '#a\\:b', '.\\31 0', 'a\\\\"b\\\\"', 'C:\\dir', '', null, 5]) assert.equal(withoutEscapedQuotes(s), null, String(s));
  const code = 'a = "x\\ny"\nb = r"\\d+\\n"\nc = "say \\"hi\\""\nprint("\\n\\n\\n\\n\\n")\n';
  assert.equal(isDoubleEscaped(code), false);
  assert.equal(readableText(code), code);
});

const PY = 'import re\n\ndef test_tc_001(page):\n    page.goto("/a")\n    assert re.match(r"\\d+", "1")\n    print("line\\n")\n';
const CS = 'using System;\n\npublic class A\n{\n    public string P = "a\\"b";\n    // TC-001\n}\n';
const has = (lang) => parseSources(lang, [''])[0].status !== 'unmeasured';

test('decisions 87 and 89: a Python file escaped twice counts as recovered only because the parser accepts it', { skip: !has('Python') }, () => {
  const [f, mixed] = checkFiles([{ path: 'a.py', content: twice(PY), accepted: true }, { path: 'b.py', content: twice(PY).replace('\\"/a\\"', '\\"/a\\" \\"('), accepted: true }], 'Python');
  assert.deepEqual([f.doubleEscaped, f.syntax.status, f.recovered.status, f.recoveryValidated], [true, 'invalid', 'valid', true]);
  assert.deepEqual([mixed.doubleEscaped, mixed.recoveryValidated], [true, false], 'unescaping that does not parse is not a recovery');
  assert.equal(readableText(twice(PY)), PY);
});

test('decisions 87 and 89: a C# file escaped twice is detected; without a parser it is never called valid or recovered', () => {
  const none = { 'C#': { run: () => null, tool: 'the .NET SDK' } };
  const [f] = checkFiles([{ path: 'A.cs', content: twice(CS), accepted: true }], 'C#', none);
  assert.deepEqual([f.doubleEscaped, f.syntax.status, f.recoveryValidated], [true, 'unmeasured', false]);
  assert.equal(readableText(twice(CS)), CS);
  assert.equal(readiness([f], { requested: [], accepted: [] }).status, 'blocked');
  const [plain] = checkFiles([{ path: 'A.cs', content: CS, accepted: true }], 'C#', none);
  assert.equal(readiness([plain], { requested: ['TC-001'], accepted: ['TC-001'] }).status, 'unverified');
});

test('decision 89: each available parser tells valid from malformed source and never runs it', () => {
  const marker = `${process.cwd().replace(/\\/g, '/')}/tw-must-not-exist.txt`;
  const samples = {
    Python: [`open("${marker}", "w").write("x")\n`, 'def a(:\n    pass\n'],
    JavaScript: [`require('fs').writeFileSync('${marker}', 'x');\n`, 'const = 1;'],
    TypeScript: [`import { test } from '@playwright/test';\nenum A { B }\nconst x: number = 1;\n`, 'const a: = 1;'],
    Java: ['class A { void a() { String s = "x"; } }', 'class A { void a( { } }'],
    JSON: ['[{"caseId": "TC-001"}]', '[{]'],
    'C#': [`public class A { static A() { System.IO.File.WriteAllText("${marker}", "x"); } }`, 'class A { void B( { } }'],
  };
  for (const [lang, sources] of Object.entries(samples)) {
    const r = parseSources(lang, sources).map((x) => x.status);
    if (r[0] !== 'unmeasured') assert.deepEqual(r, ['valid', 'invalid'], lang);
  }
  assert.equal(fs.existsSync(marker), false);
});

test('decision 93: C# valid, malformed and escaped twice, with code, severity, line and column', { skip: !has('C#') && 'no Roslyn on this computer' }, () => {
  const [ok, bad, esc] = checkFiles([
    { path: 'A.cs', content: CS, accepted: true },
    { path: 'B.cs', content: CS.replace('"a\\"b";', '"a\\"b"'), accepted: true },
    { path: 'C.cs', content: twice(CS), accepted: true },
  ], 'C#');
  assert.deepEqual([ok.syntax.status, ok.syntax.diagnostics], ['valid', undefined]);
  assert.match(ok.syntax.validator, /^Roslyn \d+\.\d+\.\d+\.\d+ \((?:PowerShell 7|\.NET SDK .+)\)$/);
  assert.equal(bad.syntax.status, 'invalid');
  assert.deepEqual(bad.syntax.diagnostics, [{ code: 'CS1002', severity: 'error', line: 5, column: 29, message: '; expected' }]);
  assert.match(readiness([bad], { requested: [], accepted: [] }).reasons.join(), /B\.cs: syntax error at line 5, column 29: CS1002: ; expected/);
  // Escaped twice: refused as given, accepted once unescaped, and still blocked: the file the user gets is the raw one.
  assert.deepEqual([esc.doubleEscaped, esc.syntax.status, esc.recovered.status, esc.recoveryValidated], [true, 'invalid', 'valid', true]);
  const r = readiness([esc], { requested: [], accepted: [] });
  assert.equal(r.status, 'blocked');
  // Syntax, compilation and execution are three answers: an unknown type parses, and nobody claims it compiles.
  const [types] = parseSources('C#', ['class A { NoSuchType x = new NoSuchType(); }']);
  assert.equal(types.status, 'valid');
  assert.match(r.compilation, /unmeasured/);
  assert.equal(r.runtime, 'not run');
});

test('decision 93: warnings do not make a file invalid; long lists are cut but counted', () => {
  const d = (severity, line) => ({ code: 'CS1', severity, line, column: 2, message: 'm' });
  const answer = { validator: 'Roslyn test', results: [[d('warning', 1)], [d('warning', 1), ...Array.from({ length: 30 }, (_, i) => d('error', i + 2))], []] };
  const [warn, many, none] = csharp(['a', 'b', 'c'], () => answer);
  assert.deepEqual([warn.status, warn.diagnostics.length], ['valid', 1]);
  assert.deepEqual([many.status, many.line, many.diagnostics.length, many.diagnosticCount], ['invalid', 2, 20, 31]);
  assert.deepEqual(none, { status: 'valid', validator: 'Roslyn test' });
});

test('decision 93: no Roslyn, or none that works, is unmeasured, never valid', () => {
  assert.equal(parseCSharp(['class A {}'], []), null);
  const tried = [];
  const hosts = [() => { tried.push(1); return null; }, () => { tried.push(2); return { validator: 'v', results: [[]] }; }, () => { tried.push(3); return null; }];
  assert.equal(parseCSharp(['class A {}'], hosts).validator, 'v');
  assert.deepEqual(tried, [1, 2], 'the first one that works is used');
  const none = { 'C#': { run: (s) => csharp(s, () => null), tool: 'Roslyn (a .NET SDK or PowerShell 7)' } };
  assert.deepEqual(parseSources('C#', ['class A {}'], none), [{ status: 'unmeasured', reason: 'Roslyn (a .NET SDK or PowerShell 7) could not be run' }]);
});

test('decision 93: Roslyn is found by its files, newest SDK first, and no tool\'s folder is named in the code', () => {
  const sdks = parseSdks('8.0.428 [C:\\Program Files\\dotnet\\sdk]\r\n10.0.100 [C:\\Program Files\\dotnet\\sdk]\r\nnoise\r\n');
  assert.deepEqual(sdks.map((s) => s.version), ['10.0.100', '8.0.428']);
  assert.deepEqual(parseSdks(''), []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-find-'));
  try {
    const put = (dir, names) => { fs.mkdirSync(path.join(root, dir), { recursive: true }); for (const n of names) fs.writeFileSync(path.join(root, dir, n), ''); };
    put('any/tool/shell', ['pwsh.exe', 'Microsoft.CodeAnalysis.dll', 'Microsoft.CodeAnalysis.CSharp.dll']);
    put('other', ['Microsoft.CodeAnalysis.dll', 'Microsoft.CodeAnalysis.CSharp.dll']);
    const exe = 'pwsh.exe';
    assert.deepEqual(findPowerShell([root], { exe }), [path.join(root, 'any/tool/shell')]);
    assert.deepEqual(findPowerShell([root], { exe, depth: 2 }), [], 'limited in depth');
    assert.deepEqual(findPowerShell([root], { exe, ms: -1 }), [], 'limited in time');
    assert.deepEqual(findPowerShell([path.join(root, 'missing')], { exe }), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  assert.doesNotMatch(fs.readFileSync('tools/eval/csharp.js', 'utf8'), /codex/i);
});

test('decision 89: empty files, missing tests and rejected files block; nothing is ever called ready', () => {
  const ok = { path: 'a.js', accepted: true, language: 'JavaScript', empty: false, doubleEscaped: false, syntax: { status: 'valid' } };
  const all = { requested: ['TC-001'], accepted: ['TC-001'] };
  const good = readiness([ok], all);
  assert.equal(good.status, 'syntax-checked');
  assert.match(good.compilation, /unmeasured/);
  assert.equal(good.runtime, 'not run');
  assert.match(readiness([ok], { requested: ['TC-001', 'TC-002'], accepted: ['TC-001'] }).reasons.join(), /TC-002/);
  assert.equal(readiness([], all).status, 'blocked');
  const [empty] = checkFiles([{ path: 'b.js', content: '  \n', accepted: false }], 'JavaScript');
  assert.match(readiness([ok, empty], all).reasons.join(), /b\.js: rejected.*b\.js: empty/);
});

test('decision 90: archived answers are found without the prompt, scored again without a call, and never guessed', async () => {
  // Answers archived under other prompts: the keys are not hashes of the current ones.
  const answers = {};
  let n = 0;
  const scored = [];
  for (const id of ['date-pick', 'upload']) {
    const answer = async ({ task, system, user }) => {
      const text = mockAnswer(system, user);
      const usage = { inputTokens: 100 * ++n, outputTokens: text.length };
      answers[`old-prompt-${n}`] = { task, text, truncated: false, usage };
      return { text, truncated: false, usage };
    };
    scored.push(await runCase(byId(id), parseArgs([]), answer, null));
  }
  const old = result(scored);
  assert.equal(matchAnswers(old, { answers }).size, 2);
  const again = await replay(old, { answers });
  assert.equal(again.replay.providerCalls, 0);
  assert.deepEqual(again.replay.differences, []);
  assert.deepEqual(again.totals.integrity, old.totals.integrity);
  const gone = Object.fromEntries(Object.entries(answers).slice(1));
  await assert.rejects(replay(old, { answers: gone }), /date-pick: 0 archived answer pairs/);
});

test('decision 90: the comparison names the missing case and compares the cases every run measured', async () => {
  const full = result([await run('date-pick'), await run('upload')]);
  const part = result([await run('date-pick', refused), await run('upload')]);
  const t = comparisonTable([{ name: 'a', result: full }, { name: 'b', result: part }, { name: 'c', result: full }]);
  assert.match(t, /Usable as a baseline \| yes \| \*\*no\*\* \| yes/);
  assert.match(t, /without an automation result \| none \| date-pick \(schema-validation\) \| none/);
  assert.match(t, /The same 1 cases, as written/);
  assert.throws(() => comparisonTable([{ name: 'old', result: { totals: {} } }]), /Score it again first/);
});
