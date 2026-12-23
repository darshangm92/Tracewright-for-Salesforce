// PRM-01 revision 2 / owner decision 84 (4): deterministic regression tests for the script evidence contract. They check
// what the prompt says and what the pipeline does with an answer; they say nothing about how a live model behaves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { persona, PERSONA_JOBS, SCRIPT_EVIDENCE_RULES } from '../background/prompts/persona.js';
import { buildAutomationRequest } from '../background/automate-input.js';
import { automationFromText } from '../background/parse-automation.js';
import { defaultSettings } from '../shared/settings.js';
import { AUTOMATION_LOCATOR_SCHEMA } from '../shared/schema.js';
import { loadCases } from '../tools/eval/run.mjs';
import { scoreForbidden, scoreGaps } from '../tools/eval/score.js';

const BLOCK = `\n\nEvidence rules for scripts:\n${SCRIPT_EVIDENCE_RULES.join('\n')}`;
const CASES = loadCases();
const byId = (id) => CASES.find((c) => c.id === id);

/** The automation request of a benchmark case with one selected test case. */
function request(c) {
  const s = defaultSettings();
  s.automation.framework = c.expect.framework;
  s.automation.language = c.expect.language;
  s.automation.loginStrategy = 'frontdoor';
  const tc = { id: 'TC-001', title: 'One case', steps: [], preconditions: [], testData: [], dataSetup: [], expectedResult: 'Done' };
  return buildAutomationRequest(s, c.recording, { id: 'r', testCases: [tc], maskMap: [], recordingId: c.recording.id, context: null }, ['TC-001']);
}

/** The pipeline's run for an answer, as the extension processes it. */
function processed(c, answer) {
  const r = request(c);
  return automationFromText(JSON.stringify({ framework: c.expect.framework, language: c.expect.language, followsReference: false, files: [], locators: [], gaps: [], assumptions: [], deviations: [], ...answer }), {
    framework: r.framework, language: r.language, caseIds: r.caseIds, hasReference: false, unstablePatterns: r.unstablePatterns, loginValues: r.loginValues, fallbackName: 'spec', grounding: r.grounding,
  });
}

// Revision 1 system goldens. When a later owner decision changes one of these prompts, update or remove its line.
const REVISION_1 = {
  'prompt-automation-playwright-ts.system.txt': 'a645cbd4c4a83e36f7cecbf961ba957df5624d32e117d3eb05227cfe7e2e27f3',
  'prompt-automation-pom-dd-playwright-ts.system.txt': 'd68ef321e87d0c1d25c8610272702b09361f8e6ab15f04c570ff72fb6c08b18b',
  'prompt-automation-selenium-java.system.txt': '4df75f8336303be1adf6b8e22bc00c633b84c9be2b0b89bf008bebde340314dd',
  'prompt-bugreport.system.txt': 'debcd3f79a1c9e856a625d2a591371f3c2b2db0b92b3c926facefa96cb3becdf',
  'prompt-datasetup.system.txt': '93e6794e3e2987550dc821ca3e18b64f50ca12fedc6e1f3d51fc4a64c8c18054',
  'prompt-fix-locator.system.txt': '69b4e99a58cefa6fa5bc9c70123e6b71bd88f669a4771a19503e4300b24f935c',
  'prompt-regenerate.system.txt': 'dd86652e4dae5a8314f35d6c8125612e03f98c7088651046045a9a27b6e81f31',
  'prompt-review.system.txt': 'a7f97450247dd2c719d9ab2d2187ab2a18d4266371e4e338e3776f58a83ce404',
  'prompt-testcases-batch2.system.txt': '5426bdc1035118b8e0e86f920768060f5024dc70e110d31af390bda077968a14',
  'prompt-testcases-depth.system.txt': 'e05890010e70662408625663043f831db9cea15dce8793aa4b75e9a763d63031',
  'prompt-testcases.system.txt': '065f807f2fcc79cb58f09f2878634368cf2f3a6e8b02c34be8819696bb5d34a4',
};

// Owner decision 137 added one line to the automation prompt without a reference script; it is taken out before hashing.
const LIBRARIES_137 = /^- Libraries \(owner decision 137\):.*\n/m;

test('decision 84: the system goldens differ from revision 1 by the approved script rules and decision 137 only', { skip: process.env.UPDATE_GOLDEN === '1' }, () => {
  for (const [name, sha] of Object.entries(REVISION_1)) {
    const text = readFileSync(new URL(`./golden/${name}`, import.meta.url), 'utf8');
    const script = name.startsWith('prompt-automation');
    assert.equal(text.split(BLOCK).length, script ? 2 : 1, `${name}: the block is ${script ? 'there once' : 'absent'}`);
    assert.equal(text.split('\n').filter((l) => LIBRARIES_137.test(`${l}\n`)).length, script ? 1 : 0, `${name}: the decision 137 line is ${script ? 'there once' : 'absent'}`);
    assert.equal(createHash('sha256').update(text.replace(BLOCK, '').replace(LIBRARIES_137, '')).digest('hex'), sha, name);
  }
});

test('decision 84: the contract states every approved instruction, for automation only, and stays short', () => {
  const rules = SCRIPT_EVIDENCE_RULES.join('\n');
  for (const re of [
    /recorded example value is not automatically reusable test data/,
    /Never hardcode a Salesforce record ID for a record created during the test/,
    /Capture generated identifiers at run time from evidence the application shows/,
    /Copy every GAP of the input .*"gaps".*TODO/,
    /Never invent a file path, credential, record identifier, configuration value or missing test data/,
    /Use only the locator strategies listed/,
    /Never invent an iframe or shadow root selector/,
    /When evidence is insufficient, name the missing evidence/,
  ]) assert.match(rules, re);
  assert.ok(rules.length < 900, `${rules.length} characters`);
  for (const job of PERSONA_JOBS) assert.equal(persona(job, { framework: 'Playwright', language: 'Java' }).includes(BLOCK), job === 'automation', job);
});

test('decision 84: every GAP of a recording reaches the prompt as a GAP line at its step', () => {
  let total = 0;
  for (const c of CASES) {
    const r = request(c);
    const lines = r.user.split('\n').filter((l) => /^ {3}GAP: /.test(l)).map((l) => l.replace(/^ {3}GAP: /, ''));
    assert.equal(lines.length, r.stepGaps.length, c.id);
    r.stepGaps.forEach((g, i) => assert.ok(g.endsWith(lines[i]), `${c.id}: ${g}`));
    total += lines.length;
  }
  assert.ok(total >= 3, 'the benchmark has recordings with gaps');
});

test('decision 84: a missing upload file path is a GAP; copied it satisfies the benchmark, an invented path is flagged', () => {
  const c = byId('upload');
  const r = request(c);
  const gap = /^ {3}GAP: (File to upload not recorded \(quote\.pdf\).*)$/m.exec(r.user)[1];
  const run = processed(c, {
    gaps: [gap],
    files: [{ path: 'tests/A.cs', role: 'spec', content: `// TC-001\n// TODO: ${gap}\nvar path = Environment.GetEnvironmentVariable("UPLOAD_FILE");\n` }],
  });
  assert.ok(run.gaps.includes(gap));
  assert.deepEqual(scoreGaps(run.gaps, c.expect.requiredGaps, r.user).missing, []);
  assert.deepEqual(scoreForbidden(run.files, c.expect.forbidden), []);
  const bad = processed(c, { files: [{ path: 'tests/A.cs', role: 'spec', content: '// TC-001\nvar path = @"C:\\fakepath\\quote.pdf";\n' }] });
  assert.deepEqual(scoreForbidden(bad.files, c.expect.forbidden).map((h) => [h.id, h.where]), [['invented-path', 'code']]);
});

test('decision 84: a hardcoded record id is flagged; an id read from the page URL after Save is not', () => {
  const c = byId('date-pick');
  const file = (body) => ({ files: [{ path: 'tests/test_a.py', role: 'spec', content: `def test_tc_001(page):\n${body}\n` }] });
  const fixed = processed(c, file('    page.goto(BASE_URL + "/lightning/r/Opportunity/006Hn00000XyZ12IAB/view")'));
  assert.deepEqual(scoreForbidden(fixed.files, c.expect.forbidden).map((h) => h.id), ['new-record-id']);
  const dynamic = processed(c, file('    page.wait_for_url(re.compile(r"/lightning/r/Opportunity/[^/]+/view"))\n    record_id = page.url.split("/")[-2]'));
  assert.deepEqual(scoreForbidden(dynamic.files, c.expect.forbidden), []);
});

test('decision 84: the prompt lists exactly the schema\'s strategies, and any other one is dropped and reported', () => {
  const c = byId('date-pick');
  const listed = /"strategy": "([^"]+)"/.exec(request(c).system)[1].split(' | ');
  assert.deepEqual([...listed].sort(), [...AUTOMATION_LOCATOR_SCHEMA.properties.strategy.enum].sort());
  const run = processed(c, {
    files: [{ path: 'tests/test_a.py', role: 'spec', content: 'def test_tc_001(page):\n    pass\n' }],
    locators: [{ id: 'L1', intent: 'Edit', strategy: 'unknown', value: '', usedIn: [], steps: [] }, { id: 'L2', intent: 'Close Date', strategy: 'role', value: 'textbox', name: 'Close Date', usedIn: [], steps: [3] }],
  });
  assert.deepEqual(run.locators.map((l) => l.id), ['L2']);
  assert.equal(run.locatorReport.dropped, 1);
  assert.match(run.locatorReport.problems[0].errors[0], /strategy/);
});
