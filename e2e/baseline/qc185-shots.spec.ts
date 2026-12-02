import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-185 evidence: 新建 in v1 (作品庫's menu, ⌘N) beside v2's 新建作品 (⌘N
 * from the sidebar, and the top bar's 「＋」), light and dark. Not part of the
 * suite: run with e2e/baseline/playwright.config.ts. QC185_SHOTS picks the folder.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC185_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc185', 'shots');

test('QC-185 shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const page = desktop.page;
  const menu = page.getByRole('menu', { name: '新建作品' });
  const shot = async (p: Page, name: string) => {
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await p.waitForTimeout(400);
    await p.screenshot({ path: path.join(OUT, `${name}.png`) });
    await p.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await goTo(page, '全部作品');
    await page.keyboard.press('Meta+n');
    await shot(page, `v1-new-${scheme}`);
  }
  await switchToV2(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await goTo(page, '全部作品');
    await page.keyboard.press('Meta+n');
    await shot(page, `v2-new-${scheme}`);
    await page
      .getByRole('banner', { name: '頂列' })
      .getByRole('button', { name: '新建作品' })
      .click();
    await shot(page, `v2-new-top-${scheme}`);
  }
});
