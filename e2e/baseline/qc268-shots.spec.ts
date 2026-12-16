import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { videoResult } from '../../services/mac-server/test/fake-gemini-video.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268: screenshots of 適配 with the content of PT-20261216-001, to set beside the prototype's
 * shots. Not part of the suite: run with e2e/baseline/playwright.config.ts. AI is a local fake;
 * CREATORHUB_HOME is temporary. QC268_SHOTS picks the folder.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env['QC268_SHOTS'] ?? path.join(here, '..', '..', 'tmp', 'qc268-shots');
const CLIP = path.join(here, '..', 'fixtures', 'media', 'portrait-8s.webm');
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

test('QC-268 adapt shots: a video work', async ({ desktop }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend, geminiVideo } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'tomato.webm' })).asset;
  backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);
  await c.ai.setKey('gemini', 'AIzaFakeQc268ShotsKey0123456789');
  geminiVideo.generateReplies.push({
    body: videoResult({
      summary:
        '视频记录了在朝南阳台种番茄的过程：三月播种、移盆、人工授粉，到六月底收获第一批红果。',
      title_suggestions: [
        '阳台也能种出满盆小番茄：从播种到收获全过程',
        '朝南阳台种番茄，第一批红果终于来了',
        '阳台番茄收获记',
      ],
      description_suggestions: [
        '三月播种，六月底收到第一批红番茄。选矮生品种、早上七点前浇水、开花时用棉签授粉，朝南的小阳台也能种成。',
      ],
      key_moments: [
        { time_seconds: 0, label: '第一批红果', description: '阳台上成串转红的番茄。' },
        { time_seconds: 5, label: '做成番茄酱', description: '把番茄装进玻璃罐。' },
      ],
      cover_suggestions: [
        { time_seconds: 1, reason: '成串红果占满画面，一眼看得出是番茄丰收。' },
        { time_seconds: 5, reason: '玻璃罐和番茄同框，适合讲成品。' },
      ],
    }),
  });
  const project = await c.projects.create({ name: '阳台种菜', color: 3 });
  const work = await c.works.create({
    title: '阳台番茄全记录！从播种到第一批红果的过程',
    type: 'video',
    source: 'mac-app',
    project_ids: [project.id],
    tags: ['阳台种菜', '番茄', '种植日记'],
  });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    video_asset_id: clip.id,
  });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台番茄全记录' }).first().click();
  await expect(pane(page).locator('main.vw video.vw__video')).toBeVisible();
  await showSideTab(page, 'AI');
  const ai = pane(page).locator('section.side').getByRole('complementary', { name: 'AI 理解' });
  await ai.getByRole('button', { name: '分析視頻' }).click();
  const dialog = page.getByRole('dialog', { name: /Google/ });
  await dialog.getByRole('checkbox', { name: /我了解視頻會上傳到/ }).check();
  await dialog.getByRole('button', { name: /同意並上傳|上傳並分析/ }).click();
  await expect(ai.getByRole('heading', { name: '標題建議' })).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await pane(page)
    .getByRole('tab', { name: /視頻號/ })
    .click();
  await showSideTab(page, 'AI');
  await expect(ai.locator('.vs-frame img')).toHaveCount(2);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await ai.getByRole('heading', { name: '摘要' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `video-open-${scheme}.png`) });
    await ai.locator('[data-sugg="cover"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `video-covers-${scheme}.png`) });
  }
});

test('QC-268 adapt shots: a 貼圖 work', async ({ desktop }) => {
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const images: string[] = [];
  for (const color of ['#B5442E', '#2E7A3C', '#C98A2B'])
    images.push(
      (await c.assets.upload({ data: await pngBytes(600, 800, color), filename: `${color}.png` }))
        .asset.id,
    );
  const work = await c.works.create({ title: '阳台番茄收获记', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, { base_revision: work.current_revision_id, images });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台番茄收获记' }).first().click();
  await expect(pane(page).getByRole('textbox', { name: '描述' })).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page).locator('.pd-bodyrow')).toBeVisible();
  await showSideTab(page, 'AI');
  await expect(page.getByRole('button', { name: '這幾張圖怎麼排順序？' })).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await pane(page).locator('.pd-title, [data-field="title"]').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `image-ai-${scheme}.png`) });
    await pane(page).locator('.pd-bodyrow').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `image-body-${scheme}.png`) });
  }
});
