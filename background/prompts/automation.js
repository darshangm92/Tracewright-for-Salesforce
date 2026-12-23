// AUTO-01, AUTO-02, AUTO-05, AUTO-06, AUTO-07 / Appendix B.4 automation prompt. Pure builder, snapshot-tested.
// Owner decision 7 (docs/locator-strategy.md) and decision 13: the locator rules win over a reference script, which
// sets only flow, structure and style; every departure is reported in deviations[].
import { FRAMEWORKS, LANGUAGE_INFO, MAX_EVENTS_FOR_GENERATION, REFERENCE_MAX } from '../../shared/constants.js';
import { locatorHint } from '../../shared/locator-hints.js';
import { describeEvent, targetLabel, formatSize } from '../../shared/steps.js';
import { formatContext } from './testcases.js';
import { persona } from './persona.js';
import { hasFakePath } from '../../shared/fake-path.js';
import { pageClasses, pageFilePath } from '../../shared/pom.js';
import { dataDrivenGroups } from '../../shared/data-driven.js';

/** AUTO-04 The idiomatic parameterization per framework and language. */
export const DATA_IDIOMS = {
  playwright: {
    TypeScript: 'read the JSON array (import rows from the data file, or fs + JSON.parse) and loop over it at the top level: for (const row of rows) { test(`${row.caseId} <title>`, async ({ page }) => { ... }); }, one test per row.',
    JavaScript: 'read the JSON array with require() and loop over it at the top level: for (const row of rows) { test(`${row.caseId} <title>`, async ({ page }) => { ... }); }, one test per row.',
    Python: 'load the JSON array with json.load at module level and use @pytest.mark.parametrize("row", rows, ids=lambda r: r["caseId"]).',
    Java: 'JUnit 5 @ParameterizedTest(name = "{0}") with @CsvFileSource(resources = "/data/<name>.csv", numLinesToSkip = 1); the method takes one parameter per column, caseId first.',
    'C#': 'NUnit [TestCaseSource(nameof(Rows))] with a static IEnumerable<TestCaseData> Rows() that reads the JSON file with System.Text.Json and calls SetName(caseId) for each row.',
  },
  selenium: {
    Java: 'JUnit 5 @ParameterizedTest(name = "{0}") with @CsvFileSource(resources = "/data/<name>.csv", numLinesToSkip = 1); the method takes one parameter per column, caseId first.',
    Python: 'load the JSON array with json.load at module level and use @pytest.mark.parametrize("row", rows, ids=lambda r: r["caseId"]).',
    JavaScript: 'a Mocha loop: read the JSON array with require() and write for (const row of rows) { it(`${row.caseId} <title>`, async () => { ... }); } inside the describe.',
    'C#': 'NUnit [TestCaseSource(nameof(Rows))] with a static IEnumerable<TestCaseData> Rows() that reads the JSON file with System.Text.Json and calls SetName(caseId) for each row.',
  },
};

/** AUTO-01, owner decision 137: how each language reads an environment variable without a package. */
const ENV_CALL = { TypeScript: 'process.env', JavaScript: 'process.env', Python: 'os.environ', Java: 'System.getenv', 'C#': 'Environment.GetEnvironmentVariable' };

/** AUTO-04 Where the data file goes and its format: CSV for JUnit's @CsvFileSource, JSON elsewhere. */
export function dataFilePath(name, language) {
  return language === 'Java' ? `src/test/resources/data/${name}.csv` : `data/${name}.json`;
}

/** Owner decision 7: the two Selenium helpers every lookup goes through, per language. */
export const SELENIUM_HELPERS = {
  Java: [
    '// Crosses shadow roots one host at a time; each hop is CSS only.',
    'SearchContext shadowPath(SearchContext start, String... hostCss) {',
    '    SearchContext ctx = start;',
    '    for (String css : hostCss) ctx = ctx.findElement(By.cssSelector(css)).getShadowRoot();',
    '    return ctx;',
    '}',
    '',
    '// Exactly one visible match; two or more fail at once (the locator is wrong). Java 16+ for toList().',
    'WebElement visibleUnique(SearchContext ctx, By by) {',
    '    return wait.until(d -> {',
    '        List<WebElement> hits = ctx.findElements(by).stream().filter(WebElement::isDisplayed).toList();',
    '        if (hits.size() > 1) throw new IllegalStateException(by + " matched " + hits.size() + " visible elements");',
    '        return hits.isEmpty() ? null : hits.get(0);',
    '    });',
    '}',
  ].join('\n'),
  Python: [
    'def shadow_path(start, *host_css):',
    '    """Crosses shadow roots one host at a time; each hop is CSS only."""',
    '    ctx = start',
    '    for css in host_css:',
    '        ctx = ctx.find_element(By.CSS_SELECTOR, css).shadow_root',
    '    return ctx',
    '',
    '',
    'def visible_unique(ctx, by, timeout=20):',
    '    """Exactly one visible match; two or more fail at once (the locator is wrong)."""',
    '    def one(_):',
    '        hits = [e for e in ctx.find_elements(*by) if e.is_displayed()]',
    '        if len(hits) > 1:',
    '            raise AssertionError(f"{by} matched {len(hits)} visible elements")',
    '        return hits[0] if hits else False',
    '    return WebDriverWait(ctx, timeout).until(one)',
  ].join('\n'),
  JavaScript: [
    '// Crosses shadow roots one host at a time; each hop is CSS only.',
    'async function shadowPath(start, ...hostCss) {',
    '  let ctx = start;',
    '  for (const css of hostCss) ctx = await ctx.findElement(By.css(css)).getShadowRoot();',
    '  return ctx;',
    '}',
    '',
    '// Exactly one visible match; two or more fail at once (the locator is wrong).',
    'async function visibleUnique(ctx, by, timeout = 20000) {',
    '  return driver.wait(async () => {',
    '    const hits = [];',
    '    for (const e of await ctx.findElements(by)) if (await e.isDisplayed()) hits.push(e);',
    "    if (hits.length > 1) throw new Error(by + ' matched ' + hits.length + ' visible elements');",
    '    return hits[0] || null;',
    "  }, timeout, by + ' has no visible match');",
    '}',
  ].join('\n'),
  'C#': [
    '// Crosses shadow roots one host at a time; each hop is CSS only.',
    'private static ISearchContext ShadowPath(ISearchContext start, params string[] hostCss)',
    '{',
    '    var ctx = start;',
    '    foreach (var css in hostCss) ctx = ctx.FindElement(By.CssSelector(css)).GetShadowRoot();',
    '    return ctx;',
    '}',
    '',
    '// Exactly one visible match; two or more fail at once (the locator is wrong).',
    'private IWebElement VisibleUnique(ISearchContext ctx, By by)',
    '{',
    '    return wait.Until(_ =>',
    '    {',
    '        var hits = ctx.FindElements(by).Where(e => e.Displayed).ToList();',
    '        if (hits.Count > 1) throw new InvalidOperationException($"{by} matched {hits.Count} visible elements");',
    '        return hits.Count == 1 ? hits[0] : null;',
    '    });',
    '}',
  ].join('\n'),
};

/** AUTO-06 How each REC-05 assert type becomes an assertion. */
const ASSERTIONS = {
  playwright: [
    'visible: expect(locator).toBeVisible()',
    'hidden: expect(locator).toBeHidden()',
    'textEquals: expect(locator).toHaveText(text) (the full text)',
    'textContains: expect(locator).toContainText(text) (the tester asked for part of the text; this is an assertion, not a locator)',
    'valueEquals: expect(locator).toHaveValue(value)',
    'enabled / disabled: expect(locator).toBeEnabled() / toBeDisabled()',
    'checked: as the step\'s check state says: toBeChecked() (or not) for native checkboxes, toHaveAttribute("aria-checked", "true"|"false") otherwise',
    'count: expect(locator).toHaveCount(n), on the step\'s locator without the visibility filter only when the tester counted hidden copies too',
    'urlContains: expect(page).toHaveURL(a regular expression of the escaped URL part)',
  ],
  selenium: [
    'visible: visibleUnique finds it (it waits)',
    'hidden: wait until the locator has no visible match',
    'textEquals: the trimmed getText() equals the text',
    'textContains: the trimmed getText() contains the text (an assertion on text already found, never an XPath contains())',
    'valueEquals: getDomProperty("value") equals the value',
    'enabled / disabled: isEnabled(), and aria-disabled for custom controls',
    'checked: as the step\'s check state says: isSelected() for native checkboxes, getDomAttribute("aria-checked") otherwise',
    'count: wait until the number of visible matches of findElements equals n',
    'urlContains: wait until the current URL contains the part',
  ],
};

/** AUTO-05 login strategy instructions per framework. */
function loginRules(strategy, framework, language, loginCfg, hasReference) {
  const form = (loginCfg && loginCfg.form) || {};
  const formLine = `Salesforce login form (starting values, verify): username ${form.username || '?'}, password ${form.password || '?'}, submit ${form.submit || '?'}.`;
  const lines = [
    '- Never replay recorded login steps. They were removed from the recorded steps; the login below replaces them.',
    '- Credentials and session URLs never appear in code: read them from environment variables and fail with a clear message when one is missing.',
  ];
  if (strategy === 'reference' && hasReference) {
    lines.push('- Strategy: keep the reference script\'s existing authentication exactly as it is.');
    return lines;
  }
  const frontdoor = strategy !== 'credentials';
  const how = frontdoor
    ? 'opens SF_FRONTDOOR_URL (produced by `sf org open --url-only --target-org <alias>`; recommended when MFA applies)'
    : 'opens SF_LOGIN_URL and signs in with SF_USERNAME and SF_PASSWORD';
  if (strategy === 'reference') lines.push('- No reference script was given, so the reference\'s authentication cannot be used: use the frontdoor strategy below and say so in assumptions.');
  if (framework === 'playwright') {
    const where = {
      TypeScript: 'a global setup file (role "setup", for example global-setup.ts) that',
      JavaScript: 'a global setup file (role "setup", for example global-setup.js) that',
      Python: 'a session-scoped fixture in conftest.py (role "setup") that',
      Java: 'a one-time setup (@BeforeAll) that',
      'C#': 'a one-time setup ([OneTimeSetUp]) that',
    }[language];
    lines.push(`- Strategy: ${where} ${how}, then saves the context's storageState to a file. Every test's context loads that storageState. Note in assumptions how to wire it up (for example globalSetup and use.storageState in playwright.config).`);
  } else {
    lines.push(`- Strategy: a login helper in the spec file, called before each test, that ${how}. Wait for the Lightning home page after signing in; no fixed sleeps.`);
  }
  if (!frontdoor) lines.push(`- ${formLine}`);
  return lines;
}

/** REC-12 How a tab step becomes code. Tabs are numbered from 1. */
function tabRule(e, framework) {
  const n = (Number(e.tab) || 0) + 1;
  if (e.type === 'closeTab') {
    return framework === 'playwright' ? `close tab ${n} (its page object's close()) and continue with the page of the tab that is shown next.` : `close tab ${n} (driver.close()) and switch to the window handle of the tab that is shown next.`;
  }
  if (e.opened) {
    return framework === 'playwright'
      ? `the previous step opens tab ${n}. Start waiting for it before that step (context.waitForEvent('page') together with the action), wait for its load state, and use that new page for the steps that follow.`
      : `the previous step opens tab ${n}. Record the window handles before that step, wait until a new handle appears, then switch to it (driver.switchTo().window).`;
  }
  return framework === 'playwright' ? `go back to tab ${n}: use that tab's page object again (bringToFront()).` : `switch back to tab ${n}: driver.switchTo().window with that tab's stored handle.`;
}

/** REC-06 How an observation becomes a wait or an assertion (AUTO-06). */
function observationRule(e, sfCfg) {
  const obs = (sfCfg && sfCfg.observe) || {};
  const q = (s) => JSON.stringify(String(s || ''));
  switch (e.kind) {
    case 'toast': {
      const variant = e.variant && obs.toastSelectors && obs.toastSelectors[e.variant] ? `; variant ${e.variant}: ${obs.toastSelectors[e.variant].join(' or ')} on or inside the toast` : '';
      return `wait for the toast (${e.selector || (obs.toast || []).join(', ')}) and assert its message equals ${q(e.text)}${variant}. Apply the dynamic-value rule if the text holds a value the test does not set.`;
    }
    case 'spinner': return `wait until the spinner (${e.selector || (obs.spinner || []).join(', ')}) is hidden or gone (it showed for ${e.durationMs} ms while recording). Never a fixed sleep.`;
    case 'modal': return `wait for the dialog ${q(e.title)} (role dialog with that exact name; ${e.selector || ''}).`;
    case 'errorSummary': return `assert the page-level error (${e.selector || (obs.errorSummarySelectors || []).join(', ')}) shows ${q(e.text)}.`;
    case 'fieldError': return `assert the field error${e.field ? ` of ${q(e.field)}` : ''} (${e.selector || (obs.fieldError || []).join(', ')}) shows ${q(e.text)}.`;
    default: return 'informational only.';
  }
}

/**
 * AUTO-06 One recorded step with its locator hint, frame setup, check state, notes and gaps.
 * @returns {{text:string, gaps:string[]}}
 */
export function formatAutomationStep(e, n, framework, language, sfCfg) {
  const lines = [`${n}. ${describeEvent(e)}${e.masked ? ' (value masked)' : ''}${e.comment ? ` // tester note: ${e.comment}` : ''}`];
  const gaps = [];
  if (e.type === 'navigate') lines.push(`   url: ${e.url}`);
  if (e.type === 'observe') {
    lines.push(`   wait/assert: ${observationRule(e, sfCfg)}`);
    return { text: lines.join('\n'), gaps };
  }
  // REC-10 errors are evidence of what happened while recording, not steps; tests cannot read the console in Selenium.
  if (e.type === 'consoleError' || e.type === 'netError') {
    lines.push('   note: recorded while the tester worked. Informational only: do not assert on console or network errors; assert the visible outcome instead.');
    return { text: lines.join('\n'), gaps };
  }
  // REC-12 tab steps.
  if (e.type === 'switchTab' || e.type === 'closeTab') {
    lines.push(`   tab: ${tabRule(e, framework)}`);
    return { text: lines.join('\n'), gaps };
  }
  if (e.type === 'assert') {
    lines.push(`   assert: ${e.assertType}${e.expected != null && e.expected !== '' ? ` ${JSON.stringify(String(e.expected))}` : ''}${e.assertType === 'urlContains' ? ' (on the page URL)' : ''}`);
    // Decision 86: the recorded value had the browser's fake path; only the file name is left in the message.
    if (hasFakePath(e.expected)) lines.push('   note: the browser adds a path of its own to the value of a file input. Assert that the value ends with the file name.');
  }
  const gap = (g, label) => {
    lines.push(`   GAP: ${g}`);
    gaps.push(`Step ${n} (${label || targetLabel(e.target) || e.type}): ${g}`);
  };
  // REC-14: a row known by its key scopes the control, so the control alone need not be unique.
  const rowScoped = !!(e.rowKey && e.rowKeyFrom === 'column');
  if (e.target) {
    const h = locatorHint(e, framework, language);
    if (h) {
      if (h.code) lines.push(`   locator: ${h.code}${rowScoped ? ' (inside the row below)' : ''}`);
      for (const s of h.setup) lines.push(`   before: ${s}`);
      if (h.checkState) lines.push(`   check state: ${h.checkState}`);
      for (const note of h.notes) lines.push(`   note: ${note}`);
      for (const g of h.gaps) {
        if (rowScoped && /is not unique/.test(g)) continue;
        gap(g);
      }
    }
  }
  for (const extra of interactionLines(e, framework, language)) {
    if (extra.gap) gap(extra.gap);
    else lines.push(`   ${extra.line}`);
  }
  return { text: lines.join('\n'), gaps };
}

/**
 * REC-13 / REC-14 / SF-06 What a step does beyond its locator: the row and cell of a grid edit, the action, a drop
 * target, an upload's missing file, a CPQ named step. Each item is a line or a gap.
 * @returns {{line?:string, gap?:string}[]}
 */
export function interactionLines(e, framework, language) {
  const out = [];
  if (e.rowKey !== undefined && ['gridEdit', 'check', 'click'].includes(e.type) && (e.rowKey || e.type === 'gridEdit')) {
    if (e.rowKeyFrom === 'column') {
      out.push({ line: `row: the row of ${e.gridName ? `grid ${q(e.gridName)}` : 'the grid'} whose ${q(e.rowKeyColumn || 'key')} cell is exactly ${q(e.rowKey)}${e.rowLabel ? ` (${e.rowLabel})` : ''}. Scope to it first, then match.` });
    } else {
      out.push({ gap: `Line known only by its position (${e.rowKey || 'no key'}): no Product Code or name cell was recorded, and row positions change. Find a stable key for this line.` });
    }
  }
  switch (e.type) {
    case 'gridEdit': {
      const cell = e.columnField ? `the [field="${e.columnField}"] cell of that row` : `the ${q(e.column)} cell of that row (by its column header or the control's exact accessible name, never by column position)`;
      out.push({ line: `cell: ${cell}` });
      const isBox = e.newValue === 'checked' || e.newValue === 'unchecked';
      out.push({ line: `action: ${isBox ? `${e.newValue === 'checked' ? 'check' : 'uncheck'} it` : `set it to ${q(e.newValue)}`} (was ${q(e.oldValue)}); a cell may need a click or its edit button before the input appears.` });
      break;
    }
    case 'pickDate': out.push({ line: `action: fill the date input with ${q(e.value)} (recorded locale format); do not click through the calendar.` }); break;
    case 'dblclick': out.push({ line: 'action: double-click.' }); break;
    case 'hover': out.push({ line: `action: hover, then wait until the ${e.popup || 'popup'} is visible.` }); break;
    case 'drag': {
      const h = e.dropTarget ? locatorHint({ ...e, target: e.dropTarget }, framework, language) : null;
      out.push({ line: `action: drag onto the drop target (${e.method === 'pointer' ? 'pointer movement' : 'native drag and drop'}).` });
      if (h && h.code) out.push({ line: `drop target: ${h.code}` });
      else out.push({ gap: 'The drop target could not be located from the recording.' });
      break;
    }
    case 'upload':
      out.push({ line: 'action: set the file input\'s files.' });
      out.push({ gap: `File to upload not recorded (${(e.files || []).map((f) => f.name).join(', ') || 'no name'}): only names and sizes are captured. Provide a test file path.` });
      break;
    case 'note': out.push({ line: 'note: a tester note, not an action. Write it as a comment where it applies.' }); break;
    default: break;
  }
  if (e.cpqAction) out.push({ line: `note: CPQ named step "${e.cpqAction}"${e.cpqScreen ? ` on ${e.cpqScreen}` : ''}.` });
  else if (e.cpqScreen) out.push({ line: `note: on the CPQ ${e.cpqScreen} screen.` });
  return out;
}

const q = (s) => `"${String(s == null ? '' : s).replace(/"/g, '\\"')}"`;

/** REC-13 / REC-14 rules, added only when the recording has these steps, so other prompts stay unchanged. */
function interactionRules(events, framework) {
  const has = (t) => events.some((e) => e.type === t);
  const rows = events.some((e) => e.rowKey);
  const pw = framework === 'playwright';
  const out = [];
  if (rows) {
    out.push(pw
      ? '- Grid rows (REC-14): locate the row by its key cell, then the cell inside it: rows = grid.locator(\'[role="row"], tr\'); row = rows.filter({ has: <grid or frame>.getByText(<key>, { exact: true }) }); cell = row.locator(\'[field="<API name>"]\') when a field is given, else the control by role and exact name inside the row. Never nth() or a column index.'
      : '- Grid rows (REC-14): in the light DOM, find the row with XPath //*[@role=\'row\' or self::tr][.//*[normalize-space(.)=\'<key>\']] through visibleUnique, then the cell inside it by CSS [field=\'<API name>\'] or the control\'s aria-label. Inside shadow roots (no XPath): findElements on the row CSS through shadowPath, keep the one whose key cell getText() equals the key, and fail when it is not exactly one. Never a column index.');
  }
  if (has('hover')) out.push(pw ? '- Hover: locator.hover(), then wait for the menu, tooltip or dialog.' : '- Hover: new Actions(driver).moveToElement(element).perform(), then wait for the menu, tooltip or dialog.');
  if (has('dblclick')) out.push(pw ? '- Double-click: locator.dblclick().' : '- Double-click: new Actions(driver).doubleClick(element).perform().');
  if (has('drag')) out.push(pw ? '- Drag: source.dragTo(target). For pointer-built boards, hover the source, mouse.down(), hover the target, mouse.up().' : '- Drag: new Actions(driver).dragAndDrop(source, target).perform(); if the page uses pointer events, clickAndHold, moveToElement, release.');
  if (has('upload')) out.push(`- Upload: ${pw ? 'setInputFiles(path)' : 'sendKeys(absolute path)'} on the file input. Read the path from the environment variable listed under "External files" and stop with a message that names the file when it is not set. Never write a file path in code, not even as a placeholder.`);
  return out;
}

/**
 * Decision 86 The files the test needs from outside: name, size, step, and the environment variable for its path. The
 * variable is numbered, never built from the file name, which can hold personal data.
 */
export function externalFiles(events) {
  let n = 0;
  return events.flatMap((e, i) => (e.type !== 'upload' ? [] : (e.files && e.files.length ? e.files : [{}]).map((f) => `- ${f.name || 'a file with no recorded name'}${f.size ? ` (${formatSize(f.size)})` : ''}, step ${i + 1}: path from the environment variable UPLOAD_FILE_${++n}.`)));
}

/** The selected cases, compact and readable. */
export function formatCases(cases) {
  return cases.map((c) => {
    const out = [`### ${c.id} ${c.title} (${c.type}, ${c.priority})`];
    if (c.preconditions && c.preconditions.length) out.push(`Preconditions: ${c.preconditions.join('; ')}`);
    if (c.dataSetup && c.dataSetup.length) out.push(`Data setup: ${c.dataSetup.join('; ')}`);
    if (c.testData && c.testData.length) out.push(`Test data: ${c.testData.join('; ')}`);
    out.push('Steps:');
    for (const s of c.steps || []) out.push(`${s.step}. ${s.action}${s.expected ? ` => ${s.expected}` : ''}`);
    out.push(`Expected result: ${c.expectedResult}`);
    return out.join('\n');
  }).join('\n\n');
}

/** SF-05 The latest snapshot's fields, for labels, API names and recorded values. */
function formatFields(snap) {
  if (!snap || !snap.fields || !snap.fields.length) return '';
  return snap.fields.map((f) => `- ${f.label || '?'} | ${f.apiName || '?'} | ${f.required ? 'required' : 'optional'} | ${f.readOnly ? 'read-only' : 'editable'} | ${f.value ?? ''}`).join('\n');
}

/**
 * Appendix B.4 Build the automation system and user messages.
 * @param {{
 *   framework:'playwright'|'selenium', language:string, cases:object[], events:object[], loginStepsRemoved?:number,
 *   context:object|null, snapshot?:object|null, reference?:string, loginStrategy:string, sfConfig:any,
 *   structure?:'single'|'pom', dataDriven?:boolean, recordedOn?:string,
 * }} input
 * AUTO-03 / AUTO-04: the page-object and data-driven rules are added only when chosen, so a single-file prompt is
 * unchanged. The page classes and the groups of cases that may share a test are computed in code.
 */
export function buildAutomationPrompt(input) {
  const { framework, language } = input;
  const fw = FRAMEWORKS[framework];
  if (!fw || !fw.languages.includes(language)) throw new Error(`Unsupported framework and language: ${framework} ${language}`);
  const sfCfg = input.sfConfig || {};
  const comment = LANGUAGE_INFO[language].comment;
  const reference = String(input.reference || '').trim().slice(0, REFERENCE_MAX);
  const hasReference = !!reference;
  const ids = input.cases.map((c) => c.id);
  const allEvents = (input.events || []).filter((e) => !e.ignored);
  const events = allEvents.slice(0, MAX_EVENTS_FOR_GENERATION);
  const excluded = allEvents.length - events.length;
  const pom = input.structure === 'pom';
  const pages = pom ? pageClasses(events, sfCfg) : [];
  const dd = !!input.dataDriven;
  const groups = dd ? dataDrivenGroups(input.cases) : [];
  const dataName = (input.context && input.context.objectApiName ? String(input.context.objectApiName) : 'cases').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'cases';
  const recordedOn = input.recordedOn || 'the recording date';

  const styleRules = hasReference
    ? [
      '# Reference script (AUTO-02, owner decision 13)',
      'The user message holds the team\'s reference script. Use it as a template for flow, structure and style: the same imports, test structure, hooks, naming, file layout, comments and formatting. Do not add libraries, helpers, base classes or page-object methods that the reference does not use, except the locator helpers the rules below require.',
      'The reference does not decide how elements are located, waited for, retried or asserted: the locator rules below always win. When the reference does something else (for example .first(), fixed sleeps, XPath contains(), implicit waits, substring name matches), follow the rules and add one entry to "deviations": what the reference does, what you did instead, and why.',
      'Set "followsReference" to true.',
    ]
    : [
      '# Conventions (AUTO-01, no reference script)',
      fw.conventions[language],
      `- Libraries (owner decision 137): import only the ${language} standard library and the libraries of the setup above. Read environment variables with ${ENV_CALL[language]}; never load a .env file or add a package for one.`,
      'Set "followsReference" to false and "deviations" to [].',
    ];

  const locatorRules = framework === 'playwright'
    ? [
      '- Use the locator given for each recorded step as is. It already follows these rules.',
      '- Role + accessible name with exact matching. Use an anchored regular expression only when a label varies by package version.',
      '- Never .first(), .last() or .nth(). When hidden copies also match, filter on visibility ({ visible: true }); when the element is not unique, scope to its container first, then match.',
      '- Locators pierce open shadow roots. Frames: a frameLocator chain from the page.',
    ]
    : [
      '- Selenium 4 with Selenium Manager: no driver paths.',
      '- Use the locator given for each recorded step as is (By locators through visibleUnique). Store By locators, never WebElements: find the element again for each action.',
      `- Define these two helpers once and route every lookup through them:\n${SELENIUM_HELPERS[language]}`,
      '- Exact text only through XPath normalize-space(.)= in the light DOM. Never contains() in a locator. Inside shadow roots only CSS works.',
      '- Explicit waits only (one WebDriverWait); never implicit waits.',
      '- Frames: switch in with the "before" line of the step, switch back to the default content after the steps inside the frame, and switch in again after a Save that reloads the frame.',
    ];

  const system = [
    '# Persona',
    persona('automation', { framework: fw.label, language }), // PRM-01
    '',
    '# Instruction',
    `Write one automated test for each selected test case (${ids.join(', ')}), using the recorded steps, their locators and observations, and the Salesforce context in the user message.`,
    '- Put the case ID in each test\'s name (for example "TC-001 Create an opportunity"; where a name cannot hold a hyphen, tc_001).',
    pom
      ? `- Output structure: Page Object Model (AUTO-03). Write exactly the page classes listed in the user message, one file each with "role": "page" at the path given there, plus one spec file ("role": "spec") with every test. When the reference script uses page objects, follow its pattern for the classes. Add a separate setup file only when the login strategy needs one.`
      : '- Output structure: a single spec file with every test. Add a separate setup file only when the login strategy needs one.',
    ...(pom ? [
      '- Each page class owns the locators and actions of its steps. Every locator is a named constant or field in its page class, with this comment above it: ' + `"NOT YET CONFIRMED: recorded ${recordedOn}"` + '. The spec calls page methods and holds no locators.',
    ] : []),
    '- Every locator, URL and value must come from the inputs. Never invent a field, button, URL or value.',
    `- When something needed is not in the inputs, or a step is marked GAP, write a TODO comment (${comment} TODO: ...) where it applies and add the same sentence to "gaps".`,
    '- Values such as <EMAIL_1> are masked placeholders: keep them exactly as they are, as string literals. <MASKED> is a secret with no known value: read it from an environment variable, and add a TODO and a gap that name the variable.',
    '- No fixed sleeps anywhere: wait for the outcome (an element, a spinner gone, a toast).',
    '',
    ...styleRules,
    '',
    '# Login (AUTO-05)',
    ...loginRules(input.loginStrategy, framework, language, sfCfg.login, hasReference),
    '',
    '# Locator rules (AUTO-06, owner decision 7)',
    ...locatorRules,
    '- Exactly one match in every state the test reaches. When a step\'s locator is marked not unique or has a GAP, write a TODO and a gap; never narrow it by position.',
    `- Never use a value that matches these unstable patterns (generated ids): ${(sfCfg.unstablePatterns || []).join('   ')}`,
    '- Comboboxes: click the combobox by its label, then the role=option with the value. Lookups: type, then pick the role=option by its name.',
    '- Dates: fill the input with the recorded value, in the recorded locale format.',
    '- Record page fields: use the data-target-selection-name container when it was recorded.',
    '- After Save or Calculate: wait until the spinner is gone, then assert the toast from the observations.',
    '- Read a checkbox state the way the step\'s "check state" says.',
    '- A structural CSS or XPath locator gets a comment stating why nothing better was unique.',
    '- Elements inside closed shadow roots cannot be reached: TODO and gap.',
    '- When two candidates both work, pick the one that fails loudly when it matches the wrong element.',
    ...interactionRules(events, framework),
    '',
    ...(dd ? [
      '# Data-driven (AUTO-04, owner decision 32)',
      groups.length
        ? `- Only these groups of selected cases have the same steps and may share one parameterized test: ${groups.map((g) => `${g.id} = ${g.caseIds.join(', ')}`).join('; ')}. Every other case stays a separate test. You may also keep a group as separate tests.`
        : '- No selected cases have the same steps, so write every case as a separate test and no data file.',
      ...(groups.length ? [
        `- For each group you consolidate, write one data file ("role": "data") at ${dataFilePath(`${dataName}-<group id in lowercase>`, language)} and one parameterized test that reads it: ${DATA_IDIOMS[framework][language]}`,
        `- The data file is ${language === 'Java' ? 'CSV with a header row' : 'a JSON array of objects'}. One row per case. The first column (key) is "caseId" with the case ID. Then one column per value that differs between the cases. Columns for expected results start with "expected" and hold that case's own expected text.`,
        '- Every value comes from that case\'s test data, steps or expected results, or from the recording. Never invent or change a value. Keep masked placeholders such as <EMAIL_1> as they are.',
        '- Put the case IDs in the generated test names (the data rows carry them).',
      ] : []),
      '',
    ] : []),
    '# Assertions and waits',
    'Assertions come from the recorded assert steps and the automatic observations, plus the expected results of the selected cases when the recording shows the element.',
    `Assert types in ${fw.label}${framework === 'playwright' ? ` (use the ${language} names of these calls)` : ''}:`,
    ...ASSERTIONS[framework].map((x) => `- ${x}`),
    'Observations: each "wait/assert" line says what to wait for and what to assert.',
    'Dynamic values (owner decision 19): when an expected toast or message text holds a value the test does not set itself and cannot know (a name or number Salesforce generates, a date), never guess it. Assert the fixed part only, write these two comment lines above the assertion, and add the first line, without "TODO:", to "gaps":',
    `${comment} TODO: Dynamic value omitted from assertion. Dynamic record name not available in recording.`,
    `${comment} Verify toast message manually.`,
    'Name the kind of value instead of "record name" when it is something else (for example "quote number"). When the test sets the value itself (it typed the record name), build the expected text from that value and assert all of it.',
    '',
    '# Output (Appendix A.2)',
    'Return one JSON object only: no prose, no markdown, no code fences. Shape:',
    `{"framework": "${framework}", "language": "${language}", "followsReference": ${hasReference}, "files": [{"path": "tests/<name>", "role": "${['spec', ...(pom ? ['page'] : []), ...(dd && groups.length ? ['data'] : []), 'setup'].join(' | ')}", "content": "<the whole file>"}], "locators": [{"id": "L1", "intent": "what the element is", "strategy": "css | xpath | testid | role | label | placeholder | text", "value": "selector, role, label or text", "name": "accessible name, for role", "framePath": [{"selector": "iframe css"}], "shadowPath": [{"host": "host css"}], "usedIn": ["tests/<name>"], "steps": [3]}], "gaps": ["..."], "assumptions": ["..."], "deviations": ["..."]}`,
    '- "locators" lists every distinct element locator the code uses, once.',
    '- "steps" lists the numbers of the recorded steps (as numbered under "Recorded steps") that each locator comes from. A locator no recorded step shows has "steps": [] and an entry in "assumptions" that says where it comes from.',
    '- "gaps" lists what was not captured; each gap is also a TODO comment in the code.',
    '- "assumptions" lists what the code relies on (environment variables, config, test data that must exist).',
    '- File content is the complete file, with real newlines escaped as \\n in the JSON string.',
  ].join('\n');

  const user = [];
  user.push('## Target');
  user.push(`- Framework: ${fw.label}`, `- Language: ${language}`, pom ? '- Output structure: page objects' : '- Output structure: single file');
  if (dd) user.push('- Data-driven: yes');
  user.push(`- Login strategy: ${input.loginStrategy}${input.loginStrategy === 'reference' && !hasReference ? ' (no reference script: use frontdoor)' : ''}`, '');
  // AUTO-03 the page classes, computed from the recording.
  if (pom) {
    user.push('## Page classes (computed from the recording; use these names and paths)');
    for (const pg of pages) user.push(`- ${pg.className} (${pg.pageType}${pg.object ? `, ${pg.object}` : ''}): ${pageFilePath(pg.className, language)}; owns recorded steps ${pg.steps.join(', ')}`);
    user.push('');
  }
  // AUTO-04 / owner decision 32 the groups that may be consolidated.
  if (dd) {
    user.push('## Cases with the same steps (computed in code)');
    user.push(groups.length ? groups.map((g) => `- ${g.id}: ${g.caseIds.join(', ')}`).join('\n') : 'None: every case is a separate test.');
    user.push('');
  }
  user.push('## Salesforce context', formatContext(input.context), '');
  user.push(`## Selected test cases (${ids.length})`, formatCases(input.cases), '');
  const notes = [];
  if (input.loginStepsRemoved) notes.push(`${input.loginStepsRemoved} login step(s) removed`);
  if (excluded) notes.push(`${excluded} later step(s) excluded by the ${MAX_EVENTS_FOR_GENERATION}-step limit`);
  user.push(`## Recorded steps (${events.length}${notes.length ? `; ${notes.join('; ')}` : ''})`);
  const stepGaps = [];
  if (events.length) {
    events.forEach((e, i) => {
      const s = formatAutomationStep(e, i + 1, framework, language, sfCfg);
      user.push(s.text);
      stepGaps.push(...s.gaps);
    });
  } else {
    user.push('No steps recorded.');
  }
  user.push('');
  const fields = formatFields(input.snapshot);
  if (fields) user.push('## Page fields (latest snapshot: label | API name | required | read-only | value)', fields, '');
  const external = externalFiles(events);
  if (external.length) user.push('## External files (not in the recording: only the name and size are known)', ...external, '');
  if (hasReference) {
    user.push(`## Reference script (${language}, ${reference.length} characters)`, '<<<REFERENCE', reference, 'REFERENCE>>>', '');
  } else {
    user.push('## Reference script', 'None. Use the default conventions.', '');
  }
  user.push(`Write the ${fw.label} ${language} tests for ${ids.join(', ')} as one JSON object.`);

  // GRD-02 / decision 78 (E): the numbered steps as the prompt lists them (step n is stepEvents[n - 1]).
  return { system, user: user.join('\n'), caseIds: ids, stepGaps, excludedEvents: excluded, hasReference, pages, groups, structure: pom ? 'pom' : 'single', dataDriven: dd, stepEvents: events };
}
