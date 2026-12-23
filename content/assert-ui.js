// REC-05 assert mode: the 10 assert types, the prefilled current value, and the in-page menu (closed shadow root).
// The pure parts (types, defaults, validation) are unit-tested and used by the worker; createAssertUi() needs a DOM
// and is only called by content.js.
//
// Dual script: no import/export. Runs as a classic content script and as an ES module (shared/dual.js).
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  /** REC-05 assert types, in menu order. */
  const ASSERT_TYPES = ['visible', 'hidden', 'textEquals', 'textContains', 'valueEquals', 'enabled', 'disabled', 'checked', 'count', 'urlContains'];
  const ASSERT_LABELS = {
    visible: 'Is visible',
    hidden: 'Is hidden',
    textEquals: 'Text equals',
    textContains: 'Text contains',
    valueEquals: 'Value equals',
    enabled: 'Is enabled',
    disabled: 'Is disabled',
    checked: 'Checked state',
    count: 'Count of matches',
    urlContains: 'URL contains',
  };
  /** What the "expected" input holds for each type: 'text', 'number', 'state' (checked or not) or none. */
  const VALUE_KIND = { textEquals: 'text', textContains: 'text', valueEquals: 'text', count: 'number', urlContains: 'text', checked: 'state' };
  const VALUE_LABELS = { textEquals: 'Expected text', textContains: 'Text to find', valueEquals: 'Expected value', count: 'Expected count', urlContains: 'URL part' };
  const EXPECTED_MAX = 300;
  /** SEC-02 decision 141: the placeholder of a masked value (`TW.masking.MASKED`; this file loads without masking.js). */
  const MASKED = '<MASKED>';

  /**
   * REC-05 The type selected when the menu opens: checkbox-like → checked; a control with a value → valueEquals;
   * an element with text → textEquals; anything else → visible.
   * @param {{checkState?:string, hasValue?:boolean, text?:string}} info
   */
  function defaultAssertType(info) {
    if (info.checkState) return 'checked';
    if (info.hasValue) return 'valueEquals';
    if (info.text) return 'textEquals';
    return 'visible';
  }

  /**
   * REC-05 The current value prefilled for a type (editable in the menu).
   * @param {string} type
   * @param {{text?:string, value?:string, checked?:boolean, count?:number, url?:string}} info
   */
  function prefillFor(type, info) {
    switch (type) {
      case 'textEquals':
      case 'textContains': return info.text || '';
      case 'valueEquals': return info.value || '';
      case 'checked': return info.checked ? 'true' : 'false';
      case 'count': return String(info.count == null ? 1 : info.count);
      case 'urlContains': return info.url || '';
      default: return '';
    }
  }

  /** REC-05 Readable one-line form of an assert ("Check text of button "Save" equals "Save""). */
  function describeAssert(type, expected, targetText) {
    const t = targetText || 'the element';
    const q = (s) => `"${String(s).replace(/"/g, '\\"')}"`;
    switch (type) {
      case 'visible': return `Check ${t} is visible`;
      case 'hidden': return `Check ${t} is hidden`;
      case 'textEquals': return `Check text of ${t} equals ${q(expected)}`;
      case 'textContains': return `Check text of ${t} contains ${q(expected)}`;
      case 'valueEquals': return `Check value of ${t} equals ${q(expected)}`;
      case 'enabled': return `Check ${t} is enabled`;
      case 'disabled': return `Check ${t} is disabled`;
      // Decision 141: a masked state (a checkbox of a sensitive grid column) says neither checked nor not checked.
      case 'checked': return expected === MASKED ? `Check ${t} state is ${q(expected)}` : `Check ${t} is ${expected === 'false' ? 'not checked' : 'checked'}`;
      case 'count': return `Check ${t} matches ${expected} element${expected === '1' ? '' : 's'}`;
      case 'urlContains': return `Check the URL contains ${q(expected)}`;
      default: return `Check ${t}`;
    }
  }

  /**
   * REC-05 Validate an `assert` event from a content script before it is stored (worker side): known type, expected
   * value cut to 300 characters, `checked` as "true"/"false", `count` as a whole number, no target for urlContains.
   */
  function normalizeAssert(e) {
    if (!e || e.type !== 'assert' || !ASSERT_TYPES.includes(e.assertType)) return null;
    let expected = String(e.expected == null ? '' : e.expected);
    const kind = VALUE_KIND[e.assertType];
    if (!kind) expected = '';
    // SEC-02 decision 141: a masked state stays <MASKED>; it is not turned into "true".
    if (kind === 'state') expected = e.masked && expected === MASKED ? MASKED : expected === 'false' ? 'false' : 'true';
    if (kind === 'number') {
      const n = Number(expected.trim());
      if (!Number.isInteger(n) || n < 0) return null;
      expected = String(n);
    }
    if (expected.length > EXPECTED_MAX) expected = expected.slice(0, EXPECTED_MAX);
    const out = { ...e, expected, auto: false, masked: !!e.masked };
    if (e.assertType === 'urlContains') out.target = null;
    return out;
  }

  // ------------------------------------------------------------------ in-page menu (content script only)

  const STYLE = `
    :host { all: initial; }
    .outline { position: fixed; z-index: 2147483646; pointer-events: none; border: 2px solid #7f56d9;
      background: rgba(127, 86, 217, .08); border-radius: 2px; display: none; }
    .menu { position: fixed; z-index: 2147483647; width: 300px; box-sizing: border-box; padding: 12px;
      font: 13px/1.4 system-ui, sans-serif; color: #101828; background: #fff; border: 1px solid #d0d5dd;
      border-radius: 8px; box-shadow: 0 8px 24px rgba(16, 24, 40, .18); }
    .menu[hidden] { display: none; }
    h2 { font: 600 14px/1.3 system-ui, sans-serif; margin: 0 0 2px; }
    .target { color: #475467; font-size: 12px; margin: 0 0 10px; overflow-wrap: anywhere; }
    label { display: block; font-weight: 600; font-size: 12px; margin: 8px 0 4px; }
    select, input { width: 100%; box-sizing: border-box; font: inherit; padding: 5px 6px; border: 1px solid #98a2b3;
      border-radius: 4px; background: #fff; color: inherit; }
    select:focus, input:focus, button:focus { outline: 2px solid #7f56d9; outline-offset: 1px; }
    .note { color: #475467; font-size: 12px; margin: 6px 0 0; }
    .row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
    button { font: 600 13px/1 system-ui, sans-serif; padding: 7px 12px; border-radius: 4px; border: 1px solid #98a2b3;
      background: #fff; color: #101828; cursor: pointer; }
    button.primary { background: #6941c6; border-color: #6941c6; color: #fff; }
    [hidden] { display: none !important; }
  `;

  /**
   * REC-05 Create the hover outline and the Alt+click menu in one closed shadow root.
   * @param {{onRecord:(r:{assertType:string, expected:string})=>void, hostTag:string}} deps
   */
  function createAssertUi(deps) {
    const doc = root.document;
    const host = doc.createElement(deps.hostTag);
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>${STYLE}</style><div class="outline"></div>
      <div class="menu" role="dialog" aria-modal="false" aria-labelledby="tw-h" hidden>
        <h2 id="tw-h">Add a check</h2><p class="target" id="tw-target"></p>
        <label for="tw-type">Check</label>
        <select id="tw-type">${ASSERT_TYPES.map((t) => `<option value="${t}">${ASSERT_LABELS[t]}</option>`).join('')}</select>
        <div id="tw-value-row"><label for="tw-value" id="tw-value-label">Expected value</label><input id="tw-value" type="text" autocomplete="off"></div>
        <div id="tw-state-row"><label for="tw-state">Expected state</label>
          <select id="tw-state"><option value="true">Checked</option><option value="false">Not checked</option></select></div>
        <p class="note" id="tw-note" hidden></p>
        <div class="row"><button type="button" id="tw-cancel">Cancel</button><button type="button" class="primary" id="tw-ok">Add check</button></div>
      </div>`;
    const $ = (id) => shadow.getElementById(id);
    const outline = shadow.querySelector('.outline');
    const menu = shadow.querySelector('.menu');
    const typeSel = /** @type {HTMLSelectElement} */ ($('tw-type'));
    const valueInput = /** @type {HTMLInputElement} */ ($('tw-value'));
    const stateSel = /** @type {HTMLSelectElement} */ ($('tw-state'));
    let info = null;
    let edited = {};
    let returnFocus = null;

    function mount() {
      if (!host.isConnected) (doc.body || doc.documentElement).appendChild(host);
    }

    function syncValue() {
      const type = typeSel.value;
      const kind = VALUE_KIND[type];
      $('tw-value-row').hidden = !(kind === 'text' || kind === 'number');
      $('tw-state-row').hidden = kind !== 'state';
      $('tw-value-label').textContent = VALUE_LABELS[type] || 'Expected value';
      valueInput.type = kind === 'number' ? 'number' : 'text';
      const locked = type === 'valueEquals' && info.masked;
      valueInput.disabled = locked;
      const note = $('tw-note');
      note.hidden = !locked;
      note.textContent = locked ? 'This field is masked. Its value is not recorded.' : '';
      if (kind === 'state') stateSel.value = type in edited ? edited[type] : prefillFor(type, info);
      else valueInput.value = type in edited ? edited[type] : prefillFor(type, info);
    }

    /** Close the menu; focus goes back to where it was, unless the user clicked elsewhere in the page. */
    function close(restoreFocus) {
      menu.hidden = true;
      info = null;
      if (restoreFocus !== false && returnFocus && returnFocus.isConnected && returnFocus.focus) {
        try { returnFocus.focus({ preventScroll: true }); } catch { /* not focusable */ }
      }
      returnFocus = null;
    }

    function record() {
      if (!info) return;
      const type = typeSel.value;
      const kind = VALUE_KIND[type];
      let expected = '';
      if (kind === 'state') expected = stateSel.value;
      else if (kind) expected = type === 'valueEquals' && info.masked ? info.value : valueInput.value;
      if (kind === 'number' && !/^\d+$/.test(expected.trim())) {
        const note = $('tw-note');
        note.hidden = false;
        note.textContent = 'Enter a whole number.';
        valueInput.focus();
        return;
      }
      deps.onRecord({ assertType: type, expected, info });
      close();
    }

    typeSel.addEventListener('change', syncValue);
    valueInput.addEventListener('input', () => { edited[typeSel.value] = valueInput.value; });
    stateSel.addEventListener('change', () => { edited[typeSel.value] = stateSel.value; });
    $('tw-ok').addEventListener('click', record);
    $('tw-cancel').addEventListener('click', () => close());
    // Keyboard: Escape closes, Enter records (a focused button handles its own Enter as a click).
    shadow.addEventListener('keydown', (e) => {
      const ke = /** @type {KeyboardEvent} */ (e);
      if (ke.key === 'Escape') { ke.preventDefault(); close(); } else if (ke.key === 'Enter' && !(ke.target && ke.target.tagName === 'BUTTON')) { ke.preventDefault(); record(); }
      ke.stopPropagation(); // the page (a Lightning dialog closes on Escape) never sees keys typed in the menu
    });
    for (const t of ['keyup', 'keypress', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'focusin', 'focusout', 'input', 'change']) {
      shadow.addEventListener(t, (e) => e.stopPropagation());
    }

    return {
      host,
      /** Outline an element (its viewport rectangle), or hide the outline. */
      outline(rect) {
        if (!rect) { outline.style.display = 'none'; return; }
        mount();
        Object.assign(outline.style, { display: 'block', left: `${rect.left - 2}px`, top: `${rect.top - 2}px`, width: `${rect.width}px`, height: `${rect.height}px` });
      },
      /** Open the menu near a point for an element's current state. */
      open(state, x, y, focusBack) {
        mount();
        info = state;
        edited = {};
        returnFocus = focusBack || null;
        outline.style.display = 'none';
        $('tw-target').textContent = state.label || 'Element';
        typeSel.value = defaultAssertType(state);
        syncValue();
        menu.hidden = false;
        const vw = root.innerWidth || 800;
        const vh = root.innerHeight || 600;
        const r = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(8, Math.min(x + 8, vw - r.width - 8))}px`;
        menu.style.top = `${Math.max(8, Math.min(y + 8, vh - r.height - 8))}px`;
        typeSel.focus();
      },
      isOpen() { return !menu.hidden; },
      /** Close after a click elsewhere in the page (focus stays where the user clicked). */
      dismiss() { close(false); },
      remove() { close(false); host.remove(); },
    };
  }

  TW.assertUi = {
    ASSERT_TYPES, ASSERT_LABELS, VALUE_KIND, EXPECTED_MAX,
    defaultAssertType, prefillFor, describeAssert, normalizeAssert, createAssertUi,
  };
})(globalThis);
