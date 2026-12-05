import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { showSideTab } from '../fixtures/side.js';
import { goTo } from '../fixtures/nav.js';

/*
 * QC-141 頂欄融合與前進／後退 (PT-20261129-004): no title bar of its own, the
 * traffic lights in the sidebar's top, the sidebar toggle and ‹ › beside them,
 * one 44 px top row across the window with one hairline; empty parts drag the
 * window. One history per window: pages, works, tabs and the asset viewer are
 * steps; filters, search, the right sidebar and dialogs are not. ⌘[ ⌘], the
 * 前往 menu, the mouse's side buttons, right-click or a long press for the list.
 * QC-153: the buttons in the top row, and in anything lying over it, take the
 * mouse; the history menu works the same with works open in tabs.
 * Set QC141_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC141_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc141-${name}.png`) });
}

const V2 = process.env['QC_SHELL'] === 'v2';
const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const chrome = (page: Page): Locator => page.getByRole('group', { name: '視窗控制' });
const backButton = (page: Page): Locator => chrome(page).getByRole('button', { name: '後退' });
const forwardButton = (page: Page): Locator => chrome(page).getByRole('button', { name: '前進' });
const tabBar = (page: Page): Locator => page.getByRole('tablist', { name: '已開啟的作品' });
const tab = (page: Page, title: string): Locator =>
  tabBar(page).getByRole('tab', { name: new RegExp(`^${title}`) });
const titleField = (page: Page): Locator =>
  page.locator('.tab-pane:not([hidden])').getByRole('textbox', { name: '標題' });
const pageTitle = (page: Page): Locator => page.locator('.shell__main > .page h1').first();
/**
 * v2 (QC-180, PT-20261130-003 board 03): the 44 px row is the sidebar's first row (under
 * the traffic lights and the buttons) and the top bar beside it (the work tabs on every
 * page, 「＋」, the save state). Pages and the editor start below it.
 */
const topBar = (page: Page): Locator => page.getByRole('banner', { name: '頂列' });

async function openFromLibrary(page: Page, title: string): Promise<void> {
  await goTo(page, '全部作品');
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: new RegExp(title) })
    .click();
  await expect(titleField(page)).toHaveValue(title);
}

/** The left edge, top, height and middle line of an element, in CSS pixels. */
async function box(locator: Locator): Promise<{ x: number; y: number; h: number; mid: number }> {
  const b = await locator.boundingBox();
  if (b === null) throw new Error('no box');
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    h: Math.round(b.height),
    mid: b.y + b.height / 2,
  };
}

/** The page's own `getComputedStyle` (the e2e code has no DOM types). */
type StyleOf = (el: unknown) => { getPropertyValue: (name: string) => string };
const region = (locator: Locator): Promise<string> =>
  locator.evaluate((el) => {
    const style = (globalThis as unknown as { getComputedStyle: StyleOf }).getComputedStyle(el);
    return style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
  });
const SCROLLER = '.shell__main > .page .page__scroll';
const scrollTop = (page: Page): Promise<number> =>
  page.evaluate<number>(`document.querySelector('${SCROLLER}').scrollTop`);

async function menuEnabled(app: ElectronApplication, id: string): Promise<boolean | null> {
  return app.evaluate(
    ({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.enabled ?? null,
    id,
  );
}

async function clickMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click();
  }, id);
}

async function sendFullscreen(app: ElectronApplication, fullscreen: boolean): Promise<void> {
  // The e2e window is never shown, so full screen itself cannot be entered: the
  // event the main process sends on enter-full-screen and leave-full-screen.
  await app.evaluate(({ BrowserWindow }, on) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('creatorhub:window-state', {
      fullscreen: on,
    });
  }, fullscreen);
}

test('視窗外框：沒有標題列、紅綠燈與按鈕群、44px 頂列與拖曳區、收起與全螢幕、窄視窗', async ({
  desktop,
}) => {
  const { page, app, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await backend.client.works.create({
    title: '一人寫作的周末流程',
    markdown: '週五晚上翻一遍收藏。\n',
  });
  await backend.client.works.create({ title: '京都秋季七日行程', markdown: '第一天。\n' });

  await test.step('系統標題列拿掉，紅綠燈在 (16, 16)', async () => {
    const frame = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return win === undefined
        ? null
        : {
            buttons: win.getWindowButtonPosition(),
            content: win.getContentBounds(),
            bounds: win.getBounds(),
          };
    });
    expect(frame?.buttons).toEqual({ x: 16, y: 16 });
    // hiddenInset: the page reaches the window's top edge.
    expect(frame?.content.height).toBe(frame?.bounds.height);
  });

  await test.step('側欄頂部沒有品牌列；服務狀態在底部；按鈕群在 x=84', async () => {
    await expect(page.locator('.sb__brand, .sb__logo')).toHaveCount(0);
    await expect(nav(page).locator('.sb__foot .sb__svc')).toContainText('本機服務正常');
    const toggle = chrome(page).getByRole('button', { name: '收起側欄' });
    await expect(toggle).toHaveAttribute('data-tip', '收起側欄（⌃⌘S）');
    expect((await box(toggle)).x).toBe(84);
    expect((await box(backButton(page))).x).toBe(115);
    expect((await box(forwardButton(page))).x).toBe(146);
    // The buttons sit on the top row's middle line (22 px).
    expect((await box(backButton(page))).mid).toBe(22);
    await expect(backButton(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(backButton(page)).toHaveAttribute('data-tip', '還沒有可以後退的頁面');
    await expect(forwardButton(page)).toHaveAttribute('aria-disabled', 'true');
    expect(await menuEnabled(app, 'tab-back')).toBe(false);
    expect(await menuEnabled(app, 'tab-forward')).toBe(false);
  });

  await test.step('非作品頁：頁面標題列就是頂列，44px，空白處拖曳、控制項不拖曳', async () => {
    if (V2) {
      // v2: the top bar and the sidebar's first row are the 44 px row; the page's own title
      // row lies under it and no longer drags.
      const bar = topBar(page);
      const chromeRow = nav(page).locator('.v2-sb__chrome');
      expect((await box(bar)).y).toBe(0);
      expect((await box(bar)).h).toBe(44);
      expect((await box(chromeRow)).h).toBe(44);
      expect(await region(bar)).toBe('drag');
      expect(await region(chromeRow)).toBe('drag');
      const header = page.locator('.shell__main > .page > .page__header');
      expect((await box(header)).y).toBe(44);
      expect(await region(header)).toBe('no-drag');
      // QC-197: 「＋」 is on the work pages only (checked there, below).
      await expect(bar.getByRole('button', { name: '新建作品' })).toBeHidden();
      expect(await region(backButton(page))).toBe('no-drag');
      await shot(page, '01-library');
      return;
    }
    const header = page.locator('.shell__main > .page > .page__header');
    expect((await box(header)).h).toBe(44);
    expect((await box(page.locator('.sb__top'))).h).toBe(44);
    expect(await region(header)).toBe('drag');
    expect(await region(page.locator('.sb__top'))).toBe('drag');
    expect(await region(header.locator('.search input'))).toBe('no-drag');
    expect(await region(header.getByRole('button', { name: '新建' }))).toBe('no-drag');
    expect(await region(backButton(page))).toBe('no-drag');
    await shot(page, '01-library');
  });

  await test.step('作品頁：分頁列與右側邊欄分頁列同在 44px 頂列，一條底線；標題左邊沒有 ‹', async () => {
    await openFromLibrary(page, '一人寫作的周末流程');
    await openFromLibrary(page, '京都秋季七日行程');
    if (V2) {
      // v2: the tabs are in the top bar; the inspectors moved to the work's mode bar under it
      // (not in the row). Each tab is a folder tab: 6 px down, standing on the bar's hairline.
      const bar = topBar(page);
      const strip = bar.getByRole('tablist', { name: '已開啟的作品' });
      expect((await box(bar)).y).toBe(0);
      expect((await box(bar)).h).toBe(44);
      expect(await region(bar)).toBe('drag');
      expect(await region(strip)).toBe('no-drag');
      expect(await region(tab(page, '京都秋季七日行程'))).toBe('no-drag');
      expect(await region(bar.getByRole('button', { name: '新建作品' }))).toBe('no-drag');
      const t = await box(tab(page, '京都秋季七日行程'));
      expect(t.y).toBe(6);
      expect(t.y + t.h).toBe(43);
      const modeBar = page
        .locator('.tab-pane:not([hidden])')
        .getByRole('group', { name: '作品列' });
      expect((await box(modeBar)).y).toBe(44);
      await shot(page, '02-editor-light');
      return;
    }
    const bar = page.locator('.tabs-area > .tabbar');
    const side = page.locator('.tab-pane:not([hidden]) .side__head');
    const b = await box(bar);
    const s = await box(side);
    expect(b.y).toBe(0);
    expect(b.h).toBe(44);
    expect(s.y).toBe(0);
    expect(s.h).toBe(44);
    expect(await region(bar)).toBe('drag');
    expect(await region(tab(page, '京都秋季七日行程'))).toBe('no-drag');
    expect(await region(side.getByRole('tab').first())).toBe('no-drag');
    await expect(
      page.locator('.tab-pane:not([hidden]) .editor__bar').getByRole('button', { name: /返回/ }),
    ).toHaveCount(0);
    // The tab text and the buttons share the top row's middle line.
    expect(Math.abs((await box(tab(page, '京都秋季七日行程'))).mid - 22)).toBeLessThanOrEqual(1);
    await shot(page, '02-editor-light');
  });

  await test.step('分頁仍可拖曳排序（分頁不屬拖曳區）', async () => {
    const from = await tab(page, '京都秋季七日行程').boundingBox();
    const to = await tab(page, '一人寫作的周末流程').boundingBox();
    if (from === null || to === null) throw new Error('no tab');
    await page.mouse.move(from.x + 40, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 10, from.y + 20, { steps: 4 });
    await page.mouse.move(to.x + 10, to.y + 20, { steps: 8 });
    await page.mouse.up();
    await expect(tabBar(page).locator('.tab__title')).toHaveText([
      '京都秋季七日行程',
      '一人寫作的周末流程',
    ]);
  });

  await test.step('側欄收成圖示列：按鈕群不動，分頁列從按鈕群右邊開始', async () => {
    await chrome(page).getByRole('button', { name: '收起側欄' }).click();
    await expect(page.locator('nav.sb.sb--rail:not(.sb--ghost)')).toHaveCount(1);
    const toggle = chrome(page).getByRole('button', { name: '展開側欄' });
    await expect(toggle).toHaveAttribute('data-tip', '展開側欄（⌃⌘S）');
    expect((await box(toggle)).x).toBe(84);
    // The row starts 12 px right of the buttons (174), once the collapse has settled.
    // v2: the top bar starts after the 52 px rail and its 1 px handle and leads the tabs to
    // 6 px past the buttons (frame-v2.css .v2-top__lead): 53 + 128.
    const firstTab = () => box(tabBar(page).getByRole('tab').first());
    await expect.poll(async () => (await firstTab()).x).toBe(V2 ? 181 : 186);
    await shot(page, '03-rail');
    await page.keyboard.press('Control+Meta+s');
    await expect(chrome(page).getByRole('button', { name: '收起側欄' })).toBeVisible();
  });

  await test.step('全螢幕：沒有紅綠燈，按鈕群移到 x=12；離開後回到 x=84', async () => {
    await sendFullscreen(app, true);
    await expect.poll(async () => (await box(backButton(page))).x).toBe(43);
    expect((await box(chrome(page).getByRole('button', { name: '收起側欄' }))).x).toBe(12);
    await shot(page, '04-fullscreen');
    await page.keyboard.press('Control+Meta+s');
    await expect(page.locator('nav.sb.sb--rail:not(.sb--ghost)')).toHaveCount(1);
    // Full screen: 12 px right of the buttons there (102); v2: 6 px, after the handle (109).
    await expect
      .poll(async () => (await box(tabBar(page).getByRole('tab').first())).x)
      .toBe(V2 ? 109 : 114);
    await shot(page, '05-fullscreen-rail');
    await page.keyboard.press('Control+Meta+s');
    await sendFullscreen(app, false);
    await expect.poll(async () => (await box(backButton(page))).x).toBe(115);
  });

  await test.step('窄視窗 760px：側欄自動成圖示列、開關停用，按鈕群仍在 x=84', async () => {
    await page.setViewportSize({ width: 760, height: 620 });
    await expect(page.locator('nav.sb.sb--rail:not(.sb--ghost)')).toHaveCount(1);
    const toggle = chrome(page).getByRole('button', { name: '展開側欄' });
    await expect(toggle).toHaveAttribute('aria-disabled', 'true');
    await expect(toggle).toHaveAttribute('data-tip', '視窗較窄時固定為圖示列');
    expect((await box(toggle)).x).toBe(84);
    expect((await box(tabBar(page).getByRole('tab').first())).x).toBeGreaterThanOrEqual(174);
    await shot(page, '06-narrow');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('深色：頂列跟主題換色，和下方的頁面同色', async () => {
    if (V2) {
      // v2: the top bar is in the sidebar's panel colour (one column of chrome), the page white.
      const v2Colours = () =>
        page.evaluate<{ row: string; side: string }>(`({
          row: getComputedStyle(document.querySelector('.v2-top')).backgroundColor,
          side: getComputedStyle(document.querySelector('.v2-sb')).backgroundColor,
        })`);
      const light = await v2Colours();
      expect(light.row).toBe(light.side);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect.poll(async () => (await v2Colours()).row).not.toBe(light.row);
      const dark = await v2Colours();
      expect(dark.row).toBe(dark.side);
      await shot(page, '07-editor-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      return;
    }
    const colours = () =>
      page.evaluate<{ row: string; page: string }>(`({
        row: getComputedStyle(document.querySelector('.tabs-area > .tabbar')).backgroundColor,
        page: getComputedStyle(document.querySelector('.shell__main')).backgroundColor,
      })`);
    const light = await colours();
    expect(light.row).toBe(light.page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(async () => (await colours()).row).not.toBe(light.row);
    const dark = await colours();
    expect(dark.row).toBe(dark.page);
    await shot(page, '07-editor-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });
});

test('前進／後退：記錄頁面與作品、⌘[ ⌘]、選單、滑鼠側鍵、歷史清單、不記篩選', async ({
  desktop,
}) => {
  const { page, app, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  for (const title of ['甲篇長文', '乙篇草稿', '丙篇筆記']) {
    await backend.client.works.create({ title, markdown: `${title}的內文。\n` });
  }

  await test.step('切換頁面：後退回上一頁，提示寫出目的地', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    await expect(pageTitle(page)).toHaveText('素材庫');
    await expect(backButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(backButton(page)).toHaveAttribute('data-tip', '後退到「全部作品」  ⌘[');
    await expect.poll(() => menuEnabled(app, 'tab-back')).toBe(true);
    await backButton(page).click();
    await expect(pageTitle(page)).toHaveText('全部作品');
    await expect(forwardButton(page)).toHaveAttribute('data-tip', '前進到「素材庫」  ⌘]');
    await expect.poll(() => menuEnabled(app, 'tab-forward')).toBe(true);
    await forwardButton(page).click();
    await expect(pageTitle(page)).toHaveText('素材庫');
  });

  await test.step('打開作品、切換分頁都是一步；連續切到同一個分頁只記一次', async () => {
    await openFromLibrary(page, '甲篇長文');
    await openFromLibrary(page, '乙篇草稿');
    await tab(page, '甲篇長文').click();
    await tab(page, '甲篇長文').click();
    await expect(titleField(page)).toHaveValue('甲篇長文');
    await page.keyboard.press('Meta+[');
    await expect(titleField(page)).toHaveValue('乙篇草稿');
    await page.keyboard.press('Meta+[');
    await expect(pageTitle(page)).toHaveText('全部作品');
    await page.keyboard.press('Meta+]');
    await expect(titleField(page)).toHaveValue('乙篇草稿');
  });

  await test.step('⌘[ 在 Lexical 與源碼模式裡都不被攔截', async () => {
    await page.keyboard.press('Meta+]');
    await expect(titleField(page)).toHaveValue('甲篇長文');
    const body = page.locator('.tab-pane:not([hidden]) [contenteditable="true"]').first();
    await body.click();
    await page.keyboard.press('Meta+[');
    await expect(titleField(page)).toHaveValue('乙篇草稿');
    // v2: the status bar's 視覺／源碼 switch (editor-v2.spec); v1: the bar's 原始碼 button.
    if (V2)
      await page
        .locator('.tab-pane:not([hidden])')
        .getByRole('contentinfo', { name: '狀態列' })
        .getByRole('radio', { name: '源碼' })
        .click();
    else
      await page
        .locator('.tab-pane:not([hidden])')
        .getByRole('button', { name: '原始碼', exact: true })
        .click();
    const source = page
      .locator('.tab-pane:not([hidden])')
      .getByRole('textbox', { name: '內文', exact: true });
    await source.click();
    await page.keyboard.press('Meta+]');
    await expect(titleField(page)).toHaveValue('甲篇長文');
  });

  await test.step('選單列「前往」：後退與前進', async () => {
    await clickMenu(app, 'tab-back');
    await expect(titleField(page)).toHaveValue('乙篇草稿');
    await clickMenu(app, 'tab-forward');
    await expect(titleField(page)).toHaveValue('甲篇長文');
  });

  await test.step('滑鼠第 4、5 鍵', async () => {
    const press = (button: number) =>
      page.evaluate(`(() => {
        window.dispatchEvent(new MouseEvent('mousedown', { button: ${String(button)}, bubbles: true }));
        window.dispatchEvent(new MouseEvent('mouseup', { button: ${String(button)}, bubbles: true }));
      })()`);
    await press(3);
    await expect(titleField(page)).toHaveValue('乙篇草稿');
    await press(4);
    await expect(titleField(page)).toHaveValue('甲篇長文');
  });

  await test.step('右側邊欄、對話框、Esc 都不是一步；Esc 不後退', async () => {
    if (V2) {
      // v2: the inspectors in the sidebar's head, opened by the mode bar's toggle (QC-191;
      // 歷史, then 屬性; 預覽 moved to 適配).
      await showSideTab(page, '歷史');
      await showSideTab(page, '屬性');
    } else {
      const side = page.locator('.tab-pane:not([hidden]) .side__head');
      await side.getByRole('tab', { name: /歷史/ }).click();
      await side.getByRole('tab', { name: /預覽/ }).click();
    }
    await page.keyboard.press('Escape');
    await expect(titleField(page)).toHaveValue('甲篇長文');
    await expect(backButton(page)).toHaveAttribute('data-tip', '後退到「乙篇草稿」  ⌘[');
  });

  await test.step('篩選與搜尋字不記進歷史', async () => {
    await goTo(page, '全部作品');
    await page.locator('.shell__main > .page > .page__header .search input').fill('丙');
    await expect(
      page
        .getByRole('region', { name: '作品', exact: true })
        .getByRole('button', { name: /甲篇長文/ }),
    ).toHaveCount(0);
    await expect(backButton(page)).toHaveAttribute('data-tip', '後退到「甲篇長文」  ⌘[');
  });

  await test.step('右鍵 ‹：歷史清單最多 10 筆，點一筆直接跳到那裡', async () => {
    await backButton(page).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '後退清單' });
    await expect(menu).toBeVisible();
    const items = menu.getByRole('menuitem');
    await expect(items.first()).toContainText('甲篇長文');
    await expect(items.first()).toContainText('作品');
    await expect(items.last()).toContainText('全部作品');
    await expect(items.last()).toContainText('目前');
    expect(await items.count()).toBeLessThanOrEqual(11);
    await shot(page, '08-history-menu');
    await menu
      .getByRole('menuitem', { name: /素材庫/ })
      .first()
      .click();
    await expect(pageTitle(page)).toHaveText('素材庫');
    await expect(forwardButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  });

  await test.step('長按 ‹ 也打開清單，放開不算一步', async () => {
    const b = await backButton(page).boundingBox();
    if (b === null) throw new Error('no button');
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await expect(page.getByRole('menu', { name: '後退清單' })).toBeVisible();
    await page.mouse.up();
    await expect(pageTitle(page)).toHaveText('素材庫');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: '後退清單' })).toHaveCount(0);
    await expect(pageTitle(page)).toHaveText('素材庫');
  });
});

test('前進／後退：已關閉的分頁放回原位、回收站的作品、永久刪除略過、素材檢視、捲動位置', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  for (let i = 0; i < 36; i++) {
    await c.works.create({
      title: `填充作品 ${String(i + 1).padStart(2, '0')}`,
      markdown: '內文。\n',
    });
  }
  const old = await c.works.create({ title: '旧相机修复记', markdown: '修理過程。\n' });
  const gone = await c.works.create({ title: '要永久刪除的稿', markdown: '內文。\n' });
  for (const n of [1, 2]) {
    await c.assets.upload({
      data: await pngBytes(200 + n, 140, n === 1 ? '#7a6a58' : '#2e8a7e'),
      filename: `desk-0${String(n)}.png`,
    });
  }

  await test.step('後退到已關閉的分頁：重新打開並放回原位，前進鍵可用', async () => {
    await openFromLibrary(page, '填充作品 01');
    await openFromLibrary(page, '旧相机修复记');
    await openFromLibrary(page, '填充作品 02');
    await tab(page, '旧相机修复记').click();
    await page.keyboard.press('Meta+w');
    await expect(tab(page, '旧相机修复记')).toHaveCount(0);
    await expect(titleField(page)).toHaveValue('填充作品 02');
    await page.keyboard.press('Meta+[');
    await expect(titleField(page)).toHaveValue('旧相机修复记');
    await expect(tabBar(page).locator('.tab__title')).toHaveText([
      '填充作品 01',
      '旧相机修复记',
      '填充作品 02',
    ]);
    await expect(forwardButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    await shot(page, '09-reopened-tab');
  });

  await test.step('後退到已移到回收站的作品：說明頁，還原並打開或繼續後退', async () => {
    await page.keyboard.press('Meta+w');
    await page.keyboard.press('Meta+w');
    await page.keyboard.press('Meta+w');
    await expect(pageTitle(page)).toHaveText('全部作品');
    await c.works.trash(old.id, { base_revision: old.current_revision_id });
    // Closing tabs is not a step, but what shows next is: back through 填充作品 01
    // and 02 (the tabs that came up as the others closed) to 旧相机修复记.
    await page.keyboard.press('Meta+[');
    await expect(titleField(page)).toHaveValue('填充作品 01');
    await page.keyboard.press('Meta+[');
    await expect(titleField(page)).toHaveValue('填充作品 02');
    await page.keyboard.press('Meta+[');
    await expect(page.getByText('「旧相机修复记」已經移到回收站')).toBeVisible();
    await expect(page.getByRole('button', { name: '還原並打開' })).toBeVisible();
    await shot(page, '10-gone');
    await page.getByRole('button', { name: '繼續後退' }).click();
    await expect(titleField(page)).toHaveValue('填充作品 02');
    await page.keyboard.press('Meta+]');
    await expect(page.getByText('「旧相机修复记」已經移到回收站')).toBeVisible();
    await page.getByRole('button', { name: '還原並打開' }).click();
    await expect(titleField(page)).toHaveValue('旧相机修复记');
    expect((await c.works.get(old.id)).deleted_at ?? null).toBeNull();
  });

  await test.step('永久刪除的作品直接略過，清單裡變灰標「已刪除」', async () => {
    // Going back and forth reopened 填充作品 02 too: close every tab.
    while ((await tabBar(page).getByRole('tab').count()) > 0) {
      const before = await tabBar(page).getByRole('tab').count();
      await page.keyboard.press('Meta+w');
      await expect(tabBar(page).getByRole('tab')).toHaveCount(before - 1);
    }
    await expect(pageTitle(page)).toHaveText('全部作品');
    await openFromLibrary(page, '要永久刪除的稿');
    await page.keyboard.press('Meta+w');
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    const latest = await c.works.get(gone.id);
    await c.works.trash(gone.id, { base_revision: latest.current_revision_id });
    await c.works.purge(gone.id);
    // 素材庫 ← 全部作品 ← 要永久刪除的稿 ← 全部作品: the deleted one is skipped.
    await page.keyboard.press('Meta+[');
    await expect(pageTitle(page)).toHaveText('全部作品');
    await page.keyboard.press('Meta+[');
    await expect(pageTitle(page)).toHaveText('全部作品');
    await forwardButton(page).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '前進清單' });
    const row = menu.getByRole('menuitem', { name: /要永久刪除的稿/ });
    await expect(row).toContainText('已刪除');
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
  });

  await test.step('素材檢視是一步；在檢視器裡換下一張不另記', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    const tile = (name: string) => page.locator('button.atile', { hasText: name });
    const viewer = page.getByRole('region', { name: /^素材檢視：/ });
    await tile('desk-01.png').click();
    await expect(viewer).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(viewer).toHaveAttribute('aria-label', /desk-0/);
    await page.keyboard.press('Meta+[');
    await expect(viewer).toHaveCount(0);
    await expect(pageTitle(page)).toHaveText('素材庫');
    await page.keyboard.press('Meta+]');
    await expect(viewer).toBeVisible();
    await expect(backButton(page)).toHaveAttribute('data-tip', '後退到「素材庫」  ⌘[');
  });

  await test.step('後退回作品庫：恢復離開時的捲動位置', async () => {
    await goTo(page, '全部作品');
    await expect(
      page
        .getByRole('region', { name: '作品', exact: true })
        .getByRole('button', { name: /填充作品 01/ }),
    ).toBeVisible();
    await page.evaluate(`document.querySelector('${SCROLLER}').scrollTop = 400`);
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(300);
    const top = await scrollTop(page);
    // One step away and back. v2 reaches 匯入任務 through 素材庫 (two steps), so it leaves
    // for 素材庫 itself, a sidebar row in both shells.
    const away = V2 ? '素材庫' : '匯入任務';
    await nav(page).getByRole('button', { name: away, exact: true }).click();
    await expect(pageTitle(page)).toHaveText(away);
    await page.keyboard.press('Meta+[');
    await expect(pageTitle(page)).toHaveText('全部作品');
    await expect.poll(() => scrollTop(page)).toBe(top);
  });
});

/*
 * QC-153: a synthetic event never meets the window's drag region, so the region
 * is worked out here from the rules Electron and Chromium use. Blink lists the
 * `app-region` boxes in layout tree order (pre-order, not z-index; the top
 * layer's elements come after the page's), and Electron adds each drag box and
 * cuts each no-drag box in that order, a later one winning
 * (electron shell/browser/ui/drag_util.cc; blink local_frame_view.cc
 * CollectDraggableRegions). pointer-events play no part.
 */
const DRAG_REGION = `(() => {
  const marked = [];
  const lifted = [];
  for (const el of document.querySelectorAll('*')) {
    const style = getComputedStyle(el);
    const value = style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
    if ((value !== 'drag' && value !== 'no-drag') || style.visibility !== 'visible') continue;
    const list = el.closest(':popover-open, dialog:modal') ? lifted : marked;
    for (const box of el.getClientRects()) list.push({ box, drag: value === 'drag' });
  }
  marked.push(...lifted);
  const dragsAt = (x, y) => {
    let drag = false;
    for (const m of marked)
      if (x >= m.box.left && x < m.box.right && y >= m.box.top && y < m.box.bottom) drag = m.drag;
    return drag;
  };
  const CONTROLS = 'button, input, textarea, select, a[href], [role="tab"], [role="menuitem"], [role="radio"]';
  const layer = document.querySelector('[aria-modal="true"], [role="menu"]');
  const stuck = [];
  let checked = 0;
  for (const el of document.querySelectorAll(CONTROLS)) {
    if (!el.checkVisibility({ visibilityProperty: true }) || el.closest('[inert]')) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    // Only what the person can really reach: not a control lying under something else.
    const hit = document.elementFromPoint(x, y);
    if (r.width === 0 || hit === null || !(el.contains(hit) || hit.contains(el))) continue;
    if (y >= 44 && !(layer && layer.contains(el))) continue;
    checked += 1;
    if (dragsAt(x, y)) stuck.push((el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40));
  }
  return { checked, stuck, probes: {
    sidebarTop: dragsAt(200, 20),
    pageTop: dragsAt(window.innerWidth / 2, 3),
  } };
})()`;

interface Region {
  checked: number;
  /** Controls a click would not reach: the window would be dragged instead. */
  stuck: string[];
  probes: { sidebarTop: boolean; pageTop: boolean };
}

/** Every control in the top row (or an open layer) takes the mouse. */
async function reachable(page: Page, atLeast: number): Promise<Region> {
  let region: Region = { checked: 0, stuck: [], probes: { sidebarTop: false, pageTop: false } };
  await expect
    .poll(async () => {
      region = await page.evaluate<Region>(DRAG_REGION);
      return region.stuck;
    })
    .toEqual([]);
  expect(region.checked).toBeGreaterThanOrEqual(atLeast);
  return region;
}

test('拖曳區：頂欄與蓋在上面的對話框、大圖、選單裡的按鈕都點得到，空白處照樣拖視窗（QC-153）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await backend.client.works.create({
    title: '一人寫作的周末流程',
    markdown: '週五晚上翻一遍收藏。\n',
  });
  await backend.client.assets.upload({
    data: await pngBytes(640, 480, '#5E4130'),
    filename: 'desk.png',
  });
  await page.reload();
  await expect(chrome(page)).toBeVisible();

  await test.step('作品庫：側欄開關、後退、前進與頁首按鈕；空白處拖視窗', async () => {
    // v2: the row holds the toggle and ‹ › (「＋」 and the tabs are on the work pages only,
    // QC-197; no work is open, so no 「已開 N 個作品」 either); the page's buttons are below it.
    const region = await reachable(page, V2 ? 3 : 5);
    expect(region.probes).toEqual({ sidebarTop: true, pageTop: true });
  });

  await test.step('編輯頁：分頁列與右側邊欄分頁', async () => {
    await openFromLibrary(page, '一人寫作的周末流程');
    await reachable(page, 6);
  });

  await test.step('側欄收成圖示列、窄視窗', async () => {
    await chrome(page).getByRole('button', { name: /側欄/ }).click();
    await reachable(page, 6);
    await chrome(page).getByRole('button', { name: /側欄/ }).click();
    await page.setViewportSize({ width: 860, height: 700 });
    await reachable(page, 4);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('歷史選單打開時', async () => {
    await backButton(page).click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await reachable(page, 1);
    await page.keyboard.press('Escape');
  });

  await test.step('素材檢視器與蓋住整個視窗的大圖預覽', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    const tile = page.locator('button.atile', { hasText: 'desk.png' });
    await tile.click();
    await expect(page.getByRole('region', { name: /^素材檢視：/ })).toBeVisible();
    // v2 off the work pages: the toggle, ‹ › and 「已開 N 個作品」 (the tab and 「＋」 folded, QC-197).
    await reachable(page, V2 ? 4 : 6);
    await page.keyboard.press('Escape');
    await tile.focus();
    await page.keyboard.press(' ');
    const preview = page.getByRole('dialog', { name: /大圖預覽/ });
    await expect(preview.getByRole('button', { name: '複製圖片' })).toBeVisible();
    // Its bar lies over the page's own top row: close and copy must still be clicked.
    const region = await reachable(page, 2);
    expect(region.probes.pageTop).toBe(false);
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    // Closed: the top row drags again.
    await expect
      .poll(async () => (await page.evaluate<Region>(DRAG_REGION)).probes.pageTop)
      .toBe(true);
  });
});

test('前往選單的後退、前進：分頁開著、重開 App 之後也照歷史走（QC-153）', async ({ desktop }) => {
  const { backend } = desktop;
  for (const title of ['作品甲', '作品乙'])
    await backend.client.works.create({ title, markdown: '內容\n' });
  await desktop.page.reload();
  await openFromLibrary(desktop.page, '作品甲');
  await openFromLibrary(desktop.page, '作品乙');
  // The tabs are written a moment after they change.
  await expect
    .poll(() =>
      desktop.page.evaluate<number>(
        'window.creatorhub.getTabs().then((t) => t?.items.length ?? 0)',
      ),
    )
    .toBe(2);
  const { page, app } = await desktop.relaunch();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(titleField(page)).toHaveValue('作品乙');
  await expect(backButton(page)).toHaveAttribute('aria-disabled', 'true');

  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
  await expect(pageTitle(page)).toHaveText('素材庫');
  const go = async (id: 'tab-back' | 'tab-forward') => {
    await expect.poll(() => menuEnabled(app, id)).toBe(true);
    await clickMenu(app, id);
  };
  await go('tab-back');
  await expect(pageTitle(page)).toHaveText('全部作品');
  await expect(forwardButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await go('tab-back');
  await expect(titleField(page)).toHaveValue('作品乙');
  await go('tab-forward');
  await expect(pageTitle(page)).toHaveText('全部作品');
  await go('tab-forward');
  await expect(pageTitle(page)).toHaveText('素材庫');
  await expect.poll(() => menuEnabled(app, 'tab-forward')).toBe(false);
});

test('頂列左邊的標題不被視窗按鈕蓋住：側欄收起的每一頁、大圖預覽（QC-153）', async ({
  desktop,
}) => {
  const { page, app, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await backend.client.assets.upload({
    data: await pngBytes(640, 480, '#5E4130'),
    filename: 'desk.png',
  });
  await page.reload();
  await chrome(page).getByRole('button', { name: /側欄/ }).click();
  const buttonsEnd = async () => {
    const b = await chrome(page).boundingBox();
    if (b === null) throw new Error('no box');
    return b.x + b.width;
  };

  await test.step('側欄收成圖示列：每一頁的標題都在按鈕右邊', async () => {
    if (V2) {
      // v2: the buttons sit in the 44 px top bar and every page starts below it, so a title
      // is clear of them by being under the bar (its row is no longer the top row).
      for (const name of ['全部作品', '未分類', 'Agent 提案'] as const) {
        await nav(page)
          .getByRole('button', { name: new RegExp(`^${name}`) })
          .first()
          .click();
        await expect
          .poll(async () => (await pageTitle(page).boundingBox())?.y ?? 0, { message: name })
          .toBeGreaterThanOrEqual(44);
      }
      for (const name of ['匯入任務', 'AI 工作台', 'Prompt', '回收站', '設定', '素材庫'] as const) {
        await goTo(page, name);
        await expect
          .poll(async () => (await pageTitle(page).boundingBox())?.y ?? 0, { message: name })
          .toBeGreaterThanOrEqual(44);
      }
      return;
    }
    for (const name of [
      '全部作品',
      '未分類',
      'Agent 提案',
      '匯入任務',
      'AI 工作台',
      'Prompt',
      '回收站',
      '設定',
      '素材庫',
    ]) {
      await nav(page)
        .getByRole('button', { name: new RegExp(`^${name}`) })
        .first()
        .click();
      await expect
        .poll(async () => (await pageTitle(page).boundingBox())?.x ?? 0, { message: name })
        .toBeGreaterThanOrEqual(await buttonsEnd());
    }
  });

  await test.step('大圖預覽蓋住整個視窗：檔名在紅綠燈右邊；全螢幕時回到左緣', async () => {
    await page.locator('button.atile', { hasText: 'desk.png' }).focus();
    await page.keyboard.press(' ');
    const preview = page.getByRole('dialog', { name: /大圖預覽/ });
    const file = preview.locator('.lightbox__name');
    await expect(file).toBeVisible();
    await expect.poll(async () => (await file.boundingBox())?.x ?? 0).toBeGreaterThanOrEqual(84);
    await sendFullscreen(app, true);
    await expect.poll(async () => (await file.boundingBox())?.x ?? 0).toBeLessThan(40);
    await sendFullscreen(app, false);
  });
});
