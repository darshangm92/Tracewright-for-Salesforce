// AUTO-06 / owner decision 7: render a recorded locator candidate as code for each framework and language.
// The automation prompt (Appendix B.4) gives these hints per step, so the model copies a locator that already follows
// docs/locator-strategy.md instead of inventing one. Pure module: no DOM, no chrome.*.
//
// Playwright: role + exact name first; scope chains ("scope first, then match"); `.filter({ visible: true })` when
// hidden copies also match; `frameLocator` chains; open shadow roots are pierced; never `.first()`.
// Selenium: `rankFor(..., 'selenium')`; `By` locators; exact text through XPath `normalize-space(.)=` (light DOM only,
// never `contains()`); every lookup through the `visibleUnique` helper; shadow roots crossed one host at a time with
// the `shadowPath` helper; frames switched explicitly.
// Closed shadow roots cannot be reached by either framework: they become gaps.
import { FRAMEWORKS } from './constants.js';
import { locators } from './dual.js';

const JS_LANGS = new Set(['TypeScript', 'JavaScript']);

// ------------------------------------------------------------------ literals

/** A string literal in the target language. */
export function stringLiteral(s, language) {
  const v = String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n');
  if (JS_LANGS.has(language)) return `'${v.replace(/'/g, "\\'")}'`;
  return `"${v.replace(/"/g, '\\"')}"`;
}

/**
 * An XPath 1.0 string literal; text holding both quote kinds goes through concat(). `preferDouble` for JavaScript, whose
 * string literals use single quotes, so the XPath needs no escaping.
 */
export function xpathLiteral(s, preferDouble) {
  const v = String(s);
  if (preferDouble && !v.includes('"')) return `"${v}"`;
  if (!v.includes("'")) return `'${v}'`;
  if (!v.includes('"')) return `"${v}"`;
  return `concat(${v.split("'").map((p) => `'${p}'`).join(`, "'", `)})`;
}

const cssAttr = (v) => locators.cssAttr(v);

/**
 * A simple CSS selector (tag, classes, ids, attributes, `:not(...)` of one of those) as an XPath step, so a scope
 * container can be filtered by its heading text in Selenium. Returns null for anything more complex.
 */
export function cssToXPath(css, preferDouble) {
  const m = /^([a-zA-Z][\w-]*|\*)?((?:\.[\w-]+|#[\w-]+|\[[\w-]+(?:="[^"]*")?\]|:not\((?:\.[\w-]+|#[\w-]+|\[[\w-]+(?:="[^"]*")?\])\))*)$/.exec(String(css).trim());
  if (!m) return null;
  const preds = [];
  const one = (tok) => {
    if (tok.startsWith('.')) return `contains(concat(' ', normalize-space(@class), ' '), ' ${tok.slice(1)} ')`;
    if (tok.startsWith('#')) return `@id='${tok.slice(1)}'`;
    const a = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(tok);
    return a[2] == null ? `@${a[1]}` : `@${a[1]}=${xpathLiteral(a[2], preferDouble)}`;
  };
  const re = /:not\(([^)]+)\)|\.[\w-]+|#[\w-]+|\[[\w-]+(?:="[^"]*")?\]/g;
  for (const t of m[2].matchAll(re)) preds.push(t[1] ? `not(${one(t[1])})` : one(t[0]));
  return `${m[1] || '*'}${preds.map((p) => `[${p}]`).join('')}`;
}

// ------------------------------------------------------------------ Playwright

/** Java enum constant and C# enum member for an ARIA role. */
function ariaRole(role, language) {
  if (language === 'Java') return `AriaRole.${role.toUpperCase()}`;
  if (language === 'C#') return `AriaRole.${role.charAt(0).toUpperCase()}${role.slice(1)}`;
  return null;
}

/**
 * Render one Playwright call on a receiver. `recv` is 'Page', 'FrameLocator' or 'Locator' (Java needs the options
 * class of the receiver type).
 */
function pwCall(step, language, recv) {
  const L = (s) => stringLiteral(s, language);
  const py = language === 'Python';
  const java = language === 'Java';
  const cs = language === 'C#';
  const exactOpt = (cls) => {
    if (py) return ', exact=True';
    if (java) return `, new ${recv}.${cls}().setExact(true)`;
    if (cs) return ', new() { Exact = true }';
    return ', { exact: true }';
  };
  switch (step.kind) {
    case 'frame': return py ? `frame_locator(${L(step.css)})` : cs ? `FrameLocator(${L(step.css)})` : `frameLocator(${L(step.css)})`;
    case 'css': return cs ? `Locator(${L(step.css)})` : `locator(${L(step.css)})`;
    case 'role': {
      if (py) return `get_by_role(${L(step.role)}${step.name ? `, name=${L(step.name)}, exact=True` : ''})`;
      if (java) return `getByRole(${ariaRole(step.role, language)}${step.name ? `, new ${recv}.GetByRoleOptions().setName(${L(step.name)}).setExact(true)` : ''})`;
      if (cs) return `GetByRole(${ariaRole(step.role, language)}${step.name ? `, new() { Name = ${L(step.name)}, Exact = true }` : ''})`;
      return `getByRole(${L(step.role)}${step.name ? `, { name: ${L(step.name)}, exact: true }` : ''})`;
    }
    case 'testid': return py ? `get_by_test_id(${L(step.value)})` : cs ? `GetByTestId(${L(step.value)})` : `getByTestId(${L(step.value)})`;
    case 'label': return `${py ? 'get_by_label' : cs ? 'GetByLabel' : 'getByLabel'}(${L(step.value)}${exactOpt('GetByLabelOptions')})`;
    case 'placeholder': return `${py ? 'get_by_placeholder' : cs ? 'GetByPlaceholder' : 'getByPlaceholder'}(${L(step.value)}${exactOpt('GetByPlaceholderOptions')})`;
    case 'title': return `${py ? 'get_by_title' : cs ? 'GetByTitle' : 'getByTitle'}(${L(step.value)}${exactOpt('GetByTitleOptions')})`;
    case 'text': return `${py ? 'get_by_text' : cs ? 'GetByText' : 'getByText'}(${L(step.value)}${exactOpt('GetByTextOptions')})`;
    case 'filter': {
      const has = step.has;
      const vis = step.visible;
      if (py) return `filter(${[has ? `has=${has}` : '', vis ? 'visible=True' : ''].filter(Boolean).join(', ')})`;
      if (java) return `filter(new Locator.FilterOptions()${has ? `.setHas(${has})` : ''}${vis ? '.setVisible(true)' : ''})`;
      if (cs) return `Filter(new() { ${[has ? `Has = ${has}` : '', vis ? 'Visible = true' : ''].filter(Boolean).join(', ')} })`;
      return `filter({ ${[has ? `has: ${has}` : '', vis ? 'visible: true' : ''].filter(Boolean).join(', ')} })`;
    }
    default: throw new Error(`Unknown step ${step.kind}`);
  }
}

/** Render a chain of steps from a base expression and receiver type. */
function pwChain(base, recv, steps, language) {
  let code = base;
  let r = recv;
  for (const s of steps) {
    code += `.${pwCall(s, language, r)}`;
    r = s.kind === 'frame' ? 'FrameLocator' : 'Locator';
  }
  return { code, recv: r };
}

/** The steps that locate the element itself, inside its scope. */
function pwTargetSteps(c, target) {
  switch (c.strategy) {
    case 'role': return [{ kind: 'role', role: c.role, name: c.name }];
    case 'testid': return c.attr === 'data-testid' ? [{ kind: 'testid', value: c.value }] : [{ kind: 'css', css: c.css }];
    case 'label': return [{ kind: 'label', value: c.value }];
    case 'placeholder': return [{ kind: 'placeholder', value: c.value }];
    case 'title': return [{ kind: 'title', value: c.value }];
    case 'text': return [{ kind: 'text', value: c.value }];
    case 'sfField':
    case 'attr': {
      if (c.strategy === 'attr' && !c.ancestor) return [{ kind: 'css', css: c.css }];
      const innerTag = c.innerTag || (target && target.tag) || '';
      const inner = c.inner && c.inner !== innerTag ? { kind: 'role', role: c.inner } : { kind: 'css', css: innerTag || '*' };
      return [{ kind: 'css', css: c.css }, inner];
    }
    default: return [{ kind: 'css', css: c.css || c.value }];
  }
}

/**
 * The filter that names a scope container: an aria-label on it, or its heading or labelling text inside it.
 * Playwright refuses frame locators inside `has`, so the inner locator always starts from the page.
 */
function pwScope(scope, base, recv, language) {
  if (!scope.name) return [{ kind: 'css', css: scope.selector }, { kind: 'filter', visible: true }];
  if (scope.nameFrom === 'aria-label') {
    return [{ kind: 'css', css: `${scope.selector}[aria-label="${cssAttr(scope.name)}"]` }, { kind: 'filter', visible: true }];
  }
  const nameStep = scope.nameFrom === 'heading' ? { kind: 'role', role: 'heading', name: scope.name } : { kind: 'text', value: scope.name };
  const has = pwChain(base, recv, [nameStep], language).code;
  return [{ kind: 'css', css: scope.selector }, { kind: 'filter', has, visible: true }];
}

function playwrightHint(event, c, language, out) {
  const t = event.target;
  const base = language === 'C#' ? 'Page' : 'page';
  const frames = (event.framePath || []).map((f) => ({ kind: 'frame', css: f.selector }));
  const prefix = pwChain(base, 'Page', frames, language);
  const steps = [];
  if (c.scope) {
    steps.push(...pwScope(c.scope, base, 'Page', language));
    out.notes.push(`Scoped to the ${c.scope.selector} "${c.scope.name}" (decision 7: scope first, then match; ${c.unscopedCount || 'several'} matches on the whole page).`);
  }
  steps.push(...pwTargetSteps(c, t));
  if (out.visibleOnly) steps.push({ kind: 'filter', visible: true });
  out.code = pwChain(prefix.code, prefix.recv, steps, language).code;
  const open = ((t && t.shadowPath) || []).filter((s) => !s.closed);
  if (open.length) out.notes.push(`Inside open shadow root(s) of ${open.map((s) => s.tag).join(' > ')}: Playwright locators pierce open shadow roots.`);
}

// ------------------------------------------------------------------ Selenium

/** A `By` value: {kind:'css'|'xpath', value}. */
function seleniumBy(c, target, inShadow, dq) {
  const tag = (target && target.tag) || '*';
  switch (c.strategy) {
    case 'testid':
    case 'id':
    case 'name':
    case 'placeholder':
    case 'title':
      return c.css ? { kind: 'css', value: c.css } : null;
    case 'attr':
      return { kind: 'css', value: c.ancestor ? `${c.css} ${tag}` : c.css };
    case 'sfField':
      return { kind: 'css', value: `${c.css} ${c.innerTag || tag}` };
    case 'text':
      return inShadow ? null : { kind: 'xpath', value: `//${c.tag || tag}[normalize-space(.)=${xpathLiteral(c.value, dq)}]` };
    case 'role': {
      // Selenium has no role locator. Exact text (light DOM) or the aria-label attribute stand in for the name.
      if (target && target.ariaLabel && target.ariaLabel === c.name) return { kind: 'css', value: `${tag}[aria-label="${cssAttr(c.name)}"]` };
      if (!inShadow && target && target.text === c.name && tag !== '*') return { kind: 'xpath', value: `//${tag}[normalize-space(.)=${xpathLiteral(c.name, dq)}]` };
      return null;
    }
    case 'css':
      return { kind: 'css', value: c.value };
    default:
      return null; // label: the visible label text includes the required marker, so it is not a reliable XPath handle
  }
}

function byCode(by, language) {
  const L = (s) => stringLiteral(s, language);
  if (language === 'Python') return `(By.${by.kind === 'css' ? 'CSS_SELECTOR' : 'XPATH'}, ${L(by.value)})`;
  if (language === 'JavaScript') return `By.${by.kind === 'css' ? 'css' : 'xpath'}(${L(by.value)})`;
  if (language === 'C#') return `By.${by.kind === 'css' ? 'CssSelector' : 'XPath'}(${L(by.value)})`;
  return `By.${by.kind === 'css' ? 'cssSelector' : 'xpath'}(${L(by.value)})`;
}

/** Helper calls as the reference scripts name them: Java/JS camelCase, Python snake_case, C# PascalCase. */
function helperCall(name, args, language) {
  const n = language === 'Python' ? name.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`) : language === 'C#' ? name.charAt(0).toUpperCase() + name.slice(1) : name;
  const call = `${n}(${args.join(', ')})`;
  return language === 'JavaScript' ? `await ${call}` : call;
}

function seleniumContext(hosts, language) {
  if (!hosts.length) return 'driver';
  return helperCall('shadowPath', ['driver', ...hosts.map((h) => stringLiteral(h, language))], language);
}

/** Selenium scope container `By`, filtered by its name, or null when it cannot be expressed. */
function seleniumScope(scope, inShadow, dq) {
  if (!scope.name) return { kind: 'css', value: scope.selector };
  if (scope.nameFrom === 'aria-label') return { kind: 'css', value: `${scope.selector}[aria-label="${cssAttr(scope.name)}"]` };
  const step = cssToXPath(scope.selector, dq);
  if (!step || inShadow) return null;
  return { kind: 'xpath', value: `//${step}[.//*[normalize-space(.)=${xpathLiteral(scope.name, dq)}]]` };
}

function seleniumHint(event, candidates, language, out) {
  const t = event.target;
  const hosts = ((t && t.shadowPath) || []).map((s) => s.host);
  const inShadow = hosts.length > 0;
  const dq = JS_LANGS.has(language);
  const ranked = locators.rankFor(candidates, 'selenium', { inShadow });
  let chosen = null;
  for (const c of ranked) {
    const by = seleniumBy(c, t, inShadow, dq);
    if (!by) continue;
    let scopeBy = null;
    if (c.scope) {
      scopeBy = seleniumScope(c.scope, inShadow, dq);
      if (!scopeBy) continue;
    }
    chosen = { c, by, scopeBy };
    break;
  }
  if (!chosen) return null;
  const { c, by, scopeBy } = chosen;
  const ctx = seleniumContext(hosts, language);
  let code;
  if (scopeBy) {
    const container = helperCall('visibleUnique', [ctx, byCode(scopeBy, language)], language);
    const inner = by.kind === 'xpath' ? { kind: 'xpath', value: `.${by.value}` } : by;
    code = helperCall('visibleUnique', [container, byCode(inner, language)], language);
    out.notes.push(`Scoped to the ${c.scope.selector} "${c.scope.name}" (decision 7: scope first, then match).`);
  } else {
    code = helperCall('visibleUnique', [ctx, byCode(by, language)], language);
  }
  out.code = code;
  if (by.kind === 'xpath') out.notes.push('Exact text through normalize-space(.)= (light DOM only; never contains()).');
  if (inShadow) out.notes.push(`Shadow roots crossed one host at a time: ${hosts.join(' > ')}.`);
  for (const f of event.framePath || []) {
    const fctx = seleniumContext((f.shadowPath || []).map((s) => s.host), language);
    const frameEl = helperCall('visibleUnique', [fctx, byCode({ kind: 'css', value: f.selector }, language)], language);
    if (language === 'Python') out.setup.push(`driver.switch_to.frame(${frameEl})`);
    else if (language === 'C#') out.setup.push(`driver.SwitchTo().Frame(${frameEl});`);
    else if (language === 'JavaScript') out.setup.push(`await driver.switchTo().frame(${frameEl});`);
    else out.setup.push(`driver.switchTo().frame(${frameEl});`);
  }
  return c;
}

// ------------------------------------------------------------------ public

/** How a checkbox-like control's state must be read (decision 7, check 5), per framework and language. */
export function checkStateHint(checkState, framework, language) {
  if (!checkState) return '';
  if (checkState === 'checked') {
    if (framework === 'selenium') return language === 'Python' ? 'is_selected()' : language === 'C#' ? 'Selected' : 'isSelected()';
    return language === 'Python' ? 'is_checked()' : language === 'C#' ? 'IsCheckedAsync()' : 'isChecked()';
  }
  if (checkState === 'aria-checked') {
    if (framework === 'selenium') return language === 'Python' ? 'get_dom_attribute("aria-checked")' : language === 'C#' ? 'GetDomAttribute("aria-checked")' : 'getDomAttribute("aria-checked")';
    return `the aria-checked attribute (isChecked() does not apply to this control)`;
  }
  return 'unknown: the control has no checked state or aria-checked; find how the page shows it and add a TODO';
}

/**
 * AUTO-06 Locator hint for one recorded event.
 * @param {any} event a recorded event with `target` (REC-03) and `framePath` (REC-02)
 * @param {'playwright'|'selenium'} framework
 * @param {string} language one of FRAMEWORKS[framework].languages
 * @returns {null | {framework:string, language:string, strategy:string, candidate:object|null, code:string,
 *   setup:string[], unique:boolean, visibleOnly:boolean, checkState:string, notes:string[], gaps:string[]}}
 */
export function locatorHint(event, framework, language) {
  const fw = FRAMEWORKS[framework];
  if (!fw || !fw.languages.includes(language)) throw new Error(`Unsupported framework and language: ${framework} ${language}`);
  const t = event && event.target;
  if (!t) return null;
  const out = {
    framework, language, strategy: '', candidate: null, code: '', setup: [], unique: true, visibleOnly: false,
    checkState: checkStateHint(t.checkState, framework, language), notes: [], gaps: [],
  };
  const closed = (t.shadowPath || []).filter((s) => s.closed);
  if (closed.length) {
    out.unique = false;
    out.gaps.push(`The element is inside a closed shadow root (${closed.map((s) => s.tag).join(' > ')}). ${fw.label} cannot reach it.`);
    return out;
  }
  if ((event.framePath || []).some((f) => f.unresolved)) {
    out.gaps.push('The frame that holds this element could not be identified during recording.');
  }
  const candidates = t.candidates || [];
  if (!candidates.length) {
    out.unique = false;
    // SEC-02 decision 124: a masked option keeps no locator, because each one would hold the chosen value.
    out.gaps.push(t.masked
      ? 'The chosen option is masked (SEC-02), so no locator was kept for it: every locator of the option would contain its value. Choose the option from test data and add its locator by hand.'
      : 'No locator was recorded for this element.');
    return out;
  }
  let c;
  if (framework === 'playwright') {
    c = candidates[0];
    out.visibleOnly = c.totalCount != null && c.totalCount > c.matchCount;
    playwrightHint(event, c, language, out);
  } else {
    c = seleniumHint(event, candidates, language, out);
    if (!c) {
      out.unique = false;
      // Owner decision 18: a field known only by its label stays a gap. No structural label-to-input XPath is made up.
      const label = candidates.find((x) => x.strategy === 'label');
      out.gaps.push(label
        ? `Field associated with label "${label.value}" could not be uniquely identified for Selenium: its label is the only recorded locator. Find a stable attribute on the field (name, id or a data-target-selection-name container) and add the locator by hand.`
        : 'None of the recorded locators can be expressed in Selenium for this element.');
      return out;
    }
  }
  out.candidate = c;
  out.strategy = c.strategy;
  if (c.matchCount !== 1) {
    out.unique = false;
    out.gaps.push(`The best recorded locator matches ${c.matchCount} elements, so it is not unique. Add a scope or a better locator.`);
  }
  if (framework === 'playwright' && out.visibleOnly) out.notes.push(`Visible only: ${c.totalCount - c.matchCount} hidden ${c.totalCount - c.matchCount === 1 ? 'copy also matches' : 'copies also match'} (never .first()).`);
  if (c.strategy === 'css') out.notes.push('Structural CSS: last resort, no stable attribute, role or text was unique. State the reason in a comment.');
  return out;
}
