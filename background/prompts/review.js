// GEN-09 / Appendix B.3 Review rubric prompt (LLM as judge). Pure builder, snapshot-tested.
// Plan assumption 7: the judge gets the cases, the recorded steps and the snapshot fields (to judge grounding), the
// story criteria and the required fields, but not the prompt packs or the team's custom prompt.
import { formatSteps, formatContext } from './testcases.js';
import { persona } from './persona.js';

/** Appendix B.3 the rubric, one line per score. */
export const RUBRIC = [
  'clarity: one meaning per step; on-screen names are quoted.',
  'atomicity: one objective per case.',
  'executability: a tester can run it without guessing data or navigation.',
  'expectedResult: observable and specific (message text, field value, record state).',
  'grounding: uses only what the recording, snapshot or metadata show.',
];

/** The cases in a compact, numbered form the judge can quote from. */
export function formatCasesForReview(cases) {
  return cases.map((c) => {
    const out = [`### ${c.id}: ${c.title}`, `Type: ${c.type}; Priority: ${c.priority}${c.acceptanceCriteria && c.acceptanceCriteria.length ? `; Criteria: ${c.acceptanceCriteria.join(', ')}` : ''}`];
    if (c.preconditions && c.preconditions.length) out.push(`Preconditions: ${c.preconditions.join('; ')}`);
    if (c.testData && c.testData.length) out.push(`Test data: ${c.testData.join('; ')}`);
    for (const s of c.steps || []) out.push(`Step ${s.step}: ${s.action}${s.expected ? ` => ${s.expected}` : ''}`);
    out.push(`Expected result: ${c.expectedResult}`);
    return out.join('\n');
  }).join('\n\n');
}

/**
 * GEN-09 Build the review messages.
 * @param {{cases:object[], events?:object[], snapshotFields?:object[], context?:object|null,
 *          criteria?:{id:string, text:string}[], requiredFields?:string[], language?:string,
 *          hints?:{id:string, names:string[]}[]}} input `hints` (GRD-03): names code did not find in the evidence
 */
export function buildReviewPrompt(input) {
  const ids = input.cases.map((c) => c.id);
  const lang = input.language || 'US English';
  const system = [
    '# Persona',
    persona('review'), // PRM-01
    '',
    '# Rubric (Appendix B.3)',
    'Score every case from 1 (poor) to 5 (excellent) on each of:',
    ...RUBRIC.map((r) => `- ${r}`),
    '',
    '# Rules',
    `- Review every case: ${ids.join(', ')}. Use these ids exactly; do not invent cases.`,
    '- For every score below 5, add one issue that quotes the step or field you criticize, for example: Step 2 "Click Save" does not say which "Save" button.',
    '- "suggestedFix" is one or two sentences a writer can apply to that case. Empty when every score is 5.',
    '- Grounding: compare with the recorded steps and page fields in the user message. A field, button or value that is not there lowers grounding.',
    '- Suite level: "duplicates" lists pairs of cases that test the same thing; "coverageGaps" lists missing coverage by type (for example "Negative") or by acceptance criterion id (for example "AC-2"); "requiredFieldsWithoutNegative" lists required fields (from the list given) that no Negative case leaves empty.',
    `- Write issues, fixes and gap details in ${lang}. Keep JSON keys in English.`,
    '',
    '# Output (Appendix A.3)',
    'Return one JSON object only: no prose, no markdown, no code fences. Shape:',
    '{"overallScore": 4.1, "cases": [{"id": "TC-001", "scores": {"clarity": 5, "atomicity": 4, "executability": 4, "expectedResult": 3, "grounding": 5}, "issues": ["..."], "suggestedFix": "..."}], "duplicates": [{"a": "TC-003", "b": "TC-007", "reason": "..."}], "coverageGaps": [{"area": "Negative or AC-2", "detail": "..."}], "requiredFieldsWithoutNegative": ["Field label"]}',
    'Scores are whole numbers from 1 to 5.',
  ].join('\n');

  const user = [];
  user.push('## Salesforce context', formatContext(input.context || null), '');
  const criteria = input.criteria || [];
  if (criteria.length) {
    user.push('## Acceptance criteria');
    for (const c of criteria) user.push(`- ${c.id}: ${c.text}`);
    user.push('');
  }
  const events = (input.events || []).filter((e) => !e.ignored);
  user.push(`## Recorded steps (${events.length})`, events.length ? formatSteps(events) : 'Not available: judge grounding against the page fields and the cases themselves.', '');
  const fields = input.snapshotFields || [];
  if (fields.length) {
    user.push('## Page fields (label | API name | required | value)');
    for (const f of fields) user.push(`- ${f.label || '?'} | ${f.apiName || '?'} | ${f.required ? 'required' : 'optional'} | ${f.value ?? ''}`);
    user.push('');
  }
  const req = input.requiredFields || [];
  user.push('## Required fields', req.length ? req.map((r) => `- ${r}`).join('\n') : 'None known.', '');
  // GRD-03 Only when there are hints, so every other review message stays the same.
  const hints = input.hints || [];
  if (hints.length) {
    user.push('## Names not seen in the recording or metadata', 'Found by comparing texts. They are hints, not errors: judge each one under grounding.');
    for (const x of hints) user.push(`- ${x.id}: ${x.names.map((n) => `"${n}"`).join(', ')}`);
    user.push('');
  }
  user.push(`## Test cases to review (${ids.length})`, formatCasesForReview(input.cases), '');
  user.push(`Review ${ids.join(', ')} as one JSON object.`);
  return { system, user: user.join('\n') };
}
