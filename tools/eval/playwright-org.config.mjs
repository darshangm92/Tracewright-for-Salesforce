// Owner decision 117: capture of the journeys on the org fixtures (tests/eval/cases-org), apart from the baseline capture.
// Run with `npm run eval:capture:org`, then review the diff of tests/eval/cases-org before committing it.
import { defineConfig } from '@playwright/test';
import base from './playwright.config.mjs';

export default defineConfig({ ...base, testMatch: /capture-org\.spec\.mjs$/, outputDir: '../../test-results/eval-capture-org' });
