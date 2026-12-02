import { expect, type Locator, type Page } from '@playwright/test';
import { createClient } from '../../packages/api-client/src/index.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { translate } from '../../packages/i18n/src/index.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M6 batch 2: the pages outside the editor in shell v2. A title or name
 * cut off by its card, row or tile shows whole in a tip, on hover and on
 * keyboard focus (UiCard's rule, DESIGN.md 「自適應收合」); nothing cut off,
 * no tip; v1 keeps its own `title` tips.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const LONG =
  '阳台种番茄的第一个夏天：从一粒种子到二十斤果实，选种、育苗、搭架、授粉与病虫害防治的完整记录';
const WORKSPACE = translate('zh-Hant', 'shellV2.workspaceMenu');
const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const tip = (page: Page): Locator => page.locator('.tip.ui-tip-full:popover-open');

async function noTip(page: Page, target: Locator): Promise<void> {
  await page.mouse.move(0, 0);
  await expect(tip(page)).toBeHidden();
  await target.hover();
  // The tip's delay has passed and still nothing: the absence is the point.
  await page.waitForTimeout(800);
  await expect(tip(page)).toBeHidden();
}

test('v2 頁面：截斷的標題與名稱滑過或聚焦顯示全文，沒截斷不顯示（QC-161 M6 第二批）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const long = await c.works.create({ title: LONG, markdown: '六平米。', source: 'mac-app' });
  await c.works.create({ title: '周末腌一坛泡菜', markdown: '泡菜。', source: 'mac-app' });
  const gone = await c.works.create({
    title: `${LONG}（旧稿）`,
    markdown: '旧。',
    source: 'mac-app',
  });
  await c.works.trash(gone.id, { base_revision: gone.current_revision_id });
  await c.assets.upload({ data: await pngBytes(64, 48, '#9E4428'), filename: `${LONG}.png` });
  const agent = createClient({
    baseUrl: backend.baseUrl,
    token: backend.tokens.create({ name: '寫作助手', scopes: ['read', 'propose'] }).secret,
  });
  await agent.proposals.create(
    long.id,
    {
      base_revision: long.current_revision_id,
      markdown: '六平米。\n\n补一段。',
      note: '补上第三天傍晚的路线，顺便把渡月桥、竹林小径和常寂光寺的开放时间与门票价格都查清楚',
    },
    { idempotencyKey: 'pages-v2-proposal' },
  );
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);

  await test.step('作品庫卡片：滑過與鍵盤聚焦', async () => {
    await goTo(page, '全部作品');
    const card = page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄的第一个夏天' });
    await card.hover();
    await expect(tip(page)).toHaveText(LONG);
    await page.mouse.move(0, 0);
    await expect(tip(page)).toBeHidden();
    // Keyboard focus (a scripted focus() is not keyboard): back one stop and Tab onto it.
    await card.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(card).toBeFocused();
    await expect(tip(page)).toHaveText(LONG);
    await page.keyboard.press('Escape');
    await expect(tip(page)).toBeHidden();
    // No native tip on top of it in v2.
    await expect(card).not.toHaveAttribute('title');
    await noTip(page, page.locator('.card-grid .wcard').filter({ hasText: '周末腌一坛泡菜' }));
  });

  await test.step('回收站卡片', async () => {
    await nav(page)
      .locator('.v2-sb__foot')
      .getByRole('button', { name: WORKSPACE, exact: true })
      .click();
    await page.getByRole('menuitem', { name: /^回收站/ }).click();
    const card = page.locator('.wcard--trashed').filter({ hasText: '阳台种番茄' });
    await card.hover();
    await expect(tip(page)).toHaveText(`${LONG}（旧稿）`);
    await expect(card).not.toHaveAttribute('title');
  });

  await test.step('素材庫縮圖的檔名', async () => {
    await goTo(page, '素材庫');
    const tile = page.locator('.atile').filter({ hasText: '阳台种番茄' });
    await tile.hover();
    await expect(tip(page)).toHaveText(`${LONG}.png`);
  });

  await test.step('Agent 提案的列：作品名與 Agent 說明', async () => {
    await page.mouse.move(0, 0);
    await nav(page)
      .getByRole('button', { name: /^Agent 提案/ })
      .first()
      .click();
    const row = page.locator('.pr-row').first();
    await row.hover();
    await expect(tip(page)).toContainText(LONG);
    await expect(tip(page)).toContainText('常寂光寺的开放时间与门票价格都查清楚');
  });
});
