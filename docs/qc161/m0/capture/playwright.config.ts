import { defineConfig } from '@playwright/test';

/** QC-161 M0 baseline screenshots only; the e2e suite is e2e/playwright.config.ts. */
export default defineConfig({
  testDir: '.',
  testMatch: 'baseline.spec.ts',
  outputDir: '../../../../tmp/playwright-qc161',
  workers: 1,
  use: { trace: 'retain-on-failure' },
});
