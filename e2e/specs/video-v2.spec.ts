import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { videoResult } from '../../services/mac-server/test/fake-gemini-video.js';
import { test } from '../fixtures/desktop.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M5: Gemini's suggestions for a 視頻 work in v2 (decision 2026-12-01:
 * v2 has no title candidates in 適配, so the AI inspector's understanding
 * lists 標題建議 beside 簡介建議). 採用 writes a title at once into the work
 * (an `ai_accepted` revision), 用作抖音標題 into 抖音's own title (marked AI,
 * QC-161 G8); the toast's 復原 takes either back. v1's
 * video-work.spec adopts the description the same way. Gemini is a local fake.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));
const GEMINI_KEY = 'AIzaFakeQc161M5E2eKey0123456789';
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const ai = (page: Page): Locator =>
  pane(page).locator('section.side').getByRole('complementary', { name: 'AI 理解' });
const toast = (page: Page, text: string): Locator =>
  page.locator('[data-toast]').filter({ hasText: text });

test('v2 視頻：AI 檢查器的理解結果有標題建議與簡介建議，採用直接寫入、可復原（QC-161 M5）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, backend, geminiVideo } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'arashiyama.webm' }))
    .asset;
  backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);
  await c.ai.setKey('gemini', GEMINI_KEY);
  geminiVideo.generateReplies.push({ body: videoResult({}) });
  const created = await c.works.create({ title: '嵐山散步', type: 'video', source: 'mac-app' });
  await c.works.patch(created.id, {
    base_revision: created.current_revision_id,
    video_asset_id: clip.id,
  });

  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '嵐山散步' }).first().click();
  await expect(pane(page).locator('main.vw video.vw__video')).toBeVisible();
  await pane(page).locator('.v2-modebar [data-inspector="ai"]').click();

  await test.step('分析（先同意才送出），結果有標題建議與簡介建議', async () => {
    await ai(page).getByRole('button', { name: '分析視頻' }).click();
    const dialog = page.getByRole('dialog', { name: /Google/ });
    await dialog.getByRole('checkbox', { name: /我了解視頻會上傳到/ }).check();
    await dialog.getByRole('button', { name: /同意並上傳|上傳並分析/ }).click();
    await expect(ai(page).getByRole('heading', { name: '標題建議' })).toBeVisible();
    await expect(ai(page).getByRole('heading', { name: '簡介建議' })).toBeVisible();
    // The same title twice is listed once.
    await expect(ai(page).locator('.vw__sugg').filter({ hasText: '清晨的嵐山竹林' })).toHaveCount(
      1,
    );
  });

  await test.step('採用標題建議：直接寫入作品標題，AI 版本，toast 可復原', async () => {
    await ai(page)
      .locator('.vw__sugg')
      .filter({ hasText: '清晨的嵐山竹林' })
      .getByRole('button', { name: '採用' })
      .click();
    await expect(toast(page, '已把 AI 建議寫入標題')).toBeVisible();
    await expect.poll(async () => (await c.works.get(created.id)).title).toBe('清晨的嵐山竹林');
    expect((await c.works.revisions(created.id)).items[0]?.source).toBe('ai_accepted');
    await toast(page, '已把 AI 建議寫入標題').getByRole('button', { name: '復原' }).click();
    await expect.poll(async () => (await c.works.get(created.id)).title).toBe('嵐山散步');
  });

  await test.step('用作抖音標題（G8）：寫進抖音自己的標題、標 AI 填入，toast 復原只退回 AI 寫的', async () => {
    await ai(page)
      .locator('.vw__sugg')
      .filter({ hasText: '京都人少的時段' })
      .getByRole('button', { name: '用作抖音標題' })
      .click();
    await expect(toast(page, '已把 AI 建議寫入抖音標題')).toBeVisible();
    await expect
      .poll(async () => (await c.variants.get(created.id, 'douyin')).title)
      .toBe('京都人少的時段');
    const v = await c.variants.get(created.id, 'douyin');
    expect(v.field_marks.title).toBe('ai');
    expect((await c.works.get(created.id)).title).toBe('嵐山散步');
    await toast(page, '已把 AI 建議寫入抖音標題').getByRole('button', { name: '復原' }).click();
    await expect
      .poll(async () => (await c.variants.get(created.id, 'douyin')).title_source)
      .toBe('work');
  });

  await test.step('採用簡介建議（v1 video-work 的同一步）：直接寫入描述，可復原', async () => {
    await ai(page)
      .locator('.vw__sugg')
      .filter({ hasText: '早上七點前的竹林' })
      .getByRole('button', { name: '採用' })
      .click();
    await expect(toast(page, '已把 AI 建議寫入描述')).toBeVisible();
    await expect(pane(page).locator('main.vw .post__desc')).toHaveValue(
      '早上七點前的竹林幾乎沒有人。',
    );
    await toast(page, '已把 AI 建議寫入描述').getByRole('button', { name: '復原' }).click();
    await expect(pane(page).locator('main.vw .post__desc')).toHaveValue('');
  });
});
