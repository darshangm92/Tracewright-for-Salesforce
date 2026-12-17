// AUTO-08 "Fix with AI" prompt: one broken locator, its intent, the code lines that use it and a fresh snapshot of the
// page area. Owner decision 7 (docs/locator-strategy.md) rules apply. Pure builder, snapshot-tested.
import { FRAMEWORKS } from '../../shared/constants.js';
import { persona } from './persona.js';

/**
 * AUTO-08 Build the fix messages.
 * @param {{framework:string, language:string, locator:any, verification:{text:string, detail?:string},
 *          codeLines:{file:string, line:number, text:string}[], area:any,
 *          previous?:{locator:any, oldCode:string, newCode:string, result:string}}} input
 */
export function buildFixPrompt(input) {
  const fw = FRAMEWORKS[input.framework];
  const loc = input.locator;
  const system = [
    '# Persona',
    persona('fix-locator', { framework: fw ? fw.label : input.framework, language: input.language }), // PRM-01
    '',
    '# Rules (owner decision 7)',
    '- Find the element the locator is meant for (its intent) in the page area snapshot. Use only elements in the snapshot; never invent attributes, names or ids.',
    '- Prefer, in order: role + exact accessible name; a stable attribute the app sets (data-testid, name, field, label, tooltip, a product id); label, placeholder or exact text; structural CSS only as a last resort.',
    '- The new locator must match exactly one visible element. When the name is shared, scope it to its container in the code (for example the dialog or the card) instead of taking the first match.',
    '- Never .first(), .last(), .nth(), XPath contains() or ids that look generated.',
    '- Keep the locator in the same frame and shadow path as the old one.',
    '- "oldCode" is copied exactly, character for character, from one of the code lines given: the shortest part that holds the old locator (for example page.locator(\'#x\')). "newCode" replaces it and uses the same style as the rest of the code.',
    '',
    '# Output',
    'Return one JSON object only: no prose, no markdown, no code fences. Shape:',
    '{"locator": {"id": "<same id>", "intent": "...", "strategy": "css | xpath | testid | role | label | placeholder | text", "value": "selector, role, label or text", "name": "accessible name, for role", "framePath": [{"selector": "iframe css"}], "shadowPath": [{"host": "host css"}], "usedIn": ["..."]}, "oldCode": "...", "newCode": "...", "reason": "one sentence: which element, and why this locator is unique"}',
  ].join('\n');
  const user = [
    '## Target',
    `- Framework: ${fw ? fw.label : input.framework}`,
    `- Language: ${input.language}`,
    '',
    '## Broken locator',
    JSON.stringify(loc),
    `Intent: ${loc.intent || 'not given'}`,
    `Result on the page: ${input.verification.text}${input.verification.detail ? `. ${input.verification.detail}` : ''}`,
    '',
    '## Code lines that use it',
    input.codeLines.length ? input.codeLines.map((l) => `${l.file}:${l.line}: ${l.text}`).join('\n') : 'None found. Use the locator value as oldCode only if it appears in the code.',
    '',
    '## Page area snapshot (fresh, from the frame the locator belongs to)',
    JSON.stringify(input.area),
    '',
  ];
  if (input.previous) {
    user.push('## Previous attempt (it did not pass; try something else)',
      JSON.stringify(input.previous.locator),
      `Result: ${input.previous.result}`, '');
  }
  user.push(`Return the fix for ${loc.id || 'this locator'} as one JSON object.`);
  return { system, user: user.join('\n') };
}
