// Owner decision 108: which locators of an archived answer are checked in which recorded page state, what a check means,
// and how the checks are counted. Pure: the browser part is verify.spec.mjs, the page part probe.js.
//
// Grounding (GRD-02) asks whether the recording supports a locator. This benchmark asks whether the locator finds the
// intended element on the page. Neither number stands in for the other, so both are reported per locator.
//
// Two engines look at each locator. The extension's verifier is what a user sees on the Automation tab. The script's own
// engine is what decides when the script runs: Playwright itself, or the rules of Selenium (CSS and XPath in the light DOM
// of one frame). A locator is verified only when both find exactly one visible element and it is the recorded one.
import { parseModelJson } from '../../../background/llm/json.js';
import { isPlaceholderLocator } from '../../../shared/placeholders.js';
import { redact } from '../../../shared/redact.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a recorded step does with its element, for the actionability check; '' for a step that only looks. */
const ACTIONS = { click: 'click', dblclick: 'click', hover: 'hover', keydown: 'edit', change: 'edit', select: 'edit', pickDate: 'edit', gridEdit: 'edit', upload: 'upload' };
export const actionOf = (e) => ACTIONS[e && e.type] || '';

/**
 * Decision 108 Every locator the answer lists, in its order, with how it entered the run and the states to check.
 * @param {{text:string, run:any, request:any, recording:any, uses?:Record<string,{state:number|null, why:string}>}} x
 *   `request.grounding.steps[n - 1]` is step n of the request
 * @returns {any[]} `skip` says why a locator is not checked: rejected, placeholder, state-not-recorded
 */
export function planCase({ text, run, request, recording, uses = {} }) {
  const listed = parseModelJson(String(text || '')).value;
  const raw = (isObj(listed) && Array.isArray(listed.locators)) ? listed.locators : [];
  const problems = new Map(((run.locatorReport && run.locatorReport.problems) || []).map((p) => [p.index, p]));
  const items = ((run.grounding && run.grounding.items) || []).filter((i) => i.kind === 'locator');
  const escaped = new Map(((run.escapeRecovery && run.escapeRecovery.locators) || []).map((x) => [x.id, x]));
  const events = (recording.events || []).filter((e) => !e.ignored);
  const at = (n) => events.findIndex((e) => e.id === (request.grounding.steps[n - 1] || {}).id);
  let next = 0;
  return raw.map((entry, i) => {
    const problem = problems.get(i + 1);
    const id = (isObj(entry) && typeof entry.id === 'string' && entry.id) || `#${i + 1}`;
    const base = { index: i + 1, id, intent: isObj(entry) ? String(entry.intent || '').slice(0, 120) : '' };
    if (problem && !problem.recovered) return { ...base, origin: 'rejected', skip: 'rejected', why: problem.errors.join('; '), locator: null, states: [] };
    const locator = run.locators[next];
    const item = items[next++] || null;
    const fix = escaped.get(id);
    const out = {
      ...base, origin: problem || fix ? 'recovered' : 'original', ...(fix ? { asWritten: { ...locator, ...fix.raw } } : {}),
      locator: { strategy: locator.strategy, value: locator.value, name: locator.name || '', framePath: locator.framePath || [], shadowPath: locator.shadowPath || [] },
      grounding: item && item.verdict, citation: item && item.citation, states: [],
    };
    if (isPlaceholderLocator(locator)) return { ...out, skip: 'placeholder', why: 'the answer says that this locator is missing' };
    const use = uses[id];
    if (use && use.state === null) return { ...out, skip: 'state-not-recorded', why: use.why };
    const cited = (item ? item.steps : []).filter((n) => at(n) >= 0);
    const [steps, from] = use ? [[use.state], 'declared'] : cited.length ? [cited, 'cited'] : [(item ? item.matchedSteps : []).filter((n) => at(n) >= 0), 'evidence'];
    if (!steps.length) return { ...out, skip: 'state-unknown', why: 'it cites no step, no step holds its evidence, and no use is declared' };
    return { ...out, from, ...(use ? { why: use.why } : {}), evidenceSteps: (item && item.matchedSteps) || [], states: steps.map((n) => ({ step: n, event: at(n) })) };
  });
}

/** Where a recorded page snapshot of the same page names the matched element; the recorder took it apart from the steps. */
export function snapshotEvidence(match, url, snapshots, locator) {
  const page = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };
  const names = [match.label, match.name, match.text].filter(Boolean);
  for (const s of (snapshots || []).filter((x) => page(x.url) === page(url))) {
    const field = (s.fields || []).find((f) => f.label && names.includes(f.label) && ['input', 'select', 'textarea'].includes(match.tag));
    if (field) return `page snapshot: field "${field.label}"`;
    if (match.role === 'button' && (s.buttons || []).includes(match.name || match.text)) return `page snapshot: button "${match.name || match.text}"`;
    const link = (s.links || []).find((l) => match.tag === 'a' && l.text === match.text);
    if (link) return `page snapshot: link "${link.text}"`;
    if (match.role === 'heading' && s.context && s.context.recordName && s.context.recordName === match.text && locator) return `page snapshot: record name "${match.text}"`;
  }
  return '';
}

const one = (r) => (!r || r.error ? 'error' : r.total === 0 ? 'zero' : r.visible === 0 ? 'hidden' : r.visible > 1 ? 'multiple' : 'unique');

/**
 * Decision 108 What one check in one state says. `problems` is empty only when both engines found one visible element, it
 * is the recorded one, and it can be used the way the step uses it.
 * @param {{extension:any, engine:any, target:{verdict:string}, act:string}} c
 */
export function judgeCheck(c) {
  const ext = one(c.extension);
  const eng = one(c.engine);
  const problems = [];
  const add = (p) => { if (!problems.includes(p)) problems.push(p); };
  const e = c.extension;
  const scoped = (e.error && /shadow/.test(e.error)) || ((ext === 'zero' || ext === 'error') && e.elsewhere && e.elsewhere.length) || (ext === 'unique' && eng === 'zero' && c.engine.kind === 'selenium' && (e.matches || []).some((m) => m.shadow));
  if (scoped) add('scope');
  else for (const r of [ext, eng]) if (r !== 'unique') add(r);
  const m = (e.matches || []).find((x) => x.visible);
  if (ext === 'unique' && m) {
    if (m.closed) add('unsupported');
    if (c.act && (m.disabled || (c.act === 'edit' && m.readOnly) || (c.act !== 'upload' && m.receivesEvents === false))) add('not-actionable');
  }
  if (c.target.verdict === 'wrong') add('wrong-target');
  return { ...c, extensionResult: ext, engineResult: eng, problems, engineDisagrees: !scoped && ext !== eng, ok: !problems.length && c.target.verdict === 'correct' };
}

/** The order in which a locator's failures are named: the first is its category. */
export const FAILURES = Object.freeze([
  ['scope', 'Incorrect frame or shadow scope'], ['error', 'Selector the engine refuses'], ['zero', 'Zero matches'], ['multiple', 'Multiple matches'],
  ['hidden', 'Hidden'], ['not-actionable', 'Disabled or covered'], ['wrong-target', 'One match, but not the recorded element'], ['unsupported', 'Inside a closed shadow root'],
]);

/** Decision 108 One verdict per locator over its states: every state must pass. */
export function judgeLocator(entry) {
  if (entry.skip) return { ...entry, status: 'not-checked' };
  if (!entry.checks || !entry.checks.length) return { ...entry, skip: 'state-not-reached', status: 'not-checked' };
  const problems = [...new Set(entry.checks.flatMap((c) => c.problems))];
  const first = FAILURES.find(([k]) => problems.includes(k));
  const all = (f) => entry.checks.every(f);
  const correct = entry.checks.some((c) => c.target.verdict === 'correct') && all((c) => c.target.verdict !== 'wrong');
  return {
    ...entry, problems, correct,
    unique: { extension: all((c) => c.extensionResult === 'unique'), engine: all((c) => c.engineResult === 'unique') },
    single: { extension: all((c) => c.extension.total === 1), engine: all((c) => c.engine.total === 1) },
    // The weaker kind of confirmation: the recorder's page snapshot lists such an element, no recorded step used it.
    ...(correct ? { confirmedBy: entry.checks.some((c) => c.target.evidence.some((x) => !/^page snapshot/.test(x))) ? 'recorded step' : 'page snapshot' } : {}),
    status: first ? 'failed' : correct ? 'verified' : 'unconfirmed', ...(first ? { failure: first[0] } : {}),
  };
}

/** Decision 108 The required metrics over judged locators. Placeholders and unreached states lower the coverage. */
export function summarizeDom(locators) {
  const n = (f) => locators.filter(f).length;
  const checked = locators.filter((l) => l.status !== 'not-checked');
  const c = (f) => checked.filter(f).length;
  const anyCheck = (f) => c((l) => l.checks.some(f));
  return {
    submitted: locators.length,
    checked: checked.length,
    verified: c((l) => l.status === 'verified'),
    unconfirmed: c((l) => l.status === 'unconfirmed'),
    failed: c((l) => l.status === 'failed'),
    unique: { both: c((l) => l.unique.extension && l.unique.engine), extension: c((l) => l.unique.extension), engine: c((l) => l.unique.engine) },
    single: { extension: c((l) => l.single.extension), engine: c((l) => l.single.engine) },
    verifiedBySnapshotOnly: c((l) => l.status === 'verified' && l.confirmedBy === 'page snapshot'),
    correctTarget: c((l) => l.correct && l.unique.extension && l.unique.engine),
    correctTargetExtension: c((l) => l.correct && l.unique.extension),
    zero: { extension: anyCheck((x) => x.extensionResult === 'zero'), engine: anyCheck((x) => x.engineResult === 'zero') },
    multiple: { extension: anyCheck((x) => x.extensionResult === 'multiple'), engine: anyCheck((x) => x.engineResult === 'multiple') },
    hidden: anyCheck((x) => x.extensionResult === 'hidden'),
    notActionable: c((l) => l.problems.includes('not-actionable')),
    wrongTarget: c((l) => l.problems.includes('wrong-target')),
    scope: c((l) => l.problems.includes('scope')),
    closedShadow: c((l) => l.problems.includes('unsupported')),
    engineDisagrees: c((l) => l.checks.some((x) => x.engineDisagrees)),
    notChecked: Object.fromEntries(['rejected', 'placeholder', 'state-not-recorded', 'state-unknown', 'state-not-reached'].map((k) => [k, n((l) => l.skip === k)])),
    coverage: locators.length ? checked.length / locators.length : null,
    failures: Object.fromEntries(FAILURES.map(([k]) => [k, c((l) => l.failure === k)])),
    grounding: {
      recordedAndVerified: c((l) => ['grounded', 'derived'].includes(l.grounding) && l.status === 'verified'),
      recordedNotVerified: c((l) => ['grounded', 'derived'].includes(l.grounding) && l.status !== 'verified'),
      ungroundedFoundOne: c((l) => l.grounding === 'ungrounded' && l.unique.extension),
      ungroundedNot: c((l) => l.grounding === 'ungrounded' && !l.unique.extension),
    },
  };
}

/** Failure diagnostics without secrets: short, and passed through the extension's own redaction. */
export const clean = (s) => redact(String(s == null ? '' : s)).slice(0, 160);

// ------------------------------------------------------------------ the report

const pct = (r) => (r == null ? 'n/a' : `${(r * 100).toFixed(1)} %`);
const cell = (s) => clean(s).replace(/\|/g, '/');
const shown = (l) => (l ? `${l.strategy} \`${cell(l.value)}\`${l.name ? ` "${cell(l.name)}"` : ''}` : 'none');
const RESULT = { unique: 'one', zero: 'zero', multiple: 'several', hidden: 'hidden', error: 'refused' };

/** Decision 108 The Markdown report of one benchmark run. */
export function domMarkdown(r) {
  const t = r.totals;
  const orig = (k) => r.byOrigin[k];
  const row = (label, f) => `| ${label} | ${f(t)} | ${orig('original') ? f(orig('original')) : 0} | ${orig('recovered') ? f(orig('recovered')) : 0} | ${orig('rejected') ? f(orig('rejected')) : 0} |`;
  const lines = [
    `# Live DOM verification of the generated locators (decision 108)`, '',
    `Answers: \`${r.answers}\`, ${r.cases.length} journeys. Browser: ${r.browser}. Local fixtures only; ${r.foreignRequests} request(s) to any other address. No provider was called.`, '',
    'A locator is **verified** when, in every recorded page state it is used in, the extension\'s verifier **and** the script\'s own engine find exactly one visible element, it is the element the recording names by other evidence, and it can be used as the step uses it.', '',
    '| Metric | All | Valid as written | Recovered (`name: null` removed) | Rejected |', '|---|---|---|---|---|',
    row('Locators submitted', (x) => x.submitted), row('Checked on the page', (x) => x.checked), row('**Locators verified**', (x) => x.verified),
    row('Unique match: both engines', (x) => x.unique.both), row('Unique match: extension verifier / script engine', (x) => `${x.unique.extension} / ${x.unique.engine}`),
    row('Exactly one element in the DOM, hidden copies counted: extension verifier / script engine', (x) => `${x.single.extension} / ${x.single.engine}`),
    row('Correct target, unique in both engines (of these confirmed by a page snapshot only)', (x) => `${x.correctTarget} (${x.verifiedBySnapshotOnly})`), row('Correct target by the extension verifier alone', (x) => x.correctTargetExtension),
    row('Zero matches: extension verifier / script engine', (x) => `${x.zero.extension} / ${x.zero.engine}`), row('Multiple matches: extension verifier / script engine', (x) => `${x.multiple.extension} / ${x.multiple.engine}`),
    row('Hidden / disabled or covered', (x) => `${x.hidden} / ${x.notActionable}`), row('One match, wrong element', (x) => x.wrongTarget), row('Incorrect frame or shadow scope', (x) => x.scope),
    row('Matches inside a closed shadow root', (x) => x.closedShadow), row('One match, target not confirmed by other evidence', (x) => x.unconfirmed),
    row('Not checked: placeholder / rejected / state not recorded / other', (x) => `${x.notChecked.placeholder} / ${x.notChecked.rejected} / ${x.notChecked['state-not-recorded']} / ${x.notChecked['state-unknown'] + x.notChecked['state-not-reached']}`),
    row('Verification coverage (checked / submitted)', (x) => pct(x.coverage)), '',
    `Unsupported interactions: ${r.unsupported.length} recorded step(s) on an element no test script can reach. ${r.unsupported.map((u) => `${u.caseId} step ${u.step} (${cell(u.name)}): the script engine finds ${u.engine}, the recorder ${u.recorder}`).join('; ')}`, '',
    '## Grounding and live verification side by side', '',
    '| | Verified on the page | Not verified |', '|---|---|---|',
    `| From the recording (grounded or derived), checked | ${t.grounding.recordedAndVerified} | ${t.grounding.recordedNotVerified} |`, '',
    `Ungrounded locators that were checked: ${t.grounding.ungroundedFoundOne} find exactly one visible element by the extension verifier, ${t.grounding.ungroundedNot} do not.`, '',
    '## By journey', '', '| Journey | Framework | Submitted | Checked | Verified | Failed | Unconfirmed |', '|---|---|---|---|---|---|---|',
    ...r.cases.map((c) => { const s = c.totals; return `| ${c.id} | ${c.framework} ${c.language} | ${s.submitted} | ${s.checked} | ${s.verified} | ${s.failed} | ${s.unconfirmed} |`; }), '',
    '## Every locator', '', 'States are the step numbers of the request. "Engine" is Playwright itself, or Selenium\'s rules for CSS and XPath.', '',
    '| Journey | Locator | What | Grounding | Origin | States | Extension | Engine | Target | Result |', '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const c of r.cases) {
    for (const l of c.locators) {
      const checks = l.checks || [];
      lines.push(`| ${c.id} | ${l.id} | ${shown(l.locator)} | ${l.grounding || 'none'} | ${l.origin} | ${l.states.map((s) => s.step).join(', ') || '-'}${l.from === 'declared' ? ' (declared)' : ''} | ${[...new Set(checks.map((x) => RESULT[x.extensionResult]))].join(', ') || '-'} | ${[...new Set(checks.map((x) => RESULT[x.engineResult]))].join(', ') || '-'} | ${[...new Set(checks.map((x) => x.target.verdict))].join(', ') || '-'} | ${l.status === 'failed' ? `**${FAILURES.find(([k]) => k === l.failure)[1]}**` : l.status === 'not-checked' ? `not checked: ${l.skip}` : l.status} |`);
    }
  }
  const bad = r.cases.flatMap((c) => c.locators.filter((l) => l.status === 'failed' || l.status === 'unconfirmed').map((l) => [c.id, l]));
  lines.push('', '## Failures, with what was on the page', '');
  for (const [id, l] of bad) {
    lines.push(`- **${id} ${l.id}** (${cell(l.intent)}), ${shown(l.locator)}, grounding ${l.grounding}:`);
    for (const x of l.checks.filter((k) => !k.ok)) lines.push(`  - step ${x.step}, ${cell(x.page)}: extension ${x.extension.total} match(es), ${x.extension.visible} visible; ${x.engine.kind} ${x.engine.error ? `refuses it: ${cell(x.engine.error)}` : `${x.engine.total}, ${x.engine.visible} visible`}. ${cell(x.note || '')}`);
  }
  const ok = r.cases.flatMap((c) => c.locators.filter((l) => l.status === 'verified').map((l) => [c.id, l]));
  lines.push('', '## Independent evidence of the verified locators', '');
  for (const [id, l] of ok) lines.push(`- ${id} ${l.id}: ${[...new Set(l.checks.flatMap((x) => x.target.evidence))].slice(0, 3).map(cell).join('; ')}`);
  return lines.join('\n') + '\n';
}
