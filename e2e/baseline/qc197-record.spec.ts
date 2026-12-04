import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { startScreencast } from '../fixtures/screencast.js';
import { stageFan, stages } from '../fixtures/side.js';

/*
 * QC-197 evidence: the stage fan recorded at normal speed, with full motion and with Reduce
 * Motion, in the order of the prototype's videos: hover open, 適配 picked, out and closed; the
 * keyboard (focus, →, Enter, ←←, Esc); ⌥⌘1; a change of mind half way; off the work page and
 * back (the tabs fold into the button and unfold). Not part of the suite:
 *
 *   QC_SHELL=v2 QC_E2E_MOTION=on QC197_VIDEO=<dir> pnpm exec playwright test \
 *     --config=e2e/baseline/playwright.config.ts qc197-record
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC197_VIDEO'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc197', 'video');

const TITLES = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];
const BODY = Array.from(
  { length: 12 },
  () => '今年春天，我在六平米的阳台上种了四棵番茄。三月中旬播种，第七天出芽，第二十天移进大盆。',
).join('\n\n');

const pause = (page: Page, ms = 700) => page.waitForTimeout(ms);

async function run(page: Page): Promise<void> {
  const box = await stageFan(page).boundingBox();
  if (box === null) throw new Error('no fan');
  const x = box.x + 24;
  const y = box.y + box.height - 24;
  await page.mouse.move(x + 400, y - 200);
  await page.mouse.move(x, y, { steps: 10 });
  await pause(page, 900);
  await stages(page).getByRole('radio', { name: '適配' }).locator('.v2-fan__label').click();
  await pause(page);
  await page.mouse.move(x + 500, y - 300, { steps: 10 });
  await pause(page, 1000);
  // The keyboard.
  await stages(page).getByRole('radio', { name: '適配' }).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await pause(page);
  await page.keyboard.press('ArrowRight');
  await pause(page);
  await page.keyboard.press('Enter');
  await pause(page);
  await page.keyboard.press('ArrowLeft');
  await pause(page, 400);
  await page.keyboard.press('ArrowLeft');
  await pause(page, 400);
  await page.keyboard.press('Enter');
  await pause(page);
  await page.keyboard.press('Escape');
  await pause(page);
  await page.locator('.tab-pane:not([hidden]) .v2-status').click();
  await page.keyboard.press('Alt+Meta+Digit1');
  await pause(page, 1500);
  // A change of mind: in, out half way, back in.
  await page.mouse.move(x, y, { steps: 6 });
  await pause(page, 200);
  await page.mouse.move(x + 400, y - 200, { steps: 4 });
  await pause(page, 150);
  await page.mouse.move(x, y, { steps: 4 });
  await pause(page, 900);
  await page.mouse.move(x + 500, y - 300, { steps: 8 });
  await pause(page, 900);
  // Off the work page and back.
  await goTo(page, '全部作品');
  await pause(page, 1000);
  await page.locator('.v2-top__open-btn').click();
  await pause(page, 900);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+Digit1');
  await pause(page, 1200);
}

test('QC-197 recordings', async ({ desktop }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  for (const title of TITLES)
    await backend.client.works.create({
      title,
      markdown: `# ${title}\n\n${BODY}\n`,
      source: 'mac-app',
    });
  await page.setViewportSize({ width: 1440, height: 820 });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  for (const title of TITLES) {
    await goTo(page, '全部作品');
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(stageFan(page)).toBeVisible();
  }
  await page.keyboard.press('Meta+Digit1');
  for (const motion of ['normal', 'reduced'] as const) {
    await page.emulateMedia({ reducedMotion: motion === 'normal' ? 'no-preference' : 'reduce' });
    await page.mouse.move(900, 300);
    await pause(page);
    const stop = await startScreencast(page, OUT, `app-fan-${motion}`);
    await run(page);
    test.info().annotations.push({ type: 'video', description: await stop() });
  }
});
