// Human-readable step descriptions used by the step list (Record tab), prompts and exports. Pure module.
import { assertUi } from './dual.js';

const q = (s) => `"${String(s).replace(/"/g, '\\"')}"`;

/** Short on-screen name for a recorded target. */
export function targetLabel(t) {
  if (!t) return '';
  const name = t.label || t.accessibleName || t.ariaLabel || t.placeholder || t.title || t.text || t.name || t.id;
  const kind = t.role || t.tag || 'element';
  return name ? `${kind} ${q(name)}` : kind;
}

/**
 * REC-04 Locator candidate in a compact, framework-neutral notation:
 * - "scope=<container>[name=...] >> <locator>" when the candidate is scoped to a container;
 * - "exact" marks exact accessible-name matching (owner decision 7: never substring);
 * - "(visible only)" when hidden copies also match (filter on visibility, never take the first).
 */
export function locatorText(c) {
  if (!c) return '';
  const scope = c.scope ? `scope=${c.scope.selector}${c.scope.name ? `[name=${q(c.scope.name)}]` : ''} >> ` : '';
  const visible = c.totalCount != null && c.totalCount > c.matchCount ? ' (visible only)' : '';
  return scope + baseLocatorText(c) + visible;
}

function baseLocatorText(c) {
  switch (c.strategy) {
    case 'testid': return `${c.attr}=${q(c.value)}`;
    case 'role': return `role=${c.role}[name=${q(c.name)}${c.exact ? ', exact' : ''}]`;
    case 'attr': return c.ancestor ? `css=${c.css} >> ${c.inner}` : `css=${c.css}`;
    case 'label': return `label=${q(c.value)}`;
    case 'sfField': return `sfField=${q(c.value)} >> ${c.inner}`;
    case 'name': return `css=${c.css}`;
    case 'id': return `css=${c.css}`;
    case 'placeholder': return `placeholder=${q(c.value)}`;
    case 'title': return `title=${q(c.value)}`;
    case 'text': return `text=${q(c.value)}`;
    case 'css': return `css=${c.value}${c.fragile ? ' (fragile)' : ''}`;
    default: return `${c.strategy}=${q(c.value)}`;
  }
}

function pathOf(url) {
  try { const u = new URL(url); return u.pathname + u.search; } catch { return String(url || ''); }
}

/** One-line description of an event, in imperative form. */
export function describeEvent(e) {
  const t = targetLabel(e.target);
  switch (e.type) {
    case 'navigate': return `Navigate to ${pathOf(e.url)}`;
    // SEC-02 decision 124: a masked choice names the combobox it was made in.
    case 'click': return e.cpqAction ? `CPQ: ${e.cpqAction}${t ? ` (${t})` : ''}` : `Click ${t}${e.optionOf ? ` in ${targetLabel({ role: e.optionOf.role, accessibleName: e.optionOf.name })}` : ''}`;
    case 'dblclick': return `Double-click ${t}`;
    case 'hover': return `Hover over ${t}${e.popup ? ` (${e.popup} opens)` : ''}`;
    case 'drag': return `Drag ${t} to ${targetLabel(e.dropTarget) || 'the drop target'}`;
    case 'upload': return `Upload ${describeFiles(e.files)} in ${t}`;
    case 'pickDate': return `Pick date ${q(e.value ?? '')} in ${t}`;
    case 'gridEdit': return describeGridEdit(e);
    case 'note': return `Note: ${e.text || ''}`;
    case 'change': return `Enter ${q(e.value ?? '')} in ${t}`;
    case 'select': return `Select ${q(e.label || e.value || '')} in ${t}`;
    case 'check': return `${e.checked ? 'Check' : 'Uncheck'} ${t}${e.rowKey ? ` in row ${q(e.rowLabel || e.rowKey)}` : ''}`;
    case 'submit': return `Submit form ${t}`.trim();
    case 'keydown': return `Press ${e.key}${t ? ' in ' + t : ''}`;
    case 'assert': return assertUi.describeAssert(e.assertType, e.expected, t);
    case 'observe': return describeObservation(e);
    case 'consoleError': return `${ERROR_KIND[e.kind] || 'Console error'} ${q(e.message || '')}`;
    case 'netError': return `Network error: ${e.method || 'GET'} ${e.urlWithoutQuery || ''} ${e.error ? `failed (${e.error})` : `returned ${e.status}`}`;
    case 'switchTab': return e.opened ? `Switch to the new tab ${tabNumber(e.tab)} (opened by the previous step)` : `Switch to tab ${tabNumber(e.tab)}`;
    case 'closeTab': return `Close tab ${tabNumber(e.tab)}`;
    default: return `${e.type} ${t}`.trim();
  }
}

/** REC-10 page-world error kinds. */
const ERROR_KIND = { console: 'Console error', error: 'Script error', rejection: 'Unhandled promise rejection' };

/** REC-12 Tabs are numbered from 1 for people (index 0 is tab 1). */
export function tabNumber(index) {
  return (Number(index) || 0) + 1;
}

/** REC-13 File names and sizes of an upload (never contents). */
export function describeFiles(files) {
  const list = files || [];
  const one = (f) => `${f.name}${f.size != null ? ` ${formatSize(f.size)}` : ''}`;
  if (!list.length) return 'no file';
  const shown = list.slice(0, 3).map(one).join(', ');
  return `${list.length} file${list.length > 1 ? 's' : ''} (${shown}${list.length > 3 ? `, +${list.length - 3} more` : ''})`;
}

/** A file size as people read it. */
export function formatSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** REC-14 One line for a grid edit: column, row key, old and new value. */
export function describeGridEdit(e) {
  const row = e.rowLabel && e.rowKey && e.rowLabel !== e.rowKey ? `${q(e.rowKey)} (${e.rowLabel})` : q(e.rowLabel || e.rowKey || '?');
  return `Edit ${q(e.column || e.columnField || 'cell')} of line ${row} from ${q(e.oldValue ?? '')} to ${q(e.newValue ?? '')}`;
}

/** REC-06 One line for an automatic observation. */
export function describeObservation(e) {
  switch (e.kind) {
    case 'toast': return `Toast${e.variant ? ` (${e.variant})` : ''} ${q(e.text || '')}`;
    case 'spinner': return `Spinner shown for ${e.durationMs} ms`;
    case 'modal': return `Dialog opened ${q(e.title || '')}`;
    case 'errorSummary': return `Page error ${q(e.text || '')}`;
    case 'fieldError': return `Field error${e.field ? ` on ${q(e.field)}` : ''} ${q(e.text || '')}`;
    default: return `Observed ${e.kind || 'change'}`;
  }
}

/** Where the target lives: frames and shadow hosts. */
export function placeText(e) {
  const parts = [];
  if (e.framePath && e.framePath.length) parts.push('frame ' + e.framePath.map((f) => f.selector).join(' > '));
  const sp = e.target && e.target.shadowPath;
  if (sp && sp.length) parts.push('shadow ' + sp.map((s) => s.host + (s.closed ? ' (closed)' : '')).join(' > '));
  return parts.join('; ');
}
