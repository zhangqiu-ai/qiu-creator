import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: 'prototype.spec.mjs',
  workers: 1,
  outputDir: '../../../../../tmp/m4-prototype',
  use: { channel: 'chrome', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
