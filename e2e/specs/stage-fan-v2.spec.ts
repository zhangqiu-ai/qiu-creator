import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';
import {
  editorSide,
  expectSideOn,
  openFan,
  pickStage,
  showStage,
  sideTabEl,
  sideToggle,
  stageFan,
  stages,
} from '../fixtures/side.js';

/*
 * QC-197 / QC-217:
 * - The stage switcher is merged with the top-right primary button in the mode bar (.v2-stage-sw):
 *   hovering (120 ms in, 260 ms out), focusing, or pressing ⌥⌘1–3 expands it into 創作 / 適配 / 發布.
 * - The lower-left stage fan (.v2-fan) is gone.
 * - The right sidebar toggle lives at the top-right corner of the window top bar (.v2-top__end),
 *   symmetric with the left sidebar toggle; ⌥⌘0 and ⌃⌘1–6 are unchanged.
 * - The right sidebar header (.side__head) bottom border aligns with the main editor toolbar
 *   (.v2-edtb) bottom border (±1 px).
 * - Work tabs show only while a work is in front; on other pages they fold into 「已開 N 個作品 ⌄」.
 */

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
const tablist = (page: Page): Locator => page.getByRole('tablist', { name: '已開啟的作品' });
const chip = (page: Page): Locator => page.locator('.v2-top__open-btn');

/** The window's drag region at a point (see window-chrome.spec.ts: a later box wins). */
function dragsAt(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate<boolean>(`(() => {
    let drag = false;
    for (const el of document.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      const value = style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
      if ((value !== 'drag' && value !== 'no-drag') || style.visibility !== 'visible') continue;
      for (const b of el.getClientRects())
        if (${String(x)} >= b.left && ${String(x)} < b.right && ${String(y)} >= b.top && ${String(y)} < b.bottom)
          drag = value === 'drag';
    }
    return drag;
  })()`);
}

async function openWork(page: Page, title: string): Promise<void> {
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page).locator('main.editor')).toBeAttached();
  await expect(bar(page)).toBeVisible();
}

const TITLES = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];
const BODY = Array.from(
  { length: 20 },
  (_, i) => `第 ${String(i + 1)} 段：今年春天，我在六平米的阳台上种了四棵番茄。`,
).join('\n\n');

test('v2 階段切換合併至右上角主按鈕、側邊欄按鈕移至頂列右上角、右欄底線對齊、分頁只在編輯時顯示（QC-197 / QC-217）', async ({
  desktop,
}) => {
  test.setTimeout(180_000);
  const { page, backend } = desktop;
  for (const title of TITLES)
    await backend.client.works.create({
      title,
      markdown: `# ${title}\n\n${BODY}\n`,
      source: 'mac-app',
    });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  for (const title of TITLES) await openWork(page, title);
  const sw = stageFan(page);

  await test.step('版面結構：沒有左下角扇形；側邊欄開關在頂列右上角；右欄頁首底線與編輯工具列對齊', async () => {
    await expect(page.locator('.v2-fan')).toHaveCount(0);
    await expect(bar(page).getByRole('toolbar', { name: '檢查器' })).toHaveCount(0);
    await expect(bar(page).locator('[data-inspector]')).toHaveCount(0);
    // Sidebar toggle lives in the window top bar's right end (.v2-top__end), not in the mode bar.
    await expect(bar(page).locator('.v2-modebar__side')).toHaveCount(0);
    await expect(sideToggle(page)).toBeVisible();
    await expect(sideToggle(page)).toHaveAccessibleName('側邊欄');
    await expect(sideToggle(page)).toHaveAttribute('aria-keyshortcuts', 'Alt+Meta+0');
    await expect(editorSide(page).locator('.side__collapse')).toHaveCount(0);
    // Top bar has no stage radiogroup.
    await expect(page.locator('.v2-top').getByRole('radiogroup')).toHaveCount(0);
    await expect(page.locator('.v2-pill, .v2-top__pill-hit')).toHaveCount(0);
    // Right sidebar toggle is in the non-drag region at the top-right.
    const toggleBox = await sideToggle(page).boundingBox();
    if (toggleBox === null) throw new Error('no side toggle');
    expect(
      await dragsAt(page, toggleBox.x + toggleBox.width / 2, toggleBox.y + toggleBox.height / 2),
    ).toBe(false);
    // Right sidebar header bottom border aligns with the main editor toolbar bottom border (±1 px).
    if ((await sideToggle(page).getAttribute('aria-expanded')) !== 'true')
      await sideToggle(page).click();
    await expect(editorSide(page)).toBeVisible();
    const align = await page.evaluate<{ toolbar: number; sideHead: number }>(`(() => {
      const tb = document.querySelector('.tab-pane:not([hidden]) .v2-edtb').getBoundingClientRect();
      const sh = document.querySelector('.tab-pane:not([hidden]) > .side .side__head').getBoundingClientRect();
      return { toolbar: tb.bottom, sideHead: sh.bottom };
    })()`);
    expect(Math.abs(align.toolbar - align.sideHead), JSON.stringify(align)).toBeLessThanOrEqual(1);
    await sideToggle(page).click();
  });

  await test.step('右上角階段切換：預設顯示目前階段，懸停自動展開三階段並帶滑動高亮、離開收合，點擊切換階段', async () => {
    await page.mouse.move(400, 400);
    await expect(sw).not.toHaveAttribute('data-open', '');
    await expect(sw.locator('.v2-stage-sw__trigger')).toBeVisible();
    await expect(sw.locator('.v2-stage-sw__trigger')).toContainText('創作');
    // Hover expands into the 3-stage segmented control; gliding over stages shows hover highlight.
    await openFan(page);
    await expect(stages(page).getByRole('radio', { name: '創作' })).toBeChecked();
    await expect(stages(page).getByRole('radio', { name: '適配' })).toBeVisible();
    await expect(stages(page).getByRole('radio', { name: '發布' })).toBeVisible();
    await stages(page).getByRole('radio', { name: '適配' }).hover();
    await expect(sw.locator('.v2-stage-sw__hover')).toHaveAttribute('data-visible', '');
    // Moving away collapses back to the current stage trigger.
    await page.mouse.move(400, 400);
    await expect(sw).not.toHaveAttribute('data-open', '');
    // Clicking a stage switches mode AND keeps the dropdown open so the user can switch again (QC-219).
    await pickStage(page, '適配');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(sw).toHaveAttribute('data-open', '');
    await expect(sw.locator('.v2-stage-sw__trigger')).toContainText('適配');
    // Still open: click 發布 directly without re-opening.
    await stages(page).getByRole('radio', { name: '發布' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await expect(sw).toHaveAttribute('data-open', '');
    await expect(sw.locator('.v2-stage-sw__trigger')).toContainText('發布');
    // Moving away collapses the dropdown.
    await page.mouse.move(400, 400);
    await expect(sw).not.toHaveAttribute('data-open', '');
    await showStage(page, 'create');
    await page.mouse.move(400, 400);
    await expect(sw).not.toHaveAttribute('data-open', '');
  });

  await test.step('鍵盤：Esc 收合；⌥⌘1–3 換階段並展開 900ms 再收；⌘1–2 照舊跳分頁', async () => {
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    await page.evaluate(`{
      const log = (window.qcSw = []);
      const el = document.querySelector('.tab-pane:not([hidden]) .v2-stage-sw');
      new MutationObserver(() => log.push([el.hasAttribute('data-open'), performance.now()]))
        .observe(el, { attributes: true, attributeFilter: ['data-open'] });
      addEventListener('keydown', () => { window.qcKey = performance.now(); }, { capture: true, once: true });
    }`);
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(sw).toHaveAttribute('data-open', '');
    await expect(sw).not.toHaveAttribute('data-open', '');
    const log = await page.evaluate<[boolean, number][]>('window.qcSw');
    const pressed = await page.evaluate<number>('window.qcKey');
    const record = `key at ${String(pressed)}: ${JSON.stringify(log)}`;
    expect(
      log.map(([open]) => open),
      record,
    ).toEqual([true, false]);
    expect((log[1]?.[1] ?? 0) - pressed, record).toBeGreaterThanOrEqual(900);
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    // The key opens it for 900 ms only: rest the pointer on it so it stays open for the checks
    // below. Not openFan(), which does not hover while the key still holds it open.
    await sw.hover();
    await expect(sw).toHaveAttribute('data-open', '');
    await expect(stages(page).getByRole('radio', { name: '發布' })).toBeChecked();
    for (const [i, radio] of ['創作', '適配', '發布'].entries())
      await expect(stages(page).getByRole('radio', { name: radio })).toHaveAttribute(
        'aria-keyshortcuts',
        `Alt+Meta+${String(i + 1)}`,
      );
    await page.mouse.move(400, 400);
    await expect(sw).not.toHaveAttribute('data-open', '');
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await expect(sw).not.toHaveAttribute('data-open', '');
    // Esc closes when open.
    await openFan(page);
    await stages(page).getByRole('radio', { name: '創作' }).focus();
    await page.keyboard.press('Escape');
    await expect(sw).not.toHaveAttribute('data-open', '');
    await page.mouse.move(400, 400);
    // ⌘1 / ⌘2 still switch work tabs.
    await page.keyboard.press('Meta+1');
    await expect(tablist(page).getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Meta+2');
    await expect(tablist(page).getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('⌥⌘0 開關側邊欄回到上次的分頁；⌃⌘1–5 開到該分頁，再按一次收起', async () => {
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    const keys = [
      ['Control+Meta+Digit1', 'AI'],
      ['Control+Meta+Digit2', '素材'],
      ['Control+Meta+Digit3', '歷史'],
      ['Control+Meta+Digit4', '屬性'],
      ['Control+Meta+Digit5', '發布快覽'],
    ] as const;
    for (const [key, name] of keys) {
      await page.keyboard.press(key);
      await expectSideOn(page, name);
      await expect(sideTabEl(page, name)).toHaveAttribute(
        'aria-keyshortcuts',
        `Control+Meta+${key.slice(-1)}`,
      );
    }
    // The tab already in front: its key closes the sidebar.
    await page.keyboard.press('Control+Meta+Digit5');
    await expect(sideToggle(page)).toHaveAttribute('aria-expanded', 'false');
    // ⌃⌘6 is 提案, which is there only while a proposal waits: nothing happens now.
    await page.keyboard.press('Control+Meta+Digit6');
    await expect(sideToggle(page)).toHaveAttribute('aria-expanded', 'false');
    // ⌥⌘0 opens it on the last tab (發布快覽), and closes it.
    await page.keyboard.press('Alt+Meta+Digit0');
    await expectSideOn(page, '發布快覽');
    await page.keyboard.press('Alt+Meta+Digit0');
    await expect(sideToggle(page)).toHaveAttribute('aria-expanded', 'false');
  });

  await test.step('提示：開關寫上次的分頁與全部的鍵；分頁寫名稱與鍵', async () => {
    await expect(sideToggle(page)).toHaveAttribute(
      'data-tip',
      '打開側邊欄（上次：發布快覽）  ⌥⌘0\nAI ⌃⌘1 · 素材 ⌃⌘2 · 歷史 ⌃⌘3 · 屬性 ⌃⌘4 · 發布快覽 ⌃⌘5',
    );
    await sideToggle(page).hover();
    const tip = page.locator('.tip:popover-open');
    await expect(tip).toContainText('打開側邊欄（上次：發布快覽）');
    await expect(tip).toContainText('屬性 ⌃⌘4');
    expect(Math.round((await tip.boundingBox())?.height ?? 0)).toBeGreaterThan(30);
    await sideToggle(page).click();
    await expect(sideToggle(page)).toHaveAttribute('data-tip', '收起側邊欄  ⌥⌘0');
    await expect(sideTabEl(page, '歷史')).toHaveAttribute('data-tip', '歷史  ⌃⌘3');
    // 素材 (2nd tab) integrates AI 配圖 (first, default) and 本篇素材 (QC-218 / QC-221).
    await sideTabEl(page, '素材').click();
    const assetsSeg = pane(page).locator('.v2-assets-side__seg');
    await expect(assetsSeg.getByRole('radio', { name: 'AI 配圖' })).toBeChecked();
    await assetsSeg.getByRole('radio', { name: '素材' }).click();
    await expect(assetsSeg.getByRole('radio', { name: '素材' })).toBeChecked();
    await assetsSeg.getByRole('radio', { name: 'AI 配圖' }).click();
    await sideToggle(page).click();
    await page.mouse.move(700, 600);
  });

  await test.step('頂列：分頁排到右邊，「＋」與側邊欄按鈕永遠在列上（760 也是），拖曳區照常', async () => {
    const plus = await page.locator('.v2-top__new button').boundingBox();
    if (plus === null) throw new Error('no 「＋」');
    expect(await dragsAt(page, plus.x + plus.width / 2, plus.y + plus.height / 2)).toBe(false);
    expect(await dragsAt(page, plus.x + plus.width + 40, plus.y + plus.height / 2)).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press('Meta+n');
      await page
        .getByRole('menu', { name: '新建作品' })
        .getByRole('menuitem', { name: '文章' })
        .click();
    }
    await expect(bar(page)).toBeVisible();
    for (const width of [1440, 1100, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await page.mouse.move(width - 100, 400);
      await expect(page.locator('.v2-top__new button')).toBeVisible();
      await expect(sideToggle(page)).toBeVisible();
      const m = await page.evaluate<{
        tabs: number;
        plus: number;
        end: number;
        bar: number;
      }>(`(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return {
          tabs: r('.v2-top .tabbar').right,
          plus: r('.v2-top__new').right,
          end: r('.v2-top__end').right,
          bar: r('.v2-top').right,
        };
      })()`);
      const where = `${String(width)}: ${JSON.stringify(m)}`;
      expect(m.tabs, where).toBeGreaterThan(width / 2);
      expect(m.plus, where).toBeLessThanOrEqual(m.end);
      expect(Math.abs(m.end - (m.bar - 12)), where).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('離開作品頁：沒有分頁與側邊欄按鈕，只有「已開 N 個作品 ⌄」；選單回到作品；⌘1 開第一個', async () => {
    const count = await tablist(page).getByRole('tab').count();
    await goTo(page, '全部作品');
    await expect(tablist(page)).toBeHidden();
    await expect(page.locator('.v2-tabs__strip')).toHaveAttribute('inert', '');
    await expect(page.locator('.v2-top__new')).toBeHidden();
    await expect(page.locator('#v2-top-end')).toBeHidden();
    await expect(sideToggle(page)).toBeHidden();
    await expect(page.getByRole('button', { name: '開啟瀏覽器', exact: true })).toBeVisible();
    await expect(chip(page)).toBeVisible();
    await expect(chip(page)).toHaveAccessibleName(`已開 ${String(count)} 個作品`);
    await expect(chip(page)).toHaveAttribute('aria-haspopup', 'menu');
    const box = await chip(page).boundingBox();
    if (box === null) throw new Error('no 「已開 N 個作品」');
    expect(await dragsAt(page, box.x + box.width / 2, box.y + box.height / 2)).toBe(false);
    expect(await dragsAt(page, box.x + box.width + 60, box.y + box.height / 2)).toBe(true);
    await chip(page).click();
    const menu = page.getByRole('menu', { name: '已開的作品' });
    await expect(menu).toBeVisible();
    const items = menu.getByRole('menuitem');
    await expect(items).toHaveCount(count + 1);
    await expect(items.first()).toContainText(TITLES[0] ?? '');
    await expect(items.first()).toContainText('⌘1');
    await expect(items.nth(1)).toContainText('⌘2');
    await expect(items.last()).toHaveText('關閉全部作品分頁');
    await items.nth(1).click();
    await expect(bar(page)).toBeVisible();
    await expect(tablist(page)).toBeVisible();
    await expect(tablist(page).getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(chip(page)).toBeHidden();
    await expect(sideToggle(page)).toBeVisible();
    // ⌘1 from another page: to the first work, its tabs back.
    await goTo(page, '素材庫');
    await expect(tablist(page)).toBeHidden();
    await page.keyboard.press('Meta+1');
    await expect(bar(page)).toBeVisible();
    await expect(tablist(page).getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('關閉全部作品分頁：都關掉，「已開 N 個作品」跟著不見', async () => {
    await goTo(page, '全部作品');
    await chip(page).click();
    await page
      .getByRole('menu', { name: '已開的作品' })
      .getByRole('menuitem', { name: '關閉全部作品分頁' })
      .click();
    await expect(chip(page)).toHaveCount(0);
    await expect(tablist(page).getByRole('tab')).toHaveCount(0);
  });
});
