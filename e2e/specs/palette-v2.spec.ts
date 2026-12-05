import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-180: the one search (⌘K or the sidebar's 搜尋). It finds works by title
 * and text, projects, assets, prompts, 設定 pages and commands, in groups;
 * ↩ opens the highlighted one. Nothing is searched while an input method is
 * composing, only once the composition ends. Esc closes it at once, text in
 * the field or not, and focus goes back to what opened it.
 */

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/** Count the service's searches (works or assets with ?q=) as they arrive. */
function countSearches(server: Server): () => number {
  const handlers = server.listeners('request') as Handler[];
  let n = 0;
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && /^\/api\/v1\/(works|assets)\?.*\bq=/.test(req.url ?? '')) n += 1;
    for (const h of handlers) h.call(server, req, res);
  });
  return () => n;
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const palette = (page: Page): Locator => page.getByRole('dialog', { name: '搜尋' });
const field = (page: Page): Locator => palette(page).getByRole('combobox', { name: '搜尋' });
const group = (page: Page, name: string): Locator =>
  palette(page).getByRole('group', { name, exact: true });

test('v2 全域搜尋：作品、項目、素材、Prompt、設定、指令分組；↩ 打開；組字時不搜；Esc 一次就關（QC-180）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.projects.create({ name: '阳台种菜', color: 3 });
  await c.works.create({
    title: '京都红叶季五日散步路线',
    markdown: '第一天从岚山开始，中午吃番茄拉面。',
    source: 'mac-app',
  });
  await c.works.create({ title: '周末腌一坛泡菜', markdown: '泡菜。', source: 'mac-app' });
  const asset = (
    await c.assets.upload({ data: await pngBytes(200, 150, '#9E4428'), filename: '番茄苗.png' })
  ).asset;
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  const searches = countSearches(backend.app.server);

  await test.step('正文裡的字也找得到；分組；↩ 打開作品', async () => {
    await page.keyboard.press('Meta+k');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('拉面');
    await expect(
      group(page, '作品').getByRole('option', { name: '京都红叶季五日散步路线' }),
    ).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(palette(page)).toHaveCount(0);
    await expect(
      page.getByRole('tablist', { name: '已開啟的作品' }).getByRole('tab', { name: /京都红叶季/ }),
    ).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('項目、素材、設定、指令', async () => {
    await nav(page).getByRole('button', { name: '搜尋', exact: true }).click();
    await page.keyboard.type('阳台');
    await group(page, '項目').getByRole('option', { name: '阳台种菜' }).click();
    await expect(page.getByRole('heading', { name: '阳台种菜', level: 1 })).toBeVisible();

    await page.keyboard.press('Meta+k');
    await page.keyboard.type('番茄苗');
    await group(page, '素材').getByRole('option', { name: '番茄苗.png' }).click();
    await expect(page.locator(`.atile[data-asset-id="${asset.id}"]`)).toBeVisible();

    await page.keyboard.press('Meta+k');
    await page.keyboard.type('外觀');
    await group(page, '設定').getByRole('option', { name: '外觀' }).click();
    await expect(page.getByRole('heading', { name: '外觀', level: 1 })).toBeVisible();

    await page.keyboard.press('Meta+k');
    const tabs = page.getByRole('tablist', { name: '已開啟的作品' }).getByRole('tab');
    // Off the work pages the tabs are folded away (QC-197): count them all the same.
    const before = await page
      .getByRole('tablist', { name: '已開啟的作品', includeHidden: true })
      .getByRole('tab', { includeHidden: true })
      .count();
    await page.keyboard.type('新建文章');
    await group(page, '指令').getByRole('option', { name: '新建文章' }).click();
    await expect(tabs).toHaveCount(before + 1);
  });

  await test.step('組字時不送出搜尋，組字結束才搜', async () => {
    await page.keyboard.press('Meta+k');
    await expect(field(page)).toBeFocused();
    const cdp = await page.context().newCDPSession(page);
    const atStart = searches();
    for (const text of ['p', 'pa', 'pao', 'paoc', 'paocai'])
      await cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    // The field shows what is being composed…
    await expect(field(page)).toHaveValue('paocai');
    // …and longer than the 150 ms pause, still nothing searched while composing.
    await page.waitForTimeout(600);
    expect(searches()).toBe(atStart);
    await cdp.send('Input.insertText', { text: '泡菜' });
    await expect(group(page, '作品').getByRole('option', { name: '周末腌一坛泡菜' })).toBeVisible();
    expect(searches()).toBeGreaterThan(atStart);
  });

  await test.step('Esc 一次就關（欄位有字也一樣），焦點回到打開它的按鈕', async () => {
    await expect(field(page)).toHaveValue('泡菜');
    await page.keyboard.press('Escape');
    await expect(palette(page)).toHaveCount(0);
    await nav(page).getByRole('button', { name: '搜尋', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('无此作品xyz');
    await expect(palette(page)).toContainText('沒有找到「无此作品xyz」');
    await page.keyboard.press('Escape');
    await expect(palette(page)).toHaveCount(0);
    await expect(nav(page).getByRole('button', { name: '搜尋', exact: true })).toBeFocused();
  });

  await test.step('同一時間只有一列反白：滑鼠停在第 3 項，按 ↓ 之後只有第 4 項（QC-182）', async () => {
    await page.keyboard.press('Meta+k');
    await expect(field(page)).toBeFocused();
    const rows = palette(page).getByRole('option');
    await expect(rows.nth(3)).toBeVisible();
    await rows.nth(2).hover();
    await expect(rows.nth(2)).toHaveAttribute('data-highlighted');
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(3)).toHaveAttribute('data-highlighted');
    await expect(palette(page).locator('[role="option"][data-highlighted]')).toHaveCount(1);
    // Lit is what is drawn: only the fourth row has a background, the hovered third does not.
    const lit = await page.evaluate<number[]>(
      `[...document.querySelectorAll('.dialog.palette [role="option"]')].map((o, i) => [i, getComputedStyle(o).backgroundColor]).filter(([, c]) => c !== 'rgba(0, 0, 0, 0)').map(([i]) => i)`,
    );
    expect(lit).toEqual([3]);
    await page.keyboard.press('Escape');
  });
});
