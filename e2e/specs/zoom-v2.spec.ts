import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { seedStress } from '../fixtures/layout-stress.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M6 batch 3: the window's zoom in shell v2, reached with the 顯示方式
 * menu's own items (放大、縮小、實際大小; their ⌘＋／⌘－／⌘0 are macOS menu
 * keys, not pressed here). At 90%, 120% and 144% (Electron zoom levels −0.5,
 * 1, 2) in a 1440×900 window, the pages, the three modes of a work and an
 * empty article's 想寫什麼？ pass the same layout check as the matrix: nothing
 * clipped, spilled, cut without a tip or left alone on a line. ⌘0 inside the
 * preview stage is the stage's own zoom (editor-preview's); this is the
 * window's.
 */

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
  // The 顯示方式 menu's own items (role resetZoom, zoomIn, zoomOut), clicked in the main
  // process: each step is half a level. The keystrokes behind them are macOS's menu
  // equivalents, which synthetic key presses do not reach (NOT_VERIFIED in DESIGN.md).
  const menu = (role: 'resetzoom' | 'zoomin' | 'zoomout') =>
    app.evaluate(({ Menu, BrowserWindow }, r) => {
      const all: Electron.MenuItem[] = [];
      const walk = (m: Electron.Menu | null | undefined): void => {
        for (const i of m?.items ?? []) {
          all.push(i);
          walk(i.submenu);
        }
      };
      walk(Menu.getApplicationMenu());
      const item = all.find((i) => String(i.role).toLowerCase() === r);
      const win = BrowserWindow.getAllWindows()[0];
      if (item === undefined || win === undefined) throw new Error(`no ${r} in the menu`);
      // A role item acts on the window it is given (the e2e window is never focused);
      // Electron types `click` as a bare Function, so its signature is spelled out.
      const click = item.click as (
        this: Electron.MenuItem,
        event: undefined,
        window: Electron.BrowserWindow,
        contents: Electron.WebContents,
      ) => void;
      click.call(item, undefined, win, win.webContents);
    }, role);
  const zoomLevel = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.webContents.getZoomLevel(),
    );
  const zoom = async (level: number) => {
    await menu('resetzoom');
    for (let l = 0; l < level; l += 0.5) await menu('zoomin');
    for (let l = 0; l > level; l -= 0.5) await menu('zoomout');
    expect(await zoomLevel()).toBe(level);
  };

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
      name: '空白文章 · 想寫什麼？',
      open: async () => {
        await page.keyboard.press('Meta+n');
        await page
          .getByRole('menu', { name: '新建作品' })
          .getByRole('menuitem', { name: '文章' })
          .click();
        await expect(pane(page).getByRole('group', { name: '想寫什麼？' })).toBeVisible();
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
      const dir = process.env['QC268_SHOTS'];
      if (dir !== undefined && place.name.startsWith('空白文章'))
        await page.screenshot({ path: `${dir}/zoom${String(level)}.png` });
    }
    // Back to the library for the next level's walk.
    await page.keyboard.press('Alt+Meta+1');
  }
  await menu('resetzoom');
  expect(await zoomLevel()).toBe(0);
  expect(found, '縮放下的版面違規').toEqual([]);
});
