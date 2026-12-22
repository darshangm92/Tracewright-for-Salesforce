// EXP-02 Test management CSV profiles. Owner decision 43: "Xray Cloud (Test Case Importer)" first, named as such, with
// configurable columns and a mapping guide; built against published Xray Cloud requirements, not tenant-confirmed. No
// Server / Data Center claim. The other presets are marked "verify with your tool's import wizard" (A11). Owner
// decision 44: these are importer files (integration payloads), so they keep exact values: the EXP-01 writer's BOM,
// CRLF, quoting and escaping, without the SEC-06 spreadsheet prefix. Each file is labeled as import data, not
// spreadsheet-safe. Pure module.
import { toCsvText } from './csv.js';

export const PROFILES_MAX = 20;
export const PROFILE_COLUMNS_MAX = 40;
export const PROFILE_NAME_MAX = 60;
export const LAYOUTS = { rows: 'One row per step', cell: 'Steps in one cell' };

/** Where a column's value comes from. Step sources fill one row per step; in the "cell" layout they are joined. */
export const SOURCES = {
  id: 'Case ID',
  title: 'Title',
  module: 'Module',
  sfObject: 'Salesforce object',
  type: 'Type',
  priority: 'Priority',
  priorityNumber: 'Priority as a number (High 1, Medium 2, Low 3)',
  tags: 'Tags, comma-separated',
  labels: 'Tags as labels (spaces become _), comma-separated',
  tagsSemicolon: 'Tags, separated by "; "',
  acceptanceCriteria: 'Acceptance criteria',
  preconditions: 'Preconditions',
  dataSetup: 'Data setup',
  testData: 'Test data',
  expectedResult: 'Expected result',
  description: 'Description (preconditions, data setup, criteria, expected result)',
  automation: 'Automation candidate',
  reviewScore: 'Review score',
  stepsAll: 'All steps, numbered, in one cell',
  stepsExpectedAll: 'All step results, numbered, in one cell',
  stepNumber: 'Step number',
  stepAction: 'Step action',
  stepExpected: 'Step expected result',
  stepData: 'Test data (on the first step row)',
  fixed: 'Fixed text',
  empty: 'Empty',
};
const STEP_SOURCES = new Set(['stepNumber', 'stepAction', 'stepExpected', 'stepData']);

const col = (header, source, extra = {}) => ({ header, source, value: '', repeat: false, mapTo: '', ...extra });

/** EXP-02 presets. Read-only; "Duplicate to edit" makes a user profile. */
export const PRESETS = [
  {
    id: 'xray-cloud', name: 'Xray Cloud (Test Case Importer)', builtIn: true, tool: 'xray-cloud', layout: 'rows', stepsOnFirstRow: true,
    status: 'Built against published Xray Cloud requirements; not tenant-confirmed. Not for Xray Server / Data Center.',
    columns: [
      col('Issue ID', 'id', { repeat: true, mapTo: 'Issue Id (required: rows with the same value form one test)' }),
      col('Summary', 'title', { mapTo: 'Summary (required)' }),
      col('Test Type', 'fixed', { value: 'Manual', mapTo: 'Test Type (required; the value is Manual)' }),
      col('Priority', 'priority', { mapTo: 'Priority (the values must match your Jira priorities)' }),
      col('Labels', 'labels', { mapTo: 'Labels (Jira labels have no spaces; set the comma as the multi-value delimiter)' }),
      col('Description', 'description', { mapTo: 'Description' }),
      col('Action', 'stepAction', { mapTo: 'Action (manual test step)' }),
      col('Data', 'stepData', { mapTo: 'Data (manual test step)' }),
      col('Result', 'stepExpected', { mapTo: 'Expected Result (manual test step)' }),
    ],
  },
  {
    id: 'testrail', name: 'TestRail', builtIn: true, tool: 'testrail', layout: 'cell', status: 'Verify with your tool\'s import wizard (A11).',
    columns: [col('ID', 'id'), col('Title', 'title'), col('Section', 'module'), col('Type', 'type'), col('Priority', 'priority'), col('Preconditions', 'preconditions'), col('Steps', 'stepsAll'), col('Expected Result', 'stepsExpectedAll'), col('References', 'acceptanceCriteria')],
  },
  {
    // Owner decision 139: confirmed by a real Zephyr Scale Cloud import (all columns mapped by header, exact values kept).
    id: 'zephyr-scale', name: 'Zephyr Scale', builtIn: true, tool: 'zephyr-scale', layout: 'rows', stepsOnFirstRow: true,
    status: 'Confirmed with a Zephyr Scale Cloud import (Excel CSV). Not confirmed for Zephyr Scale Data Center; not for Zephyr Squad.',
    columns: [
      col('Name', 'title', { mapTo: 'Name (required; a row with an empty Name is a further step of the case above)' }),
      col('Objective', 'expectedResult', { mapTo: 'Objective' }),
      col('Precondition', 'preconditions', { mapTo: 'Precondition' }),
      col('Folder', 'module', { mapTo: 'Folder (a "/" path; missing folders are created)' }),
      col('Priority', 'priority', { mapTo: 'Priority (Medium becomes Normal unless your project has Medium)' }),
      col('Labels', 'labels', { mapTo: 'Labels (comma-separated)' }),
      col('Test Script (Step-by-Step) - Step', 'stepAction', { mapTo: 'Test Script (Step-by-Step) - Step' }),
      col('Test Script (Step-by-Step) - Test Data', 'stepData', { mapTo: 'Test Script (Step-by-Step) - Test Data' }),
      col('Test Script (Step-by-Step) - Expected Result', 'stepExpected', { mapTo: 'Test Script (Step-by-Step) - Expected Result' }),
    ],
  },
  {
    id: 'azure-devops', name: 'Azure DevOps', builtIn: true, tool: 'azure-devops', layout: 'rows', stepsOnFirstRow: false, status: 'Verify with your tool\'s import wizard (A11).',
    columns: [col('ID', 'empty'), col('Work Item Type', 'fixed', { value: 'Test Case' }), col('Title', 'title'), col('Test Step', 'stepNumber'), col('Step Action', 'stepAction'), col('Step Expected', 'stepExpected'), col('Priority', 'priorityNumber'), col('Tags', 'tagsSemicolon'), col('Area Path', 'empty')],
  },
];

/** EXP-02 All profiles: presets, then the user's. */
export function allProfiles(userProfiles) {
  return [...PRESETS, ...(Array.isArray(userProfiles) ? userProfiles : [])];
}

/** EXP-02 A user profile copied from any profile (presets keep their tool so the guide still applies). */
export function duplicateProfile(p, existingIds) {
  let n = 1;
  const base = `custom-${p.tool || 'csv'}`;
  while (existingIds.has(`${base}-${n}`)) n++;
  return { ...structuredClone(p), id: `${base}-${n}`, name: `${p.name} (copy)`.slice(0, PROFILE_NAME_MAX), builtIn: false, status: p.tool === 'xray-cloud' ? 'Edited copy of the Xray Cloud profile; not tenant-confirmed.' : 'Your profile; verify with your tool\'s import wizard.' };
}

/**
 * EXP-02 / owner decision 43 Check a profile. Errors block saving; warnings are shown (for Xray Cloud, the importer's
 * required mappings).
 */
export function validateProfile(p) {
  const errors = [];
  const warnings = [];
  if (!p || typeof p !== 'object') return { errors: ['Not a profile.'], warnings };
  if (!String(p.name || '').trim()) errors.push('Give the profile a name.');
  if (String(p.name || '').length > PROFILE_NAME_MAX) errors.push(`The name is longer than ${PROFILE_NAME_MAX} characters.`);
  if (!LAYOUTS[p.layout]) errors.push('Choose a layout.');
  const cols = Array.isArray(p.columns) ? p.columns : [];
  if (!cols.length) errors.push('Add at least one column.');
  if (cols.length > PROFILE_COLUMNS_MAX) errors.push(`At most ${PROFILE_COLUMNS_MAX} columns.`);
  const seen = new Set();
  cols.forEach((c, i) => {
    const h = String(c.header || '').trim();
    if (!h) errors.push(`Column ${i + 1} has no header.`);
    else if (seen.has(h.toLowerCase())) errors.push(`The header "${h}" is used twice.`);
    seen.add(h.toLowerCase());
    if (!SOURCES[c.source]) errors.push(`Column ${i + 1} has an unknown source.`);
  });
  if (p.layout === 'cell' && cols.some((c) => STEP_SOURCES.has(c.source))) warnings.push('Step columns in the "Steps in one cell" layout hold all steps, numbered.');
  if (p.layout === 'rows' && !cols.some((c) => c.repeat) && p.tool === 'xray-cloud') warnings.push('No column repeats on every step row, so the importer cannot group the rows of one test. Mark the Issue ID column "Repeat".');
  if (p.tool === 'xray-cloud') {
    for (const [h, why] of [['Issue ID', 'Issue Id'], ['Summary', 'Summary'], ['Test Type', 'Test Type']]) {
      if (!cols.some((c) => String(c.header).trim().toLowerCase() === h.toLowerCase())) warnings.push(`Xray Cloud's importer requires a mapping for ${why}; no "${h}" column.`);
    }
  }
  return { errors, warnings };
}

const numbered = (arr) => (arr || []).map((x, i) => `${i + 1}. ${x}`).join('\n');
const PRIORITY_NUMBER = { High: '1', Medium: '2', Low: '3' };

function caseValue(c, source, extra) {
  switch (source) {
    case 'id': return c.id;
    case 'title': return c.title;
    case 'module': return c.module;
    case 'sfObject': return c.sfObject;
    case 'type': return c.type;
    case 'priority': return c.priority;
    case 'priorityNumber': return PRIORITY_NUMBER[c.priority] || '';
    case 'tags': return (c.tags || []).join(', ');
    case 'labels': return (c.tags || []).map((t) => String(t).trim().replace(/\s+/g, '_')).filter(Boolean).join(',');
    case 'tagsSemicolon': return (c.tags || []).join('; ');
    case 'acceptanceCriteria': return (c.acceptanceCriteria || []).join(', ');
    case 'preconditions': return (c.preconditions || []).join('\n');
    case 'dataSetup': return (c.dataSetup || []).join('\n');
    case 'testData': return (c.testData || []).join('\n');
    case 'expectedResult': return c.expectedResult;
    case 'description': return [
      c.preconditions && c.preconditions.length ? `Preconditions:\n${c.preconditions.map((x) => `- ${x}`).join('\n')}` : '',
      c.dataSetup && c.dataSetup.length ? `Data setup:\n${c.dataSetup.map((x) => `- ${x}`).join('\n')}` : '',
      c.acceptanceCriteria && c.acceptanceCriteria.length ? `Acceptance criteria: ${c.acceptanceCriteria.join(', ')}` : '',
      c.expectedResult ? `Expected result: ${c.expectedResult}` : '',
    ].filter(Boolean).join('\n\n');
    case 'automation': return c.automationCandidate ? `${c.automationCandidate.value ? 'Yes' : 'No'}${c.automationCandidate.reason ? ` - ${c.automationCandidate.reason}` : ''}` : '';
    case 'reviewScore': return extra.scores && extra.scores[c.id] != null ? String(extra.scores[c.id]) : '';
    case 'stepsAll': return numbered((c.steps || []).map((s) => s.action));
    case 'stepsExpectedAll': return numbered((c.steps || []).map((s) => s.expected));
    default: return '';
  }
}

function stepValue(c, source, i) {
  const s = (c.steps || [])[i];
  if (!s) return '';
  if (source === 'stepNumber') return String(i + 1);
  if (source === 'stepAction') return s.action;
  if (source === 'stepExpected') return s.expected;
  if (source === 'stepData') return i === 0 ? (c.testData || []).join('\n') : '';
  return '';
}

/**
 * EXP-02 Cases to CSV with a profile.
 * @param {object[]} cases Appendix A.1 cases
 * @param {any} profile
 * @param {{scores?:Record<string, number>}} [extra]
 */
export function profileToCsv(cases, profile, extra = {}) {
  const cols = profile.columns;
  const header = cols.map((c) => c.header);
  const value = (c, col) => (col.source === 'fixed' ? col.value : col.source === 'empty' ? '' : caseValue(c, col.source, extra));
  const rows = [];
  for (const c of cases) {
    if (profile.layout === 'cell') {
      rows.push(cols.map((col) => (STEP_SOURCES.has(col.source) ? numbered((c.steps || []).map((_, i) => stepValue(c, col.source, i)).filter((x) => x !== '')) : value(c, col))));
      continue;
    }
    const steps = (c.steps || []).length;
    if (!profile.stepsOnFirstRow || !steps) {
      rows.push(cols.map((col) => (STEP_SOURCES.has(col.source) ? (col.source === 'stepData' ? (c.testData || []).join('\n') : '') : value(c, col))));
    }
    for (let i = 0; i < steps; i++) {
      const first = i === 0 && profile.stepsOnFirstRow;
      rows.push(cols.map((col) => {
        if (STEP_SOURCES.has(col.source)) return col.source === 'stepData' && !profile.stepsOnFirstRow ? '' : stepValue(c, col.source, i);
        return first || col.repeat ? value(c, col) : '';
      }));
    }
  }
  // Owner decision 44: import input keeps exact values (no spreadsheet prefix).
  return toCsvText(header, rows, { exact: true });
}

/** Owner decision 44 The label for an importer file: "Xray import data". */
export function importLabel(profile) {
  const tool = { 'xray-cloud': 'Xray', testrail: 'TestRail', 'zephyr-scale': 'Zephyr Scale', 'azure-devops': 'Azure DevOps' }[profile.tool] || profile.name;
  return `${tool} import data`;
}

/** Owner decision 44 The warning shown before an importer file downloads. */
export function importWarning(profile) {
  return `${importLabel(profile)}, not a spreadsheet-safe export: values are kept exactly, including cells that start with =, +, - or @. Import the file as downloaded. Opening and resaving it in a spreadsheet application may alter values or evaluate formula-like cells.`;
}

/** EXP-11 / owner decision 44 The artifact part of the file name says it is import data ("xray-cloud-import"). */
export function importArtifact(profile) {
  return `${profile.tool || 'csv'}-import`;
}

/**
 * EXP-02 / owner decision 43 The mapping guide that goes with an export: profile name and status, the layout, and what
 * each column maps to.
 */
export function mappingGuide(profile, o) {
  const lines = [
    `Tracewright export profile: ${profile.name}`,
    `Status: ${profile.status || 'Your profile; verify with your tool\'s import wizard.'}`,
    `File: ${o.file} (${o.count} test${o.count === 1 ? '' : 's'}, ${LAYOUTS[profile.layout].toLowerCase()}${profile.layout === 'rows' ? `; ${profile.columns.filter((c) => c.repeat).map((c) => c.header).join(', ') || 'no column'} repeats on every row` : ''}).`,
    `${importLabel(profile)}, not spreadsheet-safe (owner decision 44). Values are exact, including cells that start with = + - @. Import the file as downloaded; opening and resaving it in a spreadsheet application may alter values or evaluate formula-like cells.`,
    'Encoding UTF-8 with a byte order mark; comma delimiter; every cell quoted, inner quotes doubled; line breaks inside cells.',
    '',
    'Map these columns in the import wizard:',
    ...profile.columns.map((c) => `- ${c.header} -> ${c.mapTo || (c.source === 'fixed' ? `the field for "${c.value}"` : 'the field your project uses')} (from: ${SOURCES[c.source] || c.source}${c.source === 'fixed' ? ` "${c.value}"` : ''})`),
  ];
  if (profile.tool === 'xray-cloud') {
    lines.push('', 'Xray Cloud: Test Case Importer > CSV. Map Issue Id, Summary and Test Type (required). Rows with the same Issue Id become one test; the Action, Data and Result columns are its manual steps. Preconditions are in the Description; they do not create Precondition issues.',
      'Record the mapping that worked in docs/sandbox-validation.md (section I) so this profile can be marked tenant-confirmed.');
  }
  if (profile.tool === 'zephyr-scale') {
    // Owner decision 139: what the Zephyr Scale Cloud wizard did with this file.
    lines.push('', 'Zephyr Scale Cloud: Test Cases > More > Import from File > Excel CSV. With the headers unchanged, the wizard maps every column by itself. A row with an empty Name adds a step to the test case above it. Folder paths use "/" and missing folders are created. Labels are split on the comma; tick "Automatically create unmapped labels" to create new ones.',
      'Priority: Zephyr Scale\'s default list is High, Normal, Low, so the wizard maps Medium to Normal unless your project has a Medium priority. Check the Data Mapping step.');
  }
  return lines.join('\n') + '\n';
}
