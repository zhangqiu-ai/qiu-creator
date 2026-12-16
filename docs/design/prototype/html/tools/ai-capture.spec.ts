import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Platform } from '../../../../../packages/contracts/src/index.js';
import { videoResult } from '../../../../../services/mac-server/test/fake-gemini-video.js';
import { test } from '../../../../../e2e/fixtures/desktop.js';
import { goTo } from '../../../../../e2e/fixtures/nav.js';
import { switchToV2 } from '../../../../../e2e/fixtures/shell.js';
import { collapseSide, showSideTab, showStage } from '../../../../../e2e/fixtures/side.js';
import { snapshot } from './snapshot.js';

/*
 * QC-268: 創作, 適配 and 發布 as the app has them today (hidden window, temp CREATORHUB_HOME, fake
 * AI, a made-up video), for the prototype html/ai/ to start from and to be compared with.
 *
 * Writes html/app-snapshots/ai-*.js and docs/evidence/qc268/app/*.png.
 * Run: npx playwright test -c docs/design/prototype/html/tools/playwright.config.ts ai-capture
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const shotDir = path.join(repo, 'docs/evidence/qc268/app');
const seed = (file: string): Buffer => readFileSync(path.join(here, 'seed-media', file));
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

const VIDEO_TITLE = '阳台番茄全记录！从播种到第一批红果的过程';
const ARTICLE_TITLE = '阳台种番茄的第一个夏天，从播种到第一批红果子';
const BODY = [
  '三月中旬播种，第七天出芽，第二十天移进大盆。土用的是园艺店的营养土，混了三分之一的珍珠岩。',
  '## 一、选种与育苗',
  '选了矮生的小番茄品种，植株不高，阳台也放得下。育苗盒放在窗边，每天喷一次水。',
  '五月第一次开花，我用棉签给每朵花授粉；第一批果子在六月底转红，那天早上我在阳台站了很久。',
  '## 二、浇水与日照',
  '阳台朝南，每天能晒到六个小时，浇水放在早上七点前，盛夏时傍晚再补一次。',
].join('\n\n');

test('QC-268 capture 創作, 適配, 發布 for the AI prototype', async ({ desktop }) => {
  test.setTimeout(420_000);
  await mkdir(shotDir, { recursive: true });
  const { page, backend, geminiVideo } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  await c.ai.setKey('gemini', 'AIzaFakeQc268CaptureKey0123456789');
  geminiVideo.generateReplies.push({
    body: videoResult({
      summary:
        '视频记录了在朝南阳台种番茄的过程：三月播种、移盆、人工授粉，到六月底收获第一批红果，最后用自家番茄做了一罐番茄酱。',
      key_moments: [
        { time_seconds: 0, label: '第一批红果', description: '阳台上成串转红的番茄。' },
        { time_seconds: 7, label: '做成番茄酱', description: '把番茄装进玻璃罐。' },
        { time_seconds: 14, label: '傍晚浇水后', description: '傍晚的远景收尾。' },
      ],
      title_suggestions: [
        '阳台也能种出满盆小番茄：从播种到收获全过程',
        '朝南阳台种番茄，第一批红果终于来了',
        '阳台番茄收获记',
      ],
      description_suggestions: [
        '三月播种，六月底收到第一批红番茄。选矮生品种、早上七点前浇水、开花时用棉签授粉，朝南的小阳台也能种成。',
        '从一颗种子到一罐番茄酱，记录阳台种番茄的一百天。',
      ],
      cover_suggestions: [
        { time_seconds: 0, reason: '成串红果占满画面，一眼看得出是番茄丰收。' },
        { time_seconds: 7, reason: '玻璃罐和番茄同框，适合讲成品。' },
        { time_seconds: 14, reason: '远景留白多，方便加标题字。' },
      ],
    }),
  });

  const up = async (file: string) =>
    (await c.assets.upload({ data: seed(file), filename: file })).asset;
  const [tomato, jar, lake, clip] = [
    await up('tomato.jpg'),
    await up('jar.jpg'),
    await up('lake.jpg'),
    await up('balcony.webm'),
  ];
  backend.db
    .prepare('UPDATE assets SET duration = 21, width = 720, height = 1280 WHERE id = ?')
    .run(clip.id);
  const balcony = await c.projects.create({ name: '阳台种菜', color: 2 });
  await c.projects.create({ name: '京都旅行', color: 5 });
  await c.projects.create({ name: '厨房实验', color: 7 });
  const file = async (id: string) => {
    await c.projects.batchWorks({ work_ids: [id], add: [balcony.id] });
  };

  const article = await c.works.create({
    title: ARTICLE_TITLE,
    markdown: BODY,
    source: 'mac-app',
    tags: ['阳台种菜', '番茄'],
  });
  await c.works.attachMedia(article.id, tomato.id);
  await file(article.id);
  const empty = await c.works.create({ title: '周末腌一坛泡菜', markdown: '', source: 'mac-app' });
  await file(empty.id);
  const post = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(post.id, {
    base_revision: post.current_revision_id,
    images: [tomato.id, jar.id, lake.id],
  });
  await file(post.id);
  const video = await c.works.create({
    title: VIDEO_TITLE,
    type: 'video',
    source: 'mac-app',
    tags: ['阳台种菜', '番茄', '种植日记'],
  });
  await c.works.patch(video.id, {
    base_revision: video.current_revision_id,
    video_asset_id: clip.id,
    cover_asset_id: tomato.id,
  });
  await file(video.id);
  const patch = async (work: string, platform: Platform, input: object) => {
    const v = await c.variants.get(work, platform);
    await c.variants.patch(work, platform, { base_revision: v.revision, ...input });
  };
  await patch(article.id, 'wechat_mp', { tags: ['阳台种菜', '番茄', '城市园艺'] });

  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  await switchToV2(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  const capture = async (name: string) => {
    await page.mouse.move(620, 884);
    await page.waitForTimeout(900);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(shotDir, `${name}-${theme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.waitForTimeout(300);
    await snapshot(page, `ai-${name}`, {
      assets: {
        thumbnail: (id) => c.assets.thumbnail(id),
        get: (id) => c.assets.get(id),
      },
    });
  };
  const open = async (title: string) => {
    await goTo(page, '全部作品');
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(pane(page)).toBeVisible();
    await page.waitForTimeout(700);
  };
  const platform = async (name: RegExp) => {
    await pane(page).locator('.v2-platbar').getByRole('tab', { name }).click();
    await page.waitForTimeout(500);
  };

  /** 發布's check chip: opens the AI panel with the checklist. */
  const check = async () => {
    await pane(page).locator('.v2-checkchip').click();
    await expect(pane(page).locator('.yj-chk').last()).toBeVisible();
    await page.waitForTimeout(400);
  };

  // video: 創作 before the analysis, then with it, then 適配 and 發布
  await open(VIDEO_TITLE);
  await expect(pane(page).locator('main.vw video.vw__video')).toBeVisible();
  await showSideTab(page, 'AI');
  await capture('create-video-new');
  const ai = pane(page).locator('section.side').getByRole('complementary', { name: 'AI 理解' });
  await ai.getByRole('button', { name: '分析視頻' }).click();
  const dialog = page.getByRole('dialog', { name: /Google/ });
  await page.waitForTimeout(400);
  await capture('create-video-ask');
  await dialog.getByRole('checkbox', { name: /我了解視頻會上傳到/ }).check();
  await dialog.getByRole('button', { name: /同意並上傳|上傳並分析/ }).click();
  await expect(ai.getByRole('heading', { name: '標題建議' })).toBeVisible();
  await capture('create-video');
  await showStage(page, 'adapt');
  await platform(/視頻號/);
  await showSideTab(page, 'AI');
  await capture('adapt-video');
  await showStage(page, 'publish');
  await platform(/視頻號/);
  await collapseSide(page);
  await capture('publish-video');
  // a video's checklist is a dialog today; an article's is a card in the AI conversation
  await pane(page).locator('.v2-checkchip').click();
  await expect(page.getByRole('dialog', { name: '發布檢查' })).toBeVisible();
  await capture('publish-video-check');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '發布檢查' })).toBeHidden();

  // article
  await open('阳台种番茄的第一个夏天');
  await showSideTab(page, 'AI');
  await capture('create-article');
  await showStage(page, 'adapt');
  await platform(/小紅書/);
  await collapseSide(page);
  await capture('adapt-article');
  await platform(/公眾號/);
  await capture('adapt-wx');
  await showStage(page, 'publish');
  await platform(/公眾號/);
  await capture('publish-wx');
  await check();
  await capture('publish-wx-check');

  // the two that start empty
  await open('周末腌一坛泡菜');
  await showSideTab(page, 'AI');
  await capture('create-empty');
  // (an image post has no AI tab in the side panel today)
  await open('阳台收成');
  await capture('create-image');
  await showStage(page, 'adapt');
  await platform(/小紅書/);
  await collapseSide(page);
  await capture('adapt-image');
  await showStage(page, 'publish');
  await platform(/小紅書/);
  await capture('publish-image');
});
