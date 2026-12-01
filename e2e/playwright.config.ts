import { defineConfig } from '@playwright/test';

/*
 * QC-126: every test gets its own service, temp CREATORHUB_HOME, fake AI
 * servers on port 0 and hidden Electron profile (fixtures/desktop.ts), so
 * tests run in parallel, one file's tests across workers too. `pnpm test:e2e`
 * (e2e/run.mjs) picks the workers, runs both modes at once and gives each its
 * own output folder; a plain `playwright test` runs one worker unless
 * QC_E2E_WORKERS says otherwise.
 */
const workers = Number(process.env['QC_E2E_WORKERS'] ?? '1');

export default defineConfig({
  testDir: './specs',
  outputDir: '../tmp/playwright',
  workers: Number.isInteger(workers) && workers > 0 ? workers : 1,
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  use: { trace: 'retain-on-failure' },
});
