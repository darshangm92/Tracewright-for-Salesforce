// Owner decision 113: which locators a generated file really uses, read from its text. Nothing is executed, completed or
// guessed: an expression whose value is not written down in the same file is reported as unresolved, with the reason.
// Pure: no file access. The command is reconcile.mjs.
import { scanSource } from '../../shared/source-lexer.js';
import { isPlaceholderLocator } from '../../shared/placeholders.js';

const CALL = /\b(getBy(?:Role|Label|Placeholder|Text|TestId|AltText|Title)|get_by_(?:role|label|placeholder|text|test_id|alt_text|title)|GetBy(?:Role|Label|Placeholder|Text|TestId|AltText|Title)|locator|Locator|frameLocator|frame_locator|FrameLocator|By\.(?:cssSelector|CssSelector|css|xpath|XPath|id|Id|name|Name|className|ClassName|tagName|TagName|linkText|LinkText|partialLinkText|PartialLinkText))\s*\(/g;
const TUPLE = /\bBy\.(CSS_SELECTOR|XPATH|ID|NAME|CLASS_NAME|TAG_NAME|LINK_TEXT|PARTIAL_LINK_TEXT)\s*,\s*/g;
const KINDS = { role: 'role', label: 'label', placeholder: 'placeholder', text: 'text', testid: 'testid', alttext: 'alttext', title: 'title', css: 'css', cssselector: 'css', xpath: 'xpath', locator: 'css', framelocator: 'frame' };

const kindOf = (call) => { const k = call.replace(/^By\.|^get_?by_?/i, '').replace(/_/g, '').toLowerCase(); return KINDS[k] || `by ${k}`; };

/** The source with the text of strings and comments blanked, same length, so that brackets and names can be found safely. */
function maskOf(source, language) {
  return scanSource(source, language).map((p) => {
    const t = source.slice(p.start, p.end);
    // The "${" of a template is code to the scanner and its "}" is text: without this the brackets would not add up.
    return p.type === 'code' ? t.replace(/^\$\{/, '\u0001\u0001') : t.replace(/[^\n]/g, p.type === 'comment' ? ' ' : '\u0001');
  }).join('');
}

/** End of the bracket that opens at `i` in the mask, or -1. */
function closing(mask, i) {
  let depth = 0;
  for (let k = i; k < mask.length; k++) {
    if ('([{'.includes(mask[k])) depth++;
    else if (')]}'.includes(mask[k]) && --depth === 0) return k;
  }
  return -1;
}

/** The top-level arguments between two positions: {start, end}[]. */
function argsOf(mask, from, to) {
  const out = [];
  let depth = 0;
  let start = from;
  for (let k = from; k <= to; k++) {
    if (k === to || (mask[k] === ',' && depth === 0)) { if (mask.slice(start, k).trim()) out.push({ start, end: k }); start = k + 1; } else if ('([{'.includes(mask[k])) depth++;
    else if (')]}'.includes(mask[k])) depth--;
  }
  return out;
}

const unescape = (s) => s.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' }[c] || c));

/** The value of an expression when the file writes it down: a plain string, or a name set once to a plain string. */
function valueOf(expr, source, language, seen = []) {
  const t = expr.trim();
  const plain = /^(@|[rR])?(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`)$/s.exec(t);
  if (plain && !(plain[4] != null && plain[4].includes('${'))) { const raw = plain[2] ?? plain[3] ?? plain[4]; return { value: plain[1] ? raw : unescape(raw) }; }
  const role = /^AriaRole\.(\w+)$/.exec(t);
  if (role) return { value: role[1].toLowerCase() };
  if (/^[A-Za-z_]\w*$/.test(t)) {
    if (seen.includes(t)) return { why: `"${t}" refers to itself` };
    const mask = maskOf(source, language);
    const sets = [...mask.matchAll(new RegExp(`(?<![\\w.])${t}\\s*(?::\\s*[\\w<>\\[\\]]+\\s*)?=(?![=>])\\s*`, 'g'))];
    if (!sets.length) return { why: `"${t}" is given by the caller, or set outside this file` };
    if (sets.length > 1) return { why: `"${t}" is set ${sets.length} times` };
    const from = sets[0].index + sets[0][0].length;
    const rest = /^[^;\n]*/.exec(source.slice(from))[0];
    const v = valueOf(rest, source, language, [...seen, t]);
    return v.value != null ? { value: v.value, via: t } : { why: `"${t}" is not set to a plain text` };
  }
  if (/^\/.*\/[a-z]*$/s.test(t)) return { why: 'a regular expression' };
  return { why: 'built from parts when the script runs' };
}

/** `name: X` / `name=X` / `Name = X` / `.setName(X)` in the options of a role call. */
function nameArg(args, source, mask) {
  for (const a of args) {
    const m = /(?:\bname\s*[:=]|\bName\s*=|\.setName\s*\()\s*/.exec(mask.slice(a.start, a.end));
    if (!m) { if (/[{,]\s*name\s*[,}]/.test(mask.slice(a.start, a.end))) return 'name'; continue; }
    const from = a.start + m.index + m[0].length;
    let k = from;
    for (let depth = 0; k < a.end; k++) {
      if ('([{'.includes(mask[k])) depth++;
      else if (')]}'.includes(mask[k]) && depth-- === 0) break;
      else if (mask[k] === ',' && depth === 0) break;
    }
    return source.slice(from, k);
  }
  return null;
}

/** The frame a call looks in, when its receiver is a frameLocator written in the same file. */
function frameOf(before, source, language) {
  const chain = /(?:frameLocator|frame_locator|FrameLocator)\s*\(([^()]*)\)\s*\.\s*$/.exec(before);
  if (chain) { const v = valueOf(chain[1], source, language); return v.value != null ? [v.value] : null; }
  const name = (/([A-Za-z_]\w*)\s*\.\s*$/.exec(before) || [])[1];
  if (!name) return [];
  const set = new RegExp(`(?<![\\w.])${name}\\s*=\\s*[\\w.]*(?:frameLocator|frame_locator|FrameLocator)\\s*\\(([^()]*)\\)`).exec(source);
  if (!set) return [];
  const v = valueOf(set[1], source, language);
  return v.value != null ? [v.value] : null;
}

/**
 * Decision 113 Every locator expression that runs in a file, in order. Comments and the text of strings are not code.
 * @param {string} source readable text of the file
 * @param {string} language
 * @returns {{line:number, code:string, strategy:string, value?:string, name?:string, framePath?:string[], via?:string[],
 *   unresolved?:string}[]} `unresolved`: why the value is not known; nothing is filled in
 */
export function locatorUses(source, language) {
  const s = String(source || '');
  const mask = maskOf(s, language);
  const out = [];
  const add = (at, end, kind, valueExpr, nameExpr) => {
    const use = { line: s.slice(0, at).split('\n').length, code: s.slice(at, end).replace(/\s+/g, ' ').slice(0, 160), strategy: kind };
    const v = valueOf(valueExpr, s, language);
    const n = nameExpr == null ? null : valueOf(nameExpr, s, language);
    const why = v.value == null ? v.why : n && n.value == null ? `name: ${n.why}` : '';
    if (why) { out.push({ ...use, unresolved: why }); return; }
    if (use.strategy === 'css' && /^(?:xpath=|\/\/|\.\.)/.test(v.value)) { use.strategy = 'xpath'; v.value = v.value.replace(/^xpath=/, ''); }
    const frame = frameOf(s.slice(0, at), s, language);
    const via = [v.via, n && n.via].filter(Boolean);
    out.push({ ...use, value: v.value, ...(n ? { name: n.value } : {}), ...(frame === null ? { frameUnresolved: true } : { framePath: frame }), ...(via.length ? { via } : {}) });
  };
  for (const m of mask.matchAll(CALL)) {
    const open = m.index + m[0].length - 1;
    const end = closing(mask, open);
    // Never dropped in silence: a call that cannot be read is reported.
    if (end < 0) { out.push({ line: s.slice(0, m.index).split('\n').length, code: s.slice(m.index, m.index + 160).split('\n')[0], strategy: kindOf(m[1]), unresolved: 'the call does not end' }); continue; }
    const args = argsOf(mask, open + 1, end);
    if (!args.length) continue;
    const kind = kindOf(m[1]);
    // page.locator(otherLocator) and the like take an object, not a selector.
    add(m.index, end + 1, kind, s.slice(args[0].start, args[0].end), kind === 'role' ? nameArg(args.slice(1), s, mask) : null);
  }
  for (const m of mask.matchAll(TUPLE)) {
    const from = m.index + m[0].length;
    let k = from;
    for (let depth = 0; k < mask.length; k++) {
      if ('([{'.includes(mask[k])) depth++;
      else if (')]}'.includes(mask[k]) && depth-- === 0) break;
      else if (mask[k] === ',' && depth === 0) break;
    }
    add(m.index, k, kindOf(`By.${m[1]}`), s.slice(from, k), null);
  }
  return out.sort((a, b) => a.line - b.line);
}

/** Decision 113 Locator expressions in commented-out code: written down, but they do not run. */
export const commentedUses = (source, language) => scanSource(String(source || ''), language).filter((p) => p.type === 'comment')
  .flatMap((p) => locatorUses(String(source).slice(p.start, p.end).replace(/^(?:\/\/+|\/\*+|#+)|\*\/$/g, ''), language)).filter((u) => !u.unresolved);

const sameFrames = (loc, use) => !use.framePath || JSON.stringify((loc.framePath || []).map((f) => f.selector)) === JSON.stringify(use.framePath);
const same = (loc, use) => loc.strategy === (use.strategy === 'frame' ? 'css' : use.strategy) && loc.value === use.value && (loc.name || '') === (use.name || '');

/**
 * Decision 113 Declared locators against the expressions that run.
 * @param {{id:string, locator:any, skip?:string, grounding?:string, inText?:boolean}[]} declared every entry of locators[]
 * @param {{file:string, uses:ReturnType<typeof locatorUses>, commented?:ReturnType<typeof locatorUses>}[]} files
 */
export function reconcile(declared, files) {
  const all = files.flatMap((f) => f.uses.map((u) => ({ file: f.file, ...u })));
  const resolved = all.filter((u) => !u.unresolved);
  const frames = new Set(declared.flatMap((d) => ((d.locator && d.locator.framePath) || []).map((f) => f.selector)));
  const usesOf = (d) => (d.locator ? resolved.filter((u) => same(d.locator, u)) : []);
  const entry = (d) => {
    const uses = usesOf(d);
    return { ...d, uses: uses.map((u) => ({ file: u.file, line: u.line })), ...(d.locator && isPlaceholderLocator(d.locator) ? { placeholder: true } : {}), ...(uses.some((u) => u.strategy !== 'frame' && !sameFrames(d.locator, u)) ? { otherFrame: true } : {}) };
  };
  const commented = files.flatMap((f) => f.commented || []);
  const inComment = (l) => !!l && commented.some((u) => same(l, u));
  const entries = declared.map(entry);
  const undeclared = [];
  for (const u of resolved) {
    if (declared.some((d) => d.locator && same(d.locator, u))) continue;
    if (u.strategy === 'frame' && frames.has(u.value)) continue; // the frame path of a declared locator
    const known = undeclared.find((x) => x.strategy === u.strategy && x.value === u.value && (x.name || '') === (u.name || ''));
    if (known) known.uses.push({ file: u.file, line: u.line });
    else undeclared.push({ strategy: u.strategy, value: u.value, ...(u.name ? { name: u.name } : {}), framePath: u.framePath || [], ...(u.via ? { via: u.via } : {}), uses: [{ file: u.file, line: u.line }] });
  }
  return {
    used: entries.filter((d) => d.uses.length),
    unused: entries.filter((d) => !d.uses.length).map((d) => (inComment(d.locator) ? { ...d, commentOnly: true } : d)),
    undeclared,
    unresolved: all.filter((u) => u.unresolved).map(({ file, line, code, strategy, unresolved }) => ({ file, line, code, strategy, why: unresolved })),
  };
}
