import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-185: v2's 新建作品 menu is 作品庫's 新建 in v1. ⌘N opens it on 文章; each
 * type says what it is for and carries its number; the keys are at its foot;
 * 1–3 create that type at once. The same from the top bar's 「＋」.
 */

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const menu = (page: Page): Locator => page.getByRole('menu', { name: '新建作品' });
const tabs = (page: Page): Locator =>
  page.getByRole('tablist', { name: '已開啟的作品' }).getByRole('tab');

test('v2 新建作品：⌘N 停在「文章」、類型說明與數字、按鍵說明、1～3 直接建立（QC-185）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);

  await test.step('⌘N：焦點在文章，三項都有說明與數字，底部有按鍵說明', async () => {
    await page.keyboard.press('Meta+n');
    await expect(menu(page)).toBeVisible();
    const items = menu(page).getByRole('menuitem');
    await expect(items).toHaveCount(3);
    await expect(items.first()).toBeFocused();
    await expect(items.first()).toContainText('文章');
    const types: [string, string][] = [
      ['文章', 'Markdown 長文，可插入圖片'],
      ['貼圖', '一組圖片加標題與短描述'],
      ['視頻', '圍繞一支視頻組稿：封面、文案、AI 理解'],
    ];
    for (const [i, [name, hint]] of types.entries()) {
      const item = items.nth(i);
      await expect(item).toContainText(name);
      await expect(item).toContainText(hint);
      await expect(item.locator('kbd')).toHaveText(String(i + 1));
    }
    await expect(menu(page).locator('.pop__keys')).toContainText('↑↓ 選擇 · ↩ 建立');
    await expect(menu(page).locator('.pop__keys')).toContainText('1–3 直接選 · esc 關閉');
  });

  await test.step('按 2 建立貼圖，選單關閉', async () => {
    const before = await tabs(page).count();
    await page.keyboard.press('2');
    await expect(menu(page)).toHaveCount(0);
    await expect(tabs(page)).toHaveCount(before + 1);
    await expect
      .poll(async () => (await backend.client.works.list({ limit: 10 })).items.map((w) => w.type))
      .toEqual(['image']);
  });

  await test.step('頂列「＋」：同樣停在文章，按 3 建立視頻', async () => {
    await page
      .getByRole('banner', { name: '頂列' })
      .getByRole('button', { name: '新建作品' })
      .click();
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('3');
    await expect(menu(page)).toHaveCount(0);
    await expect
      .poll(async () =>
        (await backend.client.works.list({ limit: 10 })).items.map((w) => w.type).sort(),
      )
      .toEqual(['image', 'video']);
  });
});
