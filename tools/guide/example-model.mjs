// User guide screenshots: a stand-in model server with realistic example answers for the New Opportunity flow on the
// fixture pages. It speaks the Groq (OpenAI-compatible) API like e2e/mock-groq.mjs, which stays the server for tests;
// this one only exists so the guide shows believable output. Any gsk_ key is accepted; no real key is ever needed.
import http from 'node:http';
import { mockRegenerate } from '../../e2e/mock-groq.mjs';

const USAGE = { prompt_tokens: 3850, completion_tokens: 2960, completion_tokens_details: { reasoning_tokens: 410 } };

/** The example suite. `email` is the masked placeholder the prompt carries (e.g. <EMAIL_1>), if any. */
function exampleCases(email) {
  const contact = email ? [`Contact Email = ${email}`] : [];
  const base = {
    module: 'Opportunities', sfObject: 'Opportunity', userContext: 'Sales User, no extra permission sets',
    dataSetup: ['Account "Acme Corp" exists'],
    automationCandidate: { value: true, reason: 'Stable form flow with labelled fields' },
  };
  return [
    {
      ...base, title: 'Create an opportunity with every required field', type: 'Functional', priority: 'High',
      tags: ['smoke', 'create'], acceptanceCriteria: ['AC-1'],
      preconditions: ['Signed in as a user who can create opportunities', 'The New Opportunity form is open'],
      testData: ['Opportunity Name = Acme - 200 Widgets', 'Account Name = Acme Corp', 'Close Date = 12/31/2026', 'Stage = Qualification', ...contact],
      steps: [
        { step: 1, action: 'Enter "Acme - 200 Widgets" in "Opportunity Name"', expected: 'The value is shown in the field' },
        { step: 2, action: 'Type "Acme" in "Account Name" and pick "Acme Corp"', expected: '"Acme Corp" fills the lookup' },
        { step: 3, action: 'Open the date picker of "Close Date" and pick 31', expected: '"Close Date" shows 12/31/2026' },
        { step: 4, action: 'Choose "Qualification" in "Stage"', expected: '"Stage" shows Qualification' },
        { step: 5, action: 'Click "Save"', expected: 'Toast "Opportunity "Acme - 200 Widgets" was created." appears' },
      ],
      expectedResult: 'The record page of "Acme - 200 Widgets" opens with Stage = Qualification',
    },
    {
      ...base, title: 'Save is blocked when "Opportunity Name" is empty', type: 'Negative', priority: 'High',
      tags: ['validation'], acceptanceCriteria: ['AC-2'],
      preconditions: ['The New Opportunity form is open'],
      testData: ['Opportunity Name = (empty)', 'Close Date = 12/31/2026', 'Stage = Qualification'],
      steps: [
        { step: 1, action: 'Leave "Opportunity Name" empty and fill "Close Date" and "Stage"', expected: 'No error is shown yet' },
        { step: 2, action: 'Click "Save"', expected: '"Complete this field." appears under "Opportunity Name"' },
        { step: 3, action: 'Read the message at the top of the form', expected: '"We hit a snag. Review the errors on this page." is shown' },
      ],
      expectedResult: 'No opportunity is created and the form stays open',
    },
    {
      ...base, title: 'Account lookup links the opportunity to the picked account', type: 'Functional', priority: 'Medium',
      tags: ['lookup'], acceptanceCriteria: ['AC-3'],
      preconditions: ['The New Opportunity form is open'],
      testData: ['Account Name search = Acme', 'Account Name = Acme Corp'],
      steps: [
        { step: 1, action: 'Type "Acme" in "Account Name"', expected: 'The list shows "Acme Corp" and "Acme Industries"' },
        { step: 2, action: 'Pick "Acme Corp"', expected: 'The list closes and the lookup shows "Acme Corp"' },
        { step: 3, action: 'Complete the required fields and click "Save"', expected: 'The record page opens' },
      ],
      expectedResult: 'The record page shows Account Name = Acme Corp',
    },
    {
      ...base, title: 'Save is blocked when "Close Date" is empty', type: 'Negative', priority: 'High',
      tags: ['validation'], acceptanceCriteria: ['AC-2'],
      preconditions: ['The New Opportunity form is open'],
      testData: ['Opportunity Name = Acme - 200 Widgets', 'Close Date = (empty)'],
      steps: [
        { step: 1, action: 'Fill "Opportunity Name" and "Stage"; leave "Close Date" empty', expected: 'No error is shown yet' },
        { step: 2, action: 'Click "Save"', expected: 'An error names "Close Date" as required' },
      ],
      expectedResult: 'No opportunity is created',
    },
    {
      ...base, title: '"Opportunity Name" at its maximum length is saved in full', type: 'Boundary', priority: 'Medium',
      tags: ['boundary'], acceptanceCriteria: ['AC-1'],
      preconditions: ['The New Opportunity form is open'],
      testData: ['Opportunity Name = 120 characters (the field length from the metadata)'],
      steps: [
        { step: 1, action: 'Paste a 120-character name in "Opportunity Name"', expected: 'All 120 characters are kept' },
        { step: 2, action: 'Complete the required fields and click "Save"', expected: 'The record page opens' },
      ],
      expectedResult: 'The record name shows all 120 characters',
    },
    {
      ...base, title: '"Contact Email" rejects an address without "@"', type: 'Negative', priority: 'Medium',
      tags: ['validation'], acceptanceCriteria: [],
      preconditions: ['The New Opportunity form is open'],
      testData: ['Contact Email = jane.doe.example.com'],
      steps: [
        { step: 1, action: 'Enter "jane.doe.example.com" in "Contact Email"', expected: 'The value is shown' },
        { step: 2, action: 'Click "Save"', expected: 'An error asks for a valid email address' },
      ],
      expectedResult: 'No opportunity is created',
    },
    {
      ...base, title: 'Cancel closes the form without creating a record', type: 'Functional', priority: 'Low',
      tags: ['navigation'], acceptanceCriteria: [],
      preconditions: ['The New Opportunity form is open'],
      testData: ['Opportunity Name = Draft only'],
      steps: [
        { step: 1, action: 'Enter "Draft only" in "Opportunity Name"', expected: 'The value is shown' },
        { step: 2, action: 'Click "Cancel"', expected: 'The Opportunities list view opens' },
      ],
      expectedResult: '"Draft only" is not in the list view',
    },
    {
      ...base, title: '"Partner Portal Password" never shows its value', type: 'Security', priority: 'Medium',
      tags: ['security'], acceptanceCriteria: [], automationCandidate: { value: false, reason: 'Visual check' },
      preconditions: ['The New Opportunity form is open'],
      testData: ['Partner Portal Password = any value'],
      steps: [
        { step: 1, action: 'Type a value in "Partner Portal Password"', expected: 'Only dots are shown' },
      ],
      expectedResult: 'The value is masked on screen',
    },
  ];
}

function suite(sys, user) {
  const n = Number((/Return exactly (\d+) test cases/.exec(sys) || [])[1] || 8);
  const start = Number((/IDs are consecutive: TC-(\d+)/.exec(sys) || [])[1] || 1);
  const email = (/<EMAIL_\d+>/.exec(user) || [''])[0];
  const all = exampleCases(email);
  const testCases = Array.from({ length: n }, (_, i) => ({ ...all[(start - 1 + i) % all.length], id: `TC-${String(start + i).padStart(3, '0')}` }));
  return JSON.stringify({
    summary: 'A sales user creates the opportunity "Acme - 200 Widgets" for Acme Corp from the New Opportunity form, picks a close date and the Qualification stage, saves, and lands on the new record page.',
    testCases,
  });
}

function review(user) {
  const ids = [...user.matchAll(/^### (TC-\d+):/gm)].map((m) => m[1]);
  return JSON.stringify({
    overallScore: 4.4,
    cases: ids.map((id, i) => {
      if (i === 4) return { id, scores: { clarity: 5, atomicity: 5, executability: 3, expectedResult: 4, grounding: 2 }, issues: ['The 120-character length is not in the recording; it is only valid if the field metadata says so.'], suggestedFix: 'Take the length from the imported field metadata, or mark the value as an assumption.' };
      if (i === 3) return { id, scores: { clarity: 4, atomicity: 5, executability: 4, expectedResult: 3, grounding: 4 }, issues: ['Step 2 does not give the exact error text.'], suggestedFix: 'Quote the error the page shows for a missing "Close Date".' };
      return { id, scores: { clarity: 5, atomicity: 5 - (i % 2), executability: 5, expectedResult: 5 - (i % 3 === 2 ? 1 : 0), grounding: 5 }, issues: [], suggestedFix: '' };
    }),
    duplicates: [],
    coverageGaps: [{ area: 'Functional', detail: 'No case covers "Save & New".' }, { area: 'Permissions & Sharing', detail: 'No case checks a user without create access.' }],
    requiredFieldsWithoutNegative: ['Stage'],
  });
}

function automation(user) {
  const ids = ((/tests for ([^\n]+) as one JSON object/.exec(user) || [])[1] || 'TC-001').split(/,\s*/);
  const email = (/<EMAIL_\d+>/.exec(user) || [''])[0];
  const pom = /- Output structure: page objects/.test(user);
  const tests = ids.map((id, i) => (i % 2 === 0
    ? `  test('${id} create an opportunity with every required field', async ({ page }) => {
    const form = new NewOpportunityPage(page);
    await form.open();
    await form.name.fill('Acme - 200 Widgets');
    await form.pickAccount('Acme Corp');
    await form.pickCloseDay(31);
    await form.chooseStage('Qualification');${email ? `\n    await form.contactEmail.fill('${email}');` : ''}
    await form.save.click();
    await expect(page.getByText('Opportunity "Acme - 200 Widgets" was created.')).toBeVisible();
    await expect(page).toHaveURL(/\\/lightning\\/r\\/Opportunity\\/\\w+\\/view/);
  });`
    : `  test('${id} save is blocked when Opportunity Name is empty', async ({ page }) => {
    const form = new NewOpportunityPage(page);
    await form.open();
    await form.pickCloseDay(31);
    await form.chooseStage('Qualification');
    await form.save.click();
    await expect(page.getByText('Complete this field.')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText('We hit a snag. Review the errors on this page.');
  });`)).join('\n\n');
  const pageClass = `import { Page, Locator } from '@playwright/test';

export class NewOpportunityPage {
  readonly name: Locator;
  readonly account: Locator;
  readonly contactEmail: Locator;
  readonly save: Locator;

  constructor(private readonly page: Page) {
    this.name = page.getByRole('textbox', { name: 'Opportunity Name', exact: true });
    this.account = page.getByRole('combobox', { name: 'Account Name', exact: true });
    this.contactEmail = page.getByRole('textbox', { name: 'Contact Email', exact: true });
    this.save = page.locator('[data-testid="save-opp"]');
  }

  async open() {
    await this.page.goto(process.env.SF_BASE_URL + '/lightning/o/Opportunity/new');
  }

  async pickAccount(name: string) {
    await this.account.fill(name.split(' ')[0]);
    await this.page.getByRole('option', { name }).first().click();
  }

  async pickCloseDay(day: number) {
    await this.page.getByTitle('Select a date for Close Date').click();
    await this.page.getByRole('gridcell', { name: String(day), exact: true }).click();
  }

  async chooseStage(stage: string) {
    // TODO: The Stage combobox has no stable name; it is found by its current value
    await this.page.getByRole('combobox', { name: /Stage/ }).click();
    await this.page.getByRole('option', { name: stage }).click();
  }
}
`;
  const spec = `import { test, expect } from '@playwright/test';
import { NewOpportunityPage } from '${pom ? '../pages/new-opportunity.page' : './new-opportunity.page'}';

// Signed in through SF_FRONTDOOR_URL in global setup; no credentials in this file.
test.describe('New Opportunity', () => {
${tests}
});
`;
  return JSON.stringify({
    framework: 'playwright', language: 'TypeScript', followsReference: false,
    files: [
      { path: 'tests/new-opportunity.spec.ts', role: 'spec', content: spec },
      { path: pom ? 'pages/new-opportunity.page.ts' : 'tests/new-opportunity.page.ts', role: 'page', content: pageClass },
    ],
    locators: [
      { id: 'L1', intent: 'Opportunity Name field', strategy: 'role', value: 'textbox', name: 'Opportunity Name', steps: [2], framePath: [], shadowPath: [], usedIn: ['NewOpportunityPage'] },
      { id: 'L2', intent: 'Account Name lookup', strategy: 'role', value: 'combobox', name: 'Account Name', steps: [4], framePath: [], shadowPath: [], usedIn: ['NewOpportunityPage'] },
      { id: 'L3', intent: 'Contact Email field', strategy: 'role', value: 'textbox', name: 'Contact Email', steps: [10], framePath: [], shadowPath: [], usedIn: ['NewOpportunityPage'] },
      { id: 'L4', intent: 'Save button', strategy: 'css', value: '[data-testid="save-opp"]', steps: [15], framePath: [], shadowPath: [], usedIn: ['NewOpportunityPage'] },
    ],
    gaps: ['The Stage combobox has no stable name; it is found by its current value'],
    assumptions: ['SF_BASE_URL and SF_FRONTDOOR_URL are set in the environment', 'The account "Acme Corp" exists in the org'],
    deviations: [],
  });
}

function bugReport(user) {
  const desc = (user.split("## What went wrong (the tester's words)\n")[1] || '').split('\n')[0];
  return JSON.stringify({
    title: 'Saving a new opportunity without a name shows only a generic page error',
    expected: { text: 'The form names the missing field next to it and keeps the values already entered.', needsConfirmation: true },
    actual: { text: desc ? `The tester reports: ${desc}` : 'The page shows "We hit a snag. Review the errors on this page."', needsConfirmation: false },
    severity: { value: 'Minor', reason: 'The record is not saved, and the field error is shown; only the wording is unclear.' },
  });
}

function dataSetup() {
  return JSON.stringify({
    records: [
      { ref: 'Acc1', sobject: 'Account', fields: [{ name: 'Name', value: 'Acme Corp', source: 'step 4' }], cases: ['TC-001', 'TC-003'] },
      { ref: 'Opp1', sobject: 'Opportunity', fields: [{ name: 'Name', value: 'Acme - 200 Widgets', source: 'step 2' }, { name: 'StageName', value: 'Qualification', source: 'step 8' }, { name: 'CloseDate', value: '2026-12-31', source: 'step 6' }], lookups: [{ field: 'AccountId', ref: 'Acc1' }], cases: ['TC-003'] },
    ],
    todos: ['Check that the running user can create opportunities.'],
    notes: ['TC-001 creates its own opportunity, so only the account is set up for it.'],
  });
}

/** Fix with AI: the Save button by role and exact name, as the recording saw it (one visible match). */
function fixLocator(user) {
  const loc = JSON.parse(/## Broken locator\n(.*)\n/.exec(user)[1]);
  const line = (/## Code lines that use it\n[^:\n]+:\d+: (.*)\n/.exec(user) || [])[1] || '';
  const oldCode = (/page\.locator\('[^']*'\)/.exec(line) || [line])[0];
  return JSON.stringify({
    locator: { ...loc, strategy: 'role', value: 'button', name: 'Save' },
    oldCode,
    newCode: "page.getByRole('button', { name: 'Save', exact: true })",
    reason: 'No element has data-testid="save-opp". The recorded Save click used the button\'s role and exact name, which has one visible match.',
  });
}

function answer(sys, user) {
  if (/drafting a defect report/.test(sys)) return bugReport(user);
  if (/planning the test data/.test(sys)) return dataSetup();
  if (/You are a senior SDET fixing one broken locator/.test(sys)) return fixLocator(user);
  if (/You are a senior SDET/.test(sys)) return automation(user);
  if (/You are a strict reviewer of manual test cases/.test(sys)) return review(user);
  if (/Rewrite one test case/.test(sys)) return mockRegenerate(user).replace(' (revised)', '');
  return suite(sys, user);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => resolve(data));
  });
}

/** Start the example model server on `port` (Groq API under /openai/v1). */
export async function startExampleModel(port = 4330) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!/^Bearer gsk_/.test(req.headers.authorization || '')) return send(401, { error: { message: 'Invalid API Key', code: 'invalid_api_key' } });
    if (req.method === 'GET' && url.pathname === '/openai/v1/models') {
      return send(200, { data: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'].map((id) => ({ id, active: true })) });
    }
    if (req.method === 'POST' && url.pathname === '/openai/v1/chat/completions') {
      const body = JSON.parse(await readBody(req));
      const content = answer(body.messages[0].content, body.messages[1].content);
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const chunk = (delta) => `data: ${JSON.stringify({ id: 'ex', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;
        res.write(chunk({ role: 'assistant', content: '' }));
        for (let i = 0; i < content.length; i += 400) {
          res.write(chunk({ content: content.slice(i, i + 400) }));
          await new Promise((r) => setTimeout(r, 120));
        }
        res.write(`data: ${JSON.stringify({ id: 'ex', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], x_groq: { usage: USAGE } })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      return send(200, { id: 'ex', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: USAGE });
    }
    return send(404, { error: { message: 'not found' } });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { close: () => new Promise((r) => server.close(() => r())) };
}
