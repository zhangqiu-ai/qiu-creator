import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { startScreencast } from '../fixtures/screencast.js';
import { sideToggle, stagePill, stages } from '../fixtures/side.js';

/*
 * QC-191 evidence: the stage pill recorded at normal speed, with full motion and with Reduce
 * Motion: hover open and close, a stage picked, ⌥⌘2 (open 900 ms), the keyboard, the sidebar
 * toggle. Not part of the suite:
 *
 *   QC_SHELL=v2 QC_E2E_MOTION=on QC191_VIDEO=<dir> pnpm exec playwright test \
 *     --config=e2e/baseline/playwright.config.ts qc191-record
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC191_VIDEO'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc191', 'video');

const TITLES = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];

const pause = (page: Page, ms = 700) => page.waitForTimeout(ms);

async function run(page: Page): Promise<void> {
  const box = await stagePill(page).boundingBox();
  if (box === null) throw new Error('no pill');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  // Passing over it on the way to a tab: no opening.
  await page.mouse.move(x - 200, y);
  await page.mouse.move(x + 200, y, { steps: 6 });
  await pause(page);
  await page.mouse.move(x, y, { steps: 8 });
  await pause(page, 900);
  await stages(page).getByRole('radio', { name: '適配' }).click();
  await pause(page);
  await stages(page).getByRole('radio', { name: '發布' }).click();
  await pause(page);
  await page.mouse.move(x, 500, { steps: 8 });
  await pause(page, 1000);
  await page.locator('.tab-pane:not([hidden]) .v2-status').click();
  await page.keyboard.press('Alt+Meta+Digit1');
  await pause(page, 1400);
  await page.keyboard.press('Alt+Meta+Digit2');
  await pause(page, 1400);
  await page.locator('.v2-top__new button').focus();
  await page.keyboard.press('Tab');
  await pause(page);
  await page.keyboard.press('ArrowLeft');
  await pause(page);
  await page.keyboard.press('Escape');
  await pause(page);
  await sideToggle(page).click();
  await pause(page);
  await sideToggle(page).click();
  await pause(page);
}

test('QC-191 recordings', async ({ desktop }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  for (const title of TITLES)
    await backend.client.works.create({
      title,
      markdown: `# ${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
      source: 'mac-app',
    });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  for (const title of TITLES) {
    await goTo(page, '全部作品');
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(stagePill(page)).toBeVisible();
  }
  for (const motion of ['full', 'reduced'] as const) {
    await page.emulateMedia({ reducedMotion: motion === 'full' ? 'no-preference' : 'reduce' });
    await page.mouse.move(700, 600);
    await pause(page);
    const stop = await startScreencast(page, OUT, `stage-pill-${motion}`);
    await run(page);
    test.info().annotations.push({ type: 'video', description: await stop() });
  }
});
