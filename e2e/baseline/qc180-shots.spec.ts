import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { setLanguage } from '../fixtures/layout-stress.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-180 evidence: the one-column sidebar (open, rail, dark, 760), the one
 * search with results in each language, and the quiet search field at rest,
 * on hover and focused, light and dark. Not part of the suite: run with
 * e2e/baseline/playwright.config.ts. QC180_SHOTS picks the folder.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC180_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc180', 'shots');

async function seed(desktop: Parameters<typeof setLanguage>[0]): Promise<void> {
  const c = desktop.backend.client;
  const p = await c.projects.create({ name: '阳台种菜与城市小空间园艺实验记录', color: 3 });
  await c.projects.create({ name: '京都散步', color: 5 });
  for (const [title, md] of [
    ['阳台种番茄的第一个夏天', '今年春天，我在六平米的阳台上种了四棵番茄。'],
    ['京都红叶季五日散步路线', '第一天从岚山开始，番茄拉面当午饭。'],
    ['手冲咖啡入门：五个变量', '粉水比、水温、研磨。'],
  ] as const)
    await c.works.create({ title, markdown: md, source: 'mac-app', project_ids: [p.id] });
  await c.assets.upload({ data: await pngBytes(400, 300, '#9E4428'), filename: '番茄苗.png' });
}

test('QC-180 shots', async ({ desktop }) => {
  test.setTimeout(600_000);
  mkdirSync(OUT, { recursive: true });
  const shot = async (page: Page, name: string) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  };
  let page = desktop.page;
  await seed(desktop);
  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  await switchToV2(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await goTo(page, '全部作品');
    await page.mouse.move(700, 700);
    await shot(page, `sidebar-${scheme}-1440`);
    // The search field: at rest, hovered, focused.
    const field = page.locator('.page__header .search').first();
    await page.mouse.move(700, 700);
    await field.screenshot({ path: path.join(OUT, `search-rest-${scheme}.png`) });
    await field.hover();
    await page.waitForTimeout(250);
    await field.screenshot({ path: path.join(OUT, `search-hover-${scheme}.png`) });
    await page.keyboard.press('Meta+f');
    await page.mouse.move(700, 700);
    await page.waitForTimeout(250);
    await field.screenshot({ path: path.join(OUT, `search-focus-${scheme}.png`) });
    await page.keyboard.press('Escape');
    // The one search.
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('番茄');
    await expect(
      page.getByRole('dialog', { name: '搜尋' }).getByRole('option').first(),
    ).toBeVisible();
    await shot(page, `palette-${scheme}-1440`);
    await page.keyboard.press('Escape');
    await page.evaluate('document.activeElement && document.activeElement.blur()');
    // The rail.
    await page.keyboard.press('Control+Meta+s');
    await shot(page, `rail-${scheme}-1440`);
    await page.keyboard.press('Control+Meta+s');
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 760, height: 640 });
  await shot(page, 'sidebar-light-760');
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const lang of ['zh-Hans', 'en'] as const) {
    page = await setLanguage(desktop, lang, 'v2');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press('Meta+k');
    // The seeded titles are Chinese in every language.
    await page.keyboard.type('番茄');
    await page.waitForTimeout(600);
    await shot(page, `palette-${lang}-1440`);
    await page.keyboard.press('Escape');
    await shot(page, `sidebar-${lang}-1440`);
  }
});
