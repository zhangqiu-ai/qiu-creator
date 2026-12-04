import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

/*
 * QC-194 evidence: the window's top left, the sidebar as the rail and open, light and dark,
 * on the library and on a work. Run once before the change and once after into two folders:
 *
 *   QC_SHELL=v2 QC194_SHOTS=<dir> pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc194-shots
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC194_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc194', 'after');

async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(900, 600);
  await page.waitForTimeout(500);
  await page.screenshot({
    path: path.join(OUT, `${name}.png`),
    clip: { x: 0, y: 0, width: 720, height: 200 },
  });
}

test('QC-194 shots', async ({ desktop }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  const title = '阳台种番茄的第一个夏天';
  await backend.client.works.create({
    title,
    markdown: `# ${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(page.locator('.tab-pane:not([hidden]) .v2-modebar')).toBeVisible();
  await goTo(page, '全部作品');
  const rail = page.locator('.v2-frame');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const state of ['open', 'rail'] as const) {
      if ((state === 'rail') !== ((await rail.getAttribute('data-rail')) !== null))
        await page.keyboard.press('Control+Meta+s');
      if (state === 'rail') await expect(rail).toHaveAttribute('data-rail', '');
      else await expect(rail).not.toHaveAttribute('data-rail', '');
      await page.waitForTimeout(600);
      await goTo(page, '全部作品');
      await shot(page, `${scheme}-${state}-作品庫`);
      await page.locator('.v2-top .tab').first().click();
      await shot(page, `${scheme}-${state}-作品`);
    }
  }
});
