import { expect, type Locator, type Page } from '@playwright/test';
import type { Platform } from '../../packages/contracts/src/index.js';
import { ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268, from the fourth round with real models (here against local fakes; CREATORHUB_HOME is
 * temporary): a work nobody named can be filled from every page, a reply's bold beside Chinese
 * punctuation, the platform's own name for its text, and 「都填好了」 beside its tick.
 */

const BODY = '今年春天，我在六平米的阳台上种了四棵番茄。\n\n光照比肥料重要。\n';
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const panel = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
const field = (page: Page, name: string): Locator =>
  pane(page)
    .locator('.pd-card')
    .filter({ has: page.getByRole('textbox', { name }) });

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC268_SHOTS'];
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

/** Everything but the title is filled on these platforms before the work is opened. */
async function open({ page, backend }: Desktop, title: string, full: readonly Platform[] = []) {
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title, markdown: BODY, source: 'mac-app' });
  const cover = (
    await c.assets.upload({ data: await pngBytes(900, 1200, '#B5442E'), filename: 'tomato.png' })
  ).asset.id;
  for (const platform of full)
    await c.variants.patch(work.id, platform, {
      base_revision: 0,
      cover: { asset_id: cover },
      ...(platform === 'xiaohongshu' ? {} : { summary: '春天种下四棵番茄，六月底才收成。' }),
      tags: ['番茄'],
    });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', /create|adapt/);
  return { c, work };
}

async function adapt(page: Page, platform: RegExp): Promise<void> {
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await pane(page)
    .getByRole('tablist', { name: '平台' })
    .getByRole('tab', { name: platform })
    .click();
}

test('v2 未命名的作品：創作、適配、發布都算缺標題，也都能用 AI 補（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, upstream } = desktop;
  const { c, work } = await open(desktop, '未命名', [
    'xiaohongshu',
    'wechat_mp',
    'douyin',
    'wechat_channels',
  ]);

  await test.step('創作：標題下的按鈕是填充，不是優化；寫進作品，可撤銷', async () => {
    const place = pane(page).locator('.own-place--title');
    const title = pane(page).getByRole('textbox', { name: '標題', exact: true });
    upstream.script(
      'anthropic',
      ok('anthropic', JSON.stringify({ work: { title: '六平米阳台的番茄' } })),
    );
    await place.getByRole('button', { name: 'AI 填充' }).click();
    await expect(title).toHaveValue('六平米阳台的番茄');
    await place.getByRole('button', { name: '撤銷' }).click();
    await expect(title).toHaveValue('未命名');
    await expect(place.getByRole('button', { name: 'AI 填充' })).toBeEnabled();
  });

  await test.step('其他欄都填好，只缺標題：四個平台的「AI 補齊」都能按', async () => {
    for (const platform of [/小紅書/, /公眾號/, /抖音/, /視頻號/]) {
      await adapt(page, platform);
      await expect(pane(page).locator('.pd-gaps')).toContainText('標題');
      await expect(pane(page).getByRole('button', { name: 'AI 補齊 1 項' })).toBeEnabled();
    }
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'r4-1-untitled');
  });

  await test.step('發布：檢查也說缺標題，旁邊就能填', async () => {
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await showSideTab(page, 'AI');
    const check = panel(page).getByRole('button', { name: 'AI 填充' }).first();
    await expect(check).toBeEnabled();
  });

  await test.step('適配按補齊：寫進這個平台的標題', async () => {
    await adapt(page, /抖音/);
    await pane(page).getByRole('button', { name: 'AI 補齊 1 項' }).click();
    const plan = page.getByRole('dialog', { name: 'AI 補齊' });
    await expect(plan.getByRole('checkbox', { name: /^標題/ })).toBeChecked();
    upstream.script(
      'anthropic',
      ok('anthropic', JSON.stringify({ douyin: { title: '四棵番茄的夏天' } })),
    );
    await plan.getByRole('button', { name: /^開始填 1 項/ }).click();
    await expect(field(page, '標題').getByRole('textbox')).toHaveValue('四棵番茄的夏天');
    expect((await c.variants.get(work.id, 'douyin')).title).toBe('四棵番茄的夏天');
    expect((await c.works.get(work.id)).title).toBe('未命名');
  });
});

test('v2 視頻號的描述：指令、卡片和欄位同一個名字；都填好時勾和字在同一行（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, upstream } = desktop;
  await open(desktop, '阳台番茄', ['wechat_channels']);
  await showSideTab(page, 'AI');

  await test.step('視頻號叫描述', async () => {
    await adapt(page, /視頻號/);
    await field(page, '描述').getByRole('textbox').click();
    upstream.script('anthropic', streamed('anthropic', { chunks: ['四棵番茄，六月底收成。'] }));
    await panel(page).getByRole('button', { name: '/縮短描述' }).click();
    await expect(panel(page).locator('.yj-card[data-result="variant"]')).toContainText(
      '已改寫描述',
    );
    await expect(panel(page).locator('.yj-u__cmd')).toHaveText('/縮短描述');
    await expect(panel(page)).not.toContainText('摘要');
    await shot(page, 'r4-3-field-name');
  });

  await test.step('公眾號仍叫摘要', async () => {
    await adapt(page, /公眾號/);
    await field(page, '摘要').getByRole('textbox').click();
    await expect(panel(page).getByRole('button', { name: '/縮短摘要' })).toBeVisible();
  });

  await test.step('都填好了：勾在文字旁邊', async () => {
    await adapt(page, /視頻號/);
    const done = pane(page).locator('.pd-gaps__ok');
    await expect(done).toHaveText('都填好了');
    const tick = await done.locator('svg').boundingBox();
    const line = await done.boundingBox();
    if (tick === null || line === null) throw new Error('not drawn');
    expect(line.height).toBeLessThan(30);
    expect(tick.y).toBeGreaterThanOrEqual(line.y - 2);
    expect(tick.y + tick.height).toBeLessThanOrEqual(line.y + line.height + 2);
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'r4-4-all-filled');
  });
});

test('v2 對話回覆：粗體緊接中文標點也是粗體，行內程式碼照原樣（QC-268）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  await open(desktop, '阳台番茄');
  await showSideTab(page, 'AI');
  upstream.script(
    'anthropic',
    streamed('anthropic', {
      chunks: ['标题可以用**“六平米', '”**开头，再接**“四棵番茄”**。写成 `**“好”**` 就不行。'],
    }),
  );
  const box = panel(page).getByRole('textbox', { name: '交代這篇作品' });
  await box.fill('标题怎么写？');
  await box.press('Enter');
  const said = panel(page).locator('.yj-a').last();
  await expect(said.locator('strong')).toHaveText(['“六平米”', '“四棵番茄”']);
  await expect(said.locator('code')).toHaveText('**“好”**');
  await expect(said.locator('p').first()).toHaveText(
    '标题可以用“六平米”开头，再接“四棵番茄”。写成 **“好”** 就不行。',
  );
  await shot(page, 'r4-2-bold');
});
