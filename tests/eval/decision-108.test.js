// Owner decision 108: which locators the live benchmark checks, in which state, and how checks become metrics. The browser
// part has its own controls (tools/eval/dom/selfcheck.spec.mjs, run by `npm run eval:dom`).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planCase, judgeCheck, judgeLocator, summarizeDom, snapshotEvidence, domMarkdown, actionOf, FAILURES } from '../../tools/eval/dom/plan.js';
import { processAutomation } from '../../shared/automation.js';
import { buildAutomationRequest } from '../../background/automate-input.js';
import { defaultSettings } from '../../shared/settings.js';
import { loadCases } from '../../tools/eval/run.mjs';

const [c] = loadCases(['date-pick']);
const settings = defaultSettings();
const request = buildAutomationRequest(settings, c.recording, { id: 'r', testCases: [{ id: 'TC-001', title: 'Create', steps: [{ action: 'Save', expected: 'Saved' }] }], maskMap: [], recordingId: c.recording.id, context: {} }, ['TC-001']);
const plan = (locators, uses) => {
  const answer = { files: [{ path: 'tests/a.spec.ts', role: 'spec', content: "test('TC-001', async () => {});\n" }], locators };
  const run = processAutomation(answer, { framework: 'playwright', language: 'TypeScript', caseIds: ['TC-001'], grounding: request.grounding });
  return planCase({ text: JSON.stringify(answer), run, request, recording: c.recording, uses });
};
const SAVE = { strategy: 'role', value: 'button', name: 'Save' };
const steps = (p) => p.states.map((s) => s.step);

test('decision 108 plan: every listed locator is accounted for, with its origin and its states', () => {
  const p = plan([
    { id: 'A', ...SAVE, steps: [5] },
    { id: 'B', strategy: 'css', value: '.slds-notify_toast', name: null, steps: [] },
    { id: 'C', strategy: 'css | role | text', value: '<missing locator>' },
    { id: 'D', strategy: 'css', value: '<MISSING>', steps: [] },
    { id: 'E', strategy: 'css', value: '.invented', steps: [] },
    { id: 'F', strategy: 'css', value: '.on-a-page-never-opened', steps: [] },
    { id: 'G', ...SAVE, steps: [5] },
    'not an object',
  ], { F: { state: null, why: 'never opened' }, G: { state: 8, why: 'used on the record page' } });
  assert.deepEqual(p.map((l) => [l.id, l.origin, l.skip || l.from, steps(l)]), [
    ['A', 'original', 'cited', [5]], ['B', 'recovered', 'evidence', [8]], ['C', 'rejected', 'rejected', []], ['D', 'original', 'placeholder', []],
    ['E', 'original', 'state-unknown', []], ['F', 'original', 'state-not-recorded', []], ['G', 'original', 'declared', [8]], ['#8', 'rejected', 'rejected', []],
  ]);
  assert.deepEqual(p[0].states[0], { step: 5, event: 4 }, 'a step of the request is found in the recording by the id of its event');
  assert.equal(p[0].locator.value, 'button', 'the locator is passed on as it is');
});

const hit = (over) => ({ tag: 'button', visible: true, closed: false, shadow: false, disabled: false, readOnly: false, receivesEvents: true, ...over });
const check = (over = {}) => judgeCheck({ step: 1, page: '/', act: 'click', extension: { total: 1, visible: 1, error: '', matches: [hit()], elsewhere: [] }, engine: { kind: 'playwright', total: 1, visible: 1 }, target: { verdict: 'correct', evidence: ['recorded id #a'] }, ...over });
const ext = (over) => ({ extension: { total: 1, visible: 1, error: '', matches: [hit()], elsewhere: [], ...over } });
const eng = (over) => ({ engine: { kind: 'playwright', total: 1, visible: 1, ...over } });

test('decision 108 judge: a check passes only when both engines find the one recorded element and it can be used', () => {
  assert.deepEqual([check().ok, check().problems], [true, []]);
  for (const [what, over, problems] of [
    ['nothing', { ...ext({ total: 0, visible: 0, matches: [] }), ...eng({ total: 0, visible: 0 }) }, ['zero']],
    ['nothing for the script engine only', eng({ total: 0, visible: 0 }), ['zero']],
    ['several', { ...ext({ total: 3, visible: 3 }), ...eng({ total: 3, visible: 3 }) }, ['multiple']],
    ['hidden only', { ...ext({ visible: 0, matches: [hit({ visible: false })] }), ...eng({ visible: 0 }) }, ['hidden']],
    ['found in another frame', ext({ total: 0, visible: 0, matches: [], elsewhere: ['frame x'] }), ['scope']],
    ['missing shadow host', ext({ total: 0, visible: 0, matches: [], error: 'no shadow host matches "x"' }), ['scope']],
    ['open shadow root, Selenium without a path', { ...ext({ matches: [hit({ shadow: true })] }), engine: { kind: 'selenium', total: 0, visible: 0 } }, ['scope']],
    ['refused selector', { ...ext({ total: 0, visible: 0, matches: [], error: '"a[[" is not valid CSS' }), ...eng({ total: 0, visible: 0, error: 'x' }) }, ['error']],
    ['disabled', ext({ matches: [hit({ disabled: true })] }), ['not-actionable']],
    ['covered', ext({ matches: [hit({ receivesEvents: false })] }), ['not-actionable']],
    ['closed shadow root', ext({ matches: [hit({ closed: true })] }), ['unsupported']],
    ['another element', { target: { verdict: 'wrong', evidence: [] } }, ['wrong-target']],
  ]) {
    assert.deepEqual([check(over).problems, check(over).ok], [problems, false], what);
  }
  assert.equal(check({ ...ext({ matches: [hit({ disabled: true })] }), act: '' }).ok, true, 'a step that only looks needs no enabled element');
  assert.equal(check({ ...ext({ matches: [hit({ readOnly: true })] }), act: 'click' }).ok, true);
  assert.deepEqual(check({ ...ext({ matches: [hit({ readOnly: true })] }), act: 'edit' }).problems, ['not-actionable']);
  assert.equal(check({ ...ext({ total: 2, matches: [hit({ visible: false }), hit()] }) }).ok, true, 'a hidden copy is no second match (decision 7)');
});

test('decision 108 judge: every state must pass; an unproven target is never verified', () => {
  const of = (checks) => judgeLocator({ id: 'L', grounding: 'grounded', origin: 'original', states: [], checks });
  assert.equal(of([check(), check()]).status, 'verified');
  assert.deepEqual([of([check(), check(eng({ total: 0, visible: 0 }))]).status, of([check(), check(eng({ total: 0, visible: 0 }))]).failure], ['failed', 'zero']);
  assert.equal(of([check({ target: { verdict: 'no other evidence', evidence: [] } })]).status, 'unconfirmed');
  assert.equal(of([]).status, 'not-checked', 'a state that was never reached is not a pass');
  assert.equal(of([check({ target: { verdict: 'correct', evidence: ['page snapshot: button "Save"'] } })]).confirmedBy, 'page snapshot');
  assert.equal(of([check()]).confirmedBy, 'recorded step');
});

test('decision 108 metrics: what was not checked lowers the coverage and is never counted as found', () => {
  const L = (over) => judgeLocator({ id: 'L', grounding: 'grounded', origin: 'original', states: [], ...over });
  const t = summarizeDom([
    L({ checks: [check()] }),
    L({ checks: [check(eng({ total: 0, visible: 0 }))] }),
    L({ grounding: 'ungrounded', checks: [check({ target: { verdict: 'no other evidence', evidence: [] } })] }),
    L({ skip: 'placeholder' }), L({ skip: 'rejected' }), L({ skip: 'state-not-recorded' }),
  ]);
  assert.deepEqual([t.submitted, t.checked, t.verified, t.failed, t.unconfirmed, t.coverage], [6, 3, 1, 1, 1, 0.5]);
  assert.deepEqual([t.unique, t.zero], [{ both: 2, extension: 3, engine: 2 }, { extension: 0, engine: 1 }]);
  assert.deepEqual(t.notChecked, { rejected: 1, placeholder: 1, 'state-not-recorded': 1, 'state-unknown': 0, 'state-not-reached': 0 });
  assert.deepEqual(t.grounding, { recordedAndVerified: 1, recordedNotVerified: 1, ungroundedFoundOne: 1, ungroundedNot: 0 });
  assert.equal(t.engineDisagrees, 1);
  assert.equal(summarizeDom([]).coverage, null);
});

test('decision 108 evidence: a page snapshot counts only for the same page and the same kind of element', () => {
  const snaps = [{ url: 'http://localhost:4310/a?x=1', fields: [{ label: 'Close Date' }], buttons: ['Save & New'], links: [{ text: 'Home', href: '/' }], context: { recordName: 'Acme' } }];
  const of = (m, url = 'http://localhost:4310/a') => snapshotEvidence({ tag: '', role: '', name: '', label: '', text: '', ...m }, url, snaps, {});
  assert.equal(of({ tag: 'input', label: 'Close Date' }), 'page snapshot: field "Close Date"');
  assert.equal(of({ tag: 'button', role: 'button', name: 'Save & New' }), 'page snapshot: button "Save & New"');
  assert.equal(of({ tag: 'a', role: 'link', text: 'Home' }), 'page snapshot: link "Home"');
  assert.equal(of({ tag: 'h1', role: 'heading', text: 'Acme' }), 'page snapshot: record name "Acme"');
  assert.equal(of({ tag: 'div', label: 'Close Date' }), '', 'another kind of element');
  assert.equal(of({ tag: 'input', label: 'Close Date' }, 'http://localhost:4310/b'), '', 'another page');
});

test('decision 108 report: failures are named, and diagnostics are short and redacted', () => {
  const bad = judgeLocator({ id: 'L1', intent: 'Save', grounding: 'grounded', origin: 'original', states: [{ step: 1 }], locator: { strategy: 'css', value: `#a${'x'.repeat(400)} gsk_${'a'.repeat(40)}`, name: '' }, checks: [check(eng({ total: 0, visible: 0 }))] });
  const t = summarizeDom([bad]);
  const md = domMarkdown({ answers: 'a.answers.json', browser: 'Chromium 1', foreignRequests: 0, totals: t, byOrigin: { original: t }, unsupported: [], cases: [{ id: 'one', framework: 'playwright', language: 'TypeScript', totals: t, locators: [bad] }] });
  assert.match(md, /\*\*Zero matches\*\*/);
  assert.doesNotMatch(md, /gsk_aaaa/);
  assert.ok(!md.includes('x'.repeat(200)));
  assert.deepEqual([actionOf({ type: 'gridEdit' }), actionOf({ type: 'observe' }), actionOf({ type: 'assert' })], ['edit', '', '']);
  assert.equal(new Set(FAILURES.map(([k]) => k)).size, FAILURES.length);
});

test('decision 108: the benchmark is a developer tool; the extension never loads it', () => {
  const root = new URL('../../', import.meta.url);
  assert.doesNotMatch(fs.readFileSync(new URL('manifest.json', root), 'utf8'), /tools\//);
  for (const dir of ['background/', 'content/', 'shared/', 'sidepanel/']) {
    for (const f of fs.readdirSync(new URL(dir, root), { recursive: true }).filter((x) => String(x).endsWith('.js'))) assert.doesNotMatch(fs.readFileSync(new URL(dir + String(f).replace(/\\/g, '/'), root), 'utf8'), /eval\/dom/, String(f));
  }
});
