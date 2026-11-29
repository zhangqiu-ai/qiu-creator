import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { exifPhotoBytes, pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-142 素材庫搜尋, first layer (PT-20261129-005), against the local service
 * with a fake on-device text recognizer (CREATORHUB_HOME is temporary; nothing
 * leaves the machine):
 * - one search box (⌘F) finds names, tags, notes, text in pictures, cameras…;
 *   符合 shows two rows first, each card says why it matched with the hit marked;
 * - filter chips beside the kinds (AI 生成, 時間, 更多篩選) say their value and
 *   clear with ×; the sort is in the group's head;
 * - nothing found offers 清除篩選 and 在回收站找;
 * - the index status opens its layers; 素材資訊 (⌘I) edits tags and notes and
 *   shows the capture time and camera, never a location.
 * QC142_SHOTS=<dir> saves screenshots.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC142_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc142-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const searchBox = (page: Page): Locator => page.getByRole('searchbox');
const results = (page: Page): Locator => page.getByRole('region', { name: '符合' });
const tile = (page: Page, name: string): Locator => page.locator('button.atile', { hasText: name });

test('素材搜尋：命中原因、兩排與顯示全部、篩選膠囊、沒有結果、索引狀態、素材資訊', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, ocrText } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  const c = backend.client;
  ocrText.set('menu.png', ['周末咖啡市集', '9:00 開門']);
  const upload = async (filename: string, data: Buffer) =>
    (await c.assets.upload({ data, filename })).asset;
  await upload('京都紅葉.png', await pngBytes(400, 300, '#9E4428'));
  const tagged = await upload('latte.png', await pngBytes(400, 300, '#B39B7A'));
  await c.assets.update(tagged.id, {
    base_revision: tagged.revision ?? 1,
    tags: ['咖啡', '封面候選'],
    note: '可做周末系列封面',
  });
  await upload('menu.png', await pngBytes(400, 300, '#7A6A58'));
  await upload('shot.jpg', await exifPhotoBytes('#4B5A6E'));
  for (let i = 1; i <= 14; i += 1)
    // Each a different picture: the library keeps one copy of identical files.
    await upload(
      `cafe-${String(i).padStart(2, '0')}.png`,
      await pngBytes(200, 150, `#8A7A${(16 + i).toString(16)}`),
    );
  await backend.assets.search.drain();

  await page.reload();
  await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
  await expect(tile(page, 'menu.png')).toBeVisible();

  await test.step('⌘F 到搜尋框；命中標籤和圖中文字，各說原因並標出命中', async () => {
    await page.keyboard.press('Meta+f');
    await expect(searchBox(page)).toBeFocused();
    await searchBox(page).fill('咖啡');
    await expect(results(page)).toContainText('2 個');
    await expect(tile(page, 'latte.png').locator('.atile__match')).toContainText('標籤');
    await expect(tile(page, 'menu.png').locator('.atile__match')).toContainText(
      '圖中文字：周末咖啡市集',
    );
    await expect(tile(page, 'menu.png').locator('mark.hit')).toHaveText('咖啡');
    // Assets that did not match are not shown.
    await expect(tile(page, 'shot.jpg')).toHaveCount(0);
    await shot(page, '01-results');
  });

  await test.step('符合先顯示兩排，「顯示全部」再列出其餘', async () => {
    await searchBox(page).fill('cafe');
    await expect(results(page).locator('button.atile')).toHaveCount(12);
    await results(page).getByRole('button', { name: '顯示全部 14 個' }).click();
    await expect(results(page).locator('button.atile')).toHaveCount(14);
  });

  await test.step('篩選膠囊：值寫在膠囊上、× 清掉；沒有結果時提供清除篩選與在回收站找', async () => {
    await searchBox(page).fill('咖啡');
    await page.getByRole('button', { name: '時間' }).click();
    await page.getByRole('menuitemradio', { name: '最近 7 天' }).click();
    const time = page.getByRole('button', { name: '時間：最近 7 天' });
    await expect(time).toBeVisible();
    await expect(results(page)).toContainText('2 個');
    await page.getByRole('button', { name: 'AI 生成' }).click();
    await page.getByRole('menuitemradio', { name: '全部 AI 生成' }).click();
    await expect(page.getByText('沒有找到「咖啡」')).toBeVisible();
    await shot(page, '02-none');
    await page.getByRole('button', { name: '清除 2 個篩選' }).click();
    await expect(results(page)).toContainText('2 個');
    // 更多篩選 › 有圖中文字, with how many of these results have some.
    await page.getByRole('button', { name: '更多篩選' }).click();
    const hasOcr = page.getByRole('menuitemcheckbox', { name: '有圖中文字' });
    await expect(hasOcr).toContainText('1');
    await hasOcr.click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '更多篩選：有圖中文字' })).toBeVisible();
    await expect(results(page).locator('button.atile')).toHaveCount(1);
    await expect(tile(page, 'menu.png')).toBeVisible();
    await page.getByRole('button', { name: '清除「更多篩選」' }).click();
    await expect(results(page)).toContainText('2 個');
    await expect(page.getByRole('button', { name: '時間' })).toBeVisible();
    // × on a chip clears only that one.
    await page.getByRole('button', { name: '時間' }).click();
    await page.getByRole('menuitemradio', { name: '今天' }).click();
    await page.getByRole('button', { name: '清除「時間」' }).click();
    await expect(page.getByRole('button', { name: '時間' })).toBeVisible();
    // The sort: 依相關度 by default, 最新 on request.
    await results(page).getByRole('button', { name: '依相關度' }).click();
    await page.getByRole('menuitemradio', { name: '最新' }).click();
    await expect(results(page).getByRole('button', { name: '最新' })).toBeVisible();
    // Nothing at all: look in 回收站 with the same words.
    await searchBox(page).fill('不存在的字');
    await page.getByRole('button', { name: '在回收站找' }).click();
    const scopes = page.getByRole('group', { name: '範圍' });
    await expect(scopes.getByRole('button', { name: /^回收站/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await scopes.getByRole('button', { name: '全部', exact: true }).click();
  });

  await test.step('索引狀態：完成；點開看各層', async () => {
    const status = page.getByRole('button', { name: '素材索引' });
    await expect(status).toContainText('索引完成');
    await status.click();
    const pop = page.getByRole('dialog', { name: '素材索引' });
    await expect(pop).toContainText('名稱、標籤、提示詞、作品');
    await expect(pop).toContainText('圖中文字（本機辨識）');
    await expect(pop.getByRole('button', { name: '重建索引…' })).toBeVisible();
    await shot(page, '03-index');
    await page.keyboard.press('Escape');
  });

  await test.step('素材資訊（⌘I）：拍攝時間與相機，位置一律不讀；標籤與備註可改', async () => {
    await searchBox(page).fill('EOS');
    await expect(tile(page, 'shot.jpg').locator('.atile__match')).toContainText(
      '相機：Canon EOS R5',
    );
    await tile(page, 'shot.jpg').click();
    await page.getByRole('button', { name: '回到素材庫' }).click();
    await page.keyboard.press('Meta+i');
    const info = page.getByRole('complementary', { name: '素材資訊' });
    await expect(info).toBeVisible();
    await expect(info).toContainText('2026-10-01 08:30');
    await expect(info).toContainText('Canon EOS R5');
    await expect(info).toContainText('不讀取、不顯示（GPS 一律略過）');
    await info.getByLabel('備註').fill('渡月橋的清晨');
    await info.getByLabel('備註').blur();
    const shotId = (await c.assets.list({ q: 'EOS' })).items[0]?.id ?? '';
    await expect.poll(async () => (await c.assets.get(shotId)).note).toBe('渡月橋的清晨');
    await shot(page, '04-info');
    // Clicking another result shows that one, the results stay.
    await searchBox(page).fill('咖啡');
    await tile(page, 'latte.png').click();
    await expect(info.getByLabel('名稱')).toHaveValue('latte.png');
    // 圖中文字: read on this Mac, copyable, and read again on request.
    await tile(page, 'menu.png').click();
    const ocr = info.getByRole('region', { name: '圖中文字' });
    await expect(ocr).toContainText('周末咖啡市集');
    await expect(ocr.locator('mark.hit')).toHaveText('咖啡');
    await expect(ocr.getByRole('button', { name: '複製文字' })).toBeVisible();
    ocrText.set('menu.png', ['周末咖啡市集', '10:00 開門']);
    await ocr.getByRole('button', { name: '重新辨識' }).click();
    await expect(ocr).toContainText('10:00 開門');
    await shot(page, '04b-ocr');
    await expect(results(page)).toBeVisible();
    await page.keyboard.press('Meta+i');
    await expect(info).toHaveCount(0);
  });

  await test.step('Esc 清空搜尋框；英文、簡中與深色', async () => {
    await searchBox(page).focus();
    await page.keyboard.press('Escape');
    await expect(searchBox(page)).toHaveValue('');
    await searchBox(page).fill('咖啡');
    for (const [lang, matched] of [
      ['en', 'Matches'],
      ['zh-Hans', '符合'],
    ] as const) {
      await page.evaluate(`window.creatorhub.setLanguage('${lang}')`);
      await expect(page.getByRole('heading', { name: matched })).toBeVisible();
      await shot(page, `05-${lang}`);
    }
    await page.evaluate("window.creatorhub.setLanguage('zh-Hant')");
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, '05-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });
});
