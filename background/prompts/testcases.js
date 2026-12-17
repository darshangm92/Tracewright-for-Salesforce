// GEN-04 / Appendix B.1 Test case prompt (ICEPOT). Pure builder, snapshot-tested.
import { MAX_EVENTS_FOR_GENERATION, CUSTOM_PROMPT_MAX, ADVANCED_PROMPT_MAX, PROMPT_PACK_MAX, COVERAGE_TYPES, PRIORITIES, AVOID_TITLES_MAX } from '../../shared/constants.js';
import { computeDistribution } from '../../shared/distribution.js';
import { describeEvent, locatorText, placeText } from '../../shared/steps.js';
import { formatId } from '../../shared/testcases.js';
import { persona } from './persona.js';

const TYPE_HINTS = {
  Functional: 'the recorded happy path and its main variations',
  Negative: 'invalid input, missing required fields, blocked actions, error messages',
  Boundary: 'minimum, maximum and just-outside values for lengths, numbers, dates and tiers',
  'Edge Case': 'unusual but valid combinations and states',
  UI: 'labels, layout, visibility and enabled state of on-screen elements',
  Accessibility: 'keyboard operation, focus order, labels announced by screen readers',
  Security: 'access to data the user should not see, injection in text fields',
  Usability: 'clarity of messages and number of steps',
  'Permissions & Sharing': 'what a different profile, permission set or role can see and do',
  'Pricing & Calculation': 'computed prices, discounts, totals and rounding',
  'Data Integrity': 'saved values, related records and roll-ups after each action',
  Integration: 'effects visible in related objects or downstream records',
};

/** Owner decision 17: the precondition that replaces recorded login steps. */
export const AUTHENTICATED_PRECONDITION = 'User is authenticated using the configured login method.';

const DETAIL = {
  concise: 'Concise: 3 to 5 steps per case, short expected results.',
  standard: 'Standard: 4 to 8 steps per case, one expected result per step.',
  detailed: 'Detailed: up to 12 steps per case, exact test data and a specific expected result for every step.',
};

/** Example case shown to the model (Appendix B.1 Example). */
const EXAMPLE_CASE = {
  id: 'TC-001',
  title: 'Create a quote from an opportunity and verify it becomes primary',
  module: 'Quotes',
  sfObject: 'SBQQ__Quote__c',
  type: 'Functional',
  priority: 'High',
  tags: ['cpq', 'quote'],
  acceptanceCriteria: [],
  userContext: 'Sales User',
  preconditions: ['An open opportunity with a price book exists'],
  dataSetup: ['Opportunity "Example Opp" with Price Book "Standard"'],
  testData: ['Opportunity = Example Opp'],
  steps: [
    { step: 1, action: 'Open the opportunity "Example Opp"', expected: 'The opportunity record page opens' },
    { step: 2, action: 'Click "New Quote" in the Quotes related list', expected: 'The new quote form opens with the opportunity filled in' },
    { step: 3, action: 'Click "Save"', expected: 'Toast "Quote ... was created." appears' },
  ],
  expectedResult: 'The quote is saved with "Primary" checked',
  automationCandidate: { value: true, reason: 'Stable, repeatable UI flow' },
};

/** Format the recorded steps, numbered, after the 300-event cap (REC-11). */
export function formatSteps(events) {
  const lines = [];
  events.forEach((e, i) => {
    // REC-07 note steps are the tester's own words.
    let line = e.type === 'note' ? `${i + 1}. Tester note: ${e.text || ''}` : `${i + 1}. ${describeEvent(e)}`;
    const top = e.target && e.target.candidates && e.target.candidates[0];
    if (top) line += ` [locator: ${locatorText(top)}${top.matchCount !== 1 ? `, ${top.matchCount} matches` : ''}]`;
    const place = placeText(e);
    if (place) line += ` (${place})`;
    if (e.masked) line += ' (value masked)';
    if (e.auto) line += ' (observed automatically)';
    if (e.comment) line += ` // tester note: ${e.comment}`;
    lines.push(line);
  });
  return lines.join('\n');
}

/** SF-04 context block. */
export function formatContext(ctx) {
  if (!ctx) return 'No Salesforce context captured.';
  const rows = [
    ['Org type', ctx.orgType],
    ['Page type', ctx.pageType],
    ['Object', ctx.objectApiName],
    ['Record id', ctx.recordId ? `${ctx.recordId} (prefix ${ctx.keyPrefix})` : ''],
    ['Record name', ctx.recordName],
    ['App', ctx.appName],
    ['Active record tab', ctx.activeTab],
    ['Path stage', ctx.pathCurrent ? `${ctx.pathCurrent}${ctx.pathStages && ctx.pathStages.length ? ` (stages: ${ctx.pathStages.join(' > ')})` : ''}` : ''],
    ['UI language', ctx.lang],
    ['Quick actions', (ctx.quickActions || []).join(', ')],
    ['Related lists', (ctx.relatedLists || []).join(', ')],
    ['List view filter', ctx.listFilter],
    ['Setup node', ctx.setupNode],
    ['Visualforce page', ctx.vfPage],
    ['Product', ctx.product],
  ];
  return rows.filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join('\n') || 'No Salesforce context captured.';
}

/** SF-06 / SF-07 line editor block: columns, then one line per quote line with quantity and price fields. */
export function formatLineEditor(le) {
  const title = le.product === 'revenue-cloud' ? 'Transaction Line Editor' : 'Quote Line Editor';
  const out = [`## ${title} snapshot${le.name ? ` (${le.name})` : ''}: ${le.lines.length} line${le.lines.length === 1 ? '' : 's'}${le.truncated ? ', more not shown' : ''}`];
  const cols = (le.columns || []).map((c) => `${c.header || c.field}${c.field && c.header ? ` (${c.field})` : ''}`);
  if (cols.length) out.push(`Columns: ${cols.join(', ')}`);
  for (const l of le.lines) {
    const prices = Object.entries(l.prices || {}).map(([k, v]) => `${k} ${v}`).join(', ');
    out.push(`- ${l.rowKey}${l.rowLabel ? ` (${l.rowLabel})` : ''}${l.quantity !== '' ? `: quantity ${l.quantity}` : ''}${prices ? `; ${prices}` : ''}`);
  }
  return out.join('\n');
}

/** SF-05 snapshot block: fields, buttons, links. */
export function formatSnapshot(snap) {
  if (!snap) return 'No page snapshot.';
  const out = [];
  if (snap.fields && snap.fields.length) {
    out.push('Fields (label | API name | required | read-only | value):');
    for (const f of snap.fields) {
      out.push(`- ${f.label || '?'} | ${f.apiName || '?'} | ${f.required ? 'required' : 'optional'} | ${f.readOnly ? 'read-only' : 'editable'} | ${f.value ?? ''}`);
    }
  }
  if (snap.buttons && snap.buttons.length) out.push('Buttons: ' + snap.buttons.join(', '));
  if (snap.links && snap.links.length) out.push('Links: ' + snap.links.map((l) => (l.href ? `${l.text} (${l.href})` : l.text)).join(', '));
  return out.join('\n') || 'No page snapshot.';
}

/**
 * GEN-04 Build the system and user messages.
 * @param {{
 *   events: object[], loginStepsRemoved?: number, context: object|null, snapshots?: object[], packs?: {name:string,text:string}[],
 *   promptMode?: 'default'|'custom'|'advanced', customPrompt?: string, systemOverride?: string,
 *   options: {language:string, maxCases:number, coverage:string[], priorities:string[], detail:string},
 *   startId?: number,
 *   sections?: {snapshot?:boolean, packs?:boolean},
 *   story?: {story:string, criteria:{id:string, text:string}[]},
 *   runningUser?: {profile:string, permissionSets:string, role:string},
 *   metadataBlocks?: string[],
 *   lineEditor?: {name:string, product:string, columns:{header:string, field:string, quantity:boolean, price:boolean}[],
 *     lines:{rowKey:string, rowLabel:string, quantity:string, prices:Record<string,string>}[], truncated:boolean}|null,
 *   focus?: {criteria:string[], avoidTitles:string[]},
 *   distribution?: {byType:Record<string,number>, byPriority:Record<string,number>},
 *   batch?: {index:number, total:number},
 *   avoidTitles?: string[],
 * }} input
 * GEN-06: a batch passes its own count (options.maxCases), startId, distribution slice and the titles generated so
 * far (`avoidTitles`). A run with one batch passes none of these, so its prompt is the Phase 1 prompt.
 */
export function buildTestCasePrompt(input) {
  const o = input.options;
  const count = o.maxCases;
  const startId = input.startId || 1;
  const sections = { snapshot: true, packs: true, ...(input.sections || {}) };
  const dist = input.distribution || computeDistribution(count, o.coverage, o.priorities);
  const batch = input.batch && input.batch.total > 1 ? input.batch : null;
  const allEvents = (input.events || []).filter((e) => !e.ignored);
  const events = allEvents.slice(0, MAX_EVENTS_FOR_GENERATION);
  const excluded = allEvents.length - events.length;
  const firstId = formatId(startId);
  const lastId = formatId(startId + count - 1);

  const criteria = (input.story && input.story.criteria) || [];
  const focus = input.focus && input.focus.criteria && input.focus.criteria.length ? input.focus : null;
  const typeLines = Object.entries(dist.byType).map(([t, n]) => `  - ${t}: ${n} (${TYPE_HINTS[t]})`).join('\n');
  const prioLines = Object.entries(dist.byPriority).map(([p, n]) => `  - ${p}: ${n}`).join('\n');

  const builtInSystem = [
    '# Persona',
    persona('testcases'), // PRM-01
    '',
    '# Instruction',
    'Derive manual test cases from the recorded user journey, the page snapshot, the Salesforce context and any rules given in the user message.',
    '- Write the happy path first, then the selected coverage types.',
    '- Steps must be executable by a manual tester using the on-screen labels exactly as shown (quote them).',
    '- Only use fields, buttons, objects and values present in the recording, snapshot or metadata. Never invent fields, buttons, objects, picklist values or messages. When a needed value is unknown, say "a valid <field label>".',
    '- Use Salesforce terminology: object labels and field labels as shown on screen; sfObject uses the API name when known.',
    '- Values shown as <EMAIL_1>, <PHONE_2> and similar are masked placeholders. Keep them as they are.',
    '',
    '# Hard requirements',
    // GEN-06 batches: only when the run has more than one.
    ...(batch ? [`- This is batch ${batch.index + 1} of ${batch.total} of one suite. Cover different behavior from the cases listed as already generated.`] : []),
    `- Return exactly ${count} test cases.`,
    `- IDs are consecutive: ${firstId} to ${lastId}, in order.`,
    '- Distribution by type:',
    typeLines,
    '- Distribution by priority:',
    prioLines,
    `- "type" is one of: ${COVERAGE_TYPES.join(', ')}.`,
    `- "priority" is one of: ${PRIORITIES.join(', ')}.`,
    `- ${DETAIL[o.detail] || DETAIL.standard}`,
    '- Steps are numbered from 1 in each case. Every step has an action and an expected result.',
    // GEN-10: only when criteria exist, so prompts without a story are unchanged.
    ...(criteria.length ? [
      '- "acceptanceCriteria" lists the ids of the acceptance criteria the case covers (for example "AC-1"), using only the ids given in the user message. Use [] when a case covers none.',
      focus
        ? `- Every case must cover at least one of these criteria, which no case covers yet: ${focus.criteria.join(', ')}.`
        : '- Cover every acceptance criterion with at least one case when the case count allows.',
    ] : []),
    '',
    '# Example (one compact case, for shape and tone only; do not reuse its content)',
    JSON.stringify(EXAMPLE_CASE),
    '',
    '# Output',
    'Return one JSON object only: no prose, no markdown, no code fences. Shape:',
    '{"summary": "1 to 3 sentences on the feature under test", "testCases": [ <case>, ... ]}',
    'Each case has exactly these keys: id, title, module, sfObject, type, priority, tags, acceptanceCriteria, userContext, preconditions, dataSetup, testData, steps (array of {step, action, expected}), expectedResult, automationCandidate ({value: boolean, reason}).',
    'tags, acceptanceCriteria, preconditions, dataSetup and testData are arrays of strings (testData entries look like "Field = value").',
    '',
    '# Tone',
    `Imperative ("Click", "Enter", "Verify"), no filler. Write every text value in ${o.language}. Keep JSON keys and the type and priority values in English.`,
  ].join('\n');

  // Owner decision 9: "advanced" replaces the built-in system prompt entirely (power users, with warnings in the UI).
  // The user message, the case count line and the output validation (GEN-05) still apply.
  const override = input.promptMode === 'advanced' ? String(input.systemOverride || '').trim() : '';
  const system = override ? override.slice(0, ADVANCED_PROMPT_MAX) : builtInSystem;

  const user = [];
  user.push('## Salesforce context', formatContext(input.context), '');
  // SF-10 running user context (owner decision 21: stored with the recording).
  const u = input.runningUser;
  if (u && (u.profile || u.permissionSets || u.role)) {
    user.push('## Running user');
    if (u.profile) user.push(`- Profile: ${u.profile}`);
    if (u.permissionSets) user.push(`- Permission sets: ${u.permissionSets}`);
    if (u.role) user.push(`- Role: ${u.role}`);
    user.push('Use this as "userContext". Permissions & Sharing cases compare this user with a user who lacks these permissions.', '');
  }
  // GEN-10 user story and acceptance criteria.
  if (input.story && (input.story.story || criteria.length)) {
    user.push('## User story and acceptance criteria');
    if (input.story.story) user.push(input.story.story);
    for (const ac of criteria) user.push(`- ${ac.id}: ${ac.text}`);
    user.push('');
  }
  const loginRemoved = input.loginStepsRemoved || 0;
  user.push(`## Recorded steps (${events.length}${loginRemoved ? `, ${loginRemoved} login steps removed` : ''}${excluded ? `, ${excluded} later steps excluded by the ${MAX_EVENTS_FOR_GENERATION}-step limit` : ''})`);
  // Owner decision 17: authentication is handled by the configured login method, never by recorded login steps.
  if (loginRemoved) user.push(`Recorded login steps were removed. Add this precondition to every case and write no login steps: "${AUTHENTICATED_PRECONDITION}"`);
  user.push(events.length ? formatSteps(events) : 'No steps recorded.', '');
  if (sections.snapshot) {
    const snaps = (input.snapshots || []).slice(-3);
    if (snaps.length) {
      snaps.forEach((s, i) => {
        user.push(`## Page snapshot ${i + 1} of ${snaps.length}${s.context && s.context.pageType ? ` (${s.context.pageType}${s.context.objectApiName ? ', ' + s.context.objectApiName : ''})` : ''}`);
        user.push(formatSnapshot(s), '');
      });
    }
  }
  // SF-06 / SF-07 line editor snapshot.
  if (sections.snapshot && input.lineEditor && input.lineEditor.lines && input.lineEditor.lines.length) {
    user.push(formatLineEditor(input.lineEditor), '');
  }
  // SF-08 field metadata: rules derived in code (owner decision 23 chooses the fields).
  if (sections.metadata !== false && input.metadataBlocks && input.metadataBlocks.length) {
    user.push('## Field metadata (from sf sobject describe)');
    user.push('Use these rules: a required field gets a Negative case for the empty value; Boundary cases use the boundary values listed; picklist cases use only the values listed; calculated fields are checked, never edited.');
    for (const b of input.metadataBlocks) user.push(b);
    user.push('');
  }
  if (sections.packs && input.packs && input.packs.length) {
    user.push('## Focus areas (prompt packs)');
    for (const p of input.packs) user.push(`### ${p.name}`, String(p.text).slice(0, PROMPT_PACK_MAX));
    user.push('');
  }
  if (input.promptMode === 'custom' && input.customPrompt && input.customPrompt.trim()) {
    user.push('## Additional instructions from the team', input.customPrompt.trim().slice(0, CUSTOM_PROMPT_MAX), '');
  }
  // GEN-10 "Generate cases for uncovered criteria" and GEN-06 batch 2 onward: new cases only, no repeats.
  const avoid = (focus && focus.avoidTitles) || input.avoidTitles || [];
  if (avoid.length) {
    user.push('## Cases that already exist (do not repeat these)');
    for (const t of avoid.slice(0, AVOID_TITLES_MAX)) user.push(`- ${t}`);
    user.push('');
  }
  user.push(`Generate exactly ${count} test cases (${firstId} to ${lastId}) as one JSON object.`);

  return { system, builtInSystem, systemReplaced: !!override, user: user.join('\n'), distribution: dist, excludedEvents: excluded };
}
