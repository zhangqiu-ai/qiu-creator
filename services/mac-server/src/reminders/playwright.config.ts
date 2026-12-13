import { defineConfig } from '@playwright/test';

// API-only suite; kept separate from both Vitest and the Electron fixture runner.
export default defineConfig({
  testMatch: 'reminders.pw.ts',
  workers: 1,
  use: { trace: 'retain-on-failure' },
});
