// EVAL-01 / decision 78 (A) The evaluation mock: a deterministic "ideal model" that answers from the prompt alone.
// It reads only what a real model receives (the system prompt and the masked user message), never the recording, so a
// prompt or pipeline change that drops evidence from the messages lowers its scores. Answers:
// - test cases: one case per requested id, built from the recorded steps and the acceptance criteria in the message;
// - scripts: every step's `locator:` line used as given and cited in `steps`, every `GAP:` line copied to `gaps` and
//   written as a TODO at its step, observations turned into waits and assertions on the selector the line names.
// Pure: no network, no clock, no randomness.
import { LANGUAGE_INFO } from '../../shared/constants.js';

/** EVAL-01 The answer text for one request, told apart by its output section like the E2E mock tells tasks apart. */
export function mockAnswer(system, user) {
  if (/# Output \(Appendix A\.2\)/.test(system)) return JSON.stringify(mockAutomationAnswer(user));
  if (/Return exactly \d+ test cases/.test(system)) return JSON.stringify(mockTestCaseAnswer(user));
  throw new Error('The evaluation mock answers test case and script requests only.');
}

// ------------------------------------------------------------------ test cases (Appendix A.1)

/** The numbered steps of a "## Recorded steps" block, as text (locator hints removed). */
export function recordedStepTexts(user) {
  const block = (user.split(/^## Recorded steps[^\n]*\n/m)[1] || '').split(/^## /m)[0];
  const out = [];
  for (const line of block.split('\n')) {
    const m = /^(\d+)\. (.*?)(?: \[locator: .*\])?(?: \(value masked\))?$/.exec(line);
    if (m) out.push({ n: Number(m[1]), text: m[2] });
  }
  return out;
}

const isAction = (t) => !/^(Navigate to|Spinner shown|Toast|Dialog opened|Field error|Page error|Tester note|Console error|Network error)/.test(t);

/** EVAL-01 An A.1 answer: the requested ids, every case walking the recorded actions, criteria shared round robin. */
export function mockTestCaseAnswer(user) {
  const m = /Generate exactly (\d+) test cases \(TC-(\d+) to TC-(\d+)\)/.exec(user);
  const count = m ? Number(m[1]) : 5;
  const first = m ? Number(m[2]) : 1;
  const criteria = [...user.matchAll(/^- (AC-\d+): (.*)$/gm)].map((x) => x[1]);
  const steps = recordedStepTexts(user);
  const actions = steps.filter((s) => isAction(s.text));
  const outcome = steps.filter((s) => /^(Toast|Field error|Page error)/.test(s.text)).map((s) => s.text);
  const object = (/^- Object: (\S+)/m.exec(user) || [])[1] || '';
  const testCases = [];
  for (let k = 0; k < count; k++) {
    const id = `TC-${String(first + k).padStart(3, '0')}`;
    const caseSteps = (actions.length ? actions : steps).map((s, i) => ({ step: i + 1, action: s.text, expected: `Step ${s.n} completes as recorded` }));
    if (!caseSteps.length) caseSteps.push({ step: 1, action: 'Open the recorded page', expected: 'The page opens' });
    testCases.push({
      id,
      title: `${k === 0 ? 'Complete' : `Repeat (variant ${k + 1})`} the recorded flow${object ? ` on ${object}` : ''}`,
      module: object || 'Recorded flow',
      sfObject: object,
      type: 'Functional',
      priority: 'High',
      tags: ['eval'],
      acceptanceCriteria: criteria.length ? [criteria[k % criteria.length]] : [],
      userContext: '',
      preconditions: ['User is authenticated using the configured login method.'],
      dataSetup: [],
      testData: [],
      steps: caseSteps,
      expectedResult: outcome.length ? outcome[outcome.length - 1] : 'The flow completes as recorded',
      automationCandidate: { value: true, reason: 'Recorded with locators' },
    });
  }
  return { summary: 'Cases built from the recorded steps.', testCases };
}

// ------------------------------------------------------------------ scripts (Appendix A.2)

/** The step blocks of the automation prompt: number, text and the indented `key: value` lines. */
export function automationSteps(user) {
  const block = (user.split(/^## Recorded steps[^\n]*\n/m)[1] || '').split(/^## /m)[0];
  const steps = [];
  for (const line of block.split('\n')) {
    const head = /^(\d+)\. (.*)$/.exec(line);
    if (head) { steps.push({ n: Number(head[1]), text: head[2], lines: [] }); continue; }
    const sub = /^ {3}([A-Za-z/ ]+): (.*)$/.exec(line);
    if (sub && steps.length) steps[steps.length - 1].lines.push({ key: sub[1], value: sub[2] });
  }
  return steps;
}

const unescape = (s) => s.replace(/\\(["'\\])/g, '$1');
// A string literal in either quote style; its text is in one of two groups (see `lit`).
const LIT = String.raw`(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")`;
/** The text of the LIT at groups i and i + 1 of a match. */
const lit = (m, i) => unescape(m[i] != null ? m[i] : m[i + 1]);

/**
 * EVAL-01 The structured A.2 locator a careful model writes for a locator line of the prompt, in any of the nine
 * languages. Scoped Selenium lookups keep the innermost By; frame chains become `framePath`.
 * @returns {{strategy:string, value:string, name?:string, framePath:{selector:string}[]}|null}
 */
export function parseLocatorCode(code) {
  const framePath = [...code.matchAll(new RegExp(String.raw`[fF]rame_?[lL]ocator\(\s*${LIT}`, 'g'))].map((x) => ({ selector: lit(x, 1) }));
  const pick = (re) => { const all = [...code.matchAll(new RegExp(re, 'g'))]; return all.length ? all[all.length - 1] : null; };
  let m;
  if ((m = pick(String.raw`[gG]et_?[bB]y_?[rR]ole\(\s*(?:AriaRole\.(\w+)|${LIT}).*?(?:name\s*[:=]\s*|Name\s*=\s*|setName\(\s*)${LIT}`))) {
    return { strategy: 'role', value: (m[1] || m[2] || m[3]).toLowerCase(), name: lit(m, 4), framePath };
  }
  const simple = [['testid', '[tT]est_?[iI]d'], ['label', '[lL]abel'], ['placeholder', '[pP]laceholder'], ['text', '[tT]ext']];
  for (const [strategy, word] of simple) {
    if ((m = pick(String.raw`[gG]et_?[bB]y_?${word}\(\s*${LIT}`))) return { strategy, value: lit(m, 1), framePath };
  }
  if ((m = pick(String.raw`By\.(?:cssSelector|CSS_SELECTOR|CssSelector|css)\s*[(,]\s*${LIT}`))) return { strategy: 'css', value: lit(m, 1), framePath };
  if ((m = pick(String.raw`By\.(?:xpath|XPATH|XPath)\s*[(,]\s*${LIT}`))) return { strategy: 'xpath', value: lit(m, 1), framePath };
  if ((m = pick(String.raw`\.[lL]ocator\(\s*${LIT}`))) return { strategy: 'css', value: lit(m, 1), framePath };
  return null;
}

/** Per framework and language: how a statement, an action and an assertion are written. */
function dialect(framework, language) {
  const py = language === 'Python';
  const cs = language === 'C#';
  const js = language === 'TypeScript' || language === 'JavaScript';
  const end = py ? '' : ';';
  const q = (s) => JSON.stringify(String(s));
  if (framework === 'playwright') {
    const aw = js || cs ? 'await ' : '';
    const call = (name) => (cs ? `${name[0].toUpperCase()}${name.slice(1)}Async` : py ? name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) : name);
    const expectCall = (loc, what, v) => (cs ? `await Expect(${loc}).${call(what)}(${v ?? ''})`
      : py ? `expect(${loc}).${call(what)}(${v ?? ''})`
        : language === 'Java' ? `assertThat(${loc}).${({ toHaveText: 'hasText', toHaveValue: 'hasValue', toBeHidden: 'isHidden', toBeVisible: 'isVisible' })[what]}(${v ?? ''})`
          : `await expect(${loc}).${what}(${v ?? ''})`);
    const pageRef = cs ? 'Page' : 'page';
    return {
      end, q,
      act: (loc, action, v) => `${aw}${loc}.${call(action)}(${v == null ? '' : q(v)})${end}`,
      expect: (loc, what, v) => `${expectCall(loc, what, v == null ? null : q(v))}${end}`,
      css: (sel) => `${pageRef}.${cs ? 'Locator' : 'locator'}(${q(sel)})`,
      hidden: (sel) => `${expectCall(`${pageRef}.${cs ? 'Locator' : 'locator'}(${q(sel)})`, 'toBeHidden', null)}${end}`,
      goto: (expr) => `${aw}${pageRef}.${call('goto')}(${expr})${end}`,
    };
  }
  const el = (loc) => (language === 'JavaScript' ? `(await ${loc})` : loc);
  const by = (sel) => (py ? `(By.CSS_SELECTOR, ${q(sel)})` : cs ? `By.CssSelector(${q(sel)})` : language === 'JavaScript' ? `By.css(${q(sel)})` : `By.cssSelector(${q(sel)})`);
  const helper = py ? 'visible_unique' : cs ? 'VisibleUnique' : 'visibleUnique';
  const method = (n) => (cs ? n[0].toUpperCase() + n.slice(1) : py ? n.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) : n);
  const text = (loc) => (py ? `${loc}.text` : cs ? `${loc}.Text` : language === 'JavaScript' ? `await ${el(loc)}.getText()` : `${loc}.getText()`);
  const value = (loc) => (cs ? `${loc}.GetAttribute("value")` : py ? `${loc}.get_attribute("value")` : language === 'JavaScript' ? `await ${el(loc)}.getAttribute('value')` : `${loc}.getAttribute("value")`);
  const eq = (a, b) => (py ? `assert ${a} == ${b}` : cs ? `Assert.That(${a}, Is.EqualTo(${b}))${end}` : language === 'JavaScript' ? `assert.strictEqual(${a}, ${b})${end}` : `assertEquals(${b}, ${a})${end}`);
  return {
    end, q,
    act: (loc, action, v) => {
      const name = action === 'fill' ? 'sendKeys' : action === 'press' ? 'sendKeys' : action === 'hover' ? 'click' : action === 'selectOption' ? 'sendKeys' : 'click';
      return `${language === 'JavaScript' ? 'await ' : ''}${el(loc)}.${method(name)}(${v == null ? '' : q(v)})${end}`;
    },
    expect: (loc, what, v) => (what === 'toBeVisible' ? `${language === 'JavaScript' ? 'await ' : ''}${loc}${end}`
      : what === 'toHaveValue' ? eq(value(loc), q(v)) : eq(text(loc), q(v))),
    hidden: (sel) => (py ? `wait.until(EC.invisibility_of_element_located(${by(sel)}))`
      : cs ? `wait.Until(d => d.FindElements(${by(sel)}).Count == 0)${end}`
        : language === 'JavaScript' ? `await driver.wait(async () => (await driver.findElements(${by(sel)})).length === 0)${end}`
          : `wait.until(ExpectedConditions.invisibilityOfElementLocated(${by(sel)}))${end}`),
    css: (sel) => `${helper}(driver, ${by(sel)})`,
    goto: (expr) => `${language === 'JavaScript' ? 'await ' : ''}driver${cs ? '.Navigate().GoToUrl' : '.get'}(${expr})${end}`,
  };
}

const ENV_READ = {
  TypeScript: (v) => `process.env.${v}`,
  JavaScript: (v) => `process.env.${v}`,
  Python: (v) => `os.environ["${v}"]`,
  Java: (v) => `System.getenv("${v}")`,
  'C#': (v) => `Environment.GetEnvironmentVariable("${v}")`,
};

/** The selector a `wait/assert:` line names, and what to check. */
function observation(step) {
  const line = (step.lines.find((l) => l.key === 'wait/assert') || {}).value || '';
  let m;
  if ((m = /spinner \(([^)]+)\) is hidden/.exec(line))) return { selector: m[1], what: 'toBeHidden' };
  if ((m = /wait for the toast \(([^)]+)\) and assert its message equals "((?:\\.|[^"\\])*)"/.exec(line))) return { selector: m[1], what: 'toHaveText', value: unescape(m[2]) };
  if ((m = /field error of "[^"]*" \((.+?)\) shows "((?:\\.|[^"\\])*)"/.exec(line))) return { selector: m[1], what: 'toHaveText', value: unescape(m[2]) };
  if ((m = /page-level error \(([^)]+)\) shows "((?:\\.|[^"\\])*)"/.exec(line))) return { selector: m[1], what: 'toHaveText', value: unescape(m[2]) };
  if ((m = /wait for the dialog "((?:\\.|[^"\\])*)" \(.*; (.+)\)\.$/.exec(line))) return { selector: m[2], what: 'toBeVisible' };
  return null;
}

/** EVAL-01 An A.2 answer built from the prompt: locators used as given, steps cited, GAP lines reported. */
export function mockAutomationAnswer(user) {
  const framework = ((/^- Framework: (\w+)/m.exec(user) || [])[1] || 'Playwright').toLowerCase();
  const language = (/^- Language: (TypeScript|JavaScript|Python|Java|C#)$/m.exec(user) || [])[1] || 'TypeScript';
  const ids = ((/tests for ([^\n]+) as one JSON object/.exec(user) || [])[1] || 'TC-001').split(/,\s*/);
  const c = LANGUAGE_INFO[language].comment;
  const d = dialect(framework, language);
  const steps = automationSteps(user);
  const locators = [];
  const byKey = new Map();
  const gaps = [];
  /** Register a structured locator once and cite the step. */
  const register = (loc, intent, n) => {
    const key = JSON.stringify([loc.strategy, loc.value, loc.name || '', loc.framePath]);
    let l = byKey.get(key);
    if (!l) {
      l = { id: `L${locators.length + 1}`, intent, strategy: loc.strategy, value: loc.value, ...(loc.name ? { name: loc.name } : {}), framePath: loc.framePath || [], shadowPath: [], usedIn: ['tests/eval'], steps: [] };
      byKey.set(key, l);
      locators.push(l);
    }
    if (!l.steps.includes(n)) l.steps.push(n);
  };
  const body = [];
  body.push(d.goto(ENV_READ[language]('SF_FRONTDOOR_URL')));
  let navigated = false;
  for (const s of steps) {
    const get = (k) => s.lines.filter((l) => l.key === k).map((l) => l.value);
    const locLine = get('locator')[0];
    const stepGaps = get('GAP');
    for (const g of stepGaps) {
      gaps.push(`Step ${s.n} (${s.text}): ${g}`);
      body.push(`${c} TODO: Step ${s.n} (${s.text}): ${g}`);
    }
    if (/^Navigate to /.test(s.text)) {
      const url = get('url')[0] || '';
      let path = '';
      try { path = new URL(url).pathname + new URL(url).search; } catch { /* not a URL */ }
      if (!navigated && path) body.push(d.goto(`${ENV_READ[language]('SF_INSTANCE_URL')} + ${d.q(path)}`));
      else if (path) body.push(`${c} The previous step navigates to ${path.replace(/\/[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?(?=\/|$)/g, '/{id}')}.`);
      navigated = true;
      continue;
    }
    const obs = observation(s);
    if (obs) {
      register({ strategy: 'css', value: obs.selector, framePath: [] }, s.text, s.n);
      body.push(obs.what === 'toBeHidden' ? d.hidden(obs.selector) : d.expect(d.css(obs.selector), obs.what, obs.value));
      continue;
    }
    if (s.lines.some((l) => l.key === 'tab')) { body.push(`${c} ${s.text}: ${get('tab')[0]}`); continue; }
    if (!locLine || stepGaps.length) continue;
    const code = locLine.replace(/ \(inside the row below\)$/, '');
    const loc = parseLocatorCode(code);
    if (loc) register(loc, s.text, s.n);
    const row = get('row')[0];
    if (row) body.push(`${c} Scope to ${row}`);
    let m;
    if ((m = /^Check value of .* equals "((?:\\.|[^"\\])*)"$/.exec(s.text))) body.push(d.expect(code, 'toHaveValue', unescape(m[1])));
    else if ((m = /^Check text of .* equals "((?:\\.|[^"\\])*)"$/.exec(s.text))) body.push(d.expect(code, 'toHaveText', unescape(m[1])));
    else if ((m = /^(?:Enter|Pick date) "((?:\\.|[^"\\])*)" in /.exec(s.text))) body.push(d.act(code, 'fill', unescape(m[1])));
    else if ((m = /^Select "((?:\\.|[^"\\])*)" in /.exec(s.text))) body.push(d.act(code, 'selectOption', unescape(m[1])));
    else if ((m = /^Press (\w+)/.exec(s.text))) body.push(d.act(code, 'press', m[1]));
    else if ((m = /^Edit "[^"]*" of line .* to "((?:\\.|[^"\\])*)"$/.exec(s.text))) body.push(d.act(code, 'fill', unescape(m[1])));
    else if (/^Hover /.test(s.text)) body.push(d.act(code, 'hover'));
    else body.push(d.act(code, 'click'));
  }
  const ind = '    ';
  const tests = ids.map((id) => {
    const fn = id.toLowerCase().replace(/-/g, '_');
    const lines = body.map((l) => ind + l).join('\n');
    if (language === 'Python') return `def test_${fn}(${framework === 'playwright' ? 'page' : 'driver, wait'}):\n${lines}\n`;
    if (language === 'Java') return `  @Test\n  void ${fn}() {\n${lines}\n  }\n`;
    if (language === 'C#') return `  [Test]\n  public async Task ${id.replace(/-/g, '_')}()\n  {\n${lines}\n  }\n`;
    return `test(${d.q(`${id} recorded flow`)}, async ({ page }) => {\n${lines}\n});\n`;
  });
  const ext = { TypeScript: 'spec.ts', JavaScript: 'spec.js', Python: 'py', Java: 'java', 'C#': 'cs' }[language];
  const header = {
    TypeScript: "import { test, expect } from '@playwright/test';\n",
    JavaScript: "const { test, expect } = require('@playwright/test');\n",
    Python: 'import os\n',
    Java: 'class EvalTest {\n',
    'C#': 'public class EvalTests\n{\n',
  }[language];
  const footer = language === 'Java' || language === 'C#' ? '}\n' : '';
  return {
    framework,
    language,
    followsReference: false,
    files: [{ path: `tests/eval.${ext}`, role: 'spec', content: `${header}\n${tests.join('\n')}${footer}` }],
    locators,
    gaps,
    assumptions: ['SF_FRONTDOOR_URL and SF_INSTANCE_URL are set in the environment.'],
    deviations: [],
  };
}
