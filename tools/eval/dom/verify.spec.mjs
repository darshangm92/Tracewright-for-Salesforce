// Owner decision 108: replays the eight recorded journeys on the local fixtures and checks every locator of an archived
// answer in the page state it belongs to. Started by `npm run eval:dom` (tools/eval/dom/run.mjs), which sets
// TW_DOM_RESULT (the archived result) and TW_DOM_OUT (a new result file). No provider is called and no generated code
// is executed: only the structured locators are read.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, FIXTURE } from '../../../e2e/fixtures.mjs';
import * as grounding from '../../../shared/grounding.js';
import { loadCases, runCase } from '../run.mjs';
import { matchAnswers } from '../replay.mjs';
import { planCase, judgeCheck, judgeLocator, summarizeDom, domMarkdown, actionOf } from './plan.js';
import { fence, holdTime, inFrames, tabIdOf, until, checkHere, perform, engineOf } from './replay-page.mjs';

const source = process.env.TW_DOM_RESULT || '';
const target = process.env.TW_DOM_OUT || '';
test.skip(!source || !target, 'Started by npm run eval:dom.');
const PART_DIR = path.resolve('test-results/eval-dom-parts');
const part = (id) => path.join(PART_DIR, `${id}.json`);
const result = source ? JSON.parse(fs.readFileSync(source, 'utf8')) : { cases: [] };
const answersFile = source.replace(/\.json$/i, '.answers.json');
const found = source ? matchAnswers(result, JSON.parse(fs.readFileSync(answersFile, 'utf8'))) : new Map();
const usesFile = source ? path.resolve('tests/eval/dom', `${path.basename(source, '.json')}.uses.json`) : '';
const uses = usesFile && fs.existsSync(usesFile) ? JSON.parse(fs.readFileSync(usesFile, 'utf8')) : {};

/** The processed run and its request, exactly as the extension and the evaluation make them, from the archived answers. */
async function archivedRun(c) {
  const pair = found.get(c.id);
  let got = null;
  const answer = async ({ task }) => ({ text: pair[task].text, truncated: !!pair[task].truncated, usage: pair[task].usage, retries: 0, waitedMs: 0, reused: true });
  const r = await runCase(c, { live: true, provider: result.provider, model: result.model, baseUrl: '' }, answer, grounding, (x) => { got = x; });
  if (!got) throw new Error(`${c.id}: ${r.error}`);
  return got;
}

for (const c of source ? loadCases() : []) {
  test(`decision 108: ${c.id}`, async ({ context, sw, extensionId }) => {
    const { run, request, text } = await archivedRun(c);
    const entries = planCase({ text, run, request, recording: c.recording, uses: uses[c.id] });
    const events = c.recording.events.filter((e) => !e.ignored);
    const stepOf = (e) => request.grounding.steps.findIndex((x) => x.id === e.id) + 1;
    const foreign = await fence(context);
    await holdTime(context);
    await sw.evaluate(async (r) => chrome.storage.local.set({ recording: r }), { ...c.recording, active: false });
    const ext = await context.newPage();
    await ext.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);
    const verify = (tabId, locators) => ext.evaluate((m) => chrome.runtime.sendMessage(m), { type: 'verify:run', tabId, locators });

    const tabs = new Map();
    const checks = new Map();
    const unsupported = [];
    // Spinners carry no text. When they came and went is their evidence: absent before the step that causes them, there
    // as recorded, gone before the next step.
    const seen = {};
    const quiet = (i) => events[i] && events[i].type === 'observe' && events[i].kind === 'spinner';
    const count = async (e, at) => (await inFrames(sw, at.tabId, 'ready', e)).filter((r) => r.mine).reduce((n, r) => n + r.count, 0);

    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      const tab = e.tab || 0;
      if (i === 0) {
        const page = await context.newPage();
        await page.goto(e.url);
        tabs.set(tab, { page, tabId: await tabIdOf(sw, page.url()) });
      }
      const at = tabs.get(tab);
      await at.page.bringToFront();
      // The state just before the step: its page, what it needs, and nothing still loading over it.
      if (e.type === 'navigate') await until(context, async () => at.page.url() === e.url && await at.page.evaluate(() => document.readyState === 'complete'), `${c.id}: page of step ${stepOf(e)}`);
      if (quiet(i - 1) && (events[i - 1].tab || 0) === tab) await until(context, async () => (await count(events[i - 1], at)) === 0, `${c.id}: the ${events[i - 1].kind} is gone before step ${stepOf(e)}`);
      const needed = e.target || e.type === 'observe' ? e : events[i + 1] && events[i + 1].target && (events[i + 1].tab || 0) === tab ? events[i + 1] : null;
      if (needed) await until(context, async () => (await count(needed, at)) >= 1, `${c.id}: what step ${stepOf(needed)} needs`);
      for (const j of [i + 1, i - 1, i]) if (quiet(j)) { const s = (seen[events[j].id] = seen[events[j].id] || {}); s[j > i ? 'before' : j < i ? 'after' : 'during'] = await count(events[j], at); }

      const wanted = entries.filter((l) => l.states.some((s) => s.event === i));
      if (wanted.length) {
        const framed = (l) => l.evidenceSteps.map((n) => request.grounding.steps[n - 1]).find((x) => x && (x.framePath || []).length);
        // The iframe element itself: a locator in the top page whose evidence is the frame of a recorded step.
        const group = (f) => wanted.filter((l) => !!f === !!(!l.locator.framePath.length && framed(l)));
        for (const f of [false, true]) {
          const list = group(f);
          if (!list.length) continue;
          const state = { event: e, step: stepOf(e), frameStep: f ? framed(list[0]) : null, isEvidence: (key) => list.find((l) => l.id === key).evidenceSteps.includes(stepOf(e)) };
          const world = { sw, page: at.page, tabId: at.tabId, verify, framework: c.expect.framework, url: at.page.url(), snapshots: c.recording.snapshots };
          const act = f ? '' : actionOf(e);
          const results = await checkHere(world, state, list.map((l) => ({ key: l.id, locator: l.locator, act: l.from === 'declared' ? '' : act })));
          // Decision 87's corrections, if any: the locator as the model wrote it is checked too, and stays apart.
          const raw = list.filter((l) => l.asWritten);
          const before = raw.length ? await checkHere(world, state, raw.map((l) => ({ key: l.id, locator: { ...l.locator, value: l.asWritten.value, name: l.asWritten.name || '', framePath: l.asWritten.framePath || l.locator.framePath, shadowPath: l.asWritten.shadowPath || l.locator.shadowPath }, act }))) : [];
          for (const r of results) checks.set(r.key, [...(checks.get(r.key) || []), { ...r, ...(before.find((x) => x.key === r.key) ? { asWritten: before.find((x) => x.key === r.key) } : {}) }]);
        }
      }
      if (e.target && (e.target.shadowPath || []).some((s) => s.closed)) {
        const t = e.target;
        const engine = await engineOf(c.expect.framework)(at.page, { strategy: c.expect.framework === 'selenium' ? 'css' : 'role', value: c.expect.framework === 'selenium' ? t.tag : t.role, name: t.accessibleName, framePath: e.framePath, shadowPath: [] });
        unsupported.push({ caseId: c.id, step: stepOf(e), type: e.type, name: t.accessibleName, why: 'closed shadow root', recorder: await count(e, at), engine: engine.visible, locatorsGiven: entries.filter((l) => l.evidenceSteps && l.evidenceSteps.includes(stepOf(e))).map((l) => l.id) });
      }
      const opened = await perform({ context, sw, page: at.page, tabId: at.tabId }, e, events[i + 1]);
      if (opened) tabs.set(events[i + 1].tab || 0, { page: opened, tabId: await tabIdOf(sw, opened.url(), [...tabs.values()].map((x) => x.tabId)) });
    }

    const locators = entries.map((l) => {
      const list = (checks.get(l.id) || []).map(({ key: _key, ...x }) => {
        const { pending, ...t } = x.target;
        const s = pending && seen[pending];
        const e = pending && events.find((y) => y.id === pending);
        const timed = s && s.before === 0 && s.during === 1 && s.after === 0;
        return judgeCheck({ ...x, target: timed ? { verdict: 'correct', evidence: [`recorded ${e.kind}: absent before the step that causes it, one while it runs, gone before the next step`] } : t });
      });
      return judgeLocator({ ...l, checks: list });
    });
    fs.mkdirSync(PART_DIR, { recursive: true });
    fs.writeFileSync(part(c.id), JSON.stringify({ id: c.id, framework: c.expect.framework, language: c.expect.language, steps: events.length, unsupported, foreign, totals: summarizeDom(locators), locators }));
    expect(foreign, 'nothing outside the fixtures was asked for').toEqual([]);
  });
}

test('decision 108: report', async ({ context }) => {
  const ids = loadCases().map((c) => c.id);
  expect(ids.filter((id) => !fs.existsSync(part(id))), 'every journey was replayed').toEqual([]);
  const parts = ids.map((id) => JSON.parse(fs.readFileSync(part(id), 'utf8')));
  const all = parts.flatMap((p) => p.locators);
  const out = {
    tool: 'tracewright-eval-dom', version: 1, answers: path.basename(answersFile), result: path.basename(source), fixtures: FIXTURE, browser: `Chromium ${context.browser() ? context.browser().version() : (await (await context.newPage()).evaluate(() => navigator.userAgent.match(/Chrome\/([\d.]+)/)[1]))}`,
    providerCalls: 0, foreignRequests: parts.reduce((n, p) => n + p.foreign.length, 0),
    totals: summarizeDom(all), byOrigin: Object.fromEntries(['original', 'recovered', 'rejected'].map((o) => [o, summarizeDom(all.filter((l) => l.origin === o))])),
    unsupported: parts.flatMap((p) => p.unsupported), cases: parts.map(({ foreign: _f, unsupported: _u, ...p }) => p),
  };
  // An earlier result is never written over.
  fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(target.replace(/\.json$/i, '.md'), domMarkdown(out), { flag: 'wx' });
});
