import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-189 evidence: the v2 sidebar's 搜尋 ⌘K at rest, hovered, with keyboard focus, with the
 * palette open, and in the rail, light and dark. Not part of the suite:
 *
 *   QC_SHELL=v2 QC189_SHOTS=<dir> pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc189-shots
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC189_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc189', 'after');

const search = (page: Page) => page.locator('.v2-sb__search');

async function shot(page: Page, name: string, width: number, height: number): Promise<void> {
  await page.waitForTimeout(400);
  await page.screenshot({
    path: path.join(OUT, `${name}.png`),
    clip: { x: 0, y: 0, width, height },
  });
}

async function states(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  const side = page.locator('.v2-frame__side');
  await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).toBe(208);
  await page.mouse.move(700, 600);
  await shot(page, `${scheme}-rest`, 260, 200);
  await search(page).hover();
  await shot(page, `${scheme}-hover`, 260, 200);
  await page.mouse.move(700, 600);
  await page.keyboard.press('Shift');
  await search(page).focus();
  await shot(page, `${scheme}-focus`, 260, 200);
  await search(page).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.mouse.move(700, 600);
  await shot(page, `${scheme}-open`, 760, 320);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .locator('main')
    .first()
    .click({ position: { x: 5, y: 5 } });

  await page.keyboard.press('Control+Meta+s');
  await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).toBe(52);
  await page.mouse.move(700, 600);
  await shot(page, `${scheme}-rail`, 120, 200);
  await search(page).hover();
  await shot(page, `${scheme}-rail-hover`, 120, 200);
  await page.mouse.move(700, 600);
  await page.keyboard.press('Control+Meta+s');
}

test('QC-189 shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  await expect(search(page)).toBeVisible();
  await states(page, 'light');
  await states(page, 'dark');
});
