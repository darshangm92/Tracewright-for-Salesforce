// Owner decision 97: Salesforce record IDs that the recorded journey created, written into generated code. Such an ID
// belongs to the record made while recording: the next run creates another one, so the script opens, checks or searches
// the wrong record. Deterministic and pure: no DOM, no chrome.*, no model call.
//
// An ID counts only when the recording itself shows it, in the URL of a record page or an ID parameter, and shows that
// the journey created the record. A record that the recording opened without creating it is a prerequisite and is never
// flagged. A text that only looks like an ID is never flagged either. The code is never changed and no other ID or
// selector is proposed: the finding says where a run can get its own.
import { sfUrl } from './dual.js';
import { scanSource } from './source-lexer.js';
import { RECORD_REF } from './record-refs.js';

const USER_ACTIONS = new Set(['click', 'dblclick', 'keydown', 'submit']);

/** The record IDs a URL names: a Lightning record page, or a parameter called id, recordId or <prefix>__id. */
function idsInUrl(url, cfg) {
  const ctx = sfUrl.parseSfUrl(url, cfg);
  const out = ctx.recordId ? [{ id: ctx.recordId, object: ctx.objectApiName }] : [];
  try {
    for (const [k, v] of new URL(url).searchParams) if (/(?:^|_)(?:id|recordid)$/i.test(k) && sfUrl.isRecordId(v)) out.push({ id: v, object: '' });
  } catch { /* not a URL */ }
  return out;
}

const key15 = (id) => id.slice(0, 15);
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

/**
 * Was the record first seen at event `at` created by the steps before it? Returns how that is known, or ''. Decision
 * 159: page messages and tab changes reach the worker on two ways, so the success message can be stored before the
 * navigation it belongs to. An event of the top page on another URL than the tab's last navigation is that navigation.
 */
function creationEvidence(events, at, object, cfg) {
  const e = events[at];
  const mine = events.slice(0, at).filter((x) => (x.tab || 0) === (e.tab || 0));
  let came = e.fromUrl;
  if (e.type !== 'navigate') {
    const last = mine.filter((x) => x.type === 'navigate').pop();
    if (!last || !last.url || last.url === e.url || (e.frame && e.frame.isTop === false)) return '';
    came = last.url;
  }
  const from = came || (mine.filter((x) => x.url && x.url !== e.url).pop() || {}).url || '';
  const action = mine.filter((x) => USER_ACTIONS.has(x.type)).pop();
  if (!action) return '';
  const toasts = (list) => list.filter((x) => x.type === 'observe' && x.kind === 'toast' && (!x.variant || x.variant === 'success'));
  const t = action.target || {};
  const name = String(t.accessibleName || t.text || '').trim();
  const isLink = t.role === 'link' || t.tag === 'a';
  const fromCtx = from ? sfUrl.parseSfUrl(from, cfg) : null;
  // Save on the object's New page: the page goes straight to the new record.
  if (fromCtx && fromCtx.pageType === 'new-record' && (!object || same(fromCtx.objectApiName, object)) && !isLink) return `saved on the New ${fromCtx.objectApiName} page`;
  // Created in a dialog: the message names the record and the tester then opens it by that name.
  const created = ((cfg && cfg.observe && cfg.observe.recordCreatedText) || []).map((p) => new RegExp(p, 'i'));
  if (name && toasts(mine).some((x) => created.some((re) => re.test(x.text || '')) && String(x.text).includes(name))) return `the message said that ${JSON.stringify(name)} was created`;
  return '';
}

/**
 * Decision 97 The record IDs of a recording: `created` in the journey, or `existing` before it.
 * @param {any[]} events every recorded event, in order
 * @param {any} [cfg] effective sf-config
 * @returns {{created:{id:string, object:string, step:number, why:string}[], existing:{id:string, object:string, step:number}[]}}
 *   `step` is the position in the recording, from 1
 */
export function recordIdEvidence(events, cfg) {
  const out = { created: [], existing: [] };
  const seen = new Set();
  const list = events || [];
  list.forEach((e, i) => {
    // Where a navigation came from was on the screen before where it goes.
    const urls = [e.fromUrl, e.url].filter(Boolean);
    for (const url of urls) {
      for (const { id, object } of idsInUrl(url, cfg)) {
        if (seen.has(key15(id))) continue;
        seen.add(key15(id));
        const why = url === e.url ? creationEvidence(list, i, object, cfg) : '';
        (why ? out.created : out.existing).push({ id, object, step: i + 1, ...(why ? { why } : {}) });
      }
    }
  });
  return out;
}

const NAVIGATION = /(?:\bgoto|\bGotoAsync|GoToUrl|navigate(?:To)?|\bNavigate\(\)|window\.open|(?:driver|page|browser|request)\w*\.(?:get|to|open))\s*\(|location(?:\.href)?\s*=/i;
const ASSERTION = /\bassert|\bexpect\s*\(|\bverify|should|to_?have_?url|url_?(?:contains|matches|to_?be)|wait_?for_?url/i;
const SELECTOR = /\bBy\.|\blocator\s*\(|frame_?locator|get_?by_?|find_?elements?|querySelector|visible_?unique|\[[\w-]+[~|^$*]?=/i;

/** The statement around a line: lines above are added while a call is still open. */
function statement(lines, n) {
  let text = lines[n];
  for (let k = n - 1; k >= 0 && k >= n - 5; k--) {
    const open = (text.match(/\)/g) || []).length > (text.match(/\(/g) || []).length || /^\s*[.+)]/.test(text) || /[(,+]\s*$/.test(lines[k]);
    if (!open) break;
    text = `${lines[k]}\n${text}`;
  }
  return text;
}

/** What the statement around line `n` does with a string; also used for placeholders (decision 107). */
export function statementUse(lines, n, role) {
  if (role === 'data') return 'test data';
  const s = statement(lines, n);
  if (ASSERTION.test(s)) return 'assertion';
  if (NAVIGATION.test(s)) return 'navigation';
  if (SELECTOR.test(s)) return 'selector';
  return 'reference';
}

/** Is this Python string a documentation string: a statement of its own? */
const isDocstring = (s, p) => p.multiline && /(?:^|[:\n])\s*$/.test(s.slice(0, p.start)) && /^\s*(?:\n|$)/.test(s.slice(p.end));

/**
 * The strings of a source that run, with the text they give: strings joined by `+` (or, in Python, side by side) are
 * one. Comments and Python documentation strings are left out.
 */
export function runningStrings(source, language) {
  if (!language) return [{ start: 0, text: source }];
  const parts = scanSource(source, language).filter((p) => p.type !== 'comment');
  const out = [];
  let joined = null;
  for (const p of parts) {
    const t = source.slice(p.start, p.end);
    if (p.type === 'code') {
      if (!(/^\s*\+\s*$/.test(t) || (language === 'Python' && /^\s*$/.test(t)))) joined = null;
      continue;
    }
    if (p.type === 'string' && language === 'Python' && isDocstring(source, p)) continue;
    out.push({ start: p.start, text: t });
    const bare = t.replace(/^["'`]+|["'`]+$/g, '');
    if (p.type !== 'string') { joined = null; continue; }
    if (joined) { joined.text += bare; joined.parts++; } else { joined = { start: p.start, text: bare, parts: 1, joined: true }; out.push(joined); }
  }
  return out.filter((x) => !x.joined || x.parts > 1);
}

/**
 * Decision 97 Where a generated file holds the ID of a record the journey created, in its 15 or its 18 character form.
 * @param {string} source the file's text, readable (one that was escaped twice: its recovered copy)
 * @param {string} language '' for a data file: the whole text is checked
 * @param {{id:string, object:string, step:number}[]} created
 * @param {string} [role]
 * @returns {{id:string, object:string, step:number, line:number, use:'navigation'|'assertion'|'selector'|'test data'|'reference'}[]}
 */
export function findRecordIds(source, language, created, role) {
  const s = String(source || '');
  const out = [];
  if (!(created || []).length || !s) return out;
  const lines = s.split('\n');
  const lineAt = (pos) => s.slice(0, pos).split('\n').length;
  const strings = runningStrings(s, role === 'data' && language !== 'JSON' ? '' : language);
  for (const c of created) {
    // A 15 character ID is the first part of its 18 character form; nothing longer or shorter is the same ID.
    const re = new RegExp(`(?<![A-Za-z0-9])${key15(c.id)}(?:${c.id.length === 18 ? c.id.slice(15) : '[A-Za-z0-9]{3}'})?(?![A-Za-z0-9])`, 'g');
    for (const x of strings) {
      for (const m of x.text.matchAll(re)) {
        const line = lineAt(x.joined ? x.start : x.start + m.index);
        if (out.some((f) => f.line === line && f.id === c.id)) continue;
        out.push({ id: c.id, object: c.object, step: c.step, line, use: statementUse(lines, line - 1, role) });
      }
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Decision 104 Where running code holds the reference a request gave in place of a created record's ID
 * (`<NEW_OPPORTUNITY_ID_1>`). It is no ID, so the script cannot work with it: the same fault as a hardcoded ID, in another
 * spelling. Comments and documentation may name it. Apart from findRecordIds(), which looks for real IDs only.
 * @returns {{id:string, object:string, step:number, line:number, use:string, reference:true}[]}
 */
export function findRecordRefs(source, language, refs, role) {
  const s = String(source || '');
  if (s.search(RECORD_REF) < 0) return [];
  const lines = s.split('\n');
  const out = [];
  for (const x of runningStrings(s, role === 'data' && language !== 'JSON' ? '' : language)) {
    for (const m of x.text.matchAll(RECORD_REF)) {
      const id = `<${m[0].replace(/^(?:<|%3C)|(?:>|%3E)$/g, '')}>`;
      const line = s.slice(0, x.joined ? x.start : x.start + m.index).split('\n').length;
      if (out.some((f) => f.line === line && f.id === id)) continue;
      const known = (refs || []).find((r) => r.placeholder === id);
      out.push({ id, object: known ? known.object : '', step: 0, line, use: statementUse(lines, line - 1, role), reference: true });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

const ADVICE = {
  navigation: 'Let the test create the record and stay on the page Save opens, or read the ID of an existing record from configuration.',
  assertion: 'Check the record page without a fixed ID, or compare with the ID this test read after Save.',
  selector: 'This value changes with every record. Find the element by a label, role or name from the recording.',
  'test data': 'Read the ID at run time after the record is created, or list an existing record as a prerequisite.',
  reference: 'Read the ID at run time from the record page this test opens after Save.',
};

/** Decision 97 One line per finding, for the Automation tab, the Markdown file, the archive's README.txt and the reports. */
export function recordIdLines(files) {
  return (files || []).flatMap((f) => (f.recordIds || []).map((r) => `${f.name || f.path} line ${r.line}${f.recovery ? ' (line of the readable text)' : ''} (${r.use}): ${r.reference ? `${r.id} is only a name for the ID of the ${r.object || 'Salesforce'} record created while recording, not a value. The script cannot run with it.` : `hardcoded ID ${r.id} of the ${r.object || 'Salesforce'} record that was created while recording (step ${r.step}). A new run creates another record.`} ${ADVICE[r.use]}`));
}
