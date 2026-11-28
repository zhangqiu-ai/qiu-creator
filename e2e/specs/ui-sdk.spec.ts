import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-124: the App's menus, popovers, dialogs, the large preview, tabs, choices
 * and lists are UI SDK's parts (their data-slot says so), with the App's own
 * look. Set QC124_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC124_SHOTS'];
  if (dir === undefined || dir === '') return;
  // Popovers grow in under full motion: shoot once they have landed.
  await expect
    .poll(() =>
      page.evaluate<boolean>(
        "document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)",
      ),
    )
    .toBe(true);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc124-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });

test('UI SDK：選單、彈出層、對話框、大圖、分頁與單選都是 UI SDK 的部件', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1280, height: 800 });
  const ids: string[] = [];
  for (const [i, color] of ['#9E4428', '#3E4A57', '#5E7A8A'].entries()) {
    const up = await c.assets.upload({
      data: await pngBytes(600 + i, 800, color),
      filename: `walk-${String(i + 1)}.png`,
    });
    ids.push(up.asset.id);
  }
  await c.works.create({ title: '打包清單', markdown: '# 打包\n', source: 'mac-app' });
  await c.works.create({
    title: '散步筆記',
    markdown: '# 散步\n\n今天走了一段路。\n',
    source: 'mac-app',
  });
  await c.projects.create({ name: '城市散步' });
  await page.reload();

  await test.step('右鍵選單與子選單', async () => {
    await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
    await page.locator('.wcard').first().click({ button: 'right' });
    const menu = page.getByRole('menu', { name: /散步筆記/ });
    await expect(menu).toHaveAttribute('data-slot', 'menu-content');
    await menu.getByRole('menuitem', { name: '項目' }).hover();
    await expect(page.getByRole('menu', { name: '項目' })).toBeVisible();
    await shot(page, '1-context-submenu');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  });

  await test.step('新建選單與篩選彈出層', async () => {
    await page.keyboard.press('Meta+n');
    const create = page.getByRole('menu', { name: '新建作品' });
    await expect(create).toHaveAttribute('data-slot', 'menu-content');
    await shot(page, '2-new-menu');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '篩選' }).click();
    const filter = page.getByRole('dialog', { name: '篩選' });
    await expect(filter).toHaveAttribute('data-slot', 'popover-content');
    await expect(filter.getByRole('radiogroup').first()).toHaveAttribute(
      'data-slot',
      'radio-group',
    );
    await shot(page, '3-filter-popover');
    await page.keyboard.press('Escape');
    await expect(filter).toHaveCount(0);
  });

  await test.step('對話框', async () => {
    // Deleting several asks first.
    for (const i of [0, 1])
      await page
        .locator('.wcard')
        .nth(i)
        .click({ modifiers: ['Meta'] });
    await page.keyboard.press('Meta+Backspace');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveAttribute('data-slot', 'dialog-content');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await shot(page, '4-dialog');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  await test.step('大圖預覽', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    // The tile itself: the loading placeholders share the class and cannot take focus.
    await page.locator('button.atile').first().focus();
    await page.keyboard.press(' ');
    const viewer = page.getByRole('dialog', { name: /大圖預覽/ });
    await expect(viewer).toHaveAttribute('data-slot', 'dialog-content');
    await expect(viewer.locator('img[data-original="true"]')).toBeVisible({ timeout: 10_000 });
    await shot(page, '5-lightbox');
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
  });

  await test.step('設定：分頁與單選', async () => {
    await nav(page).getByRole('button', { name: '設定', exact: true }).click();
    const cats = page.getByRole('navigation', { name: '設定分類' });
    await cats.getByRole('button', { name: /^外觀/ }).click();
    await expect(page.getByRole('radiogroup', { name: '主題' })).toHaveAttribute(
      'data-slot',
      'radio-group',
    );
    await shot(page, '6-appearance-radios');
    await cats.getByRole('button', { name: /^AI 服務/ }).click();
    await expect(page.getByRole('tablist', { name: 'AI 服務' })).toHaveAttribute(
      'data-slot',
      'tabs-list',
    );
    await shot(page, '7-ai-services-tabs');
  });
});
