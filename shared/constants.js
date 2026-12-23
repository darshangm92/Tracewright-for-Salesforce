// Product-wide constants. APP_NAME lives only here (spec: "Keep it in one place").

export const APP_NAME = 'Tracewright for Salesforce';
export const APP_SLUG = 'tracewright';

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

/** LLM-02 default model list (verify, section 16 A9). */
export const DEFAULT_MODELS = [
  { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (best quality)', reasoning: true, images: false },
  { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (faster, cheaper)', reasoning: true, images: false },
  { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B', reasoning: false, images: false },
];
export const DEFAULT_MODEL = 'openai/gpt-oss-120b';

/** LLM-02 refresh filter: ids matching any of these are not chat models. */
export const NON_CHAT_MODEL_PATTERNS = [
  'whisper', 'tts', 'guard', 'safeguard', 'compound', 'distil', 'orpheus', 'playai', 'allam',
];

/**
 * LLM-03 starting output caps (editable in Settings). Pattern is matched against the model id. LLM-13 / decision 65:
 * one row per added provider (starting values to verify, SPEC A21; a model with a lower limit is refused by its
 * provider with a message, and the row can be lowered).
 */
export const DEFAULT_OUTPUT_CAPS = [
  { pattern: '^openai/gpt-oss-', cap: 65536 },
  { pattern: '^qwen/', cap: 16384 },
  { pattern: '^anthropic:', cap: 32000 },
  { pattern: '^openai:', cap: 32768 },
  { pattern: '^google:', cap: 32768 },
  { pattern: '^openrouter:', cap: 16384 },
  { pattern: '.*', cap: 8192 },
];

/** LLM-09 / decision 102 starting prices in USD per 1M tokens (console.groq.com/docs/models, read 2026-12-16). */
export const DEFAULT_PRICING = [
  { model: 'openai/gpt-oss-120b', input: 0.33, output: 0.71, verified: false },
  { model: 'openai/gpt-oss-20b', input: 0.17, output: 0.36, verified: false },
  { model: 'qwen/qwen3.8-27b', input: 0.8, output: 4.0, verified: false },
];

/** GEN-02 options. */
export const LANGUAGES = [
  'US English', 'UK English', 'Spanish', 'French', 'German', 'Portuguese (Brazil)', 'Hindi', 'Japanese',
];
export const COVERAGE_TYPES = [
  'Functional', 'Negative', 'Boundary', 'Edge Case', 'UI', 'Accessibility', 'Security', 'Usability',
  'Permissions & Sharing', 'Pricing & Calculation', 'Data Integrity', 'Integration',
];
export const DEFAULT_COVERAGE = ['Functional', 'Negative', 'Boundary'];
export const PRIORITIES = ['High', 'Medium', 'Low'];
export const DETAIL_LEVELS = ['concise', 'standard', 'detailed'];
export const MAX_CASES_MIN = 5;
export const MAX_CASES_MAX = 50;
export const MAX_CASES_DEFAULT = 15;
export const CUSTOM_PROMPT_MAX = 6000;
/** Owner decision 9: Advanced mode replaces the whole system prompt. */
export const ADVANCED_PROMPT_MAX = 12000;
export const PROMPT_MODES = ['default', 'custom', 'advanced'];
export const PROMPT_PACK_MAX = 1500;
/** GEN-06 batch size bounds (plan assumption 3). */
export const BATCH_SIZE_MIN = 5;
export const BATCH_SIZE_MAX = 25;
export const BATCH_SIZE_DEFAULT = 10;
/** GEN-06 / GEN-10 at most this many earlier titles are sent ("do not repeat these"). */
export const AVOID_TITLES_MAX = 60;
/** GEN-13 run history size. */
export const HISTORY_MAX = 20;
/** GEN-08 "what to change" note limit. */
export const CHANGE_NOTE_MAX = 2000;
/** GEN-09 expected review output per case (estimate only). */
export const REVIEW_TOKENS_BASE = 600;
export const REVIEW_TOKENS_PER_CASE = 180;
/** AUTO-08 Fix with AI expected output, and the area snapshot cap (assumption 10, NFR-02). */
export const FIX_TOKENS = 700;
export const AREA_ELEMENTS_MAX = 25;

/** REC-11 limits, NFR-02 prompt size limits. */
export const MAX_EVENTS = 500;
export const MAX_EVENTS_FOR_GENERATION = 300;
export const MAX_FIELDS = 120;
export const MAX_LINKS = 40;
export const MAX_BUTTONS = 60;
export const MAX_TEXT = 80;

/** LLM-05 timeout bounds in seconds (CON-06). */
export const TIMEOUT_DEFAULT_S = 120;
export const TIMEOUT_MIN_S = 10;
export const TIMEOUT_MAX_S = 280;

/** Section 3.2: the panel pings the worker every 20 s while a job runs. */
export const JOB_PING_MS = 20000;

/**
 * AUTO-01 frameworks and languages. The first language is the default. `conventions` is the default style used when
 * no reference script is given (AUTO-02); no fixed sleeps anywhere, and Selenium uses Selenium Manager (no driver paths).
 */
export const FRAMEWORKS = {
  playwright: {
    label: 'Playwright',
    languages: ['TypeScript', 'JavaScript', 'Python', 'Java', 'C#'],
    conventions: {
      TypeScript: "@playwright/test in TypeScript: import { test, expect } from '@playwright/test'; one test.describe per file and one test() per case; web-first assertions with await expect(locator); every action awaited.",
      JavaScript: "@playwright/test in JavaScript with require: const { test, expect } = require('@playwright/test'); one test.describe per file and one test() per case; web-first assertions with await expect(locator); every action awaited.",
      Python: 'pytest-playwright: test functions named test_<case> that take the `page` fixture; from playwright.sync_api import Page, expect; web-first assertions with expect(locator); sync API.',
      Java: 'Playwright for Java with JUnit 5: one test class; Playwright and Browser created in @BeforeAll, a new BrowserContext and Page in @BeforeEach, closed in @AfterEach and @AfterAll; assertions with PlaywrightAssertions.assertThat (static import); one @Test method per case with @DisplayName holding the case ID and title.',
      'C#': 'Microsoft.Playwright.NUnit: a [TestFixture] class that inherits PageTest, with [Parallelizable(ParallelScope.Self)]; one async [Test] method per case with the case ID in its Description; web-first assertions with await Expect(locator); every action awaited.',
    },
  },
  selenium: {
    label: 'Selenium',
    languages: ['Java', 'Python', 'JavaScript', 'C#'],
    conventions: {
      Java: 'Selenium 4 with JUnit 5: a ChromeDriver created in @BeforeEach (Selenium Manager finds the driver: no driver paths) and quit in @AfterEach; one WebDriverWait of 20 seconds used for every lookup; no implicit waits; JUnit Assertions; one @Test method per case with @DisplayName holding the case ID and title.',
      Python: 'pytest with Selenium 4: a `driver` fixture that yields webdriver.Chrome() (Selenium Manager: no driver paths) and quits it; WebDriverWait(driver, 20) for every wait; no implicit waits; plain assert; test functions named test_<case>.',
      JavaScript: "selenium-webdriver with Mocha: const { Builder, By, until } = require('selenium-webdriver'); one describe per file and one it() per case; the driver built in before() with new Builder().forBrowser('chrome').build() (Selenium Manager: no driver paths) and quit in after(); driver.wait(..., 20000) for every wait; no implicit waits; assertions with node:assert/strict.",
      'C#': 'NUnit with Selenium 4: a [TestFixture] class; a ChromeDriver created in [SetUp] (Selenium Manager: no driver paths) and quit in [TearDown]; one WebDriverWait of 20 seconds (OpenQA.Selenium.Support.UI) for every lookup; no implicit waits; Assert.That; one [Test] method per case with the case ID in its Description.',
    },
  },
};

/** AUTO-07 / AUTO-10 per language: comment syntax for TODOs, file extension, Markdown fence tag. */
export const LANGUAGE_INFO = {
  TypeScript: { comment: '//', ext: 'ts', fence: 'typescript' },
  JavaScript: { comment: '//', ext: 'js', fence: 'javascript' },
  Python: { comment: '#', ext: 'py', fence: 'python' },
  Java: { comment: '//', ext: 'java', fence: 'java' },
  'C#': { comment: '//', ext: 'cs', fence: 'csharp' },
};

/** AUTO-02 reference script limit and accepted file types. */
export const REFERENCE_MAX = 30000;
export const REFERENCE_FILE_TYPES = ['.ts', '.js', '.py', '.java', '.cs', '.txt'];
/** AUTO-05 login strategies: the reference's own auth, env-var credentials, or a frontdoor URL (MFA). */
export const LOGIN_STRATEGIES = ['reference', 'credentials', 'frontdoor'];
/** AUTO-09 warn above this many selected cases. */
export const AUTOMATION_WARN_CASES = 5;
/** LLM-08 expected output for automation: a base for imports and helpers plus a share per case. */
export const AUTOMATION_TOKENS_BASE = 1500;
export const AUTOMATION_TOKENS_PER_CASE = 1200;
/** Owner decision 16: values in generated scripts. */
export const VALUE_MODES = ['masked', 'original'];

/** Content script files in load order. Must match manifest.json content_scripts (checked by a unit test). */
export const CONTENT_FILES = ['shared/sf-config.js', 'shared/sf-url.js', 'shared/masking.js', 'content/locators.js', 'content/observe.js', 'content/assert-ui.js', 'content/interactions.js', 'content/accname.js', 'content/verifier.js', 'content/content.js'];

export const STORAGE_KEYS = {
  settings: 'settings',
  recording: 'recording',
  recordingUndo: 'recordingUndo',
  results: 'results',
  resultsUndo: 'resultsUndo',
  automation: 'automation',
  job: 'job',
  models: 'modelCache',
  // LLM-10 the local model list ({url, models, fetchedAt}), read from the local URL in Settings.
  localModels: 'localModelCache',
  capabilities: 'capabilityCache',
  usage: 'usageTotals',
  groqKey: 'groqKey',
  /** SEC-01 the encrypted remembered key (the decrypted copy lives in session storage under groqKey). */
  groqKeyEnc: 'groqKeyEnc',
  // LLM-13 / decision 65: the other providers' model lists ({[provider]: {models, fetchedAt}}). Their keys use
  // keyStorageNames(provider) from shared/providers.js.
  providerModels: 'providerModelCache',
  panel: 'panelState',
  // TOOL-02, TOOL-01, TOOL-03: the latest output of each tool.
  bugReport: 'bugReport',
  dataSetup: 'dataSetup',
  comparison: 'comparison',
  // Owner decision 45: the audit log of data setup generations (executable or refused, and why).
  dataSetupLog: 'dataSetupLog',
  // UX-04 / owner decision 62: {version, rejected} for the key pill; no key material.
  keyState: 'keyState',
  // UX-02 / owner decision 60: durable getting-started milestones, apart from recording and run state.
  milestones: 'milestones',
};

/** REC-01, REC-05, REC-06, REC-07, REC-13, REC-14 event types a recording may hold. */
export const EVENT_TYPES = [
  'navigate', 'click', 'change', 'select', 'check', 'submit', 'keydown', 'assert', 'observe',
  'dblclick', 'hover', 'drag', 'upload', 'pickDate', 'gridEdit', 'note',
  // REC-10 page and network errors; REC-12 tab switches.
  'consoleError', 'netError', 'switchTab', 'closeTab',
];
/** REC-06 / REC-10 automatic steps: never a user action, never the "last change" for REC-01 merging. */
export const AUTO_EVENT_TYPES = ['observe', 'consoleError', 'netError'];

/** REC-08 recordings library and recording files (EXP-10). */
export const RECORDING_FORMAT = 'tracewright-recording';
export const RECORDING_FORMAT_VERSION = 1;
export const RECORDING_IMPORT_MAX = 10 * 1024 * 1024; // plan assumption 19
export const RECORDING_NAME_MAX = 120;
export const RECORDING_TAGS_MAX = 10;
/** SF-10 running user context, per field. */
export const RUNNING_USER_MAX = 500;
