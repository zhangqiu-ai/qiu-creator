import { defineConfig } from '@playwright/test';

/** QC-161 baseline and matrix screenshots only (not tests); the e2e suite is e2e/playwright.config.ts. */
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../tmp/playwright-baseline',
  workers: 1,
  use: { trace: 'retain-on-failure' },
});
