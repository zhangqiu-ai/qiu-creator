import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';

/** The DOM members these checks read (the e2e project has no DOM types). */
interface El {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollWidth: number;
  clientWidth: number;
  getAttribute: (name: string) => string | null;
  getBoundingClientRect: () => { top: number };
}

/*
 * QC-161 M2-2: the v2 shared components in 元件總覽 (設定 › 關於, development
 * runs in v2 only). The adaptive toolbar collapses by its container's width
 * in the order of DESIGN.md 「自適應收合」 (spacing, icons only, 更多, whole
 * groups wrap), 「更多」 works from the keyboard, and cut-off card and row
 * text shows whole in a tip on hover and on keyboard focus.
 * QC161_SHOTS=<dir> saves the gallery for the side-by-side with the prototype.
 */

async function shot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env['QC161_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await target.screenshot({ path: path.join(dir, `m2-2-${name}.png`) });
}

const nav = (page: Page) => page.getByRole('navigation', { name: '主導航' });

async function openGallery(page: Page): Promise<Locator> {
  await nav(page).getByRole('button', { name: '設定', exact: true }).click();
  await page
    .getByRole('navigation', { name: '設定分類' })
    .getByRole('button', { name: '關於' })
    .click();
  await page.getByRole('button', { name: '開啟元件總覽' }).click();
  const gallery = page.getByRole('dialog', { name: '元件總覽 · v2' });
  await expect(gallery).toBeVisible();
  return gallery;
}

/** The demo frame set `width` wide (its toolbar is 14px narrower: padding and border). */
const frame = (gallery: Locator, demo: string, width: number) =>
  gallery.locator(`[data-demo="${demo}"] .ui-demo__box[data-frame="${String(width)}"]`);

/** Tops of the visible toolbar buttons, grouped into rows. */
async function rows(toolbar: Locator): Promise<number[]> {
  const tops = await toolbar
    .locator('button')
    .evaluateAll((els) =>
      els.map((n) => Math.round((n as unknown as El).getBoundingClientRect().top)),
    );
  const counts = new Map<number, number>();
  for (const top of tops) counts.set(top, (counts.get(top) ?? 0) + 1);
  return [...counts.values()];
}

test('v2 共用元件：自適應工具列依容器寬度收合、「更多」可用鍵盤、截斷文字有完整提示（QC-161 M2-2）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(nav(page)).toBeVisible();
  // Switching reloads the window, which ends this evaluation.
  await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
  await expect(nav(page)).toBeVisible();
  const gallery = await openGallery(page);

  await test.step('截圖：元件總覽淺色與深色', async () => {
    await gallery.locator('.ui-sheet__body').evaluate((n) => {
      (n as unknown as El).scrollTop = 0;
    });
    // The Token board's component area: buttons down to the mode switch.
    const top = await gallery.getByRole('region', { name: '按鈕' }).boundingBox();
    const end = await gallery.getByRole('region', { name: '模式切換' }).boundingBox();
    const dir = process.env['QC161_SHOTS'];
    const rowsShot = async (name: string) => {
      if (dir === undefined || dir === '' || top === null || end === null) return;
      await page.screenshot({
        path: path.join(dir, `m2-2-${name}.png`),
        clip: { x: top.x - 12, y: top.y - 12, width: 760, height: end.y + end.height - top.y + 24 },
      });
    };
    await shot(page, 'gallery-light');
    await rowsShot('components-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(28, 28, 32)');
    await shot(page, 'gallery-dark');
    await rowsShot('components-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    for (const [name, file] of [
      ['自適應工具列', 'toolbar'],
      ['卡片與清單（截斷時顯示完整內容）', 'cards'],
    ] as const) {
      const sec = gallery.getByRole('region', { name });
      await sec.scrollIntoViewIfNeeded();
      await shot(sec, file);
    }
  });

  await test.step('按鈕、輸入框、狀態、儲存狀態、膠囊、模式切換照 Token 畫板', async () => {
    const primary = gallery.getByRole('button', { name: '主要', exact: true });
    await expect(primary).toHaveCSS('height', '32px');
    await expect(primary).toHaveCSS('background-color', 'rgb(36, 36, 41)');
    await expect(gallery.getByRole('button', { name: 'AI', exact: true })).toHaveCSS(
      'color',
      'rgb(108, 88, 168)',
    );
    await expect(gallery.getByRole('button', { name: '更多', exact: true }).first()).toHaveCSS(
      'width',
      '32px',
    );
    await expect(gallery.getByRole('textbox', { name: '單行輸入' })).toHaveCSS('height', '36px');
    const error = gallery.getByRole('textbox', { name: '錯誤' });
    await expect(error).toHaveAttribute('aria-invalid', 'true');
    await expect(error).toHaveCSS('border-top-color', 'rgb(180, 35, 35)');
    for (const label of ['資料就緒', '待完善', '有阻塞', '未配置', '處理中'])
      await expect(gallery.locator('.ui-status', { hasText: label })).toHaveCount(1);
    for (const label of ['已儲存', '未儲存', '儲存中', '儲存失敗', '版本衝突', '唯讀'])
      await expect(gallery.getByRole('status').filter({ hasText: label })).toHaveCount(1);
    await gallery.getByRole('button', { name: '重試' }).click();
    await expect(gallery.locator('.ui-gallery__log')).toHaveText('已按「重試」');
    await gallery.getByRole('button', { name: '移除標籤「標籤」' }).click();
    await expect(gallery.locator('.ui-tag')).toHaveCount(0);
    const modes = gallery.getByRole('radiogroup', { name: '模式' });
    await expect(modes.getByRole('radio', { name: '創作' })).toBeChecked();
    await modes.getByRole('radio', { name: '創作' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(modes.getByRole('radio', { name: '適配' })).toBeChecked();
  });

  await test.step('編輯器工具列：先縮間距，<700、<560、<440 依序收進「更多」，最窄整組換行', async () => {
    const at = (w: number) => frame(gallery, 'editor', w).getByRole('toolbar', { name: '格式' });
    const shown = (w: number) =>
      at(w)
        .locator('[data-item]')
        .evaluateAll<string[], unknown>((els) =>
          els.map((n) => (n as unknown as El).getAttribute('data-item') ?? ''),
        );
    await expect(frame(gallery, 'editor', 720)).toHaveCount(1);
    await expect(gallery.locator('[data-demo="editor"] .ui-tb-frame[data-tight]')).not.toHaveCount(
      0,
    );
    expect(await shown(720)).toEqual([
      'undo',
      'redo',
      'paragraph',
      'bold',
      'italic',
      'underline',
      'bullets',
      'numbers',
      'link',
      'insert',
    ]);
    expect(await shown(640)).toEqual([
      'undo',
      'redo',
      'paragraph',
      'bold',
      'italic',
      'bullets',
      'link',
      'insert',
      'more',
    ]);
    expect(await shown(500)).toEqual([
      'undo',
      'redo',
      'paragraph',
      'bold',
      'italic',
      'insert',
      'more',
    ]);
    expect(await shown(400)).toEqual(['undo', 'redo', 'paragraph', 'insert', 'more']);
    for (const w of [720, 640, 500, 400]) expect(await rows(at(w))).toHaveLength(1);
    // Narrowest: whole groups wrap, never one button alone on a line, no sideways scroll.
    const wrapped = await rows(at(220));
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.every((n) => n >= 2)).toBe(true);
    await expect(
      at(220).locator('[data-slot="toolbar-separator"]:not([data-line-end])'),
    ).toHaveCount(
      (await at(220).locator('[data-slot="toolbar-separator"]').count()) - (wrapped.length - 1),
    );
    const box = frame(gallery, 'editor', 220);
    expect(
      await box.evaluate(
        (n) => (n as unknown as El).scrollWidth <= (n as unknown as El).clientWidth,
      ),
    ).toBe(true);
  });

  await test.step('「更多」用鍵盤打開並執行收進去的項目', async () => {
    const more = frame(gallery, 'editor', 400).getByRole('button', { name: '更多' });
    await more.focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText([
      '粗體',
      '斜體',
      '底線',
      '清單',
      '編號清單',
      '連結',
    ]);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect(gallery.locator('.ui-gallery__log')).toHaveText('已按「斜體」');
    await expect(more).toBeFocused();
  });

  await test.step('動作工具列：有名稱的先只留圖示（名稱進提示），再收進「更多」', async () => {
    const at = (w: number) =>
      frame(gallery, 'actions', w).getByRole('toolbar', { name: '作品動作' });
    const improve = (w: number) => at(w).getByRole('button', { name: 'AI 智能完善' });
    await expect(improve(640)).toContainText('AI 智能完善');
    await expect(improve(500)).not.toContainText('AI 智能完善');
    await expect(improve(500)).toHaveAttribute('data-tip', 'AI 智能完善');
    await expect(at(400).getByRole('button', { name: '歷史' })).toHaveCount(0);
    await expect(at(320).getByRole('button', { name: '同步到其他平台' })).toHaveCount(0);
    await expect(at(320).getByRole('button', { name: '更多' })).toHaveCount(1);
  });

  await test.step('截斷的卡片與清單：滑過或鍵盤聚焦顯示完整標題，沒截斷的不顯示', async () => {
    const long =
      '阳台种番茄的第一个夏天：从一粒种子到二十斤果实，选种、育苗、搭架、授粉与病虫害防治的完整记录';
    const card = gallery.locator('.ui-card').filter({ hasText: '阳台种番茄' });
    await card.scrollIntoViewIfNeeded();
    const tip = page.locator('.tip.ui-tip-full:popover-open');
    await card.hover();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(long);
    await shot(page, 'card-tip');
    await page.mouse.move(0, 0);
    await expect(tip).toBeHidden();
    // Keyboard: Tab onto the long row from the card before it.
    const row = gallery.locator('.ui-row').filter({ hasText: '阳台种番茄' });
    await gallery.locator('.ui-card').last().focus();
    await page.keyboard.press('Tab');
    await expect(row).toBeFocused();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(long);
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    // Nothing cut off: no tip.
    await gallery.locator('.ui-row').filter({ hasText: '周末腌一坛泡菜' }).hover();
    await page.waitForTimeout(800);
    await expect(tip).toBeHidden();
  });

  await test.step('版面檢查（QC-159）：760 與 1440 寬，元件總覽各段沒有禁止的結果', async () => {
    await page.mouse.move(0, 0);
    for (const width of [1440, 760]) {
      await page.setViewportSize({ width, height: 900 });
      const body = gallery.locator('.ui-sheet__body');
      const height = await body.evaluate((n) => (n as unknown as El).scrollHeight);
      const view = await body.evaluate((n) => (n as unknown as El).clientHeight);
      for (let top = 0; top < height; top += view - 40) {
        await body.evaluate((n, y) => {
          (n as unknown as El).scrollTop = y;
        }, top);
        await settle(page);
        expect(await checkLayout(page), `${String(width)} @ ${String(top)}`).toEqual([]);
      }
    }
  });
});
