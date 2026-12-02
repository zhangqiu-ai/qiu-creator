import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * The v2 page keeps the window's height and scrolls inside (QC-180 follow-up):
 * with the sidebar one column beside the top bar and the page, the page column
 * must not grow to its content, or nothing past the first screen can be
 * reached. 作品庫 with more than one page: the wheel scrolls it and the next
 * page loads.
 */

/** The page's scroll box: [its height, its content's height, how far it is scrolled]. */
const box = (page: Page) =>
  page.evaluate<[number, number, number]>(
    "(() => { const el = document.querySelector('main.page .page__scroll'); return [el.clientHeight, el.scrollHeight, el.scrollTop]; })()",
  );

test('v2 頁面在視窗高度內捲動：作品庫用滾輪捲到底會載入下一頁', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  for (let i = 0; i < 90; i += 1)
    await backend.client.works.create({
      title: `第 ${String(i + 1)} 篇`,
      markdown: '笔记。\n',
      source: 'mac-app',
    });
  const nav = page.getByRole('navigation', { name: '主導航' });
  await expect(nav).toBeVisible();
  await switchToV2(page);
  await nav
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  const cards = page.locator('.card-grid .wcard');
  await expect(cards.first()).toBeVisible();
  const loaded = await cards.count();

  const [height, content] = await box(page);
  expect(height).toBeLessThan(900);
  expect(content).toBeGreaterThan(height);

  await page.mouse.move(800, 500);
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 4000);
  await expect.poll(async () => (await box(page))[2]).toBeGreaterThan(0);
  await expect.poll(() => cards.count()).toBeGreaterThan(loaded);
});
