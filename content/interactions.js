// REC-13 interactions (hover, drag, upload, date pickers) and REC-14 grid edits, SF-06 CPQ named steps and line
// editor snapshot, SF-07 Revenue Cloud line editor. DOM reading is kept thin; the decisions are pure functions that
// take plain data, so they are unit-tested in Node. Every selector comes from `sfConfig` (owner decision 20: starting
// values, NOT YET CONFIRMED).
//
// Dual script: no import/export. Runs as a classic content script and as an ES module (shared/dual.js).
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  /** REC-13 hover: rest time, the window for a popup to appear, the popup roles. */
  const HOVER_REST_MS = 600;
  const HOVER_POPUP_MS = 1000;
  const POPUP_ROLES = ['menu', 'tooltip', 'dialog'];
  /** REC-13 pointer drag: minimum movement in CSS pixels. */
  const DRAG_MIN_PX = 30;
  const CELL_TEXT_MAX = 120;

  const lower = (s) => String(s == null ? '' : s).trim().toLowerCase();
  function clean(s, max) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    const m = max || CELL_TEXT_MAX;
    return t.length > m ? t.slice(0, m) : t;
  }

  function safeMatches(el, sel) {
    try { return !!(el && el.matches && el.matches(sel)); } catch { return false; }
  }
  function matchesAny(el, sels) {
    return (sels || []).some((s) => safeMatches(el, s));
  }
  function safeAll(node, sel) {
    try { return node && node.querySelectorAll ? Array.from(node.querySelectorAll(sel)) : []; } catch { return []; }
  }

  /** Nearest ancestor-or-self matching any selector, crossing shadow boundaries. */
  function closestAny(el, sels) {
    let node = el;
    while (node) {
      if (node.nodeType === 1 && matchesAny(node, sels)) return node;
      node = composedParent(node);
    }
    return null;
  }

  // ------------------------------------------------------------------ open shadow roots (SF-06, REC-14)
  // CONFIRMED 2026-12-12 on a Developer Edition org with CPQ (Sales Console): the CPQ Quote Line Editor uses native
  // shadow DOM (about 312 open shadow roots). The toolbar actions, the table, its header, every row and every
  // line-actions menu sit in their own shadow root, so a plain querySelectorAll finds none of them, `matches` cannot see
  // an ancestor in another tree, and Node.contains is false across a boundary. These helpers walk open shadow roots.
  // Lightning pages use LWC synthetic shadow, which the isolated-world content script sees as plain DOM: there they
  // give the same results as querySelectorAll, matches and contains.

  /** The parent across a shadow boundary: parentElement, else the shadow host (open or closed). */
  function composedParent(node) {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    const r = node.getRootNode && node.getRootNode();
    return r && r !== node && r.host ? r.host : null;
  }

  /** Is `b` the element `a` or inside it, crossing shadow boundaries? */
  function composedContains(a, b) {
    for (let n = b; n; n = composedParent(n)) if (n === a) return true;
    return false;
  }

  /**
   * Split a selector list at top-level commas, and each selector at its top-level descendant combinators: whitespace
   * outside quotes, brackets and parentheses that is not next to `>`, `+` or `~`.
   * 'sf-line-actions button[name="Clone Line"]' gives [['sf-line-actions', 'button[name="Clone Line"]']].
   * @returns {string[][]}
   */
  function selectorParts(sel) {
    const s = String(sel == null ? '' : sel).trim();
    const lists = [[]];
    let cur = '';
    let depth = 0;
    let quote = '';
    const push = () => { if (cur.trim()) lists[lists.length - 1].push(cur.trim()); cur = ''; };
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        cur += ch;
        if (ch === '\\' && i + 1 < s.length) cur += s[++i];
        else if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === '\\' && i + 1 < s.length) { cur += ch + s[++i]; continue; }
      if (ch === '[' || ch === '(') depth++;
      else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
      if (depth === 0 && ch === ',') { push(); lists.push([]); continue; }
      if (depth === 0 && /\s/.test(ch)) {
        let j = i;
        while (j < s.length && /\s/.test(s[j])) j++;
        const prev = cur.trimEnd().slice(-1);
        if (j >= s.length || '>+~'.includes(s[j]) || (prev && '>+~'.includes(prev))) cur += ' ';
        else push();
        i = j - 1;
        continue;
      }
      cur += ch;
    }
    push();
    return lists.filter((l) => l.length);
  }

  /**
   * Does `el` match `sel`, letting a descendant combinator cross shadow boundaries? 'sf-line-actions button[name=x]'
   * matches a button inside the shadow root of an sf-line-actions element. Within one tree this is `el.matches(sel)`.
   */
  function matchesComposed(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    if (safeMatches(el, sel)) return true;
    for (const segs of selectorParts(sel)) {
      if (segs.length < 2 || !safeMatches(el, segs[segs.length - 1])) continue;
      let node = el;
      let ok = true;
      for (let i = segs.length - 2; i >= 0 && ok; i--) {
        node = composedParent(node);
        while (node && !safeMatches(node, segs[i])) node = composedParent(node);
        ok = !!node;
      }
      if (ok) return true;
    }
    return false;
  }

  /** SF-06 Is `el`, or an element around it (crossing shadow boundaries), matched by `sel`? For named actions. */
  function insideMatch(el, sel) {
    for (let n = el; n; n = composedParent(n)) if (matchesComposed(n, sel)) return true;
    return false;
  }

  /** The node, then every open shadow root under it (the node's own first). */
  function treesUnder(node) {
    const out = [node];
    if (node.nodeType === 1 && node.shadowRoot) out.push(node.shadowRoot);
    for (let i = 0; i < out.length; i++) for (const n of safeAll(out[i], '*')) if (n.shadowRoot) out.push(n.shadowRoot);
    return out;
  }

  /** Shadow-including tree order (a shadow root comes right after its host, before the host's children). */
  function composedOrder(a, b) {
    if (a === b) return 0;
    const chain = (n) => { const c = []; for (let x = n; x; x = x.parentNode || x.host || null) c.push(x); return c.reverse(); };
    const ca = chain(a);
    const cb = chain(b);
    let i = 0;
    while (i < ca.length && i < cb.length && ca[i] === cb[i]) i++;
    if (i === ca.length) return -1;
    if (i === cb.length) return 1;
    if (ca[i].nodeType === 11) return -1;
    if (cb[i].nodeType === 11) return 1;
    return ca[i].compareDocumentPosition(cb[i]) & 4 ? -1 : 1;
  }

  /**
   * Elements under `node` matching any of the selectors, through open shadow roots (descendant combinators may cross
   * them), in shadow-including tree order. Like querySelectorAll, the node itself is not included.
   * @param {Node} node
   * @param {string[]} sels
   * @returns {Element[]}
   */
  function deepAll(node, sels) {
    if (!node) return [];
    const found = new Set();
    for (const tree of treesUnder(node)) {
      for (const sel of sels || []) {
        for (const segs of selectorParts(sel)) {
          for (const n of safeAll(tree, segs[segs.length - 1])) {
            if (!found.has(n) && (segs.length === 1 || matchesComposed(n, sel))) found.add(n);
          }
        }
      }
    }
    return [...found].sort(composedOrder);
  }

  /** Matches of a selector in a list of roots (each searched alone), where descendant combinators may cross roots. */
  function rootsAll(roots, sel) {
    const out = [];
    for (const r of roots || []) {
      for (const segs of selectorParts(sel)) {
        for (const n of safeAll(r, segs[segs.length - 1])) if (!out.includes(n) && (segs.length === 1 || matchesComposed(n, sel))) out.push(n);
      }
    }
    return out;
  }

  function textOf(el) {
    if (!el) return '';
    return clean(el.innerText != null ? el.innerText : el.textContent);
  }

  // ------------------------------------------------------------------ pure decisions

  /**
   * REC-14 Pick the row key and label from a row's cells (plain data). The key is the first cell whose column
   * (header text or field) is listed in `rowKeyColumns`, in list order; else `aria-rowindex`.
   * @param {{header:string, field:string, text:string}[]} cells
   * @param {string|null} ariaRowIndex
   * @param {{rowKeyColumns:string[], rowLabelColumns:string[]}} gridCfg
   * @param {(cell:{header:string, field:string, text:string, editable?:boolean})=>boolean} [masked] decision 131: cells
   *   whose value is masked
   * @returns {{rowKey:string, rowKeyFrom:'column'|'aria-rowindex'|'', rowKeyColumn:string, rowLabel:string}}
   */
  function chooseRowKey(cells, ariaRowIndex, gridCfg, masked) {
    // SEC-02 decision 131: a cell whose value is masked (a sensitive column, or a typed value under "Mask all typed values")
    // never names a row, and neither does a masked placeholder; the next configured column or the row index is used.
    const hidden = (x) => x.text === '<MASKED>' || (typeof masked === 'function' && masked(x));
    const find = (names) => {
      for (const n of names || []) {
        const c = cells.find((x) => x.text && !hidden(x) && (lower(x.header) === lower(n) || lower(x.field) === lower(n)));
        if (c) return { cell: c, column: n };
      }
      return null;
    };
    const key = find(gridCfg.rowKeyColumns);
    const label = find(gridCfg.rowLabelColumns);
    if (key) {
      return { rowKey: key.cell.text, rowKeyFrom: 'column', rowKeyColumn: key.cell.header || key.cell.field, rowLabel: label && label.cell !== key.cell ? label.cell.text : '' };
    }
    if (label) {
      return { rowKey: label.cell.text, rowKeyFrom: 'column', rowKeyColumn: label.cell.header || label.cell.field, rowLabel: '' };
    }
    if (ariaRowIndex) return { rowKey: `row ${ariaRowIndex}`, rowKeyFrom: 'aria-rowindex', rowKeyColumn: '', rowLabel: '' };
    return { rowKey: '', rowKeyFrom: '', rowKeyColumn: '', rowLabel: '' };
  }

  /**
   * SF-06 The CPQ named action a clicked control stands for, by exact name (case-insensitive) or configured selector.
   * An action limited to some screens only matches there.
   * @param {string} name accessible name of the clicked control
   * @param {(sel:string)=>boolean} matches selector test on the control
   * @param {string} screen current screen ('' for the line editor)
   * @param {{actions:{name:string, labels:string[], selectors:string[], screens?:string[]}[]}} cpqCfg
   */
  function matchCpqAction(name, matches, screen, cpqCfg) {
    const n = lower(name);
    for (const a of (cpqCfg && cpqCfg.actions) || []) {
      if (a.screens && a.screens.length && !a.screens.includes(screen)) continue;
      if ((a.selectors || []).some((s) => { try { return matches(s); } catch { return false; } })) return a.name;
      if (n && (a.labels || []).some((l) => lower(l) === n)) return a.name;
    }
    return '';
  }

  /** SF-06 Columns of a line editor snapshot that hold a quantity or a price (by header or field, case-insensitive). */
  function classifyColumns(columns, cpqCfg) {
    const has = (list, c) => (list || []).some((x) => lower(x) === lower(c.header) || (c.field && lower(x) === lower(c.field)));
    return columns.map((c) => ({ ...c, quantity: has(cpqCfg.quantityColumns, c), price: has(cpqCfg.priceColumns, c) }));
  }

  /** REC-13 Is a value a hover popup role? */
  function isPopupRole(role) {
    return POPUP_ROLES.includes(lower(role));
  }

  /** REC-13 Pointer drag distance. */
  function distance(a, b) {
    return Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0));
  }

  /** REC-14 Value of a grid control or cell, as recorded: checkboxes are "checked" / "unchecked". */
  function controlValue(el) {
    if (!el) return '';
    const tag = (el.tagName || '').toLowerCase();
    const type = lower(el.type);
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) return el.checked ? 'checked' : 'unchecked';
    if (el.getAttribute && el.getAttribute('aria-checked') != null) return el.getAttribute('aria-checked') === 'true' ? 'checked' : 'unchecked';
    if (tag === 'select') return clean(Array.from(el.selectedOptions || []).map((o) => o.textContent).join(', '));
    if ('value' in el && (tag === 'input' || tag === 'textarea')) return String(el.value);
    if (el.isContentEditable) return clean(el.innerText);
    return textOf(el);
  }

  // ------------------------------------------------------------------ DOM reading

  /** REC-13 / A15 The date picker container around an element, or null. */
  function datePickerOf(el, cfg) {
    const dp = (cfg && cfg.datePicker) || {};
    return closestAny(el, dp.containers || []);
  }

  /**
   * REC-13 Does a changed input belong to the same date field as a picker? True when the nearest field wrapper
   * (`datePicker.fields`) around the input also holds the picker.
   */
  function sameDateField(input, picker, cfg) {
    if (!input || !picker) return false;
    const dp = (cfg && cfg.datePicker) || {};
    for (const sel of dp.fields || []) {
      const f = closestAny(input, [sel]);
      if (f && (f.contains(picker) || (picker.getRootNode && picker.getRootNode().host && f.contains(picker.getRootNode().host)))) return true;
    }
    return false;
  }

  /** REC-14 The grid an element is in (crossing shadow roots), or null. Date pickers are not grids. */
  function gridOf(el, cfg) {
    if (datePickerOf(el, cfg)) return null;
    return closestAny(el, ((cfg && cfg.grid) || {}).roots || []);
  }

  function cellsOfRow(row, g) {
    // Direct cells of this row, through open shadow roots: not a cell inside another cell, not a nested row's cell.
    const all = deepAll(row, g.cells);
    return all.filter((c) => !all.some((o) => o !== c && composedContains(o, c)) && closestAny(c, g.rows || []) === row);
  }

  function headerCells(grid, g) {
    return deepAll(grid, g.headers);
  }

  /** Header text without sort hints and hidden helper text. */
  function headerText(h) {
    if (!h) return '';
    const al = h.getAttribute && h.getAttribute('aria-label');
    const t = textOf(h).replace(/^sort by:?\s*/i, '').replace(/\s*(sorted (ascending|descending)|click to sort.*)$/i, '');
    return clean(t || al || '');
  }

  /** The header for a cell: same `field`, same `aria-colindex`, else the same position. `heads`: headerCells(grid). */
  function headerFor(cell, row, heads, g) {
    const attr = g.columnFieldAttr || 'field';
    const field = cell.getAttribute(attr) || '';
    if (field) {
      const h = heads.find((x) => x.getAttribute(attr) === field);
      if (h) return { header: headerText(h), field };
    }
    const ci = cell.getAttribute('aria-colindex');
    if (ci) {
      const h = heads.find((x) => x.getAttribute('aria-colindex') === ci);
      if (h) return { header: headerText(h), field };
    }
    const idx = cellsOfRow(row, g).indexOf(cell);
    const headRow = heads.length ? closestAny(heads[0], g.rows || []) : null;
    const rowHeads = headRow ? heads.filter((x) => closestAny(x, g.rows || []) === headRow) : heads;
    return { header: idx >= 0 && rowHeads[idx] ? headerText(rowHeads[idx]) : '', field };
  }

  /**
   * REC-14 Where an element sits in a grid: row key and label, column header and field. Null when it is not inside a
   * grid row (for example the grid's own header or toolbar).
   * @returns {null|{grid:Element, gridName:string, row:Element, cell:Element|null, column:string, columnField:string,
   *   rowKey:string, rowKeyFrom:string, rowKeyColumn:string, rowLabel:string, isHeaderRow:boolean}}
   */
  /** Decision 131 Does a cell hold an editable control (its text or value is then a typed value)? */
  const EDITABLE_CELL = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea,[role=combobox],[role=textbox],[contenteditable=""],[contenteditable="true"]';
  function editableCell(c) {
    return deepAll(c, [EDITABLE_CELL]).length > 0;
  }

  function gridCellInfo(el, cfg, masked) {
    const g = (cfg && cfg.grid) || {};
    const grid = gridOf(el, cfg);
    if (!grid) return null;
    const row = closestAny(el, g.rows || []);
    if (!row || !composedContains(grid, row)) return { grid, gridName: gridName(grid), row: null, cell: null, column: '', columnField: '', rowKey: '', rowKeyFrom: '', rowKeyColumn: '', rowLabel: '', isHeaderRow: false };
    const heads = headerCells(grid, g);
    const isHeaderRow = heads.some((h) => composedContains(row, h));
    const cells = cellsOfRow(row, g);
    const attr = g.columnFieldAttr || 'field';
    const fieldCell = closestAny(el, [`[${attr}]`]);
    const cell = cells.find((c) => composedContains(c, el)) || (fieldCell && composedContains(row, fieldCell) ? fieldCell : null);
    const col = cell ? headerFor(cell, row, heads, g) : { header: '', field: '' };
    const plain = cells.map((c) => {
      const hf = headerFor(c, row, heads, g);
      return { header: hf.header, field: hf.field, text: textOf(c), editable: editableCell(c) };
    });
    const key = chooseRowKey(plain, row.getAttribute('aria-rowindex'), g, masked);
    return {
      grid, gridName: gridName(grid), row, cell,
      column: col.header, columnField: col.field || (fieldCell ? fieldCell.getAttribute(attr) || '' : ''),
      ...key, isHeaderRow,
    };
  }

  function gridName(grid) {
    const al = grid.getAttribute && grid.getAttribute('aria-label');
    if (al) return clean(al);
    const lb = grid.getAttribute && grid.getAttribute('aria-labelledby');
    if (lb && grid.getRootNode) {
      const r = grid.getRootNode();
      const n = r.getElementById ? r.getElementById(lb.split(/\s+/)[0]) : null;
      if (n) return textOf(n);
    }
    return '';
  }

  /** REC-14 Is this control a grid inline-edit trigger (the pencil button of a datatable cell)? */
  function isEditTrigger(el, cfg) {
    return matchesAny(el, ((cfg && cfg.grid) || {}).editTriggers || []);
  }

  /** REC-13 Is an element a hover candidate: it, or its interactive ancestor, has aria-haspopup, aria-expanded or title. */
  function hoverCandidate(el) {
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 4; n = n.parentElement, i++) {
      if (n.hasAttribute('aria-haspopup') || n.hasAttribute('aria-expanded') || n.hasAttribute('title')) return n;
    }
    return null;
  }

  /** REC-13 Visible popups (menu, tooltip, dialog) in the given roots. */
  function visiblePopups(roots, isVisible, ownHost) {
    const out = [];
    for (const r of roots) {
      for (const n of safeAll(r, POPUP_ROLES.map((x) => `[role="${x}"]`).join(','))) {
        if (n.id === 'auraError' || (ownHost && ownHost(n)) || !isVisible(n)) continue;
        out.push(n);
      }
    }
    return out;
  }

  /** SF-06 Is this frame the CPQ Quote Line Editor (URL or Visualforce host marker)? */
  function isCpqFrame(loc, cfg) {
    const pages = (cfg && cfg.cpqLineEditorPages) || [];
    const m = /^\/apex\/([^/?#]+)/i.exec(loc.pathname || '');
    if (m && pages.some((p) => lower(p) === lower(m[1]))) return true;
    const marker = cfg && cfg.cpqHostMarker;
    return !!(marker && lower(loc.host).includes(lower(marker)));
  }

  /** SF-06 The CPQ screen currently shown: the first screen whose marker is visible, else '' (the line editor). */
  function cpqScreen(roots, cfg, isVisible) {
    // Visible markers only: the line editor itself keeps a hidden "Search Products" input (2026-12-12).
    const screens = (cfg && cfg.cpq && cfg.cpq.screens) || {};
    for (const [name, markers] of Object.entries(screens)) {
      for (const sel of markers) if (rootsAll(roots, sel).some((n) => isVisible(n))) return name;
    }
    return '';
  }

  /**
   * SF-06 / SF-07 Line editor snapshot: visible columns and, per line, the row key and label, quantity and price
   * fields. Lines are capped (`cpq.maxLines`).
   * @returns {null|{name:string, columns:{header:string, field:string, quantity:boolean, price:boolean}[],
   *   lines:{rowKey:string, rowLabel:string, quantity:string, prices:Record<string,string>}[], truncated:boolean}}
   */
  function lineSnapshot(grid, cfg, isVisible, opts) {
    // Decision 131: `opts.masked(cell)` says which values are masked; under "Mask all typed values" the quantity is a typed
    // value even when the cell shows it as text.
    const masked = (opts && opts.masked) || (() => false);
    const typedAll = !!(opts && opts.maskAllTyped);
    const g = (cfg && cfg.grid) || {};
    const cpq = (cfg && cfg.cpq) || {};
    const allHeads = headerCells(grid, g);
    const heads = allHeads.filter((h) => isVisible(h));
    const attr = g.columnFieldAttr || 'field';
    const columns = classifyColumns(heads.map((h) => ({ header: headerText(h), field: h.getAttribute(attr) || '' })).filter((c) => c.header || c.field), cpq);
    const rows = deepAll(grid, g.rows);
    const dataRows = rows.filter((r) => isVisible(r) && !heads.some((h) => composedContains(r, h)));
    const max = cpq.maxLines || 50;
    const lines = [];
    for (const row of dataRows.slice(0, max)) {
      const cells = cellsOfRow(row, g);
      const plain = cells.map((c) => {
        const hf = headerFor(c, row, allHeads, g);
        const ctl = deepAll(c, ['input,select,textarea'])[0];
        return { header: hf.header, field: hf.field, text: ctl ? controlValue(ctl) : textOf(c), editable: !!ctl || editableCell(c) };
      });
      const key = chooseRowKey(plain, row.getAttribute('aria-rowindex'), g, masked);
      const line = { rowKey: key.rowKey, rowLabel: key.rowLabel, quantity: '', prices: {} };
      for (const p of plain) {
        const col = columns.find((c) => (p.field && c.field === p.field) || (p.header && c.header === p.header));
        if (!col) continue;
        const v = masked(p) || (typedAll && col.quantity) ? '<MASKED>' : p.text;
        if (col.quantity) line.quantity = v;
        else if (col.price) line.prices[col.header || col.field] = v;
      }
      lines.push(line);
    }
    return { name: gridName(grid), columns, lines, truncated: dataRows.length > max };
  }

  /** SF-07 A Revenue Cloud line editor grid on the page: visible, and not inside a related-list container. */
  function revenueCloudGrid(roots, cfg, isVisible) {
    const rc = (cfg && cfg.revenueCloud) || {};
    for (const r of roots) {
      for (const sel of rc.lineEditor || []) {
        for (const g of safeAll(r, sel)) {
          if (!isVisible(g) || closestAny(g, rc.notInside || []) || datePickerOf(g, cfg)) continue;
          return g;
        }
      }
    }
    return null;
  }

  /**
   * SF-06 The line editor grid in a CPQ frame: the first visible grid with `field` cells (the SBQQ API names), else
   * the first visible grid.
   */
  function lineEditorGrid(roots, cfg, isVisible) {
    const g = (cfg && cfg.grid) || {};
    const attr = g.columnFieldAttr || 'field';
    const grids = [];
    for (const r of roots) for (const sel of g.roots || []) for (const n of safeAll(r, sel)) if (!grids.includes(n) && isVisible(n) && !datePickerOf(n, cfg)) grids.push(n);
    return grids.find((n) => deepAll(n, [`[${attr}]`]).length) || grids[0] || null;
  }

  /**
   * SEC-02 decision 140 The data cells, in the grids of `roots`, whose column `sensitive({header, field})` calls sensitive
   * (a column sensitive by its header or its field API name). Date pickers and header rows are left out; a grid none of
   * whose headers or `field` values is sensitive is not walked. At most `max` cells are looked at: `over` says the limit
   * was reached, so the list may be incomplete. Decision 141 (F1): with `within`, only the cells inside that element (a
   * row, a container), in the grid around it as well as in grids inside it.
   * @returns {{cells: Element[], over: boolean}}
   */
  function sensitiveCells(roots, cfg, sensitive, max, within) {
    const g = (cfg && cfg.grid) || {};
    const attr = g.columnFieldAttr || 'field';
    const grids = [];
    const push = (n) => { if (n && !grids.includes(n) && !datePickerOf(n, cfg)) grids.push(n); };
    if (within) push(gridOf(within, cfg));
    for (const r of roots || []) for (const sel of g.roots || []) for (const n of safeAll(r, sel)) push(n);
    const cells = [];
    let seen = 0;
    for (const grid of grids) {
      const heads = headerCells(grid, g);
      const any = heads.some((h) => sensitive({ header: headerText(h), field: h.getAttribute(attr) || '' }))
        || deepAll(grid, [`[${attr}]`]).some((n) => sensitive({ header: '', field: n.getAttribute(attr) || '' }));
      if (!any) continue;
      for (const row of deepAll(grid, g.rows || [])) {
        if (heads.some((h) => composedContains(row, h))) continue;
        if (within && !composedContains(within, row) && !composedContains(row, within)) continue;
        for (const c of cellsOfRow(row, g)) {
          if (within && !composedContains(within, c)) continue;
          if (++seen > max) return { cells, over: true };
          if (!cells.includes(c) && sensitive(headerFor(c, row, heads, g))) cells.push(c);
        }
      }
    }
    return { cells, over: false };
  }

  TW.interactions = {
    HOVER_REST_MS, HOVER_POPUP_MS, POPUP_ROLES, DRAG_MIN_PX,
    // pure
    chooseRowKey, matchCpqAction, classifyColumns, isPopupRole, distance, controlValue, clean, selectorParts,
    // DOM (open shadow roots)
    composedParent, composedContains, matchesComposed, insideMatch, deepAll, composedOrder,
    // DOM
    closestAny, datePickerOf, sameDateField, gridOf, gridCellInfo, isEditTrigger, hoverCandidate, visiblePopups,
    isCpqFrame, cpqScreen, lineSnapshot, revenueCloudGrid, lineEditorGrid, sensitiveCells,
  };
})(globalThis);
