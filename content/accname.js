// AUTO-08 / owner decision 112: the accessible name as the browser and a test script's engine compute it (dual script:
// classic in every frame, and an ES module through shared/dual.js). Only the verifier uses it.
//
// Two different things were called "name" before this file:
// - the recorder's label (content/locators.js: accessibleName, labelText) is for people. It leaves out the marker of a
//   required field, so steps and test cases read "Opportunity Name".
// - the automation name is what getByRole(..., { name, exact: true }) compares. It follows the page: a marker counts
//   when the page exposes it and does not when the page hides it (aria-hidden, aria-label, drawn by CSS elsewhere).
// Nothing here knows about required fields or asterisks; the page decides.
//
// Written from the W3C "Accessible Name and Description Computation" (steps in brackets) and the HTML mappings. Where
// those leave room, it does what Playwright does, and e2e/accname.spec.mjs compares the two in a real browser.
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  /** Whitespace as Playwright compares it: runs and no-break spaces are one space; soft hyphens do not count. */
  function flat(s) {
    return String(s == null ? '' : s).replace(/[​­]/g, '').replace(/\s+/g, ' ').trim();
  }

  const IGNORED = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE']);
  const NAMED_BY_CONTENT = new Set(['button', 'cell', 'checkbox', 'columnheader', 'gridcell', 'heading', 'link', 'menuitem',
    'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'row', 'rowheader', 'switch', 'tab', 'tooltip', 'treeitem']);
  /** Roles whose content still counts when they are inside an element that is named by its content. */
  const PASSES_CONTENT = new Set(['', 'caption', 'code', 'contentinfo', 'definition', 'deletion', 'emphasis', 'insertion', 'list',
    'listitem', 'mark', 'none', 'paragraph', 'presentation', 'region', 'row', 'rowgroup', 'strong', 'subscript', 'superscript',
    'table', 'term', 'time']);
  const LABELABLE = new Set(['BUTTON', 'INPUT', 'METER', 'OUTPUT', 'PROGRESS', 'SELECT', 'TEXTAREA']);

  const tagOf = (el) => String(el.tagName || '').toUpperCase();
  const attr = (el, n) => el.getAttribute(n) || '';
  const parentOf = (el) => el.parentElement || (el.getRootNode && el.getRootNode().host) || null;

  /**
   * Owner decision 112 The role a script's engine sees. The recorder's role, except for a cell of a table that is a grid:
   * the browser calls it a gridcell, and getByRole('cell') does not find it.
   */
  function roleOf(el) {
    const role = TW.locators.roleOf(el);
    if (role !== 'cell' || el.hasAttribute('role')) return role;
    const table = el.closest('table');
    return table && /^(?:grid|treegrid)$/.test(TW.locators.roleOf(table)) ? 'gridcell' : role;
  }

  /** The elements an id list names, in the element's own document or shadow root; null when it names none. */
  function refs(el, name) {
    if (name === 'aria-labelledby' && el.ariaLabelledByElements && el.ariaLabelledByElements.length) return [...el.ariaLabelledByElements];
    const r = el.getRootNode();
    const out = [];
    for (const id of attr(el, name).split(/\s+/).filter(Boolean)) {
      const n = r.querySelector ? r.querySelector(`#${CSS.escape(id)}`) : null;
      if (n && !out.includes(n)) out.push(n);
    }
    return out.length ? out : null;
  }

  /** [2A] Is the element left out of the accessibility tree? Opacity and size do not matter. */
  function hidden(el) {
    if (IGNORED.has(tagOf(el))) return true;
    const style = getComputedStyle(el);
    if (style.display === 'contents' && tagOf(el) !== 'SLOT') {
      return ![...el.childNodes].some((n) => (n.nodeType === 1 ? !hidden(n) : n.nodeType === 3 && rendered(n)));
    }
    const inSelect = tagOf(el) === 'OPTION' && el.closest('select');
    if (!inSelect && tagOf(el) !== 'SLOT' && (style.visibility !== 'visible' || (el.checkVisibility && !el.checkVisibility()))) return true;
    for (let n = el; n; n = parentOf(n)) {
      if (n.parentElement && n.parentElement.shadowRoot && !n.assignedSlot) return true;
      if (attr(n, 'aria-hidden').toLowerCase() === 'true' || getComputedStyle(n).display === 'none') return true;
    }
    return false;
  }

  function rendered(text) {
    const range = text.ownerDocument.createRange();
    range.selectNode(text);
    const b = range.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  }

  /** Text that CSS puts before or after an element (quoted strings and attr() only). */
  function pseudo(el, which) {
    const style = getComputedStyle(el, which);
    const content = style.content;
    if (!content || content === 'none' || content === 'normal' || style.display === 'none' || style.visibility === 'hidden') return '';
    const alt = content.match(/\/\s*((?:"(?:[^"\\]|\\.)*"\s*)+)$/); // content: <what is drawn> / "what is read"
    const list = (alt ? alt[1] : content).match(/"(?:[^"\\]|\\.)*"|attr\([\w-]+\)|[^\s"]+/g) || [];
    let out = '';
    for (const t of list) {
      if (t[0] === '"') out += t.slice(1, -1).replace(/\\(.)/g, '$1');
      else if (t.startsWith('attr(')) out += attr(el, t.slice(5, -1));
      else return '';
    }
    return style.display === 'inline' ? out : ` ${out} `;
  }

  /** [2F] The text of everything below an element; blocks are set apart by spaces, as on the page. */
  function contentOf(el, c) {
    const visit = (n, slotted) => {
      if (slotted && n.assignedSlot) return '';
      if (n.nodeType === 3) return c.inHidden || !textIsOut(n) ? n.textContent || '' : '';
      if (n.nodeType !== 1) return '';
      const t = textOf(n, c);
      return tagOf(n) === 'BR' || getComputedStyle(n).display !== 'inline' ? ` ${t} ` : t;
    };
    let out = pseudo(el, '::before');
    const assigned = tagOf(el) === 'SLOT' ? el.assignedNodes() : [];
    if (assigned.length) out += assigned.map((n) => visit(n, false)).join('');
    else {
      out += [...el.childNodes].map((n) => visit(n, true)).join('');
      // Open shadow roots only: no script can read a closed one, so its text is not part of the name a script compares.
      if (el.shadowRoot) out += [...el.shadowRoot.childNodes].map((n) => visit(n, true)).join('');
      out += (refs(el, 'aria-owns') || []).map((n) => visit(n, true)).join('');
    }
    return out + pseudo(el, '::after');
  }

  function textIsOut(text) {
    const p = text.parentElement;
    return !!p && ((!!p.shadowRoot && !text.assignedSlot) || (tagOf(p) === 'DETAILS' && !p.open));
  }

  /** [2C] A control inside a label gives its value, not its name. Undefined for anything else. */
  function valueOf(el, c, role) {
    if (role === 'textbox' || role === 'searchbox') return ['INPUT', 'TEXTAREA'].includes(tagOf(el)) ? el.value : el.textContent;
    if (role === 'combobox' || role === 'listbox') {
      if (tagOf(el) === 'SELECT') return [...el.selectedOptions].map((o) => textOf(o, c)).join(' ');
      const owned = [el, ...(refs(el, 'aria-owns') || [])];
      const box = role === 'listbox' ? el : owned.flatMap((o) => [o, ...o.querySelectorAll('*')]).find((x) => x !== el && roleOf(x) === 'listbox');
      const chosen = box ? [...box.querySelectorAll('[aria-selected="true" i]')].filter((o) => roleOf(o) === 'option') : [];
      return !chosen.length && tagOf(el) === 'INPUT' ? el.value : chosen.map((o) => textOf(o, c)).join(' ');
    }
    if (['progressbar', 'scrollbar', 'slider', 'spinbutton', 'meter'].includes(role)) {
      return el.hasAttribute('aria-valuetext') ? attr(el, 'aria-valuetext') : el.hasAttribute('aria-valuenow') ? attr(el, 'aria-valuenow') : attr(el, 'value');
    }
    return role === 'menu' ? '' : undefined;
  }

  const labelNames = (el, c) => [...el.labels].map((l) => textOf(l, { ...c, as: 'label', inHidden: hidden(l) })).filter((t) => flat(t)).join(' ');

  /** [2E] What HTML itself says the name is. Undefined when it says nothing and the content decides. */
  function nativeName(el, c, labelled) {
    const tag = tagOf(el);
    const title = attr(el, 'title');
    const caption = (child) => {
      const n = [...el.children].find((x) => tagOf(x) === child);
      return n ? textOf(n, { ...c, as: 'caption', inHidden: hidden(n) }) : undefined;
    };
    if (tag === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) return flat(el.value) || { submit: 'Submit', reset: 'Reset' }[el.type] || title;
    if (tag === 'INPUT' && el.type === 'file') return el.labels && el.labels.length && c.as !== 'ref' ? labelNames(el, c) : 'Choose File';
    if (tag === 'INPUT' && el.type === 'image') return el.labels && el.labels.length && c.as !== 'ref' ? labelNames(el, c) : flat(attr(el, 'alt')) || flat(title) || 'Submit';
    if (!labelled && LABELABLE.has(tag)) {
      if (el.labels && el.labels.length) return labelNames(el, c);
      if (tag === 'BUTTON') return undefined;
      const hint = tag === 'TEXTAREA' || (tag === 'INPUT' && ['text', 'password', 'number', 'search', 'tel', 'email', 'url'].includes(el.type));
      return title || (hint ? attr(el, 'placeholder') : '');
    }
    if (!labelled && tag === 'FIELDSET') return caption('LEGEND') ?? title;
    if (!labelled && tag === 'FIGURE') return caption('FIGCAPTION') ?? title;
    if (tag === 'IMG' || tag === 'AREA') return flat(attr(el, 'alt')) || title;
    if (tag === 'TABLE') return caption('CAPTION') ?? (attr(el, 'summary') || undefined);
    if (tag === 'SVG' || el.ownerSVGElement) {
      const t = [...el.children].find((x) => tagOf(x) === 'TITLE');
      return t ? textOf(t, { ...c, as: 'ref', inHidden: hidden(t) }) : undefined;
    }
    return undefined;
  }

  /**
   * One step of the computation.
   * @param {Element} el
   * @param {{seen:Set<Element>, as:'self'|'content'|'ref'|'label'|'caption', inHidden:boolean}} c `as`: why the element is
   *   read; `inHidden`: below a hidden element that something names on purpose, where hidden parts count too
   */
  function textOf(el, c) {
    if (c.seen.has(el)) return '';
    if (IGNORED.has(tagOf(el)) || (!c.inHidden && hidden(el))) { c.seen.add(el); return ''; }
    const below = { ...c, as: c.as === 'self' ? 'content' : c.as };
    const labelled = refs(el, 'aria-labelledby');
    if (labelled && c.as !== 'ref') { // [2B]
      const t = labelled.map((r) => textOf(r, { ...c, as: 'ref', inHidden: hidden(r) })).join(' ');
      if (flat(t)) return t;
    }
    const role = roleOf(el);
    if (c.as !== 'self' && !(labelled && labelled.includes(el))) {
      const v = valueOf(el, below, role);
      if (v !== undefined) { c.seen.add(el); return v || ''; }
    }
    if (flat(attr(el, 'aria-label'))) { c.seen.add(el); return attr(el, 'aria-label'); } // [2D]
    const plain = role === 'presentation' || role === 'none';
    if (!plain) {
      c.seen.add(el);
      const native = nativeName(el, below, !!labelled);
      if (native !== undefined) return native;
    }
    if (NAMED_BY_CONTENT.has(role) || (c.as === 'content' && PASSES_CONTENT.has(role)) || ['ref', 'label', 'caption'].includes(c.as) || tagOf(el) === 'SUMMARY') {
      c.seen.add(el);
      const t = contentOf(el, below);
      if (c.as === 'self' ? flat(t) : t) return t;
    }
    c.seen.add(el);
    return plain ? '' : attr(el, 'title'); // [2I]
  }

  /**
   * Owner decision 112 The automation name of an element: what `getByRole(role, { name, exact: true })` compares.
   * A hidden element gets the name it would have, so that the verifier can still say "matches are all hidden".
   * @param {Element} el
   * @returns {string}
   */
  function nameOf(el) {
    return flat(textOf(el, { seen: new Set(), as: 'self', inHidden: hidden(el) }));
  }

  /** The text of a label as `getByLabel` reads it: everything in it, hidden parts and open shadow roots included. */
  function labelContent(el) {
    if (IGNORED.has(tagOf(el))) return '';
    if (tagOf(el) === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) return el.value;
    const below = (n) => [...n.childNodes].map((x) => (x.nodeType === 3 ? x.nodeValue : x.nodeType === 1 ? labelContent(x) : '')).join('');
    return below(el) + (el.shadowRoot ? below(el.shadowRoot) : '');
  }

  /**
   * Owner decision 112 The label texts `getByLabel(text, { exact: true })` compares, one by one: the elements of
   * aria-labelledby, else aria-label, else the <label> elements of a form control.
   * @param {Element} el
   * @returns {string[]}
   */
  function labelsOf(el) {
    const labelled = refs(el, 'aria-labelledby');
    if (labelled) return labelled.map((r) => flat(labelContent(r)));
    if (flat(attr(el, 'aria-label'))) return [flat(attr(el, 'aria-label'))];
    if (LABELABLE.has(tagOf(el)) && el.labels) return [...el.labels].map((l) => flat(labelContent(l)));
    return [];
  }

  TW.accname = { flat, hidden, roleOf, nameOf, labelsOf };
})(globalThis);
