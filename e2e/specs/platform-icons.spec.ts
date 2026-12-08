import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { APP_ID, APP_SECRET, CF_TOKEN } from '../../services/mac-server/test/fake-publishing.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { openPlatformScreen, platformTabs } from '../fixtures/preview.js';
import { showStage } from '../fixtures/side.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-198: every place that names one of the four platforms draws its own icon (PlatformIcon):
 * the platform tabs of 適配 and 發布 (with the fill state as a dot on the icon), the status bar,
 * 發布檢查's title, the preview's corner mark, 同步到其他平台's source and targets, and the draft
 * mark on a work card. Fake relay and fake 公眾號 API; nothing leaves this Mac.
 * QC198_SHOTS=<dir> saves a screenshot of each place.
 */

const TITLE = '阳台种番茄的第一个夏天';
const IDS = ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'] as const;
const NAMES: Record<(typeof IDS)[number], string> = {
  xiaohongshu: '小紅書',
  wechat_mp: '微信公眾號',
  douyin: '抖音',
  wechat_channels: '微信視頻號',
};

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const icons = (within: Locator): Locator => within.locator('[data-platform-icon]');

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC198_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

/** The `attr` of each element in `list`, in order. */
async function attrs(list: Locator, attr: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < (await list.count()); i += 1)
    out.push((await list.nth(i).getAttribute(attr)) ?? '');
  return out;
}

/** The icons inside `within`, as the platform ids they draw. */
const drawn = (within: Locator): Promise<string[]> => attrs(icons(within), 'data-platform-icon');

const VARIANTS = [
  { name: 'light', scheme: 'light' },
  { name: 'dark', scheme: 'dark' },
] as const;

for (const v of VARIANTS) {
  test(`平台圖標：分頁、發布的狀態列、發布檢查、預覽角標、同步對話框、草稿標記都用平台自己的圖標（QC-198，${v.name}）`, async ({
    desktop,
  }) => {
    test.setTimeout(180_000);
    const { page, backend } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: v.scheme });
    const conn = await c.publishing.connect({ api_token: CF_TOKEN });
    const deployed = await c.publishing.deploy({
      connection_id: conn.id,
      app_id: APP_ID,
      app_secret: APP_SECRET,
    });
    const cover = await c.assets.upload({
      data: await pngBytes(600, 400, '#7A6A58'),
      filename: 'cover.png',
    });
    const work = await c.works.create({
      title: TITLE,
      markdown: `# ${TITLE}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
      source: 'mac-app',
      tags: ['阳台种菜'],
    });
    const wx = await c.variants.get(work.id, 'wechat_mp');
    await c.variants.patch(work.id, 'wechat_mp', {
      base_revision: wx.revision,
      title: '阳台番茄一个夏天二十斤',
      summary: '六平米阳台、四棵番茄。',
    });
    const sent = await c.publishing.send(work.id, {
      account_id: deployed.account.id,
      base_revision: (await c.works.get(work.id)).current_revision_id,
      action: 'create',
      fields: {
        title: '草稿',
        author: '秋',
        digest: '',
        content_source_url: '',
        need_open_comment: true,
        only_fans_can_comment: false,
      },
      cover_asset_id: cover.asset.id,
      figures: [],
    });
    await expect
      .poll(async () => (await c.publishing.publication(sent.id)).status)
      .toMatch(/succeeded|failed/);
    await page.reload();
    await switchToV2(page);
    await goTo(page, '全部作品');

    await test.step('作品卡的草稿標記：公眾號圖標', async () => {
      const chip = page.locator('.wcard [data-draft-chip]');
      await expect(chip).toHaveCount(1);
      await expect(icons(chip)).toHaveAttribute('data-platform-icon', 'wechat_mp');
      await shot(page, `${v.name}-1-draft-chip`);
    });

    await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
    await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();

    await test.step('適配：每個平台分頁都有自己的圖標，狀態點標出填好與否', async () => {
      await showStage(page, 'adapt');
      const tabs = await platformTabs(page);
      const tab = tabs.getByRole('tab');
      await expect(tab).toHaveCount(4);
      expect(await drawn(tabs)).toEqual([...IDS]);
      for (const id of IDS)
        await expect(tabs.locator(`[data-platform-icon="${id}"]`)).toBeVisible();
      // QC-222: fill state is conveyed cleanly via tab data-state and text (no protruding .pi__dot).
      await expect(tabs.locator('.pi__dot')).toHaveCount(0);
      const states = await attrs(tabs.locator('.pv-tab2'), 'data-state');
      expect(states).toHaveLength(4);
      expect(states.every((x) => x === 'full' || x === 'todo' || x === 'empty')).toBe(true);
      await shot(page, `${v.name}-2-adapt-tabs`);
    });

    await test.step('適配的狀態列：沒有各平台摘要（QC-203），右邊只有原稿版本與儲存狀態', async () => {
      const bar = pane(page).getByRole('contentinfo', { name: '狀態列' });
      await expect(bar.locator('[data-platform-icon]')).toHaveCount(0);
      await expect(bar.locator('.v2-status__left')).toHaveText('');
      await expect(bar.locator('.v2-status__right')).toContainText(/原稿 r\d+/);
      await expect(bar.locator('.v2-status__right')).toContainText('已儲存');
      // The platforms are named by the tabs above, each with its icon.
      expect(await drawn(await platformTabs(page))).toEqual([...IDS]);
      await shot(page, `${v.name}-3-adapt-status`);
    });

    await test.step('同步到其他平台：來源與每個目標都有圖標', async () => {
      await page.mouse.move(10, 10);
      await expect(pane(page).locator('.v2-stage-sw')).not.toHaveAttribute('data-open', '');
      await pane(page).getByRole('button', { name: '同步到其他平台' }).click();
      const dialog = page.getByRole('dialog', { name: '同步到其他平台' });
      await expect(dialog).toBeVisible();
      const ids = await drawn(dialog);
      expect(ids.length).toBeGreaterThanOrEqual(4);
      for (const id of IDS) expect(ids).toContain(id);
      await shot(page, `${v.name}-4-sync-dialog`);
      await dialog.getByRole('button', { name: '取消' }).click();
      await expect(dialog).toHaveCount(0);
    });

    await test.step('發布：分頁、發布檢查標題、狀態列、預覽角標', async () => {
      await showStage(page, 'publish');
      const tabs = await platformTabs(page);
      expect(await drawn(tabs)).toEqual([...IDS]);
      await tabs.getByRole('tab', { name: /公眾號/ }).click();
      // QC-216: the check chip opens 頁間 and adds a publish-check card with the platform icon.
      await pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' }).click();
      await expect(icons(pane(page).locator('.side .yj-chk .yj-card__ttl').last())).toHaveAttribute(
        'data-platform-icon',
        'wechat_mp',
      );
      await expect(pane(page).locator('[data-stand-in]')).toHaveCount(0);
      const bar = pane(page).getByRole('contentinfo', { name: '狀態列' });
      // QC-215 (decision 2026-12-05): the status bar carries no platform marks in any stage.
      await expect(icons(bar)).toHaveCount(0);
      await expect(bar.locator('.v2-status__right')).toContainText('已儲存');
      await openPlatformScreen(page, /公眾號/, '刷到時');
      // QC-223: WeChat publish hides the corner sim note and shows its platform icon in the side card header.
      await expect(pane(page).locator('.v2-wx-card__brand [data-platform-icon]')).toHaveAttribute(
        'data-platform-icon',
        'wechat_mp',
      );
      await shot(page, `${v.name}-5-publish`);
      for (const id of IDS) {
        await tabs.locator(`[data-platform-icon="${id}"]`).click();
        if (id === 'wechat_mp') {
          await expect(
            pane(page).locator('.v2-wx-card__brand [data-platform-icon]'),
          ).toHaveAttribute('data-platform-icon', 'wechat_mp');
        } else {
          // The corner mark is on the phone screens (正文, 刷到時) and has no name beside it, so the icon is an image named for the platform.
          const badge = pane(page).locator('.pv-stage__sim [data-platform-icon]');
          await expect(badge).toHaveAttribute('data-platform-icon', id);
          await expect(badge).toHaveAttribute('role', 'img');
          await expect(badge).toHaveAttribute('aria-label', NAMES[id]);
        }
      }
    });
  });
}
