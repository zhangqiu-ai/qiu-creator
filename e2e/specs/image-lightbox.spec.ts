import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { toLineEnd } from '../fixtures/editor.js';

/*
 * QC-117: a double-click on a picture in the editors opens the library's large
 * preview (QC-077 Lightbox). In 貼圖編輯 the image tiles also open with Space when
 * selected, ← → move between the work's images, Esc closes and focus goes back
 * to the tile; a click still only selects, ⌥→ and ⌫ still reorder and remove,
 * and double-clicking 設為封面 or 移除 never opens it. In an article, a
 * double-click on a picture in the body opens the body's pictures.
 * Set QC117_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC117_SHOTS'];
  if (dir === undefined || dir === '') return;
  // The preview grows from the picture under full motion: shoot once it has landed.
  await expect
    .poll(() =>
      page.evaluate<boolean>(
        "document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)",
      ),
    )
    .toBe(true);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc117-${name}.png`) });
}

const COLORS = ['#C2410C', '#0F766E', '#1D4ED8', '#A16207'];
const post = (page: Page) => page.locator('.tab-pane:not([hidden]) main.post');
const tiles = (page: Page) => post(page).locator('[data-image-tile]');
const viewer = (page: Page) => page.getByRole('dialog', { name: /大圖預覽/ });

test('貼圖編輯：雙擊與空白鍵開大圖，← → 切換，Esc 關閉回到圖片，原有操作不變', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const ids: string[] = [];
  for (const [i, color] of COLORS.entries()) {
    const res = await c.assets.upload({
      data: await pngBytes(600 + i * 10, 800, color),
      filename: `tile-${String(i + 1)}.png`,
    });
    ids.push(res.asset.id);
  }
  const created = await c.works.create({ title: '週末咖啡館', type: 'image', source: 'mac-app' });
  await c.works.patch(created.id, {
    base_revision: created.current_revision_id,
    images: ids,
    cover: { asset_id: ids[0] ?? '' },
  });
  const work = async () => (await c.works.get(created.id)).media;
  const order = async () => (await work())?.images.map((i) => i.asset_id) ?? [];
  const coverId = async () => {
    const cover = (await work())?.cover;
    return cover?.kind === 'image' ? cover.item.asset_id : null;
  };

  await page.reload();
  await page.locator('.card-grid .wcard', { hasText: '週末咖啡館' }).click();
  await expect(tiles(page)).toHaveCount(COLORS.length);
  const pos = viewer(page).locator('.lightbox__pos');

  await test.step('單擊只選中，不開大圖', async () => {
    await tiles(page).nth(1).click();
    await expect(tiles(page).nth(1)).toHaveClass(/post__tile--selected/);
    await expect(tiles(page).nth(1)).toBeFocused();
    await expect(viewer(page)).toHaveCount(0);
  });

  await test.step('雙擊開啟第 2 張；← → 切換；Esc 關閉且焦點回到最後看的那張', async () => {
    await tiles(page).nth(1).locator('img').dblclick();
    await expect(viewer(page)).toBeVisible();
    await expect(pos).toHaveText('2 / 4');
    await expect(viewer(page)).toContainText('第 2 張');
    await expect(viewer(page)).toContainText('610 × 800');
    await expect(viewer(page).locator('img[data-original="true"]')).toBeVisible({
      timeout: 10_000,
    });
    await shot(page, '01-post-open');
    await page.keyboard.press('ArrowRight');
    await expect(pos).toHaveText('3 / 4');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(pos).toHaveText('4 / 4');
    await page.keyboard.press('ArrowLeft');
    await expect(pos).toHaveText('3 / 4');
    await page.keyboard.press('Escape');
    await expect(viewer(page)).toHaveCount(0);
    await expect(tiles(page).nth(2)).toBeFocused();
    await expect(tiles(page).nth(2)).toHaveClass(/post__tile--selected/);
    await shot(page, '03-post-closed-focus-back');
    // Looking changes nothing.
    expect(await order()).toEqual(ids);
  });

  await test.step('空白鍵：選中的圖片開啟與關閉；標題輸入框裡照常打字', async () => {
    await tiles(page).nth(0).focus();
    await page.keyboard.press(' ');
    await expect(viewer(page)).toBeVisible();
    await expect(pos).toHaveText('1 / 4');
    await page.keyboard.press(' ');
    await expect(viewer(page)).toHaveCount(0);
    await expect(tiles(page).nth(0)).toBeFocused();

    const title = post(page).getByRole('textbox', { name: '標題' });
    await title.click();
    await toLineEnd(title);
    await title.press(' ');
    await expect(viewer(page)).toHaveCount(0);
    await expect(title).toHaveValue('週末咖啡館 ');
    await title.press('Backspace');
  });

  await test.step('⌥→ 排序與 ⌫ 移除照舊', async () => {
    await tiles(page).nth(0).focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect.poll(order).toEqual([ids[1], ids[0], ids[2], ids[3]]);
    await expect(viewer(page)).toHaveCount(0);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(order).toEqual(ids);
  });

  await test.step('雙擊「設為封面」「移除」只做按鈕的事，不開大圖', async () => {
    await tiles(page).nth(2).hover();
    await tiles(page).nth(2).getByRole('button', { name: '設為封面' }).dblclick();
    await expect.poll(coverId).toBe(ids[2]);
    await expect(viewer(page)).toHaveCount(0);

    await tiles(page).nth(3).hover();
    await tiles(page).nth(3).getByRole('button', { name: '移除第 4 張' }).dblclick();
    await expect(tiles(page)).toHaveCount(3);
    await expect.poll(order).toEqual(ids.slice(0, 3));
    await expect(viewer(page)).toHaveCount(0);

    // ⌫ on a selected tile still removes it.
    await tiles(page).nth(2).focus();
    await page.keyboard.press('Backspace');
    await expect(tiles(page)).toHaveCount(2);
    await expect(viewer(page)).toHaveCount(0);
  });
});

test('文章正文：雙擊圖片開大圖，← → 在正文圖片間切換，Esc 關閉', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const work = await c.works.create({ title: '書房改造', markdown: '# 書房改造\n' });
  const srcs: string[] = [];
  for (const [i, color] of ['#9E4428', '#3E4A57'].entries()) {
    const up = await c.assets.upload({
      data: await pngBytes(640, 400 + i * 20, color),
      filename: `desk-${String(i + 1)}.png`,
    });
    srcs.push((await c.works.attachMedia(work.id, up.asset.id)).src);
  }
  const current = await c.works.get(work.id);
  await c.works.patch(work.id, {
    base_revision: current.current_revision_id,
    markdown: `# 書房改造\n\n剛搬進來時。\n\n![書桌](${srcs[0] ?? ''})\n\n主機搬出房間。\n\n![](${srcs[1] ?? ''})\n`,
  });

  await page.reload();
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: '全部作品', exact: true })
    .click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: /書房改造/ })
    .click();
  const content = page.locator('.qc-md-editor__content');
  const images = content.locator('img');
  await expect(images).toHaveCount(2);
  await expect
    .poll(() =>
      page.evaluate(
        "[...document.querySelectorAll('.qc-md-editor__content img')].every((i) => i.complete && i.naturalWidth > 0)",
      ),
    )
    .toBe(true);

  await images.nth(1).scrollIntoViewIfNeeded();
  await images.nth(1).dblclick();
  await expect(viewer(page)).toBeVisible();
  const pos = viewer(page).locator('.lightbox__pos');
  await expect(pos).toHaveText('2 / 2');
  await expect(viewer(page)).toContainText('640 × 420');
  await shot(page, '02-body-open');
  await page.keyboard.press('ArrowLeft');
  await expect(pos).toHaveText('1 / 2');
  await expect(viewer(page)).toContainText('書桌');
  await page.keyboard.press('Escape');
  await expect(viewer(page)).toHaveCount(0);
  await expect(content).toBeFocused();
  // Looking leaves the text as it was.
  expect((await c.works.get(work.id)).markdown).toContain(`![書桌](${srcs[0] ?? ''})`);
});
