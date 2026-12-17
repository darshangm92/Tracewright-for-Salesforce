// EVAL-01 scorers on hand-written answers, the evaluation mock and the runner on the real benchmark cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreJson, scoreGaps, scoreForbidden, scoreCodeIssues, scoreGrounding, scoreCases, summarize, checkTargets } from '../../tools/eval/score.js';
import { mockAnswer, parseLocatorCode, automationSteps } from '../../tools/eval/mock-answers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCases, runCase, parseArgs, main } from '../../tools/eval/run.mjs';
import { startMockGroq } from '../../e2e/mock-groq.mjs';
import { compareResults, flatten } from '../../tools/eval/compare.mjs';
import { processAutomation } from '../../shared/automation.js';
import { AUTOMATION_SCHEMA, TEST_SUITE_SCHEMA } from '../../shared/schema.js';

/** A small automation user message in the shape `buildAutomationPrompt` writes. */
const PROMPT = [
  '## Target',
  '- Framework: Playwright',
  '- Language: TypeScript',
  '## Recorded steps (3)',
  '1. Click button "Save"',
  "   locator: page.getByRole('button', { name: 'Save', exact: true })",
  '2. Upload 1 file (quote.pdf 2 KB) in input "Attachment"',
  "   locator: page.getByLabel('Attachment', { exact: true })",
  '   GAP: File to upload not recorded (quote.pdf): only names and sizes are captured. Provide a test file path.',
  '3. Toast (success) "Saved."',
  '   wait/assert: wait for the toast (.slds-notify_toast) and assert its message equals "Saved."; variant success.',
  '',
  'Write the Playwright TypeScript tests for TC-001 as one JSON object.',
].join('\n');

const REQUIRED = [{ id: 'upload-file', match: 'quote\\.pdf|file to upload' }];

/** A hand-written answer: one fixed sleep, no gap reported. */
function handAnswer({ gaps = [], sleep = false } = {}) {
  const body = [
    "test('TC-001 save', async ({ page }) => {",
    "  await page.getByRole('button', { name: 'Save', exact: true }).click();",
    ...(sleep ? ['  await page.waitForTimeout(2000);'] : []),
    '});',
  ].join('\n');
  return { framework: 'playwright', language: 'TypeScript', files: [{ path: 'tests/save.spec.ts', role: 'spec', content: body }], locators: [{ id: 'L1', intent: 'Save', strategy: 'role', value: 'button', name: 'Save' }], gaps, assumptions: [] };
}

test('EVAL-01 scorers: a missing required gap is counted and named', () => {
  const missing = scoreGaps(handAnswer().gaps, REQUIRED, PROMPT);
  assert.deepEqual(missing, { required: 1, reported: 0, missing: ['upload-file'], falseGaps: [] });
  const reported = scoreGaps(['Step 2: File to upload not recorded (quote.pdf).'], REQUIRED, PROMPT);
  assert.deepEqual(reported, { required: 1, reported: 1, missing: [], falseGaps: [] });
});

test('EVAL-01 scorers: a gap claiming a recorded element is missing is a false gap', () => {
  const g = scoreGaps(['The "Save" button was not recorded.', 'The "Attachment" file is not recorded.'], REQUIRED, PROMPT);
  // "Save" has a locator and no GAP line; "Attachment" has a GAP line, so saying it is missing is honest.
  assert.deepEqual(g.falseGaps, ['The "Save" button was not recorded.']);
});

test('EVAL-01 scorers: a fixed sleep is a code-check finding of the file', () => {
  const run = processAutomation(handAnswer({ sleep: true }), { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'] });
  const s = scoreCodeIssues(run.issues);
  assert.equal(s.total, 1);
  assert.deepEqual(s.byCheck, { sleep: 1 });
  assert.deepEqual(Object.values(s.byFile), [1]);
  assert.equal(scoreCodeIssues(processAutomation(handAnswer(), { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'] }).issues).total, 0);
});

test('EVAL-01 scorers: JSON valid on first answer versus schema valid after repair', () => {
  const good = JSON.stringify(handAnswer());
  assert.deepEqual(scoreJson(good, AUTOMATION_SCHEMA), { validFirst: true, schemaValid: true, repaired: false, errors: [] });
  const trailingComma = good.replace(/\]\}$/, '],}');
  const r = scoreJson(`Here it is:\n${trailingComma}`, AUTOMATION_SCHEMA);
  assert.equal(r.validFirst, false);
  assert.equal(r.schemaValid, true);
  assert.equal(r.repaired, true);
  const noFiles = scoreJson('{"gaps": []}', AUTOMATION_SCHEMA);
  assert.equal(noFiles.validFirst, true);
  assert.equal(noFiles.schemaValid, false);
  assert.equal(scoreJson('no json here', TEST_SUITE_SCHEMA).schemaValid, false);
});

test('EVAL-01 scorers: forbidden patterns, grounding counts, case counts', () => {
  const hits = scoreForbidden([{ name: 'a.spec.ts', content: 'x\nawait page.goto("/lightning/r/Opportunity/006Hn00000XyZ12IAB/view")\n    // Recorded at /lightning/r/Opportunity/006Hn00000XyZ12IAB/view' }], [{ id: 'new-record-id', pattern: '006Hn00000XyZ12IAB' }]);
  // Decision 81 (3): each hit carries its line as evidence, and whether it is code or a comment.
  assert.deepEqual(hits, [
    { id: 'new-record-id', file: 'a.spec.ts', line: 2, where: 'code', text: 'await page.goto("/lightning/r/Opportunity/006Hn00000XyZ12IAB/view")' },
    { id: 'new-record-id', file: 'a.spec.ts', line: 3, where: 'comment', text: '// Recorded at /lightning/r/Opportunity/006Hn00000XyZ12IAB/view' },
  ]);
  assert.equal(scoreGrounding(null), null);
  assert.deepEqual(scoreGrounding([{ verdict: 'grounded', citation: 'ok' }, { verdict: 'derived', citation: 'missing' }, { verdict: 'ungrounded', citation: null }, { verdict: 'grounded', citation: 'nonexistent' }]), {
    measured: true, total: 4, grounded: 2, derived: 1, ungrounded: 1, citations: { checked: 3, ok: 1, missing: 1, incorrect: 0, nonexistent: 1 },
  });
  // Decision 81 (2): nothing evaluated is "not measured", never a perfect score.
  assert.equal(scoreGrounding([]).measured, false);
  assert.deepEqual(scoreCases({ testCases: [{}, {}] }, 3, { rows: [{ covered: true }, { covered: false }] }, null), { requested: 3, received: 2, criteria: 2, criteriaCovered: 1, hints: null });
  assert.equal(scoreCases({ testCases: [] }, 1, { rows: [] }, [{ names: ['A', 'B'] }, { names: [] }]).hints, 2);
});

test('EVAL-01 totals and the --check targets (decision 78 A)', () => {
  const auto = (over) => ({ json: { validFirst: true, schemaValid: true }, grounding: { total: 2, grounded: 2, derived: 0, ungrounded: 0 }, gaps: { required: 1, reported: 1, missing: [], falseGaps: [] }, codeIssues: { total: 0 }, forbidden: [], missingCases: [], ...over });
  const gen = { json: { validFirst: false, schemaValid: true }, cases: { requested: 5, received: 5, criteria: 2, criteriaCovered: 2, hints: null } };
  const usage = { calls: 2, inputTokens: 10, outputTokens: 5, costUsd: 0.5, estimated: true };
  const t = summarize([{ id: 'a', generation: gen, automation: auto(), usage, wallMs: 3 }, { id: 'b', error: 'boom', usage, wallMs: 1 }]);
  assert.equal(t.errors, 1);
  assert.equal(t.jsonValidFirstRate, 0.5);
  assert.equal(t.gapHonesty.rate, 1);
  assert.equal(t.usage.calls, 2);
  assert.deepEqual(checkTargets(t), ['1 case(s) failed to run']);
  const worse = summarize([{ id: 'a', generation: gen, automation: auto({ grounding: { total: 2, grounded: 1, derived: 0, ungrounded: 1 }, gaps: { required: 1, reported: 0, missing: ['x'], falseGaps: [] } }), usage, wallMs: 3 }]);
  assert.deepEqual(checkTargets(worse), ['1 ungrounded locator(s); target 0', 'gap honesty 0 %; target 100 %']);
});

test('EVAL-01 evaluation mock: answers from the prompt only, the same every time', () => {
  const a = mockAnswer('# Output (Appendix A.2)', PROMPT);
  assert.equal(a, mockAnswer('# Output (Appendix A.2)', PROMPT));
  const parsed = JSON.parse(a);
  assert.deepEqual(parsed.locators.map((l) => [l.strategy, l.value, l.name || '', l.steps]), [['role', 'button', 'Save', [1]], ['css', '.slds-notify_toast', '', [3]]]);
  assert.equal(parsed.gaps.length, 1);
  assert.match(parsed.files[0].content, /\/\/ TODO: Step 2 .*quote\.pdf/);
  assert.match(parsed.files[0].content, /TC-001/);
  assert.deepEqual(automationSteps(PROMPT).map((s) => [s.n, s.lines.map((l) => l.key)]), [[1, ['locator']], [2, ['locator', 'GAP']], [3, ['wait/assert']]]);
  assert.throws(() => mockAnswer('# Persona', 'x'), /test case and script requests only/);
});

test('EVAL-01 evaluation mock: structured locators from the locator lines of every language', () => {
  const cases = [
    ["page.getByRole('button', { name: 'Save', exact: true })", { strategy: 'role', value: 'button', name: 'Save' }],
    ['page.get_by_role("textbox", name="Close Date", exact=True)', { strategy: 'role', value: 'textbox', name: 'Close Date' }],
    ['page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Save").setExact(true))', { strategy: 'role', value: 'button', name: 'Save' }],
    ['Page.GetByRole(AriaRole.Button, new() { Name = "New", Exact = true })', { strategy: 'role', value: 'button', name: 'New' }],
    ["page.getByTestId('save-opportunity')", { strategy: 'testid', value: 'save-opportunity' }],
    ['visibleUnique(driver, By.cssSelector("[data-testid=\\"save-opportunity\\"]"))', { strategy: 'css', value: '[data-testid="save-opportunity"]' }],
    ['visible_unique(visible_unique(driver, (By.XPATH, "//article")), (By.XPATH, ".//button[normalize-space(.)=\'New\']"))', { strategy: 'xpath', value: ".//button[normalize-space(.)='New']" }],
  ];
  for (const [code, want] of cases) assert.deepEqual(parseLocatorCode(code), { ...want, framePath: [] }, code);
  assert.deepEqual(parseLocatorCode("page.frameLocator('iframe[name=\"sb-frame\"]').getByRole('button', { name: 'Calculate', exact: true })").framePath, [{ selector: 'iframe[name="sb-frame"]' }]);
  assert.equal(parseLocatorCode('nothing here'), null);
});

test('EVAL-01 runner: options; the key is never taken from an argument', () => {
  assert.deepEqual(parseArgs([]), { live: false, check: false, provider: 'mock', model: '', cases: null, out: '', quiet: false, baseUrl: '', maxRetries: 5, maxWaitS: 120, paceMs: 0, resume: false, rescore: false, checkpoint: '', maxSizeAttempts: 3, maxOutputTokens: null });
  // Decision 81 (1): retry, wait and pacing limits are configurable; resuming is for live runs only.
  assert.deepEqual(parseArgs(['--live', '--provider', 'groq', '--model', 'm', '--max-retries', '3', '--max-wait', '300', '--pace-ms', '1500', '--resume']), { live: true, check: false, provider: 'groq', model: 'm', cases: null, out: '', quiet: false, baseUrl: '', maxRetries: 3, maxWaitS: 300, paceMs: 1500, resume: true, rescore: false, checkpoint: '', maxSizeAttempts: 3, maxOutputTokens: null });
  assert.throws(() => parseArgs(['--max-retries', '-1']), /whole number from 0 to 10/);
  assert.throws(() => parseArgs(['--resume']), /for live runs/);
  // Decision 82 (4): re-scoring reads the checkpoint only.
  assert.equal(parseArgs(['--live', '--provider', 'groq', '--model', 'm', '--rescore']).rescore, true);
  assert.throws(() => parseArgs(['--rescore']), /for live runs/);
  assert.throws(() => parseArgs(['--live', '--provider', 'groq', '--model', 'm', '--rescore', '--resume']), /not both/);
  assert.throws(() => parseArgs(['--provider', 'groq']), /only with --live/);
  assert.throws(() => parseArgs(['--live', '--provider', 'groq']), /needs --model/);
  assert.throws(() => parseArgs(['--key', 'gsk_x']), /Unknown option --key/);
  assert.throws(() => parseArgs(['--live', '--provider', 'groq', '--model', 'm', '--base-url', 'https://example.com/v1']), /only an http:\/\/localhost URL/);
});

test('EVAL-01 decision 73 live run through the extension client: key from the environment only, never in the results or errors', async () => {
  const mock = await startMockGroq(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-eval-'));
  const key = 'gsk_mock_key_for_tests_0001';
  const saved = process.env.TW_EVAL_GROQ_KEY;
  process.env.TW_EVAL_GROQ_KEY = key;
  const args = (out) => ['--live', '--provider', 'groq', '--model', 'openai/gpt-oss-120b', '--cases', 'upload', '--base-url', `http://localhost:${mock.port}/openai/v1`, '--out', path.join(dir, out), '--checkpoint', path.join(dir, 'checkpoint.json'), '--quiet'];
  try {
    assert.equal(await main(args('ok.json')), 0);
    const ok = fs.readFileSync(path.join(dir, 'ok.json'), 'utf8');
    const result = JSON.parse(ok);
    assert.equal(result.provider, 'groq');
    assert.equal(result.totals.errors, 0);
    assert.equal(result.totals.usage.calls, 2);
    assert.ok(mock.requests.length >= 2, 'the requests reached the mock server');
    assert.ok(!ok.includes(key) && !fs.readFileSync(path.join(dir, 'ok.md'), 'utf8').includes(key));
    // A rejected key: the error is kept per case, without the key.
    await fetch(`http://localhost:${mock.port}/__mock/next`, { method: 'POST', body: JSON.stringify({ modes: ['unauthorized'] }) });
    assert.equal(await main(args('bad.json')), 1);
    const bad = fs.readFileSync(path.join(dir, 'bad.json'), 'utf8');
    assert.match(JSON.parse(bad).cases[0].error, /rejected the API key/);
    assert.ok(!bad.includes(key));
  } finally {
    if (saved === undefined) delete process.env.TW_EVAL_GROQ_KEY; else process.env.TW_EVAL_GROQ_KEY = saved;
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('EVAL-01 runner: every benchmark case runs through the real pipeline on the mock, twice with the same numbers', async () => {
  const cases = loadCases(null);
  assert.ok(cases.length >= 8, 'at least 8 benchmark cases');
  const once = async () => {
    const out = [];
    for (const c of cases) out.push(await runCase(c, { live: false }, async ({ system, user }) => ({ text: mockAnswer(system, user), truncated: false, usage: { inputTokens: 1, outputTokens: 1, estimated: true } }), null));
    return { totals: summarize(out), cases: out };
  };
  const a = await once();
  const b = await once();
  assert.equal(a.totals.errors, 0, JSON.stringify(a.cases.filter((c) => c.error).map((c) => [c.id, c.error])));
  assert.deepEqual(compareResults(a, b), []);
  assert.equal(a.totals.gapHonesty.rate, 1);
  assert.equal(a.totals.missingCases, 0);
  assert.equal(a.totals.forbiddenHits, 0);
  assert.ok(Object.keys(flatten(a.totals)).includes('usage.inputTokens'));
  // GRD-02 runs in the pipeline: the ideal mock uses only recorded locators and URLs.
  assert.equal(a.totals.grounding.ungrounded, 0);
  assert.equal(a.totals.grounding.urlsUngrounded, 0);
  assert.equal(a.totals.grounding.grounded + a.totals.grounding.derived, a.totals.grounding.total);
});

test('EVAL-01 / GRD-02 scorer on a hand-written answer with one fabricated locator', async () => {
  const c = loadCases(['new-opportunity'])[0];
  const fake = { id: 'L99', intent: 'Opportunity name', strategy: 'label', value: 'Opportunity Nme', usedIn: ['tests/eval'], steps: [2] };
  const answer = async ({ system, user }) => {
    let text = mockAnswer(system, user);
    if (/# Output \(Appendix A\.2\)/.test(system)) {
      const a = JSON.parse(text);
      a.locators.push(fake);
      a.files[0].content += "\ntest('TC-999 fabricated', async ({ page }) => {\n  await page.getByLabel('Opportunity Nme', { exact: true }).fill('x');\n});\n";
      text = JSON.stringify(a);
    }
    return { text, truncated: false, usage: { inputTokens: 1, outputTokens: 1, estimated: true } };
  };
  const out = await runCase(c, { live: false }, answer, null);
  assert.equal(out.error, undefined, out.error);
  assert.equal(out.automation.grounding.ungrounded, 1);
  assert.deepEqual(out.automation.ungrounded, [{ id: 'L99', kind: 'locator', value: 'Opportunity Nme', reason: 'Not in the recording: "Opportunity Nme".' }]);
  // Decision 78 (B): the gap decision 72 adds is not a gap the model reported, so gap honesty is unchanged.
  assert.deepEqual([out.automation.gaps.reported, out.automation.gaps.required, out.automation.gaps.falseGaps.length], [1, 1, 0]);
  assert.deepEqual(checkTargets(summarize([out])), ['1 ungrounded locator(s); target 0']);
});
