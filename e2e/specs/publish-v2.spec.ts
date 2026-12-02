import { expect, type Locator, type Page } from '@playwright/test';
import type { Platform } from '../../packages/contracts/src/index.js';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M5: 發布 in v2 (PT-20261130-003 V-06; M0 feature map E9 to E13),
 * against a fake Claude (CREATORHUB_HOME is temporary): the platform tabs go
 * across the work; 發布檢查 lists the chosen platform's items with why and
 * 去修改 (to 適配, the field focused); a 摘要 past 草稿箱's 120 blocks only
 * that delivery and AI 縮短 beside it fixes it; a platform without a
 * delivery says it is preview only; the status bar gives the counts.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const json = (value: unknown) => ok('anthropic', JSON.stringify(value));
const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const platforms = (page: Page): Locator =>
  pane(page).locator('.v2-platbar').getByRole('tablist', { name: '平台' });
const check = (page: Page): Locator => pane(page).getByRole('region', { name: '發布檢查' });
const row = (page: Page, id: string): Locator => check(page).locator(`[data-item="${id}"]`);
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });

test('v2 發布：平台列、發布檢查、去修改、摘要超長只擋草稿箱與 AI 縮短（QC-161 M5）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const picture = (
    await c.assets.upload({ data: await pngBytes(1336, 600, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const work = await c.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: '',
    source: 'mac-app',
  });
  const { src } = await c.works.attachMedia(work.id, picture.id);
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: `今年春天，我在六平米的阳台上种了四棵番茄。\n\n![番茄](${src})\n`,
  });
  const patch = async (platform: Platform, input: object) => {
    const v = await c.variants.get(work.id, platform);
    await c.variants.patch(work.id, platform, { base_revision: v.revision, ...input });
  };
  await patch('wechat_mp', { summary: `${'番茄'.repeat(65)}。`, cover: { asset_id: picture.id } });

  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit3');
  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');

  await test.step('平台列橫跨工作區；發布檢查逐項、摘要超長是阻塞，只擋草稿箱', async () => {
    await expect(platforms(page).getByRole('tab')).toHaveCount(4);
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await expect(check(page)).toContainText('微信公眾號');
    await expect(row(page, 'title')).toHaveAttribute('data-level', 'ok');
    await expect(row(page, 'summary')).toHaveAttribute('data-level', 'blocking');
    await expect(row(page, 'summary')).toContainText('超出 11 字');
    await expect(row(page, 'summary')).toContainText('會擋住傳到草稿箱');
    await expect(check(page).getByRole('status')).toContainText('項阻塞');
    await expect(check(page)).toContainText('傳到草稿箱：建立或更新一份公眾號草稿，不發表');
    await expect(status(page)).toContainText(/公眾號：\d+ 項建議 · [1-9] 項阻塞/);
  });

  await test.step('AI 縮短就在阻塞那一列旁邊；縮好後不再阻塞', async () => {
    upstream.script('anthropic', json({ summary: '六平米阳台，四棵番茄，二十斤。' }));
    await row(page, 'summary').getByRole('button', { name: 'AI 縮短' }).click();
    await expect(row(page, 'summary')).toHaveAttribute('data-level', 'ok');
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).summary)
      .toBe('六平米阳台，四棵番茄，二十斤。');
  });

  await test.step('去修改：跳到適配，那一欄取得焦點', async () => {
    await expect(row(page, 'tags')).toHaveAttribute('data-level', 'suggestion');
    await row(page, 'tags').getByRole('button', { name: '去修改標籤' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(
      pane(page).locator('.v2-stage').getByRole('textbox', { name: '輸入標籤' }),
    ).toBeFocused();
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  });

  await test.step('沒有交付的平台說只有預覽', async () => {
    await platforms(page)
      .getByRole('tab', { name: /小紅書/ })
      .click();
    await expect(check(page)).toContainText('小紅書');
    await expect(check(page)).toContainText('這個平台目前只有預覽');
    await expect(row(page, 'summary')).toHaveCount(0);
  });
});
