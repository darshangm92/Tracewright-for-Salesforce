// EVAL-01 benchmark capture (tests/eval/cases). Not part of `npm run e2e`: run with `npm run eval:capture`, then review
// the diff of tests/eval/cases before committing it.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /capture\.spec\.mjs$/,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results/eval-capture',
});
