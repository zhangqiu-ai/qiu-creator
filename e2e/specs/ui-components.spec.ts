import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { PACKAGED, switchToV2 } from '../fixtures/shell.js';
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
 * runs in v2 only). The adaptive toolbar collapses only when its content
 * does not fit its container, in the order of DESIGN.md 「自適應收合」
 * (spacing, icons only, 更多, whole groups wrap), 「更多」 works from the keyboard, and cut-off card and row
 * text shows whole in a tip on hover and on keyboard focus.
 * QC161_SHOTS=<dir> saves the gallery for the side-by-side with the prototype.
 * The packaged app has no 元件總覽 (devToolsShown, QC-161 M7): there the test
 * checks that 關於 shows neither it nor the design sample, and says which specs
 * cover the same components in the app itself.
 */

async function shot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env['QC161_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await target.screenshot({ path: path.join(dir, `m2-2-${name}.png`) });
}

/** What the sweep reads (the e2e project has no DOM types). */
interface Node2 {
  style: { width: string };
  clientWidth: number;
  scrollWidth: number;
  textContent: string | null;
  children: ArrayLike<Node2>;
  getAttribute: (name: string) => string | null;
  hasAttribute: (name: string) => boolean;
  querySelector: (selector: string) => Node2 | null;
  querySelectorAll: (selector: string) => ArrayLike<Node2>;
  getBoundingClientRect: () => { left: number; right: number; top: number };
}

interface Snap {
  available: number;
  step: number;
  tight: boolean;
  wraps: boolean;
  content: number;
  previous: number | null;
  actual: number;
  rows: number[];
  labelled: number;
  more: boolean;
  overflow: boolean;
}

/** Read one toolbar's state and its real layout. */
const snap = (box: Locator): Promise<Snap> =>
  box.evaluate((n) => {
    const root = n as unknown as Node2;
    const frame = root.querySelector('.ui-tb-frame');
    const bar = root.querySelector('[data-slot="toolbar"]');
    if (frame === null || bar === null) throw new Error('no toolbar');
    const kids = Array.from(bar.children).map((k) => k.getBoundingClientRect());
    const buttons = Array.from(bar.querySelectorAll('button')).map((b) =>
      Math.round(b.getBoundingClientRect().top),
    );
    const counts = new Map<number, number>();
    for (const top of buttons) counts.set(top, (counts.get(top) ?? 0) + 1);
    const num = (name: string) => Number(frame.getAttribute(name) ?? 'NaN');
    return {
      available: frame.clientWidth,
      step: num('data-step'),
      tight: frame.hasAttribute('data-tight'),
      wraps: frame.hasAttribute('data-wraps'),
      content: num('data-content'),
      previous: frame.hasAttribute('data-previous') ? num('data-previous') : null,
      actual: Math.max(...kids.map((r) => r.right)) - Math.min(...kids.map((r) => r.left)),
      rows: [...counts.values()],
      labelled: bar.querySelectorAll('.ui-btn__label').length,
      more: bar.querySelector('[data-item="more"]') !== null,
      overflow: root.scrollWidth > root.clientWidth,
    };
  });

/**
 * Narrow a demo frame from `from` to `to`, checking the collapse at every width:
 * steps only ever advance; a step is taken only when the one before did not fit
 * (no early collapse); unwrapped, the toolbar is one line and its own estimate
 * matches the real layout; wrapped, no line is left with a single button. The
 * four stages appear in order. Screenshots just before and after each stage.
 */
async function sweep(page: Page, box: Locator, name: string, from: number, to: number) {
  const setWidth = async (w: number) => {
    await box.evaluate((n, px) => {
      (n as unknown as Node2).style.width = `${String(px)}px`;
    }, w);
    await page.evaluate(
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))',
    );
  };
  const firstAt: Record<'tight' | 'icon' | 'more' | 'wrap', number | null> = {
    tight: null,
    icon: null,
    more: null,
    wrap: null,
  };
  let before: Snap | null = null;
  let start: Snap | null = null;
  await page.mouse.move(0, 0);
  for (let w = from; w >= to; w -= 2) {
    await setWidth(w);
    const now = await snap(box);
    const where = `${name} @ ${String(w)}`;
    start ??= now;
    expect(now.overflow, where).toBe(false);
    if (before !== null) expect(now.step, where).toBeGreaterThanOrEqual(before.step);
    if (now.step > 0) expect(now.previous ?? 0, where).toBeGreaterThan(now.available - 1);
    if (now.wraps)
      expect(
        now.rows.every((count) => count >= 2),
        where,
      ).toBe(true);
    else {
      expect(now.rows, where).toHaveLength(1);
      expect(Math.abs(now.content - now.actual), where).toBeLessThanOrEqual(2);
      expect(now.actual, where).toBeLessThanOrEqual(now.available);
    }
    const stage =
      firstAt.tight === null && now.tight
        ? 'tight'
        : firstAt.icon === null && now.labelled < start.labelled
          ? 'icon'
          : firstAt.more === null && now.more
            ? 'more'
            : firstAt.wrap === null && now.rows.length > 1
              ? 'wrap'
              : null;
    if (stage !== null) {
      firstAt[stage] = w;
      await setWidth(w + 2);
      await shot(box, `${name}-${stage}-before-${String(w + 2)}`);
      await setWidth(w);
      await shot(box, `${name}-${stage}-after-${String(w)}`);
    }
    before = now;
  }
  await box.evaluate((n) => {
    (n as unknown as Node2).style.width = '';
  });
  return firstAt;
}

const nav = (page: Page) => page.getByRole('navigation', { name: '主導航' });

async function openGallery(page: Page): Promise<Locator> {
  await goTo(page, '設定');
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

test('v2 共用元件：自適應工具列依容器寬度收合、「更多」可用鍵盤、截斷文字有完整提示（QC-161 M2-2）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await expect(nav(page)).toBeVisible();

  if (PACKAGED) {
    await test.step('打包版：設定 › 關於只有「使用舊版介面」，沒有「開啟元件總覽」和設計樣本', async () => {
      await goTo(page, '設定');
      await page
        .getByRole('navigation', { name: '設定分類' })
        .getByRole('button', { name: '關於' })
        .click();
      await expect(page.getByRole('switch', { name: '使用舊版介面' })).toBeVisible();
      await expect(page.getByRole('button', { name: '開啟元件總覽' })).toHaveCount(0);
      await expect(page.getByRole('dialog', { name: '元件總覽 · v2' })).toHaveCount(0);
      await expect(page.getByRole('region', { name: '設計樣本 · v2 token' })).toHaveCount(0);
    });
    test.info().annotations.push({
      type: 'covered in the packaged app by',
      description:
        'adapt-v2.spec.ts:284（適配模式列的自適應工具列：從寬到窄、放得下不收、收進「更多」）、editor-v2.spec.ts:322（窄時編輯器工具列收進「更多」）、pages-v2.spec.ts:29（截斷的標題滑過或聚焦顯示全文）。用鍵盤打開「更多」和逐段收合的順序只在元件總覽裡測（開發版）',
    });
    return;
  }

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

  await test.step('編輯器工具列：放得下就不收；放不下才依序縮間距 → 只留圖示 → 「更多」 → 整組換行', async () => {
    const box = gallery.locator('[data-demo="editor"] .ui-demo__box[data-frame="resizable"]');
    await box.scrollIntoViewIfNeeded();
    const at = await sweep(page, box, 'editor', 640, 100);
    expect(at.tight).not.toBeNull();
    expect(at.icon).not.toBeNull();
    expect(at.more).not.toBeNull();
    expect(at.wrap).not.toBeNull();
    expect(at.tight ?? 0).toBeGreaterThan(at.icon ?? 0);
    expect(at.icon ?? 0).toBeGreaterThan(at.more ?? 0);
    expect(at.more ?? 0).toBeGreaterThan(at.wrap ?? 0);
    // Wide enough for everything: nothing collapsed, labels shown.
    const wide = await snap(frame(gallery, 'editor', 480));
    expect(wide.step).toBe(0);
    await expect(frame(gallery, 'editor', 480).getByRole('button', { name: '段落' })).toContainText(
      '段落',
    );
  });

  await test.step('「更多」用鍵盤打開並執行收進去的項目', async () => {
    const more = frame(gallery, 'editor', 140).getByRole('button', { name: '更多' });
    await more.focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    // 底線 and 編號清單 go first (board 04 ③); the menu lists them in toolbar order.
    const items = await menu.getByRole('menuitem').allTextContents();
    expect(items).toContain('底線');
    expect(items).toContain('編號清單');
    const order = ['粗體', '斜體', '底線', '清單', '編號清單', '連結'];
    expect(items).toEqual(order.filter((x) => items.includes(x)));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect(gallery.locator('.ui-gallery__log')).toHaveText(`已按「${items[1] ?? ''}」`);
    await expect(more).toBeFocused();
  });

  await test.step('動作工具列：同樣的順序；只留圖示時名稱進提示', async () => {
    const box = frame(gallery, 'actions', 420);
    await box.scrollIntoViewIfNeeded();
    // Down to just below where its last step stops fitting (91px of content):
    // narrower than that, its lone ✦ group would sit on a line by itself.
    const at = await sweep(page, box, 'actions', 420, 106);
    expect(at.icon).not.toBeNull();
    expect(at.more).not.toBeNull();
    expect(at.tight ?? 0).toBeGreaterThan(at.icon ?? 0);
    expect(at.icon ?? 0).toBeGreaterThan(at.more ?? 0);
    const narrow = frame(gallery, 'actions', 160).getByRole('toolbar', { name: '作品動作' });
    const improve = narrow.getByRole('button', { name: 'AI 智能完善' });
    await expect(improve).not.toContainText('AI 智能完善');
    await expect(improve).toHaveAttribute('data-tip', 'AI 智能完善');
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
    // At this width the row's title fits and only its project is cut: the tip has just that,
    // and 「1,286 字 · 昨天 15:20」 shows whole beside it (QC-161 M2-3).
    await expect(tip).toHaveText('阳台种菜与城市小空间园艺实验记录（二〇二六年春夏季）');
    await expect(row.locator('.ui-meta__detail')).toHaveText('1,286 字 · 昨天 15:20');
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
