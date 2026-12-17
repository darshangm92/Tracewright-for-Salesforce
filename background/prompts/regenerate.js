// GEN-08 / Appendix B.2 Single case regeneration prompt. Pure builder, snapshot-tested.
// The case, the "what to change" note, the same context as generation; output one case in A.1 shape, same ID.
import { persona } from './persona.js';

/**
 * GEN-08 Build the regeneration messages.
 * @param {{testCase:any, note:string, context:string, criteria?:{id:string, text:string}[], language?:string,
 *          issues?:string[]}} input `context` is the generation user message without its final instruction line;
 *          `issues` are the review's findings when the note comes from "Apply fix" (GEN-09).
 */
export function buildRegeneratePrompt(input) {
  const c = input.testCase;
  const lang = input.language || 'US English';
  const criteria = input.criteria || [];
  const system = [
    '# Persona',
    persona('regenerate'), // PRM-01
    '',
    '# Task',
    `Rewrite one test case, ${c.id}, following the change request in the user message. Change what the request asks for, and keep everything else as it is.`,
    '',
    '# Rules',
    `- Keep the id "${c.id}".`,
    '- Only use fields, buttons, objects and values present in the recording, snapshot or metadata in the user message. Never invent them.',
    '- Steps must be executable by a manual tester, with on-screen labels quoted. Steps are numbered from 1; every step has an action and an expected result.',
    '- Values shown as <EMAIL_1>, <PHONE_2> and similar are masked placeholders. Keep them as they are.',
    criteria.length
      ? `- "acceptanceCriteria" uses only these ids: ${criteria.map((x) => x.id).join(', ')}.`
      : '- "acceptanceCriteria" is [] (this run has no acceptance criteria).',
    `- Write every text value in ${lang}. Keep JSON keys and the type and priority values in English.`,
    '',
    '# Output (Appendix A.1, one case)',
    'Return one JSON object only: no prose, no markdown, no code fences. Shape: {"testCase": <case>}',
    'The case has exactly these keys: id, title, module, sfObject, type, priority, tags, acceptanceCriteria, userContext, preconditions, dataSetup, testData, steps (array of {step, action, expected}), expectedResult, automationCandidate ({value: boolean, reason}).',
  ].join('\n');
  const user = [
    input.context.trim(),
    '',
    '## The case to change',
    JSON.stringify(c, null, 1),
    '',
  ];
  if (input.issues && input.issues.length) {
    user.push('## Review findings for this case');
    for (const i of input.issues) user.push(`- ${i}`);
    user.push('');
  }
  user.push('## What to change', String(input.note || '').trim(), '', `Return the changed ${c.id} as one JSON object.`);
  return { system, user: user.join('\n') };
}
