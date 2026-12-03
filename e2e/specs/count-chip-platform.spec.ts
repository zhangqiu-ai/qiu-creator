import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-186: a platform's count chip in an image post's or a video's editor (視頻號 10/9,
 * 視頻號 18/16) opens that platform: v1 brings the sidebar's 預覽 forward on it; v2 has
 * no 預覽 tab, so it goes to 適配 with that platform selected, as 發布快覽 does.
 * Both work types, so each editor's own chip is pressed.
 */

/** These specs stay in the shell they start in: QC_SHELL=v2 is the v2 lane. */
const V2 = process.env['QC_SHELL'] === 'v2';
const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const editor = (page: Page): Locator => pane(page).locator('main.editor, main.post, main.vw');

async function open(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
}

/** The platform the chip should have brought forward, as the shell shows it. */
async function expectPlatformShown(page: Page, platform: RegExp): Promise<void> {
  if (V2) {
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(
      pane(page).locator('.v2-platbar').getByRole('tab', { name: platform }),
    ).toHaveAttribute('aria-selected', 'true');
  } else {
    await expect(
      pane(page).locator('#preview-panel').getByRole('tab', { name: platform }),
    ).toHaveAttribute('aria-selected', 'true');
  }
}

test('貼圖的平台張數膠囊：開到那個平台（v1 預覽、v2 適配）（QC-186）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const images: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const up = await c.assets.upload({
      // Each its own colour: the same bytes are one asset, and a post lists an image once.
      data: await pngBytes(300, 400, `#${(0x300000 + i * 0x101010).toString(16)}`),
      filename: `p${String(i)}.png`,
    });
    images.push(up.asset.id);
  }
  const post = await c.works.create({
    title: '週末咖啡館探店',
    type: 'image',
    description: '三家店各有特色。',
    source: 'mac-app',
  });
  await c.works.patch(post.id, {
    base_revision: post.current_revision_id,
    images,
    cover: { asset_id: images[0] ?? '' },
  });
  await page.reload();
  await open(page, '週末咖啡館探店');
  const chip = editor(page)
    .getByRole('button', { name: /^視頻號 10\/9$/ })
    .first();
  await expect(chip).toBeVisible();
  await chip.click();
  await expectPlatformShown(page, /視頻號/);
});

test('視頻的平台字數膠囊：開到那個平台（v1 預覽、v2 適配）（QC-186）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const clip = await c.assets.upload({ data: readFileSync(CLIP), filename: 'arashiyama.webm' });
  backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.asset.id);
  const video = await c.works.create({
    title: '嵐山竹林：清晨人最少的時段與散步路線',
    type: 'video',
    source: 'mac-app',
  });
  await c.works.patch(video.id, {
    base_revision: video.current_revision_id,
    video_asset_id: clip.asset.id,
  });
  await page.reload();
  await open(page, '嵐山竹林');
  const chip = editor(page)
    .getByRole('button', { name: /^視頻號 18\/16$/ })
    .first();
  await expect(chip).toBeVisible();
  await chip.click();
  await expectPlatformShown(page, /視頻號/);
});
