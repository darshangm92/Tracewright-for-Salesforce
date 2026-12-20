// AUTO-08 Locator verifier (dual script: classic in every frame, and an ES module through shared/dual.js). Resolves a
// structured locator in this frame and its shadow path with the strategies css, xpath, testid, role + name,
// label, placeholder and text; counts total and visible matches; draws numbered outlines in a closed shadow root;
// builds the area snapshot for Fix with AI. Owner decisions 7 and 33: a locator passes only with exactly one
// visible match in the right frame and shadow-root context. Owner decision 112: role names and labels are compared as the
// script's engine compares them (content/accname.js), never with the recorder's human-readable label, which leaves the
// marker of a required field out and so reported a match that a script does not find. Owner decision 129: a match counts as
// visible only when its own box has a width and a height, as in Playwright (`drawn()`); the recorder keeps its own rule.
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});
  const OWN_PREFIX = 'tracewright-';
  const OVERLAY = 'tracewright-verify-overlay';

  // ------------------------------------------------------------ pure helpers (unit-tested)

  /** Plan assumption 9: the test id attributes the testid strategy checks. */
  const TESTID_ATTRS = ['data-testid', 'data-test', 'data-cy', 'data-id'];

  /**
   * AUTO-08 Does a locator's frame path name this frame? Both are lists of iframe selectors from the top document;
   * an empty list is the top frame. An unresolved hop never matches.
   */
  function framePathMatches(locPath, ownPath) {
    const a = (locPath || []).map((f) => String((f && f.selector) || '').trim());
    const b = (ownPath || []).map((f) => (f && f.unresolved ? null : String((f && f.selector) || '').trim()));
    if (a.length !== b.length) return false;
    return a.every((s, i) => b[i] !== null && s === b[i]);
  }

  /**
   * Owner decision 33 The verdict for counts: pass is exactly one visible match. Zero, hidden only and several visible
   * matches fail.
   */
  function classify(total, visible) {
    if (total === 0) return 'none';
    if (visible === 0) return 'hidden';
    if (visible === 1) return 'pass';
    return 'multiple';
  }

  /** The result in words: "0 matches", "1 visible", "3 matches, 1 visible", "2 matches, none visible". */
  function countText(total, visible) {
    if (total === 0) return '0 matches';
    if (total === visible) return visible === 1 ? '1 visible' : `${visible} visible`;
    return `${total} matches, ${visible === 0 ? 'none' : visible} visible`;
  }

  function words(s) {
    return String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  }

  /** Plan assumption 10: how close an element's name, label or text is to the locator's name and intent (0 to 1). */
  function closeness(target, d) {
    const want = new Set(words(target));
    if (!want.size) return 0;
    const have = new Set(words([d.accessibleName, d.label, d.placeholder, d.title, d.text, d.name, d.id, ...Object.values(d.testAttributes || {})].join(' ')));
    let hit = 0;
    for (const w of want) if (have.has(w)) hit++;
    return hit / want.size;
  }

  // ------------------------------------------------------------ DOM

  const L = () => TW.locators;
  const A = () => TW.accname;

  function isOwn(el) {
    return !!el && el.nodeType === 1 && el.tagName.toLowerCase().startsWith(OWN_PREFIX);
  }

  /** A root and every open (or, through the recorder's helper, closed) shadow root below it. */
  function deepRoots(start) {
    const out = [start];
    for (let i = 0; i < out.length; i++) {
      const walker = document.createTreeWalker(out[i], NodeFilter.SHOW_ELEMENT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (isOwn(n)) continue;
        const sr = n.shadowRoot || (n.tagName.includes('-') ? L().openOrClosed(n) : null);
        if (sr) out.push(sr);
      }
    }
    return out;
  }

  function query(rootNode, css) {
    try { return Array.from(rootNode.querySelectorAll(css)); } catch { return null; }
  }

  function cssValue(v) {
    return String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  const ROLE_SELECTORS = {
    button: 'button,input[type=button],input[type=submit],input[type=reset],input[type=image],[role=button]',
    link: 'a[href],[role=link]',
    textbox: 'input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=url],input[type=password],textarea,[role=textbox]',
    checkbox: 'input[type=checkbox],[role=checkbox]',
    radio: 'input[type=radio],[role=radio]',
    combobox: 'select:not([multiple]),input[list],[role=combobox]',
    option: 'option,[role=option]',
    heading: 'h1,h2,h3,h4,h5,h6,[role=heading]',
    searchbox: 'input[type=search],[role=searchbox]',
    spinbutton: 'input[type=number],[role=spinbutton]',
  };

  /**
   * Resolve the shadow path: each hop is a host CSS selector inside the previous root. Closed roots are entered
   * through the recorder's helper where the page allows it; otherwise the context is inaccessible.
   * @returns {{root:any, error:string}}
   */
  function resolveShadow(path) {
    let r = document;
    for (const hop of path || []) {
      const css = hop && hop.host;
      if (!css) continue;
      const hosts = query(r, css);
      if (hosts === null) return { root: null, error: `the shadow host selector "${css}" is not valid CSS` };
      const host = hosts[0];
      if (!host) return { root: null, error: `no shadow host matches "${css}"` };
      const sr = host.shadowRoot || L().openOrClosed(host);
      if (!sr) return { root: null, error: `the shadow root of "${css}" is closed` };
      r = sr;
    }
    return { root: r, error: '' };
  }

  /**
   * AUTO-08 The elements a structured locator matches in this frame.
   * @param {{strategy:string, value:string, name?:string, shadowPath?:{host:string}[]}} loc
   * @returns {{elements:Element[], error:string, seenAs?:string[]}} `seenAs`: nothing matched, but an element carries this
   *   text as its human-readable label; these are the names a script sees there
   */
  function find(loc) {
    const sh = resolveShadow(loc.shadowPath);
    if (sh.error) return { elements: [], error: sh.error };
    const start = sh.root;
    const roots = deepRoots(start);
    const v = String(loc.value == null ? '' : loc.value);
    const all = (css, pred) => {
      const out = [];
      for (const r of roots) {
        const list = query(r, css);
        if (list === null) return null;
        for (const e of list) if (!isOwn(e) && (!pred || pred(e))) out.push(e);
      }
      return out;
    };
    let els = null;
    let seenAs = [];
    const others = (css, pred, names) => [...new Set((all(css, (e) => drawn(e) && pred(e)) || []).flatMap(names).filter(Boolean))].slice(0, 3);
    switch (loc.strategy) {
      case 'css':
        els = all(v);
        if (els === null) return { elements: [], error: `"${v}" is not valid CSS` };
        break;
      case 'xpath': {
        if ((loc.shadowPath || []).length) return { elements: [], error: 'XPath cannot enter shadow roots' };
        let snap;
        try { snap = document.evaluate(v, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null); } catch { return { elements: [], error: `"${v}" is not a valid XPath` }; }
        els = [];
        for (let i = 0; i < snap.snapshotLength; i++) { const n = snap.snapshotItem(i); if (n && n.nodeType === 1) els.push(n); }
        break;
      }
      case 'testid':
        els = all(TESTID_ATTRS.map((a) => `[${a}="${cssValue(v)}"]`).join(','));
        break;
      case 'role': {
        const role = v;
        const name = A().flat(loc.name);
        // A role without its own selector is looked for everywhere: nav, th and li have their role without an attribute.
        const css = ROLE_SELECTORS[role] || '*';
        // Decision 129: like getByRole, an element left out of the accessibility tree is not a match at all, so the total
        // is the engine's total (a closed list with display:none is no second match of its combobox's role).
        els = all(css, (e) => A().roleOf(e) === role && !A().hidden(e) && (!name || A().nameOf(e) === name));
        if (name && els && !els.length) seenAs = others(css, (e) => A().roleOf(e) === role && L().accessibleName(e) === name, (e) => [A().nameOf(e)]);
        break;
      }
      case 'label': {
        const text = A().flat(v);
        els = text ? all('*', (e) => A().labelsOf(e).includes(text)) : [];
        if (!els.length) seenAs = others('input,select,textarea,[role]', (e) => L().isFormControl(e) && L().labelText(e) === v, (e) => A().labelsOf(e));
        break;
      }
      case 'placeholder':
        els = all(`[placeholder="${cssValue(v)}"]`);
        break;
      case 'text': {
        const text = (e) => L().cleanText(e.innerText != null ? e.innerText : e.textContent);
        const hits = all('*', (e) => !/^(html|head|body|script|style|template)$/i.test(e.tagName) && text(e) === v);
        // Keep the innermost elements: a parent whose only text is the match is the same element to a tester.
        els = (hits || []).filter((e) => !hits.some((o) => o !== e && e.contains(o)));
        break;
      }
      default:
        return { elements: [], error: `unknown strategy "${loc.strategy}"` };
    }
    return { elements: els || [], error: '', ...(seenAs.length ? { seenAs } : {}) };
  }

  /** Does a text node draw anything (a box with a width and a height)? */
  function textDrawn(node) {
    const range = node.ownerDocument.createRange();
    range.selectNode(node);
    const b = range.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  }

  /**
   * Owner decision 129 Visible as the script's engine sees it (Playwright's own rule): CSS visibility as before
   * (`display`, `visibility`, `content-visibility`; opacity does not matter), then the element's own box must have a width
   * **and** a height. `display: contents` has no box and is judged by what it holds. SVG elements follow the same rule.
   * Only the element itself counts: a child with a box stays visible when its host (a component without a size) has none.
   * The recorder keeps its own rule (`TW.locators.isVisible`) for `matchCount`, which this decision does not change.
   */
  function drawn(el) {
    const style = getComputedStyle(el);
    if (style.display === 'contents') {
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && drawn(/** @type {Element} */ (n))) return true;
        if (n.nodeType === 3 && textDrawn(/** @type {Text} */ (n))) return true;
      }
      return false;
    }
    if (!L().isVisible(el) || style.visibility !== 'visible') return false;
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  }

  /** Decision 129 CSS says it is shown, but its own box has no width or no height (a zero-height column header). */
  function sizeless(el) {
    return L().isVisible(el) && getComputedStyle(el).display !== 'contents' && !drawn(el);
  }

  /** Decision 129 A component around the control: no box of its own, but something inside it (shadow root included) is drawn. */
  function hostOfDrawn(el) {
    if (!sizeless(el)) return false;
    const inside = [...el.querySelectorAll('*'), ...((el.shadowRoot && el.shadowRoot.querySelectorAll('*')) || [])];
    return inside.some((n) => !isOwn(n) && drawn(n));
  }

  /**
   * Owner decisions 7, 112 and 129 Is a match visible to this locator? Drawn as above; a role locator also looks at the
   * accessibility tree, so an element that is drawn but hidden from it (aria-hidden) is not found by a script.
   */
  function visibleTo(loc, el) {
    return drawn(el) && !(loc.strategy === 'role' && A().hidden(el));
  }

  const DIALOG = '[role="dialog"]:not(#auraError),.slds-modal:not(#auraError),dialog[open]';

  /** Is an element inside an open dialog (across shadow boundaries)? */
  function inDialog(el) {
    return !!L().closestDeep(el, DIALOG);
  }

  /**
   * Decision 129 The active dialog: the last open, drawn dialog in page order (an inner dialog comes after its outer one,
   * as in the page snapshot's order of decision 124), or null.
   */
  function activeDialog() {
    let last = null;
    for (const r of deepRoots(document)) for (const d of query(r, DIALOG) || []) if (!isOwn(d) && drawn(d)) last = d;
    return last;
  }

  /** Is an element inside the given dialog (across shadow boundaries)? */
  function within(dialog, el) {
    for (let n = el; n; n = n.parentElement || (n.getRootNode() && n.getRootNode().host) || null) if (n === dialog) return true;
    return false;
  }

  /**
   * AUTO-08 Verify locators in this frame. Each locator whose frame path names this frame gets a result.
   * @param {object[]} locators
   * @param {{ownPath?:object[]}} [opts] the frame's own path (defaults to the content script's handshake result)
   */
  function verifyHere(locators, opts) {
    const own = (opts && opts.ownPath) || (TW.frame && TW.frame.path()) || null;
    if (own === null) return { frame: null, url: location.href, results: [] };
    const results = [];
    for (const loc of locators || []) {
      if (!framePathMatches(loc.framePath, own)) continue;
      const f = find(loc);
      if (f.error) { results.push({ id: loc.id, status: 'inaccessible', note: f.error, total: 0, visible: 0, text: f.error }); continue; }
      const vis = f.elements.filter((e) => visibleTo(loc, e));
      // Decision 129: matches that CSS shows but that have no box, and among them component hosts with drawn content.
      const flat = f.elements.filter((e) => !vis.includes(e) && sizeless(e));
      const hosts = flat.filter(hostOfDrawn).length;
      const dialog = vis.length > 1 ? activeDialog() : null;
      results.push({
        id: loc.id,
        status: classify(f.elements.length, vis.length),
        total: f.elements.length,
        visible: vis.length,
        text: countText(f.elements.length, vis.length),
        // Decision 129: one match of one is unique; one visible among several works only with a visibility filter.
        uniqueness: vis.length === 1 ? (f.elements.length === 1 ? 'unique' : 'visibleOnly') : null,
        inDialog: vis.length === 1 ? inDialog(vis[0]) : null,
        ...(flat.length ? { sizeless: flat.length } : {}),
        ...(hosts ? { hosts } : {}),
        ...(dialog ? { inActiveDialog: vis.filter((e) => within(dialog, e)).length } : {}),
        ...(f.seenAs ? { seenAs: f.seenAs.map((s) => s.slice(0, 80)) } : {}),
      });
    }
    return { frame: own, url: location.href, top: window === window.top, results };
  }

  // ------------------------------------------------------------ highlights (closed shadow root)

  let overlay = null;
  /** AUTO-08 decision 135 Remove the outlines and everything that keeps them in place. */
  function clear() {
    if (overlay) { overlay.stop(); overlay.host.remove(); overlay = null; }
    return true;
  }

  /**
   * AUTO-08 decision 135 Keep outlines on their elements: one placement per frame after any scroll (of the window, or of a
   * scroll container in the document or in an open shadow root around a matched element) or resize (of the window or of a
   * matched element). Returns the function that removes the listeners, the observer and a queued frame.
   */
  function follow(elements, place) {
    let frame = 0;
    const queue = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); }); };
    const opts = { capture: true, passive: true };
    // A scroll event does not leave a shadow root, so each root around a matched element is listened to as well.
    const targets = new Set([window]);
    for (const e of elements) {
      for (let r = e.getRootNode(); r && r !== document && r.host; r = r.host.getRootNode()) targets.add(r);
    }
    for (const t of targets) t.addEventListener('scroll', queue, opts);
    window.addEventListener('resize', queue, opts);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(queue) : null;
    if (ro) for (const e of elements) ro.observe(e);
    return () => {
      for (const t of targets) t.removeEventListener('scroll', queue, opts);
      window.removeEventListener('resize', queue, opts);
      if (ro) ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
  }

  /**
   * AUTO-08 Numbered outlines over a locator's matches in this frame (visible ones solid, hidden ones dashed).
   * @returns {{count:number}}
   */
  function highlight(loc, opts) {
    clear();
    const own = (opts && opts.ownPath) || (TW.frame && TW.frame.path()) || null;
    if (own === null || !framePathMatches(loc.framePath, own)) return { count: 0, inFrame: false };
    const f = find(loc);
    // Decision 129: the same rule as the count, so the solid box and the scroll target are the element Verify called visible.
    const seen = f.elements.map((e) => visibleTo(loc, e));
    const host = document.createElement(OVERLAY);
    const sr = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = ':host{all:initial;position:absolute;top:0;left:0;width:0;height:0;z-index:2147483646;pointer-events:none}'
      + '.box{position:absolute;box-sizing:border-box;border:3px solid #b42318;border-radius:3px}'
      + '.box.hidden{border-style:dashed;border-color:#7a2e0e}'
      + '.n{position:absolute;top:-12px;left:-12px;min-width:20px;height:20px;padding:0 4px;box-sizing:border-box;border-radius:10px;background:#b42318;color:#fff;font:700 12px/20px system-ui,sans-serif;text-align:center}';
    sr.appendChild(style);
    const boxes = f.elements.map((el, i) => {
      const box = document.createElement('div');
      box.className = `box${seen[i] ? '' : ' hidden'}`;
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = String(i + 1);
      box.appendChild(n);
      sr.appendChild(box);
      return box;
    });
    // Decision 135: placed from the elements' boxes as they are now, in document coordinates.
    const place = () => f.elements.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const s = boxes[i].style;
      s.top = `${r.top + window.scrollY - 3}px`;
      s.left = `${r.left + window.scrollX - 3}px`;
      s.width = `${Math.max(r.width, 4) + 6}px`;
      s.height = `${Math.max(r.height, 4) + 6}px`;
    });
    document.documentElement.appendChild(host);
    const at = seen.indexOf(true);
    const firstVisible = at >= 0 ? f.elements[at] : null;
    // Decision 135: scroll first, then place, so a scroll container inside a dialog does not leave the boxes behind.
    if (firstVisible && firstVisible.scrollIntoView) firstVisible.scrollIntoView({ block: 'center', inline: 'nearest' });
    place();
    overlay = { host, stop: follow(f.elements, place) };
    return {
      count: f.elements.length,
      visible: seen.filter(Boolean).length,
      // Numbered as the outlines are; `target` is the box Highlight scrolls to (null when none is visible).
      boxes: f.elements.map((e, i) => ({ n: i + 1, visible: seen[i], tag: e.tagName.toLowerCase() })),
      target: at >= 0 ? at + 1 : null,
      inFrame: true,
    };
  }

  // ------------------------------------------------------------ area snapshot (Fix with AI)

  const INTERACTIVE = 'button,a[href],input,select,textarea,[role=button],[role=link],[role=combobox],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=textbox],[role=switch],[contenteditable=true]';

  function brief(el, ctx) {
    const d = L().describe(el, ctx);
    const cap = (s) => String(s || '').slice(0, 80);
    return {
      tag: d.tag, role: d.role, accessibleName: cap(d.accessibleName), label: cap(d.label), placeholder: cap(d.placeholder),
      title: cap(d.title), text: cap(d.text), name: d.name, id: d.id, testAttributes: d.testAttributes, visible: drawn(el),
      inDialog: inDialog(el), shadowPath: d.shadowPath,
      candidates: (d.candidates || []).slice(0, 3).map((c) => ({ strategy: c.strategy, value: c.value, role: c.role, name: c.name, css: c.css, matchCount: c.matchCount, totalCount: c.totalCount, scope: c.scope ? { selector: c.scope.selector, name: c.scope.name } : undefined })),
    };
  }

  /**
   * AUTO-08 / plan assumption 10 A fresh snapshot of the locator's area in this frame: its matches (with their
   * candidates), or up to `max` visible interactive elements closest to its name and intent.
   */
  function areaSnapshot(loc, opts) {
    const own = (opts && opts.ownPath) || (TW.frame && TW.frame.path()) || null;
    if (own === null || !framePathMatches(loc.framePath, own)) return null;
    const max = (opts && opts.max) || 25;
    const ctx = { cfg: TW.sfConfig, unstable: L().compileUnstable(TW.sfConfig.unstablePatterns) };
    const f = find(loc);
    const matches = f.elements.slice(0, 10).map((e) => brief(e, ctx));
    let nearby = [];
    if (!matches.length || matches.filter((m) => m.visible).length !== 1) {
      const sh = resolveShadow(loc.shadowPath);
      const start = sh.root || document;
      const target = [loc.name, loc.value, loc.intent].filter(Boolean).join(' ');
      const pool = [];
      for (const r of deepRoots(start)) for (const e of query(r, INTERACTIVE) || []) if (!isOwn(e) && drawn(e)) pool.push(e);
      nearby = pool.map((e) => ({ e, d: L().describe(e, ctx) }))
        .map((x) => ({ ...x, s: closeness(target, x.d) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, max)
        .map((x) => brief(x.e, ctx));
    }
    return { url: location.href, frame: own, error: f.error, matchCount: f.elements.length, matches, nearby };
  }

  TW.verifier = { TESTID_ATTRS, framePathMatches, classify, countText, closeness, find, drawn, verifyHere, highlight, clear, areaSnapshot };
})(globalThis);
