import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { expect, type Locator, type Page } from '@playwright/test';
import { test, type Desktop } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

const V2 = process.env['QC_SHELL'] === 'v2';

/*
 * QC-205: renaming a work also renames the text's first block when it is a `#`
 * heading reading exactly the old title, in the same revision; any other
 * heading is left alone. From 作品庫 (work not open) and for an open work with
 * typing not yet saved. A rename meeting a newer revision (409)
 * writes neither. Runs in both shells (v1 renames the open work from 作品庫); the
 * v2 mode bar's own rename is in title-rename-v2.spec.ts.
 */

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/** Someone else saves the work just before the app's next PATCH of it, so that PATCH meets a real 409. */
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

const works = (page: Page): Locator => page.getByRole('region', { name: '作品', exact: true });
const card = (page: Page, title: string): Locator =>
  works(page).locator('.wcard', { has: page.locator('.wcard__title', { hasText: title }) });
const body = (page: Page): Locator =>
  page.locator('.tab-pane:not([hidden]) .qc-md-editor__content');

async function renameCard(page: Page, from: string, to: string): Promise<void> {
  await card(page, from).locator('.wcard__title').dblclick();
  await works(page)
    .getByRole('textbox', { name: `重新命名「${from}」` })
    .fill(to);
  await page.keyboard.press('Enter');
  await expect(card(page, to)).toBeVisible();
}

/**
 * Rename the open work: v2 from its mode bar; v1, which has none, from its card
 * in 作品庫, then back to it. (The tab's own double-click cannot start a
 * rename once the caret is in the text: a separate, older bug, see QC-205's notes.)
 */
async function renameOpen(
  page: Page,
  id: string,
  from: string,
  to: string,
  back = true,
): Promise<void> {
  if (V2) {
    await page.locator('.tab-pane:not([hidden]) .v2-modebar__title').dblclick();
    await page
      .locator('.tab-pane:not([hidden]) .v2-modebar')
      .getByRole('textbox', { name: `重新命名「${from}」` })
      .fill(to);
    await page.keyboard.press('Enter');
    return;
  }
  await goTo(page, '全部作品');
  await card(page, from).locator('.wcard__title').dblclick();
  await works(page)
    .getByRole('textbox', { name: `重新命名「${from}」` })
    .fill(to);
  await page.keyboard.press('Enter');
  if (back) await works(page).locator(`[data-work-id="${id}"] .wcard__cover`).click();
}

test('改名時開頭同字的 H1 一起改，不同就不動；未存的字保留；409 兩者都不寫（QC-205）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const same = await c.works.create({
    title: '京都散步路線',
    markdown: '# 京都散步路線\n\n從嵐山開始。\n',
    source: 'mac-app',
  });
  const other = await c.works.create({
    title: '秋天的咖啡店',
    markdown: '# 咖啡店清單\n\n三家。\n',
    source: 'mac-app',
  });
  const open = await c.works.create({
    title: '旅行打包清單',
    markdown: '# 旅行打包清單\n\n護照。\n',
    source: 'mac-app',
  });
  const md = async (id: string) => (await c.works.get(id)).markdown;

  await goTo(page, '全部作品');
  await expect(works(page).locator('.wcard')).toHaveCount(3);

  await test.step('作品庫改名（作品沒開）：同字的 H1 一起改，落在同一個版本', async () => {
    await renameCard(page, '京都散步路線', '京都慢慢走');
    await expect.poll(() => md(same.id)).toBe('# 京都慢慢走\n\n從嵐山開始。\n');
    const revs = await c.works.revisions(same.id);
    expect(revs.items).toHaveLength(2);
    expect((await c.works.get(same.id)).title).toBe('京都慢慢走');
  });

  await test.step('H1 和舊標題不同：只改標題', async () => {
    await renameCard(page, '秋天的咖啡店', '咖啡店散步');
    await expect.poll(async () => (await c.works.get(other.id)).title).toBe('咖啡店散步');
    expect(await md(other.id)).toBe('# 咖啡店清單\n\n三家。\n');
  });

  await test.step('作品開著、正文有未存的字：改名，H1 跟著改，剛打的字不被蓋掉', async () => {
    await card(page, '旅行打包清單').locator('.wcard__cover').click();
    await expect(body(page).locator('h1')).toHaveText('旅行打包清單');
    await body(page).getByText('護照。').click();
    await page.keyboard.press('Meta+ArrowRight');
    await page.keyboard.type('充電器。');
    await renameOpen(page, open.id, '旅行打包清單', '出門打包清單');
    await expect(body(page).locator('h1')).toHaveText('出門打包清單');
    await expect(body(page)).toContainText('護照。充電器。');
    await expect.poll(() => md(open.id)).toBe('# 出門打包清單\n\n護照。充電器。\n');
    expect((await c.works.get(open.id)).title).toBe('出門打包清單');
  });

  await test.step('衝突（409）：照既有提示，服務端的標題和正文都不被蓋掉', async () => {
    const before = await md(open.id);
    const beat = beatNextPatch(backend.app.server, c, open.id);
    try {
      await renameOpen(page, open.id, '出門打包清單', '撞上的名字', false);
      await expect(
        page
          .locator('[data-toast]')
          .filter({ hasText: '沒有改名：「出門打包清單」剛在別處修改過' }),
      ).toBeVisible();
      expect(beat.patches()).toBe(1);
      const server = await c.works.get(open.id);
      expect(server.title).toBe('出門打包清單');
      expect(server.markdown).toBe(before);
      expect(server.status).toBe('in_review');
    } finally {
      beat.restore();
    }
  });
});
