import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok } from '../../services/mac-server/test/fake-ai.js';
import { videoResult } from '../../services/mac-server/test/fake-gemini-video.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268: screenshots of 創作 with the content of PT-20261216-001, named like the prototype's shots,
 * to set beside them. Not part of the suite: run with e2e/baseline/playwright.config.ts. AI is a
 * local fake; CREATORHUB_HOME is temporary. QC268_SHOTS picks the folder.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env['QC268_SHOTS'] ?? path.join(here, '..', '..', 'tmp', 'qc268-shots');
const CLIP = path.join(here, '..', 'fixtures', 'media', 'portrait-8s.webm');
type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));
const note = (page: Page): Locator => pane(page).locator('.cr-note');
const menuButton = (page: Page): Locator =>
  pane(page).getByRole('button', { name: '用 AI 寫這篇' });

async function both(page: Page, name: string): Promise<void> {
  await page.mouse.move(5, 895);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(OUT, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function open(page: Page, title: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', 'create');
}

async function agree({ backend }: Desktop): Promise<void> {
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  await backend.client.ai.consent(
    'anthropic',
    backend.ai.providerStatus('anthropic').notice.version,
  );
}

async function drawWith({ backend, upstream }: Desktop): Promise<void> {
  const relay = await backend.client.ai.setKey(
    'new-api',
    'sk-relay-fake-0123456789',
    'https://relay.invalid/v1',
  );
  await backend.client.ai.consent(
    'new-api',
    relay.notice.version,
    relay.notice.credential_id ?? '',
  );
  upstream.modelsReply = { body: { data: [{ id: 'gpt-image-1' }] } };
}

const DRAFT =
  '周六早上去菜市场，挑了两棵卷心菜、一根胡萝卜和一小把花椒。\n\n菜洗净晾干，坛子用开水烫过，再倒扣沥干。水开后放盐和花椒，放凉才能倒进坛子。\n\n【待补充：坛子的容量】\n\n封好坛口，放在阴凉处，五天后就能尝第一口。';
const BODY =
  '今年春天，我在六平米的阳台上种了四棵番茄。光照比肥料重要，搭架要趁早。\n\n三月中旬播种，第七天出芽，第二十天移进大盆。矮生品种不用太高的架子，一根竹竿就够。\n\n六月底收了第一批红果，做成两罐番茄酱。\n';

test('an article: empty, drafted, its menu, a picture, and what can go wrong', async ({
  desktop,
}) => {
  test.setTimeout(240_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.works.create({ title: '周末腌一坛泡菜', markdown: '', source: 'mac-app' });
  await open(page, '周末腌一坛泡菜');
  const start = pane(page).locator('.cr-start');
  await expect(start).toContainText('還沒設定 AI');
  await both(page, 'create-case-no-ai');
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await page.reload();
  await expect(start).toContainText('US$');
  await both(page, 'create-1-empty');
  await start.getByRole('textbox').fill('写给第一次做的人，步骤写清楚，口气轻松一点');
  await start.getByRole('button', { name: '用 AI 起草' }).click();
  await expect(page.getByRole('dialog', { name: /^第一次用/ })).toContainText('US$');
  await both(page, 'create-first-time');
  upstream.script('anthropic', fail('anthropic', 400, 'bad'));
  await page.getByRole('button', { name: /^同意並/ }).click();
  await expect(start.getByRole('alert')).toBeVisible();
  await both(page, 'create-case-failed');
  upstream.script('anthropic', { ...ok('anthropic', DRAFT), delayMs: 3000 });
  await start.getByRole('button', { name: '用 AI 起草' }).click();
  await expect(start).toContainText('正在照標題起草');
  await both(page, 'create-2-drafting');
  await expect(note(page)).toContainText('AI 起草了');
  await both(page, 'create-3-drafted');

  await drawWith(desktop);
  await c.works.create({
    title: '阳台种番茄的第一个夏天，从播种到第一批红果子',
    markdown: BODY,
    source: 'mac-app',
  });
  await open(page, '阳台种番茄的第一个夏天');
  await expect(pane(page).locator('.cr-more')).toBeVisible();
  await both(page, 'create-4-article');
  await menuButton(page).click();
  await both(page, 'create-10-article-menu');
  await page.getByRole('menuitem', { name: '配一張圖…' }).click();
  const picture = page.getByRole('dialog', { name: '配一張圖' });
  await picture
    .getByRole('textbox', { name: '畫什麼' })
    .fill('朝南阳台上成串转红的小番茄，暖色调扁平插画，背景干净');
  await expect(picture.getByRole('button', { name: '開始畫' })).toBeEnabled();
  await both(page, 'create-7-picture');
  await page.keyboard.press('Escape');
  upstream.script('anthropic', ok('anthropic', BODY.replace('今年春天，我', '今年开春，我')));
  await menuButton(page).click();
  await page.getByRole('menuitem', { name: '潤色' }).click();
  await expect(pane(page).locator('.cand-bar').first()).toBeVisible();
  await both(page, 'create-6-polished');
});

test('a 貼圖 and a 視頻: the work’s own fields', async ({ desktop }) => {
  test.setTimeout(240_000);
  const { page, backend, geminiVideo, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  await drawWith(desktop);
  const images: string[] = [];
  for (const color of ['#B5442E', '#2E7A3C', '#C98B2B'])
    images.push(
      (await c.assets.upload({ data: await pngBytes(600, 800, color), filename: `${color}.png` }))
        .asset.id,
    );
  const post = await c.works.create({
    title: '阳台番茄全记录！从播种到第一批红果的过程',
    type: 'image',
    source: 'mac-app',
  });
  await c.works.patch(post.id, { base_revision: post.current_revision_id, images });
  await open(page, '阳台番茄全记录');
  await showSideTab(page, 'AI');
  await expect(pane(page).locator('.own-head')).toContainText('還差 1 項');
  await pane(page).locator('.own-head').scrollIntoViewIfNeeded();
  await both(page, 'create-8-image-post');
  upstream.script('anthropic', fail('anthropic', 400, 'bad'));
  await pane(page)
    .locator('.own-place--description')
    .getByRole('button', { name: 'AI 填充' })
    .click();
  await expect(pane(page).locator('.own-place--description').getByRole('alert')).toBeVisible();
  await both(page, 'create-case-field-failed');
  upstream.script(
    'anthropic',
    json({ work: { description: '三月播种，六月底收到第一批红番茄。' } }),
  );
  await pane(page).locator('.own-place--description').getByRole('button', { name: '重試' }).click();
  await expect(pane(page).getByRole('textbox', { name: '描述' })).not.toHaveValue('');
  await both(page, 'create-image-post-done');

  await c.ai.setKey('gemini', 'AIzaFakeQc268ShotsKey0123456789');
  const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'tomato.webm' })).asset;
  backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);
  const video = await c.works.create({
    title: '阳台番茄的一百天，从播种到红果',
    type: 'video',
    source: 'mac-app',
  });
  await c.works.patch(video.id, {
    base_revision: video.current_revision_id,
    video_asset_id: clip.id,
  });
  geminiVideo.generateReplies.push({
    body: videoResult({
      title_suggestions: ['阳台也能种出满盆小番茄：从播种到收获全过程', '阳台番茄收获记'],
      description_suggestions: ['三月播种，六月底收到第一批红番茄。'],
      cover_suggestions: [{ time_seconds: 1, reason: '成串红果占满画面。' }],
    }),
  });
  await open(page, '阳台番茄的一百天');
  await showSideTab(page, 'AI');
  const side = pane(page).locator('section.side').getByRole('complementary', { name: 'AI 理解' });
  await side.getByRole('button', { name: '分析視頻' }).click();
  const dialog = page.getByRole('dialog', { name: /Google/ });
  await dialog.getByRole('checkbox', { name: /我了解視頻會上傳到/ }).check();
  await dialog.getByRole('button', { name: /同意並上傳|上傳並分析/ }).click();
  await expect(side.getByRole('heading', { name: '標題建議' })).toBeVisible();
  await expect(pane(page).locator('.own-head')).toContainText('還差 2 項');
  await pane(page).locator('.own-head').scrollIntoViewIfNeeded();
  await both(page, 'create-9-video');
});
