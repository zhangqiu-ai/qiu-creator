import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { seedStress } from '../fixtures/layout-stress.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M6 batch 3: the app's own zoom (⌘＋／⌘－／⌘0, the 顯示方式 menu's
 * zoomIn, zoomOut and resetZoom roles) in shell v2. At 90%, 120% and 144%
 * (Electron zoom levels −0.5, 1, 2) in a 1440×900 window, the pages and the
 * three modes of a work, and an empty article's 從標題開始, pass the same layout check as the matrix: nothing
 * clipped, spilled, cut without a tip or left alone on a line. ⌘0 inside the
 * preview stage is the stage's own zoom (editor-preview's); this is the
 * window's.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const LEVELS = [-0.5, 1, 2] as const;
const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

test('v2 視窗縮放：90%、120%、144% 下各頁與作品三種模式都沒有版面違規（QC-161 M6 第三批）', async ({
  desktop,
}) => {
  test.setTimeout(300_000);
  const { page, app } = desktop;
  const titles = await seedStress(desktop);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  const zoom = (level: number) =>
    app.evaluate(({ BrowserWindow }, l) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setZoomLevel(l);
    }, level);

  const places: { name: string; open: () => Promise<void> }[] = [
    {
      name: '全部作品',
      open: () =>
        nav(page)
          .getByRole('button', { name: /^全部作品/ })
          .first()
          .click(),
    },
    {
      name: '素材庫',
      open: () =>
        nav(page)
          .getByRole('button', { name: /^素材庫/ })
          .first()
          .click(),
    },
    {
      name: 'Agent 提案',
      open: () =>
        nav(page)
          .getByRole('button', { name: /^Agent 提案/ })
          .first()
          .click(),
    },
    {
      name: '作品 · 創作',
      open: async () => {
        await nav(page)
          .getByRole('button', { name: /^全部作品/ })
          .first()
          .click();
        // The card whose title is exactly the stress article's (others start with it).
        await page
          .locator('.card-grid .wcard')
          .filter({ has: page.locator('.wcard__title').getByText(titles.article, { exact: true }) })
          .click();
        // It remembers the last mode (發布, from the level before): back to 創作 first.
        await expect(pane(page)).toHaveAttribute('data-mode', /^(create|adapt|publish)$/);
        await page.keyboard.press('Alt+Meta+1');
        await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
      },
    },
    {
      name: '作品 · 適配',
      open: async () => {
        await page.keyboard.press('Alt+Meta+2');
        await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
      },
    },
    {
      name: '作品 · 發布',
      open: async () => {
        await page.keyboard.press('Alt+Meta+3');
        await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
      },
    },
    {
      name: '空白文章 · 從標題開始',
      open: async () => {
        await page.keyboard.press('Meta+n');
        await page
          .getByRole('menu', { name: '新建作品' })
          .getByRole('menuitem', { name: '文章' })
          .click();
        await expect(pane(page).getByRole('group', { name: '從標題開始' })).toBeVisible();
      },
    },
  ];

  const found: string[] = [];
  for (const level of LEVELS) {
    await zoom(level);
    // Applied: the window's CSS width is 1440 over the zoom factor (1.2 to the level).
    await expect
      .poll(() => page.evaluate<number>('window.innerWidth'))
      .toBe(Math.round(1440 / 1.2 ** level));
    for (const place of places) {
      await place.open();
      await settle(page);
      for (const v of await checkLayout(page))
        found.push(`${place.name} @${String(level)}: ${v.detail}`);
    }
    // Back to the library for the next level's walk.
    await page.keyboard.press('Alt+Meta+1');
  }
  await zoom(0);
  expect(found, '縮放下的版面違規').toEqual([]);
});
