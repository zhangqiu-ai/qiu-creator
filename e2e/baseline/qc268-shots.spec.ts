import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { videoResult } from '../../services/mac-server/test/fake-gemini-video.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268: screenshots of 適配 and 發布 with the content of PT-20261216-001, named like the prototype's
 * shots, to set beside them. Not part of the suite: run with e2e/baseline/playwright.config.ts.
 * AI is a local fake; CREATORHUB_HOME is temporary. QC268_SHOTS picks the folder.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env['QC268_SHOTS'] ?? path.join(here, '..', '..', 'tmp', 'qc268-shots');
const CLIP = path.join(here, '..', 'fixtures', 'media', 'portrait-8s.webm');
type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const field = (page: Page, name: string): Locator =>
  pane(page).locator('.v2-stage').getByRole('region', { name, exact: true });
const tab = (page: Page, name: RegExp): Locator =>
  pane(page).getByRole('tablist', { name: '平台' }).getByRole('tab', { name });
const plan = (page: Page): Locator => page.getByRole('dialog', { name: 'AI 補齊' });
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));

async function both(page: Page, name: string): Promise<void> {
  // Away from the stage button, which opens its menu under the pointer.
  await page.mouse.move(5, 895);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(OUT, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function openAdapt(page: Page, title: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', /create|adapt/);
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
}

async function openPlan(page: Page): Promise<void> {
  await page.keyboard.press('Alt+Meta+KeyE');
  await expect(plan(page)).toBeVisible();
  await expect(plan(page)).not.toContainText('正在估算費用');
}

const TITLE = '阳台番茄全记录！从播种到第一批红果的过程';

async function videoWork({ backend }: Desktop): Promise<void> {
  const c = backend.client;
  const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'tomato.webm' })).asset;
  backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);
  const project = await c.projects.create({ name: '阳台种菜', color: 3 });
  const work = await c.works.create({
    title: TITLE,
    type: 'video',
    source: 'mac-app',
    project_ids: [project.id],
    tags: ['阳台种菜', '番茄', '种植日记'],
  });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    video_asset_id: clip.id,
  });
}

function analysis(): string {
  return videoResult({
    summary: '视频记录了在朝南阳台种番茄的过程：三月播种、移盆、人工授粉，到六月底收获第一批红果。',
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
  }) as string;
}

const BODY =
  '今年春天，我在六平米的阳台上种了四棵番茄。光照比肥料重要，搭架要趁早。三月中旬播种，第七天出芽，第二十天移进大盆。';
const SUMMARY =
  '三月播种，六月底收到第一批红番茄。选矮生品种、早上七点前浇水、开花时用棉签授粉，朝南的小阳台也能种成。';

test('video: from the first look to done', async ({ desktop }) => {
  test.setTimeout(240_000);
  const { page, backend, geminiVideo, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('gemini', 'AIzaFakeQc268ShotsKey0123456789');
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await videoWork(desktop);
  await openAdapt(page, '阳台番茄全记录');
  await tab(page, /視頻號/).click();
  await openPlan(page);
  await expect(plan(page).getByRole('radio', { name: /先看視頻再填/ })).toBeVisible();
  await both(page, 'adapt-8-video-first');
  await page.keyboard.press('Escape');

  geminiVideo.generateReplies.push({ body: analysis() });
  await showSideTab(page, 'AI');
  const ai = pane(page).locator('section.side').getByRole('complementary', { name: 'AI 理解' });
  await ai.getByRole('button', { name: '分析視頻' }).click();
  const dialog = page.getByRole('dialog', { name: /Google/ });
  await dialog.getByRole('checkbox', { name: /我了解視頻會上傳到/ }).check();
  await dialog.getByRole('button', { name: /同意並上傳|上傳並分析/ }).click();
  await expect(ai.locator('.vs-frame img')).toHaveCount(2);
  await both(page, 'adapt-1-open');
  await openPlan(page);
  await both(page, 'adapt-2-plan');
  await plan(page).getByRole('radio', { name: '全部平台' }).click();
  await expect(plan(page)).not.toContainText('正在估算費用');
  await both(page, 'adapt-7-all-platforms');
  await page.keyboard.press('Escape');

  await field(page, '描述').getByRole('button', { name: 'AI 填充' }).click();
  await expect(page.getByRole('dialog', { name: /^第一次用/ })).toBeVisible();
  await both(page, 'adapt-12-other-service');
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();

  // Still too long after two rewrites.
  const over = json({ wechat_channels: { title: '从播种到第一批红果的阳台番茄全过程' } });
  upstream.script(
    'anthropic',
    {
      ...json({
        wechat_channels: { title: '从播种到第一批红果的阳台番茄全过程', summary: SUMMARY },
      }),
      delayMs: 4000,
    },
    over,
    over,
  );
  await openPlan(page);
  await plan(page)
    .getByRole('button', { name: /^同意並開始填/ })
    .click();
  await expect(pane(page).getByRole('button', { name: '停止' })).toBeVisible();
  await expect(field(page, '描述')).toContainText('正在寫');
  await both(page, 'adapt-3-running');
  await expect(field(page, '標題').getByRole('button', { name: '用這句' })).toBeVisible();
  await both(page, 'case-still-over');
  await field(page, '標題').getByRole('button', { name: '用這句' }).click();
  await expect(field(page, '標題')).toContainText('AI 填入');
  await expect(field(page, '標題').getByRole('button', { name: '縮到 16 字' })).toBeVisible();
  await both(page, 'case-still-used');
  upstream.script('anthropic', json({ wechat_channels: { title: '朝南阳台种番茄的一百天' } }));
  await field(page, '標題').getByRole('button', { name: '縮到 16 字' }).click();
  await expect(field(page, '標題').getByRole('textbox')).toHaveValue('朝南阳台种番茄的一百天');
  await both(page, 'adapt-4-done');
  await field(page, '標題').getByRole('button', { name: /其他/ }).click();
  await both(page, 'adapt-5-menu');
  await page.keyboard.press('Escape');
  await ai.locator('[data-sugg="cover"]').scrollIntoViewIfNeeded();
  await both(page, 'video-covers');
});

test('an article: the tabs, 公眾號, and what can go wrong', async ({ desktop }) => {
  test.setTimeout(240_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  const pic = (
    await c.assets.upload({ data: await pngBytes(600, 800, '#C8452E'), filename: 'tomato.png' })
  ).asset;
  const work = await c.works.create({
    title: '阳台种番茄的第一个夏天，从播种到第一批红果子',
    markdown: BODY,
    source: 'mac-app',
    tags: ['阳台种菜', '番茄'],
  });
  const media = await c.works.attachMedia(work.id, pic.id);
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: `${BODY}\n\n![番茄](${media.src})`,
  });
  await openAdapt(page, '阳台种番茄的第一个夏天');
  await expect(pane(page)).toContainText('還沒設定 AI');
  await both(page, 'case-no-ai');
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await openAdapt(page, '阳台种番茄的第一个夏天');
  await expect(pane(page)).not.toContainText('還沒設定 AI');
  await tab(page, /小紅書/).click();
  await both(page, 'adapt-13-article');
  await tab(page, /公眾號/).click();
  await both(page, 'adapt-14-wechat');
  await field(page, '摘要').getByRole('button', { name: 'AI 填充' }).click();
  await expect(page.getByRole('dialog', { name: /^第一次用/ })).toBeVisible();
  await both(page, 'adapt-11-first-time');
  upstream.script('anthropic', fail('anthropic', 400, 'bad'));
  await page.getByRole('button', { name: /^同意並/ }).click();
  await expect(field(page, '摘要')).toContainText('原來的內容沒動');
  await both(page, 'case-timeout');
  const busy = fail('anthropic', 429, 'slow');
  upstream.script('anthropic', busy, busy, busy);
  await field(page, '摘要').getByRole('button', { name: '重試' }).click();
  await expect(pane(page).locator('.fill-banner')).toBeVisible({ timeout: 60_000 });
  await both(page, 'case-quota');

  // The text changes while the AI writes: what was not written waits for a word.
  upstream.script('anthropic', {
    ...json({ wechat_mp: { summary: '六平米阳台，四棵番茄。' } }),
    delayMs: 2500,
  });
  await pane(page).locator('.fill-banner').getByRole('button', { name: '繼續填' }).click();
  await expect(field(page, '摘要')).toContainText('正在寫');
  const now = await c.works.get(work.id);
  await c.works.patch(work.id, {
    base_revision: now.current_revision_id,
    markdown: `${BODY}\n\n六月底收了第一批。`,
  });
  await expect(pane(page).locator('.fill-banner')).toContainText('正文剛改過');
  await both(page, 'case-text-changed');

  // A model nobody knows the price of.
  await c.ai.patchPreferences({
    last_models: { suggestions: { provider: 'anthropic', model: 'claude-new' } },
  });
  await page.reload();
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await tab(page, /視頻號/).click();
  await openPlan(page);
  await expect(plan(page)).toContainText('費用無法預估');
  await both(page, 'case-unpriced');
});

test('a 貼圖: its own description on 小紅書', async ({ desktop }) => {
  test.setTimeout(180_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  const images: string[] = [];
  for (const color of ['#B5442E', '#2E7A3C', '#C98A2B'])
    images.push(
      (await c.assets.upload({ data: await pngBytes(600, 800, color), filename: `${color}.png` }))
        .asset.id,
    );
  const work = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, { base_revision: work.current_revision_id, images });
  await openAdapt(page, '阳台收成');
  await showSideTab(page, 'AI');
  await tab(page, /小紅書/).click();
  await both(page, 'adapt-9-image-post');
  await openPlan(page);
  await plan(page).getByRole('radio', { name: '全部平台' }).click();
  await expect(plan(page)).not.toContainText('正在估算費用');
  await both(page, 'adapt-10-image-post-all');
  await plan(page).getByRole('radio', { name: '小紅書' }).click();
  await expect(plan(page)).not.toContainText('正在估算費用');
  upstream.script(
    'anthropic',
    json({
      work: { description: '六月底的第一批番茄，三棵矮生苗，一天摘一碗。' },
      xiaohongshu: { tags: ['阳台种菜', '番茄', '收成'] },
    }),
  );
  await plan(page)
    .getByRole('button', { name: /^同意並開始填/ })
    .click();
  await expect(field(page, '描述').getByRole('textbox')).toHaveValue(/第一批番茄/);
  await both(page, 'image-done');
});

test('what else can go wrong: offline, reopened while filling, an analysis that failed', async ({
  desktop,
}) => {
  test.setTimeout(240_000);
  const { page, backend, geminiVideo, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('gemini', 'AIzaFakeQc268ShotsKey0123456789');
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  await videoWork(desktop);
  await openAdapt(page, '阳台番茄全记录');
  await tab(page, /視頻號/).click();

  // The upload is refused: nothing was written, and it says which half failed.
  geminiVideo.generateReplies.push({ status: 400, body: 'bad' });
  await openPlan(page);
  await plan(page)
    .getByRole('checkbox', { name: /我了解視頻會上傳到/ })
    .check();
  await plan(page)
    .getByRole('button', { name: /上傳並填/ })
    .click();
  await expect(pane(page).locator('.fill-banner')).toBeVisible({ timeout: 60_000 });
  await both(page, 'case-video-unfinished');

  // Closed while it runs, opened again: the same run, still going, then done.
  upstream.script('anthropic', {
    ...json({ wechat_channels: { summary: SUMMARY } }),
    delayMs: 9000,
  });
  await openPlan(page);
  await plan(page)
    .getByRole('radio', { name: /只照標題和標籤寫/ })
    .click();
  for (const name of [/^標題/]) {
    const box = plan(page).getByRole('checkbox', { name });
    if (await box.isChecked()) await box.uncheck();
  }
  await plan(page)
    .getByRole('button', { name: /^開始填/ })
    .click();
  await expect(field(page, '描述')).toContainText('正在寫');
  await page.reload();
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await tab(page, /視頻號/).click();
  await expect(field(page, '描述')).toContainText('正在寫');
  await both(page, 'reopened-running');
  await expect(field(page, '描述').getByRole('textbox')).toHaveValue(SUMMARY, { timeout: 20_000 });

  await new Promise<void>((done) => {
    backend.app.server.close(() => {
      done();
    });
    backend.app.server.closeAllConnections();
  });
  await expect(pane(page)).toContainText('AI 先暫停', { timeout: 30_000 });
  await both(page, 'case-offline');
});

const list = (page: Page): Locator =>
  pane(page).locator('.side').getByRole('region', { name: '發布檢查' });
const row = (page: Page, item: string): Locator => list(page).locator(`[data-item="${item}"]`);

async function toPublish(page: Page, platform: RegExp): Promise<void> {
  await page.keyboard.press('Alt+Meta+Digit3');
  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  await tab(page, platform).click();
  await pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' }).click();
  await expect(list(page)).toBeFocused();
}

async function anthropic({ backend }: Desktop): Promise<void> {
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  await backend.client.ai.consent(
    'anthropic',
    backend.ai.providerStatus('anthropic').notice.version,
  );
}

test('發布 of a video: the list, while it runs, done; and what it said in 適配', async ({
  desktop,
}) => {
  test.setTimeout(240_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await videoWork(desktop);
  await openAdapt(page, '阳台番茄全记录');
  await toPublish(page, /視頻號/);
  await expect(list(page)).toContainText('還沒設定 AI');
  await both(page, 'publish-case-no-ai');
  await anthropic(desktop);
  const work = (await c.works.list({})).items[0];
  if (work === undefined) throw new Error('no work');
  const now = await c.works.get(work.id);
  await c.works.patch(work.id, {
    base_revision: now.current_revision_id,
    description: '三月播种，六月底收到第一批红番茄。',
  });
  await page.reload();
  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  await toPublish(page, /視頻號/);
  await expect(list(page)).not.toContainText('還沒設定 AI');
  await both(page, 'publish-1-video');
  upstream.script(
    'anthropic',
    { ...json({ wechat_channels: { summary: SUMMARY } }), delayMs: 3500 },
    json({ wechat_channels: { title: '朝南阳台种番茄的一百天' } }),
  );
  await openPlan(page);
  await plan(page)
    .getByRole('button', { name: /^開始填/ })
    .click();
  await expect(row(page, 'summary')).toContainText('正在寫');
  await both(page, 'publish-2-running');
  await expect(list(page).getByRole('button', { name: '全部撤銷' })).toBeVisible();
  await expect(row(page, 'title')).toContainText('朝南阳台种番茄的一百天');
  await both(page, 'publish-3-done');

  upstream.script('anthropic', fail('anthropic', 400, 'bad'));
  await tab(page, /抖音/).click();
  await row(page, 'summary').getByRole('button', { name: 'AI 填充' }).click();
  await expect(row(page, 'summary').getByRole('button', { name: '重試' })).toBeVisible();
  await both(page, 'publish-case-failed');

  await page.keyboard.press('Alt+Meta+Digit2');
  await showSideTab(page, 'AI');
  upstream.script(
    'anthropic',
    streamed('anthropic', {
      chunks: [],
      tool: {
        targets: [
          { platform: 'douyin', fields: ['summary', 'tags'] },
          { platform: 'wechat_channels', fields: ['summary', 'tags'] },
        ],
        work_fields: [],
        only_empty: false,
        title_only: false,
      },
      toolName: 'fill_platforms',
    }),
    json({
      douyin: { summary: SUMMARY, tags: ['阳台种菜', '番茄'] },
      wechat_channels: { summary: '四棵番茄的夏天。', tags: ['种菜'] },
    }),
  );
  const input = page
    .getByRole('complementary', { name: 'AI，作品 AI 助手' })
    .getByRole('textbox', { name: '交代這篇作品' });
  await input.fill('抖音和視頻號的描述、標籤一次填好');
  await input.press('Enter');
  await expect(page.locator('.yj-card[data-result="extract"]')).toContainText('已填好');
  await both(page, 'adapt-15-said');
});

test('發布 of an article and of a 貼圖', async ({ desktop }) => {
  test.setTimeout(240_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await anthropic(desktop);
  const pics: string[] = [];
  for (const color of ['#B5442E', '#2E7A3C', '#C98A2B'])
    pics.push(
      (await c.assets.upload({ data: await pngBytes(600, 800, color), filename: `${color}.png` }))
        .asset.id,
    );
  const article = await c.works.create({
    title: '阳台种番茄的第一个夏天，从播种到第一批红果子',
    markdown: BODY,
    source: 'mac-app',
    tags: ['阳台种菜', '番茄', '城市园艺'],
  });
  const media = await c.works.attachMedia(article.id, pics[0] ?? '');
  await c.works.patch(article.id, {
    base_revision: (await c.works.get(article.id)).current_revision_id,
    markdown: `${BODY}\n\n![番茄](${media.src})`,
  });
  const post = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(post.id, { base_revision: post.current_revision_id, images: pics });
  await openAdapt(page, '阳台种番茄的第一个夏天');
  await toPublish(page, /公眾號/);
  await expect(row(page, 'account')).toBeVisible();
  await both(page, 'publish-4-wechat');
  await openAdapt(page, '阳台收成');
  await toPublish(page, /小紅書/);
  await both(page, 'publish-5-image-post');
  // The text all platforms share, over a limit; and an article longer than suggested.
  const now = await c.works.get(post.id);
  await c.works.patch(post.id, {
    base_revision: now.current_revision_id,
    description: Array.from(
      { length: 24 },
      (_, i) => `${String(i + 1)}. 🍅 ${'六月底摘第一批番茄，每天早上浇一次水。'.repeat(3)}`,
    ).join('\n'),
  });
  await expect(row(page, 'summary')).toContainText('會改原稿，各平台共用');
  await both(page, 'publish-case-shared-over');
  await page.keyboard.press('Alt+Meta+Digit2');
  await openPlan(page);
  await plan(page).getByRole('radio', { name: '全部平台' }).click();
  await expect(plan(page)).not.toContainText('正在估算費用');
  await both(page, 'adapt-case-shared-over');
  await page.keyboard.press('Escape');
  const long = await c.works.create({
    title: '阳台番茄长文',
    markdown: '六月底摘第一批番茄，每天早上浇一次水。'.repeat(60),
    source: 'mac-app',
  });
  await c.variants.patch(long.id, 'xiaohongshu', {
    base_revision: 0,
    tags: ['番茄'],
    cover: { asset_id: pics[0] ?? '' },
  });
  await openAdapt(page, '阳台番茄长文');
  await toPublish(page, /小紅書/);
  await expect(row(page, 'body')).toContainText('仍可照發');
  await both(page, 'publish-case-long-article');
});
