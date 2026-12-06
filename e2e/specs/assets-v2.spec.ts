import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-161 M6 (M3 design call 5, 檢查器 board): the assets inspector in v2 has
 * 這件作品, 圖片, 影片 and AI 生成 chips, a hint, and 匯入, 匯入任務 and 插入
 * at its foot. 插入 puts the chosen tile into the text; videos are listed in
 * an article but cannot go in it, which the inspector says.
 */

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

test('v2 素材檢查器：篩選圖片、影片、AI 生成，插入選中的那張、匯入任務（QC-161 M6）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.assets.upload({ data: await pngBytes(600, 400, '#9E4428'), filename: 'tomato.png' });
  const made = (
    await c.assets.upload({ data: await pngBytes(600, 400, '#3E4A57'), filename: 'ai-cover.png' })
  ).asset;
  // An AI image as the AI image tab leaves it: a row in asset_ai_sources.
  backend.db
    .prepare(
      `INSERT INTO asset_ai_sources (asset_id, job_id, candidate_index, work_id, provider, model,
        prompt, purpose, platform, aspect_ratio, generated_at)
       VALUES (?, ?, 0, NULL, 'openai', 'gpt-image', '阳台', 'image', NULL, '3:2', ?)`,
    )
    .run(made.id, randomUUID(), new Date().toISOString());
  const work = await c.works.create({
    title: '阳台番茄',
    markdown: '第一段。\n',
    source: 'mac-app',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台番茄' }).first().click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
  await showSideTab(page, '素材');
  await page
    .locator('.tab-pane:not([hidden]) .v2-assets-side__seg')
    .getByRole('radio', { name: '素材' })
    .click();
  const drawer = pane(page).getByRole('complementary', { name: '素材抽屜' });
  const tiles = drawer.getByRole('option');
  await expect(tiles).toHaveCount(2);

  await test.step('AI 生成：只剩 AI 做的那張', async () => {
    await drawer.getByRole('button', { name: 'AI 生成' }).click();
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toHaveAccessibleName(/ai-cover/);
    await drawer.getByRole('button', { name: 'AI 生成' }).click();
    await expect(tiles).toHaveCount(2);
  });

  await test.step('影片：列出來，但文章不能插，檢查器說明', async () => {
    await drawer.getByRole('button', { name: '影片' }).click();
    await expect(drawer).toContainText('這裡只能插入這件作品用的類型');
    await expect(drawer.getByRole('button', { name: '插入', exact: true })).toBeDisabled();
    await drawer.getByRole('button', { name: '圖片' }).click();
    await expect(tiles).toHaveCount(2);
  });

  await test.step('選一張再按插入：進正文', async () => {
    await drawer.getByRole('option', { name: /tomato/ }).focus();
    await drawer.getByRole('button', { name: '插入', exact: true }).click();
    await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('![');
  });

  await test.step('匯入任務：到匯入任務頁', async () => {
    await drawer.getByRole('button', { name: '匯入任務' }).click();
    await expect(page.getByRole('heading', { name: '匯入任務', level: 1 })).toBeVisible();
  });
});
