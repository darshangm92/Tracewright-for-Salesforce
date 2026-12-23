// Owner decision 157: only a recorded step makes an origin known (GRD-02, amends decision 148 item 7), and a code check
// finding shows the line it is about, says what to change, and never repeats a login value (decision 13, AUTO-05).
import test from 'node:test';
import assert from 'node:assert/strict';
import { groundingEvidence, groundUrls } from '../shared/grounding.js';
import { codeIssues, codeIssueLines, scriptArchive, CODE_CHECK_TITLE } from '../shared/automation.js';
import { sfConfig } from '../shared/dual.js';

const evidence = (extra = {}) => groundingEvidence({
  steps: [{ type: 'navigate', url: 'https://acme--qa.sandbox.my.salesforce.com/lightning/o/Opportunity/list' }],
  framework: 'playwright',
  language: 'TypeScript',
  sfConfig,
  ...extra,
});
const urls = (code, ev) => groundUrls([{ path: 'a.spec.ts', content: code }], ev).map((u) => u.value);

test('GRD-02 decision 157: an origin that appears only in the prompt text is reported; a recorded one is not', () => {
  const ev = evidence({ promptText: 'TC-001 Open https://invented.example.com/start and sign in.' });
  assert.deepEqual(urls("const BASE = 'https://invented.example.com';", ev), ['https://invented.example.com']);
  assert.deepEqual(urls("const BASE = 'https://acme--qa.sandbox.my.salesforce.com';", ev), []);
});

test('GRD-02 decision 157: a full URL the prompt gave stays known, and so does the origin of a frame', () => {
  const ev = evidence({
    promptText: 'Open https://invented.example.com/start now.',
    steps: [{ type: 'click', url: 'https://a.example.com/x', frame: { url: 'https://frame.example.com/apex/sb' } }],
  });
  assert.deepEqual(urls("await page.goto('https://invented.example.com/start');", ev), []);
  assert.deepEqual(urls("const F = 'https://frame.example.com';", ev), []);
});

test('AUTO-06 decision 157: a finding names the file and line, says what to change and shows the code', () => {
  const code = ['export class OpportunityListPage {', "  newButton = this.page.getByRole('button', { name: 'New', exact: true }).first();", '}'].join('\n');
  const issues = codeIssues([{ name: 'OpportunityListPage.ts', content: code }]);
  assert.equal(issues.length, 1);
  const [line] = codeIssueLines({ issues });
  assert.match(line, /^OpportunityListPage\.ts line 2: takes the first, last or n-th match/);
  assert.match(line, /Remove the \.first\(\), \.last\(\) or \.nth\(\) part/);
  assert.doesNotMatch(line, /Decision \d/);
  assert.ok(line.endsWith("Code: newButton = this.page.getByRole('button', { name: 'New', exact: true }).first();"), line);
});

test('AUTO-05 decision 157: a line with a login value or a session URL is reported without its code', () => {
  const issues = codeIssues([{ name: 'a.spec.ts', content: [
    "await page.locator('.user').first().fill('qa.user@acme.com');",
    "await page.goto('https://x.my.salesforce.com/secur/frontdoor.jsp?sid=00D'); await page.locator('.x').first().click();",
  ].join('\n') }], { loginValues: ['qa.user@acme.com'] });
  assert.deepEqual(issues.map((i) => i.check).sort(), ['credential', 'first', 'first', 'session']);
  for (const l of codeIssueLines({ issues })) assert.doesNotMatch(l, /Code:|qa\.user|sid=/);
});

test('decision 157: findings of runs stored before it, without code, still read; a long line is cut', () => {
  assert.deepEqual(codeIssueLines({ issues: [{ file: 'a.ts', line: 3, text: 'fixed sleep' }] }), ['a.ts line 3: fixed sleep']);
  assert.deepEqual(codeIssueLines({}), []);
  const [i] = codeIssues([{ name: 'a.ts', content: `await page.locator('${'x'.repeat(400)}').first().click();` }]);
  assert.ok(i.code.length <= 200 && i.code.endsWith('…'));
});

test('EXP-07 decision 157: the README.txt of the zip says the same as the panel', () => {
  const run = { framework: 'playwright', language: 'TypeScript', gaps: [], files: [{ path: 'a.spec.ts', name: 'a.spec.ts', role: 'spec', content: "await page.locator('.x').first().click();\n" }] };
  run.issues = codeIssues(run.files);
  const { readme } = scriptArchive(run, run.files);
  assert.ok(readme.includes(CODE_CHECK_TITLE));
  assert.ok(readme.includes(codeIssueLines(run)[0]));
});
