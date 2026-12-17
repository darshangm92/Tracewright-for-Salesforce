// TOOL-03 model comparison on the Tools tab. Owner decision 42: one independent judge (never a compared model), shown
// with its pricing status and the estimated total before starting; code computes the objective measures; the judge
// scores quality only. If no independent model is configured, the panel stops and asks. A suite can be opened as the
// current results (it then enters the run history).
import { STORAGE_KEYS } from '../../../shared/constants.js';
import { compareJudge, COMPARE_MODELS_MAX, COMPARE_MODELS_MIN } from '../../../shared/compare.js';
import { masking } from '../../../shared/dual.js';
import { buildCompareRequest } from '../../../background/compare-input.js';
import { estimateCostText, priceFor, formatUsd } from '../../../background/llm/usage.js';
import { h, setChildren, field, checkbox, select, message, emptyState, announce, confirmDialog } from '../../lib/ui.js';
import { state, jobRunning, saveSettings, setLocal, modelIds, keyBlock, keySig } from '../../lib/store.js';
import { isLocalModel, modelLabel } from '../../../shared/local-model.js';
import { startModelJob } from '../../lib/budget.js';

let root = null;
let key = '';
let msg = null;
const picked = new Set();
let review = true;

export function mount(container) {
  root = container;
  render();
}

export function update(changed) {
  if (['recording', 'comparison', 'job', 'settings', 'modelCache', 'localModelCache', 'providerModelCache', 'metadata', 'keyStatus', 'results'].some((k) => changed.has(k))) render();
}

/** LLM-10 / LLM-13 Groq models, other providers' models (with a key), then local models when they are on. */
function available() {
  return modelIds();
}

function priceStatus(model) {
  if (isLocalModel(model)) return 'on this computer, $0.00';
  const p = priceFor(model, state.settings.pricing);
  return p ? `$${p.input} / $${p.output} per 1M tokens${p.verified ? '' : ' (check pricing)'}` : 'price unavailable';
}

function render() {
  if (!root) return;
  const r = state.recording;
  const job = state.job;
  const models = available();
  for (const m of [...picked]) if (!models.includes(m)) picked.delete(m);
  const k = JSON.stringify([r && r.id, r && r.changedAt, [...picked], review, models, state.comparison && state.comparison.id, job && job.kind === 'compare' && [job.status, job.progress, job.error], jobRunning(), msg, state.settings.tools, state.settings.pricing, state.settings.generation, keySig(), (state.metadata || []).length]);
  if (k === key) return;
  key = k;
  const parts = [h('h2', { text: 'Model comparison' }),
    h('p', { class: 'hint', text: `Runs the same generation with ${COMPARE_MODELS_MIN} or ${COMPARE_MODELS_MAX} models, one after another, then compares them. The tool measures schema validity, values not found in the recording, coverage and vague phrases; an independent judge model scores quality with the same rubric for every suite, without knowing which model wrote it.` })];
  if (!r || !r.events || !r.events.length) {
    parts.push(emptyState('Record a flow first', 'The comparison generates test cases from the current recording.'));
    setChildren(root, parts);
    return;
  }
  parts.push(h('fieldset', {}, h('legend', { text: `Models to compare (${picked.size} of ${COMPARE_MODELS_MAX})` }),
    models.map((m) => checkbox(`${modelLabel(m)} (${priceStatus(m)})`, picked.has(m), (on) => { if (on) picked.add(m); else picked.delete(m); key = ''; render(); }, { disabled: !picked.has(m) && picked.size >= COMPARE_MODELS_MAX }))));
  parts.push(checkbox('Score with an independent judge', review, (on) => { review = on; key = ''; render(); }, { id: 'compare-review' }));
  const setting = state.settings.tools.compareJudge || 'auto';
  const judge = review ? compareJudge(setting, [...picked], models) : { model: null, error: '' };
  if (review) {
    parts.push(field('Judge model', select([{ value: 'auto', label: 'Automatic (a model that is not compared)' }, ...models.map((m) => ({ value: m, label: modelLabel(m) }))], setting, (v) => saveSettings({ tools: { compareJudge: v } }))));
    if (judge.model) parts.push(h('p', { id: 'compare-judge', text: `Judge: ${judge.model}${judge.auto ? ' (automatic)' : ''}, ${priceStatus(judge.model)}.` }));
    else parts.push(message('error', judge.error));
  }
  let est = null;
  const ready = picked.size >= COMPARE_MODELS_MIN && (!review || judge.model);
  if (ready) {
    try { est = buildCompareRequest(state.settings, r, state.metadata || [], [...picked], review ? judge.model : null).estimate; } catch { est = null; }
  }
  if (est) parts.push(h('p', { id: 'compare-estimate', text: `Estimated total: ${est.calls} calls, ~${est.inputTokens.toLocaleString()} in / ~${est.outputTokens.toLocaleString()} out tokens, cost ${estimateCostText(est)}.` }));
  const block = picked.size < COMPARE_MODELS_MIN ? `Pick ${COMPARE_MODELS_MIN} or ${COMPARE_MODELS_MAX} models.` : review && !judge.model ? 'Choose or configure an independent judge first.' : keyBlock([...picked, review ? judge.model : ''].filter(Boolean)) ? keyBlock([...picked, review ? judge.model : ''].filter(Boolean)) : jobRunning() ? 'Another job is running.' : '';
  parts.push(h('button', { type: 'button', class: 'btn btn-primary', text: 'Compare models', disabled: !!block, on: { click: () => run(est) } }));
  if (block) parts.push(h('p', { class: 'hint', text: block }));
  if (job && job.kind === 'compare' && jobRunning()) parts.push(h('p', { class: 'hint', role: 'status', text: job.progress || 'Working...' }));
  if (job && job.kind === 'compare' && job.status === 'failed') parts.push(message('error', job.error || 'The comparison failed.'));
  if (msg) parts.push(message(msg[0], msg[1]));
  if (state.comparison) parts.push(resultView(state.comparison));
  setChildren(root, parts);
}

async function run(est) {
  const models = [...picked];
  const res = await startModelJob('compare', { models, review }, est, `Compare ${models.length} models`);
  msg = res.ok ? null : ['error', res.error || 'The comparison could not start.'];
  if (res.ok) announce('Comparing models.');
  key = '';
  render();
}

const show = (s, v) => (state.settings.results.showOriginal ? masking.unmaskDeep(v, s.maskMap || []) : v);

function resultView(cmp) {
  const suites = cmp.suites;
  const row = (label, fn) => h('tr', {}, h('th', { scope: 'row', text: label }), suites.map((s) => h('td', { text: s.status === 'done' ? fn(s) : '-' })));
  const m = (s) => s.measures || {};
  return h('section', { class: 'compare-result', 'aria-label': 'Comparison result' },
    h('h3', { text: `Result (${new Date(cmp.createdAt).toLocaleString()})` }),
    h('p', { class: 'hint', text: `${cmp.judge ? `Judge ${cmp.judge.model}, suites scored in the order ${cmp.judgingOrder.join(', ')}. ` : 'No judge. '}Total cost ${formatUsd(cmp.costUsd)}${cmp.costUsd != null && !cmp.priceVerified ? ' (check pricing)' : ''}; ${cmp.calls.length} calls.` }),
    cmp.stopped ? message('warning', `Stopped early: ${cmp.stopped}`) : null,
    h('div', { class: 'rtm-scroll', role: 'region', 'aria-label': 'Comparison table', tabindex: '0' },
      h('table', { class: 'verify-table compare-table' },
        h('caption', { class: 'visually-hidden', text: 'Measures per compared model' }),
        h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Measure' }), suites.map((s) => h('th', { scope: 'col', text: `${s.label}: ${s.model}` })))),
        h('tbody', {},
          h('tr', {}, h('th', { scope: 'row', text: 'Status' }), suites.map((s) => h('td', { text: s.status === 'done' ? 'Done' : `${s.status === 'notRun' ? 'Not run' : 'Failed'}: ${s.error}` }))),
          row('Cases (valid of requested)', (s) => `${m(s).valid} of ${m(s).requested}`),
          row('Schema', (s) => (m(s).schemaValid ? 'valid' : `${m(s).dropped} dropped`)),
          row('Quoted values not in the recording', (s) => `${m(s).unsupportedValues}`),
          row('Coverage types missing', (s) => (m(s).missingTypes.length ? m(s).missingTypes.join(', ') : 'none')),
          row('Criteria covered', (s) => (m(s).criteriaTotal ? `${m(s).criteriaCovered} of ${m(s).criteriaTotal}` : 'no criteria')),
          row('Vague phrases', (s) => `${m(s).prohibitedTotal}`),
          row('Near-duplicate titles', (s) => `${m(s).nearDuplicates}`),
          row('Duration', (s) => `${(s.durationMs / 1000).toFixed(1)} s`),
          row('Tokens (in / out)', (s) => `${s.usage.inputTokens.toLocaleString()} / ${s.usage.outputTokens.toLocaleString()}`),
          row('Cost', (s) => formatUsd(s.costUsd)),
          row('Judge score', (s) => (s.review ? (s.review.error ? `not scored: ${s.review.error}` : `${s.review.overallScore} / 5`) : 'not scored'))))),
    cmp.matches.map((p) => h('details', { class: 'compare-match' },
      h('summary', { text: `Titles, ${p.a} and ${p.b}: ${p.both.length} in both, ${p.onlyA.length} only in ${p.a}, ${p.onlyB.length} only in ${p.b}` }),
      h('h4', { text: 'In both' }), h('ul', {}, p.both.map((x) => h('li', { text: `${x.a} "${x.aTitle}" / ${x.b} "${x.bTitle}" (${x.score})` }))),
      h('h4', { text: `Only in ${p.a}` }), h('ul', {}, p.onlyA.map((x) => h('li', { text: `${x.id} ${x.title}` }))),
      h('h4', { text: `Only in ${p.b}` }), h('ul', {}, p.onlyB.map((x) => h('li', { text: `${x.id} ${x.title}` }))))),
    h('div', { class: 'row', style: 'margin-top:8px' },
      suites.filter((s) => s.status === 'done').map((s) => h('button', { type: 'button', class: 'btn btn-small', text: `Open ${s.label} as current results`, on: { click: () => openSuite(cmp, s) } }))),
    suites.filter((s) => s.status === 'done').map((s) => h('details', {},
      h('summary', { text: `${s.label} titles (${s.testCases.length})` }),
      h('ol', {}, show(s, s.testCases).map((c) => h('li', { text: `${c.id} ${c.title}` }))))));
}

/** TOOL-03 One suite becomes the current results (and so enters the run history, decision 31). */
async function openSuite(cmp, s) {
  if (state.results && !await confirmDialog('Open this suite?', 'It replaces the current results. The current run stays in the run history.', 'Open suite')) return;
  const now = Date.now();
  const masker = masking.createMasker({ detectors: state.settings.masking.detectors, seed: s.maskMap || [] });
  const criteria = (s.criteria || []).map((c) => ({ id: c.id, text: masker.maskText(c.text) }));
  await setLocal(STORAGE_KEYS.results, {
    id: `run-${now}`, createdAt: now, updatedAt: now, recordingId: cmp.recordingId, model: s.model, options: s.options,
    settingsUsed: { model: s.model, fromComparison: cmp.id }, context: s.context, summary: '', testCases: structuredClone(s.testCases),
    original: { summary: '', testCases: structuredClone(s.testCases) },
    warnings: [...(s.warnings || []), `Opened from the model comparison of ${new Date(cmp.createdAt).toLocaleString()} (${s.label}).`],
    usage: { ...s.usage, reasoningTokens: 0, estimated: false }, costUsd: s.costUsd, priceVerified: cmp.priceVerified, calls: s.calls,
    maskMap: masker.mapping(), createdRecords: s.createdRecords, rtm: { criteria }, changeLog: [],
  });
  await chrome.storage.local.remove(STORAGE_KEYS.resultsUndo);
  announce(`${s.label} (${s.model}) is now the current results.`);
}
