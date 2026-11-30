import { defineConfig } from '@playwright/test';

/** QC-161 M0 baseline screenshots only; the e2e suite is e2e/playwright.config.ts. */
export default defineConfig({
  testDir: '.',
  testMatch: 'qc161-m0.spec.ts',
  outputDir: '../../tmp/playwright-baseline',
  workers: 1,
  use: { trace: 'retain-on-failure' },
});
