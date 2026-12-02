import { defineConfig } from '@playwright/test';
import { laneGrepInvert } from './v1-lane.js';

/*
 * QC-126: every test gets its own service, temp CREATORHUB_HOME, fake AI
 * servers on port 0 and hidden Electron profile (fixtures/desktop.ts), so
 * tests run in parallel, one file's tests across workers too. `pnpm test:e2e`
 * (e2e/run.mjs) picks the workers, runs both modes at once and gives each its
 * own output folder; a plain `playwright test` runs one worker unless
 * QC_E2E_WORKERS says otherwise. QC_E2E_LANE=v2 (the normal and motion
 * lanes) or v1 (the v1 fallback lane) leaves out what e2e/v1-lane.json lists
 * for that shell (QC-161 M7, see e2e/v1-lane.ts).
 */
const workers = Number(process.env['QC_E2E_WORKERS'] ?? '1');
const lane = process.env['QC_E2E_LANE'];

export default defineConfig({
  testDir: './specs',
  outputDir: '../tmp/playwright',
  workers: Number.isInteger(workers) && workers > 0 ? workers : 1,
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  ...(lane === 'v1' || lane === 'v2' ? { grepInvert: laneGrepInvert(lane) } : {}),
  use: { trace: 'retain-on-failure' },
});
