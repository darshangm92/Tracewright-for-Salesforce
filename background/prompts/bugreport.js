// TOOL-02 bug report prompt (owner decision 41: the model drafts title, expected, actual and severity only; the facts
// are fixed). Owner decision 39: screenshots appear as neutral references; the model never sees an image. Pure.
import { evidenceLine } from '../../shared/bug-report.js';
import { persona } from './persona.js';

/** Decision 78 (H): 2 since the shared persona (PRM-01). */
export const BUG_PROMPT_VERSION = 2;

const SYSTEM = [
  persona('bugreport'), // PRM-01
  'Rules:',
  '- Use only what the tester\'s description, the steps and the evidence list say. Do not invent field values, messages, record names, configuration or causes.',
  '- Expected result: what should have happened, as stated or clearly implied by the tester\'s description. If it is not stated or clearly implied, set expected.needsConfirmation to true and write what the tester must confirm, starting with "Needs confirmation:".',
  '- Actual result: what happened, from the description and the evidence. If neither shows it, set actual.needsConfirmation to true in the same way.',
  '- You cannot see screenshots; only their file names are listed. Never describe what a screenshot shows. Never claim that an error, observation or screenshot proves more than its text says.',
  '- Title: at most 120 characters, specific: what fails, where (object or page), and under which condition. No severity words, no ticket prefixes.',
  '- Severity: Critical (data loss or corruption, a security exposure, or a core flow blocked with no workaround); Major (a core function fails or gives wrong results, and a workaround exists); Minor (a non-core function or a cosmetic problem with an impact on use); Trivial (cosmetic, no impact on use). Give a one-sentence reason based on the facts.',
  'Output: exactly one JSON object, no prose and no code fences:',
  '{"title": "string", "expected": {"text": "string", "needsConfirmation": false}, "actual": {"text": "string", "needsConfirmation": false}, "severity": {"value": "Critical | Major | Minor | Trivial", "reason": "string"}}',
  'Tone: plain, factual US English.',
].join('\n');

/**
 * TOOL-02 Build the messages. Everything given here is already masked by the caller (SEC-02).
 * @param {{description:string, facts:any, context?:any}} input
 */
export function buildBugReportPrompt(input) {
  const f = input.facts;
  const ctx = input.context || {};
  const user = [
    '## Salesforce context',
    `- Org type: ${f.environment.orgType || 'unknown'}`,
    ctx.objectApiName ? `- Object: ${ctx.objectApiName}` : null,
    ctx.pageType ? `- Page type: ${ctx.pageType}` : null,
    `- User context: ${f.environment.userContext}`,
    '',
    '## What went wrong (the tester\'s words)',
    input.description || '(no description)',
    '',
    '## Steps to reproduce (fixed; do not change)',
    ...f.steps.map((s, i) => `${i + 1}. ${s.text}`),
    '',
    '## Evidence (fixed)',
    ...(f.evidence.length ? f.evidence.map((x) => (x.kind === 'screenshot' ? `- ${evidenceLine(x)} (the image is not available to you)` : `- ${evidenceLine(x)}`)) : ['- None.']),
    '',
    '## Known gaps',
    ...f.gaps.map((g) => `- ${g}`),
    '',
    'Write the title, expected result, actual result and severity as the JSON object described.',
  ].filter((l) => l !== null).join('\n');
  return { system: SYSTEM, user, version: BUG_PROMPT_VERSION };
}
