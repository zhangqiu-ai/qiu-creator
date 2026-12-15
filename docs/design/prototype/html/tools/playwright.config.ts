import { defineConfig } from '@playwright/test';

/*
 * QC-212: runs only the prototype's app captures (app-capture and relay-capture) on the built apps/mac,
 * through the e2e desktop fixture (hidden window, temp CREATORHUB_HOME, fake AI).
 */
export default defineConfig({
  testDir: '.',
  testMatch: ['app-capture.spec.ts', 'relay-capture.spec.ts'],
  outputDir: '../../../../../tmp/playwright-qc212',
  workers: 1,
  use: { trace: 'off' },
});
