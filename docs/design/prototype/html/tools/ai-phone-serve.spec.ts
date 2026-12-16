import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { test } from '../../../../../e2e/fixtures/desktop.js';
import { seedAiWorks } from './ai-seed.js';

/*
 * QC-268: keeps the test service up (temp CREATORHUB_HOME, fake AI, the made-up works) so the app in a
 * simulator can be connected to it and shot by hand, for "the phone today" beside the prototype.
 * Writes where it is and a pairing code to AI_PHONE_INFO; ends when AI_PHONE_INFO + '.stop' appears.
 *
 * Run: AI_PHONE_INFO=<file> npx playwright test -c docs/design/prototype/html/tools/playwright.config.ts ai-phone-serve
 */
const info = process.env['AI_PHONE_INFO'] ?? '';

test('QC-268 serve the made-up works to a simulator', async ({ desktop }) => {
  test.skip(info === '', 'only by hand: set AI_PHONE_INFO');
  test.setTimeout(60 * 60_000);
  const works = await seedAiWorks(desktop);
  // A code lasts a few minutes: keep a fresh one in the file.
  for (let n = 0; !existsSync(`${info}.stop`); n += 1) {
    if (n % 120 === 0) {
      const { code } = await desktop.backend.client.devices.createPairCode();
      await writeFile(info, JSON.stringify({ url: desktop.backend.baseUrl, code, works }, null, 2));
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
});
