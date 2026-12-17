// Owner decision 108: brings the local fixtures into each recorded state and looks at locators there. The steps come from
// the recording itself and act on the recorded element, never on a generated locator.
//
// Time on the pages stands still and moves only here, in small steps, until a condition holds (Playwright's clock). So a
// spinner of 500 ms or a toast of 3 s is there when it is looked at, whatever this computer is doing. Nothing sleeps.
import { FIXTURE } from '../../../e2e/fixtures.mjs';
import { actionOf, clean, snapshotEvidence } from './plan.js';

const SECOND_ORIGIN = 'http://127.0.0.1:4311';
const FILE = 'tools/eval/dom/probe.js';
const turn = () => new Promise((r) => setTimeout(r, 15)); // lets frames load and messages arrive; page time does not move

/** Only the fixtures and the extension itself can be reached; anything else is refused and counted. */
export async function fence(context) {
  const foreign = [];
  await context.route(/.*/, (route) => {
    const u = route.request().url();
    if (u.startsWith(`${FIXTURE}/`) || u.startsWith(`${SECOND_ORIGIN}/`) || /^(?:chrome-extension|data|blob|about):/.test(u)) return route.continue();
    foreign.push(new URL(u).origin);
    return route.abort();
  });
  return foreign;
}

export async function holdTime(context) {
  await context.clock.install({ time: new Date('2026-12-15T10:00:00Z') });
  await context.clock.pauseAt(new Date('2026-12-15T10:00:01Z'));
}

/** Call one function of probe.js in every frame of a tab, in the extension's own world. */
export async function inFrames(sw, tabId, fn, arg) {
  return sw.evaluate(async ({ tabId, fn, arg, file }) => {
    const run = () => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, args: [fn, arg], func: (f, a) => {
      const b = globalThis.TW && globalThis.TW.domBench;
      return b ? { ready: true, value: b[f](a) } : { ready: false };
    } });
    let res = await run();
    if (res.some((r) => r.result && !r.result.ready)) {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [file] });
      res = await run();
    }
    return res.map((r) => r.result && r.result.value).filter(Boolean);
  }, { tabId, fn, arg: arg === undefined ? null : arg, file: FILE });
}

export async function tabIdOf(sw, url, known = []) {
  return sw.evaluate(async ({ u, known }) => { const t = (await chrome.tabs.query({})).find((x) => x.url === u && !known.includes(x.id)); return t ? t.id : null; }, { u: url, known });
}

/** Move page time in 50 ms steps until the condition holds. */
export async function until(context, condition, what) {
  for (let i = 0; i < 400; i++) {
    if (await condition()) return;
    await turn();
    if (i >= 3) await context.clock.runFor(50);
  }
  throw new Error(`The recorded state was not reached: ${what}`);
}

/** What Playwright itself finds, with the exact names the scripts use. */
async function playwrightEngine(page, loc) {
  let scope = page;
  for (const f of loc.framePath || []) scope = scope.frameLocator(f.selector);
  for (const s of loc.shadowPath || []) scope = scope.locator(s.host);
  const l = {
    css: () => scope.locator(loc.value), xpath: () => scope.locator(`xpath=${loc.value}`), testid: () => scope.getByTestId(loc.value),
    role: () => scope.getByRole(loc.value, loc.name ? { name: loc.name, exact: true } : {}), label: () => scope.getByLabel(loc.value, { exact: true }),
    placeholder: () => scope.getByPlaceholder(loc.value, { exact: true }), text: () => scope.getByText(loc.value, { exact: true }),
  }[loc.strategy]();
  try {
    const visible = l.filter({ visible: true });
    const marks = await visible.evaluateAll((els) => els.map((el) => el.getAttribute('data-tw-bench') || ''));
    // Why a role with an exact name finds nothing: the names Playwright computes for that role.
    const total = await l.count();
    const near = !total && loc.strategy === 'role' && loc.name ? await scope.getByRole(loc.value, { name: loc.name }).filter({ visible: true }).count() : 0;
    return { kind: 'playwright', total, visible: marks.length, marks, ...(near ? { inexact: near } : {}) };
  } catch (e) {
    return { kind: 'playwright', total: 0, visible: 0, marks: [], error: clean(String(e.message).split('\n')[0]) };
  }
}

/** What WebDriver would find: CSS or XPath in the light DOM of one frame, or of the last shadow host. A check of the rules; no driver runs. */
async function seleniumEngine(page, loc) {
  let frame = page.mainFrame();
  for (const f of loc.framePath || []) {
    const h = await frame.$(`css:light=${f.selector}`);
    frame = h && await h.contentFrame();
    if (!frame) return { kind: 'selenium', total: 0, visible: 0, marks: [], error: 'frame not found' };
  }
  const r = await frame.evaluate(({ loc }) => {
    let root = document;
    for (const s of loc.shadowPath || []) { const h = root.querySelector(s.host); root = h && h.shadowRoot; if (!root) return { error: `no open shadow root at ${s.host}` }; }
    let els = [];
    try {
      if (loc.strategy === 'css') els = [...root.querySelectorAll(loc.value)];
      else if (loc.strategy === 'xpath') { const x = document.evaluate(loc.value, root, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null); for (let i = 0; i < x.snapshotLength; i++) els.push(x.snapshotItem(i)); } else return { error: `Selenium has no "${loc.strategy}" strategy` };
    } catch (e) { return { error: e.message }; }
    const seen = els.filter((el) => el.checkVisibility({ checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0);
    return { total: els.length, visible: seen.length, marks: seen.map((el) => el.getAttribute('data-tw-bench') || '') };
  }, { loc });
  return { kind: 'selenium', total: 0, visible: 0, marks: [], ...r, ...(r.error ? { error: clean(r.error) } : {}) };
}

export const engineOf = (framework) => (framework === 'selenium' ? seleniumEngine : playwrightEngine);

/**
 * Check locators on a page in its present state.
 * @param {{sw:any, page:any, tabId:number, verify:(tabId:number, locators:any[])=>Promise<any>, framework:string, url:string, snapshots?:any[]}} at
 * @param {{event:any, step:number, frameStep?:any, isEvidence:(key:string)=>boolean}} state
 * @param {{key:string, locator:any, act:string}[]} wanted
 */
export async function checkHere(at, state, wanted) {
  const { event } = state;
  const answer = await at.verify(at.tabId, wanted.map((w) => ({ ...w.locator, id: w.key })));
  if (!answer || !answer.ok) throw new Error(`The extension's verifier refused the page: ${answer && answer.error}`);
  const frames = await inFrames(at.sw, at.tabId, 'probe', { event, frameStep: state.frameStep || null, locators: wanted.map((w) => ({ key: w.key, locator: w.locator, act: !!w.act && w.act !== 'upload' })) });
  const out = [];
  for (const w of wanted) {
    const v = answer.results[w.key];
    const all = frames.map((f) => ({ own: f.own, ...f.results.find((r) => r.key === w.key) }));
    const here = all.filter((r) => r.here);
    const matches = here.flatMap((r) => r.matches);
    const total = here.reduce((n, r) => n + r.total, 0);
    if (total !== v.total) throw new Error(`${w.key}: the verifier counts ${v.total} and the probe ${total}`);
    const elsewhere = v.total ? [] : all.filter((r) => r.loose > 0).map((r) => (r.own.length ? `frame ${r.own.map((f) => f.selector).join(' > ')}` : 'the top page'));
    const extension = { status: v.status, confirmed: v.confirmed, text: clean(v.text), total: v.total, visible: v.visible, error: v.status === 'inaccessible' ? clean(v.text) : v.status === 'noFrame' ? 'frame not found (shadow or frame scope)' : '', matches: matches.map((m) => ({ ...m, name: clean(m.name), text: clean(m.text), label: clean(m.label) })), elsewhere };
    const engine = await engineOf(at.framework)(at.page, w.locator);
    const seen = matches.filter((m) => m.visible);
    const recordedHere = all.some((r) => r.recordedHere);
    let target = { verdict: 'none', evidence: [] };
    if (seen.length > 1) target = { verdict: seen.some((m) => m.recorded) ? 'ambiguous, the recorded element is one of them' : 'ambiguous', evidence: [] };
    else if (seen.length === 1) {
      const m = seen[0];
      if (m.evidence.length) target = { verdict: 'correct', evidence: m.evidence };
      else if (recordedHere && !m.recorded && state.isEvidence(w.key)) target = { verdict: 'wrong', evidence: [] };
      else {
        const s = snapshotEvidence(m, at.url, at.snapshots, w.locator);
        target = s ? { verdict: 'correct', evidence: [s] } : { verdict: 'no other evidence', evidence: [] };
        if (m.observed && !s) target.pending = event.id; // a spinner has no text: it is judged by when it came and went
      }
      if (engine.visible === 1 && !engine.marks[0].split(' ').includes(`match:${w.key}`)) target = { verdict: 'wrong', evidence: [], why: 'the script engine finds another element' };
    }
    const note = engine.inexact ? `Playwright computes another name: without \`exact\` it finds ${engine.inexact}.` : elsewhere.length ? `The selector finds something in ${elsewhere.join(' and ')}.`
      : seen.length > 1 ? `Visible matches: ${seen.map((m) => `${m.tag} "${clean(m.name || m.text)}"`).join(', ')}.` : '';
    out.push({ key: w.key, step: state.step, page: clean(at.url.replace(/^https?:\/\/[^/]+/, '')), act: w.act, extension, engine: { ...engine, marks: undefined }, target, ...(note ? { note } : {}) });
  }
  return out;
}

/** Perform one recorded step on the recorded element, with real input. */
export async function perform({ context, sw, page, tabId }, e, next) {
  if (!actionOf(e)) return null;
  const marked = (await inFrames(sw, tabId, 'target', e))[0];
  if (!marked) throw new Error(`The recorded element of the ${e.type} step is not on the page.`);
  const frame = (e.framePath || []).length ? page.frames().find((f) => f.url() === e.url) : page.mainFrame();
  const el = frame.locator('[data-tw-bench~="act"]');
  let opened = null;
  if (marked.closed) {
    // As a user: a test script has no locator for it, so only the position is left.
    if (e.type === 'keydown') await page.keyboard.press(e.key);
    else { await page.mouse.click(marked.x, marked.y); await page.keyboard.type(String(e.value || '')); }
  } else if (e.type === 'change') { if (await el.inputValue() !== e.value) await el.fill(e.value); } else if (e.type === 'pickDate') { await el.fill(e.value); await el.blur(); } else if (e.type === 'select') await el.selectOption({ label: e.value });
  else if (e.type === 'gridEdit') { await el.fill(e.newValue); await el.press('Tab'); } else if (e.type === 'hover') await el.hover();
  else if (e.type === 'keydown') await el.press(e.key);
  else if (e.type === 'upload') await el.setInputFiles(e.files.map((f) => ({ name: f.name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(f.size) })));
  else if (e.type === 'dblclick') await el.dblclick();
  else if (next && next.type === 'switchTab') [opened] = await Promise.all([context.waitForEvent('page'), el.click()]);
  else await el.click();
  if (opened) await opened.waitForLoadState('load');
  await inFrames(sw, tabId, 'clearMarks');
  return opened;
}
