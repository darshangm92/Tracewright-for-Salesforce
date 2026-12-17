// Owner decision 107: texts that stand where a value is missing ("/* TODO: Amount locator */", "<MISSING>",
// "TODO_SAVE_BUTTON_SELECTOR"). They are honest in a gap or a comment, and they are never evidence: a placeholder is not a
// grounded locator, and code that runs with one cannot work. Pure: no DOM, no chrome.*. The spellings come from the
// archived answers. A masked value of SEC-02 (<EMAIL_1>, <MASKED>) and the reference to a created record
// (<NEW_OPPORTUNITY_ID_1>, decision 100) stand for a known value and are not placeholders here.
import { RECORD_REF } from './record-refs.js';

const MARK = '(?:TODO|FIXME|TBD|MISSING|PLACEHOLDER)';
const WHOLE = new RegExp(`^(?:${MARK}(?:\\s*[:(_\\u2013-].*)?)$`, 's');
const IN_WORDS = /^(?:(?:missing|unknown|no) (?:locator|selector)|(?:locator|selector) (?:is )?(?:missing|unknown|not (?:recorded|captured|available|provided|found))|not (?:recorded|captured))\.?$/i;
/** Words that make an angle-bracketed name a note about something missing. */
const NOTE = /\b(?:todo|fixme|tbd|missing|placeholder|unknown|locator|selector|not (?:recorded|captured|available)|closed shadow root)\b|_(?:SELECTOR|LOCATOR|VALUE|ID|URL)$/i;
const MASKED = /^<(?:MASKED|[A-Z][A-Z0-9_]*_\d+)>$/;
// Not the name of a group in a regular expression: (?<id>...), Python (?P<id>...).
const ANGLE = /(?<!\?P?)<[A-Za-z][\w .:-]*>/g;
const NOTE_COMMENT = new RegExp(`/\\*\\s*${MARK}\\b[\\s\\S]*?\\*/`, 'i');

const isRef = (t) => new RegExp(`^(?:${RECORD_REF.source})$`).test(t);
const known = (t) => MASKED.test(t) || isRef(t);

/**
 * Decision 107 Does the whole text stand for something missing?
 * @param {any} text
 * @param {{selector?:boolean}} [opts] `selector`: the text is CSS or XPath, where a comment or a name in angle brackets
 *   can never be a selector, whatever it says; dots alone are one there, while a real button can be called "..."
 */
export function isPlaceholder(text, opts = {}) {
  const s = typeof text === 'string' ? text.trim() : '';
  if (!s || known(s)) return false;
  if (/^\/\*[\s\S]*\*\/$/.test(s) && !s.slice(2, -2).includes('*/')) return !!opts.selector || NOTE_COMMENT.test(s);
  if (/^<[^<>]*>$/.test(s)) return !!opts.selector || NOTE.test(s.slice(1, -1));
  if (/^(?:\.{3}|\u2026)$/.test(s)) return !!opts.selector;
  return WHOLE.test(s) || IN_WORDS.test(s);
}

/**
 * Decision 107 The placeholder inside a longer text that runs, or '': a note comment or an unfilled name in a selector,
 * and an unfilled name in a URL (`/lightning/r/Opportunity/<recordId>/view`).
 * @param {string} text
 * @param {'selector'|'url'} kind
 */
export function embeddedPlaceholder(text, kind) {
  const s = String(text || '');
  const note = kind === 'selector' && NOTE_COMMENT.exec(s);
  if (note) return note[0];
  const names = (s.match(ANGLE) || []).filter((t) => !known(t));
  if (kind === 'url') return names[0] || (/(?<=\/)(?:YOUR|REPLACE)_[A-Z0-9_]+/.exec(s) || [''])[0];
  return names.find((t) => NOTE.test(t.slice(1, -1))) || '';
}

/** Decision 107 Is a structured locator only a note that the locator is missing? For a role the name counts too. */
export function isPlaceholderLocator(loc) {
  if (!loc || typeof loc !== 'object') return false;
  const code = !['role', 'label', 'text', 'placeholder', 'testid'].includes(loc.strategy);
  if (isPlaceholder(loc.value, { selector: code })) return true;
  if (code && embeddedPlaceholder(loc.value, 'selector')) return true;
  return loc.strategy === 'role' && isPlaceholder(loc.name);
}
