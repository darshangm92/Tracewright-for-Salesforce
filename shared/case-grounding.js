// GRD-03 Grounding hints for manual test cases: the on-screen names a case quotes that neither the recording, the
// imported metadata nor the acceptance criteria show. Hints, not errors: a case may rightly name a field the tester did
// not touch. Deterministic and pure: no DOM, no chrome.*, no model call.
//
// What counts as a name: a quoted text in a step's action or expected result that is not a typed or chosen value, a
// path or a key. A quoted message is compared with the recorded messages; the values inside it may differ (the record's
// name in `Opportunity "Acme" was created.`).

import { sfConfig } from './dual.js';
import { recordIdEvidence } from './record-ids.js';
import { recordRefs, resolveRecordRefs } from './record-refs.js';

const norm = (s) => String(s ?? '').toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().replace(/^\*\s*|\s*[*:]$/g, '').trim();

/**
 * GRD-03 The quoted texts of a sentence with what stands before each. Quotes inside a quote belong to the outer one,
 * with or without backslashes: `"Opportunity "Acme" was created."` is one text.
 * @returns {{text:string, before:string}[]}
 */
export function quotedTexts(sentence) {
  const s = String(sentence || '').replace(/\\(["'])/g, '$1').replace(/[“”]/g, '"');
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '"') continue;
    const opens = /^$|[\s([{:=,/-]/.test(s[i - 1] || '') && /\S/.test(s[i + 1] || '');
    const closes = depth > 0 && /\S/.test(s[i - 1] || '') && /^$|[\s)\]}.,;:!?/'-]/.test(s[i + 1] || '');
    if (closes && !(opens && depth === 0)) { depth--; if (!depth) out.push({ text: s.slice(start, i).trim(), before: s.slice(0, start - 1) }); } else if (opens) { if (!depth) start = i + 1; depth++; }
  }
  // Quotes that do not pair up: the plain reading, so nothing is lost.
  if (depth) return [...s.matchAll(/"([^"]+)"/g)].map((m) => ({ text: m[1].trim(), before: s.slice(0, m.index) }));
  return out.filter((x) => x.text);
}

/** A message with its own quoted values left open: `Opportunity "Acme" was created.` fits any record name. */
const messageShape = (s) => norm(s).replace(/"[^"]*"|\b\d[\d.,/:-]*\b/g, '*').replace(/[.!]$/, '');

const VALUE_BEFORE = /(?:\b(?:enter|type|input|fill(?: in)?|paste|choose|pick|select|search(?: for)?)(?:\s+(?:the|a|an|option|value|text|date|today's date))*|\b(?:to|equals?|equal to|is|contains?|containing|displays?|shows?|showing|value|values|with|as|option|=|reads?|matches|between|and value))\s*[:=]?\s*$/i;
const MESSAGE_BEFORE = /\b(?:toast|message|error|errors|warning|notification|text|reads|says|saying|stating|states)\b[^"]{0,24}$/i;
const KEYS = new Set('enter tab esc escape space backspace delete home end'.split(' '));

/** Every name the recording, its page snapshots, the metadata and the criteria show. */
function knownNames(recording, metadata, criteria) {
  const names = new Set();
  const messages = new Set();
  const add = (v) => { const n = norm(v); if (n) names.add(n); };
  const target = (t) => {
    if (!t) return;
    for (const k of ['accessibleName', 'ariaLabel', 'label', 'name', 'placeholder', 'title', 'text', 'selectionName']) add(t[k]);
    for (const c of t.candidates || []) { add(c.name); if (['text', 'label', 'placeholder', 'title'].includes(c.strategy)) add(c.value); if (c.scope) add(c.scope.name); }
  };
  for (const e of (recording && recording.events) || []) {
    target(e.target);
    target(e.dropTarget);
    for (const k of ['label', 'value', 'newValue', 'oldValue', 'expected', 'column', 'columnField', 'gridName', 'rowLabel', 'rowKey', 'rowKeyColumn', 'field', 'title', 'cpqAction', 'cpqScreen']) add(e[k]);
    for (const f of e.files || []) add(f.name);
    if (e.type === 'observe') { add(e.text); if (e.text) messages.add(messageShape(e.text)); }
  }
  // Snapshots hold what else was on the page: fields, buttons, links, tabs, related lists, path stages.
  const leaves = (v) => { if (typeof v === 'string') add(v); else if (Array.isArray(v)) v.forEach(leaves); else if (v && typeof v === 'object') Object.values(v).forEach(leaves); };
  for (const s of (recording && recording.snapshots) || []) leaves({ ...s, url: '' });
  for (const m of metadata || []) {
    if (m && m.object) { add(m.object.name); add(m.object.label); }
    for (const f of (m && m.fields) || []) { add(f.label); add(f.name); for (const p of f.picklistValues || []) { add(p.label); add(p.value); } }
  }
  const texts = (criteria || []).map((c) => norm(c && c.text)).filter(Boolean);
  return { names, messages, inCriteria: (n) => n.length > 2 && texts.some((t) => t.includes(n)) };
}

/**
 * GRD-03 The names of each case that nothing shows. Cases without such a name are left out.
 * @param {any[]} cases
 * @param {any} recording the run's recording; without one nothing can be compared, so there are no hints
 * @param {any[]} [metadata] imported object metadata (SF-08)
 * @param {{id:string, text:string}[]} [criteria]
 * @returns {{id:string, names:string[]}[]} names as the case writes them, each once
 */
export function groundCases(cases, recording, metadata, criteria) {
  if (!recording || !((recording.events || []).length || (recording.snapshots || []).length)) return [];
  // Decision 100: compared as if the case named the recorded ID, so cleaning the request changes no hint.
  const refs = recordRefs(recordIdEvidence(recording.events || [], sfConfig).created);
  const known = knownNames(recording, metadata, criteria);
  const out = [];
  for (const c of cases || []) {
    // "Opportunity Name = Acme": only the value is data; the field before it is a name like any other.
    const data = (c.testData || []).map((d) => norm(String(d).replace(/^[^=:]*[=:]\s*/, '')));
    const names = [];
    for (const step of c.steps || []) {
      for (const sentence of [step.action, step.expected]) {
        for (const { text, before } of quotedTexts(resolveRecordRefs(sentence, refs))) {
          const n = norm(text);
          if (n.length < 2 || !/[\p{L}]/u.test(n)) continue; // numbers, dates, symbols
          if (/^(?:https?:)?\/|^\S+\/\S*$|\?\S+=/.test(text) || /<[A-Z]+(?:_\d+)?>/.test(text)) continue; // a path or a masked value
          if (known.names.has(n) || known.inCriteria(n) || names.some((x) => norm(x) === n)) continue;
          if (data.some((d) => d.includes(n))) continue; // a value of the case's own test data
          const message = MESSAGE_BEFORE.test(before) || / .*[.!]$/.test(text);
          if (message) { if (!known.messages.has(messageShape(text))) names.push(text); continue; }
          if (VALUE_BEFORE.test(before)) continue;
          if (KEYS.has(n) && /\bpress(?:es)?\b/i.test(before)) continue;
          names.push(text);
        }
      }
    }
    if (names.length) out.push({ id: c.id, names });
  }
  return out;
}

/** GRD-03 The line of a case card: "2 names not seen in the recording or metadata: Edit, Description". */
export function caseHintText(hint) {
  const n = hint.names.length;
  return `${n} name${n === 1 ? '' : 's'} not seen in the recording or metadata: ${hint.names.map((x) => `"${x}"`).join(', ')}`;
}
