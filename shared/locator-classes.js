// Owner decision 107: diagnostics next to the official grounding (GRD-02), which keeps its meaning and its numbers. Every
// locator the answer lists has one of six classes, and the concrete ones get a rate of their own, so a low official rate
// shows whether locators were made up or honestly reported as missing. Deterministic and pure: no DOM, no chrome.*, no
// model call. Nothing is stored: the classes are read from what a run already holds, so a fix or a follow-up run needs no
// second bookkeeping.
import { openCalls } from './grounding.js';
import { isPlaceholder, isPlaceholderLocator, embeddedPlaceholder } from './placeholders.js';
import { runningStrings, statementUse } from './record-ids.js';

/** The classes, in the order they are shown. */
export const LOCATOR_CLASSES = Object.freeze([
  ['grounded', 'Grounded: the same as recorded'],
  ['derived', 'Derived: built from recorded parts'],
  ['missing', 'Reported as missing (placeholder, not used by code that runs)'],
  ['malformed', 'Unsupported or malformed'],
  ['ungrounded', 'Concrete, but not from the recording'],
  ['misuse', 'Placeholder used by code that runs'],
]);

// ------------------------------------------------------------------ placeholders in code that runs

/** Calls that only say something: a placeholder in their text is honest. */
const SAYS = /(?:^|\.)(?:skip|fixme|fail|ignore|inconclusive|log|info|warn|error|debug|print|println|printf|writeline|step|describe|test|it|annotate|displayname|description|reason|raises|\w*(?:error|exception))$/i;
const TYPES = /(?:^|\.)(?:fill|fillasync|type|press_?sequentially|presssequentiallyasync|send_?keys|select_?option|selectoptionasync|select_?by_?\w+|set_?input_?files|setinputfilesasync)$/i;
const NAMED = /\b(?:description|message|reason|title|label|note|comment|name|displayname)\s*[:=]\s*[$@frb]*$/i;

const SELECTS = /(?:^|\.)(?:css_?selector|xpath|locator|frame_?locator|query_?selector(?:_?all)?)$/i;
/** One bare word can be a real value of the application, for example a status "TODO" or "MISSING". */
const BARE = /^[A-Z]+$/;
/** Where the statement around a string starts: after a block opens or a statement ends. */
const BOUNDARY = /(?:(?:=>|->|\)|\belse|\btry|\bfinally|\bdo)\s*\{|;|\}\s*\n)(?![\s\S]*(?:(?:=>|->|\)|\belse|\btry|\bfinally|\bdo)\s*\{|;|\}\s*\n))/;

const unquoted = (t) => t.replace(/^("""|'''|["'`])([\s\S]*)\1$/, '$2').replace(/\\(["'`\\])/g, '$1');

/**
 * Decision 107 The placeholders that code would use as a value: a selector, a URL, an expected value, typed text, or a
 * constant. Comments, documentation, test titles, messages and errors may say that something is missing.
 * @param {string} source readable text of the file (one that was escaped twice: its recovered copy)
 * @param {string} language '' for a data file
 * @param {string} [role]
 * @returns {{value:string, use:'selector'|'navigation'|'assertion'|'input'|'test data'|'constant', line:number}[]}
 */
export function findPlaceholderUses(source, language, role) {
  const s = String(source || '');
  const out = [];
  if (!s) return out;
  if (role === 'data') {
    s.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/"((?:\\.|[^"\\])*)"|([^",]+)/g)) if (isPlaceholder(m[1] ?? m[2]) && !BARE.test((m[1] ?? m[2]).trim())) out.push({ value: (m[1] ?? m[2]).trim().slice(0, 120), use: 'test data', line: i + 1 });
    });
    return out;
  }
  const lines = s.split('\n');
  for (const x of runningStrings(s, language)) {
    const text = unquoted(x.text);
    const line = s.slice(0, x.start).split('\n').length;
    const above = s.slice(Math.max(0, x.start - 400), x.start);
    const cut = BOUNDARY.exec(above);
    const before = cut ? above.slice(cut.index + cut[0].length) : above.slice(above.length < 400 ? 0 : above.indexOf('\n') + 1);
    const call = openCalls(before).pop() || '';
    if (SAYS.test(call)) continue;
    // CSS or XPath, where words and dots cannot be meant; a name, label or text can say anything.
    const strict = SELECTS.test(call) || /\bBy\.\w+\s*,\s*[rf]*$/.test(before);
    const use = TYPES.test(call) ? 'input' : strict ? 'selector' : statementUse(lines, line - 1, role);
    const selector = use === 'selector';
    const url = !selector && (/^(?:https?:\/\/|\/)\S/.test(text) || use === 'navigation');
    let value = isPlaceholder(text, { selector: strict }) ? text.trim() : '';
    if (!value) value = embeddedPlaceholder(text, url ? 'url' : 'selector');
    if (!value) continue;
    if (!selector && !url) {
      // Only typing one of these is never meant.
      if (BARE.test(value) && !(use === 'input' && /^(?:TODO|FIXME|TBD)$/.test(value))) continue;
      // A text that is no argument of a known use counts only when the code keeps it as a value.
      if (use === 'reference' && (!/[=:]\s*[$@frb]*$/.test(before) || NAMED.test(before))) continue;
    }
    const shown = use === 'reference' ? (url ? 'navigation' : 'constant') : use;
    if (!out.some((p) => p.line === line && p.value === value)) out.push({ value: value.slice(0, 120), use: shown, line });
  }
  return out;
}

const ADVICE = {
  selector: 'Record a step on this element, or find its locator on the page, and write it here.',
  navigation: 'Let the test open the page itself, or read the address from configuration.',
  assertion: 'Write the expected value, or leave the check out until it is known.',
  input: 'Write the value to type, or read it from test data.',
  'test data': 'Fill in the value in this data file.',
  constant: 'Write the real value here before the code uses it.',
};

/** Decision 107 One line per finding, the same words in the Automation tab, the Markdown file, the README and the reports. */
export function placeholderLines(files) {
  return (files || []).flatMap((f) => (f.placeholderUses || []).map((p) => `${f.name || f.path} line ${p.line}${f.recovery ? ' (line of the readable text)' : ''} (${p.use}): ${JSON.stringify(p.value)} only says that something is missing. The script cannot run with it. ${ADVICE[p.use]}`));
}

// ------------------------------------------------------------------ the classes

const sayable = (v) => String(v).replace(/\s+/g, ' ').trim();

/**
 * Decision 107 The class of every locator the answer lists, the rate of the concrete ones, and what code misuses.
 * `classes` add up to `generated`. Nothing is taken out of the official metric: these numbers stand next to it.
 * @param {any} run a processed or stored automation run
 * @returns {{generated:number, classes:Record<string, number>, items:{id:string, class:string, verdict?:string, fixed?:boolean}[],
 *   malformedPlaceholders:number, concrete:{total:number, fromRecording:number, rate:number|null},
 *   citations:{checked:number, ok:number, missing:number, incorrect:number, nonexistent:number}|null,
 *   misuse:{placeholders:number, references:number, navigation:number}}|null} null for a run without a grounding result
 */
export function locatorDiagnostics(run) {
  const g = run && run.grounding;
  if (!g || !g.items) return null;
  const files = run.files || [];
  const used = [...new Set(files.flatMap((f) => (f.placeholderUses || []).map((p) => sayable(p.value))))];
  // The same text, or (an unfilled part of a longer selector) the same part.
  const runs = (i) => [i.value, i.name].some((v) => v && used.some((u) => u === sayable(String(v).slice(0, 120)) || (/^[<\/]/.test(u) && sayable(v).includes(u))));
  const items = g.items.filter((i) => i.kind === 'locator').map((i) => {
    const recorded = i.verdict === 'grounded' || i.verdict === 'derived';
    const empty = !String(i.value || '').trim();
    const cls = recorded ? i.verdict : empty ? 'malformed' : isPlaceholderLocator(i) ? (runs(i) ? 'misuse' : 'missing') : 'ungrounded';
    return { id: i.id || '', class: cls, verdict: i.verdict, ...(i.fixedAt ? { fixed: true } : {}) };
  });
  const problems = ((run.locatorReport && run.locatorReport.problems) || []).filter((p) => !p.recovered);
  for (const p of problems) items.push({ id: p.id || `#${p.index}`, class: 'malformed', ...(p.placeholder ? { placeholder: true } : {}) });
  const n = (c) => items.filter((i) => i.class === c).length;
  const fromRecording = n('grounded') + n('derived');
  const total = fromRecording + n('ungrounded');
  const refs = files.flatMap((f) => (f.recordIds || []).filter((r) => r.reference));
  const uses = files.flatMap((f) => f.placeholderUses || []);
  return {
    generated: items.length,
    classes: Object.fromEntries(LOCATOR_CLASSES.map(([c]) => [c, n(c)])),
    items,
    malformedPlaceholders: problems.filter((p) => p.placeholder).length,
    concrete: { total, fromRecording, rate: total ? fromRecording / total : null },
    citations: g.citations || null,
    misuse: { placeholders: uses.length, references: refs.length, navigation: uses.filter((p) => p.use === 'navigation').length + refs.filter((r) => r.use === 'navigation').length },
  };
}

/** Decision 107 The diagnostics in words, the same in the tab and the exports; empty without a grounding result. */
export function locatorClassLines(run) {
  const d = locatorDiagnostics(run);
  if (!d || !d.generated) return [];
  const c = d.citations;
  const bad = c ? [['missing', 'without a step'], ['incorrect', 'with a wrong step'], ['nonexistent', 'with a step that does not exist']].filter(([k]) => c[k]).map(([k, t]) => `${c[k]} ${t}`) : [];
  return [
    ...LOCATOR_CLASSES.filter(([k]) => d.classes[k]).map(([k, label]) => `${label}: ${d.classes[k]}${['grounded', 'derived'].includes(k) ? '' : ` (${d.items.filter((i) => i.class === k).map((i) => i.id || 'no id').join(', ')})`}${k === 'malformed' && d.malformedPlaceholders ? `; ${d.malformedPlaceholders} of them say that the locator is missing` : ''}`),
    d.concrete.total ? `Concrete locators from the recording: ${d.concrete.fromRecording} of ${d.concrete.total}. This is a diagnostic; the grounding line counts every locator.` : 'No concrete locator in the list.',
    ...(bad.length ? [`Step citations: ${c.ok} of ${c.checked} right, ${bad.join(', ')}.`] : []),
  ];
}
