// TOOL-01 data setup prompt (owner decision 40: the model proposes logical records; code validates them and writes the
// tree files and Apex). Pure, golden-tested.
import { persona } from './persona.js';

/** Decision 78 (H): 2 since the shared persona (PRM-01). */
export const DATA_PROMPT_VERSION = 2;

const SYSTEM = [
  persona('datasetup'), // PRM-01
  'Rules:',
  '- Propose the smallest set of records the cases\' preconditions and data setup need. Usually the parent records the recording opened or chose (an Account for an Opportunity, for example). Records the tester creates in the recorded flow are what the test does: do not pre-create them unless a case needs them to exist already.',
  '- Only the objects listed under "Objects with metadata", and only their listed fields. Never Id, OwnerId, RecordTypeId or system fields.',
  '- Every required field of a record needs a value. If you cannot fill one from the inputs, leave the record out and add a TODO.',
  '- Every value must come from the inputs: a recorded value, a case\'s test data or data setup, a context value, or a boundary value listed with the field. Say where in "source" ("step 4", "TC-002 test data", "boundary", "context"). Never invent names, numbers or dates.',
  '- Picklist values: only the listed values. Dates: YYYY-MM-DD. Numbers without currency signs or thousands separators.',
  '- Values written like <EMAIL_1> are placeholders for masked values: copy them exactly.',
  '- Relationships: a lookup field goes in "lookups" with the "ref" of another proposed record, never as a field value.',
  '- Do not add run suffixes or unique markers; the tool adds them.',
  '- "cases": the ids of the cases each record supports.',
  '- Anything a tester must still prepare by hand (record types, users, permissions, settings) goes in "todos".',
  'Output: exactly one JSON object, no prose and no code fences:',
  '{"records": [{"ref": "Account1", "sobject": "Account", "fields": [{"name": "Name", "value": "string", "source": "string"}], "lookups": [{"field": "AccountId", "ref": "Account1"}], "cases": ["TC-001"]}], "todos": ["string"], "notes": ["string"]}',
].join('\n');

/**
 * TOOL-01 Build the messages. The inputs are already masked by the caller (SEC-02).
 * @param {{objectBlocks:string[], steps:string, cases:any[], context:any}} input
 */
export function buildDataSetupPrompt(input) {
  const c = input.context || {};
  const user = [
    '## Salesforce context',
    `- Org type: ${c.orgType || 'unknown'}`,
    c.objectApiName ? `- Object: ${c.objectApiName}` : null,
    c.recordName ? `- Record name: ${c.recordName}` : null,
    c.product ? `- Product: ${c.product}` : null,
    '',
    '## Objects with metadata (the only objects and fields you may use)',
    ...(input.objectBlocks.length ? input.objectBlocks : ['None.']),
    '',
    '## Recorded steps',
    input.steps || 'No steps recorded.',
    '',
    '## Test cases',
    ...(input.cases.length ? input.cases.map((tc) => [
      `### ${tc.id}: ${tc.title}`,
      tc.preconditions && tc.preconditions.length ? `Preconditions: ${tc.preconditions.join('; ')}` : null,
      tc.dataSetup && tc.dataSetup.length ? `Data setup: ${tc.dataSetup.join('; ')}` : null,
      tc.testData && tc.testData.length ? `Test data: ${tc.testData.map((d) => (typeof d === 'string' ? d : `${d.field}: ${d.value}`)).join('; ')}` : null,
    ].filter(Boolean).join('\n')) : ['No test cases yet: plan the data the recorded flow needs.']),
    '',
    'Propose the records as the JSON object described.',
  ].filter((l) => l !== null).join('\n');
  return { system: SYSTEM, user, version: DATA_PROMPT_VERSION };
}
