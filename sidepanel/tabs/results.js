// Results tab (section 5.2): summary, batches (GEN-06), filters (GEN-07, with acceptance criterion), case cards,
// inline edit (GEN-07), regenerate one case with a diff (GEN-08), AI review (GEN-09), selection, delete, duplicate,
// add manual case, undo, exports with review scores, RTM view, original output and run history (GEN-13, decision 31).
// GEN-05, GEN-10, EXP-01, EXP-03, EXP-04, EXP-05, EXP-06, EXP-11, EXP-12.
// Owner decision 10: exports cover the selection, else the cases matching the filter.
// Owner decision 11: masked values are restored for local display; exports stay masked unless the user turns that off.
import { COVERAGE_TYPES, PRIORITIES, CHANGE_NOTE_MAX, STORAGE_KEYS } from '../../shared/constants.js';
import { filterCases, duplicateCase, nextId, normalizeTestCase, exportSelection } from '../../shared/testcases.js';
import { masking } from '../../shared/dual.js';
import { validate, TEST_CASE_SCHEMA } from '../../shared/schema.js';
import { testCasesToCsv } from '../../shared/exporters/csv.js';
import { allProfiles, profileToCsv, mappingGuide, importLabel, importWarning, importArtifact } from '../../shared/exporters/tm-profiles.js';
import { testCasesToTxt } from '../../shared/exporters/txt.js';
import { testCasesToMarkdown } from '../../shared/exporters/md.js';
import { exportFilename } from '../../shared/exporters/filenames.js';
import { testCasesToGherkin, gherkinToText } from '../../shared/exporters/gherkin.js';
import { rtmToCsv, rtmToMarkdown } from '../../shared/exporters/rtm.js';
import { traceability, parseStory } from '../../shared/criteria.js';
import { groundCases, caseHintText } from '../../shared/case-grounding.js';
import { formatUsd, unpricedNote } from '../../background/llm/usage.js';
import { buildGenerationRequest, uncoveredFocus } from '../../background/generate-input.js';
import { buildRegenerateRequest } from '../../background/quality-input.js';
import { exportScores } from '../../shared/review.js';
import { h, setChildren, field, select, checkbox, message, emptyState, downloadText, copyText, confirmDialog, announce, uid } from '../lib/ui.js';
import { state, updateResults, undoResults, savePanel, saveSettings, jobRunning, setLocal, keyBlock } from '../lib/store.js';
import { startModelJob } from '../lib/budget.js';
import { caseEditor, isEditing, startEditing, stopEditing } from './results/case-editor.js';
import { remaskCase } from '../../shared/case-edit.js';
import { caseDiff } from './results/diff.js';
import { reviewSection, caseReviewBlock, scoreBadge } from './results/review-view.js';
import { historySection, refreshHistory } from './results/history.js';

export const id = 'results';
export const label = 'Results';

const els = {};
const expanded = new Set();
let filters = { search: '', priority: '', type: '', module: '', sfObject: '', criterion: '', tag: '' };
/** GEN-08 "What to change" drafts by case id (kept across re-renders). */
const notes = new Map();
let renderedFor = '';

export function mount(container, nav) {
  els.nav = nav;
  els.root = container;
  filters = { ...filters, ...((state.panel && state.panel.resultsFilters) || {}) };
  render(true);
}

let viewKey = '';
export function update(changed) {
  const key = JSON.stringify(viewSettings());
  if (changed.has('results') || changed.has('resultsUndo') || key !== viewKey) { render(false); if (changed.has('results')) refreshHistory(); }
  else if ((changed.has('job') || changed.has('recording') || changed.has('keyStatus') || changed.has('settings') || changed.has('modelCache') || changed.has('localModelCache') || changed.has('providerModelCache')) && results() && els.rtm) {
    renderRtm();
    renderReview();
    renderSummary();
    renderPending();
    // Buttons in the cards (Apply fix, Regenerate) depend on whether a job runs.
    const running = jobRunning() || !!keyBlock([runModel()]);
    if (running !== lastBlocked) { lastBlocked = running; renderList(); }
  }
  // GRD-03 Another recording or new metadata changes what the cases can be compared with.
  if ((changed.has('recording') || changed.has('metadata')) && results() && els.list && hintKey() !== hintsFor) renderList();
}
let lastBlocked = null;

/** Why a model job cannot start now, or ''. */
/** LLM-10 The model this run's follow-up calls use (regenerate, uncovered criteria): the run's own, else the default. */
function runModel() {
  return (results() && results().model) || state.settings.model;
}

function jobBlocker() {
  const key = keyBlock([runModel()]);
  if (key) return key;
  if (jobRunning()) return 'A job is running.';
  return '';
}

/** Owner decision 11: restore placeholders for display when "Show original values locally" is on. */
function unmask(v) {
  return viewSettings().showOriginal ? masking.unmaskDeep(v, maskMap()) : v;
}

function results() { return state.results; }

/** Owner decision 11 toggles. */
function viewSettings() {
  const r = state.settings.results || {};
  return { showOriginal: r.showOriginal !== false, keepMaskedInExports: r.keepMaskedInExports !== false };
}

function maskMap() { return (results() && results().maskMap) || []; }

/** Owner decision 11: the cases as the panel shows them. Search and filters run on this view. */
function shownCases() {
  const r = results();
  return viewSettings().showOriginal ? masking.unmaskDeep(r.testCases, maskMap()) : r.testCases;
}

function shownSummary() {
  const r = results();
  return viewSettings().showOriginal ? masking.unmaskText(r.summary, maskMap()) : r.summary;
}

/**
 * Owner decisions 10 and 11 / EXP-01, EXP-03, EXP-04, EXP-12: the cases an export or copy covers. The scope is
 * decided on the view the user sees; the exported text stays masked unless "Keep masked in exports" is off.
 */
function exportScope() {
  const r = results();
  const { cases, scope } = exportSelection(shownCases(), [...selected()], filters);
  const ids = new Set(cases.map((c) => c.id));
  const unmask = !viewSettings().keepMaskedInExports;
  const source = unmask ? masking.unmaskDeep(r.testCases, maskMap()) : r.testCases;
  return {
    scope,
    cases: source.filter((c) => ids.has(c.id)),
    summary: unmask ? masking.unmaskText(r.summary, maskMap()) : r.summary,
    // EXP-06: the RTM covers every case of the run, whatever the selection.
    allCases: source,
    criteria: unmask ? masking.unmaskDeep(criteria(), maskMap()) : criteria(),
    // GEN-09: review scores by case id (computed on the stored cases, so an edit marks them "before edit").
    scores: r.review ? exportScores(r.review, r.testCases) : {},
    review: r.review ? (unmask ? masking.unmaskDeep(r.review, maskMap()) : r.review) : null,
  };
}

/** GEN-10 The run's criteria (stored masked, like the cases). */
function criteria() {
  const r = results();
  return (r && r.rtm && r.rtm.criteria) || [];
}

function scopeText(x) {
  const n = x.cases.length;
  const noun = `case${n === 1 ? '' : 's'}`;
  if (x.scope === 'selected') return `Exports ${n} selected ${noun}.`;
  if (x.scope === 'filtered') return n ? `Exports ${n} ${noun} matching the filter.` : 'No cases match the filter. Change it to export.';
  return `Exports all ${n} ${noun}.`;
}

/** Refresh the export scope line and enable the buttons only when there is something to export. */
function updateScope() {
  if (!els.scope) return;
  const x = exportScope();
  els.scope.textContent = scopeText(x);
  for (const b of [...(els.exportButtons || []), els.tmBtn].filter(Boolean)) b.disabled = !x.cases.length;
}
function selected() { return new Set((state.panel && state.panel.selectedCases) || []); }
function setSelected(set) { savePanel({ selectedCases: [...set] }); }

function render(full) {
  const r = results();
  if (!r || !r.testCases) {
    renderedFor = '';
    els.rtm = null;
    const hist = h('div', { class: 'section' });
    setChildren(els.root, emptyState('No test cases yet', 'Record a flow, then generate test cases on the Generate tab, or open a run from the history below.',
      h('button', { type: 'button', class: 'btn', text: 'Go to Generate', on: { click: () => els.nav.select('generate', true) } })), hist);
    historySection(hist);
    return;
  }
  viewKey = JSON.stringify(viewSettings());
  if (full || renderedFor !== r.id) {
    renderedFor = r.id;
    els.summary = h('div', { class: 'section' });
    els.pending = h('div', { 'aria-live': 'polite' });
    els.review = h('div', { class: 'section', id: 'review-section' });
    els.exports = h('div', { class: 'section' });
    els.toolbar = h('div', { class: 'section' });
    els.rtm = h('div', { class: 'section', id: 'rtm-section' });
    els.list = h('div', { role: 'list', 'aria-label': 'Test cases' });
    els.original = h('div', { class: 'section' });
    els.history = h('div', { class: 'section' });
    setChildren(els.root, els.summary, els.pending, els.review, els.rtm, els.exports, els.toolbar, els.list, els.original, els.history);
    historySection(els.history);
  }
  renderSummary();
  renderPending();
  renderReview();
  renderRtm();
  renderExports();
  renderToolbar();
  renderList();
  renderOriginal();
}

/** GEN-09 review section. */
function renderReview() {
  if (!els.review || !results()) return;
  setChildren(els.review, reviewSection({ unmask, why: jobBlocker() }));
}

/** GEN-08 The proposal waiting for Accept or Reject, as a side-by-side diff. */
function renderPending() {
  if (!els.pending) return;
  const r = results();
  const p = r.pending;
  const job = state.job;
  const failed = job && job.kind === 'regenerate' && job.status === 'failed' ? message('error', job.error || 'Regeneration failed.') : null;
  const running = job && job.kind === 'regenerate' && jobRunning() ? h('p', { class: 'hint', role: 'status', text: job.progress }) : null;
  if (!p) { setChildren(els.pending, failed, running); return; }
  const cur = r.testCases.find((c) => c.id === p.caseId);
  if (!cur) { setChildren(els.pending, message('warning', `${p.caseId} was deleted; its proposed version is discarded.`)); return; }
  const accept = async () => {
    await updateResults((x) => ({
      ...x,
      testCases: x.testCases.map((c) => (c.id === p.caseId ? { ...p.proposal, edited: true } : c)),
      pending: undefined,
      updatedAt: Date.now(),
      changeLog: [...(x.changeLog || []), { at: Date.now(), kind: p.kind, caseId: p.caseId, text: `${p.caseId} ${p.kind === 'applyFix' ? 'rewritten with the review fix' : 'regenerated'}: ${p.note}` }],
    }));
    announce(`${p.caseId} replaced. You can undo this with "Undo last change".`);
  };
  const reject = async () => {
    const x = { ...results(), pending: undefined };
    await setLocal(STORAGE_KEYS.results, x);
    announce('Proposed version rejected.');
  };
  setChildren(els.pending, failed, caseDiff(unmask(cur), unmask(p.proposal), {
    title: `Proposed new version of ${p.caseId}`,
    note: unmask(p.note),
    warnings: p.warnings,
    onAccept: accept,
    onReject: reject,
  }));
}

/** Owner decision 31: the original model output stays accessible after edits. */
function renderOriginal() {
  const r = results();
  const o = r.original;
  if (!o || !o.testCases) { setChildren(els.original); return; }
  const name = exportFilename('original-output', objectOrPage(), 'json');
  setChildren(els.original,
    h('details', {},
      h('summary', {}, h('h2', { text: `Original model output (${o.testCases.length} case${o.testCases.length === 1 ? '' : 's'})`, style: 'display:inline' })),
      h('p', { class: 'hint', text: 'The cases as the model returned them, before any edit, regeneration or deletion. Appended and retried batches are included.' }),
      h('ul', {}, unmask(o.testCases).map((c) => h('li', { text: `${c.id}: ${c.title}` }))),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Download original as JSON', on: { click: () => {
        const keep = viewSettings().keepMaskedInExports;
        const data = keep ? o : masking.unmaskDeep(o, maskMap());
        downloadText(name, JSON.stringify({ masked: keep, ...data }, null, 2), 'application/json');
      } } })));
}

function renderSummary() {
  if (!els.summary) return;
  const r = results();
  const u = r.usage || {};
  const calls = (r.calls || []).length;
  setChildren(els.summary,
    h('h2', { text: `${r.name ? `${r.name}: ` : ''}${r.testCases.length} test case${r.testCases.length === 1 ? '' : 's'}` }),
    r.summary ? h('p', { text: shownSummary() }) : null,
    h('div', { class: 'stat-row' },
      h('span', {}, 'Model ', h('strong', { text: r.model })),
      h('span', {}, 'Time ', h('strong', { text: `${((r.durationMs || 0) / 1000).toFixed(1)} s` })),
      h('span', {}, 'Tokens ', h('strong', { text: `${(u.inputTokens || 0).toLocaleString()} in / ${(u.outputTokens || 0).toLocaleString()} out${u.estimated ? ' (estimated)' : ''}` })),
      // Owner decision 34: an unknown cost says "unknown", never $0.00.
      h('span', {}, 'Cost ', h('strong', { text: `${formatUsd(r.costUsd)}${r.costUsd != null && !r.priceVerified ? ' (check pricing)' : ''}` })),
      calls ? h('span', {}, 'Calls ', h('strong', { text: String(calls) })) : null),
    batchList(r),
    r.warnings && r.warnings.length ? message('warning', 'Notes on this run', r.warnings) : null);
}

/** GEN-06 Per-batch status, with "Retry failed batch" for each batch that did not finish. */
function batchList(r) {
  const list = r.batches;
  if (!list || list.length < 2) return null;
  const n = list.length;
  const sameRecording = state.recording && state.recording.id === r.recordingId;
  const why = jobBlocker() || (sameRecording ? '' : 'Open the recording these cases came from to retry.');
  const status = { done: 'Done', failed: 'Failed', notRun: 'Not run', cancelled: 'Cancelled' };
  const job = state.job;
  return h('div', {},
    h('h3', { text: `Batches (${n})` }),
    h('ul', { class: 'batch-list' }, list.map((b) => {
      const range = `TC-${String(b.firstId).padStart(3, '0')} to TC-${String(b.firstId + b.count - 1).padStart(3, '0')}`;
      const ok = b.status === 'done';
      return h('li', {},
        h('span', { text: `Batch ${b.index + 1} of ${n} (${range}):` }),
        h('span', { class: `status-text ${ok ? 'status-done' : 'status-failed'}`, text: ok ? `${status.done}, ${b.received} case${b.received === 1 ? '' : 's'}` : status[b.status] || b.status }),
        !ok && b.error ? h('span', { class: 'hint', text: b.error }) : null,
        !ok ? h('button', {
          type: 'button', class: 'btn btn-small', text: 'Retry failed batch', 'aria-label': `Retry batch ${b.index + 1}`, disabled: !!why,
          on: { click: () => retryBatch(r, b) },
        }) : null);
    })),
    why && list.some((b) => b.status !== 'done') ? h('p', { class: 'hint', text: why }) : null,
    job && job.kind === 'generate' && job.mode === 'retryBatch' && job.status === 'failed' ? message('error', job.error || 'The retry failed.') : null);
}

/** GEN-06 Retry one batch with its own ID range and distribution slice (budget-checked, decision 34). */
async function retryBatch(r, b) {
  const pick = {};
  for (const k of ['language', 'coverage', 'priorities', 'detail']) if (r.options && r.options[k] != null) pick[k] = r.options[k];
  const s = { ...state.settings, model: r.model, generation: { ...state.settings.generation, ...pick } };
  let est;
  try { est = buildGenerationRequest(s, state.recording, { metadata: state.metadata, maskSeed: r.maskMap, batchSpec: { ...b, total: r.batches.length } }).batchEstimate; } catch (e) { announce(String(e && e.message)); return; }
  const res = await startModelJob('generate', { mode: 'retryBatch', batchIndex: b.index }, est, `Retry batch ${b.index + 1} (${b.count} cases) with ${r.model}`);
  announce(res.ok ? `Retrying batch ${b.index + 1}.` : res.error || 'The retry could not start.');
}

/**
 * GEN-10 RTM view: criteria x cases matrix. An uncovered criterion says "Not covered" in red text (never color alone,
 * CON-07), and "Generate cases for uncovered criteria" appends one case per uncovered criterion.
 */
function renderRtm() {
  if (!els.rtm) return;
  const list = criteria();
  if (!list.length) { setChildren(els.rtm); return; }
  const show = viewSettings().showOriginal;
  const crit = show ? masking.unmaskDeep(list, maskMap()) : list;
  const cases = results().testCases;
  const t = traceability(crit, cases);
  const rec = state.recording;
  const current = parseStory(rec && rec.story ? rec.story.text : '').criteria;
  const stale = rec && rec.id === results().recordingId && JSON.stringify(current.map((c) => c.id)) !== JSON.stringify(list.map((c) => c.id));
  const covered = t.rows.length - t.uncovered.length;
  const why = keyBlock([runModel()])
    ? keyBlock([runModel()])
    : jobRunning() ? 'A job is running.'
      : !rec || rec.id !== results().recordingId ? 'Open the recording these cases came from to generate more.' : '';
  const table = h('table', { class: 'rtm-table' },
    h('caption', { class: 'visually-hidden', text: 'Acceptance criteria by test case' }),
    h('thead', {}, h('tr', {},
      h('th', { scope: 'col', text: 'Criterion' }),
      h('th', { scope: 'col', text: 'Status' }),
      cases.map((c) => h('th', { scope: 'col', text: c.id.replace(/^TC-/, ''), title: `${c.id}: ${c.title}`, 'aria-label': c.id })))),
    h('tbody', {}, t.rows.map((r) => h('tr', { class: r.covered ? '' : 'uncovered' },
      h('th', { scope: 'row', title: r.text }, h('strong', { text: r.id }), ' ', h('span', { class: 'rtm-text', text: r.text })),
      h('td', { class: r.covered ? 'rtm-ok' : 'rtm-missing', text: r.covered ? `Covered (${r.cases.length})` : 'Not covered' }),
      cases.map((c) => h('td', { class: 'rtm-cell', text: r.cases.includes(c.id) ? '\u2713' : '', 'aria-label': r.cases.includes(c.id) ? `${r.id} covered by ${c.id}` : `${r.id} not covered by ${c.id}` }))))));
  setChildren(els.rtm,
    h('h2', { text: 'Requirements traceability' }),
    h('p', { role: 'status', text: `${covered} of ${t.rows.length} criteria covered.` }),
    stale ? message('info', 'The criteria on the Context tab changed since these cases were generated. The matrix shows the criteria used for this run; generating for uncovered criteria uses the current ones.') : null,
    h('div', { class: 'rtm-scroll', tabindex: '0', role: 'region', 'aria-label': 'Traceability matrix' }, table),
    t.uncovered.length ? h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', {
        type: 'button', class: 'btn btn-primary', text: `Generate cases for uncovered criteria (${t.uncovered.length})`, disabled: !!why,
        on: { click: async () => {
          // Owner decision 34: the uncovered-criteria run is budget-checked like any other model call.
          const focus = uncoveredFocus(results(), state.recording);
          if (!focus) { announce('Every acceptance criterion is already covered.'); return; }
          const req = buildGenerationRequest(state.settings, state.recording, { metadata: state.metadata, focus, maskSeed: results().maskMap });
          const res = await startModelJob('generate', { mode: 'uncovered' }, req.estimate, `Generate ${focus.criteria.length} case(s) for uncovered criteria with ${state.settings.model}`);
          announce(res.ok ? 'Generating cases for the uncovered criteria.' : res.error || 'The job could not start.');
        } },
      }),
      why ? h('span', { class: 'hint', text: why }) : null) : null,
    state.job && state.job.kind === 'generate' && state.job.mode === 'uncovered' && state.job.status === 'failed'
      ? message('error', state.job.error || 'Generation failed.') : null,
    state.job && state.job.kind === 'generate' && state.job.mode === 'uncovered' && state.job.status === 'done'
      ? message('ok', state.job.progress) : null);
}

function exportSuite(x) {
  const r = results();
  const ctx = r.context || {};
  return {
    title: `Test cases${ctx.objectApiName ? ': ' + ctx.objectApiName : ''}${ctx.pageType ? ' (' + ctx.pageType + ')' : ''}`,
    summary: x.summary,
    context: ctx,
    testCases: x.cases,
    rtm: x.criteria.length ? { criteria: x.criteria } : undefined,
    // GEN-09 review scores and the review summary (EXP-04).
    scores: x.scores,
    review: x.review ? { overallScore: x.review.overallScore, model: x.review.model, duplicates: x.review.duplicates, coverageGaps: x.review.coverageGaps, requiredFieldsWithoutNegative: x.review.requiredFieldsWithoutNegative } : undefined,
  };
}

function objectOrPage() {
  const ctx = (results() && results().context) || {};
  return ctx.objectApiName || ctx.pageType || 'page';
}

function renderExports() {
  const dl = (ext, make, mime) => () => downloadText(exportFilename('testcases', objectOrPage(), ext), make(exportScope()), mime);
  const cp = (make, what) => () => copyText(make(exportScope()), what);
  const v = viewSettings();
  const saveView = (patch) => saveSettings({ results: patch });
  const masked = maskMap().length;
  const scopeId = uid('scope');
  const btn = (text, onClick) => h('button', { type: 'button', class: 'btn btn-small', text, 'aria-describedby': scopeId, on: { click: onClick } });
  els.exportButtons = [
    btn('Download CSV', dl('csv', (x) => testCasesToCsv(x.cases, { scores: x.scores }), 'text/csv')),
    btn('Download TXT', dl('txt', (x) => testCasesToTxt(exportSuite(x)))),
    btn('Download MD', dl('md', (x) => testCasesToMarkdown(exportSuite(x)), 'text/markdown')),
    btn('Copy MD', cp((x) => testCasesToMarkdown(exportSuite(x)), 'Markdown')),
    btn('Copy TXT', cp((x) => testCasesToTxt(exportSuite(x)), 'Text')),
    // EXP-05 / owner decision 24: one .feature file per module.
    btn('Download Gherkin', () => {
      const files = testCasesToGherkin(exportScope().cases);
      files.forEach((f, i) => setTimeout(() => downloadText(f.filename, f.text), i * 300));
    }),
    btn('Gherkin as TXT', dl('txt', (x) => gherkinToText(testCasesToGherkin(x.cases)))),
  ];
  // EXP-02 / owner decision 43: a test management profile, with its mapping guide.
  const profiles = allProfiles(state.settings.exportProfiles);
  const chosen = profiles.find((p) => p.id === state.settings.exportProfileId) || profiles[0];
  const profileSelect = h('select', { 'aria-label': 'Export profile', on: { change: (e) => saveSettings({ exportProfileId: e.target.value }) } },
    profiles.map((p) => h('option', { value: p.id, text: p.name, selected: p.id === chosen.id })));
  const tmDownload = async () => {
    const x = exportScope();
    const p = allProfiles(state.settings.exportProfiles).find((q) => q.id === profileSelect.value) || chosen;
    // Owner decision 44: the warning comes before the download; the file is import data with exact values.
    if (!await confirmDialog(`Download ${importLabel(p)}?`, importWarning(p), 'Download import file')) return;
    const file = exportFilename(importArtifact(p), objectOrPage(), 'csv');
    downloadText(file, profileToCsv(x.cases, p, { scores: x.scores }), 'text/csv');
    setTimeout(() => downloadText(file.replace(/\.csv$/, '-mapping-guide.txt'), mappingGuide(p, { file, count: x.cases.length })), 300);
  };
  els.tmRow = h('div', { class: 'row', style: 'margin-top:6px' },
    h('label', { text: 'Download for', for: 'tm-profile' }), Object.assign(profileSelect, { id: 'tm-profile' }),
    els.tmBtn = btn('Download profile CSV', tmDownload));
  if (criteria().length) {
    // EXP-06 RTM as .csv and .md.
    const rtmDl = (ext, make, mime) => () => { const x = exportScope(); downloadText(exportFilename('rtm', objectOrPage(), ext), make(x), mime); };
    els.exportButtons.push(
      btn('RTM CSV', rtmDl('csv', (x) => rtmToCsv(x.criteria, x.allCases), 'text/csv')),
      btn('RTM MD', rtmDl('md', (x) => rtmToMarkdown(x.criteria, x.allCases), 'text/markdown')));
  }
  els.scope = h('p', { class: 'hint', id: scopeId, 'aria-live': 'polite', style: 'margin-top:6px' });
  setChildren(els.exports,
    h('h2', { text: 'Export' }),
    h('div', { class: 'row' }, els.exportButtons),
    els.tmRow,
    h('p', { class: 'hint', text: `${chosen.name}: ${chosen.status || 'your profile; verify with your tool\'s import wizard.'} ${importLabel(chosen)}, not spreadsheet-safe: values are exact. A mapping guide downloads with the CSV.` }),
    els.scope,
    h('div', { class: 'row', style: 'margin-top:6px' },
      checkbox('Show original values locally', v.showOriginal, (on) => saveView({ showOriginal: on })),
      checkbox('Keep masked in exports', v.keepMaskedInExports, (on) => saveView({ keepMaskedInExports: on }))),
    h('p', { class: 'hint', text: masked
      ? `${masked} value${masked === 1 ? ' was' : 's were'} masked before sending to Groq. Placeholders such as <EMAIL_1> are restored only on this computer; <MASKED> values cannot be restored.`
      : 'No values were masked in this run.' }));
  updateScope();
}

function distinct(key) {
  const vals = new Set();
  for (const c of shownCases()) {
    if (key === 'tag') (c.tags || []).forEach((t) => vals.add(t));
    else if (c[key]) vals.add(c[key]);
  }
  return [...vals].sort();
}

function setFilter(k, v) {
  filters = { ...filters, [k]: v };
  savePanel({ resultsFilters: filters });
  renderList();
}

let toolbarKey = '';
function renderToolbar() {
  const r = results();
  const key = JSON.stringify([r.id, r.testCases.length, !!state.resultsUndo, distinct('module'), distinct('sfObject'), distinct('tag'), criteria().map((c) => c.id)]);
  if (key === toolbarKey && els.toolbar.childNodes.length) return;
  toolbarKey = key;
  const opt = (all, lab) => [{ value: '', label: lab }, ...all.map((v) => ({ value: v, label: v }))];
  const search = h('input', {
    type: 'search', placeholder: 'Search cases', value: filters.search, 'aria-label': 'Search test cases',
    on: { input: (e) => setFilter('search', e.target.value) },
  });
  setChildren(els.toolbar,
    h('div', { class: 'toolbar' }, search),
    h('div', { class: 'toolbar' },
      select(opt(PRIORITIES, 'All priorities'), filters.priority, (v) => setFilter('priority', v), { 'aria-label': 'Filter by priority' }),
      select(opt(COVERAGE_TYPES.filter((t) => r.testCases.some((c) => c.type === t)), 'All types'), filters.type, (v) => setFilter('type', v), { 'aria-label': 'Filter by type' }),
      select(opt(distinct('module'), 'All modules'), filters.module, (v) => setFilter('module', v), { 'aria-label': 'Filter by module' }),
      select(opt(distinct('sfObject'), 'All objects'), filters.sfObject, (v) => setFilter('sfObject', v), { 'aria-label': 'Filter by Salesforce object' }),
      // GEN-07 filter by acceptance criterion (the run's criteria).
      criteria().length ? select([{ value: '', label: 'All criteria' }, ...criteria().map((c) => ({ value: c.id, label: c.id }))], filters.criterion, (v) => setFilter('criterion', v), { 'aria-label': 'Filter by acceptance criterion' }) : null,
      distinct('tag').length ? select(opt(distinct('tag'), 'All tags'), filters.tag, (v) => setFilter('tag', v), { 'aria-label': 'Filter by tag' }) : null),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-small', text: 'Add manual case', on: { click: addManual } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Undo last change', disabled: !state.resultsUndo, on: { click: async () => { await undoResults(); announce('Last change undone.'); } } })));
}

function renderList() {
  const r = results();
  const visible = filterCases(shownCases(), filters);
  const sel = selected();
  const allVisibleSelected = visible.length > 0 && visible.every((c) => sel.has(c.id));
  const selectAll = h('input', {
    type: 'checkbox', checked: allVisibleSelected,
    on: {
      change: (e) => {
        const next = selected();
        for (const c of visible) { if (e.target.checked) next.add(c.id); else next.delete(c.id); }
        setSelected(next);
        renderList();
      },
    },
  });
  readHints();
  const cards = visible.map((c) => card(c, sel));
  setChildren(els.list,
    h('div', { class: 'row spread', style: 'margin-bottom:8px' },
      h('label', { class: 'check' }, selectAll, `Select all visible (${visible.length})`),
      els.selHint = h('span', { class: 'hint', 'aria-live': 'polite', text: selHintText(sel) })),
    cards.length ? cards : emptyState('No matching cases', 'Change the search or filters.'));
  updateScope();
}

function selHintText(sel) {
  const r = results();
  return `${[...sel].filter((x) => r.testCases.some((c) => c.id === x)).length} selected for automation and export`;
}

/**
 * GRD-03 The names hint per case id, against the run's own recording; empty when that is not open, because then nothing
 * can be compared.
 */
let nameHints = new Map();
let hintsFor = '';
const hintKey = () => JSON.stringify([state.recording && state.recording.id, state.metadata.length, results() && results().recordingId]);
function readHints() {
  const rec = state.recording;
  const r = results();
  hintsFor = hintKey();
  nameHints = new Map(rec && rec.id && rec.id === r.recordingId ? groundCases(r.testCases, rec, state.metadata, criteria()).map((x) => [x.id, unmask(caseHintText(x))]) : []);
}

function card(c, sel) {
  const open = expanded.has(c.id);
  const bodyId = `case-body-${c.id}`;
  const toggle = h('button', {
    type: 'button', 'aria-expanded': String(open), 'aria-controls': bodyId,
    on: { click: () => { if (expanded.has(c.id)) expanded.delete(c.id); else expanded.add(c.id); renderList(); focusToggle(c.id); } },
    'data-toggle': c.id,
  },
  h('span', { class: 'id', text: `${c.id} · ${c.type}${c.edited ? ' · edited' : ''}${c.manual ? ' · manual' : ''}` }),
  h('span', { class: 't', text: c.title }));
  const check = h('input', {
    type: 'checkbox', checked: sel.has(c.id), 'aria-label': `Select ${c.id} for automation`,
    on: {
      change: (e) => {
        const next = selected();
        if (e.target.checked) next.add(c.id); else next.delete(c.id);
        setSelected(next);
        if (els.selHint) els.selHint.textContent = selHintText(next);
        updateScope();
      },
    },
  });
  const stored = results().testCases.find((x) => x.id === c.id);
  const hint = nameHints.get(c.id);
  return h('article', { class: 'case', role: 'listitem', 'aria-label': `${c.id} ${c.title}` },
    h('div', { class: 'case-head' },
      h('span', { class: 'check' }, check),
      h('div', { class: 'case-title' }, toggle),
      // GEN-09 score badge (number in text, never color alone).
      stored ? scoreBadge(results().review, stored) : null,
      h('span', { class: `prio prio-${c.priority}`, text: c.priority })),
    hint ? h('p', { class: 'hint case-hint', text: hint }) : null,
    open ? (isEditing(c.id)
      ? h('div', { class: 'case-body', id: bodyId }, caseEditor(c, { criterionIds: criteria().map((x) => x.id), onDone: () => { renderList(); focusToggle(c.id); } }))
      : caseBody(c, bodyId, stored)) : null);
}

function focusToggle(caseId) {
  const b = els.list.querySelector(`[data-toggle="${CSS.escape(caseId)}"]`);
  if (b) b.focus();
}

function list(title, arr) {
  if (!arr || !arr.length) return null;
  return [h('h4', { text: title }), h('ul', {}, arr.map((x) => h('li', { text: x })))];
}

function caseBody(c, bodyId, stored) {
  return h('div', { class: 'case-body', id: bodyId },
    h('dl', { class: 'kv', style: 'margin-top:8px' },
      c.module ? [h('dt', { text: 'Module' }), h('dd', { text: c.module })] : null,
      c.sfObject ? [h('dt', { text: 'Object' }), h('dd', { text: c.sfObject })] : null,
      c.tags && c.tags.length ? [h('dt', { text: 'Tags' }), h('dd', { text: c.tags.join(', ') })] : null,
      c.userContext ? [h('dt', { text: 'User' }), h('dd', { text: c.userContext })] : null),
    list('Preconditions', c.preconditions),
    list('Data setup', c.dataSetup),
    list('Test data', c.testData),
    h('h4', { text: 'Steps' }),
    h('table', { class: 'steps-table' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: '#' }), h('th', { scope: 'col', text: 'Action' }), h('th', { scope: 'col', text: 'Expected' }))),
      h('tbody', {}, (c.steps || []).map((s) => h('tr', {}, h('td', { text: String(s.step) }), h('td', { text: s.action }), h('td', { text: s.expected }))))),
    h('h4', { text: 'Expected result' }), h('p', { text: c.expectedResult }),
    c.automationCandidate ? h('p', { class: 'hint', text: `Automation candidate: ${c.automationCandidate.value ? 'Yes' : 'No'}${c.automationCandidate.reason ? ' (' + c.automationCandidate.reason + ')' : ''}` }) : null,
    stored ? caseReviewBlock(stored, { unmask, why: jobBlocker() }) : null,
    h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { type: 'button', class: 'btn btn-small', text: 'Edit', 'aria-label': `Edit ${c.id}`, on: { click: () => { startEditing(c); renderList(); } } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Duplicate', on: { click: () => duplicate(c.id) } }),
      h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Delete', on: { click: () => remove(c.id) } })),
    regenerateForm(c));
}

/** GEN-08 "Regenerate with AI": a free-text note, then a proposal shown as a diff above the list. */
function regenerateForm(c) {
  const why = jobBlocker();
  const r = results();
  const priceNote = unpricedNote((r && r.model) || state.settings.model, state.settings.pricing);
  const counter = h('span', { class: 'hint', text: `${(notes.get(c.id) || '').length} / ${CHANGE_NOTE_MAX}` });
  const ta = h('textarea', {
    rows: '2', maxlength: String(CHANGE_NOTE_MAX), value: notes.get(c.id) || '',
    on: { input: (e) => { notes.set(c.id, e.target.value); counter.textContent = `${e.target.value.length} / ${CHANGE_NOTE_MAX}`; } },
  });
  const go = async () => {
    const note = (notes.get(c.id) || '').trim();
    if (!note) { announce('Say what to change first.'); ta.focus(); return; }
    let req;
    try { req = buildRegenerateRequest(state.settings, results(), state.recording, c.id, note, { metadata: state.metadata }); } catch (e) { announce(String(e && e.message)); return; }
    const res = await startModelJob('regenerate', { caseId: c.id, note }, req.estimate, `Regenerate ${c.id} with ${req.model}`);
    if (res.ok) notes.delete(c.id);
    announce(res.ok ? `Regenerating ${c.id}.` : res.error || 'Regeneration could not start.');
  };
  return h('details', { class: 'regen', style: 'margin-top:8px' },
    h('summary', { text: 'Regenerate with AI' }),
    field(`What to change in ${c.id}`, ta, 'The model rewrites this case only. You compare both versions before anything is replaced.'),
    h('div', { class: 'row spread' }, counter,
      h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Regenerate', 'aria-label': `Regenerate ${c.id}`, disabled: !!why, on: { click: go } })),
    // Owner decision 37: an unknown price is said before the call.
    priceNote ? h('p', { class: 'hint', text: priceNote }) : null,
    why ? h('p', { class: 'hint', text: why }) : null);
}

async function duplicate(caseId) {
  await updateResults((r) => ({ ...r, testCases: duplicateCase(r.testCases, caseId), updatedAt: Date.now(), changeLog: [...(r.changeLog || []), { at: Date.now(), kind: 'duplicate', caseId, text: `${caseId} duplicated.` }] }));
  announce(`${caseId} duplicated.`);
}

async function remove(caseId) {
  const ok = await confirmDialog(`Delete ${caseId}?`, 'You can undo this with "Undo last change".', 'Delete', true);
  if (!ok) return;
  stopEditing(caseId);
  await updateResults((r) => ({ ...r, testCases: r.testCases.filter((c) => c.id !== caseId), updatedAt: Date.now(), changeLog: [...(r.changeLog || []), { at: Date.now(), kind: 'delete', caseId, text: `${caseId} deleted.` }] }));
  const sel = selected();
  sel.delete(caseId);
  setSelected(sel);
  announce(`${caseId} deleted.`);
}

/** GEN-07 Add a manual case (validated against Appendix A.1). */
function addManual() {
  const titleId = uid('dlg');
  const f = {
    title: h('input', { type: 'text', required: true }),
    type: select(COVERAGE_TYPES, 'Functional', () => {}),
    priority: select(PRIORITIES, 'Medium', () => {}),
    module: h('input', { type: 'text' }),
    sfObject: h('input', { type: 'text' }),
    preconditions: h('textarea', { rows: '2' }),
    steps: h('textarea', { rows: '4', class: 'mono', required: true }),
    expected: h('input', { type: 'text', required: true }),
  };
  const err = h('div', { 'aria-live': 'assertive' });
  const dlg = h('dialog', { 'aria-labelledby': titleId },
    h('h2', { id: titleId, text: 'Add a manual test case' }),
    field('Title', f.title),
    h('div', { class: 'grid-2' }, field('Type', f.type), field('Priority', f.priority)),
    h('div', { class: 'grid-2' }, field('Module', f.module), field('Salesforce object', f.sfObject)),
    field('Preconditions', f.preconditions, 'One per line.'),
    field('Steps', f.steps, 'One step per line: action | expected result'),
    field('Expected result', f.expected),
    err,
    h('div', { class: 'row', style: 'justify-content:flex-end' },
      h('button', { type: 'button', class: 'btn', text: 'Cancel', on: { click: () => { dlg.close(); dlg.remove(); } } }),
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Add case', on: { click: submit } })));
  async function submit() {
    const lines = (t) => t.split('\n').map((x) => x.trim()).filter(Boolean);
    const draft = normalizeTestCase({
      id: nextId(results().testCases),
      title: f.title.value,
      type: f.type.value,
      priority: f.priority.value,
      module: f.module.value,
      sfObject: f.sfObject.value,
      tags: [],
      acceptanceCriteria: [],
      preconditions: lines(f.preconditions.value),
      dataSetup: [],
      testData: [],
      steps: lines(f.steps.value).map((l, i) => {
        const [action, ...rest] = l.split('|');
        return { step: i + 1, action: action.trim(), expected: rest.join('|').trim() };
      }),
      expectedResult: f.expected.value,
      automationCandidate: { value: false, reason: '' },
    });
    const errors = validate(draft, TEST_CASE_SCHEMA);
    if (errors.length) {
      setChildren(err, message('error', 'Fill in the title, at least one step and the expected result.'));
      return;
    }
    draft.manual = true;
    // Owner decision 11: a manual case is stored masked like every other case.
    const masked = remaskCase(draft, results().maskMap || [], state.settings.masking.detectors);
    await updateResults((r) => ({ ...r, testCases: [...r.testCases, { ...masked.testCase, manual: true }], maskMap: masked.maskMap, updatedAt: Date.now(), changeLog: [...(r.changeLog || []), { at: Date.now(), kind: 'add', caseId: draft.id, text: `${draft.id} added by hand.` }] }));
    dlg.close();
    dlg.remove();
    announce(`${draft.id} added.`);
  }
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
  f.title.focus();
}
