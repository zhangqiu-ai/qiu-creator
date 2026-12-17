import { defineConfig } from '@playwright/test';

/*
 * QC-212: runs only the prototype's app captures (app-, relay- and ai-capture) on the built apps/mac,
 * through the e2e desktop fixture (hidden window, temp CREATORHUB_HOME, fake AI).
 */
export default defineConfig({
  testDir: '.',
  testMatch: [
    'app-capture.spec.ts',
    'relay-capture.spec.ts',
    'ai-capture.spec.ts',
    'ai-phone-serve.spec.ts',
    'memory-capture.spec.ts',
  ],
  outputDir: '../../../../../tmp/playwright-qc212',
  workers: 1,
  use: { trace: 'off' },
});
