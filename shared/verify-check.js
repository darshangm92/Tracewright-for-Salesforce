// AUTO-08 / owner decision 33: judge a verifier result in its context. A locator is resolved only with exactly one
// visible match in the right frame, on the right page, inside a dialog when it was recorded in one. Pure module.
import { sfUrl } from './dual.js';

/** The page identity used for the page check: page type and object (or tab, setup node, Visualforce page). */
export function pageKey(url, cfg) {
  const p = sfUrl.parseSfUrl(url || '', cfg);
  const what = p.objectApiName || p.tab || p.setupNode || p.vfPage || '';
  // A record page and its edit or related-list views are the same page for a locator.
  const type = ['record-view', 'record-edit', 'related-list'].includes(p.pageType) ? 'record' : p.pageType;
  return `${type}:${what}`;
}

/** Readable page name for messages: "record page of Opportunity", "new-record page of Opportunity". */
export function pageLabel(key) {
  const [type, what] = String(key).split(':');
  return `${type}${type.endsWith('page') ? '' : ' page'}${what ? ` of ${what}` : ''}`;
}

/** Is a recorded locator candidate the same as a structured locator from the script? */
export function candidateMatches(c, loc) {
  if (!c || !loc) return false;
  if (loc.strategy === 'css') return c.css === loc.value || (c.strategy === 'css' && c.value === loc.value);
  if (c.strategy !== loc.strategy) return false;
  if (loc.strategy === 'role') return (c.role === loc.value || c.value === loc.value) && (loc.name == null || c.name === loc.name);
  return c.value === loc.value;
}

const isTopLocator = (loc) => !(loc.framePath && loc.framePath.length);
const DIALOG_SCOPE = /dialog|modal/i;

/**
 * Owner decision 33 Where a locator is expected: the pages (top-frame locators only; a framed locator is checked by
 * its frame path) and whether it is inside a dialog. From the recorded events that used the same locator, or, when
 * none did, from the recording itself when all its top-frame steps happened on one page.
 * @returns {{pages:string[]|null, dialog:boolean|null, source:'locator'|'recording'|'framed'|'unknown'}}
 */
export function expectedContext(loc, recording, cfg) {
  if (!isTopLocator(loc)) return { pages: null, dialog: null, source: 'framed' };
  const events = ((recording && recording.events) || []).filter((e) => !e.ignored && !(e.framePath && e.framePath.length) && e.url);
  const hits = events.filter((e) => e.target && (e.target.candidates || []).some((c) => candidateMatches(c, loc)));
  if (hits.length) {
    const scoped = hits.some((e) => (e.target.candidates || []).some((c) => c.scope && DIALOG_SCOPE.test(c.scope.selector || '')));
    return { pages: [...new Set(hits.map((e) => pageKey(e.url, cfg)))], dialog: scoped ? true : null, source: 'locator' };
  }
  const all = [...new Set(events.map((e) => pageKey(e.url, cfg)))];
  if (all.length === 1) return { pages: all, dialog: null, source: 'recording' };
  return { pages: null, dialog: null, source: 'unknown' };
}

/**
 * AUTO-08 Sum the results of every frame that answered for each locator (two frames with the same path make the
 * locator ambiguous, so their matches add up).
 * @param {{results:{id:string, total:number, visible:number, status:string, text:string, note?:string, inDialog?:boolean|null}[]}[]} frames
 */
export function mergeFrameResults(frames) {
  const out = {};
  for (const f of frames || []) {
    for (const r of (f && f.results) || []) {
      const cur = out[r.id];
      if (!cur) { out[r.id] = { ...r, frames: 1 }; continue; }
      if (r.status === 'inaccessible' || cur.status === 'inaccessible') { out[r.id] = { ...cur, status: 'inaccessible', frames: cur.frames + 1 }; continue; }
      const total = cur.total + r.total;
      const visible = cur.visible + r.visible;
      out[r.id] = { ...cur, total, visible, frames: cur.frames + 1, status: total === 0 ? 'none' : visible === 0 ? 'hidden' : visible === 1 ? 'pass' : 'multiple', text: `${total} matches, ${visible} visible (in ${cur.frames + 1} frames)`, inDialog: null };
    }
  }
  return out;
}

const STATUS_TEXT = {
  pass: 'Exactly one visible match',
  none: 'No match',
  hidden: 'Matches are all hidden',
  multiple: 'More than one visible match',
  inaccessible: 'Context not accessible',
  noFrame: 'Frame not found or not accessible',
  wrongPage: 'Wrong page',
  wrongDialog: 'Not in the dialog',
};

/**
 * Owner decision 33 The verdict for one locator. `ok` means exactly one visible match in the right frame, page and
 * dialog; `confirmed` also needs a known page (a fix is accepted only then).
 * @param {any} result merged frame result, or undefined when no frame answered
 * @param {{pages:string[]|null, dialog:boolean|null, source:string}} expected
 * @param {string} tabUrl
 */
export function judge(result, expected, tabUrl, cfg) {
  const checks = { frame: 'ok', page: 'unknown', dialog: 'n/a' };
  if (!result) {
    return { status: 'noFrame', ok: false, confirmed: false, text: STATUS_TEXT.noFrame, detail: 'No frame on this page matches the locator\'s frame path, or the frame cannot be scripted.', checks: { ...checks, frame: 'missing' }, total: 0, visible: 0 };
  }
  let status = result.status;
  let detail = result.note || '';
  if (expected.source === 'framed') checks.page = 'framed';
  else if (expected.pages) {
    const here = pageKey(tabUrl, cfg);
    checks.page = expected.pages.includes(here) ? 'ok' : 'wrong';
    if (checks.page === 'wrong') { status = 'wrongPage'; detail = `Recorded on the ${expected.pages.map(pageLabel).join(' or ')}; the tab shows the ${pageLabel(here)}.`; }
  }
  if (expected.dialog === true) {
    checks.dialog = result.inDialog === false ? 'wrong' : result.inDialog ? 'ok' : 'unknown';
    if (status === 'pass' && checks.dialog === 'wrong') { status = 'wrongDialog'; detail = 'Recorded inside a dialog; the match on the page is not in an open dialog. Open the dialog first.'; }
  }
  const ok = status === 'pass';
  const confirmed = ok && (checks.page === 'ok' || checks.page === 'framed');
  // Owner decision 36: one visible match on a page that cannot be checked is still unresolved.
  if (ok && !confirmed) {
    detail = 'The recording does not show which page this element is on, so the page could not be checked.';
    return { status, ok, confirmed, text: `Unresolved, page not checked: ${result.text}`, detail, checks, total: result.total, visible: result.visible };
  }
  const seenAs = status === 'none' && result.seenAs && result.seenAs.length ? { seenAs: result.seenAs } : {};
  return { status, ok, confirmed, text: result.status === status ? `${STATUS_TEXT[status] || status}: ${result.text}` : STATUS_TEXT[status], detail, checks, total: result.total, visible: result.visible, ...seenAs };
}

/**
 * Owner decision 112 Why a locator with the right label finds nothing: the name a script compares is another one. Shown in
 * the panel only. It is not part of `detail`, because that text goes into the Fix with AI request (decision 114).
 * @param {{seenAs?:string[]}} res
 */
export function seenAsText(res) {
  const names = (res && res.seenAs) || [];
  if (!names.length) return '';
  return `The page shows this label, but a script looks for the exact name, and here that is ${names.map((n) => `"${n}"`).join(' or ')}.`;
}

/**
 * Owner decisions 33 and 36 Why a proposed fix cannot be accepted, and what makes it acceptable. Acceptance needs a
 * live check on the recorded page; the user's word that the page is right never replaces it.
 * @param {{checked?:boolean, ok?:boolean, confirmed?:boolean, status?:string, checks?:{page?:string}}} v the live
 *   verification of the proposed locator
 * @returns {string} '' when the fix is confirmed
 */
export function acceptanceHelp(v) {
  if (!v || v.confirmed) return '';
  if (!v.checked) return 'To accept a fix, open the page where this element was recorded in this tab, then run Fix with AI again so the new locator can be checked there.';
  if (v.status === 'wrongPage') return 'To accept a fix, open the page where this element was recorded, run Verify locators there, then run Fix with AI again.';
  if (v.ok && v.checks && v.checks.page === 'unknown') {
    return 'The recording does not show which page this element is on, so the fix cannot be accepted on any page. It becomes acceptable once the recording has a step on this element: record that step, generate the scripts again, then verify on that page.';
  }
  return 'To accept a fix, it must match exactly one visible element on the recorded page. Try again for another proposal, or rerun Verify locators after the page has changed.';
}
