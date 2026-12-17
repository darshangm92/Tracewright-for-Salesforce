// Owner decision 108, page side of the live locator benchmark. A classic script that the benchmark injects into every frame
// after the extension's own content scripts. It finds elements only through the extension's code: the verifier (AUTO-08),
// the recorder's names, roles and visibility, and its grid reading (REC-14). It never changes or widens a locator: the
// search outside the declared context only names where an element would have been, and is never counted as a match.
// Developer tool: never part of what the extension runs.
(function (root) {
  'use strict';
  const TW = root.TW;
  const L = TW.locators;
  const V = TW.verifier;
  const I = TW.interactions;
  const short = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const every = (css) => V.find({ strategy: 'css', value: css }).elements;

  /** Is the element inside a closed shadow root? The extension can read it there; a test script cannot. */
  function inClosedRoot(el) {
    for (let r = el.getRootNode(); r && r.host; r = r.host.getRootNode()) if (r.mode === 'closed') return true;
    return false;
  }

  const selectorOf = (c) => ({ strategy: c.strategy === 'role' || c.strategy === 'label' || c.strategy === 'text' ? c.strategy : 'css', value: c.css && !['role', 'label', 'text'].includes(c.strategy) ? c.css : c.role || c.value, ...(c.strategy === 'role' ? { name: c.name } : {}) });

  /**
   * The element a recorded step used, from its recorded description alone: tag, role, name, id, name attribute and test
   * attributes, then the recorded container and grid row. Null unless exactly one visible element is left.
   */
  function recordedElement(e) {
    const t = e.target;
    let els = every(t.tag).filter((el) => L.isVisible(el)
      && L.roleOf(el) === (t.role || '') && L.accessibleName(el) === (t.accessibleName || '')
      && (!t.id || el.id === t.id) && (!t.name || el.getAttribute('name') === t.name)
      && Object.entries(t.testAttributes || {}).every(([k, v]) => el.getAttribute(k) === v));
    if (e.rowKey && els.length) els = els.filter((el) => { const g = I.gridCellInfo(el, TW.sfConfig); return g && g.rowKey === e.rowKey && (!e.column || g.column === e.column); });
    const scope = (t.candidates || []).map((c) => c.scope).find((s) => s && s.name);
    if (els.length > 1 && scope) els = els.filter((el) => { const c = L.closestDeep(el, scope.selector); return c && L.containerName(c).name === scope.name; });
    return { el: els.length === 1 ? els[0] : null, count: els.length };
  }

  /**
   * The elements a recorded candidate names, read as the recorder wrote it: its role names and labels are the recorder's
   * human-readable ones (decision 112), which the verifier no longer uses.
   */
  function recordedHits(c, shadowPath) {
    if (c.strategy !== 'role' && c.strategy !== 'label') return V.find({ ...selectorOf(c), shadowPath }).elements;
    return V.find({ strategy: 'css', value: '*', shadowPath }).elements.filter((el) => (c.strategy === 'role'
      ? L.roleOf(el) === (c.role || c.value) && L.accessibleName(el) === c.name
      : L.isFormControl(el) && L.labelText(el) === c.value));
  }

  /** Does a recorded candidate only repeat the words the locator under test already uses? Then it confirms nothing. */
  const sameWords = (c, loc) => { const w = ['role', 'label', 'text', 'placeholder', 'title'].includes(c.strategy) ? String(c.name || (c.strategy === 'role' ? '' : c.value) || '') : ''; return !!w && (w === loc.name || String(loc.value).includes(w)); };
  const sameLocator = (c, loc) => { const s = selectorOf(c); return s.strategy === loc.strategy && s.value === loc.value && (s.name || '') === (loc.name || ''); };

  /**
   * Which other recorded facts name the same element: recorded locators that are neither the one under test nor its words
   * again. A recorded locator is looked up inside the recorded shadow hosts, where the recorder found it.
   */
  function evidenceFor(el, e, loc) {
    const t = e.target;
    const out = [];
    for (const c of t.candidates || []) {
      if (sameLocator(c, loc) || sameWords(c, loc) || c.ancestor) continue;
      const path = t.shadowPath || [];
      const hits = recordedHits(c, path.some((h) => h.matchCount > 1) ? [] : path).filter((x) => L.isVisible(x));
      if (hits.includes(el) && (hits.length === 1 || e.rowKey)) out.push(`recorded ${c.strategy} ${c.css && c.strategy !== 'role' ? c.css : `${c.role || c.value}${c.name ? ` "${c.name}"` : ''}`}${path.length ? ' inside its recorded shadow hosts' : ''}`);
    }
    if (loc.strategy !== 'role' && t.role && t.accessibleName && !String(loc.value).includes(t.accessibleName)) out.push(`recorded role and name: ${t.role} "${t.accessibleName}"`);
    if (e.rowKey) out.push(`recorded row ${e.rowKey}`);
    return [...new Set(out)];
  }

  function receivesEvents(el) {
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) return false;
    let hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    while (hit && hit !== el) { const sr = hit.shadowRoot || L.openOrClosed(hit); const deeper = sr && sr.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); if (!deeper || deeper === hit) break; hit = deeper; }
    return !!hit && (hit === el || I.composedContains(el, hit) || (el.labels && Array.from(el.labels).some((x) => x.contains(hit))));
  }

  const isDisabled = (el) => !!el.disabled || el.getAttribute('aria-disabled') === 'true' || !!(el.closest && el.closest('fieldset[disabled]'));

  function describe(el, act) {
    return {
      tag: el.tagName.toLowerCase(), role: L.roleOf(el), name: short(L.accessibleName(el)), label: short(L.labelText(el)),
      text: short(el.innerText != null ? el.innerText : el.textContent), visible: L.isVisible(el), closed: inClosedRoot(el),
      shadow: !!el.getRootNode().host, dialog: !!L.closestDeep(el, '[role="dialog"]:not(#auraError),.slds-modal:not(#auraError)'),
      disabled: isDisabled(el), readOnly: !!el.readOnly, ...(act && L.isVisible(el) ? { receivesEvents: receivesEvents(el) } : {}),
    };
  }

  const clearMarks = () => { for (const el of every('[data-tw-bench]')) el.removeAttribute('data-tw-bench'); };
  const mark = (el, name) => el.setAttribute('data-tw-bench', [...new Set([...(el.getAttribute('data-tw-bench') || '').split(' ').filter(Boolean), name])].join(' '));

  /** Is this frame the one a recorded event happened in? */
  const isFrameOf = (e) => V.framePathMatches(e.framePath || [], TW.frame.path());

  /** The recorded step's state in this frame: is what the step needs on the page? */
  function ready(e) {
    const own = TW.frame && TW.frame.path();
    if (!own || !isFrameOf(e)) return { mine: false };
    if (e.type === 'observe') {
      const hits = every(e.selector).filter((el) => L.isVisible(el) && (!e.text || L.cleanText(el.innerText || '') === e.text || L.cleanText(el.innerText || '').includes(e.text)));
      return { mine: true, count: hits.length };
    }
    if (!e.target) return { mine: true, count: 1 };
    const r = recordedElement(e);
    return { mine: true, count: r.count, value: r.el && 'value' in r.el ? String(r.el.value) : null, closed: !!r.el && inClosedRoot(r.el) };
  }

  /**
   * Check locators against this frame in the state before step `e`.
   * @param {{event:any, frameStep:any, locators:{key:string, locator:any, act:boolean}[]}} x `frameStep`: a recorded step
   *   inside the frame that a locator of the iframe element itself should find
   */
  function probe({ event: e, frameStep, locators }) {
    const own = TW.frame && TW.frame.path();
    if (!own) return null;
    clearMarks();
    const oracle = e.target && isFrameOf(e) ? recordedElement(e).el : null;
    const observed = e.type === 'observe' && isFrameOf(e) ? every(e.selector).filter((el) => L.isVisible(el)) : [];
    let host = null;
    if (frameStep && !own.length) {
      const f = frameStep.framePath[0];
      const hosts = every('iframe,frame').filter((el) => (!f.title || el.title === f.title) && (!f.name || el.getAttribute('name') === f.name) && (!f.src || new URL(el.src, location.href).pathname === f.src));
      host = hosts.length === 1 ? hosts[0] : null;
    }
    if (oracle) mark(oracle, 'recorded');
    if (host) mark(host, 'recorded');
    const out = locators.map(({ key, locator, act }) => {
      const here = V.framePathMatches(locator.framePath, own);
      const found = here ? V.find(locator) : { elements: [], error: '' };
      // Diagnosis only: would this selector find something here if the declared frame and shadow path were left out?
      const loose = V.find({ ...locator, shadowPath: [] }).elements.filter((el) => L.isVisible(el)).length;
      const matches = found.elements.map((el) => {
        const isRecorded = el === oracle || el === host;
        const evidence = el === oracle ? evidenceFor(el, e, locator)
          : el === host ? [`recorded frame title "${frameStep.framePath[0].title}"`, `recorded frame address ${frameStep.framePath[0].src}`]
            : observed.includes(el) && e.text && L.cleanText(el.innerText || '').includes(e.text) ? [`recorded ${e.kind} text ${JSON.stringify(short(e.text))}`] : [];
        if (here && L.isVisible(el)) mark(el, `match:${key}`);
        return { ...describe(el, act), recorded: isRecorded, observed: observed.includes(el), evidence };
      });
      return { key, here, error: found.error, total: matches.length, visible: matches.filter((m) => m.visible).length, matches: matches.slice(0, 8), loose, recordedHere: !!oracle || (!!host && !own.length) };
    });
    return { own, url: location.href, oracle: !!oracle, results: out };
  }

  /** Mark the recorded element so that the replay can act on it with real input. Closed roots give a position instead. */
  function target(e) {
    clearMarks();
    if (!isFrameOf(e)) return null;
    const { el } = recordedElement(e);
    if (!el) return null;
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const b = el.getBoundingClientRect();
    mark(el, 'act');
    return { closed: inClosedRoot(el), x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }

  TW.domBench = { ready, probe, target, clearMarks };
})(globalThis);
