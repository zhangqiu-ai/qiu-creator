import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  workers: 1,
  outputDir: '../../tmp/playwright-m4-lab',
  use: { trace: 'retain-on-failure' },
});
