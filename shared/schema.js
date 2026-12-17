// LLM-07 Small in-house JSON schema validator and the Appendix A.1 test case schema. Pure module.
import { COVERAGE_TYPES, PRIORITIES } from './constants.js';

/**
 * LLM-07 Validate a value against a JSON-schema subset:
 * type (string|number|integer|boolean|object|array|null, or an array of types), enum, const,
 * required, properties, items, minItems, maxItems, minLength, maxLength, minimum, maximum, pattern.
 * @param {any} value
 * @param {object} schema
 * @param {string} [path]
 * @returns {string[]} error messages, empty when valid
 */
export function validate(value, schema, path = '$') {
  const errors = [];
  if (!schema) return errors;
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(value, t))) {
      errors.push(`${path}: expected ${types.join(' or ')}, got ${typeName(value)}`);
      return errors;
    }
  }
  if (schema.const !== undefined && value !== schema.const) errors.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: must be one of ${schema.enum.join(', ')}`);
  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) errors.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength != null && value.length > schema.maxLength) errors.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: does not match ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) errors.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) errors.push(`${path}: above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${path}: needs at least ${schema.minItems} item(s)`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${path}: at most ${schema.maxItems} item(s)`);
    if (schema.items) value.forEach((v, i) => errors.push(...validate(v, schema.items, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required || []) {
      if (!(k in value)) errors.push(`${path}.${k}: required`);
    }
    for (const [k, sub] of Object.entries(schema.properties || {})) {
      if (k in value) errors.push(...validate(value[k], sub, `${path}.${k}`));
    }
  }
  return errors;
}

function typeMatches(v, t) {
  switch (t) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return Number.isInteger(v);
    case 'boolean': return typeof v === 'boolean';
    case 'null': return v === null;
    case 'array': return Array.isArray(v);
    case 'object': return !!v && typeof v === 'object' && !Array.isArray(v);
    default: return false;
  }
}

function typeName(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

const str = { type: 'string' };
const strArr = { type: 'array', items: str };

/** Appendix A.1, one test case. */
export const TEST_CASE_SCHEMA = {
  type: 'object',
  required: ['id', 'title', 'type', 'priority', 'steps', 'expectedResult'],
  properties: {
    id: { type: 'string', pattern: '^TC-\\d{3,}$' },
    title: { type: 'string', minLength: 1 },
    module: str,
    sfObject: str,
    type: { type: 'string', enum: COVERAGE_TYPES },
    priority: { type: 'string', enum: PRIORITIES },
    tags: strArr,
    acceptanceCriteria: strArr,
    userContext: str,
    preconditions: strArr,
    dataSetup: strArr,
    testData: strArr,
    steps: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['step', 'action', 'expected'],
        properties: { step: { type: 'integer', minimum: 1 }, action: { type: 'string', minLength: 1 }, expected: str },
      },
    },
    expectedResult: { type: 'string', minLength: 1 },
    automationCandidate: {
      type: 'object',
      required: ['value'],
      properties: { value: { type: 'boolean' }, reason: str },
    },
  },
};

/** Appendix A.1, the whole response. */
export const TEST_SUITE_SCHEMA = {
  type: 'object',
  required: ['testCases'],
  properties: {
    summary: str,
    testCases: { type: 'array', items: { type: 'object' } },
  },
};

/** Appendix A.2, one output file. */
export const AUTOMATION_FILE_SCHEMA = {
  type: 'object',
  required: ['path', 'content'],
  properties: {
    path: { type: 'string', minLength: 1 },
    role: { type: 'string', enum: ['spec', 'page', 'data', 'setup'] },
    content: { type: 'string', minLength: 1 },
  },
};

/**
 * Appendix A.2, one structured locator (used by the AUTO-08 verifier in Phase 4). GRD-01: `steps` are the recorded
 * step numbers (as numbered in the prompt) the locator comes from; empty or absent means "not cited".
 */
export const AUTOMATION_LOCATOR_SCHEMA = {
  type: 'object',
  required: ['strategy', 'value'],
  properties: {
    id: str,
    intent: str,
    strategy: { type: 'string', enum: ['css', 'xpath', 'testid', 'role', 'label', 'placeholder', 'text'] },
    value: str,
    name: str,
    framePath: { type: 'array', items: { type: 'object', properties: { selector: str } } },
    shadowPath: { type: 'array', items: { type: 'object', properties: { host: str } } },
    usedIn: strArr,
    steps: { type: 'array', items: { type: 'integer', minimum: 1 } },
  },
};

/** Appendix A.2 (with `deviations[]`, owner decision 13), the whole response. */
export const AUTOMATION_SCHEMA = {
  type: 'object',
  required: ['files'],
  properties: {
    framework: { type: 'string', enum: ['playwright', 'selenium'] },
    language: { type: 'string', enum: ['TypeScript', 'JavaScript', 'Python', 'Java', 'C#'] },
    followsReference: { type: 'boolean' },
    files: { type: 'array', items: { type: 'object' } },
    locators: { type: 'array', items: { type: 'object' } },
    gaps: strArr,
    assumptions: strArr,
    deviations: strArr,
  },
};

/**
 * Decision 91 The same response with its locator entries left open: each entry is checked by itself against
 * AUTOMATION_LOCATOR_SCHEMA, so one malformed entry cannot refuse the files and the other locators. AUTOMATION_SCHEMA
 * still says whether the answer was valid as the model gave it.
 */
export const AUTOMATION_RESPONSE_SCHEMA = { ...AUTOMATION_SCHEMA, properties: { ...AUTOMATION_SCHEMA.properties, locators: { type: 'array' } } };

/** Appendix A.3 GEN-09 review, the whole response (scores are clamped in code, so numbers are accepted here). */
export const REVIEW_SCHEMA = {
  type: 'object',
  required: ['cases'],
  properties: {
    overallScore: { type: ['number', 'null'] },
    cases: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'scores'],
        properties: {
          id: str,
          scores: {
            type: 'object',
            required: ['clarity', 'atomicity', 'executability', 'expectedResult', 'grounding'],
            properties: { clarity: { type: 'number' }, atomicity: { type: 'number' }, executability: { type: 'number' }, expectedResult: { type: 'number' }, grounding: { type: 'number' } },
          },
          issues: strArr,
          suggestedFix: str,
        },
      },
    },
    duplicates: { type: 'array', items: { type: 'object', required: ['a', 'b'], properties: { a: str, b: str, reason: str } } },
    coverageGaps: { type: 'array', items: { type: 'object', required: ['area'], properties: { area: str, detail: str } } },
    requiredFieldsWithoutNegative: strArr,
  },
};

/** Appendix A.5 TOOL-02 / owner decision 41: the model drafts the interpretive fields only. */
const confirmable = { type: 'object', required: ['text', 'needsConfirmation'], properties: { text: str, needsConfirmation: { type: 'boolean' } } };
export const BUG_DRAFT_SCHEMA = {
  type: 'object',
  required: ['title', 'expected', 'actual', 'severity'],
  properties: {
    title: { type: 'string', minLength: 1 },
    expected: confirmable,
    actual: confirmable,
    severity: { type: 'object', required: ['value', 'reason'], properties: { value: { type: 'string', enum: ['Critical', 'Major', 'Minor', 'Trivial'] }, reason: str } },
  },
};

/** Appendix A.4 TOOL-01 / owner decision 40: logical records only; code writes every executable artifact. */
export const DATA_SETUP_SCHEMA = {
  type: 'object',
  required: ['records'],
  properties: {
    records: {
      type: 'array',
      items: {
        type: 'object',
        required: ['ref', 'sobject', 'fields'],
        properties: {
          ref: str,
          sobject: str,
          fields: { type: 'array', items: { type: 'object', required: ['name', 'value'], properties: { name: str, value: { type: ['string', 'number', 'boolean'] }, source: str } } },
          lookups: { type: 'array', items: { type: 'object', required: ['field', 'ref'], properties: { field: str, ref: str } } },
          cases: strArr,
        },
      },
    },
    todos: strArr,
    notes: strArr,
  },
};

/** GEN-09 the five rubric scores (Appendix B.3). */
export const REVIEW_CRITERIA = ['clarity', 'atomicity', 'executability', 'expectedResult', 'grounding'];

/**
 * AUTO-08 Fix with AI answer (not in Appendix A; plan section 1): a new structured locator and the exact code text
 * to replace.
 */
export const LOCATOR_FIX_SCHEMA = {
  type: 'object',
  required: ['locator', 'oldCode', 'newCode'],
  properties: {
    locator: AUTOMATION_LOCATOR_SCHEMA,
    oldCode: { type: 'string', minLength: 1 },
    newCode: { type: 'string', minLength: 1 },
    reason: str,
  },
};
