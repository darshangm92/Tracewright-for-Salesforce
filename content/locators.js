// REC-03 element descriptor and REC-04 Lightning-aware locator ranking.
// Dual script: no import/export. Pure helpers run in Node tests; DOM helpers run in the content script.
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  /**
   * REC-04 scores, in the owner's order of preference (SPEC section 17, decision 7; supersedes the REC-04 numbers):
   * 1. role + exact accessible name; 2. stable attributes the app sets (test ids, Salesforce field names, stable ids,
   * name, CPQ attributes such as field/label/tooltip); 3. label, placeholder, title, text; 4. structural CSS.
   * Scoped candidates (inside their nearest meaningful container) score 3 less than the unscoped strategy.
   */
  const SCORES = {
    role: 95, testid: 90, sfField: 88, id: 86, name: 85, attr: 84, label: 75, placeholder: 70, title: 65, text: 60, cssPath: 20,
  };
  const SCOPE_PENALTY = 3;
  const TEXT_STRATEGIES = new Set(['role', 'label', 'placeholder', 'title', 'text']);
  const ATTRIBUTE_STRATEGIES = new Set(['testid', 'id', 'name', 'attr', 'sfField']);
  const TEXT_MAX = 80;

  // ---------------------------------------------------------------- pure helpers

  /** Compile the editable unstable-value regex list (invalid entries are skipped). */
  function compileUnstable(patterns) {
    const out = [];
    for (const p of patterns || []) {
      try { out.push(new RegExp(p, 'i')); } catch { /* invalid user pattern: skipped, reported in Settings */ }
    }
    return out;
  }

  /** REC-04 Does a value match one of the unstable patterns? */
  function isUnstableValue(value, compiled) {
    if (value == null || value === '') return false;
    const s = String(value);
    return compiled.some((re) => re.test(s));
  }

  /** REC-04 Attributes starting with lwc-, data-aura-, data-lwc are ignored entirely. */
  function isIgnoredAttribute(name, prefixes) {
    const n = String(name).toLowerCase();
    return (prefixes || []).some((p) => n.startsWith(p));
  }

  /** Collapse whitespace and cut to 80 characters. */
  function cleanText(s, max) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    const m = max || TEXT_MAX;
    return t.length > m ? t.slice(0, m) : t;
  }

  /** Implicit ARIA role for common elements (simplified). */
  function implicitRole(tag, attrs) {
    const t = String(tag).toLowerCase();
    const a = attrs || {};
    switch (t) {
      case 'button': return 'button';
      case 'a': return a.href != null ? 'link' : '';
      case 'select': return a.multiple != null || Number(a.size) > 1 ? 'listbox' : 'combobox';
      case 'textarea': return 'textbox';
      case 'option': return 'option';
      case 'img': return a.alt === '' ? 'presentation' : 'img';
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return 'heading';
      case 'nav': return 'navigation';
      case 'dialog': return 'dialog';
      case 'table': return 'table';
      case 'tr': return 'row';
      case 'td': return 'cell';
      case 'th': return 'columnheader';
      case 'ul': case 'ol': return 'list';
      case 'li': return 'listitem';
      case 'form': return 'form';
      case 'input': {
        const type = String(a.type || 'text').toLowerCase();
        if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'range') return 'slider';
        if (type === 'number') return 'spinbutton';
        if (type === 'search') return a.list != null ? 'combobox' : 'searchbox';
        if (['text', 'email', 'tel', 'url', 'password', ''].includes(type)) return a.list != null ? 'combobox' : 'textbox';
        return '';
      }
      default: return '';
    }
  }

  /**
   * REC-04 Filter and rank candidates.
   * Candidates unique among VISIBLE elements (matchCount 1) come first, by score; non-unique ones follow, by score.
   * Owner decision 7: a candidate that is not unique loses, whatever its kind.
   * Candidates whose `value` is unstable are dropped (attribute-based strategies only).
   */
  function rankCandidates(candidates, compiled) {
    const kept = candidates.filter((c) => {
      if (!c) return false;
      if (c.checkStable && isUnstableValue(c.value, compiled)) return false;
      return true;
    });
    kept.sort((a, b) => {
      const ua = a.matchCount === 1 ? 0 : 1;
      const ub = b.matchCount === 1 ? 0 : 1;
      if (ua !== ub) return ua - ub;
      return b.score - a.score;
    });
    // De-duplicate identical strategy+value+name.
    const seen = new Set();
    return kept.filter((c) => {
      const k = c.strategy + '|' + c.value + '|' + (c.name || '') + '|' + (c.scope ? c.scope.selector + '|' + c.scope.name : '');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).map((c) => {
      const { checkStable, ...rest } = c;
      return rest;
    });
  }

  /** True when the top candidate is text based (used for the non-English UI warning). */
  function isTextBased(candidate) {
    return !!candidate && TEXT_STRATEGIES.has(candidate.strategy);
  }

  /**
   * REC-04 / owner decision 7: candidate order for a target framework. Uniqueness always comes first.
   * playwright: the stored order (role + exact name, stable attribute, text, structural CSS).
   * selenium: stable attribute or id by CSS (the only selector type that works inside shadow roots), then exact text
   * (XPath normalize-space, light DOM only), then role/title/aria-label/placeholder attributes by CSS, then structural CSS.
   * @param {object[]} candidates ranked candidates from a recording
   * @param {'playwright'|'selenium'} framework
   * @param {{inShadow?: boolean}} [opts] inShadow: the element is inside a shadow root
   */
  function rankFor(candidates, framework, opts) {
    const list = (candidates || []).slice();
    if (framework !== 'selenium') return list;
    const inShadow = !!(opts && opts.inShadow);
    const group = (c) => {
      if (ATTRIBUTE_STRATEGIES.has(c.strategy)) return 1;
      if (c.strategy === 'text' || (c.strategy === 'role' && ['button', 'link', 'tab', 'menuitem', 'option'].includes(c.role))) return inShadow ? 3 : 2;
      if (c.strategy === 'css') return 4;
      return 3;
    };
    return list.sort((a, b) => {
      const ua = a.matchCount === 1 ? 0 : 1;
      const ub = b.matchCount === 1 ? 0 : 1;
      if (ua !== ub) return ua - ub;
      const g = group(a) - group(b);
      if (g) return g;
      return b.score - a.score;
    });
  }

  /** CSS attribute value escape for use inside double quotes. */
  function cssAttr(v) {
    return String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ');
  }

  /** CSS identifier escape (subset of CSS.escape that also works in Node). */
  function cssIdent(v) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(v);
    return String(v).replace(/^(\d)/, '\\3$1 ').replace(/[^a-zA-Z0-9_\u00a0-\uffff-]/g, (ch) => '\\' + ch);
  }

  // ---------------------------------------------------------------- DOM helpers (content script only)

  const openOrClosed = (el) => {
    if (!el) return null;
    if (el.shadowRoot) return el.shadowRoot;
    try {
      if (typeof chrome !== 'undefined' && chrome.dom && chrome.dom.openOrClosedShadowRoot) {
        return chrome.dom.openOrClosedShadowRoot(el) || null;
      }
    } catch { /* not a host */ }
    return null;
  };

  function attrMap(el) {
    const out = {};
    for (const a of el.attributes || []) out[a.name] = a.value;
    return out;
  }

  function roleOf(el) {
    const explicit = (el.getAttribute('role') || '').trim().split(/\s+/)[0];
    if (explicit) return explicit;
    return implicitRole(el.tagName, attrMap(el));
  }

  function isFormControl(el) {
    const t = el.tagName.toLowerCase();
    if (t === 'input') return !['hidden', 'button', 'submit', 'reset', 'image'].includes((el.type || '').toLowerCase());
    return t === 'select' || t === 'textarea' || ['combobox', 'textbox', 'checkbox', 'radio', 'searchbox', 'spinbutton', 'switch', 'slider'].includes(el.getAttribute('role') || '');
  }

  function byIdInRoot(rootNode, id) {
    if (!id) return null;
    if (rootNode.getElementById) return rootNode.getElementById(id);
    try { return rootNode.querySelector('#' + cssIdent(id)); } catch { return null; }
  }

  /** Labels on required fields start with a "*" marker (abbr.slds-required); it is not part of the name. */
  function stripRequired(s) {
    return String(s || '').replace(/^\*\s*/, '');
  }

  /** Visible label text for a form control: <label for>, wrapping label, aria-labelledby. */
  function labelText(el) {
    return stripRequired(rawLabelText(el, false));
  }

  /**
   * SEC-02 decision 124 The label of a control without the control's own text. A picklist button inside its label, or
   * named by its label and itself (aria-labelledby="label button"), would otherwise carry its chosen value in the label.
   * The text is left out before it is cut to 80 characters, so no part of the value can remain.
   */
  function labelWithoutOwnText(el) {
    return stripRequired(rawLabelText(el, true));
  }

  /** The text of a node, without the text inside `skip` when `skip` is the node or inside it. */
  function textWithout(node, skip) {
    if (!skip) return node.textContent;
    if (node === skip) return '';
    if (!node.contains(skip)) return node.textContent;
    let s = '';
    const w = (node.ownerDocument || document).createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) if (!skip.contains(t)) s += t.data;
    return s;
  }

  function rawLabelText(el, withoutOwn) {
    const r = el.getRootNode();
    const text = (n) => (withoutOwn ? textWithout(n, el) : n.textContent);
    const ids = (el.getAttribute('aria-labelledby') || '').trim();
    if (ids) {
      const t = ids.split(/\s+/).map((id) => { const n = byIdInRoot(r, id); return n ? text(n) : ''; }).join(' ');
      if (cleanText(t)) return cleanText(t);
    }
    if (el.id) {
      try {
        const l = r.querySelector('label[for="' + cssAttr(el.id) + '"]');
        if (l) return cleanText(text(l));
      } catch { /* ignore */ }
    }
    const wrap = el.closest && el.closest('label');
    if (wrap) return cleanText(text(wrap));
    return '';
  }

  /** AUTO-08 / REC-03 simplified accessible name. */
  function accessibleName(el) {
    return stripRequired(rawAccessibleName(el, false));
  }

  /** SEC-02 decision 124 The accessible name of a form control without its own text (see labelWithoutOwnText). */
  function nameWithoutOwnText(el) {
    return stripRequired(rawAccessibleName(el, true));
  }

  function rawAccessibleName(el, withoutOwn) {
    const r = el.getRootNode();
    const ids = (el.getAttribute('aria-labelledby') || '').trim();
    if (ids) {
      const t = ids.split(/\s+/).map((id) => { const n = byIdInRoot(r, id); return n ? (withoutOwn ? textWithout(n, el) : n.textContent) : ''; }).join(' ');
      if (cleanText(t)) return cleanText(t);
    }
    const al = el.getAttribute('aria-label');
    if (al && al.trim()) return cleanText(al);
    if (isFormControl(el)) {
      const l = withoutOwn ? labelWithoutOwnText(el) : labelText(el);
      if (l) return l;
    }
    // A control without a label: its own text is all it has, and none of it may be used.
    if (withoutOwn && isFormControl(el)) {
      const title = el.getAttribute('title');
      return cleanText(title || el.getAttribute('placeholder') || '');
    }
    const tag = el.tagName.toLowerCase();
    if (tag === 'img') return cleanText(el.getAttribute('alt') || '');
    if (tag === 'input' && ['button', 'submit', 'reset'].includes((el.type || '').toLowerCase())) return cleanText(el.value);
    const role = roleOf(el);
    if (['button', 'link', 'tab', 'menuitem', 'option', 'heading', 'cell', 'columnheader', 'checkbox', 'radio', 'treeitem', 'listitem', ''].includes(role) || !isFormControl(el)) {
      const t = cleanText(el.innerText != null ? el.innerText : el.textContent);
      if (t) return t;
    }
    const title = el.getAttribute('title');
    if (title) return cleanText(title);
    if (isFormControl(el)) return cleanText(el.getAttribute('placeholder') || '');
    return '';
  }

  /**
   * Visible like Playwright's actionability check: rendered with a box, not visibility:hidden. Opacity is ignored.
   * Hidden copies (CPQ's mobile screens, Lightning's #auraError dialog) are not counted as matches.
   */
  function isVisible(el) {
    if (el.checkVisibility) return el.checkVisibility({ checkVisibilityCSS: true });
    const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
    return r.width > 0 && r.height > 0;
  }

  /** Count matches of a predicate over a NodeList: {visible, total}. */
  function tally(list, pred) {
    let visible = 0;
    let total = 0;
    for (const e of list) {
      if (pred && !pred(e)) continue;
      total++;
      if (isVisible(e)) visible++;
    }
    return { visible, total };
  }

  function safeQuery(rootNode, css) {
    try { return rootNode.querySelectorAll(css); } catch { return []; }
  }

  function countCss(rootNode, css) {
    return tally(safeQuery(rootNode, css));
  }

  const ROLE_SELECTORS = {
    button: 'button,input[type=button],input[type=submit],input[type=reset],input[type=image],[role=button]',
    link: 'a[href],[role=link]',
    textbox: 'input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=url],input[type=password],textarea,[role=textbox]',
    checkbox: 'input[type=checkbox],[role=checkbox]',
    radio: 'input[type=radio],[role=radio]',
    combobox: 'select:not([multiple]),input[list],[role=combobox]',
    option: 'option,[role=option]',
    tab: '[role=tab]',
    menuitem: '[role=menuitem]',
    heading: 'h1,h2,h3,h4,h5,h6,[role=heading]',
    searchbox: 'input[type=search],[role=searchbox]',
    spinbutton: 'input[type=number],[role=spinbutton]',
  };

  /** Role + EXACT accessible name (owner decision 7: exact: true is not optional). */
  function countRoleName(rootNode, role, name) {
    const sel = ROLE_SELECTORS[role] || '[role="' + cssAttr(role) + '"]';
    return tally(safeQuery(rootNode, sel), (e) => roleOf(e) === role && accessibleName(e) === name);
  }

  function countLabel(rootNode, label) {
    return tally(safeQuery(rootNode, 'input,select,textarea,[role=combobox],[role=textbox],[role=checkbox],[role=radio],[role=switch]'),
      (e) => isFormControl(e) && labelText(e) === label);
  }

  function countText(rootNode, tag, text) {
    return tally(safeQuery(rootNode, tag), (e) => cleanText(e.innerText != null ? e.innerText : e.textContent) === text);
  }

  /** REC-04 CSS path inside the element's root. Stable ancestor ids end the path; unstable ids are skipped. */
  function cssPath(el, compiled) {
    const parts = [];
    let node = el;
    const r = el.getRootNode();
    while (node && node.nodeType === 1 && node !== r) {
      const tag = node.tagName.toLowerCase();
      if (node.id && !isUnstableValue(node.id, compiled)) {
        parts.unshift('#' + cssIdent(node.id));
        break;
      }
      const parent = node.parentElement || null;
      if (!parent) { parts.unshift(tag); break; }
      let idx = 1;
      let same = 0;
      for (const sib of parent.children) {
        if (sib.tagName === node.tagName) {
          same++;
          if (sib === node) idx = same;
        }
      }
      parts.unshift(same > 1 ? `${tag}:nth-of-type(${idx})` : tag);
      node = parent;
    }
    return parts.join(' > ');
  }

  /** Nearest ancestor (crossing shadow boundaries) matching a selector. */
  function closestDeep(el, selector) {
    let node = el;
    while (node) {
      const found = node.closest ? node.closest(selector) : null;
      if (found) return found;
      const r = node.getRootNode && node.getRootNode();
      node = r && r.host ? r.host : null;
    }
    return null;
  }

  /** REC-03 up to 3 nearest custom element host tags (lightning-*, c-*, sb-*...). */
  function customAncestors(el, prefixes) {
    const out = [];
    let node = el;
    while (node && out.length < 3) {
      if (node.nodeType === 1) {
        const tag = node.tagName.toLowerCase();
        if (tag.includes('-') && prefixes.some((p) => tag.startsWith(p)) && !out.includes(tag)) out.push(tag);
      }
      if (node.parentElement) node = node.parentElement;
      else {
        const r = node.getRootNode && node.getRootNode();
        node = r && r.host ? r.host : null;
      }
    }
    return out;
  }

  /** REC-02 shadow path from outermost host to innermost. Each hop is a CSS selector (Selenium crosses one host at a time). */
  function shadowPath(el, compiled) {
    const path = [];
    let r = el.getRootNode();
    while (r && r.host) {
      const host = r.host;
      const closed = !host.shadowRoot;
      const hostRoot = host.getRootNode();
      const sel = host.id && !isUnstableValue(host.id, compiled)
        ? `${host.tagName.toLowerCase()}#${cssIdent(host.id)}`
        : cssPath(host, compiled);
      const cnt = countCss(hostRoot, sel);
      path.unshift({ host: sel, tag: host.tagName.toLowerCase(), closed, matchCount: cnt.visible, totalCount: cnt.total });
      r = hostRoot;
    }
    return path;
  }

  /** Name of a scope container: aria-label, aria-labelledby, or its first heading (Lightning cards, modals). */
  function containerName(c) {
    const al = c.getAttribute('aria-label');
    if (al && al.trim()) return { name: cleanText(al), from: 'aria-label' };
    const ids = (c.getAttribute('aria-labelledby') || '').trim();
    if (ids) {
      const r = c.getRootNode();
      const t = cleanText(ids.split(/\s+/).map((id) => { const n = byIdInRoot(r, id); return n ? n.textContent : ''; }).join(' '));
      if (t) return { name: stripRequired(t), from: 'aria-labelledby' };
    }
    let hd = null;
    try { hd = c.querySelector('h1,h2,h3,h4,h5,h6,[role=heading],.slds-card__header-title,legend'); } catch { hd = null; }
    if (hd) {
      const t = cleanText(hd.innerText != null ? hd.innerText : hd.textContent);
      if (t) return { name: stripRequired(t), from: 'heading' };
    }
    return { name: '', from: '' };
  }

  /** Recount a candidate inside a container. */
  function recount(node, c) {
    switch (c.strategy) {
      case 'role': return countRoleName(node, c.role, c.name);
      case 'label': return countLabel(node, c.value);
      case 'text': return countText(node, c.tag, c.value);
      default: return c.css ? countCss(node, c.css) : { visible: 0, total: 0 };
    }
  }

  /**
   * Owner decision 7, "scope first, then match": when a candidate is not unique on the page, find the nearest
   * meaningful container (modal, actions ribbon, card, CPQ field container...) that is itself unique among visible
   * containers, and record the candidate scoped to it if it is unique there.
   */
  function scopedCandidates(el, cands, ctx, selfVisible) {
    const sels = ctx.cfg.scopeContainers || [];
    const inner = cands.filter((c) => c.matchCount !== 1 && !c.ancestor && c.strategy !== 'css');
    if (!inner.length || !sels.length) return [];
    const r = el.getRootNode();
    for (let node = el.parentElement; node; node = node.parentElement) {
      const sel = sels.find((s) => { try { return node.matches(s); } catch { return false; } });
      if (!sel) continue;
      const id = containerName(node);
      const peers = tally(safeQuery(r, sel), (p) => containerName(p).name === id.name);
      if (peers.visible !== 1) continue;
      const out = [];
      for (const c of inner) {
        const cnt = recount(node, c);
        const n = selfVisible ? cnt.visible : cnt.total;
        if (n === 1) {
          out.push({
            ...c,
            scope: { selector: sel, name: id.name, nameFrom: id.from },
            matchCount: 1,
            totalCount: cnt.total,
            unscopedCount: c.matchCount,
            score: c.score - SCOPE_PENALTY,
          });
        }
      }
      if (out.length) return out;
    }
    return [];
  }

  /** "Is it a real control?" How a checkbox-like element's state must be read. */
  function checkStateOf(el, role) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && ['checkbox', 'radio'].includes((el.type || '').toLowerCase())) return 'checked';
    if (el.hasAttribute('aria-checked')) return 'aria-checked';
    if (['checkbox', 'switch', 'radio', 'menuitemcheckbox', 'menuitemradio'].includes(role)) return 'unknown';
    return '';
  }

  /**
   * REC-04 Build all locator candidates for an element, evaluated within its own root.
   * matchCount counts VISIBLE matches (totalCount counts all), unless the element itself is hidden.
   * @param {Element} el
   * @param {{unstable: RegExp[], cfg: object}} ctx
   */
  function buildCandidates(el, ctx) {
    const cfg = ctx.cfg;
    const compiled = ctx.unstable;
    const r = el.getRootNode();
    const tag = el.tagName.toLowerCase();
    const selfVisible = isVisible(el);
    const pick = (cnt) => ({ matchCount: selfVisible ? cnt.visible : cnt.total, totalCount: cnt.total });
    const c = [];

    const role = roleOf(el);
    const name = accessibleName(el);
    if (role && name) {
      c.push({ strategy: 'role', role, name, value: role, exact: true, score: SCORES.role, ...pick(countRoleName(r, role, name)) });
    }

    for (const attr of cfg.testAttributes) {
      const v = el.getAttribute(attr);
      if (v) {
        const css = `[${attr}="${cssAttr(v)}"]`;
        c.push({ strategy: 'testid', attr, value: v, css, score: SCORES.testid, checkStable: true, ...pick(countCss(r, css)) });
      }
    }

    const tsnAttr = cfg.selectionNameAttr;
    const tsnEl = closestDeep(el, `[${tsnAttr}]`);
    if (tsnEl) {
      const tsn = tsnEl.getAttribute(tsnAttr);
      const css = `[${tsnAttr}="${cssAttr(tsn)}"]`;
      c.push({
        strategy: 'sfField', value: tsn, inner: role || tag, innerTag: tag, css, score: SCORES.sfField, checkStable: true,
        ...pick(countCss(tsnEl.getRootNode(), css)),
      });
    }

    if (el.id) {
      const css = '#' + cssIdent(el.id);
      c.push({ strategy: 'id', value: el.id, css, score: SCORES.id, checkStable: true, ...pick(countCss(r, css)) });
    }

    const nm = el.getAttribute('name');
    if (nm && !isIgnoredAttribute('name', cfg.ignoredAttributePrefixes)) {
      const css = `${tag}[name="${cssAttr(nm)}"]`;
      c.push({ strategy: 'name', value: nm, css, score: SCORES.name, checkStable: true, ...pick(countCss(r, css)) });
    }

    // Stable attributes the app itself sets (CPQ: field="SBQQ__Quantity__c", label, tooltip), on the element...
    for (const attr of cfg.stableAttributes || []) {
      if (isIgnoredAttribute(attr, cfg.ignoredAttributePrefixes)) continue;
      const v = el.getAttribute(attr);
      if (!v) continue;
      const css = `${tag}[${attr}="${cssAttr(v)}"]`;
      c.push({ strategy: 'attr', attr, value: v, css, score: SCORES.attr, checkStable: true, ...pick(countCss(r, css)) });
    }
    // ...or on the nearest ancestor (a Quote Line Editor cell holds the field API name, the input is inside it).
    for (const attr of cfg.stableAncestorAttributes || []) {
      if (el.hasAttribute(attr)) continue;
      const anc = el.parentElement && el.parentElement.closest(`[${attr}]`);
      if (!anc) continue;
      const v = anc.getAttribute(attr);
      const css = `[${attr}="${cssAttr(v)}"]`;
      c.push({ strategy: 'attr', attr, value: v, css, ancestor: true, inner: role || tag, score: SCORES.attr - 1, checkStable: true, ...pick(countCss(r, css)) });
    }

    if (isFormControl(el)) {
      const lab = labelText(el);
      if (lab) c.push({ strategy: 'label', value: lab, exact: true, score: SCORES.label, ...pick(countLabel(r, lab)) });
    }

    const ph = el.getAttribute('placeholder');
    if (ph) {
      const css = `[placeholder="${cssAttr(ph)}"]`;
      c.push({ strategy: 'placeholder', value: cleanText(ph), css, exact: true, score: SCORES.placeholder, ...pick(countCss(r, css)) });
    }

    const title = el.getAttribute('title');
    if (title) {
      const css = `[title="${cssAttr(title)}"]`;
      c.push({ strategy: 'title', value: cleanText(title), css, exact: true, score: SCORES.title, ...pick(countCss(r, css)) });
    }

    if (!isFormControl(el)) {
      const text = cleanText(el.innerText != null ? el.innerText : el.textContent);
      if (text) c.push({ strategy: 'text', value: text, tag, exact: true, score: SCORES.text, ...pick(countText(r, tag, text)) });
    }

    const path = cssPath(el, compiled);
    if (path) c.push({ strategy: 'css', value: path, css: path, score: SCORES.cssPath, fragile: true, ...pick(countCss(r, path)) });

    // Drop unstable values first, so no scoped candidate is built from an unstable one.
    const stable = c.filter((x) => !(x.checkStable && isUnstableValue(x.value, compiled)));
    const bestUnique = stable.filter((x) => x.matchCount === 1).reduce((m, x) => Math.max(m, x.score), 0);
    const scoped = bestUnique >= SCORES.attr ? [] : scopedCandidates(el, stable, ctx, selfVisible);
    return rankCandidates([...stable, ...scoped], compiled);
  }

  /** REC-03 element descriptor. */
  function describe(el, ctx) {
    const cfg = ctx.cfg;
    const compiled = ctx.unstable;
    const tag = el.tagName.toLowerCase();
    const testAttrs = {};
    for (const a of cfg.testAttributes) { const v = el.getAttribute(a); if (v) testAttrs[a] = v; }
    const tsnEl = closestDeep(el, `[${cfg.selectionNameAttr}]`);
    const id = el.id && !isUnstableValue(el.id, compiled) ? el.id : '';
    const name = el.getAttribute('name') || '';
    const role = roleOf(el);
    return {
      tag,
      role,
      accessibleName: accessibleName(el),
      label: isFormControl(el) ? labelText(el) : '',
      ariaLabel: cleanText(el.getAttribute('aria-label') || ''),
      placeholder: cleanText(el.getAttribute('placeholder') || ''),
      title: cleanText(el.getAttribute('title') || ''),
      text: cleanText(el.innerText != null ? el.innerText : el.textContent),
      name: isUnstableValue(name, compiled) ? '' : name,
      id,
      testAttributes: testAttrs,
      selectionName: tsnEl ? tsnEl.getAttribute(cfg.selectionNameAttr) : '',
      customAncestors: customAncestors(el, cfg.customElementPrefixes),
      inputType: tag === 'input' ? (el.type || 'text').toLowerCase() : '',
      checkState: checkStateOf(el, role),
      visible: isVisible(el),
      shadowPath: shadowPath(el, compiled),
      candidates: buildCandidates(el, ctx),
    };
  }

  TW.locators = {
    SCORES, SCOPE_PENALTY, compileUnstable, isUnstableValue, isIgnoredAttribute, cleanText, stripRequired, implicitRole,
    rankCandidates, rankFor, isTextBased, cssAttr, cssIdent,
    // DOM
    openOrClosed, roleOf, accessibleName, labelText, nameWithoutOwnText, labelWithoutOwnText, isFormControl, isVisible, cssPath, closestDeep, shadowPath,
    containerName, buildCandidates, describe,
  };
})(globalThis);
