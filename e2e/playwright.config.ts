import { defineConfig } from '@playwright/test';
import { laneGrepInvert } from './v2-lane.js';

/*
 * QC-126: every test gets its own service, temp CREATORHUB_HOME, fake AI
 * servers on port 0 and hidden Electron profile (fixtures/desktop.ts), so
 * tests run in parallel, one file's tests across workers too. `pnpm test:e2e`
 * (e2e/run.mjs) picks the workers, runs both modes at once and gives each its
 * own output folder; a plain `playwright test` runs one worker unless
 * QC_E2E_WORKERS says otherwise. QC_E2E_V2_LANE=on is the v2 lane (QC-161):
 * the tests e2e/v2-lane.json lists are left out (see e2e/v2-lane.ts).
 */
const workers = Number(process.env['QC_E2E_WORKERS'] ?? '1');

export default defineConfig({
  testDir: './specs',
  outputDir: '../tmp/playwright',
  workers: Number.isInteger(workers) && workers > 0 ? workers : 1,
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  ...(process.env['QC_E2E_V2_LANE'] === 'on' ? { grepInvert: laneGrepInvert() } : {}),
  use: { trace: 'retain-on-failure' },
});
