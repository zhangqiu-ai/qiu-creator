import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { expect, type Locator, type Page } from '@playwright/test';
import { test, type Desktop } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-204: double-clicking the work's title in the mode bar renames it in place,
 * through the same path as the tab's rename (QC-052): ↩ or leaving the field
 * saves, esc cancels, a blank name sends nothing, and a rename that meets a
 * newer revision (409) keeps the old name and says so. A long title's field
 * stays inside the path; the sidebar toggle and the primary button keep their place.
 */

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Before the app's next PATCH of the work reaches the service, someone else
 * saves the work first, so the service answers that PATCH with a real 409.
 */
function beatNextPatch(server: Server, client: Desktop['backend']['client'], id: string) {
  const handlers = server.listeners('request') as Handler[];
  const pass = (req: IncomingMessage, res: ServerResponse) => {
    for (const h of handlers) h.call(server, req, res);
  };
  let patches = 0;
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'PATCH' || req.url !== `/api/v1/works/${id}` || patches > 0) {
      pass(req, res);
      return;
    }
    patches += 1;
    req.pause();
    void client.works
      .get(id)
      .then((w) =>
        client.works.patch(id, { status: 'in_review', base_revision: w.current_revision_id }),
      )
      .then(() => {
        pass(req, res);
      });
  });
  return {
    patches: () => patches,
    restore: () => {
      server.removeAllListeners('request');
      for (const h of handlers) server.on('request', h);
    },
  };
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const modeTitle = (page: Page): Locator => pane(page).locator('.v2-modebar__title');
const field = (page: Page): Locator =>
  pane(page)
    .locator('.v2-modebar')
    .getByRole('textbox', { name: /^重新命名「/ });

async function openWork(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(modeTitle(page)).toHaveText(title);
}

test('作品列標題雙擊原地改名：↩ 與失焦儲存，esc 取消，空白不存，衝突保留原名（QC-204）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const work = await c.works.create({
    title: '共享盘里的老 Excel 不用重写',
    markdown: '# 共享盘里的老 Excel 不用重写\n\n先把表格接上来。\n',
    source: 'mac-app',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await openWork(page, '共享盘里的老 Excel 不用重写');
  const revisionOf = async () => (await c.works.get(work.id)).current_revision_id;

  await test.step('雙擊：變成輸入框，全選原標題；↩ 儲存，分頁、正文標題、同字的 H1 與服務端一起改', async () => {
    await modeTitle(page).dblclick();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('共享盘里的老 Excel 不用重写');
    expect(
      await page.evaluate(
        `(() => { const el = document.activeElement; return el.selectionStart === 0 && el.selectionEnd === el.value.length; })()`,
      ),
    ).toBe(true);
    await page.keyboard.type('老 Excel 接上就能用');
    await page.keyboard.press('Enter');
    await expect(field(page)).toHaveCount(0);
    await expect(modeTitle(page)).toHaveText('老 Excel 接上就能用');
    await expect(page.getByRole('tab', { selected: true })).toContainText('老 Excel 接上就能用');
    await expect(pane(page).getByRole('textbox', { name: '標題' })).toHaveValue(
      '老 Excel 接上就能用',
    );
    await expect.poll(async () => (await c.works.get(work.id)).title).toBe('老 Excel 接上就能用');
    // QC-205: the first heading read the old title, so it was renamed with it.
    expect((await c.works.get(work.id)).markdown).toBe(
      '# 老 Excel 接上就能用\n\n先把表格接上来。\n',
    );
    await expect(pane(page).locator('.qc-md-editor__content h1')).toHaveText('老 Excel 接上就能用');
  });

  await test.step('esc 取消：標題與 revision 都不變', async () => {
    const before = await revisionOf();
    await modeTitle(page).dblclick();
    await field(page).fill('不該存下來的名字');
    await page.keyboard.press('Escape');
    await expect(field(page)).toHaveCount(0);
    await expect(modeTitle(page)).toHaveText('老 Excel 接上就能用');
    expect(await revisionOf()).toBe(before);
  });

  await test.step('清空或只剩空白：不送出，原名保留', async () => {
    const before = await revisionOf();
    await modeTitle(page).dblclick();
    await field(page).fill('   ');
    await page.keyboard.press('Enter');
    await expect(field(page)).toHaveCount(0);
    await expect(modeTitle(page)).toHaveText('老 Excel 接上就能用');
    expect(await revisionOf()).toBe(before);
  });

  await test.step('失焦即儲存', async () => {
    await modeTitle(page).dblclick();
    await field(page).fill('老 Excel 不用重写');
    await page.locator('.v2-top__end .v2-modebar__side').focus();
    await expect(field(page)).toHaveCount(0);
    await expect(modeTitle(page)).toHaveText('老 Excel 不用重写');
    await expect.poll(async () => (await c.works.get(work.id)).title).toBe('老 Excel 不用重写');
  });

  await test.step('衝突（409）：照分頁改名的提示，標題回到原名，服務端不被蓋掉', async () => {
    const beat = beatNextPatch(backend.app.server, c, work.id);
    try {
      await modeTitle(page).dblclick();
      await field(page).fill('會撞上的名字');
      await page.keyboard.press('Enter');
      await expect(
        page
          .locator('[data-toast]')
          .filter({ hasText: '沒有改名：「老 Excel 不用重写」剛在別處修改過' }),
      ).toBeVisible();
      expect(beat.patches()).toBe(1);
      await expect(modeTitle(page)).toHaveText('老 Excel 不用重写');
      const server = await c.works.get(work.id);
      expect(server.title).toBe('老 Excel 不用重写');
      expect(server.status).toBe('in_review');
    } finally {
      beat.restore();
    }
  });
});

test('作品列長標題改名：輸入框不撐破作品列，側邊欄與主要按鈕留在原位（QC-204）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const long =
    '共享盘里的老 Excel 不用重写！用一个小工具把十年来的报表、库存和客户名单一次接上，再也不用每周手动复制粘贴到新系统里，团队每个人都能直接查';
  await backend.client.works.create({
    title: long,
    markdown: '先把表格接上来。\n',
    source: 'mac-app',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await openWork(page, long);
    const bar = pane(page).locator('.v2-modebar');
    const side = page.locator('.v2-top__end .v2-modebar__side');
    const primary = bar.locator('.v2-modebar__primary');
    const sideBefore = await side.boundingBox();
    const primaryBefore = await primary.boundingBox();
    await modeTitle(page).dblclick();
    await expect(field(page)).toBeFocused();
    const barBox = await bar.boundingBox();
    const pathBox = await bar.locator('.v2-modebar__path').boundingBox();
    const fieldBox = await field(page).boundingBox();
    if (barBox === null || pathBox === null || fieldBox === null) throw new Error('no box');
    expect(fieldBox.x + fieldBox.width).toBeLessThanOrEqual(pathBox.x + pathBox.width + 0.5);
    expect(fieldBox.y).toBeGreaterThanOrEqual(barBox.y);
    expect(fieldBox.y + fieldBox.height).toBeLessThanOrEqual(barBox.y + barBox.height);
    expect(await side.boundingBox()).toEqual(sideBefore);
    expect(await primary.boundingBox()).toEqual(primaryBefore);
    const primaryNow = await primary.boundingBox();
    if (primaryNow === null) throw new Error('no box');
    expect(primaryNow.x + primaryNow.width).toBeLessThanOrEqual(barBox.x + barBox.width);
    await page.keyboard.press('Escape');
    await expect(modeTitle(page)).toHaveText(long);
  }
});
