// TEST-04 Mock Groq server for e2e tests (LLM-12 points the extension here in dev mode). Never needs a real key.
// Default: the happy path (models list, test case generation). When the user message carries the masked placeholder
// <EMAIL_1>, TC-001 uses it in its test data (owner decision 11). Automation requests (the SDET persona) get a small
// spec file per framework and language with a TODO for one gap (Appendix A.2). GEN-10: when the user message lists
// acceptance criteria, only TC-001 covers AC-1 (so the RTM shows gaps); an "uncovered criteria" run gets one case per
// listed criterion, numbered from the first ID the prompt asks for.
// Error modes are queued per chat completion request through a control endpoint, so a test decides what the next
// calls return:
//   POST /__mock/next   {"modes": ["rateLimit", "ok"], "retryAfter": 2}   queue modes (one per request)
//   POST /__mock/reset                                                     clear the queue and the request log
// LLM-13 (owner decision 65): the same server plays every cloud provider behind the dev base URL. Chat completions
// accept Bearer keys of the mock's providers (gsk_ Groq, sk- OpenAI, sk-or- OpenRouter, AIza Gemini); the Anthropic
// Messages API is POST <prefix>/messages with x-api-key sk-ant-...; GET <prefix>/models answers in the format of the
// provider the key belongs to; GET <prefix>/key is OpenRouter's key check. Every request's headers are kept in
// `headersSeen` (the key itself is never kept: only its prefix).
// Modes: ok, truncated, invalidJson (repairable), garbage (not JSON at all), rateLimit (429 + retry-after),
// tooLarge (413), unauthorized (401), serverError (500), stream (server-sent events; also used when the request
// asks for stream: true), badFix (AUTO-08: a fix that does not match), badData (AUTO-04: a data file with an
// invented value), strayLocator (decision 91), escapedRecordId (decisions 96 and 97: the spec file's line breaks escaped
// twice, with a record page in a page.goto; the ID comes from `recordId` of /__mock/next, because requests no longer hold it),
// recordRef (decision 104: the request's reference for a created record used as if it were an ID), placeholderLocator
// (decision 107: a "missing" locator that code runs, one that stays in a comment, and an XPath with a null name).
import http from 'node:http';

export const MOCK_MODES = ['ok', 'truncated', 'invalidJson', 'garbage', 'rateLimit', 'tooLarge', 'unauthorized', 'serverError', 'stream', 'badFix', 'badData', 'strayLocator', 'escapedRecordId', 'recordRef', 'placeholderLocator'];
let recordId = '';

function cases(n, start = 1, email = '', acFor = () => []) {
  return Array.from({ length: n }, (_, i) => {
    const id = `TC-${String(start + i).padStart(3, '0')}`;
    const negative = i % 3 === 1;
    return {
      id,
      title: negative ? `Save is blocked when "Opportunity Name" is empty (${id})` : `Create an opportunity with the recorded values (${id})`,
      module: 'Opportunities',
      sfObject: 'Opportunity',
      type: negative ? 'Negative' : 'Functional',
      priority: ['High', 'Medium', 'Low'][i % 3],
      tags: ['mock'],
      acceptanceCriteria: acFor(i),
      userContext: '',
      preconditions: ['User can create opportunities'],
      dataSetup: [],
      testData: ['Opportunity Name = Mock Opp', ...(email && i === 0 ? [`Contact Email = ${email}`] : [])],
      steps: [
        { step: 1, action: 'Open "New Opportunity"', expected: 'The dialog opens' },
        { step: 2, action: negative ? 'Click "Save" without a name' : 'Enter "Mock Opp" in "Opportunity Name" and click "Save"', expected: negative ? 'Error "Complete this field." appears' : 'Toast "Opportunity "Mock Opp" was created." appears' },
      ],
      expectedResult: negative ? 'The record is not saved' : 'The opportunity record page opens',
      automationCandidate: { value: true, reason: 'Repeatable UI flow' },
    };
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => resolve(data));
  });
}

const USAGE = { prompt_tokens: 1200, completion_tokens: 2400, completion_tokens_details: { reasoning_tokens: 100 } };

/** TEST-04 The answer text for a mode: complete JSON, JSON cut after 3 cases, repairable JSON, or prose. */
export function mockContent(mode, n, email, sys = '', user = '') {
  const start = Number((/IDs are consecutive: TC-(\d+)/.exec(sys) || [])[1] || 1);
  const focus = (/which no case covers yet: ([^.\n]+)\./.exec(sys) || [])[1];
  const hasCriteria = /^- AC-\d+: /m.test(user);
  const acFor = focus ? (i) => [focus.split(/,\s*/)[i % focus.split(/,\s*/).length]] : hasCriteria ? (i) => (i === 0 ? ['AC-1'] : []) : () => [];
  const suite = { summary: 'Mock summary of the recorded flow.', testCases: cases(n, start, email, acFor) };
  const full = JSON.stringify(suite);
  if (mode === 'truncated') {
    // Cut inside case 4 so that exactly 3 complete cases can be salvaged (LLM-07: nothing is invented).
    const cut = JSON.stringify({ ...suite, testCases: suite.testCases.slice(0, 3) }).slice(0, -2);
    return `${cut},{"id":"TC-004","title":"Cut off mid-`;
  }
  if (mode === 'invalidJson') {
    // Code fence, prose, and a trailing comma after each case: needs the LLM-07 repair pass.
    const body = JSON.stringify(suite, null, 1).replace(/\n {2}\}/g, ',\n  }');
    return `Here are the cases:\n\`\`\`json\n${body}\n\`\`\``;
  }
  if (mode === 'garbage') return 'Sorry, I cannot help with that request.';
  return full;
}

/**
 * GEN-09 The judge's answer (Appendix A.3) for the cases listed in the review prompt: TC-001 gets a 3 on expected
 * result with an issue and a suggested fix; the others score 4 or 5. One coverage gap, one required field.
 */
export function mockReview(user) {
  const ids = [...user.matchAll(/^### (TC-\d+):/gm)].map((m) => m[1]);
  return JSON.stringify({
    overallScore: 4.5,
    cases: ids.map((id, i) => (i === 0
      ? { id, scores: { clarity: 5, atomicity: 4, executability: 4, expectedResult: 3, grounding: 5 }, issues: ['Step 2 "Click Save" does not say which toast text appears.'], suggestedFix: 'State the exact toast text in the expected result of step 2.' }
      : { id, scores: { clarity: 5, atomicity: 5, executability: 4, expectedResult: 4 + (i % 2), grounding: 5 }, issues: i % 2 ? [] : ['Step 1 "Open" names no list view.'], suggestedFix: '' })),
    duplicates: ids.length > 2 ? [{ a: ids[1], b: ids[2], reason: 'Both create the same opportunity.' }] : [],
    coverageGaps: [{ area: 'Boundary', detail: 'No case tests the 120-character limit of "Opportunity Name".' }],
    requiredFieldsWithoutNegative: ['Close Date'],
  });
}

/** GEN-08 The rewritten case: the case from the prompt with "(revised)" in the title and one more step. */
export function mockRegenerate(user) {
  const m = /## The case to change\n([\s\S]*?)\n\n## /.exec(user);
  const c = JSON.parse(m[1]);
  const steps = [...c.steps, { step: c.steps.length + 1, action: 'Verify the toast "Opportunity "Mock Opp" was created."', expected: 'The toast shows that exact text' }];
  return JSON.stringify({ testCase: { ...c, title: `${c.title} (revised)`, steps } });
}

const MOCK_GAP = 'The Stage picklist values were not recorded';

/** TEST-04 A small spec file per framework and language: one test per case id, one TODO for the gap. */
function automationFile(fw, lang, ids, email) {
  const c = lang === 'Python' ? '#' : '//';
  const value = email || 'Mock Opp';
  const body = (id) => {
    switch (lang) {
      case 'TypeScript':
      case 'JavaScript':
        return fw === 'playwright'
          ? `  test('${id} create an opportunity', async ({ page }) => {\n    await page.getByLabel('Contact Email', { exact: true }).fill('${value}');\n    await page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true }).click();\n  });`
          : `  it('${id} create an opportunity', async () => {\n    await (await visibleUnique(driver, By.css('[data-testid="save-opportunity"]'))).click();\n  });`;
      case 'Python':
        return `def test_${id.replace('-', '_').toLowerCase()}_create(page):\n    page.get_by_label("Contact Email", exact=True).fill("${value}")\n`;
      case 'Java':
        return `    @Test\n    @DisplayName("${id} create an opportunity")\n    void ${id.replace('-', '').toLowerCase()}() {\n        page.getByLabel("Contact Email").fill("${value}");\n    }`;
      default:
        return `    [Test, Description("${id} create an opportunity")]\n    public async Task ${id.replace('-', '')}()\n    {\n        await Page.GetByLabel("Contact Email").FillAsync("${value}");\n    }`;
    }
  };
  const todo = `${c} TODO: ${MOCK_GAP}`;
  const tests = ids.map(body).join('\n\n');
  switch (lang) {
    case 'TypeScript': return { path: 'tests/opportunity.spec.ts', content: `import { test, expect } from '@playwright/test';\n\n${todo}\ntest.describe('Opportunity', () => {\n${tests}\n});\n` };
    case 'JavaScript': return fw === 'playwright'
      ? { path: 'tests/opportunity.spec.js', content: `const { test, expect } = require('@playwright/test');\n\n${todo}\ntest.describe('Opportunity', () => {\n${tests}\n});\n` }
      : { path: 'test/opportunity.js', content: `const { Builder, By } = require('selenium-webdriver');\n\n${todo}\ndescribe('Opportunity', function () {\n${tests}\n});\n` };
    case 'Python': return { path: 'tests/opportunity.py', content: `${todo}\n${tests}` };
    case 'Java': return { path: 'src/test/java/OpportunityTest.java', content: `import org.junit.jupiter.api.*;\n\n${todo}\npublic class OpportunityTest {\n${tests}\n}\n` };
    default: return { path: 'Tests/OpportunityTests.cs', content: `using NUnit.Framework;\n\n${todo}\npublic class OpportunityTests\n{\n${tests}\n}\n` };
  }
}

/**
 * GRD-01 The numbers of the recorded steps in the automation prompt whose block (the step line and its indented
 * lines) matches `re`, so the mock cites steps the way a model is asked to.
 */
function stepsMatching(user, re) {
  const at = user.indexOf('## Recorded steps');
  if (at < 0) return [];
  const out = [];
  for (const m of user.slice(at).matchAll(/^(\d+)\. [^\n]*(?:\n {3}[^\n]*)*/gm)) if (re.test(m[0])) out.push(Number(m[1]));
  return out;
}

/**
 * TEST-04 The automation answer (Appendix A.2). Mode "truncated": the first case's file is complete, the second file
 * is cut off, so only the first case is salvaged (AUTO-09 offers the rest).
 */
export function mockAutomation(mode, user) {
  const fwLabel = (/- Framework: (\w+)/.exec(user) || [])[1] || 'Playwright';
  const lang = (/- Language: (TypeScript|JavaScript|Python|Java|C#)/.exec(user) || [])[1] || 'TypeScript';
  const fw = fwLabel.toLowerCase();
  const ids = ((/tests for ([^\n]+) as one JSON object/.exec(user) || [])[1] || 'TC-001').split(/,\s*/);
  const email = user.includes('<EMAIL_1>') ? '<EMAIL_1>' : '';
  const saveSteps = stepsMatching(user, /locator: .*["']Save["']/).slice(0, 1);
  const out = {
    framework: fw, language: lang, followsReference: user.includes('<<<REFERENCE'),
    files: [{ ...automationFile(fw, lang, ids, email), role: 'spec' }],
    locators: [{ id: 'L1', intent: 'Save button', strategy: 'role', value: 'button', name: 'Save', framePath: [], shadowPath: [], usedIn: ['tests/opportunity'], steps: saveSteps }],
    gaps: [MOCK_GAP],
    assumptions: ['SF_FRONTDOOR_URL is set'],
    deviations: user.includes('<<<REFERENCE') ? ['The reference uses .first(); the script filters on visibility instead.'] : [],
  };
  if (fw === 'playwright' && lang === 'TypeScript') {
    // AUTO-08: a broken locator (the fixture's test id is "save-opportunity") and a good label locator.
    out.locators.push(
      // GRD-02: L2 is invented (the recording has "save-opportunity") although it cites the Save step.
      { id: 'L2', intent: 'Save button by test id', strategy: 'css', value: '[data-testid="save-opp"]', framePath: [], shadowPath: [], usedIn: ['tests/opportunity'], steps: saveSteps },
      { id: 'L3', intent: 'Contact Email field', strategy: 'label', value: 'Contact Email', framePath: [], shadowPath: [], usedIn: ['tests/opportunity'], steps: stepsMatching(user, /Contact Email/).slice(0, 1) });
    out.files[0].content = out.files[0].content.replace('test.describe(\'Opportunity\', () => {\n', 'test.describe(\'Opportunity\', () => {\n  test(\'saves with the test id\', async ({ page }) => {\n    await page.locator(\'[data-testid="save-opp"]\').click();\n  });\n\n');
  }
  // AUTO-03 page objects: one file per class the prompt lists, at its path.
  if (/- Output structure: page objects/.test(user)) {
    const pages = [...user.matchAll(/^- (\w+) \([^)]*\): ([^;]+); owns recorded steps ([\d, ]+)$/gm)];
    for (const [, cls, path, steps] of pages) {
      out.files.push({ path, role: 'page', content: `import { Page } from '@playwright/test';\n\n// Steps ${steps}\nexport class ${cls} {\n  constructor(private readonly page: Page) {}\n  // NOT YET CONFIRMED: recorded 2026-12-04\n  readonly save = () => this.page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true });\n}\n` });
    }
  }
  // AUTO-04 data-driven: one data file per group the prompt lists; mode "badData" invents a value (decision 32).
  const groups = [...user.matchAll(/^- (G\d+): (TC-\d+(?:, TC-\d+)*)$/gm)].map((m) => ({ id: m[1], ids: m[2].split(', ') }));
  if (/- Data-driven: yes/.test(user) && groups.length) {
    const g = groups[0];
    const rows = g.ids.map((id) => ({ caseId: id, opportunityName: mode === 'badData' ? 'Invented Corp' : 'Mock Opp', expectedResult: 'The opportunity record page opens' }));
    out.files.push({ path: `data/opportunity-${g.id.toLowerCase()}.json`, role: 'data', content: JSON.stringify(rows, null, 2) });
    out.files[0].content += `\nimport rows from '../data/opportunity-${g.id.toLowerCase()}.json';\nfor (const row of rows) {\n  test(\`\${row.caseId} create an opportunity\`, async ({ page }) => {\n    await page.getByLabel('Opportunity Name', { exact: true }).fill(row.opportunityName);\n  });\n}\n`;
  }
  // Decision 91: a stray empty string between the locators, as a live model once wrote.
  if (mode === 'strayLocator') out.locators.splice(1, 0, '');
  // Decisions 96 and 97: as in the D93 live run, only the line breaks are escaped twice, and the recorded ID is hardcoded.
  if (mode === 'escapedRecordId') {
    const path = `/lightning/r/Opportunity/${recordId}/view`;
    out.files[0].content = `import { test } from '@playwright/test';\n\ntest('${ids[0]} open the record', async ({ page }) => {\n  await page.goto(process.env.SF_INSTANCE_URL + "${path}");\n  await page.locator("[data-testid=\\"save-opp\\"]").click();\n});\n`.replace(/\n/g, '\\n');
  }
  if (mode === 'placeholderLocator') {
    const used = [out.files[0].path];
    out.locators.push(
      { id: 'L8', intent: 'Amount on the record page', strategy: 'css', value: '/* TODO: Amount locator */', name: null, framePath: [], shadowPath: [], usedIn: used, steps: [] },
      { id: 'L9', intent: 'Close Date on the record page', strategy: 'css', value: '<MISSING>', framePath: [], shadowPath: [], usedIn: used, steps: [] },
      { id: 'L10', intent: 'Save button', strategy: 'xpath', value: "//button[normalize-space(.)='Save']", name: null, framePath: [], shadowPath: [], usedIn: used, steps: [] },
    );
    out.files[0].content += "\n// TODO: the Close Date locator is missing: page.locator('<MISSING>')\ntest('TC-900 amount', async ({ page }) => {\n  await page.locator('/* TODO: Amount locator */').click();\n});\n";
  }
  if (mode === 'recordRef') {
    const path = (/\/lightning\/r\/Opportunity\/<NEW_OPPORTUNITY_ID_1>\/view/.exec(user) || ['/no-reference-in-the-request'])[0];
    out.files[0].content = `import { test } from '@playwright/test';\n\ntest('${ids[0]} open the record', async ({ page }) => {\n  await page.goto('${path}');\n});\n`;
  }
  if (mode === 'truncated') {
    const first = { ...automationFile(fw, lang, ids.slice(0, 1), email), role: 'spec' };
    const rest = JSON.stringify({ ...automationFile(fw, lang, ids.slice(1), email), role: 'spec' });
    return `{"framework":"${fw}","language":"${lang}","followsReference":false,"files":[${JSON.stringify(first)},${rest.slice(0, Math.floor(rest.length / 2))}`;
  }
  return JSON.stringify(out);
}

/**
 * AUTO-08 Fix with AI: replaces the broken test id locator with the fixture's real one. Mode "badFix" proposes a test
 * id that does not exist, so the live check fails (owner decision 33).
 */
export function mockFixLocator(user, mode) {
  const loc = JSON.parse(/## Broken locator\n(.*)\n/.exec(user)[1]);
  const line = (/## Code lines that use it\n[^:\n]+:\d+: (.*)\n/.exec(user) || [])[1] || '';
  const oldCode = (/page\.locator\('[^']*'\)/.exec(line) || [line])[0];
  const id = mode === 'badFix' ? 'save-nothing' : 'save-opportunity';
  return JSON.stringify({
    locator: { ...loc, strategy: 'testid', value: id, name: undefined },
    oldCode,
    newCode: `page.getByTestId('${id}')`,
    reason: 'The Save button carries data-testid="save-opportunity", unique among visible buttons.',
  });
}

/**
 * TEST-04 The answer text for one request, from its system prompt and user message. Each task is told apart by its
 * system prompt: bug report, data setup, Fix with AI (AUTO-08), automation (B.4, SDET persona), review (B.3 judge),
 * regenerate one case (B.2), else test cases (B.1).
 */
function answerText(mode, sys, user) {
  const n = Number((/Return exactly (\d+) test cases/.exec(sys) || [])[1] || 5);
  const email = user.includes('<EMAIL_1>') ? '<EMAIL_1>' : '';
  return /drafting a defect report/.test(sys) ? mockBugReport(user)
    : /planning the test data/.test(sys) ? mockDataSetup()
    : /You are a senior SDET fixing one broken locator/.test(sys) ? mockFixLocator(user, mode)
    : /You are a senior SDET/.test(sys) ? mockAutomation(mode, user)
      : /You are a strict reviewer of manual test cases/.test(sys) ? mockReview(user)
        : /Rewrite one test case/.test(sys) ? mockRegenerate(user)
          : mockContent(mode, n, email, sys, user);
}

/** @returns {Promise<{port:number, close:()=>Promise<void>, requests:any[], queue:string[]}>} */
/** TOOL-01 data setup (decision 40): logical records; one invented value and one unknown field the checks must drop. */
function mockDataSetup() {
  return JSON.stringify({
    records: [
      { ref: 'Acc1', sobject: 'Account', fields: [{ name: 'Name', value: 'Acme Corp', source: 'step 3' }, { name: 'Description', value: 'An invented description', source: 'none' }], cases: ['TC-001'] },
      { ref: 'Opp1', sobject: 'Opportunity', fields: [{ name: 'Name', value: 'Acme - 200 Widgets', source: 'step 2' }, { name: 'StageName', value: 'Qualification', source: 'step 4' }, { name: 'CloseDate', value: '2026-12-31', source: 'step 5' }, { name: 'Rating__c', value: 'Hot', source: 'none' }], lookups: [{ field: 'AccountId', ref: 'Acc1' }], cases: ['TC-001'] },
    ],
    todos: ['Check that the running user can create opportunities.'],
    notes: [],
  });
}

/** TOOL-02 bug report draft (decision 41): only the interpretive fields; expected needs confirmation unless stated. */
function mockBugReport(user) {
  const desc = (user.split("## What went wrong (the tester's words)\n")[1] || '').split('\n')[0];
  const stated = /expected/i.test(desc);
  return JSON.stringify({
    title: 'Saving the opportunity shows a server error',
    expected: { text: stated ? 'The opportunity is saved and its record page opens.' : 'Needs confirmation: what the page should show after saving.', needsConfirmation: !stated },
    actual: { text: `The tester reports: ${desc}`, needsConfirmation: false },
    severity: { value: 'Major', reason: 'A core create flow fails; the evidence lists a server error.' },
  });
}

/**
 * TEST-04 mock server. With `{ollama: true}` it plays a local Ollama server for LLM-10 (Phase 6): the OpenAI API under
 * `/v1` with no key, and Ollama's origin rule (owner decision 50, from Ollama's source): a request without an Origin
 * header passes; an Origin that is not allowed gets 403. Ollama's defaults allow only http(s) localhost, 127.0.0.1
 * and 0.0.0.0 origins, so an extension origin is refused until `POST /__mock/origins {"origins": [...]}` allows it
 * (like setting OLLAMA_ORIGINS). Usage in a streamed answer comes only when `stream_options.include_usage` is set.
 */
export async function startMockGroq(port = Number(process.env.MOCK_GROQ_PORT) || 4320, opts = {}) {
  const ollama = !!opts.ollama;
  const prefix = ollama ? '/v1' : '/openai/v1';
  const requests = [];
  const headersSeen = [];
  const queue = [];
  let retryAfter = '2';
  let extraOrigins = [];
  const originAllowed = (o) => !o || /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/.test(o) || extraOrigins.includes(o);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (ollama && req.method === 'POST' && url.pathname === '/__mock/origins') {
      extraOrigins = [].concat(JSON.parse((await readBody(req)) || '{}').origins || []);
      return send(200, { origins: extraOrigins });
    }
    if (ollama && !url.pathname.startsWith('/__mock/')) {
      headersSeen.push({ method: req.method, path: url.pathname, origin: req.headers.origin || null, authorization: req.headers.authorization || null });
      if (!originAllowed(req.headers.origin)) { res.writeHead(403); return res.end(); }
    }
    if (!ollama && !url.pathname.startsWith('/__mock/')) {
      const auth = req.headers.authorization || '';
      headersSeen.push({
        method: req.method, path: url.pathname, query: url.search,
        bearer: /^Bearer (gsk_|sk-or-|sk-|AIza)/.exec(auth)?.[1] || (auth ? 'other' : null),
        xApiKey: req.headers['x-api-key'] ? String(req.headers['x-api-key']).slice(0, 7) : null,
        anthropicVersion: req.headers['anthropic-version'] || null,
        browserAccess: req.headers['anthropic-dangerous-direct-browser-access'] || null,
      });
    }

    if (req.method === 'POST' && url.pathname === '/__mock/next') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const modes = [].concat(body.modes || body.mode || []);
      const bad = modes.filter((m) => !MOCK_MODES.includes(m));
      if (bad.length) return send(400, { error: `Unknown mode(s): ${bad.join(', ')}` });
      queue.push(...modes);
      if (body.retryAfter != null) retryAfter = String(body.retryAfter);
      recordId = String(body.recordId || '');
      return send(200, { queued: queue.slice() });
    }
    if (req.method === 'POST' && url.pathname === '/__mock/reset') {
      queue.length = 0;
      requests.length = 0;
      retryAfter = '2';
      headersSeen.length = 0;
      extraOrigins = [];
      return send(200, { ok: true });
    }

    if (ollama && req.method === 'GET' && url.pathname === '/v1/models') {
      return send(200, { object: 'list', data: [{ id: 'llama3.2:3b', object: 'model', created: 1, owned_by: 'library' }, { id: 'nomic-embed-text:latest', object: 'model', created: 1, owned_by: 'library' }] });
    }
    // LLM-13 Anthropic (Messages API, x-api-key) and the other providers' key checks and model lists.
    const xKey = String(req.headers['x-api-key'] || '');
    if (!ollama && url.pathname === `${prefix}/messages` && req.method === 'POST') {
      if (!xKey.startsWith('sk-ant-')) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      return anthropicAnswer(req, res, send);
    }
    if (!ollama && xKey) {
      if (!xKey.startsWith('sk-ant-')) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      if (req.method === 'GET' && url.pathname === `${prefix}/models`) {
        return send(200, { data: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].map((id) => ({ id, type: 'model', display_name: id })), has_more: false });
      }
      return send(404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } });
    }
    const bearer = (/^Bearer (gsk_|sk-or-|sk-|AIza)/.exec(req.headers.authorization || '') || [])[1];
    if (!ollama && !bearer) return send(401, { error: { message: 'Invalid API Key', code: 'invalid_api_key' } });
    if (req.method === 'GET' && url.pathname === `${prefix}/key` && bearer === 'sk-or-') return send(200, { data: { label: 'mock' } });
    if (req.method === 'GET' && url.pathname === '/openai/v1/models') {
      if (bearer === 'sk-') return send(200, { object: 'list', data: ['gpt-5', 'gpt-5-mini', 'text-embedding-3-small', 'dall-e-3'].map((id) => ({ id, object: 'model', owned_by: 'openai' })) });
      if (bearer === 'AIza') return send(200, { object: 'list', data: ['models/gemini-flash-latest', 'models/gemini-pro-latest', 'models/text-embedding-004'].map((id) => ({ id, object: 'model', owned_by: 'google' })) });
      if (bearer === 'sk-or-') return send(200, { data: [{ id: 'openai/gpt-oss-120b', architecture: { input_modalities: ['text'], output_modalities: ['text'] } }, { id: 'x/image-maker', architecture: { input_modalities: ['text'], output_modalities: ['image'] } }] });
      return send(200, { data: [{ id: 'openai/gpt-oss-120b', active: true }, { id: 'openai/gpt-oss-20b', active: true }, { id: 'whisper-large-v3', active: true }] });
    }
    if (req.method === 'POST' && url.pathname === `${prefix}/chat/completions`) {
      const body = JSON.parse(await readBody(req));
      requests.push(body);
      const mode = queue.length ? queue.shift() : (body.stream ? 'stream' : 'ok');
      if (mode === 'unauthorized') return send(401, { error: { message: 'Invalid API Key', type: 'invalid_request_error', code: 'invalid_api_key' } });
      if (mode === 'tooLarge') return send(413, { error: { message: 'Request too large for model', type: 'tokens', code: 'rate_limit_exceeded' } });
      if (mode === 'rateLimit') return send(429, { error: { message: 'Rate limit reached for model', type: 'tokens', code: 'rate_limit_exceeded' } }, { 'retry-after': retryAfter });
      if (mode === 'serverError') return send(500, { error: { message: 'Internal server error' } });

      const content = answerText(mode, body.messages[0].content, body.messages[1].content);
      const finish = mode === 'truncated' ? 'length' : 'stop';

      if (mode === 'stream' || ((mode === 'badFix' || mode === 'badData') && body.stream)) {
        // Server-sent events like Groq's: content deltas, then a final chunk with x_groq.usage, then [DONE].
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const chunk = (delta, extra = {}) => `data: ${JSON.stringify({ id: 'mock', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta, finish_reason: null }], ...extra })}\n\n`;
        res.write(chunk({ role: 'assistant', content: '' }));
        for (let i = 0; i < content.length; i += 200) res.write(chunk({ content: content.slice(i, i + 200) }));
        if (ollama) {
          // Ollama: the finish chunk, then usage in its own chunk only when the request asked for it.
          res.write(`data: ${JSON.stringify({ id: 'mock', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
          if (body.stream_options && body.stream_options.include_usage) res.write(`data: ${JSON.stringify({ id: 'mock', object: 'chat.completion.chunk', model: body.model, choices: [], usage: USAGE })}\n\n`);
        } else res.write(`data: ${JSON.stringify({ id: 'mock', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], x_groq: { usage: USAGE } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return undefined;
      }
      return send(200, {
        id: 'mock', object: 'chat.completion', model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }],
        usage: USAGE,
      });
    }
    return send(404, { error: { message: 'not found' } });
  });

  /** LLM-13 The Anthropic Messages API: the same answers, in its body and event format. */
  async function anthropicAnswer(req, res, send) {
    const body = JSON.parse(await readBody(req));
    requests.push(body);
    const mode = queue.length ? queue.shift() : (body.stream ? 'stream' : 'ok');
    if (mode === 'unauthorized') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    if (mode === 'rateLimit') return send(429, { type: 'error', error: { type: 'rate_limit_error', message: 'Rate limit reached' } }, { 'retry-after': retryAfter });
    if (mode === 'serverError') return send(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    if (mode === 'tooLarge') return send(413, { type: 'error', error: { type: 'request_too_large', message: 'Request too large' } });
    const content = answerText(mode, body.system, body.messages[0].content);
    const stop = mode === 'truncated' ? 'max_tokens' : 'end_turn';
    const usage = { input_tokens: USAGE.prompt_tokens, output_tokens: USAGE.completion_tokens };
    if (mode === 'stream' || body.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      res.write(ev('message_start', { message: { id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [], usage: { input_tokens: usage.input_tokens, output_tokens: 1 } } }));
      res.write(ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }));
      res.write(ev('ping', {}));
      for (let i = 0; i < content.length; i += 200) res.write(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: content.slice(i, i + 200) } }));
      res.write(ev('content_block_stop', { index: 0 }));
      res.write(ev('message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: usage.output_tokens } }));
      res.end(ev('message_stop', {}));
      return undefined;
    }
    return send(200, { id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: content }], stop_reason: stop, usage });
  }
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  // Node drops an idle connection after 5 s. On a busy computer a test can pause longer than that between two requests, and
  // the second one then fails with ECONNRESET on the dropped connection.
  server.keepAliveTimeout = 60_000;
  return { port: /** @type {any} */ (server.address()).port, requests, headersSeen, queue, close: () => new Promise((r) => server.close(() => r())) };
}
