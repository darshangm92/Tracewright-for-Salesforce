// Owner decision 96: a generated file that was escaped twice. This module finds it, and builds one candidate text when
// there is only one way to read it. It never replaces anything: the file keeps the model's text, a candidate is shown
// and reported apart, and only a parser of the file's language can confirm it (tools/eval/syntax.js; the extension has
// none, except for JSON, and says so). Pure: no DOM, no chrome.*, and nothing is ever run.
//
// Two encodings are known from real answers:
// - `whole-file`: the whole text went through JSON escaping once more. Every quote has a backslash, so one JSON
//   decoding is its exact inverse.
// - `line-breaks`: only the line breaks did. The quotes are right, and a backslash inside a string is the language's
//   own (`"[data-testid=\"save\"]"`, `r"\d+"`, `"C:\\new"`): it must stay. Removing it broke line 43 of the D93
//   related-list-new file in the earlier diagnostics.
import { isDoubleEscaped } from './escaping.js';
import { scanSource } from './source-lexer.js';

const LANGS = ['TypeScript', 'JavaScript', 'Python', 'Java', 'C#', 'JSON'];
const BY_EXT = { py: 'Python', js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', java: 'Java', cs: 'C#', json: 'JSON' };

/** Decisions 89 and 96 The language of a generated file: its extension, else the run's language for code without one. */
export function sourceLanguage(filePath, language) {
  const ext = (/\.([A-Za-z0-9]+)$/.exec(String(filePath || '')) || [])[1];
  return ext ? BY_EXT[ext.toLowerCase()] || '' : language || '';
}

/**
 * Decision 96 Does this file hold line breaks written as the two characters "\n"? Told from where they are: outside a
 * string, a comment or a regular expression no supported language allows them. The older rule (one long line with at
 * least five of them) still counts.
 */
export function hasEscapedBreaks(content, language) {
  const s = String(content || '');
  if (!s.includes('\\n')) return false;
  if (isDoubleEscaped(s)) return true;
  if (!LANGS.includes(language)) return false;
  if (scanSource(s, language).some((p) => p.type === 'code' && /\\[nrt]/.test(s.slice(p.start, p.end)))) return true;
  // One line that starts with a comment is all comment to the scanner.
  return s.trim().split('\n').length === 1 && /^\s*(?:#|\/\/|\/\*)/.test(s) && (s.match(/\\n/g) || []).length >= 2;
}

/** The whole text escaped once more: no quote without a backslash, and it decodes as one JSON string. */
function decodeWhole(s) {
  if (/(?<!\\)(?:\\\\)*"/.test(s)) return null;
  try { return JSON.parse(`"${s}"`); } catch { return null; }
}

/** Only the line breaks (and tabs) outside strings escaped: returns {text} or {why}. */
function decodeBreaks(s, language) {
  let out = '';
  for (const p of scanSource(s, language, { escapedBreaks: true })) {
    const t = s.slice(p.start, p.end);
    if (p.open) return { why: 'a text or comment does not end' };
    if (p.type === 'code') {
      const code = t.replace(/\\([nrt])/g, (_, c) => ({ n: '\n', r: '', t: '\t' }[c]));
      if (code.includes('\\')) return { why: 'there are other backslashes outside the strings' };
      out += code;
    } else if (p.type === 'comment') out += p.multiline ? t.replace(/\\n/g, '\n').replace(/\\t/g, '\t') : t;
    else if (p.type === 'string' && p.multiline && (p.raw || p.block) && /\\n/.test(t)) return { why: 'a text over several lines holds "\\n", which can be a line break or part of the text' };
    else out += t;
  }
  return { text: out };
}

/**
 * Decision 96 What can be said about one file. `none`: not escaped twice. `candidate`: exactly one way to read it, not
 * yet confirmed by a parser. `ambiguous`: no safe reading; the file stays blocked. `unsupported`: no rules for this
 * file type.
 * @param {string} content the file as the model wrote it
 * @param {string} language from sourceLanguage()
 * @returns {{status:'none'|'candidate'|'ambiguous'|'unsupported', encoding?:'whole-file'|'line-breaks', text?:string, reason?:string}}
 */
export function recoverSource(content, language) {
  const s = String(content || '');
  if (!hasEscapedBreaks(s, language)) return { status: 'none' };
  if (!LANGS.includes(language)) return { status: 'unsupported', reason: 'no recovery rules for this file type' };
  const body = s.replace(/\s+$/, '');
  if (body.includes('\n')) return { status: 'ambiguous', reason: 'the file has real and escaped line breaks' };
  const whole = decodeWhole(body);
  const breaks = decodeBreaks(body, language);
  if (whole != null && breaks.text != null && whole !== breaks.text) return { status: 'ambiguous', reason: 'it can be read in two ways: the whole file escaped, or only its line breaks' };
  if (whole != null) return { status: 'candidate', encoding: 'whole-file', text: whole };
  if (breaks.text != null) return { status: 'candidate', encoding: 'line-breaks', text: breaks.text };
  return { status: 'ambiguous', reason: breaks.why };
}

export const ENCODING_LABELS = Object.freeze({ 'whole-file': 'the whole file was escaped twice', 'line-breaks': 'only the line breaks were escaped twice' });
