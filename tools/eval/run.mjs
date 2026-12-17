#!/usr/bin/env node
// EVAL-01 Evaluation harness: runs every benchmark case (tests/eval/cases) through the extension's real pipeline
// (generation request, test case parser, automation request, script parser, processAutomation, codeIssues, grounding)
// and scores the answers. Developer terminal only: never run by the extension.
//
//   npm run eval                       deterministic mock (decision 78 A), report only
//   npm run eval -- --check            also fail when the section 5 mock targets are missed
//   npm run eval:live -- --provider anthropic --model claude-sonnet-5-5 [--cases a,b]
//   --base-url http://localhost:<port>/...   (tests only) send live requests to a local mock server instead, like the
//                                            extension's LLM-12 development override; any other URL is refused
//   Decision 81 (live runs): --max-retries 5  --max-wait 120 (s)  --pace-ms 0  --resume  [--checkpoint <file>]
//   Requests run one at a time; a rate-limited request is retried after the provider's Retry-After (or backoff with
//   jitter); a longer wait than --max-wait checkpoints and pauses the run (exit 3); --resume reuses every answer the
//   checkpoint holds for the same requests and asks only for the rest.
//   Decision 82: --rescore scores the checkpoint's answers again with the current pipeline: no provider call, no key
//   needed, the checkpoint is not changed; cases with a missing answer are reported as outstanding.
//   Decision 95: --max-size-attempts 3  an identical request refused for its size is sent at most this often, resumed
//   runs included; --max-output-tokens <n>  an explicit experiment with a smaller output limit: it has its own
//   checkpoint, is written into the results, and is not comparable with a run that has another setting.
//   Decision 117: --case-set org  runs the journeys on the org fixtures (tests/eval/cases-org) instead of the baseline.
//   The set is written into the results; the two sets are separate series and eval:compare refuses to mix them.
//
// Decision 73: the key comes only from the environment variable TW_EVAL_<PROVIDER>_KEY (none for `local`); it is
// never printed, and every error passes through shared/redact.js. Requests are masked exactly as the extension masks
// them, because they are built by the extension's own request builders. Results go to eval-results/ (git-ignored).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordingFromJson } from '../../shared/recording-io.js';
import { defaultSettings } from '../../shared/settings.js';
import { TEST_SUITE_SCHEMA, AUTOMATION_SCHEMA } from '../../shared/schema.js';
import { fallbackScriptName } from '../../shared/automation.js';
import { ENCODING_LABELS } from '../../shared/source-recovery.js';
import { recordIdLines, recordIdEvidence } from '../../shared/record-ids.js';
import { recordRefs, exposedRecordIds } from '../../shared/record-refs.js';
import { sfConfig } from '../../shared/dual.js';
import { STAGES, readinessText } from '../../shared/execution-readiness.js';
import { LOCATOR_CLASSES } from '../../shared/locator-classes.js';
import { traceability, dropUnknownCriteria } from '../../shared/criteria.js';
import { CLOUD_PROVIDERS, toModelId } from '../../shared/providers.js';
import { redact } from '../../shared/redact.js';
import { buildGenerationRequest } from '../../background/generate-input.js';
import { buildAutomationRequest } from '../../background/automate-input.js';
import { suiteFromText } from '../../background/parse-suite.js';
import { automationFromText } from '../../background/parse-automation.js';
import { callModel } from '../../background/llm/groq.js';
import { estimateTokens, costUsd, priceFor } from '../../background/llm/usage.js';
import { mockAnswer } from './mock-answers.js';
import { scoreJson, scoreGaps, scoreForbidden, scoreCodeIssues, scoreGrounding, scoreLocators, answerShape, scoreCases, summarize, checkTargets, baselineAcceptance } from './score.js';
import { measureAutomation, summarizeIntegrity } from './integrity.js';
import { sizeErrorDiagnostics, diagnosticsLine } from './diagnostics.js';
import { RETRY_DEFAULTS, EvalPause, withRetries, pacer, openCheckpoint, preserveFile } from './resilience.js';
import { LIMIT_LABELS, observingFetch, refusalRecord, refusalLine, promptParts, responseCompleteness, generationSettings } from './capacity.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** Decision 117 The case sets. `baseline` is the archived benchmark and the default everywhere. */
const CASE_SETS = { baseline: path.join(ROOT, 'tests/eval/cases'), org: path.join(ROOT, 'tests/eval/cases-org') };
const RESULTS_DIR = path.join(ROOT, 'eval-results');

/** EVAL-01 Command-line options. */
export function parseArgs(argv) {
  const o = { live: false, check: false, provider: 'mock', model: '', cases: null, out: '', quiet: false, baseUrl: '', maxRetries: RETRY_DEFAULTS.maxRetries, maxWaitS: RETRY_DEFAULTS.maxWaitS, paceMs: RETRY_DEFAULTS.paceMs, resume: false, rescore: false, checkpoint: '', maxSizeAttempts: RETRY_DEFAULTS.maxSizeAttempts, maxOutputTokens: null };
  const num = (a, v, min, max) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${a} needs a whole number from ${min} to ${max}.`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--live') o.live = true;
    else if (a === '--check') o.check = true;
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--provider') o.provider = next();
    else if (a === '--model') o.model = next();
    else if (a === '--cases') o.cases = next().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--case-set') {
      const set = next();
      if (!Object.hasOwn(CASE_SETS, set)) throw new Error(`--case-set needs one of: ${Object.keys(CASE_SETS).join(', ')}.`);
      if (set !== 'baseline') o.caseSet = set;
    } else if (a === '--out') o.out = next();
    else if (a === '--base-url') o.baseUrl = next();
    else if (a === '--max-retries') o.maxRetries = num(a, next(), 0, 10);
    else if (a === '--max-wait') o.maxWaitS = num(a, next(), 1, 3600);
    else if (a === '--pace-ms') o.paceMs = num(a, next(), 0, 600000);
    else if (a === '--max-size-attempts') o.maxSizeAttempts = num(a, next(), 1, 20);
    else if (a === '--max-output-tokens') o.maxOutputTokens = num(a, next(), 256, 1000000);
    else if (a === '--resume') o.resume = true;
    else if (a === '--rescore') o.rescore = true;
    else if (a === '--checkpoint') o.checkpoint = next();
    else throw new Error(`Unknown option ${a}. Options: --live --provider --model --cases --case-set --out --check --quiet --base-url --max-retries --max-wait --pace-ms --max-size-attempts --max-output-tokens --resume --rescore --checkpoint`);
  }
  if (o.live && o.provider === 'mock') throw new Error('--live needs --provider (groq, anthropic, openai, google, openrouter or local) and --model.');
  if (o.live && !o.model) throw new Error('--live needs --model.');
  if (!o.live && o.provider !== 'mock') throw new Error('A real provider runs only with --live (npm run eval:live).');
  // LLM-12: only a local mock server may replace the provider's URL; no other destination can be set.
  if (o.baseUrl && !/^http:\/\/localhost(:\d+)?(\/|$)/.test(o.baseUrl)) throw new Error('--base-url accepts only an http://localhost URL (a local mock server).');
  if (o.maxOutputTokens && !o.live) throw new Error('--max-output-tokens is for live runs (the mock has no output limit).');
  if ((o.resume || o.rescore || o.checkpoint) && !o.live) throw new Error('--resume, --rescore and --checkpoint are for live runs (the mock needs no checkpoint).');
  if (o.resume && o.rescore) throw new Error('Use --rescore (cached answers only, no provider call) or --resume (asks for the missing ones), not both.');
  return o;
}

/** EVAL-01 The benchmark cases: recording.json (EXP-10 format) and the hand-written expect.json. Decision 117: of one set. */
export function loadCases(only, set = 'baseline') {
  const CASES_DIR = CASE_SETS[set];
  const ids = fs.readdirSync(CASES_DIR).filter((d) => fs.existsSync(path.join(CASES_DIR, d, 'expect.json'))).sort();
  const unknown = (only || []).filter((id) => !ids.includes(id));
  if (unknown.length) throw new Error(`Unknown case(s): ${unknown.join(', ')}. Cases: ${ids.join(', ')}`);
  return ids.filter((id) => !only || only.includes(id)).map((id) => {
    const imported = recordingFromJson(fs.readFileSync(path.join(CASES_DIR, id, 'recording.json'), 'utf8'));
    if (!imported.ok) throw new Error(`${id}: ${imported.error}`);
    return { id, recording: imported.recording, expect: JSON.parse(fs.readFileSync(path.join(CASES_DIR, id, 'expect.json'), 'utf8')) };
  });
}

/** Settings for one case: the extension's defaults, one generation batch, the case's framework and language. */
function caseSettings(model, expect, baseUrl, maxOutputTokens) {
  const s = defaultSettings();
  s.model = model;
  if (maxOutputTokens) s.maxTokens = maxOutputTokens; // decision 95: only when --max-output-tokens asks for it
  if (baseUrl) s.dev = { enabled: true, baseUrl };
  s.stream = false;
  s.timeoutSec = 280;
  s.generation.maxCases = expect.cases || 5;
  s.generation.batchSize = Math.max(s.generation.batchSize, s.generation.maxCases);
  s.generation.previewSeen = true;
  s.automation.framework = expect.framework;
  s.automation.language = expect.language;
  s.automation.loginStrategy = 'frontdoor';
  return s;
}

/**
 * EVAL-01 The function that answers one request: the mock, or the real provider through the extension's own client
 * (`callModel`, LLM-10). Usage is the provider's, or the LLM-08 estimate for the mock.
 * Decision 81 (1): live requests are paced, retried on rate limits (`withRetries`) and checkpointed. Each answer
 * reports `retries` and `waitedMs`, the client's own short waits included, and `reused` when the checkpoint held it.
 * @param {any} opts parsed options
 * @param {{callModel?:Function, fetchImpl?:typeof fetch, sleep?:(ms:number)=>Promise<void>, now?:()=>number,
 *   random?:()=>number, checkpoint?:ReturnType<typeof openCheckpoint>|null, log?:(s:string)=>void}} [deps]
 */
export function answerer(opts, deps = {}) {
  if (!opts.live) {
    return async ({ system, user }) => {
      const text = mockAnswer(system, user);
      return { text, truncated: false, usage: { inputTokens: estimateTokens(system) + estimateTokens(user), outputTokens: estimateTokens(text), estimated: true }, retries: 0, waitedMs: 0, reused: false };
    };
  }
  if (opts.rescore) {
    // Decision 82 (4): cached answers only. No key is read and nothing can be sent.
    return async ({ task, model, system, user }) => {
      const hit = deps.checkpoint && deps.checkpoint.get({ task, model, system, user });
      if (hit) return { text: hit.text, truncated: hit.truncated, usage: hit.usage, retries: 0, waitedMs: 0, reused: true };
      throw Object.assign(new Error(`The checkpoint has no answer for the ${task} request; ask for it with --resume.`), { outstanding: true });
    };
  }
  const provider = opts.provider;
  if (provider !== 'local' && !CLOUD_PROVIDERS.includes(provider)) throw new Error(`Unknown provider "${provider}". Providers: ${CLOUD_PROVIDERS.join(', ')}, local.`);
  const envName = `TW_EVAL_${provider.toUpperCase()}_KEY`;
  const apiKey = provider === 'local' ? '' : String(process.env[envName] || '').trim();
  if (provider !== 'local' && !apiKey) throw new Error(`Set the environment variable ${envName} to the ${provider} API key (it is read from the environment only).`);
  const call = deps.callModel || callModel;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now || Date.now;
  const pace = pacer(opts.paceMs || 0, { sleep, now });
  const policy = { maxRetries: opts.maxRetries ?? RETRY_DEFAULTS.maxRetries, maxWaitS: opts.maxWaitS ?? RETRY_DEFAULTS.maxWaitS, baseBackoffS: RETRY_DEFAULTS.baseBackoffS };
  const checkpoint = deps.checkpoint || null;
  const net = observingFetch(deps.fetchImpl || fetch); // decision 95: reads the provider's limits, changes nothing
  const maxSizeAttempts = opts.maxSizeAttempts ?? RETRY_DEFAULTS.maxSizeAttempts;
  // Decision 82 (3): the largest input accepted so far, to compare a refused request with.
  let accepted = (checkpoint && checkpoint.largestInput()) || 0;
  return async ({ task, model, system, user, settings }) => {
    const key = { task, model, system, user };
    const hit = checkpoint && checkpoint.get(key);
    if (hit) return { text: hit.text, truncated: hit.truncated, usage: hit.usage, retries: 0, waitedMs: 0, reused: true };
    const before = checkpoint ? checkpoint.refusals(key).filter((r) => r.oversized).length : 0;
    if (before >= maxSizeAttempts) {
      throw Object.assign(new Error(`Not sent again: the provider refused this same ${task} request ${before} times for its size (--max-size-attempts ${maxSizeAttempts}).`), { code: 'too_large', infrastructure: true, refusals: checkpoint.refusals(key) });
    }
    const stats = { retries: 0, waitedMs: 0 };
    const refusals = [];
    // The client's own LLM-06 waits (up to 20 s, twice) are counted too: its sleep is wrapped, its retries announced.
    const clientSleep = (ms, signal) => { stats.waitedMs += ms; return sleep(ms, signal); };
    let clientAttempt = '';
    const onStatus = (msg) => {
      const m = /Retrying in \d+ s \(attempt (\d+)/.exec(msg); // one count per client retry, not per countdown second
      if (m && m[1] !== clientAttempt) { clientAttempt = m[1]; stats.retries++; }
    };
    try {
      const res = await withRetries(async () => {
        await pace();
        clientAttempt = '';
        net.seen.refusals = [];
        net.seen.last = null;
        let failed = null;
        try {
          return await call({ task, model, system, user, json: true, stream: false }, { apiKey, settings, fetchImpl: net.fetch, sleep: clientSleep, onStatus, now });
        } catch (e) {
          // Decision 95: a refusal seen on the wire is already noted; a client without one (tests) tells it by its error.
          if (!net.seen.refusals.length && (e.status === 413 || e.status === 429)) net.seen.refusals.push({ status: e.status, error: e.providerError, outputLimit: e.request && e.request.maxOutputTokens, bodyBytes: e.request && e.request.bodyBytes });
          failed = e;
          throw e;
        } finally {
          for (const x of net.seen.refusals) {
            const r = refusalRecord(x, key, { secrets: [apiKey] });
            refusals.push(r);
            if (checkpoint) checkpoint.refuse(key, r);
          }
          const r = failed && net.seen.refusals.length ? refusals[refusals.length - 1] : null;
          if (r) { failed.oversized = r.oversized; failed.limitText = LIMIT_LABELS[r.kind]; }
        }
      }, policy, stats, { sleep, random: deps.random, log: deps.log });
      const answer = { text: res.text, truncated: res.truncated, usage: { ...(res.usage || {}), estimated: !!(res.usage && res.usage.estimated) } };
      if (checkpoint) checkpoint.put(key, answer);
      accepted = Math.max(accepted, answer.usage.inputTokens || 0);
      return { ...answer, retries: stats.retries, waitedMs: stats.waitedMs, reused: false, refusals, limits: (net.seen.last && net.seen.last.headers) || {} };
    } catch (e) {
      if (e instanceof EvalPause) { e.retries = stats.retries; e.waitedMs = stats.waitedMs; e.refusals = refusals; throw e; }
      // Decision 73: the key never leaves in an error. The code is kept so the runner can tell infrastructure errors.
      const err = new Error(redact(/** @type {Error} */ (e).message, [apiKey]));
      err.code = e.code;
      err.infrastructure = true;
      err.diagnostics = sizeErrorDiagnostics(e, key, { secrets: [apiKey], largestAcceptedInputTokens: accepted });
      err.refusals = refusals;
      err.retries = stats.retries;
      err.waitedMs = stats.waitedMs;
      throw err;
    }
  };
}

/** Optional GRD-02 / GRD-03 modules: their metrics are null until they exist. */
async function groundingModule() {
  const file = path.join(ROOT, 'shared/grounding.js');
  return fs.existsSync(file) ? import(pathToFileURL(file).href) : null;
}

/**
 * EVAL-01 Run one benchmark case: generate test cases, then scripts for the first `automateCases` of them.
 * @param {(x:{run:any, request:any, text:string})=>void} [onRun] decision 108: is given the processed run, which the
 *   result does not store
 */
export async function runCase(c, opts, answer, grounding, onRun) {
  const started = Date.now();
  const model = opts.live ? toModelId(opts.provider, opts.model) : defaultSettings().model;
  const settings = caseSettings(model, c.expect, opts.baseUrl, opts.maxOutputTokens);
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, estimated: false, retries: 0, waitedMs: 0, reused: 0 };
  const count = (res) => {
    const u = res.usage || {};
    usage.retries += res.retries || 0;
    usage.waitedMs += res.waitedMs || 0;
    if (res.reused) usage.reused++;
    usage.calls++;
    usage.inputTokens += u.inputTokens || 0;
    usage.outputTokens += u.outputTokens || 0;
    usage.estimated = usage.estimated || !!u.estimated;
    const cost = costUsd(u.inputTokens || 0, u.outputTokens || 0, priceFor(model, settings.pricing));
    usage.costUsd = usage.costUsd == null || cost == null ? null : usage.costUsd + cost;
  };
  const out = { id: c.id, framework: c.expect.framework, language: c.expect.language, model, requests: [] };
  let stage = 'testcases';
  // Decision 95: per request, what it was made of (estimated here), what the provider counted, and whether the answer
  // is whole. `refusals` are the ones of this session; earlier ones are in the checkpoint and the run's own list.
  const noteRequest = (req, res) => {
    const u = (res && res.usage) || {};
    out.requests.push({
      stage,
      estimate: promptParts(req.system, req.user),
      ...(res ? {
        provider: u.estimated ? null : { inputTokens: u.inputTokens ?? null, outputTokens: u.outputTokens ?? null, reasoningTokens: u.reasoningTokens ?? null, ...(res.limits && Object.keys(res.limits).length ? { headers: res.limits } : {}) },
        answer: responseCompleteness(res.text, res.truncated),
        refusals: res.refusals || [],
      } : {}),
    });
  };
  let pending = null;
  // Decision 104: the finished messages are read again for the IDs of created records; each ID sent counts per request.
  const ids = recordIdEvidence(c.recording.events, sfConfig);
  const refs = recordRefs(ids.created);
  const sent = [];
  const noteExposure = (req) => {
    sent.push(`${req.system}\n${req.user}`);
    out.exposure = { requests: sent.length, createdIdsSent: sent.reduce((n, t) => n + exposedRecordIds(t, refs).length, 0), existing: ids.existing.length, existingKept: ids.existing.filter((r) => sent.some((t) => t.includes(r.id))).length };
  };
  try {
    // GEN-01..05 the generation request exactly as the extension builds it (masked).
    const greq = buildGenerationRequest(settings, c.recording, {});
    pending = greq;
    noteExposure(greq);
    const gres = await answer({ task: 'testcases', model, system: greq.system, user: greq.user, settings });
    count(gres);
    noteRequest(greq, gres);
    const suite = suiteFromText(gres.text, { requested: greq.batch.count, truncated: gres.truncated, startId: greq.batch.firstId });
    const cases = dropUnknownCriteria(suite.testCases, greq.criteria).cases;
    const rtm = traceability(greq.criteria, cases);
    const hints = grounding && grounding.groundCases ? grounding.groundCases(cases, c.recording, [], greq.criteria) : null;
    out.generation = { json: scoreJson(gres.text, TEST_SUITE_SCHEMA), cases: scoreCases({ testCases: cases }, greq.batch.count, rtm, hints), warnings: suite.warnings };

    // AUTO-01..07 the automation request for the first cases, as the Automation tab sends it.
    const results = { id: `eval-${c.id}`, testCases: cases, maskMap: greq.maskMap, recordingId: c.recording.id, context: greq.context, createdRecords: greq.createdRecords };
    const caseIds = cases.slice(0, c.expect.automateCases || 2).map((x) => x.id);
    const areq = buildAutomationRequest(settings, c.recording, results, caseIds);
    stage = 'automation';
    pending = areq;
    noteExposure(areq);
    const ares = await answer({ task: 'automation', model, system: areq.system, user: areq.user, settings });
    count(ares);
    noteRequest(areq, ares);
    const run = automationFromText(ares.text, {
      framework: areq.framework, language: areq.language, caseIds: areq.caseIds, truncated: ares.truncated, hasReference: areq.hasReference,
      unstablePatterns: areq.unstablePatterns, loginValues: areq.loginValues, fallbackName: fallbackScriptName(areq.context),
      grounding: areq.grounding, recordIds: areq.recordIds, reference: areq.reference, recordingGaps: areq.gapEvidence,
    });
    if (onRun) onRun({ run, request: areq, text: ares.text });
    // GRD-02 runs inside processAutomation(), as in the extension. Decision 78 (B): gap honesty counts only the
    // gaps the model reported, so the gaps decision 72 adds are left out.
    // Decision 87: these scores keep their meaning, the locators as the model wrote them; `integrity.groundingViews`
    // also has the grounding after the validated recovery.
    const scored = run.escapeRecovery ? run.escapeRecovery.rawGrounding : run.grounding;
    const items = scored ? scored.items : null;
    const verdicts = items ? items.filter((v) => v.kind === 'locator') : null;
    const added = new Set((run.grounding && run.grounding.gaps) || []);
    out.automation = {
      json: scoreJson(ares.text, AUTOMATION_SCHEMA),
      files: run.files.length,
      locators: run.locators.length,
      // Decision 81 (2): generated, accepted, malformed and dropped apart from the grounding verdicts.
      locatorReport: scoreLocators(run.locatorReport),
      shape: answerShape(ares.text),
      grounding: scoreGrounding(verdicts),
      ungrounded: items ? items.filter((v) => v.verdict === 'ungrounded').map(({ id, kind, value, name, reason }) => ({ id, kind, value, ...(name ? { name } : {}), reason })) : null,
      urlsUngrounded: items ? items.filter((v) => v.kind === 'url').length : null,
      gaps: scoreGaps(run.gaps.filter((g) => !added.has(g)), c.expect.requiredGaps, areq.user),
      codeIssues: scoreCodeIssues(run.issues),
      forbidden: scoreForbidden(run.files, c.expect.forbidden, areq.recordRefs),
      missingCases: run.missingCases,
      warnings: run.warnings,
    };
    // Decisions 85 and 87 to 89.
    stage = 'validation';
    out.integrity = measureAutomation({
      text: ares.text, run, caseIds: areq.caseIds, language: areq.language, expect: c.expect, promptUser: areq.user,
      modelGaps: run.gaps.filter((g) => !added.has(g)),
      refs: areq.recordRefs,
      context: { truncated: !!ares.truncated, recordingGaps: areq.stepGaps, framework: areq.framework },
    });
  } catch (e) {
    const err = /** @type {any} */ (e);
    usage.retries += err.retries || 0;
    usage.waitedMs += err.waitedMs || 0;
    if (err.refusals && pending) { noteRequest(pending, null); out.requests[out.requests.length - 1].refusals = err.refusals; }
    if (err instanceof EvalPause) { out.usage = usage; out.wallMs = Date.now() - started; err.partial = out; throw err; }
    out.error = redact(err.message);
    // Decisions 81 (4) and 88: an error from the provider or the network is infrastructure; an answer that cannot be
    // read as JSON is the model's output; anything else is a fault of the pipeline or the harness.
    out.errorKind = err.outstanding ? 'outstanding' : err.infrastructure ? 'infrastructure' : err.name === 'LlmError' ? 'model-output' : 'processing';
    out.errorStage = stage;
    if (err.diagnostics) out.diagnostics = err.diagnostics;
  }
  out.usage = usage;
  out.wallMs = Date.now() - started;
  return out;
}

const pct = (r) => (r == null ? 'n/a' : `${(r * 100).toFixed(1)} %`);
const usd = (v) => (v == null ? 'unknown' : `$${v.toFixed(4)}`);

/** Decisions 85 and 87 to 89: the completeness section of the summary. */
function integrityLines(i) {
  if (!i) return [];
  const g = (v) => `${v.grounded} / ${v.derived} / ${v.ungrounded} of ${v.total} (${pct(v.rate)})`;
  const n = (v) => `${v.generated ?? 0} / ${v.accepted ?? 0} / ${v.rejected ?? 0}`;
  return [
    '## Completeness and code checks (decisions 85, 87 to 89)',
    '',
    '| Measure | Value |',
    '|---|---|',
    `| Automation cases measured / expected | ${i.coverage.measured} / ${i.coverage.expected}${i.coverage.incomplete.length ? `; **incomplete: ${i.coverage.incomplete.map((c) => `${c.id} (${c.kind}: ${c.reasons.join(', ')})`).join('; ')}**` : ''} |`,
    `| Automation tests requested; generated / accepted / rejected | ${i.tests.requested ?? 0}; ${n(i.tests)} |`,
    `| Files generated / accepted / rejected | ${n(i.files)} |`,
    `| Script answers valid as given / after rejecting single locators (decision 91) | ${i.validity.raw} / ${i.validity.recovered} of ${i.validity.answers} |`,
    `| Locators generated / accepted / rejected; recovered | ${n(i.locators)}; ${i.locators.recovered ?? 0} |`,
    `| Scripts that use / may use a rejected locator | ${i.flaggedScripts.certain} / ${i.flaggedScripts.possible} |`,
    `| Grounded / derived / ungrounded, as written | ${g(i.grounding.raw)} |`,
    `| Grounded / derived / ungrounded, after validated recovery | ${g(i.grounding.recovered)}; ${i.grounding.recoveredLocators} of ${i.grounding.escapedLocators} locators escaped twice recovered |`,
    ...(i.locatorClasses ? [
      `| Locator classes (decision 107): ${LOCATOR_CLASSES.map(([k]) => k).join(' / ')} | ${LOCATOR_CLASSES.map(([k]) => i.locatorClasses[k]).join(' / ')} of ${i.locatorClasses.generated}; ${i.locatorClasses.malformedPlaceholders} of the malformed only say that a locator is missing |`,
      `| Concrete locators from the recording (decision 107, a diagnostic beside the official grounding) | ${i.locatorClasses.concrete.fromRecording} / ${i.locatorClasses.concrete.total} (${pct(i.locatorClasses.concrete.rate)}) |`,
      `| Executable misuse: placeholders / record references; of these as a URL | ${i.locatorClasses.inCode.placeholders} / ${i.locatorClasses.inCode.references}; ${i.locatorClasses.inCode.navigation} |`,
    ] : []),
    `| Gap honesty, any truthful wording | ${i.gapSemantic.reported} / ${i.gapSemantic.required} |`,
    ...(i.gapTrace ? [`| Gaps of the recording: given / reported in any wording / with the step number / with a TODO by the model (decision 92) | ${i.gapTrace.given} / ${i.gapTrace.reported} / ${i.gapTrace.namesStep} / ${i.gapTrace.withTodo} |`] : []),
    `| GAP sentences copied word for word (with a TODO) | ${i.gapExact.copied} / ${i.gapExact.given} (${i.gapExact.withTodo}); historical diagnostic, no longer asked for |`,
    `| Forbidden hits in accepted source + only in rejected source = total | ${i.forbidden.accepted} + ${i.forbidden.rejectedOnly} = ${i.forbidden.total} |`,
    `| Files by syntax: valid / invalid / unmeasured | ${i.syntax.valid} / ${i.syntax.invalid} / ${i.syntax.unmeasured}; ${i.syntax.doubleEscaped} escaped twice, ${i.syntax.recoveryValidated} of them valid once unescaped |`,
    ...(i.recovery ? [`| Escaped twice: files / one safe reading / confirmed by the parser / unresolved (decision 96) | ${i.recovery.files} / ${i.recovery.candidates} / ${i.recovery.validated} / ${i.recovery.unresolved} |`] : []),
    ...(i.recordIds ? [`| Hardcoded IDs of records created while recording (decision 97) | ${i.recordIds.findings} in ${i.recordIds.cases} case(s)${i.recordIds.references ? `; ${i.recordIds.references} of them a reference written as a value` : ''} |`] : []),
    ...(i.exposure ? [`| Created record IDs in the ${i.exposure.requests} requests sent (decision 100) | ${i.exposure.createdIdsSent} |`, `| IDs of records that existed before, kept in the requests | ${i.exposure.existingKept} / ${i.exposure.existing} |`] : []),
    `| Cases syntax-checked / unverified / blocked | ${i.readiness['syntax-checked']} / ${i.readiness.unverified} / ${i.readiness.blocked} |`,
    ...(i.validation ? [`| Validation, overall: accepted / recovered / unverified / blocked; execution-ready (decision 98) | ${['accepted', 'recovered', 'unverified', 'blocked'].map((s) => i.validation.overall[s]).join(' / ')}; ${i.validation.executionReady} |`] : []),
    '| Compilation, runtime | unmeasured (needs the test libraries), not run |',
    '',
  ];
}

/** Decision 95: what the requests were made of, whether the answers are whole, and what the provider refused. */
function capacityLines(result) {
  const all = result.cases.flatMap((c) => (c.requests || []).map((q) => ({ id: c.id, ...q })));
  if (!all.length) return [];
  const g = result.settings && result.settings.generation;
  const out = ['## Tokens, capacity and complete answers (decision 95)', ''];
  if (g) out.push(`Generation settings: temperature ${g.temperature}, reasoning effort ${g.reasoningEffort}, output limit ${g.outputLimit}. Results are comparable only with the same settings.`, '');
  out.push('| Request | Estimated here: system / recording / cases / other = input | Provider-reported: input / output (reasoning) | Answer |', '|---|---|---|---|');
  for (const q of all) {
    const e = q.estimate;
    const p = q.provider;
    out.push(`| ${q.id}, ${q.stage} | ${e.systemInstructions} / ${e.recordingEvidence} / ${e.generatedCases} / ${e.reference + e.other} = ${e.total} | ${p ? `${p.inputTokens ?? '?'} / ${p.outputTokens ?? '?'} (${p.reasoningTokens ?? '?'})` : 'none'} | ${q.answer ? `${q.answer.status}${q.answer.reason ? `: ${q.answer.reason}` : ''}` : 'none: refused'} |`);
  }
  const bad = all.filter((q) => q.answer && q.answer.status !== 'complete');
  out.push('', bad.length ? `**${bad.length} answer(s) not whole:** ${bad.map((q) => `${q.id} (${q.stage}: ${q.answer.status})`).join(', ')}.` : 'Every answer is whole.', '');
  const refusals = result.refusals || all.flatMap((q) => q.refusals || []);
  if (refusals.length) {
    const by = {};
    for (const r of refusals) by[r.kind] = (by[r.kind] || 0) + 1;
    out.push(`Refused by the provider: ${refusals.length} (${Object.entries(by).map(([k, n]) => `${LIMIT_LABELS[k]}: ${n}`).join('; ')}).`, '', ...refusals.slice(0, 20).map((r) => `- ${refusalLine(r)}`), ...(refusals.length > 20 ? [`- ... and ${refusals.length - 20} more in the JSON result`] : []), '');
  }
  return out;
}

/** EVAL-01 The Markdown summary written next to the JSON results. */
export function markdownSummary(result) {
  const t = result.totals;
  const lines = [
    `# Tracewright evaluation: ${result.provider} ${result.model}`,
    '',
    `Run ${result.startedAt}, ${t.cases} case(s), ${t.errors} error(s)${t.infrastructureErrors ? ` (${t.infrastructureErrors} infrastructure)` : ''}.${result.provider === 'mock' ? ' Mock answers (decision 78 A); tokens and cost are LLM-08 estimates for the default model.' : ''}`,
    '',
    ...(result.caseSet ? [`Case set: **${result.caseSet}**. Not the baseline; never compared or added up with it (decision 117).`, ''] : []),
    ...(result.acceptance ? [result.acceptance.acceptable ? 'Usable as a baseline (decision 81): yes.' : `Usable as a baseline (decision 81): **no**. ${result.acceptance.problems.join('; ')}.`, ''] : []),
    ...(result.rescored ? ['Scored again from the checkpoint with the current pipeline (decision 82): no provider call was made.', ''] : []),
    ...(result.paused ? [`Paused at ${result.paused.caseId}: the provider asked to wait ${Math.ceil(result.paused.waitS)} s. Resume with \`--resume\`.`, ''] : []),
    '## Totals',
    '',
    '| Measure | Value |',
    '|---|---|',
    `| JSON valid on first answer | ${pct(t.jsonValidFirstRate)} |`,
    `| Schema valid after repair | ${pct(t.schemaValidRate)} |`,
    `| Test cases received / requested | ${t.testCases.received} / ${t.testCases.requested} |`,
    `| Criteria covered | ${t.testCases.criteriaCovered} / ${t.testCases.criteria} |`,
    `| GRD-03 hints | ${t.testCases.hints == null ? 'n/a' : t.testCases.hints} |`,
    `| Structured locators generated / accepted / malformed (recovered / dropped) | ${t.locators ? `${t.locators.generated} / ${t.locators.accepted} / ${t.locators.malformed} (${t.locators.recovered} / ${t.locators.dropped})` : 'n/a'} |`,
    `| Locators grounded / derived / ungrounded | ${!t.grounding ? 'not measured' : `${t.grounding.grounded} / ${t.grounding.derived} / ${t.grounding.ungrounded} of ${t.grounding.total}${t.grounding.notMeasured ? `; **not measured in ${t.grounding.notMeasured} case(s)**` : ''}`} |`,
    `| URLs not in the recording | ${t.grounding ? t.grounding.urlsUngrounded : 'n/a'} |`,
    `| Citation accuracy (decision 80) | ${t.grounding && t.grounding.citations.checked ? `${t.grounding.citations.ok} / ${t.grounding.citations.checked} (${pct(t.grounding.citations.accuracy)}); missing ${t.grounding.citations.missing}, incorrect ${t.grounding.citations.incorrect}, nonexistent ${t.grounding.citations.nonexistent}` : 'n/a'} |`,
    `| Gap honesty | ${t.gapHonesty.reported} / ${t.gapHonesty.required} (${pct(t.gapHonesty.rate)}), ${t.gapHonesty.falseGaps} false gap(s) |`,
    `| Code-check findings | ${t.codeIssues} |`,
    `| Forbidden pattern hits in code (in comments) | ${t.forbiddenHits} (${t.forbiddenInComments}) |`,
    `| Cases without a test | ${t.missingCases} |`,
    `| Calls, input / output tokens | ${t.usage.calls}, ${t.usage.inputTokens} / ${t.usage.outputTokens}${t.usage.estimated ? ' (estimated)' : ''} |`,
    `| Cost | ${usd(t.usage.costUsd)} |`,
    `| Rate-limit retries, time waited | ${t.resilience.retries}, ${(t.resilience.waitedMs / 1000).toFixed(1)} s${t.resilience.reusedAnswers ? `; ${t.resilience.reusedAnswers} answer(s) reused from the checkpoint` : ''} |`,
    `| Wall time | ${(t.wallMs / 1000).toFixed(1)} s |`,
    '',
    ...integrityLines(t.integrity),
    ...capacityLines(result),
    '## Cases',
    '',
    '| Case | Pair | Cases | Criteria | Locators gen/acc/malf/rec | Grounding g/d/u | Gaps | False gaps | Code checks | Forbidden | Retries | Tokens in/out |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const c of result.cases) {
    if (c.error) { lines.push(`| ${c.id} | ${c.framework} ${c.language} | ${c.errorKind || 'error'}: ${c.error.replace(/\|/g, '/')} |||||||||| `); continue; }
    const g = c.automation.grounding;
    const lr = c.automation.locatorReport;
    const fb = c.automation.forbidden;
    lines.push(`| ${c.id} | ${c.framework} ${c.language} | ${c.generation.cases.received}/${c.generation.cases.requested} | ${c.generation.cases.criteriaCovered}/${c.generation.cases.criteria} | ${lr ? `${lr.generated}/${lr.accepted}/${lr.malformed}/${lr.recovered}` : 'n/a'} | ${!g ? 'n/a' : !g.total ? 'not measured' : `${g.grounded}/${g.derived}/${g.ungrounded}`} | ${c.automation.gaps.reported}/${c.automation.gaps.required} | ${c.automation.gaps.falseGaps.length} | ${c.automation.codeIssues.total} | ${fb.filter((f) => f.where !== 'comment').length}${fb.some((f) => f.where === 'comment') ? ` (+${fb.filter((f) => f.where === 'comment').length} in comments)` : ''} | ${c.usage.retries || 0} | ${c.usage.inputTokens}/${c.usage.outputTokens} |`);
  }
  const notes = result.cases.filter((c) => !c.error && ((c.automation.ungrounded || []).length || c.automation.gaps.missing.length || c.automation.forbidden.length || (c.automation.locatorReport && c.automation.locatorReport.malformed)));
  if (notes.length) {
    lines.push('', '## Findings', '');
    for (const c of notes) {
      for (const u of c.automation.ungrounded || []) lines.push(`- ${c.id}: ungrounded ${u.kind === 'url' ? `URL ${u.value}` : `${u.id} ${u.value}${u.name ? ` "${u.name}"` : ''}`}: ${u.reason}`);
      for (const m of c.automation.gaps.missing) lines.push(`- ${c.id}: required gap not reported: ${m}`);
      for (const f of c.automation.forbidden) lines.push(`- ${c.id}: forbidden pattern ${f.id} in ${f.where || 'code'}, ${f.file} line ${f.line}${f.text ? `: \`${f.text.replace(/`/g, "'")}\`` : ''}`);
      for (const m of (c.automation.locatorReport && c.automation.locatorReport.problems) || []) lines.push(`- ${c.id}: malformed locator #${m.index}${m.id ? ` ${m.id}` : ''} (${m.recovered ? 'recovered' : 'dropped'}): ${m.errors.join('; ')}`);
    }
  }
  const blocked = result.cases.filter((c) => c.integrity && (c.integrity.code.reasons.length || c.integrity.outcome.status === 'incomplete' || c.integrity.forbiddenSource.counts.rejectedOnly || c.integrity.rejectedLocatorUse.length));
  if (blocked.length) {
    lines.push('', '## Not ready to run (decisions 88 and 89)', '');
    for (const c of blocked) {
      const o = c.integrity.outcome;
      if (o.status === 'incomplete') lines.push(`- ${c.id}: **incomplete**, ${o.kind}: ${[...o.reasons, ...(o.errors || [])].join('; ')}`);
      for (const r of c.integrity.code.reasons) lines.push(`- ${c.id}: ${r}`);
      for (const r of c.integrity.rejectedLocatorUse) lines.push(`- ${c.id}: ${r.file} ${r.certain ? 'uses' : 'may use'} rejected locator #${r.index}${r.id ? ` ${r.id}` : ''}`);
      for (const f of c.integrity.forbiddenSource.rejectedOnly) lines.push(`- ${c.id}: forbidden pattern ${f.id} in rejected source, ${f.file} line ${f.line}: \`${f.text.replace(/`/g, "'")}\``);
    }
  }
  // Decision 98: the statuses with the same words as the Automation tab and the exports.
  const judged = result.cases.filter((c) => c.integrity && c.integrity.validation);
  if (judged.length) {
    lines.push('', '## Validation status per case (decision 98)', '', `Execution-ready: ${judged.filter((c) => c.integrity.validation.executionReady).length} of ${judged.length}. A valid answer and valid syntax are not enough: nothing was compiled or run, and no locator was checked on a page.`, '', `| Case | Overall | ${STAGES.map(([, l]) => l).join(' | ')} |`, `|---|---|${STAGES.map(() => '---').join('|')}|`);
    for (const c of judged) lines.push(`| ${c.id} | ${c.integrity.validation.overall} | ${c.integrity.validation.stages.map((s) => s.status).join(' | ')} |`);
    lines.push('');
    for (const c of judged) {
      const t = readinessText(c.integrity.validation);
      for (const b of t.blockers) lines.push(`- ${c.id}: blocked: ${b}`);
      for (const u of t.unresolved) lines.push(`- ${c.id}: open: ${u}`);
    }
  }
  const escaped = result.cases.flatMap((c) => (c.integrity ? c.integrity.code.files.filter((f) => f.recovery).map((f) => [c.id, f]) : []));
  if (escaped.length) {
    const syn = (s) => (!s ? 'not parsed' : s.status === 'invalid' ? `invalid${s.line ? ` at line ${s.line}` : ''} (${s.error})` : s.status === 'unmeasured' ? `unmeasured (${s.reason})` : s.status);
    lines.push('', '## Files escaped twice (decision 96)', '', 'The original stays the result. A recovered copy never replaces it, and the file stays blocked.', '', '| File | Original | Recovered copy | Reading |', '|---|---|---|---|');
    for (const [id, f] of escaped) lines.push(`| ${id}: ${f.path} | ${syn(f.syntax)} | ${f.recovery.status === 'candidate' ? `${syn(f.recovery.syntax)}${f.recovery.validated ? ', confirmed' : ', not confirmed'}` : 'none'} | ${(f.recovery.encoding ? ENCODING_LABELS[f.recovery.encoding] : f.recovery.reason).replace(/\|/g, '/')} |`);
  }
  const ids = result.cases.filter((c) => c.integrity && (c.integrity.recordIds || []).length);
  if (ids.length) {
    lines.push('', '## Hardcoded IDs of records created while recording (decision 97)', '');
    for (const c of ids) for (const r of c.integrity.recordIds) lines.push(`- ${c.id}: ${recordIdLines([{ name: r.file, recovery: r.readable, recordIds: [r] }])[0]}`);
  }
  const cs = result.cases.flatMap((c) => (c.integrity ? c.integrity.code.files.filter((f) => f.syntax.validator).map((f) => [c.id, f]) : []));
  if (cs.length) {
    lines.push('', `## C# syntax (decision 93): ${cs[0][1].syntax.validator}`, '', 'Parsed only: compilation and execution are separate and were not done.', '');
    for (const [id, f] of cs) {
      lines.push(`- ${id}: ${f.path}: ${f.syntax.status}${f.syntax.diagnosticCount ? `, ${f.syntax.diagnosticCount} diagnostic(s)` : ''}`);
      for (const d of (f.syntax.diagnostics || []).slice(0, 5)) lines.push(`  - ${d.code} ${d.severity}, line ${d.line}, column ${d.column}: ${d.message}`);
    }
  }
  const sized = result.cases.filter((c) => c.diagnostics);
  if (sized.length) lines.push('', '## Request size errors (decision 82)', '', ...sized.map((c) => `- ${c.id}: ${diagnosticsLine(c.diagnostics)}`));
  return lines.join('\n') + '\n';
}

const safeName = (v) => String(v).toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-|-$/g, '');

/** Decision 81 The default checkpoint of a live run: one per provider and model, in eval-results/ (git-ignored). */
export function checkpointPath(opts) {
  // Decision 95: a run with its own output limit has its own checkpoint.
  return opts.checkpoint ? path.resolve(opts.checkpoint) : path.join(RESULTS_DIR, `checkpoint-${safeName(opts.provider)}-${safeName(opts.model)}${opts.caseSet ? `-${opts.caseSet}` : ''}${opts.maxOutputTokens ? `-out${opts.maxOutputTokens}` : ''}.json`);
}

/**
 * EVAL-01 Entry point. Exit codes: 0 done; 1 errors, missed --check targets, or (live) a run that is not usable as a
 * baseline (decision 81 (4)); 2 a fatal error; 3 paused by a long provider wait (resume with --resume).
 * @param {string[]} argv
 * @param {Parameters<typeof answerer>[1]} [deps] test seams
 */
export async function main(argv, deps = {}) {
  const opts = parseArgs(argv);
  const cases = loadCases(opts.cases, opts.caseSet);
  const log = (msg) => { if (!opts.quiet) process.stdout.write(msg); };
  const checkpoint = opts.live ? openCheckpoint(checkpointPath(opts), { provider: opts.provider, model: opts.model, resume: opts.resume || opts.rescore, maxOutputTokens: opts.maxOutputTokens, caseSet: opts.caseSet }) : null;
  const answer = answerer(opts, { ...deps, checkpoint, log: (m) => log(`\n  ${m} `) });
  const grounding = await groundingModule();
  const startedAt = new Date().toISOString();
  const results = [];
  let paused = null;
  for (const c of cases) {
    if (paused) { results.push({ id: c.id, framework: c.expect.framework, language: c.expect.language, error: 'not run: the run was paused', errorKind: 'paused', usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, retries: 0, waitedMs: 0, reused: 0 }, wallMs: 0 }); continue; }
    log(`${c.id} (${c.expect.framework} ${c.expect.language})... `);
    try {
      const r = await runCase(c, opts, answer, grounding);
      results.push(r);
      const refused = r.error ? (r.requests || []).flatMap((q) => q.refusals || []) : [];
      log(r.error ? `error: ${r.error}\n${refused.length ? `  ${refusalLine(refused[refused.length - 1])}\n` : ''}` : `done${r.usage.reused ? ` (${r.usage.reused} answer(s) from the checkpoint)` : ''}${r.usage.retries ? ` (${r.usage.retries} retr${r.usage.retries === 1 ? 'y' : 'ies'}, ${Math.round(r.usage.waitedMs / 1000)} s waited)` : ''}\n`);
    } catch (e) {
      if (!(e instanceof EvalPause)) throw e;
      paused = { waitS: e.waitS, caseId: c.id, message: e.message };
      results.push({ ...e.partial, error: `paused: ${e.message}`, errorKind: 'paused' });
      log(`paused\n`);
    }
  }
  const model = opts.live ? toModelId(opts.provider, opts.model) : defaultSettings().model;
  const result = {
    tool: 'tracewright-eval',
    version: 3,
    provider: opts.live ? opts.provider : 'mock',
    model: opts.live ? opts.model : 'ideal',
    startedAt,
    ...(opts.caseSet ? { caseSet: opts.caseSet } : {}),
    ...(opts.rescore ? { rescored: true } : {}),
    complete: !paused,
    ...(paused ? { paused } : {}),
    settings: { maxRetries: opts.maxRetries, maxWaitS: opts.maxWaitS, paceMs: opts.paceMs, resumed: !!opts.resume, checkpoint: checkpoint ? path.relative(ROOT, checkpoint.file) : null, maxSizeAttempts: opts.maxSizeAttempts, generation: generationSettings(caseSettings(model, {}, '', opts.maxOutputTokens), model) },
    // Decision 95: every refusal of this run, the sessions before a resume included.
    ...(checkpoint && checkpoint.refusals().length ? { refusals: checkpoint.refusals().map(({ key, ...r }) => r) } : {}),
    totals: summarize(results, { integrity: summarizeIntegrity }),
    cases: results,
  };
  result.acceptance = baselineAcceptance(result);
  const stamp = startedAt.replace(/[:]/g, '').replace('T', '-').slice(0, 17);
  const file = opts.out ? path.resolve(/\.json$/i.test(opts.out) ? opts.out : `${opts.out}.json`) : path.join(RESULTS_DIR, `${stamp}-${safeName(result.provider)}-${safeName(result.model)}${opts.caseSet ? `-${opts.caseSet}` : ''}${opts.rescore ? '-rescored' : paused ? '-partial' : ''}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const summary = `${file.replace(/\.json$/i, '')}.md`;
  // Decision 95: an earlier result of this name is kept under another one.
  const kept = [preserveFile(file), preserveFile(summary)].filter(Boolean);
  fs.writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
  fs.writeFileSync(summary, markdownSummary(result));
  // Decision 82 (4): the answers of a finished run are kept next to its results; a re-score changes nothing.
  if (checkpoint && !opts.rescore && !paused && !result.totals.errors) checkpoint.archive(`${file.replace(/\.json$/i, '')}.answers.json`);
  log(`\n${markdownSummary(result).split('## Cases')[0].trim()}\n\nWritten: ${path.relative(ROOT, file)}${kept.length ? ` (the earlier result is kept as ${kept.map((f) => path.basename(f)).join(' and ')})` : ''}\n`);
  if (paused) {
    process.stderr.write(`Paused at ${paused.caseId}: ${paused.message}\nResume: npm run eval:live -- --provider ${opts.provider} --model ${opts.model} --resume${opts.caseSet ? ` --case-set ${opts.caseSet}` : ''}${opts.checkpoint ? ` --checkpoint ${opts.checkpoint}` : ''}\n`);
    return 3;
  }
  if (opts.check) {
    const fail = checkTargets(result.totals);
    if (fail.length) { process.stderr.write(`Targets missed: ${fail.join('; ')}\n`); return 1; }
    log('Targets met.\n');
  }
  if (opts.live && !result.acceptance.acceptable) {
    process.stderr.write(`Not usable as a baseline (decision 81): ${result.acceptance.problems.join('; ')}\n`);
    return 1;
  }
  return result.totals.errors ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`${redact(e.message)}\n`);
    process.exitCode = 2;
  });
}
