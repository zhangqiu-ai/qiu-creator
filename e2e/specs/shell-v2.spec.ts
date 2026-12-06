import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M2-3, QC-180: the v2 frame (PT-20261130-003 boards 03, 04 ①, V-01).
 * The sidebar is one column from the window's top to its foot (its first row
 * under the traffic lights, ‹ › and the toggle); the 44 px top bar beside it
 * holds the work tabs on every page and the active work's save state. The
 * sidebar is 搜尋 (⌘K, the one search) and 新建 (⌘N), then 作品 (回收站 last,
 * with its count), 項目 and 工具, and 設定 at its foot; 匯入任務 and Prompt
 * are reached from 素材庫 and AI 工作台. ⌘K, ⇧⌘K and ⌘N change only in v2:
 * switching back to v1 brings the old keys back. The width is dragged or keyed and kept under v2's own
 * key. QC161_SHOTS=<dir> saves shots for the side-by-side with the prototype.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC161_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(dir, `m2-3-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const top = (page: Page): Locator => page.getByRole('banner', { name: '頂列' });
const tabs = (page: Page): Locator => top(page).getByRole('tablist', { name: '已開啟的作品' });
const lib = (page: Page) =>
  nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();

async function toV2(page: Page): Promise<void> {
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await expect(nav(page)).toBeVisible();
}

async function selectText(page: Page, text: string): Promise<void> {
  const found = await page.evaluate<boolean>(`(() => {
    const root = document.querySelector('.tab-pane:not([hidden]) .qc-md-editor__content');
    root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.textContent.indexOf(${JSON.stringify(text)});
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + ${String(text.length)});
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      window.dispatchEvent(new MouseEvent('mouseup'));
      return true;
    }
    return false;
  })()`);
  expect(found).toBe(true);
}

test('v2 外框：一整欄的側欄、頂列分頁、側欄資訊架構、⌘K 全域搜尋／⇧⌘K／⌘N、側欄寬度（QC-161 M2-3、QC-180）', async ({
  desktop,
}) => {
  test.setTimeout(180_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const project = await c.projects.create({ name: '阳台种菜' });
  await c.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: '# 阳台种番茄的第一个夏天\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n',
    source: 'mac-app',
    project_ids: [project.id],
  });
  await c.works.create({
    title: '周末腌一坛泡菜',
    markdown: '# 周末腌一坛泡菜\n',
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await toV2(page);

  await test.step('側欄：作品、項目、工具；匯入任務與 Prompt 不在側欄；計數只留未分類與 Agent 提案', async () => {
    await expect(nav(page).getByRole('group', { name: '作品' })).toBeVisible();
    await expect(nav(page).getByRole('group', { name: '工具' })).toBeVisible();
    await expect(nav(page).getByRole('button', { name: '素材庫', exact: true })).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'AI 工作台', exact: true })).toBeVisible();
    await expect(nav(page).getByRole('button', { name: /^匯入任務/ })).toHaveCount(0);
    await expect(nav(page).getByRole('button', { name: /^Prompt$/ })).toHaveCount(0);
    await expect(nav(page).getByRole('button', { name: '搜尋', exact: true })).toHaveAttribute(
      'aria-keyshortcuts',
      'Meta+K',
    );
    // QC-180: no workspace header; 回收站 is 作品's last row; 設定 is the foot's button.
    await expect(nav(page)).not.toContainText('我的工作區');
    const works = nav(page).getByRole('group', { name: '作品' });
    await expect(works.getByRole('button').last()).toHaveAccessibleName('回收站');
    await expect(
      nav(page).locator('.v2-sb__foot').getByRole('button', { name: '設定' }),
    ).toHaveAttribute('aria-keyshortcuts', 'Meta+Comma');
    // 全部作品's count is hidden; 未分類 keeps its own.
    await expect(
      nav(page)
        .getByRole('button', { name: /^全部作品/ })
        .locator('.sb__count'),
    ).toBeHidden();
    await expect(
      nav(page)
        .getByRole('button', { name: /^未分類/ })
        .locator('.sb__count'),
    ).toHaveText('1');
    await shot(page, 'library-1440');
  });

  await test.step('匯入任務從素材庫進，Prompt 從 AI 工作台進', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    await page.getByRole('button', { name: '匯入任務', exact: true }).click();
    await expect(page.getByRole('heading', { name: '匯入任務', level: 1 })).toBeVisible();
    await nav(page).getByRole('button', { name: 'AI 工作台', exact: true }).click();
    await page.getByRole('button', { name: 'Prompt 庫', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Prompt/, level: 1 })).toBeVisible();
  });

  await test.step('一整欄（QC-180）：側欄從視窗頂端到底；頂列與頁面從側欄右邊開始，沒有橫線穿過側欄', async () => {
    const side = await page.locator('.v2-frame__side').boundingBox();
    const bar = await top(page).boundingBox();
    expect(side?.y).toBe(0);
    expect(Math.round((side?.y ?? 0) + (side?.height ?? 0))).toBe(900);
    expect(Math.round(bar?.x ?? 0)).toBeGreaterThanOrEqual(
      Math.round((side?.x ?? 0) + (side?.width ?? 0)),
    );
  });

  await test.step('設定在側欄底部；外觀是設定的分類', async () => {
    await nav(page).locator('.v2-sb__foot').getByRole('button', { name: '設定' }).click();
    await page
      .getByRole('navigation', { name: '設定分類' })
      .getByRole('button', { name: '外觀' })
      .click();
    await expect(page.getByRole('heading', { name: '外觀', level: 1 })).toBeVisible();
  });

  await test.step('焦點框（QC-161 M2-4 總監第 1 點）：只用滑鼠時沒有；用鍵盤 Esc 關掉搜尋，焦點回到按鈕時才有', async () => {
    const opener = nav(page).getByRole('button', { name: '搜尋', exact: true });
    const ring = () =>
      opener.evaluate((n) =>
        (n as unknown as { matches: (s: string) => boolean }).matches(':focus-visible'),
      );
    await opener.click();
    const palette = page.getByRole('dialog', { name: '搜尋' });
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await ring()).toBe(true);
    await page.evaluate('document.activeElement && document.activeElement.blur()');
  });

  await test.step('頂列：作品分頁只在作品頁；別頁收成「已開 N 個作品」，從它的選單回到編輯器（QC-197）；頂列沒有儲存狀態（QC-196：只在狀態列）', async () => {
    await lib(page);
    await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
    await expect(tabs(page).getByRole('tab', { name: /阳台种番茄/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // QC-196: the save state is the work's status bar's, not the top bar's.
    await expect(
      page
        .locator('.tab-pane:not([hidden])')
        .getByRole('contentinfo', { name: '狀態列' })
        .locator('.ui-save'),
    ).toContainText('已儲存');
    await expect(top(page).locator('.ui-save')).toHaveCount(0);
    await shot(page, 'editor-1440');
    await lib(page);
    // QC-197: off the work pages the tabs fold into 「已開 N 個作品 ⌄」, whose menu goes back.
    await expect(tabs(page)).toBeHidden();
    const chip = top(page).getByRole('button', { name: /^已開 \d+ 個作品$/ });
    await expect(chip).toBeVisible();
    await expect(top(page).locator('.ui-save')).toHaveCount(0);
    await chip.click();
    await page
      .getByRole('menu', { name: '已開的作品' })
      .getByRole('menuitem', { name: /阳台种番茄/ })
      .click();
    await expect(page.locator('.tab-pane:not([hidden]) .qc-md-editor__content')).toBeVisible();
    await expect(tabs(page).getByRole('tab', { name: /阳台种番茄/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(chip).toBeHidden();
  });

  await test.step('⇧⌘K 在選取時打開 Prompt 快選；⌘K 改成全域搜尋作品', async () => {
    await selectText(page, '四棵番茄');
    await expect(page.getByRole('toolbar', { name: 'AI 工具' })).toBeVisible();
    // QC-161 M3: Prompt is in 問 AI, and ⇧⌘K opens it there.
    await page.keyboard.press('Meta+Shift+k');
    const ask = page.getByRole('dialog', { name: '問 AI' });
    await expect(ask.getByRole('combobox', { name: '搜尋 prompt，或直接輸入指令' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('toolbar', { name: '問 AI' }).getByRole('button', { name: /^Prompt/ }),
    ).toHaveAttribute('aria-keyshortcuts', 'Meta+Shift+K');
    await page.keyboard.press('Escape');
    await expect(ask).toHaveCount(0);
    // QC-180: ⌘K is the one search: works, projects, assets, prompts, 設定 and commands.
    await page.keyboard.press('Meta+k');
    const palette = page.getByRole('dialog', { name: '搜尋' });
    const field = palette.getByRole('combobox', { name: '搜尋' });
    await expect(field).toBeFocused();
    await page.keyboard.type('泡菜');
    const works = palette.getByRole('group', { name: '作品' });
    await expect(works.getByRole('option', { name: '周末腌一坛泡菜' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(palette).toHaveCount(0);
    await expect(tabs(page).getByRole('tab', { name: /周末腌一坛泡菜/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  await test.step('⌘N 在任何頁打開新建作品選單；選文章就開新分頁', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    // Off the work pages the tabs are folded away (QC-197): count them all the same.
    const before = await top(page)
      .getByRole('tablist', { name: '已開啟的作品', includeHidden: true })
      .getByRole('tab', { includeHidden: true })
      .count();
    expect(before).toBeGreaterThan(0);
    await page.keyboard.press('Meta+n');
    const menu = page.getByRole('menu', { name: '新建作品' });
    await expect(menu).toBeVisible();
    await shot(page, 'new-menu');
    await menu.getByRole('menuitem', { name: '文章' }).click();
    await expect(tabs(page).getByRole('tab')).toHaveCount(before + 1);
    // The new tab's editor replaces the old one in front.
    await expect(page.locator('.tab-pane:not([hidden])')).toHaveCount(1);
    await expect(page.locator('.tab-pane:not([hidden]) .qc-md-editor__content')).toBeVisible();
  });

  await test.step('側欄寬度：方向鍵調整，記在 v2 自己的鍵；⌃⌘S 收成 52 的圖示列', async () => {
    const side = page.locator('.v2-frame__side');
    expect(Math.round((await side.boundingBox())?.width ?? 0)).toBe(208);
    const handle = page.getByRole('separator', { name: '調整側欄寬度' });
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).toBe(224);
    await expect
      .poll(() => page.evaluate("localStorage.getItem('qc.v2.sidebar.width')"))
      .toBe('224');
    expect(await page.evaluate("localStorage.getItem('qc.sidebar.width')")).toBeNull();
    await page.keyboard.press('Control+Meta+s');
    await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).toBe(52);
    await expect(handle).toHaveAttribute('aria-disabled', 'true');
    await shot(page, 'rail-1440');
    await page.keyboard.press('Control+Meta+s');
    await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).toBe(224);
  });

  await test.step('分頁（畫板 04 ①、QC-197）：一路排到頂列右邊；先從 220 縮到 120 再捲動，捲動才有「⌄」；「＋」永遠在列上', async () => {
    // Before any extra tab: the tabs fit, no 「⌄」, nothing scrolls.
    await expect(top(page).locator('.tabbar__all')).toHaveCount(0);
    const start = await tabs(page).getByRole('tab').count();
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press('Meta+n');
      await page
        .getByRole('menu', { name: '新建作品' })
        .getByRole('menuitem', { name: '文章' })
        .click();
      await expect(tabs(page).getByRole('tab')).toHaveCount(start + 1 + i);
    }
    const total = start + 5;
    const seen = { shrunk: false };
    for (let width = 1600; width >= 760; width -= 16) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))',
      );
      const state = await page.evaluate<{
        shown: number;
        widths: number[];
        areaRight: number;
        endLeft: number;
        endRight: number;
        barRight: number;
        free: number | null;
        all: boolean;
        scrolls: boolean;
        active: { left: number; right: number } | null;
        strip: { left: number; right: number };
      }>(`(() => {
        const top = document.querySelector('.v2-top');
        const rect = (e) => e.getBoundingClientRect();
        const slots = [...top.querySelectorAll('.tab-slot')].map(rect);
        const area = rect(top.querySelector('.v2-top__tabs'));
        const end = rect(top.querySelector('.v2-top__end'));
        const plusEl = top.querySelector('.v2-top__new');
        const plus = plusEl.offsetWidth > 0 ? rect(plusEl) : null;
        const strip = top.querySelector('.tabbar__strip');
        const active = top.querySelector('[role="tab"][aria-selected="true"]');
        const s = rect(strip);
        return {
          shown: slots.length,
          widths: slots.map((r) => Math.round(r.width)),
          areaRight: area.right,
          endLeft: end.left,
          endRight: end.right,
          barRight: rect(top).right,
          free: plus === null ? null : area.right - plus.right,
          all: top.querySelector('.tabbar__all') !== null,
          scrolls: strip.scrollWidth > strip.clientWidth + 1,
          active: active === null ? null : { left: rect(active).left, right: rect(active).right },
          strip: { left: s.left, right: s.right },
        };
      })()`);
      const where = `${String(width)}: ${JSON.stringify(state)}`;
      // Every tab is in the bar (none left out); it scrolls once they are all 120.
      expect(state.shown, where).toBe(total);
      expect(Math.min(...state.widths), where).toBeGreaterThanOrEqual(119);
      expect(Math.max(...state.widths), where).toBeLessThanOrEqual(221);
      if (state.scrolls) expect(Math.max(...state.widths), where).toBeLessThanOrEqual(121);
      // QC-217: the tabs' area runs right up to the right sidebar toggle (#v2-top-end),
      // which ends at the bar's 12 px right padding; 「＋」 is always inside the tabs' area.
      expect(Math.abs(state.areaRight - state.endLeft), where).toBeLessThanOrEqual(1);
      expect(Math.abs(state.endRight - (state.barRight - 12)), where).toBeLessThanOrEqual(1);
      expect(state.free, where).not.toBeNull();
      expect(state.free ?? -1, where).toBeGreaterThanOrEqual(-0.5);
      // 「⌄」 only when they scroll (here, seven never fit at 120 beside 「＋」).
      expect(state.all, where).toBe(state.scrolls);
      // A tab narrower than 220 only when there is no room left beside 「＋」.
      if (state.widths.some((w) => w < 219)) {
        seen.shrunk = true;
        if (state.free !== null) expect(state.free, where).toBeLessThan(4);
      }
      // The active tab is scrolled into sight.
      expect(state.active, where).not.toBeNull();
      expect(state.active?.left ?? 0, where).toBeGreaterThanOrEqual(state.strip.left - 1);
      expect(state.active?.right ?? 0, where).toBeLessThanOrEqual(state.strip.right + 1);
    }
    expect(seen).toEqual({ shrunk: true });
    // 760: 「＋」 is still on the bar (QC-197), and 「⌄」 lists only the tabs.
    await expect
      .poll(async () =>
        Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0),
      )
      .toBe(52);
    await expect(top(page).locator('.v2-top__new')).toBeVisible();
    await top(page).locator('.tabbar__all-btn').click();
    const menu = page.getByRole('dialog', { name: '全部分頁' });
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText('新建作品');
    await shot(page, 'editor-760');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await top(page).locator('.v2-top__new button').click();
    await expect(page.getByRole('menu', { name: '新建作品' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: '新建作品' })).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('切回 v1：沒有頂列；⌘N 回到作品庫自己的新建選單', async () => {
    await page.evaluate("window.creatorhub.setShell('v1')").catch(() => undefined);
    await expect(page.locator('html')).not.toHaveAttribute('data-shell', { timeout: 15_000 });
    await expect(nav(page)).toBeVisible();
    await expect(page.getByRole('banner', { name: '頂列' })).toHaveCount(0);
    await lib(page);
    await page.keyboard.press('Meta+n');
    await expect(page.locator('.new-menu__pop')).toBeVisible();
    await expect(page.locator('.v2-menu')).toHaveCount(0);
    await page.keyboard.press('Escape');
  });
});

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

/** A failed URL import written straight into the temporary database. */
function insertFailedImport(desktop: Desktop, file: string, secondsAgo: number): string {
  const id = randomUUID();
  // Distinct times: the list is newest first, and two inserts can share a millisecond.
  const at = new Date(Date.now() - secondsAgo * 1000).toISOString();
  desktop.backend.db
    .prepare(
      `INSERT INTO import_jobs (id, method, status, progress, retry_count, created_at, updated_at,
       url, error_code, error, created_by)
     VALUES (?, 'url', 'failed', 0, 0, ?, ?, ?, 'timeout', 'detail', 'owner')`,
    )
    .run(id, at, at, `https://media.example.com/${file}`);
  return id;
}

test('v2 側欄：匯入失敗標在素材庫，數字跟匯入任務的「失敗」一致，收起時在提示裡（QC-161 M2-3、QC-180）', async ({
  desktop,
}) => {
  test.setTimeout(90_000);
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await toV2(page);
  const assets = nav(page).getByRole('button', { name: '素材庫', exact: true });
  const mark = assets.locator('.v2-sb__fail');

  await test.step('沒有失敗的匯入：素材庫沒有標記', async () => {
    await expect(assets).toBeVisible();
    await expect(mark).toHaveCount(0);
  });

  const first = insertFailedImport(desktop, 'one.mp4', 2);
  insertFailedImport(desktop, 'two.mp4', 1);

  await test.step('兩個失敗：素材庫標「2 失敗」，匯入任務的「失敗」也是 2', async () => {
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
    await expect(mark).toHaveText('2 失敗');
    await goTo(page, '匯入任務');
    const main = page.getByRole('main', { name: '匯入任務' });
    await expect(main.locator('.trow__name')).toHaveText(['two.mp4', 'one.mp4']);
    await expect(main.getByRole('group', { name: '狀態' }).locator('.seg__n')).toHaveText([
      '2',
      '0',
      '2',
      '0',
    ]);
    await shot(page, 'failed-imports');
  });

  await test.step('收起成圖示列：標記仍在，提示說幾個匯入失敗', async () => {
    await page.keyboard.press('Control+Meta+s');
    await expect(mark).toBeVisible();
    await assets.hover();
    await expect(page.getByRole('tooltip')).toHaveText('素材庫 · 2 個匯入失敗');
    await page.keyboard.press('Control+Meta+s');
  });

  await test.step('少一個失敗就少一，沒有失敗時標記消失', async () => {
    backend.db.prepare('DELETE FROM import_jobs WHERE id = ?').run(first);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
    await expect(mark).toHaveText('1 失敗');
    backend.db.prepare('DELETE FROM import_jobs').run();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
    await expect(assets).toBeVisible();
    await expect(mark).toHaveCount(0);
  });
});
