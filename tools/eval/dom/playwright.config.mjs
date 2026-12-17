// Owner decision 108: the live locator benchmark. Not part of `npm run e2e`; started by `npm run eval:dom`.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /(?:selfcheck|verify)\.spec\.mjs$/,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../../test-results/eval-dom',
});
