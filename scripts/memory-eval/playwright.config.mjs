import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'engine.spec.mjs',
  workers: 1,
  reporter: 'line',
  // Two isolated PostgreSQL + API startups and shutdowns in the real local lane.
  timeout: 180000,
});
