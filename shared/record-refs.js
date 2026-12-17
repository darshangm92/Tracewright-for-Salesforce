// Owner decisions 100 and 104: the IDs of records that the recorded journey created never reach a model. Every request is
// cleaned as one finished text, like the browser's fake file paths (decision 86), so no evidence field can be
// forgotten. An ID becomes a symbolic reference, `<NEW_OPPORTUNITY_ID_1>`: the object, the route and which record is
// meant stay; the value goes. Deterministic and pure: no DOM, no chrome.*, no model call.
//
// Only a record the recording itself shows being created is replaced (recordIdEvidence(), decision 97). A record that
// existed before, or whose origin is not known, keeps its ID. The recording, the stored evidence and every local check
// keep the real values: only the copy that is sent changes.

const key15 = (id) => String(id).slice(0, 15);
const HEADING = '## Records created while recording';

/** Salesforce's checksum: the 3 characters that make the 18 character form of a 15 character ID. */
export function idSuffix(id) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
  return [0, 5, 10].map((at) => abc[[...id.slice(at, at + 5)].reduce((n, c, i) => n + (/[A-Z]/.test(c) ? 1 << i : 0), 0)]).join('');
}

/**
 * Decision 100 The reference of each created record, numbered per object in the order of creation. The same recording
 * always gives the same references, so test cases and scripts speak about a record by the same name.
 * @param {...({id:string, object:string}[]|undefined)} lists `created` of recordIdEvidence(); the first list keeps its numbers
 * @returns {{placeholder:string, id:string, object:string}[]}
 */
export function recordRefs(...lists) {
  const out = [];
  const count = {};
  for (const { id, object } of lists.flatMap((l) => l || [])) {
    if (out.some((r) => key15(r.id) === key15(id))) continue;
    const kind = String(object || '').toUpperCase().replace(/[^A-Z0-9_]/g, '') || 'RECORD';
    count[kind] = (count[kind] || 0) + 1;
    out.push({ placeholder: `<NEW_${kind}_ID_${count[kind]}>`, id, object: object || '' });
  }
  return out;
}

/** The ways a text can hold one ID: as recorded, as 15 characters, and in the 18 character form in any letter case. */
function patterns(ref) {
  const core = key15(ref.id);
  const ends = [...new Set([ref.id.slice(15), idSuffix(core)])].filter(Boolean);
  return [
    // 15 characters in their own letter case are the ID, whatever stands around them.
    new RegExp(`${core}(?:${ends.join('|')})?`, 'g'),
    new RegExp(`(?:(?<![A-Za-z0-9])|(?<=%[0-9A-Fa-f]{2}))${core}(?:${ends.join('|')})(?![A-Za-z0-9])`, 'gi'),
  ];
}

// Lightning writes page references into links as base64 JSON (`inContextOfRef=1.eyJ...`, `one.app#eyJ...`).
const ENCODED = /eyJ(?:[A-Za-z0-9+/_-]|%2[BbFf]){8,}(?:=|%3[Dd]){0,2}/g;

function decoded(token) {
  try { return atob(token.replace(/%2[Bb]/g, '+').replace(/%2[Ff]/g, '/').replace(/%3[Dd]|=/g, '').replace(/-/g, '+').replace(/_/g, '/')); } catch { return ''; }
}

const holds = (text, ref) => patterns(ref).some((re) => re.test(text));

/** Decision 100 The text with every ID of a created record replaced by its reference; nothing else changes. */
export function withoutCreatedIds(text, refs) {
  if (typeof text !== 'string' || !(refs || []).length) return text;
  let s = text.replace(ENCODED, (token) => { const plain = decoded(token); const ref = refs.find((r) => holds(plain, r)); return ref ? ref.placeholder : token; });
  for (const ref of refs) for (const re of patterns(ref)) s = s.replace(re, () => ref.placeholder);
  return s;
}

/** Decision 104 The created records whose ID a text still holds, encoded links included: empty for every request. */
export function exposedRecordIds(text, refs) {
  const s = String(text || '');
  const plain = [s, ...(s.match(ENCODED) || []).map(decoded)];
  return (refs || []).filter((r) => plain.some((t) => holds(t, r))).map((r) => r.id);
}

/**
 * Decision 100 One finished user message for a model: cleaned, and with a note on top that says what the references
 * in it mean. A message about no created record is returned exactly as it was.
 */
export function sendableText(text, refs) {
  const s = withoutCreatedIds(text, refs);
  const used = typeof s === 'string' ? (refs || []).filter((r) => s.includes(r.placeholder)) : [];
  if (!used.length || s.includes(HEADING)) return s;
  return [
    HEADING,
    ...used.map((r) => `- ${r.placeholder}: the ID of ${r.object ? `the ${r.object} record` : 'a record'} that the recorded steps created.`),
    'The recorded ID is left out on purpose: every run creates another record with another ID. The name in angle brackets is a reference, not a value. Never write it, or an ID in its place, into a test step, test data, a locator or code.',
    'In a test case say which page opens, for example "the record page of the new Opportunity". In a script stay on the page that opens after Save, or read the ID from its URL at run time. A test that needs such a record creates it first.',
    '',
    s,
  ].join('\n');
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Decision 100 For local checks and records only, never for code that runs: the references turned back into the IDs. */
export function resolveRecordRefs(value, refs) {
  if (!(refs || []).length) return value;
  if (typeof value === 'string') {
    return refs.reduce((s, r) => { const name = escapeRe(r.placeholder.slice(1, -1)); return s.replace(new RegExp(`<${name}>|%3C${name}%3E|(?<=[/=])${name}(?![A-Z0-9_])`, 'gi'), () => r.id); }, value);
  }
  if (Array.isArray(value)) return value.map((v) => resolveRecordRefs(v, refs));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveRecordRefs(v, refs)]));
  return value;
}

/** Decision 104 A reference written as if it were an ID, in any of the forms a model may give it. */
export const RECORD_REF = /<NEW_[A-Z0-9_]+_ID_\d+>|%3CNEW_[A-Z0-9_]+_ID_\d+%3E|(?<=[/=])NEW_[A-Z0-9_]+_ID_\d+/g;

/** The entries that let a local check read references like masked values (they never join a stored mask map). */
export const refMaskEntries = (refs) => (refs || []).map((r) => ({ placeholder: r.placeholder, value: r.id }));
