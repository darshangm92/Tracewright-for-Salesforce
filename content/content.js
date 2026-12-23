// Content script (classic, every frame): REC-01..04 event capture, REC-02 frames and shadow roots, REC-05 assert mode,
// REC-06 auto observations, REC-13 interactions, REC-14 grid edits, SF-06 CPQ named steps and line editor snapshot,
// SF-07 Revenue Cloud line editor, REC badge (section 5.3), SF-04 context and SF-05 record snapshot. Never receives the
// Groq key.
(function () {
  'use strict';
  if (globalThis.__twContentLoaded) return;
  globalThis.__twContentLoaded = true;

  const TW = globalThis.TW;
  const L = TW.locators;
  const M = TW.masking;
  const O = TW.observe;
  const A = TW.assertUi;
  const I = TW.interactions;
  const OWN_PREFIX = 'tracewright-';
  const isTop = window === window.top;
  const VALUE_MAX = 500;

  const state = {
    recording: false,
    cfg: TW.sfConfig,
    unstable: L.compileUnstable(TW.sfConfig.unstablePatterns),
    sensitive: M.DEFAULT_SENSITIVE_FIELD_PATTERN,
    maskAllTyped: false,
    assertMode: false,
  };

  // ------------------------------------------------------------ messaging

  function send(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch {
      // Extension reloaded: this script is orphaned. Stop quietly (NFR-04: no console errors).
      teardown();
      return Promise.resolve(null);
    }
  }

  function applyState(msg) {
    if (!msg || typeof msg !== 'object' || !('recording' in msg)) return;
    if (msg.sfConfig) {
      state.cfg = msg.sfConfig;
      state.unstable = L.compileUnstable(msg.sfConfig.unstablePatterns);
    }
    if (msg.sensitiveFieldPattern) state.sensitive = msg.sensitiveFieldPattern;
    state.maskAllTyped = !!msg.maskAllTyped;
    const was = state.recording;
    state.recording = !!msg.recording;
    if (state.recording && !was) startObserving();
    if (!state.recording && was) stopObserving();
    setAssertMode(state.recording && !!msg.assertMode);
    if (isTop) renderBadge(state.recording);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return undefined;
    if (msg.type === 'sw:ping') {
      if (isTop) sendResponse({ ok: true });
      return undefined;
    }
    if (msg.type === 'sw:state') {
      applyState(msg);
      setErrorCapture(state.recording && !!msg.captureErrors);
      return undefined;
    }
    if (msg.type === 'sw:snapshot') {
      if (!isTop) return undefined;
      try { sendResponse(takeSnapshot()); } catch (e) { sendResponse({ error: String(e && e.message) }); }
      return undefined;
    }
    return undefined;
  });

  // ------------------------------------------------------------ REC-02 frame path handshake

  /** @type {Promise<object[]>} */
  let framePathPromise = Promise.resolve([]);
  let framePathValue = isTop ? [] : null;

  if (!isTop) {
    framePathPromise = new Promise((resolve) => {
      const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
      let tries = 0;
      const onMsg = (e) => {
        const d = e.data;
        if (e.source !== window.parent || !d || d.__tw !== 'frame-path' || d.nonce !== nonce) return;
        window.removeEventListener('message', onMsg, true);
        clearInterval(timer);
        framePathValue = Array.isArray(d.framePath) ? d.framePath : [];
        resolve(framePathValue);
      };
      window.addEventListener('message', onMsg, true);
      const ask = () => {
        tries++;
        try { window.parent.postMessage({ __tw: 'frame-hello', nonce }, '*'); } catch { /* detached */ }
        if (tries > 20) {
          clearInterval(timer);
          window.removeEventListener('message', onMsg, true);
          framePathValue = [{ selector: 'iframe', unresolved: true }];
          resolve(framePathValue);
        }
      };
      const timer = setInterval(ask, 300);
      ask();
    });
  }

  /** All roots (document + shadow roots, open and closed) under a starting root. */
  function collectRoots(start) {
    const out = [start];
    for (let i = 0; i < out.length; i++) {
      const r = out[i];
      const walker = document.createTreeWalker(r, NodeFilter.SHOW_ELEMENT);
      let n = walker.nextNode();
      while (n) {
        const sr = shadowOf(n);
        if (sr) out.push(sr);
        n = walker.nextNode();
      }
    }
    return out;
  }

  /** Tracewright's own UI (REC badge, assert menu): never recorded, observed or snapshotted. */
  function isOwnHost(el) {
    return !!el && el.nodeType === 1 && el.tagName.toLowerCase().startsWith(OWN_PREFIX);
  }

  function shadowOf(el) {
    if (isOwnHost(el)) return null;
    if (el.shadowRoot) return el.shadowRoot;
    if (!el.tagName.includes('-')) return null;
    return L.openOrClosed(el);
  }

  function findIframeFor(sourceWindow) {
    for (const r of collectRoots(document)) {
      for (const f of r.querySelectorAll('iframe,frame')) {
        if (f.contentWindow === sourceWindow) return f;
      }
    }
    return null;
  }

  /** Describe an <iframe> for the child's framePath: the best CSS-capable candidate. */
  function iframeEntry(frameEl) {
    const ctx = { cfg: state.cfg, unstable: state.unstable };
    const cands = L.buildCandidates(frameEl, ctx);
    let selector = '';
    const src = frameEl.getAttribute('src') || '';
    let srcPath = '';
    try { srcPath = src ? new URL(src, location.href).pathname : ''; } catch { srcPath = ''; }
    const nm = frameEl.getAttribute('name');
    const title = frameEl.getAttribute('title');
    if (nm && !L.isUnstableValue(nm, state.unstable)) selector = `iframe[name="${L.cssAttr(nm)}"]`;
    else if (title) selector = `iframe[title="${L.cssAttr(title)}"]`;
    else if (frameEl.id && !L.isUnstableValue(frameEl.id, state.unstable)) selector = '#' + L.cssIdent(frameEl.id);
    else if (srcPath && srcPath !== '/') selector = `iframe[src*="${L.cssAttr(srcPath)}"]`;
    else {
      const css = cands.find((c) => c.css);
      selector = css ? css.css : 'iframe';
    }
    return {
      selector,
      src: srcPath,
      title: title || '',
      name: nm || '',
      shadowPath: L.shadowPath(frameEl, state.unstable),
      candidates: cands.slice(0, 3),
    };
  }

  // AUTO-08 The verifier asks which frame this is (null until the handshake has answered).
  TW.frame = { path: () => framePathValue };

  // REC-09 Where masked fields are on screen, read by the worker (scripting.executeScript) just before and just after a
  // capture, so they are blacked out in the stored image. A field is masked when it is sensitive (SEC-02: type, name, id,
  // label, aria-label, placeholder or the field's API name) or "Mask all typed values" is on. Plan assumption 3: a child
  // frame holding a masked field is blacked out whole, using frameRect(). Owner decision 130: picklist buttons and lookups
  // (role combobox) follow the masking of decisions 124 and 125; an open list is blacked out when its combobox is masked,
  // when it is sensitive itself (its name or API name), or when all typed values are masked; multi-select lists and rich
  // text are covered the same way. Owner decision 140: in a grid column sensitive by its header or field, every cell and what
  // it draws, and an edit-trigger editor outside its row. Nothing is written to the page. Too many fields to check is
  // reported, not guessed.
  const EDITABLE = 'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="image"]),textarea,select,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],[role=combobox]';
  const RECT_FIELDS_MAX = 1500;
  // Decision 140: grid cells looked at, only in grids with a sensitive column.
  const RECT_CELLS_MAX = 3000;

  /** SEC-02 / decision 130 Is an editable control's value masked in a screenshot? */
  function editableMasked(el) {
    if (state.maskAllTyped) return true;
    if (el.matches(COMBOBOX)) return comboboxMasked(el);
    return M.isSensitiveField({
      inputType: (el.getAttribute('type') || '').toLowerCase(), name: el.getAttribute('name') || '', id: el.id || '',
      label: L.labelText(el) || '', ariaLabel: el.getAttribute('aria-label') || '', placeholder: el.getAttribute('placeholder') || '',
      apiName: apiNameOf(el),
    }, state.sensitive);
  }

  /** The text of the elements an `aria-labelledby` names, in the element's own root. */
  function labelledByText(el) {
    const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    const r = el.getRootNode();
    return ids.map((id) => { try { const n = r.querySelector(`#${CSS.escape(id)}`); return n ? L.cleanText(n.textContent || '') : ''; } catch { return ''; } }).join(' ');
  }

  /**
   * SEC-02 decisions 130 and 131 A list's own evidence: all typed values are masked, or the list or the group around it is
   * sensitive by its name or the field's API name (a multi-select's two lists, a list that no combobox owns).
   */
  function listOwnMasked(list) {
    return state.maskAllTyped || listSensitive(list);
  }

  /** SEC-02 decision 131 The sensitivity evidence of a list alone, whatever "Mask all typed values" says. */
  function listSensitive(list) {
    const group = list.parentElement && list.parentElement.closest('[role=group],fieldset');
    const groupName = group ? [group.getAttribute('aria-label') || '', labelledByText(group), L.cleanText((group.querySelector('legend') || {}).textContent || '')].join(' ') : '';
    return M.isSensitiveField({ id: list.id || '', ariaLabel: list.getAttribute('aria-label') || '', label: `${labelledByText(list)} ${groupName}`.trim(), apiName: apiNameOf(list) }, state.sensitive);
  }

  /**
   * SEC-02 / decision 130 Is a drawn list (role listbox) masked in a screenshot? Its options are choices: masked with the
   * combobox that owns them (decision 124's ownership rules), or by the list's own evidence.
   */
  function listMasked(list) {
    const first = list.querySelector('[role=option]');
    if (first && comboboxesOf(first).some(comboboxMasked)) return true;
    return listOwnMasked(list);
  }

  function rectOf(el) {
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0 ? { x: b.left, y: b.top, w: b.width, h: b.height } : null;
  }

  function maskedRects() {
    const rects = [];
    let seen = 0;
    let drawnFrames = 0;
    let unreliable = '';
    const add = (el) => { const r = rectOf(el); if (r) rects.push(r); };
    const roots = collectRoots(document);
    sweepTies(); // decision 141 (F3)
    for (const r of roots) {
      for (const el of r.querySelectorAll(EDITABLE)) {
        if (++seen > RECT_FIELDS_MAX) { unreliable = 'tooMany'; break; }
        if (isOwnHost(el) || !L.isVisible(el)) continue;
        if (editableMasked(el) || pendingEditorMasked(el)) add(el);
      }
      for (const list of r.querySelectorAll('[role=listbox]')) {
        if (++seen > RECT_FIELDS_MAX) { unreliable = 'tooMany'; break; }
        if (isOwnHost(list) || !L.isVisible(list) || !listMasked(list)) continue;
        add(list);
        // Options can be drawn outside their list's own box.
        for (const o of list.querySelectorAll('[role=option]')) if (L.isVisible(o)) add(o);
      }
      // Decision 130: every drawn frame must answer for itself; the worker compares this count with the frames that did.
      for (const f of r.querySelectorAll('iframe,frame')) { const b = rectOf(f); if (b && b.w >= 2 && b.h >= 2 && L.isVisible(f)) drawnFrames++; }
      if (unreliable) break;
    }
    // Decision 140: every cell of a grid column sensitive by header or field (its closed value), and whatever is drawn in
    // it (an open editor, a list), which can reach past the cell's box. Too many cells to look at is reported.
    if (!unreliable) {
      const sc = I.sensitiveCells(roots, state.cfg, (c) => columnSensitive(c.header, c.field), RECT_CELLS_MAX);
      if (sc.over) unreliable = 'tooMany';
      for (const c of sc.cells) {
        if (isOwnHost(c)) continue;
        add(c);
        for (const n of I.deepAll(c, [EDITABLE, '[role=listbox]', '[role=option]'])) if (L.isVisible(n)) add(n);
      }
    }
    const vv = window.visualViewport;
    return {
      isTop, framePath: framePathValue, rects, viewport: { w: window.innerWidth, h: window.innerHeight },
      scroll: { x: window.scrollX, y: window.scrollY }, dpr: window.devicePixelRatio, pinch: vv ? vv.scale : 1, drawnFrames,
      ...(unreliable ? { unreliable } : {}),
    };
  }
  /**
   * The viewport rectangle of a child frame named by its framePath selector (top document and shadow roots), and how many
   * elements the selector matches there (decision 130: a frame is placed only by a selector that names one element).
   */
  function frameRect(selector) {
    let first = null;
    let matches = 0;
    for (const r of collectRoots(document)) {
      let list = [];
      try { list = Array.from(r.querySelectorAll(selector)); } catch { return null; }
      matches += list.length;
      if (!first && list.length) first = list[0];
    }
    if (!first) return null;
    const b = first.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height, matches };
  }
  TW.screen = { maskedRects, frameRect };

  // REC-10 Errors from the page's own world (content/errors-main.js, registered only while a recording with "Capture
  // errors" runs). The nonce is handed over once per page; page scripts could read it (plan assumption 4), so errors
  // are evidence, not proof.
  const errorNonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
  let errorsOn = false;
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__tracewright !== 'page-error' || d.nonce !== errorNonce) return;
    if (!state.recording || !errorsOn) return;
    const kind = ['console', 'error', 'rejection'].includes(d.kind) ? d.kind : 'console';
    emit('consoleError', null, () => ({ kind, message: String(d.message || '').slice(0, 300), auto: true }));
  });
  function setErrorCapture(on) {
    errorsOn = !!on;
    if (errorsOn) window.dispatchEvent(new CustomEvent('tracewright-errors-nonce', { detail: errorNonce }));
  }
  // The page-world script may install after the state arrived: it says so, and gets the nonce then.
  window.addEventListener('tracewright-errors-ready', () => { if (errorsOn) setErrorCapture(true); });

  window.addEventListener('message', async (e) => {
    const d = e.data;
    if (!d || d.__tw !== 'frame-hello' || typeof d.nonce !== 'string' || !e.source) return;
    const frameEl = findIframeFor(e.source);
    if (!frameEl) return;
    const own = await framePathPromise;
    const path = [...own, iframeEntry(frameEl)];
    try { /** @type {Window} */ (e.source).postMessage({ __tw: 'frame-path', nonce: d.nonce, framePath: path }, '*'); } catch { /* gone */ }
  }, true);

  // ------------------------------------------------------------ REC badge (closed shadow root)

  let badgeHost = null;
  function renderBadge(on) {
    if (!on) {
      if (badgeHost) { badgeHost.remove(); badgeHost = null; }
      return;
    }
    if (badgeHost && badgeHost.isConnected) return;
    const mount = () => {
      if (!state.recording || (badgeHost && badgeHost.isConnected)) return;
      badgeHost = document.createElement('tracewright-rec-badge');
      const root = badgeHost.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>
        :host { all: initial; position: fixed; top: 8px; right: 8px; z-index: 2147483647; pointer-events: none; }
        span { display: inline-flex; align-items: center; gap: 6px; font: 600 12px/1 system-ui, sans-serif; color: #fff;
          background: #b42318; padding: 5px 8px; border-radius: 999px; box-shadow: 0 1px 4px rgba(0,0,0,.35); }
        i { width: 8px; height: 8px; border-radius: 50%; background: #fff; animation: p 1.2s infinite; }
        @keyframes p { 50% { opacity: .3 } }
        @media (prefers-reduced-motion: reduce) { i { animation: none } }
      </style><span role="status" aria-label="Tracewright is recording"><i></i>REC</span>`;
      (document.body || document.documentElement).appendChild(badgeHost);
    };
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
  }

  // ------------------------------------------------------------ REC-02 shadow root registry

  const attachedRoots = new Set();
  const observers = [];
  // REC-13: dblclick, native drag, pointer drag and hover; REC-14: focusin keeps a grid control's value before an edit.
  const LISTENED = ['click', 'change', 'input', 'submit', 'keydown', 'dblclick', 'focusin', 'dragstart', 'drop', 'pointerdown', 'pointerup', 'pointerover', 'pointerout'];

  function listen(target) {
    for (const t of LISTENED) target.addEventListener(t, onEvent, true);
  }
  function unlisten(target) {
    for (const t of LISTENED) target.removeEventListener(t, onEvent, true);
  }

  /**
   * REC-02 Listen in a root and watch it for new shadow hosts. REC-06: the same observer feeds auto observations.
   * `scanObs` is false for what is already on the page when recording starts (only changes are observations).
   */
  function attachRoot(root, scanObs) {
    if (attachedRoots.has(root)) return;
    attachedRoots.add(root);
    if (root !== document) listen(root);
    const mo = new MutationObserver((records) => {
      try {
        // Removals first, so a spinner that ends in this batch is recorded before what it revealed.
        if (records.some((r) => r.removedNodes.length)) checkSpinners();
        for (const rec of records) {
          for (const n of rec.addedNodes) {
            if (n.nodeType !== 1 || isOwnHost(n)) continue;
            observeNode(n);
            scanHosts(n, true);
          }
        }
      } catch { /* never break the page (NFR-04) */ }
    });
    mo.observe(root, { childList: true, subtree: true });
    observers.push(mo);
    if (scanObs && root !== document) observeNode(root);
    scanHosts(root, scanObs);
  }

  function scanHosts(start, scanObs) {
    if (start.nodeType === 1) {
      const sr = shadowOf(/** @type {Element} */ (start));
      if (sr) attachRoot(sr, scanObs);
    }
    const walker = document.createTreeWalker(start, NodeFilter.SHOW_ELEMENT);
    let n = walker.nextNode();
    while (n) {
      const sr = shadowOf(n);
      if (sr) attachRoot(sr, scanObs);
      n = walker.nextNode();
    }
  }

  function startObserving() {
    resetValues(true); // decision 134: nothing from an earlier recording on this page
    listen(document);
    const go = () => { attachRoot(document, false); if (inCpqFrame()) scheduleLines(); };
    if (document.documentElement) go();
    else document.addEventListener('DOMContentLoaded', go, { once: true });
  }

  function stopObserving() {
    unlisten(document);
    for (const r of attachedRoots) if (r !== document) unlisten(r);
    attachedRoots.clear();
    for (const mo of observers.splice(0)) mo.disconnect();
    spinners.clear();
    if (spinnerTimer) { clearInterval(spinnerTimer); spinnerTimer = null; }
    cancelHover();
    pointerStart = null;
    nativeDrag = null;
    pendingCell = null;
    picker.clicks = 0;
    picker.opener = false;
    lastUserStep = null;
    resetValues(false); // decision 134: a rich text commit still pending at Stop is dropped, never sent later
  }

  function teardown() {
    state.recording = false;
    try { stopObserving(); } catch { /* ignore */ }
    try { setAssertMode(false); } catch { /* ignore */ }
    if (badgeHost) { badgeHost.remove(); badgeHost = null; }
  }

  // ------------------------------------------------------------ REC-06 auto observations

  /** Spinner element -> {start, selector}. Shown and hidden are paired into one event with its duration. */
  const spinners = new Map();
  let spinnerTimer = null;
  const observed = new WeakSet();
  let lastToast = { text: '', at: 0 };

  function emitObservation(o, ts) {
    emit('observe', null, () => ({ ...o, auto: true, ...(ts ? { ts } : {}) }));
  }

  /** REC-06 Classify an added node against `sfConfig.observe` and record what it starts. */
  function observeNode(node) {
    if (!state.recording) return;
    for (const hit of O.classify(node, state.cfg)) {
      if (observed.has(hit.el)) continue;
      observed.add(hit.el);
      if (hit.kind === 'spinner') trackSpinner(hit.el, hit.selector);
      else readLater(hit.kind, hit.el, hit.selector, 0);
    }
  }

  /** Lightning fills toasts and dialogs after inserting them: read now, retry for up to about 1 s. */
  function readLater(kind, el, selector, attempt) {
    if (!state.recording || !el.isConnected) return;
    const o = L.isVisible(el) ? O.readObservation(kind, el, state.cfg) : null;
    if (!o) {
      if (attempt < 8) setTimeout(() => readLater(kind, el, selector, attempt + 1), 120);
      return;
    }
    if (kind === 'toast') {
      // One toast can be rendered twice in a row (container and message re-render): keep the first.
      if (o.text === lastToast.text && Date.now() - lastToast.at < 1000) return;
      lastToast = { text: o.text, at: Date.now() };
    }
    emitObservation({ ...o, selector });
  }

  function trackSpinner(el, selector) {
    if (!L.isVisible(el)) return; // a hidden spinner placeholder is not a wait
    for (const s of spinners.keys()) if (s.contains(el) || el.contains(s)) return;
    spinners.set(el, { start: Date.now(), selector });
    if (!spinnerTimer) spinnerTimer = setInterval(checkSpinners, 150);
  }

  /** End spinners that were removed or hidden; one `observe` event each, with `durationMs`. */
  function checkSpinners() {
    for (const [el, s] of spinners) {
      if (el.isConnected && L.isVisible(el)) continue;
      spinners.delete(el);
      emitObservation({ kind: 'spinner', durationMs: Date.now() - s.start, selector: s.selector }, s.start);
      if (inCpqFrame()) scheduleLines(); // SF-06: Calculate and Save end with a spinner
    }
    if (!spinners.size && spinnerTimer) { clearInterval(spinnerTimer); spinnerTimer = null; }
  }

  // ------------------------------------------------------------ REC-05 assert mode

  let assertUi = null;
  let hoverFrame = 0;
  const ASSERT_STOP = ['click', 'dblclick', 'auxclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup'];
  // Elements an Alt+click lands on are climbed to the control they belong to (a span in a button is the button).
  const ASSERT_CONTROL = 'button,a[href],input,select,textarea,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=option],[role=tab],[role=menuitem],[role=textbox],[role=spinbutton],[contenteditable=""],[contenteditable=true]';

  function setAssertMode(on) {
    if (on === state.assertMode) return;
    state.assertMode = on;
    if (on) {
      for (const t of ASSERT_STOP) window.addEventListener(t, onAssertPointer, true);
      window.addEventListener('pointermove', onAssertHover, { capture: true, passive: true });
      window.addEventListener('scroll', hideOutline, { capture: true, passive: true });
    } else {
      for (const t of ASSERT_STOP) window.removeEventListener(t, onAssertPointer, true);
      window.removeEventListener('pointermove', onAssertHover, true);
      window.removeEventListener('scroll', hideOutline, true);
      if (assertUi) { assertUi.remove(); assertUi = null; }
    }
  }

  function ui() {
    if (!assertUi) assertUi = A.createAssertUi({ hostTag: 'tracewright-assert', onRecord: recordAssert });
    return assertUi;
  }

  function hideOutline() {
    if (assertUi) assertUi.outline(null);
  }

  function assertTarget(raw) {
    if (!raw || raw.nodeType !== 1) return null;
    const ctl = raw.closest ? raw.closest(ASSERT_CONTROL) : null;
    return ctl || raw;
  }

  /** The innermost element under a point, entering open and closed shadow roots. */
  function deepElementFromPoint(x, y) {
    let el = document.elementFromPoint(x, y);
    for (let i = 0; el && i < 12; i++) {
      if (isOwnHost(el)) return null;
      const sr = shadowOf(el);
      const inner = sr && sr.elementFromPoint ? sr.elementFromPoint(x, y) : null;
      if (!inner || inner === el) break;
      el = inner;
    }
    return el && !isOwnHost(el) ? el : null;
  }

  function onAssertHover(e) {
    if (!state.assertMode || (assertUi && assertUi.isOpen())) return;
    const x = e.clientX;
    const y = e.clientY;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      try {
        const el = assertTarget(deepElementFromPoint(x, y));
        ui().outline(el ? el.getBoundingClientRect() : null);
      } catch { /* never break the page */ }
    });
  }

  /**
   * REC-05 Alt+click opens the menu. Caught on `window` in the capture phase and stopped there, so neither the page's
   * handlers nor the recorder's own click listener run, and Chrome's Alt+click download does not happen.
   */
  function onAssertPointer(e) {
    if (!state.recording || !state.assertMode) return;
    if (isOwnUi(e)) return;
    if (!e.altKey) {
      if (e.type === 'pointerdown' && assertUi && assertUi.isOpen()) assertUi.dismiss();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== 'click' || !e.isTrusted) return;
    const el = assertTarget(realTarget(e));
    if (!el) return;
    const { clientX, clientY } = e;
    const focusBack = document.activeElement;
    // Read the state after this event: during a cancelled click a checkbox shows its toggled value until dispatch ends.
    setTimeout(() => {
      try { ui().open(assertInfo(el), clientX, clientY, focusBack); } catch { /* never break the page (NFR-04) */ }
    }, 0);
  }

  /** REC-05 The element's current state, used to prefill the menu. */
  function assertInfo(el) {
    // SEC-02 decisions 124 and 125: a masked picklist or lookup, or one of its options, shows no value in the menu.
    const { desc, choice } = describeFor(el);
    const tag = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();
    let value = '';
    let hasValue = false;
    if (tag === 'select') {
      value = Array.from(el.selectedOptions || []).map((o) => L.cleanText(o.textContent)).join(', ');
      hasValue = true;
    } else if ((tag === 'input' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file'].includes(type)) || tag === 'textarea') {
      value = el.value;
      hasValue = true;
    } else if (el.isContentEditable) {
      value = el.innerText;
      hasValue = true;
    } else if (desc.role === 'combobox') {
      value = L.cleanText(el.innerText != null ? el.innerText : el.textContent, A.EXPECTED_MAX);
      hasValue = true;
    }
    const m = choice ? { value: M.MASKED, masked: true } : hasValue ? maskedValue(el, desc, value) : { value: '', masked: false };
    const top = desc.candidates && desc.candidates[0];
    const name = desc.label || desc.accessibleName || desc.text || desc.placeholder || desc.title || '';
    return {
      el,
      label: `${desc.role || desc.tag}${name ? ` "${L.cleanText(name, 60)}"` : ''}`,
      checkState: desc.checkState,
      hasValue,
      value: m.value,
      masked: m.masked,
      text: hasValue ? '' : choice ? M.MASKED : L.cleanText(el.innerText != null ? el.innerText : el.textContent, A.EXPECTED_MAX),
      choice: !!choice,
      // SEC-02 decision 141 (F1): the element shows a value of a sensitive grid column (or is a masked edit-trigger editor).
      gridMasked: !!(choice && choice.kind === 'cell'),
      checked: tag === 'input' ? !!el.checked : el.getAttribute('aria-checked') === 'true',
      count: top ? top.matchCount : 1,
      url: location.pathname,
    };
  }

  /** REC-05 Record the `assert` event chosen in the menu. */
  function recordAssert(r) {
    const el = r.assertType === 'urlContains' ? null : r.info.el;
    if (el && !el.isConnected) return;
    // Decision 124: on a masked picklist or option, a text assert would hold the chosen value too. Decision 141 (F1): on a
    // value of a sensitive grid column, every type that holds a value (text, value, a checkbox's state) is masked, also
    // when the expected value was typed into the menu by hand.
    const masked = (r.assertType === 'valueEquals' && r.info.masked) || (r.info.choice && ['textEquals', 'textContains'].includes(r.assertType))
      || (r.info.gridMasked && ['textEquals', 'textContains', 'valueEquals', 'checked'].includes(r.assertType));
    emit('assert', el, () => ({ assertType: r.assertType, expected: masked ? M.MASKED : r.expected, masked }));
  }

  // ------------------------------------------------------------ REC-01 event capture

  const handled = new WeakSet();
  /** REC-01 The last value recorded for a field, or (decision 134) the value it held when it got focus. One per recording. */
  let recordedValue = new WeakMap();
  /** Decision 134: text entries the user typed into since they got focus. One per recording. */
  let typedIn = new WeakSet();
  /** REC-01 rich text editing host -> its pending 600 ms commit (decision 134: a Map, so Stop can cancel every one). */
  const editableTimers = new Map();

  /** Rich text: the editing host a value belongs to; any other text entry is its own. */
  function editHost(el) {
    return el.isContentEditable ? el.closest('[contenteditable=""],[contenteditable=true]') || el : el;
  }

  /**
   * REC-01 decision 134 (correction, 2026-12-21) Each recording starts clean: no pending rich text commit and no value or
   * typing from an earlier recording on this page. The focused text entry's current value is its starting value, so text
   * typed before Start (or in the previous recording) is never entered later by a key, a blur's change or a timer.
   */
  function resetValues(baselineFocused) {
    for (const t of editableTimers.values()) clearTimeout(t);
    editableTimers.clear();
    recordedValue = new WeakMap();
    typedIn = new WeakSet();
    ties = new Map(); // decision 141 (F3): no editor stays tied from an earlier recording
    if (!baselineFocused) return;
    let a = document.activeElement;
    for (let i = 0; a && i < 12; i++) {
      const sr = shadowOf(a);
      if (!sr || !sr.activeElement) break;
      a = sr.activeElement;
    }
    if (a && a.nodeType === 1 && isTextEntry(a)) recordedValue.set(editHost(a), valueOf(editHost(a)));
  }

  /** The real target, drilling into closed shadow roots by point or active element. */
  function realTarget(e) {
    const path = e.composedPath ? e.composedPath() : [];
    let t = /** @type {any} */ (path[0] || e.target);
    if (t && t.nodeType === 3) t = t.parentElement;
    if (!t || t.nodeType !== 1) return null;
    for (let i = 0; i < 12; i++) {
      if (t.shadowRoot) break; // open root: composedPath already reached inside when the event came from there
      const sr = L.openOrClosed(t);
      if (!sr) break;
      let inner = null;
      if ((e.clientX || e.clientY) && sr.elementFromPoint) inner = sr.elementFromPoint(e.clientX, e.clientY);
      if (!inner || inner === t) inner = sr.activeElement;
      if (!inner || inner === t) break;
      t = inner;
    }
    return t;
  }

  const INTERACTIVE = 'button,a[href],input,select,textarea,label,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=treeitem],[role=gridcell],[role=row],[contenteditable=""],[contenteditable=true]';

  /** Climb (within the same root) to the element a user means to click: button, link, option... */
  function interactiveAncestor(el) {
    const found = el.closest ? el.closest(INTERACTIVE) : null;
    return found || el;
  }

  function isTextEntry(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'textarea') return true;
    if (el.isContentEditable) return true;
    if (tag !== 'input') return false;
    const type = (el.type || 'text').toLowerCase();
    return ['text', 'email', 'tel', 'url', 'password', 'search', 'number', 'date', 'datetime-local', 'time', 'month', 'week'].includes(type);
  }

  function isOwnUi(e) {
    const path = e.composedPath ? e.composedPath() : [];
    return path.some((n) => isOwnHost(/** @type {any} */ (n)));
  }

  function describe(el) {
    return L.describe(el, { cfg: state.cfg, unstable: state.unstable });
  }

  /** SEC-02 Is a control sensitive by its own type, name, id, label, aria-label or placeholder, or its field's API name? */
  function fieldSensitive(el, desc) {
    // Decision 124: the field's API name counts too, as it does in the page snapshot.
    const info = { inputType: desc.inputType, name: el.getAttribute('name') || '', id: el.id || '', label: desc.label, ariaLabel: desc.ariaLabel, placeholder: desc.placeholder, apiName: apiNameOf(el) };
    return M.isSensitiveField(info, state.sensitive);
  }

  /**
   * SEC-02 capture-time masking: sensitive fields and "mask all typed values". Decision 141 (F1): a control whose value
   * belongs to a grid column sensitive by header or field (`gridColumnMasked`), on every path that masks a value.
   */
  function maskedValue(el, desc, value) {
    if (fieldSensitive(el, desc) || gridColumnMasked(el)) return { value: M.MASKED, masked: true };
    if (state.maskAllTyped) return { value: M.MASKED, masked: true };
    const v = String(value == null ? '' : value);
    return { value: v.length > VALUE_MAX ? v.slice(0, VALUE_MAX) : v, masked: false };
  }

  /** SF-05 / SEC-02 The API name of the field an element belongs to (`sfdc:RecordField.<Object>.<Field>`), or ''. */
  function apiNameOf(el) {
    const cfg = state.cfg;
    const w = L.closestDeep(el, `[${cfg.selectionNameAttr}]`);
    const tsn = (w && w.getAttribute(cfg.selectionNameAttr)) || '';
    if (!tsn.startsWith(cfg.recordFieldPrefix)) return '';
    const rest = tsn.slice(cfg.recordFieldPrefix.length);
    const dot = rest.indexOf('.');
    return dot > 0 ? rest.slice(dot + 1) : rest;
  }

  // ------------------------------------------------------------ SEC-02 decisions 124 and 125: picklist and lookup choices
  // A Lightning picklist (a button of role combobox) and a lookup (an input of role combobox) are recorded as clicks on
  // the combobox and on an option of its list. When the field is sensitive, or "Mask all typed values" is on, the chosen
  // value must be in no event: not in the option's name, text or locators, and not in the combobox's own text.

  const COMBOBOX = '[role=combobox]';

  /**
   * SEC-02 decision 124 The controls an option's choice belongs to: those whose aria-controls or aria-owns name the option
   * or its list, and a combobox around it (the ARIA 1.0 pattern, where a plain textbox inside it carries aria-controls);
   * else the combobox in the nearest field wrapper (`field.wrappers`). Several in that wrapper: the expanded one, else all
   * of them. Each control is asked whether it is sensitive; one is enough.
   */
  function comboboxesOf(option) {
    const ids = [];
    for (let n = option; n && n.nodeType === 1; n = n.parentElement) {
      if (n.id) ids.push(n.id);
      if (n !== option && n.getAttribute('role') === 'listbox') break;
    }
    const found = [];
    if (ids.length) {
      let all = [];
      try { all = Array.from(option.getRootNode().querySelectorAll('[aria-controls],[aria-owns]')); } catch { all = []; }
      found.push(...all.filter((c) => `${c.getAttribute('aria-controls') || ''} ${c.getAttribute('aria-owns') || ''}`.split(/\s+/).some((t) => t && ids.includes(t))));
    }
    const around = option.parentElement && option.parentElement.closest(COMBOBOX);
    if (around && !found.includes(around)) found.push(around);
    if (found.length) return found;
    const wrappers = (state.cfg.field && state.cfg.field.wrappers) || [];
    for (let n = option.parentElement; n; n = n.parentElement) {
      if (!wrappers.some((s) => { try { return n.matches(s); } catch { return false; } })) continue;
      const boxes = Array.from(n.querySelectorAll(COMBOBOX));
      if (!boxes.length) continue;
      const open = boxes.filter((b) => b.getAttribute('aria-expanded') === 'true');
      return open.length === 1 ? open : boxes;
    }
    return [];
  }

  /** SEC-02 decision 124 What a combobox shows as its value: a button's own text, an input's value, `data-value`. */
  function comboboxValues(box) {
    const own = /^(input|textarea)$/i.test(box.tagName) ? [box.value] : [box.innerText, box.textContent];
    const out = [...own, box.getAttribute('data-value')].map((v) => L.cleanText(v, VALUE_MAX)).filter(Boolean);
    return [...new Set(out)];
  }

  /** SEC-02 decisions 124 and 125 A combobox's value is masked when its field is sensitive or all typed values are. */
  function comboboxMasked(box) {
    return state.maskAllTyped || comboboxSensitive(box);
  }

  /** SEC-02 decision 131 A combobox's sensitivity evidence alone (label, name, id, aria-label, placeholder, API name). */
  function comboboxSensitive(box) {
    const tag = box.tagName.toLowerCase();
    return M.isSensitiveField({
      inputType: tag === 'input' ? (box.type || 'text').toLowerCase() : '', name: box.getAttribute('name') || '', id: box.id || '',
      label: L.labelWithoutOwnText(box), ariaLabel: L.cleanText(box.getAttribute('aria-label') || ''),
      placeholder: L.cleanText(box.getAttribute('placeholder') || ''), apiName: apiNameOf(box),
    }, state.sensitive);
  }

  /** A value as a whole: not part of a longer word. */
  function valuePattern(v) {
    return new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');
  }

  /**
   * SEC-02 decisions 124 and 125 Does an event on this element need its target masked? null when not; else
   * `{kind:'option', boxes}` for an option of a masked combobox, `{kind:'combobox', box, values}` for the combobox.
   * Decision 141 (F1): `{kind:'cell', box, values}` for an element that shows a value of a sensitive grid column, whatever
   * its own kind (its own values are added), unless the option or incomplete-container masking already blanks more.
   */
  function choiceMasking(el) {
    if (!el || el.nodeType !== 1) return null;
    const own = ownChoiceMasking(el);
    // An option (blanked whole) and an incomplete inspection (everything from the text suppressed) are already stronger.
    if (own && (own.kind === 'option' || (own.kind === 'container' && !own.complete))) return own;
    const cell = gridValueMasking(el);
    if (!cell) return own;
    if (own && own.values) cell.values = longestFirst([...cell.values, ...own.values]);
    return cell;
  }

  function longestFirst(values) {
    return [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
  }

  /** Controls whose value is the value of the grid cell that holds them (checkbox states are not text). */
  const CELL_VALUE_CONTROLS = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea,[contenteditable=""],[contenteditable="true"],[role=combobox],[role=textbox]';

  /**
   * SEC-02 decision 141 (F1) Does this element show a value of a grid column sensitive by its header or its field? True for
   * an element inside a data cell of such a column (its closed value, an editor in it, the cell itself) and for an
   * edit-trigger editor masked for such a column (`pendingEditorMasked`, F3). Returns `{kind:'cell', box, values}` with the
   * values the element and its cell show (text and control values), longest first; else null.
   */
  function gridValueMasking(el) {
    let gi = null;
    try { gi = gridInfo(el); } catch { return null; }
    let cell = null;
    if (gi && gi.row) {
      if (gi.isHeaderRow || !gi.cell || !columnSensitive(gi.column, gi.columnField)) return null;
      cell = gi.cell;
    } else if (!pendingEditorMasked(el)) return null;
    const values = [];
    const add = (v) => { const s = L.cleanText(v == null ? '' : String(v), 1e6); if (s) values.push(s); };
    const controls = (n) => { for (const c of [n, ...I.deepAll(n, [CELL_VALUE_CONTROLS])]) if (c.matches(CELL_VALUE_CONTROLS)) add(I.controlValue(c)); };
    if (cell) {
      // The cell's value as REC-14 reads it (`cellValueOf`): its controls' values, and its text without its labels, buttons
      // (the edit trigger) and assistive text, which name the column rather than hold its value.
      const clone = cell.cloneNode(true);
      for (const n of clone.querySelectorAll('label,button,.slds-assistive-text')) n.remove();
      add(clone.textContent);
      controls(cell);
    }
    if (el !== cell) {
      if (!L.isFormControl(el)) { add(el.innerText); add(el.textContent); }
      controls(el);
    }
    const tie = ties.get(el);
    if (tie) add(tie.oldValue);
    if (!cell && pendingCell) add(pendingCell.oldValue);
    return { kind: 'cell', box: el, values: longestFirst(values) };
  }

  /** SEC-02 decisions 124, 125 and 131 The masking an element's own kind needs (option, list, combobox, control, container). */
  function ownChoiceMasking(el) {
    // Decision 131: an item of a list that holds an option (a multi-select's list item, dragged or clicked) is that option.
    const inList = el.closest('[role=listbox]');
    const option = el.closest('[role=option]') || (inList && inList !== el ? el.querySelector('[role=option]') : null);
    if (option) {
      const boxes = comboboxesOf(option);
      if (boxes.length) return boxes.some(comboboxMasked) ? { kind: 'option', boxes } : null;
      // Decision 131: no combobox owns the list; the list's own evidence decides (an option outside any list: only the
      // "Mask all typed values" option).
      const list = option.closest('[role=listbox]');
      return (list ? listOwnMasked(list) : state.maskAllTyped) ? { kind: 'option', boxes: [], list } : null;
    }
    // Decision 131: a list itself (a drop target, a click on its empty part) shows its options' values in its text.
    if (el.matches('[role=listbox]')) {
      const first = el.querySelector('[role=option]');
      const owners = first ? comboboxesOf(first) : [];
      const masked = owners.length ? owners.some(comboboxMasked) : listOwnMasked(el);
      const values = [...el.querySelectorAll('[role=option]')].map((o) => L.cleanText(o.textContent, VALUE_MAX)).filter(Boolean);
      return masked ? { kind: 'combobox', box: el, values } : null;
    }
    if (el.matches(COMBOBOX)) return comboboxMasked(el) ? { kind: 'combobox', box: el, values: comboboxValues(el) } : null;
    // Decision 131: a masked native select's text lists its options, and a masked text area's or rich text's text is the
    // typed value itself; both are dropped from the element's text and locators like a picklist's value.
    const tag = el.tagName;
    if (tag === 'SELECT') {
      return editableMasked(el) ? { kind: 'combobox', box: el, values: Array.from(el.options || []).map((o) => L.cleanText(o.textContent, VALUE_MAX)).filter(Boolean) } : null;
    }
    if (tag === 'TEXTAREA' || el.isContentEditable || (el.getAttribute('role') === 'textbox' && tag !== 'INPUT')) {
      if (!editableMasked(el)) return null;
      const values = [tag === 'TEXTAREA' ? el.value : el.innerText, el.textContent].map((v) => L.cleanText(v, VALUE_MAX)).filter(Boolean);
      return { kind: 'combobox', box: el, values: [...new Set(values)] };
    }
    // Decision 131 follow-up: any other element (a whole row, a card) whose own text includes masked controls: their
    // values are cut out of its name, text and locators; the rest of its text (a product code, a computed total) stays.
    const inside = maskedInside(el);
    if (!inside.complete || inside.masked.length) return { kind: 'container', box: el, ...inside };
    return null;
  }

  /** Controls whose value is part of their container's rendered text (an input's value is not). */
  const VALUE_IN_TEXT = '[role=combobox]:not(input),select,textarea,[role=listbox],[contenteditable=""],[contenteditable="true"],[role=textbox]:not(input)';
  /** How many such controls one event target is inspected for; beyond it the inspection is incomplete. */
  const INSIDE_MAX = 1000;

  /**
   * SEC-02 decision 131 follow-up The masked controls whose value is part of an element's rendered text (picklist
   * buttons, selects, text areas, rich text, lists), masked by the same rules as everywhere (sensitive, or "Mask all
   * typed values"), and their values, longest first. `complete` is false when the element holds more such controls than
   * are inspected: a masked one may be among the rest.
   * @returns {{masked:Element[], values:string[], complete:boolean}}
   */
  function maskedInside(el) {
    let list = [];
    try { list = Array.from(el.querySelectorAll(VALUE_IN_TEXT)); } catch { return { masked: [], values: [], complete: false }; }
    const masked = [];
    const values = [];
    for (const d of list.slice(0, INSIDE_MAX)) {
      if (masked.some((m) => m.contains(d))) continue;
      if (d.matches('[role=listbox]')) {
        if (!listMasked(d)) continue;
        masked.push(d);
        values.push(...Array.from(d.querySelectorAll('[role=option]')).map((o) => L.cleanText(o.textContent, 1e6)));
        continue;
      }
      if (!editableMasked(d)) continue;
      masked.push(d);
      if (d.matches(COMBOBOX)) values.push(...comboboxValues(d), L.cleanText(d.innerText, 1e6));
      else if (d.tagName === 'SELECT') values.push(...Array.from(d.options || []).map((o) => L.cleanText(o.textContent, 1e6)));
      else if (d.tagName === 'TEXTAREA') values.push(L.cleanText(d.value, 1e6), L.cleanText(d.textContent, 1e6));
      else values.push(L.cleanText(d.innerText, 1e6), L.cleanText(d.textContent, 1e6));
    }
    // Decision 141 (F1): the data cells of a grid column sensitive by header or field inside the element (a whole row):
    // their text is a value too. The cell itself is not its own container (`gridValueMasking` covers it).
    let sc = { cells: [], over: false };
    try { sc = I.sensitiveCells([el], state.cfg, (c) => columnSensitive(c.header, c.field), INSIDE_MAX, el); } catch { sc = { cells: [], over: true }; }
    for (const c of sc.cells) {
      if (c === el || masked.some((m) => I.composedContains(m, c))) continue;
      masked.push(c);
      values.push(L.cleanText(c.innerText, 1e6), L.cleanText(c.textContent, 1e6), ...I.deepAll(c, [CELL_VALUE_CONTROLS]).map((x) => L.cleanText(I.controlValue(x), 1e6)));
    }
    return { masked, values: [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length), complete: list.length <= INSIDE_MAX && !sc.over };
  }

  /**
   * SEC-02 decision 131 follow-up An element's rendered text rebuilt from the page, each masked control's whole subtree
   * written as <MASKED>. The source of every character is known, so text next to a masked value (a product code, a total)
   * stays and no part of the value does, also when cells follow each other without a space. Hidden subtrees are left out,
   * as innerText leaves them out; a space separates boxes that are not inline.
   */
  function textWithout(el, masked) {
    const out = [];
    let size = 0;
    const walk = (n) => {
      if (size > 4000) return;
      if (n.nodeType === 3) { out.push(n.nodeValue); size += n.nodeValue.length; return; }
      if (n.nodeType !== 1 || isOwnHost(n) || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(n.tagName)) return;
      if (masked.has(n)) { out.push(` ${M.MASKED} `); return; }
      if (n.checkVisibility && !n.checkVisibility({ checkVisibilityCSS: true })) return;
      const boxed = getComputedStyle(n).display !== 'inline';
      if (boxed) out.push(' ');
      for (const c of n.childNodes) walk(c);
      if (boxed) out.push(' ');
    };
    for (const c of el.childNodes) walk(c);
    return out.join('');
  }

  /**
   * SEC-02 decision 131 follow-up For text whose source is not known character by character (an aria-label, a label, an
   * attribute): a value of two or more characters is cut wherever it occurs, and a text cut at its length cap that ends in
   * the start of a value loses that start too. A one-character value cannot be told apart from the text around it, so a
   * text that holds that character at all is replaced whole.
   */
  function withoutParts(s, values) {
    let out = String(s == null ? '' : s);
    for (const v of values) {
      if (v.length < 2) { if (out.includes(v)) return M.MASKED; continue; }
      out = out.split(v).join(M.MASKED);
      for (let k = Math.min(v.length - 1, out.length); k >= 3; k--) {
        if (out.endsWith(v.slice(0, k))) { out = out.slice(0, out.length - k) + M.MASKED; break; }
      }
    }
    return out;
  }

  /** SEC-02 decision 124 Replace whole occurrences of the values in a text. */
  function withoutValues(s, values) {
    let out = String(s == null ? '' : s);
    for (const v of values) out = out.replace(new RegExp(valuePattern(v).source, 'gu'), M.MASKED);
    return out;
  }

  /**
   * SEC-02 decisions 124 and 125 The descriptor of a masked option or combobox. An option keeps its role and place but no
   * name, text or locator: each would hold the value, so script generation reports a gap (decision 124). A combobox keeps
   * its name without its own text; its text is <MASKED>; candidates that hold the value are dropped.
   */
  function maskTarget(desc, el, choice) {
    const blank = (s) => (s ? M.MASKED : '');
    if (choice.kind === 'option') {
      return {
        ...desc, accessibleName: M.MASKED, label: '', ariaLabel: blank(desc.ariaLabel), placeholder: blank(desc.placeholder), title: blank(desc.title),
        text: M.MASKED, name: '', id: '', testAttributes: {}, candidates: [], masked: true,
      };
    }
    const values = choice.values;
    if (choice.kind === 'cell') {
      // Decision 141 (F1): the element shows a value of a sensitive grid column. Its text is that value; a name is kept only
      // when it is the element's own (aria-label, aria-labelledby, a form control's label) and holds no part of a value;
      // labels, attributes and locators are kept when they hold none (a control's label, the column's field attribute,
      // structural CSS). Text locators never.
      const has = (s) => s != null && s !== '' && withoutParts(s, values) !== String(s);
      const keep = (s) => (has(s) ? M.MASKED : s);
      const ownName = !!(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) || L.isFormControl(el);
      const testAttributes = {};
      for (const [k, v] of Object.entries(desc.testAttributes || {})) if (!has(v)) testAttributes[k] = v;
      return {
        ...desc, accessibleName: !desc.accessibleName ? '' : ownName ? keep(desc.accessibleName) : M.MASKED,
        label: keep(desc.label), ariaLabel: keep(desc.ariaLabel), placeholder: keep(desc.placeholder), title: keep(desc.title), text: blank(desc.text),
        name: has(desc.name) ? '' : desc.name, id: has(desc.id) ? '' : desc.id, testAttributes,
        candidates: (desc.candidates || []).filter((c) => c.strategy !== 'text'
          && (ownName || (c.strategy !== 'role' && c.strategy !== 'label')) && ![c.value, c.name, c.css, c.attr, c.scope && c.scope.name].some(has)),
        masked: true,
      };
    }
    if (choice.kind === 'container') {
      // Decision 131 follow-up. Complete inspection: the rendered text is rebuilt with the masked controls cut out, and a
      // name that comes from that text follows it; a name given by aria-label or aria-labelledby, labels and attributes
      // are cut by value. Incomplete inspection: everything derived from the element's text is suppressed.
      const complete = choice.complete;
      if (!complete) {
        // Decision 131 follow-up: values beyond the inspected controls are unknown, so nothing copied from the element's
        // attributes or text can be shown independent of them (a row's data-testid may be keyed by such a value). Kept: the
        // safe structural facts (tag, role, visibility, the event's type) and a CSS locator made of tag names and
        // positions only. The complete case below is unchanged.
        const blank = (s) => (s ? M.MASKED : '');
        const structural = (c) => c.strategy === 'css' && !c.scope && /^[A-Za-z0-9_\-\s>+~*:()]+$/.test(String(c.css || c.value || ''));
        return {
          ...desc, accessibleName: blank(desc.accessibleName), label: blank(desc.label), ariaLabel: blank(desc.ariaLabel), placeholder: blank(desc.placeholder),
          title: blank(desc.title), text: blank(desc.text), name: '', id: '', selectionName: '', testAttributes: {},
          candidates: (desc.candidates || []).filter(structural), masked: true,
        };
      }
      const own = !!(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'));
      const rebuilt = complete ? textWithout(el, new Set(choice.masked)) : '';
      const cut = (s) => (complete ? withoutParts(s, values) : (s ? M.MASKED : ''));
      const has = (s) => s != null && s !== '' && withoutParts(s, values) !== String(s);
      const accessibleName = !desc.accessibleName ? '' : own ? cut(desc.accessibleName) : complete ? L.cleanText(rebuilt, 80) : M.MASKED;
      const testAttributes = {};
      for (const [k, v] of Object.entries(desc.testAttributes || {})) if (!has(v)) testAttributes[k] = v;
      return {
        ...desc, accessibleName, label: cut(desc.label), ariaLabel: cut(desc.ariaLabel), placeholder: cut(desc.placeholder), title: cut(desc.title),
        text: !desc.text ? '' : complete ? L.cleanText(rebuilt) : M.MASKED, name: has(desc.name) ? '' : desc.name, id: has(desc.id) ? '' : desc.id, testAttributes,
        // Locators made from the element's text (text, a role name taken from it, label) are dropped; a role name given by
        // aria-label stays when it holds no value and the inspection was complete. Structural ones (id, CSS, test id,
        // field wrapper) come from attributes and stay unless they hold a value.
        candidates: (desc.candidates || []).filter((c) => {
          if (c.strategy === 'text') return false;
          if (c.strategy === 'role' || c.strategy === 'label') return complete && own && !has(c.name) && !has(c.value);
          return ![c.value, c.name, c.css, c.scope && c.scope.name].some(has);
        }),
        masked: true,
      };
    }
    const pats = values.map(valuePattern);
    const holds = (s) => s != null && s !== '' && pats.some((p) => p.test(String(s)));
    const name = withoutValues(L.nameWithoutOwnText(el), values);
    const label = desc.label ? withoutValues(L.labelWithoutOwnText(el), values) : '';
    const testAttributes = {};
    for (const [k, v] of Object.entries(desc.testAttributes || {})) if (!holds(v)) testAttributes[k] = v;
    const candidates = (desc.candidates || []).filter((c) => {
      if (c.strategy === 'text') return false; // the combobox's own text is its value
      if (c.strategy === 'role' && c.name !== name) return false; // its name held the value
      if (c.strategy === 'label' && c.value !== label) return false;
      return ![c.value, c.name, c.css, c.scope && c.scope.name].some(holds);
    });
    return {
      ...desc, accessibleName: name, label, ariaLabel: withoutValues(desc.ariaLabel, values), placeholder: withoutValues(desc.placeholder, values),
      title: withoutValues(desc.title, values), text: blank(desc.text), name: withoutValues(desc.name, values), id: holds(desc.id) ? '' : desc.id,
      testAttributes, candidates, masked: true,
    };
  }

  /** REC-03 The descriptor of an event's element, masked as decisions 124 and 125 require. */
  function describeFor(el) {
    const desc = describe(el);
    const choice = choiceMasking(el);
    return { desc: choice ? maskTarget(desc, el, choice) : desc, choice };
  }

  /** SEC-02 decision 124 The combobox a masked option was chosen in, by its name without its value. */
  function optionOf(choice) {
    // Decision 131: no combobox owns the list: the list is named, by its own name (never by an option's value).
    if (!choice.boxes.length) {
      const list = choice.list;
      const name = list ? L.cleanText(list.getAttribute('aria-label') || labelledByText(list) || '', 80) : '';
      return { role: list ? 'listbox' : 'option', name };
    }
    const named = choice.boxes.map((b) => ({ b, name: withoutValues(L.nameWithoutOwnText(b), comboboxValues(b)) })).filter((x) => x.name);
    // A combobox with a name first, else any control with one (the textbox inside an ARIA 1.0 combobox).
    const pick = named.find((x) => L.roleOf(x.b) === 'combobox') || named[0];
    return pick ? { role: L.roleOf(pick.b), name: pick.name } : { role: 'combobox', name: '' };
  }

  function emit(type, el, extra) {
    const described = el ? describeFor(el) : null;
    const desc = described ? described.desc : null;
    const choice = described && described.choice;
    // REC-13: any other step ends a date-picker interaction.
    // REC-06 / REC-10 automatic steps (observations, page errors) never end an interaction.
    const autoStep = type === 'observe' || type === 'consoleError';
    if (!autoStep && !(type === 'click' && picker.inPicker)) { picker.clicks = 0; picker.el = null; picker.opener = false; }
    // Owner decision 28: the last user step, so a picker's opener click can be folded into "Pick date".
    if (!autoStep) lastUserStep = { type, el, at: Date.now() };
    if (!autoStep) sweepTies(); // decision 141 (F3): an editor hidden since the last step is no longer tied
    const base = {
      type,
      ts: Date.now(),
      url: location.href,
      lang: document.documentElement ? document.documentElement.lang || '' : '',
      frame: { isTop, url: location.href },
      target: desc,
      ...cpqScreenTag(),
      ...extra(desc),
      // SEC-02 decision 124: a masked choice says which field it was made in; its value is nowhere in the event.
      ...(choice && choice.kind === 'option' ? { masked: true, optionOf: optionOf(choice) } : {}),
    };
    const go = (fp) => send({ type: 'cs:event', event: { ...base, framePath: fp } });
    if (framePathValue) go(framePathValue);
    else framePathPromise.then(go);
  }

  function valueOf(el) {
    return el.isContentEditable ? el.innerText : el.value;
  }

  /** REC-01 change: one event per committed value (merging happens in the worker). */
  function recordChange(el) {
    // Decision 134: a commit (key, change or the timer itself) settles a pending rich text commit.
    if (editableTimers.has(el)) { clearTimeout(editableTimers.get(el)); editableTimers.delete(el); }
    if (cancelledEditors.has(el)) return;
    if (commitSpecial(el)) return;
    const v = valueOf(el);
    if (recordedValue.get(el) === v) return;
    recordedValue.set(el, v);
    emit('change', el, (desc) => maskedValue(el, desc, v));
  }

  /**
   * Components (Lightning date pickers, lookups, comboboxes) commit values from script and dispatch a synthetic
   * "change". Accept those only right after a real user gesture (transient activation); everything else must be trusted.
   */
  function acceptable(e) {
    if (e.isTrusted) return true;
    if (e.type !== 'change') return false;
    const ua = navigator.userActivation;
    return !!(ua && ua.isActive);
  }

  function onEvent(e) {
    if (!state.recording || !acceptable(e) || handled.has(e)) return;
    if (isOwnUi(e)) return;
    const raw = realTarget(e);
    if (!raw) return;
    handled.add(e);
    try {
      switch (e.type) {
        case 'click': return onClick(raw);
        case 'change': return onChange(raw);
        case 'input': return onInput(raw);
        case 'submit': return emit('submit', raw, () => ({}));
        case 'keydown': return onKeydown(/** @type {KeyboardEvent} */ (e), raw);
        case 'dblclick': return onDblclick(raw);
        case 'focusin': return onFocusIn(raw);
        case 'dragstart': return onDragStart(raw);
        case 'drop': return onDrop(raw);
        case 'pointerdown': return onPointerDown(/** @type {PointerEvent} */ (e), raw);
        case 'pointerup': return onPointerUp(/** @type {PointerEvent} */ (e));
        case 'pointerover': return onPointerOver(raw);
        case 'pointerout': return onPointerOut(/** @type {PointerEvent} */ (e));
        default: return undefined;
      }
    } catch {
      return undefined; // never break the page (NFR-04)
    }
  }

  function onClick(raw) {
    if (suppressClick) return; // the click that ends a pointer drag (same task as its pointerup)
    cancelHover();
    const el = interactiveAncestor(raw);
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || '';
    if (tag === 'select' || tag === 'option') return;
    if (tag === 'input' && ['checkbox', 'radio'].includes((el.type || '').toLowerCase())) return; // recorded as "check"
    // REC-13 pickDate: clicks inside a date picker are tagged; a value change on its input folds them into one step.
    const dp = I.datePickerOf(el, state.cfg);
    if (dp) {
      // Owner decision 28: the click just before the first picker click opened it when it was in the same date field.
      if (picker.clicks === 0) {
        const prev = lastUserStep;
        picker.opener = !!(prev && prev.type === 'click' && prev.el && Date.now() - prev.at < 10000
          && !I.datePickerOf(prev.el, state.cfg) && I.sameDateField(prev.el, dp, state.cfg));
      }
      picker.inPicker = true;
      picker.clicks++;
      picker.el = dp;
      emit('click', el, () => ({ inDatePicker: true }));
      picker.inPicker = false;
      return;
    }
    if (isTextEntry(el) && role !== 'combobox') return; // recorded as "change"
    if (tag === 'label') {
      const ctl = /** @type {HTMLLabelElement} */ (el).control;
      if (ctl) return; // the click is replayed on the control
    }
    // REC-14 inside a grid: the click that opens a cell editor is not a step; buttons and links keep the row context.
    const gi = gridInfo(el);
    if (gi && gi.row && !gi.isHeaderRow) {
      if (I.isEditTrigger(el, state.cfg)) {
        retie(gi); // decision 141 (F3): an editor reused for a column that is not sensitive is untied
        pendingCell = { info: gi, oldValue: cellValueOf(gi.cell, el), at: Date.now(), editor: null };
        return;
      }
      if (!isGridAction(el, tag, role)) return;
      emit('click', el, () => ({ ...rowContext(gi), ...cpqAction(el) }));
      return;
    }
    emit('click', el, () => cpqAction(el));
  }

  function onChange(el) {
    const tag = el.tagName.toLowerCase();
    // REC-13 upload: file names and sizes only, never contents.
    if (tag === 'input' && (el.type || '').toLowerCase() === 'file') {
      emit('upload', el, (desc) => {
        const masked = maskedValue(el, desc, 'x').masked && !state.maskAllTyped;
        const files = Array.from(el.files || []).slice(0, 20).map((f) => ({ name: masked ? M.MASKED : f.name, size: f.size }));
        return { files, masked };
      });
      return;
    }
    if (tag === 'select') {
      const sel = /** @type {HTMLSelectElement} */ (el);
      const labels = Array.from(sel.selectedOptions || []).map((o) => L.cleanText(o.textContent));
      emit('select', el, (desc) => {
        const m = maskedValue(el, desc, sel.value);
        return { value: m.value, label: m.masked ? M.MASKED : labels.join(', '), masked: m.masked };
      });
      return;
    }
    if (tag === 'input' && ['checkbox', 'radio'].includes((el.type || '').toLowerCase())) {
      // REC-14: a data checkbox under a column header is a grid edit; a row-selection checkbox keeps its row.
      const gi = gridInfo(el);
      if (gi && gi.row && !gi.isHeaderRow && gi.column) {
        emit('gridEdit', el, (desc) => {
          // SEC-02 decision 140: the state is masked when the column (header or field) or the checkbox itself is
          // sensitive. "Mask all typed values" alone keeps it, as `check` steps and the snapshot do (decision 125).
          const masked = columnSensitive(gi.column, gi.columnField) || fieldSensitive(el, desc);
          const oldValue = el.checked ? 'unchecked' : 'checked';
          const newValue = el.checked ? 'checked' : 'unchecked';
          return { ...rowContext(gi), column: gi.column, columnField: gi.columnField, oldValue: masked ? M.MASKED : oldValue, newValue: masked ? M.MASKED : newValue, ...(masked ? { masked: true } : {}) };
        });
        if (inCpqFrame()) scheduleLines();
        return;
      }
      emit('check', el, () => ({ checked: !!el.checked, ...(gi && gi.row && !gi.isHeaderRow ? rowContext(gi) : {}) }));
      return;
    }
    if (isTextEntry(el) || tag === 'input') recordChange(el);
  }

  function onInput(el) {
    // Decision 134: the user typed into this field (a key may commit it even without a value seen at focus).
    const host = editHost(el);
    typedIn.add(host);
    // Rich text has no change event: commit after 600 ms of no typing.
    if (!el.isContentEditable) return;
    clearTimeout(editableTimers.get(host));
    editableTimers.set(host, setTimeout(() => recordChange(host), 600));
  }

  function onKeydown(e, el) {
    if (!['Enter', 'Escape', 'Tab'].includes(e.key)) return;
    // REC-14: keys inside a grid cell editor commit or cancel the edit; they are not steps of their own.
    const gi = gridInfo(el);
    const editing = (gi && gi.row && !gi.isHeaderRow) || inPendingGrid(gi);
    if (editing && e.key === 'Escape') {
      // Cancelled: Chrome may still fire "change" when the editor is removed; that is not a step.
      pendingCell = null;
      cancelledEditors.add(el);
      return;
    }
    // Commit a pending value first so the step order is "enter value, press key". Decision 134: only a value the user
    // changed; `recordChange` compares with the value the field held at focus (`onFocusIn`) or at Start (`resetValues`).
    // A field without such a value (focus the recorder did not see) is committed only when the user typed into it.
    if (isTextEntry(el) && (recordedValue.has(el) || typedIn.has(el))) recordChange(el);
    if (editing && isTextEntry(el)) return;
    emit('keydown', el, () => ({ key: e.key }));
  }

  // ------------------------------------------------------------ REC-13 / REC-14 / SF-06

  let suppressClick = false;
  /** @type {{el:Element, x:number, y:number, textEntry:boolean}|null} */
  let pointerStart = null;
  /** @type {{el:Element}|null} */
  let nativeDrag = null;
  /** @type {{el:Element, before:Set<Element>, timer:any, poll:any, done:boolean}|null} */
  let hover = null;
  const picker = { clicks: 0, el: /** @type {Element|null} */ (null), inPicker: false, opener: false };
  /** @type {{type:string, el:Element|null, at:number}|null} */
  let lastUserStep = null;
  /**
   * REC-14 a cell editor opened by an edit trigger (datatable pencil): the next change in that grid is its edit. Decision
   * 140: `editor` is the text entry focused first after the trigger, outside its row.
   */
  let pendingCell = null;
  /**
   * SEC-02 decision 141 (F3) Edit-trigger editors tied to a grid column sensitive by header or field: editor -> {grid,
   * oldValue}. A tied editor stays masked while it is in the page and visible, whatever the pending edit's state
   * (`pendingCell` is cleared by a commit and by Escape, and the page may keep the editor shown). Cleared at Start and Stop.
   * @type {Map<Element, {grid: Element, oldValue: string}>}
   */
  let ties = new Map();
  /** REC-14 value of a grid control when it got focus, so the edit records old and new values. */
  const gridOld = new WeakMap();
  /** REC-14 editors cancelled with Escape (until they get focus again). */
  const cancelledEditors = new WeakSet();

  /**
   * REC-14 Is a control the editor of the pending cell? The editor may sit outside the cell's grid element (a
   * datatable renders its edit panel at table level), so nested grid roots count as the same grid.
   */
  function inPendingGrid(gi) {
    if (!pendingCell) return false;
    if (Date.now() - pendingCell.at > 120000) { pendingCell = null; return false; }
    if (!gi) return true;
    if (gi.row) return false;
    const p = pendingCell.info.grid;
    return I.composedContains(gi.grid, p) || I.composedContains(p, gi.grid);
  }

  /**
   * SEC-02 decision 131 Is a grid cell's value masked: its column is sensitive by header or field, or it holds a typed value
   * while "Mask all typed values" is on. Such a cell never names a row (`chooseRowKey`).
   */
  function cellMasked(cell) {
    return columnSensitive(cell.header, cell.field) || (state.maskAllTyped && !!cell.editable);
  }

  /**
   * SEC-02 decisions 131 and 140 Is a grid column sensitive by its header or its field (`field` API name)? A value in such
   * a column is masked whatever the control that holds it carries: the CPQ editor input of decision 138 has no attribute
   * of its own.
   */
  function columnSensitive(header, field) {
    return M.isSensitiveField({ label: header || '', name: field || '' }, state.sensitive);
  }

  /**
   * SEC-02 decision 140 A control whose value belongs to a grid column sensitive by header or field: in a row of that
   * column, or the open editor of an edit-trigger edit in it (`pendingEditorMasked`).
   */
  function gridColumnMasked(el) {
    const gi = gridInfo(el);
    if (gi && gi.row) return !gi.isHeaderRow && columnSensitive(gi.column, gi.columnField);
    return pendingEditorMasked(el);
  }

  /**
   * SEC-02 decision 140 The editor of an edit-trigger edit (REC-14 `pendingCell`) in a column sensitive by header or field,
   * shown outside its row: any editable in that grid but in no row, and the text entry that took the focus after the
   * trigger was clicked (`pendingCell.editor`, which may be drawn outside the grid). The recorder takes the next change of
   * either as that cell's edit (`commitSpecial`).
   */
  function pendingEditorMasked(el) {
    // Decision 141 (F3): an editor tied to a sensitive column, while it is in the page and visible.
    if (ties.has(el)) {
      if (el.isConnected && L.isVisible(el)) return true;
      ties.delete(el);
    }
    if (!pendingCell || !columnSensitive(pendingCell.info.column, pendingCell.info.columnField)) return false;
    if (el === pendingCell.editor) return true;
    const gi = gridInfo(el);
    return !!gi && !gi.row && inPendingGrid(gi);
  }

  /** SEC-02 decision 141 (F3) Tie an edit-trigger editor to the edit it serves: masked when that column is sensitive. */
  function tieEditor(el, info, oldValue) {
    if (columnSensitive(info.column, info.columnField)) ties.set(el, { grid: info.grid, oldValue: oldValue || '' });
    else ties.delete(el);
  }

  /**
   * SEC-02 decision 141 (F3) An edit trigger opens a new edit in `info`'s grid. When its column is not sensitive, the editors
   * tied in that grid (nested grid roots count as the same grid) are untied: the editor is being reused, and its next value
   * is not the sensitive column's. When it is sensitive, they stay tied.
   */
  function retie(info) {
    if (columnSensitive(info.column, info.columnField)) return;
    for (const [el, t] of [...ties]) if (I.composedContains(t.grid, info.grid) || I.composedContains(info.grid, t.grid)) ties.delete(el);
  }

  /** SEC-02 decision 141 (F3) An editor that is hidden or removed is no longer tied (shown again, it follows its next edit). */
  function sweepTies() {
    for (const el of [...ties.keys()]) if (!el.isConnected || !L.isVisible(el)) ties.delete(el);
  }

  /** REC-14 Where an element sits in a grid, with decision 131's row-name rule. */
  function gridInfo(el) {
    return I.gridCellInfo(el, state.cfg, cellMasked);
  }

  function rowContext(gi) {
    return { rowKey: gi.rowKey, rowKeyFrom: gi.rowKeyFrom, rowKeyColumn: gi.rowKeyColumn, rowLabel: gi.rowLabel, gridName: gi.gridName };
  }

  function isGridAction(el, tag, role) {
    return tag === 'button' || tag === 'a' || ['button', 'link', 'menuitem', 'tab', 'option'].includes(role);
  }

  /** REC-14 a cell's value without the edit trigger's own text. */
  function cellValueOf(cell, trigger) {
    if (!cell) return '';
    const ctl = cell.querySelector && cell.querySelector('input,select,textarea');
    if (ctl) return I.controlValue(ctl);
    const clone = cell.cloneNode(true);
    for (const n of clone.querySelectorAll('button,.slds-assistive-text')) n.remove();
    return I.clean(clone.textContent);
  }

  /**
   * REC-13 / REC-14 Commit a value as a date pick or a grid edit instead of a plain change. Returns true when handled.
   */
  function commitSpecial(el) {
    const v = valueOf(el);
    if (picker.clicks > 0 && picker.el && I.sameDateField(el, picker.el, state.cfg)) {
      if (recordedValue.get(el) === v) return true;
      recordedValue.set(el, v);
      const n = picker.clicks;
      const opener = picker.opener;
      emit('pickDate', el, (desc) => ({ ...maskedValue(el, desc, v), pickerClicks: n, ...(opener ? { foldOpener: true } : {}) }));
      return true;
    }
    const gi = gridInfo(el);
    if (gi && gi.row && !gi.isHeaderRow) return recordGridEdit(el, gi, null);
    if (inPendingGrid(gi)) {
      const p = pendingCell;
      pendingCell = null;
      // Decision 141 (F3): the committed editor stays masked while it is shown; a field outside the grid that is not the
      // editor focused after the trigger is never tied (it is not that column's editor).
      if (el === p.editor || gi) tieEditor(el, p.info, p.oldValue);
      return recordGridEdit(el, p.info, p.oldValue);
    }
    return false;
  }

  /** REC-14 One gridEdit with old and new values; nothing when the value did not change. */
  function recordGridEdit(el, gi, oldOverride) {
    const newV = I.controlValue(el);
    const oldV = oldOverride != null ? oldOverride : gridOld.has(el) ? gridOld.get(el) : String(el.defaultValue ?? '');
    if (newV === oldV) return true;
    gridOld.set(el, newV);
    recordedValue.set(el, valueOf(el));
    emit('gridEdit', el, (desc) => {
      const m = maskedValue(el, desc, newV);
      // SEC-02 decision 140: a column sensitive by its header or field masks the edit too (both values).
      const masked = m.masked || columnSensitive(gi.column, gi.columnField);
      return {
        ...rowContext(gi),
        column: gi.column || desc.label || desc.accessibleName || '',
        columnField: gi.columnField,
        oldValue: masked ? M.MASKED : oldV,
        newValue: masked ? M.MASKED : m.value,
        masked,
      };
    });
    if (inCpqFrame()) scheduleLines();
    return true;
  }

  /** REC-01 / REC-14 decision 134 A field's value when it gets focus is the value a key or a change is compared with. */
  function onFocusIn(raw) {
    cancelledEditors.delete(raw);
    if (isTextEntry(raw)) {
      const host = editHost(raw);
      // Decision 134 (correction): rich text left and refocused before its 600 ms commit keeps the value from before the
      // edit, so the pending edit is still seen as changed and committed once (by the timer or a key).
      if (!editableTimers.has(host)) {
        recordedValue.set(host, valueOf(host));
        typedIn.delete(host);
      }
    }
    // Decision 140: the first text entry focused after an edit trigger, outside the trigger's row, is that cell's editor.
    if (pendingCell && !pendingCell.editor && isTextEntry(raw)) {
      const pg = gridInfo(raw);
      if (!(pg && pg.row) && inPendingGrid(pg)) {
        pendingCell.editor = raw;
        tieEditor(raw, pendingCell.info, pendingCell.oldValue); // decision 141 (F3)
      }
    }
    const tag = raw.tagName.toLowerCase();
    if (!['input', 'select', 'textarea'].includes(tag) || gridOld.has(raw)) return;
    const gi = gridInfo(raw);
    if (gi && gi.row) gridOld.set(raw, I.controlValue(raw));
  }

  /** REC-13 dblclick: the worker folds the two clicks before it into this step. */
  function onDblclick(raw) {
    const el = interactiveAncestor(raw);
    if (gridInfo(el) && !isGridAction(el, el.tagName.toLowerCase(), el.getAttribute('role') || '')) return; // opens a cell editor
    emit('dblclick', el, () => ({}));
  }

  /** REC-13 hover: the pointer rests 600 ms on a candidate and a menu, tooltip or dialog appears within 1 s. */
  function onPointerOver(raw) {
    if (state.assertMode) return;
    const cand = I.hoverCandidate(raw);
    if (!cand || (hover && hover.el === cand)) return;
    cancelHover();
    const before = new Set(I.visiblePopups([...attachedRoots], L.isVisible, isOwnHost));
    const h = { el: cand, before, timer: null, poll: null, done: false };
    h.timer = setTimeout(() => {
      const until = Date.now() + I.HOVER_POPUP_MS;
      h.poll = setInterval(() => {
        if (hover !== h || h.done) { clearInterval(h.poll); return; }
        const fresh = I.visiblePopups([...attachedRoots], L.isVisible, isOwnHost).filter((p) => !h.before.has(p));
        if (fresh.length) {
          h.done = true;
          clearInterval(h.poll);
          emit('hover', h.el, () => ({ popup: fresh[0].getAttribute('role') }));
        } else if (Date.now() > until) clearInterval(h.poll);
      }, 100);
    }, I.HOVER_REST_MS);
    hover = h;
  }

  function onPointerOut(e) {
    if (!hover) return;
    const to = /** @type {any} */ (e.relatedTarget);
    if (to && hover.el.contains(to)) return;
    if (hover.done) { hover = null; return; }
    cancelHover();
  }

  function cancelHover() {
    if (!hover) return;
    clearTimeout(hover.timer);
    clearInterval(hover.poll);
    hover = null;
  }

  /** REC-13 drag: native drag and drop. */
  function onDragStart(raw) {
    cancelHover();
    pointerStart = null;
    nativeDrag = { el: raw.closest('[draggable="true"],[role=listitem],li,[role=row]') || interactiveAncestor(raw) };
  }

  function dropTargetOf(raw) {
    return raw.closest('[role=listitem],li,[role=row],[role=gridcell],[role=region],[role=list],[aria-dropeffect],[dropzone]') || raw;
  }

  function onDrop(raw) {
    if (!nativeDrag) return;
    const src = nativeDrag.el;
    nativeDrag = null;
    const target = dropTargetOf(raw);
    if (target === src || src.contains(target)) return;
    emit('drag', src, () => ({ dropTarget: describeFor(target).desc, method: 'native' }));
  }

  /** REC-13 pointer drag: pointerdown, then pointerup on another element more than 30 px away (no text selected). */
  function onPointerDown(e, raw) {
    cancelHover();
    nativeDrag = null;
    if (e.button !== 0) { pointerStart = null; return; }
    const el = raw.closest('[draggable="true"],[role=listitem],li,[role=row]') || interactiveAncestor(raw);
    pointerStart = { el, x: e.clientX, y: e.clientY, textEntry: isTextEntry(raw) || isTextEntry(el) };
  }

  function onPointerUp(e) {
    const s = pointerStart;
    pointerStart = null;
    if (!s || nativeDrag || s.textEntry) return;
    if (I.distance(s, { x: e.clientX, y: e.clientY }) <= I.DRAG_MIN_PX) return;
    const sel = window.getSelection ? String(window.getSelection()) : '';
    if (sel.trim()) return;
    const under = deepElementFromPoint(e.clientX, e.clientY);
    if (!under) return;
    const target = dropTargetOf(under);
    if (target === s.el || s.el.contains(target) || target.contains(s.el)) return;
    // Chrome dispatches the click right after pointerup in the same task: ignore only that one.
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    emit('drag', s.el, () => ({ dropTarget: describeFor(target).desc, method: 'pointer' }));
  }

  /** SF-06 Is this frame the CPQ Quote Line Editor? */
  function inCpqFrame() {
    return I.isCpqFrame(location, state.cfg);
  }

  function cpqScreenTag() {
    if (!state.recording || !inCpqFrame()) return {};
    const screen = I.cpqScreen([...attachedRoots], state.cfg, L.isVisible);
    return screen ? { cpqScreen: screen } : {};
  }

  /**
   * SF-06 A click on a configured line editor action is recorded as that named step. `el` comes from
   * composedPath()[0] (realTarget). An action selector matches the control or an element around it, across open
   * shadow roots: on the real editor the control is paper-button#mainButton inside the shadow root of
   * sb-custom-action[name="<label>"], and line actions are buttons inside sf-line-actions' shadow root (2026-12-12).
   */
  function cpqAction(el) {
    if (!inCpqFrame()) return {};
    const screen = I.cpqScreen([...attachedRoots], state.cfg, L.isVisible);
    const name = I.matchCpqAction(L.accessibleName(el), (s) => I.insideMatch(el, s), screen, state.cfg.cpq);
    if (name) scheduleLines();
    return name ? { cpqAction: name } : {};
  }

  /** SF-06 Line editor snapshot from this frame, debounced, sent to the worker. */
  let linesTimer = null;
  function scheduleLines() {
    clearTimeout(linesTimer);
    linesTimer = setTimeout(() => {
      if (!state.recording) return;
      try {
        const grid = I.lineEditorGrid([...attachedRoots], state.cfg, L.isVisible);
        if (!grid) return;
        const snap = I.lineSnapshot(grid, state.cfg, L.isVisible, { masked: cellMasked, maskAllTyped: state.maskAllTyped });
        if (snap && snap.lines.length) send({ type: 'cs:lines', snapshot: { ...snap, product: 'cpq', url: location.href } });
      } catch { /* never break the page (NFR-04) */ }
    }, 800);
  }

  // ------------------------------------------------------------ SF-04 / SF-05 snapshot (top frame)

  function visible(el) {
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function firstText(roots, selectors) {
    for (const sel of selectors) {
      for (const r of roots) {
        let list;
        try { list = r.querySelectorAll(sel); } catch { continue; }
        for (const el of list) {
          if (!visible(el)) continue;
          const t = L.cleanText(el.getAttribute('title') || el.innerText || el.textContent);
          if (t) return t;
        }
      }
    }
    return '';
  }

  function allTexts(roots, selectors, cap) {
    const out = [];
    for (const sel of selectors) {
      for (const r of roots) {
        let list;
        try { list = r.querySelectorAll(sel); } catch { continue; }
        for (const el of list) {
          if (out.length >= cap) return out;
          if (!visible(el)) continue;
          const t = L.cleanText(L.accessibleName(el) || el.getAttribute('title') || el.textContent);
          if (t && !out.includes(t)) out.push(t);
        }
      }
    }
    return out;
  }

  // SF-05 / owner decision 120: a picklist is a button of role combobox, not a <select> (Stage, read on a Developer Edition org
  // on 2026-12-17). Its value is the button's own text, never its label, its option list or an error text beside it.
  const PICKLIST = 'button[role=combobox]';

  function picklistState(button) {
    return { value: L.cleanText(button.innerText || button.textContent, 200), readOnly: button.disabled || button.getAttribute('aria-disabled') === 'true' };
  }

  /** SF-05 decision 120 Label and required marker of a picklist outside a field wrapper. */
  function picklistLabel(button) {
    const ids = (button.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    const root = /** @type {Document|ShadowRoot} */ (button.getRootNode());
    const parts = ids.length ? ids.map((id) => root.getElementById(id)).filter(Boolean) : Array.from(button.labels || []);
    // A label that holds the button, or names it as a part, would end with the chosen value: that is not label text
    // (SEC-02). Decision 124: the button's text is left out before the label is cut, so no part of the value remains.
    const label = L.labelWithoutOwnText(button);
    return { label, required: button.getAttribute('aria-required') === 'true' || parts.some((n) => matchesAny(n, state.cfg.field.required)) };
  }

  /** SF-05 The value of one field wrapper, and the control it was read from: `input`, or `picklist` (decision 120). */
  function fieldValue(container) {
    const input = container.querySelector('input:not([type=hidden]),select,textarea');
    if (input) {
      if (input.tagName === 'SELECT') {
        return { value: Array.from(input.selectedOptions || []).map((o) => L.cleanText(o.textContent)).join(', '), input };
      }
      if (input.type === 'checkbox' || input.type === 'radio') return { value: input.checked ? 'checked' : 'unchecked', input };
      return { value: input.value, input };
    }
    const picklist = Array.from(container.querySelectorAll(PICKLIST)).find(visible);
    if (picklist) return { value: picklistState(picklist).value, input: null, picklist };
    for (const sel of state.cfg.field.value) {
      const v = container.querySelector(sel);
      if (v) return { value: L.cleanText(v.innerText || v.textContent, 200), input: null };
    }
    return { value: '', input: null };
  }

  function matchesAny(container, selectors) {
    return selectors.some((s) => { try { return !!container.querySelector(s) || container.matches(s); } catch { return false; } });
  }

  /**
   * SF-05 decision 124 The field wrappers of the page, those inside a visible dialog first (the last dialog first), then
   * the rest in page order. An Edit dialog over a record page holds the values being edited; the page behind still shows
   * the old ones, and it comes first in the page (org check A, decision 127).
   */
  function wrappersDialogFirst(roots) {
    const cfg = state.cfg;
    const all = [];
    for (const r of roots) {
      try { all.push(...r.querySelectorAll(`[${cfg.selectionNameAttr}^="${L.cssAttr(cfg.recordFieldPrefix)}"]`)); } catch { /* skip this root */ }
    }
    const modal = ((cfg.observe && cfg.observe.modal) || []).join(',');
    if (!modal) return all;
    const dialogs = [];
    for (const r of roots) {
      try { for (const d of r.querySelectorAll(modal)) if (visible(d)) dialogs.push(d); } catch { /* skip this root */ }
    }
    if (!dialogs.length) return all;
    const rank = (c) => { const i = dialogs.indexOf(L.closestDeep(c, modal)); return i < 0 ? dialogs.length : dialogs.length - 1 - i; };
    return all.map((c, i) => ({ c, i, k: rank(c) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.c);
  }

  /**
   * SEC-02 decision 125 "Mask all typed values" also covers the value an editable control shows in the snapshot (typed
   * text, a chosen option of a select or picklist). Checkboxes and radios stay as they are, as their `check` steps do.
   */
  function typedMasked(control, readOnly) {
    if (!state.maskAllTyped || !control || readOnly) return false;
    return !(control.tagName === 'INPUT' && ['checkbox', 'radio'].includes((control.type || '').toLowerCase()));
  }

  /** SF-05 / decision 131 The drawn editable parts of a field wrapper: inputs, selects, text areas, picklists, rich text, lists. */
  const PARTS = 'input:not([type=hidden]):not([type=button]):not([type=submit]),select,textarea,[role=combobox],[role=textbox],[role=listbox],[contenteditable=""],[contenteditable="true"]';
  function editableParts(c) {
    let list = [];
    try { list = Array.from(c.querySelectorAll(PARTS)); } catch { list = []; }
    return list.filter((p) => visible(p));
  }

  /** SEC-02 decision 131 Is one part of a field sensitive by its own evidence (a compound field's "Card Number" part)? */
  function partSensitive(p) {
    if (p.matches(COMBOBOX)) return comboboxSensitive(p);
    if (p.matches('[role=listbox]')) return listSensitive(p);
    return M.isSensitiveField({
      inputType: (p.getAttribute('type') || '').toLowerCase(), name: p.getAttribute('name') || '', id: p.id || '', label: L.labelText(p) || '',
      ariaLabel: p.getAttribute('aria-label') || '', placeholder: p.getAttribute('placeholder') || '',
    }, state.sensitive);
  }

  /** SF-05 visible record fields, capped at 120. */
  function recordFields(roots) {
    const cfg = state.cfg;
    const attr = cfg.selectionNameAttr;
    const fields = [];
    const seen = new Set();
    const covered = new Set();
    const wrapped = new Map(); // field wrapper name -> the label it is listed with
    for (const c of wrappersDialogFirst(roots)) {
      if (fields.length >= 120) return fields;
      if (!visible(c)) continue;
      const tsn = c.getAttribute(attr);
      if (seen.has(tsn)) {
        // Decision 124: the same field again (the page behind a dialog, or an earlier dialog): its controls are not
        // listed a second time by the fallback below.
        for (const x of c.querySelectorAll('input,select,textarea,' + PICKLIST)) covered.add(x);
        continue;
      }
      seen.add(tsn);
      const rest = tsn.slice(cfg.recordFieldPrefix.length);
      const dot = rest.indexOf('.');
      const object = dot > 0 ? rest.slice(0, dot) : '';
      const apiName = dot > 0 ? rest.slice(dot + 1) : rest;
      let label = '';
      for (const sel of cfg.field.label) {
        const l = c.querySelector(sel);
        if (l) { label = L.cleanText(l.innerText || l.textContent).replace(/^\*\s*/, ''); break; }
      }
      const { value, input, picklist } = fieldValue(c);
      if (input || picklist) covered.add(input || picklist);
      wrapped.set(tsn, label);
      // Decision 131: the editable parts of the field (a compound field's inputs, rich text, a multi-select's lists).
      const parts = editableParts(c);
      const readOnly = input ? !!(input.readOnly || input.disabled) : picklist ? picklistState(picklist).readOnly : parts.length ? false : !matchesAny(c, cfg.field.editButton);
      const required = matchesAny(c, cfg.field.required);
      // Decision 141 (F2): a wrapper in a grid column sensitive by header or field (or a masked edit-trigger editor) is
      // masked by the column, as the fallback below masks it; the field-level rules are unchanged.
      const sensitive = M.isSensitiveField({ inputType: input ? input.type : '', name: apiName, label }, state.sensitive) || parts.some(partSensitive)
        || typedMasked(input || picklist || parts[0], readOnly) || [c, input, picklist, ...parts].some((x) => x && gridColumnMasked(x));
      fields.push({ label, apiName, object, required, readOnly, value: sensitive ? M.MASKED : L.cleanText(value, 200) });
    }
    // Fallback: labelled form controls outside data-target-selection-name containers (forms, modals), picklists included.
    for (const r of roots) {
      let list;
      try { list = r.querySelectorAll('input:not([type=hidden]):not([type=button]):not([type=submit]),select,textarea,' + PICKLIST); } catch { continue; }
      for (const input of list) {
        if (fields.length >= 120) return fields;
        if (covered.has(input) || !visible(input)) continue;
        const picklist = input.matches(PICKLIST) ? { ...picklistState(input), ...picklistLabel(input) } : null;
        const label = picklist ? picklist.label : L.labelText(input);
        if (!label) continue;
        // Decision 120: a picklist inside a wrapper that is already listed under this label is the same field.
        const box = picklist && input.closest(`[${attr}]`);
        if (box && wrapped.get(box.getAttribute(attr)) === label) continue;
        const key = 'label:' + label;
        if (seen.has(key)) continue;
        seen.add(key);
        let value = picklist ? picklist.value : input.value;
        if (input.tagName === 'SELECT') value = Array.from(input.selectedOptions || []).map((o) => L.cleanText(o.textContent)).join(', ');
        if (input.type === 'checkbox' || input.type === 'radio') value = input.checked ? 'checked' : 'unchecked';
        const sensitive = M.isSensitiveField({ inputType: input.type, name: input.name, id: input.id, label }, state.sensitive)
          || typedMasked(input, picklist ? picklist.readOnly : !!(input.readOnly || input.disabled)) || gridColumnMasked(input);
        fields.push({
          label, apiName: '', object: '', required: picklist ? picklist.required : !!(input.required || input.getAttribute('aria-required') === 'true'),
          readOnly: picklist ? picklist.readOnly : !!(input.readOnly || input.disabled), value: sensitive ? M.MASKED : L.cleanText(value, 200),
        });
      }
    }
    return fields;
  }

  function visibleButtons(roots, cap) {
    const out = [];
    for (const r of roots) {
      let list;
      try { list = r.querySelectorAll('button,[role=button],input[type=button],input[type=submit]'); } catch { continue; }
      for (const b of list) {
        if (out.length >= cap) return out;
        if (isOwnHost(b) || !visible(b)) continue;
        // SEC-02 decision 124: a picklist button's name never includes its own text (the chosen value), whatever names it.
        const name = b.matches(PICKLIST) ? L.nameWithoutOwnText(b) : L.accessibleName(b);
        if (name && !out.includes(name)) out.push(name);
      }
    }
    return out;
  }

  function visibleLinks(roots, cap) {
    const out = [];
    const seen = new Set();
    for (const r of roots) {
      let list;
      try { list = r.querySelectorAll('a[href]'); } catch { continue; }
      for (const a of list) {
        if (out.length >= cap) return out;
        if (!visible(a)) continue;
        const href = a.getAttribute('href') || '';
        if (/^javascript:/i.test(href)) continue;
        const text = L.accessibleName(a);
        if (!text) continue;
        let path = '';
        try { const u = new URL(href, location.href); path = u.origin === location.origin ? u.pathname : u.origin + u.pathname; } catch { path = ''; }
        const k = text + '|' + path;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ text, href: path });
      }
    }
    return out;
  }

  /** SF-04 context + SF-05 snapshot. NFR-02 caps: fields 120, links 40, buttons 60, text 80. */
  function takeSnapshot() {
    const t0 = performance.now();
    sweepTies(); // decision 141 (F3)
    const roots = collectRoots(document);
    const cfg = state.cfg;
    const urlCtx = TW.sfUrl.parseSfUrl(location.href, cfg);
    const c = cfg.context;
    const context = {
      ...urlCtx,
      recordName: firstText(roots, c.recordName),
      appName: firstText(roots, c.appName),
      activeTab: firstText(roots, c.activeTab),
      pathCurrent: firstText(roots, c.pathCurrent),
      pathStages: allTexts(roots, c.pathStages, 15),
      lang: document.documentElement.lang || '',
      quickActions: allTexts(roots, c.quickActions, 20),
      relatedLists: allTexts(roots, c.relatedLists, 30),
    };
    // SF-07 Revenue Cloud: a line editor grid on a Quote, Order, Contract or Asset page (owner decision 20: verify).
    let lineEditor = null;
    if ((cfg.revenueCloud.objects || []).includes(context.objectApiName)) {
      const grid = I.revenueCloudGrid(roots, cfg, L.isVisible);
      if (grid) {
        context.product = 'revenue-cloud';
        try { lineEditor = I.lineSnapshot(grid, cfg, L.isVisible, { masked: cellMasked, maskAllTyped: state.maskAllTyped }); } catch { lineEditor = null; }
      }
    }
    return {
      url: location.href,
      title: L.cleanText(document.title),
      context,
      lineEditor,
      fields: recordFields(roots),
      buttons: visibleButtons(roots, 60),
      links: visibleLinks(roots, 40),
      durationMs: Math.round(performance.now() - t0),
    };
  }

  // ------------------------------------------------------------ start

  send({ type: 'cs:hello', top: isTop, url: location.href }).then((m) => { applyState(m); if (m) setErrorCapture(state.recording && !!m.captureErrors); });
})();
