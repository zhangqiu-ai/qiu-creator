import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-181: searching refreshes without a flash, in both shells. While a search
 * narrows (作品庫 and 素材庫): cards that stay are the same DOM nodes (never
 * remounted), the grid never shows an empty state or a skeleton in between,
 * and nothing is searched while an input method is composing.
 */

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

function countSearches(server: Server, path: 'works' | 'assets'): () => number {
  const handlers = server.listeners('request') as Handler[];
  let n = 0;
  server.removeAllListeners('request');
  const pattern = new RegExp(`^/api/v1/${path}\\?.*\\bq=`);
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && pattern.test(req.url ?? '')) n += 1;
    for (const h of handlers) h.call(server, req, res);
  });
  return () => n;
}

/** Watch the page for a blank moment: an empty state or a skeleton showing up. */
const WATCH = `{
  window.qcBlank = false;
  new MutationObserver(() => {
    if (document.querySelector('main.page .state-card, main.page .wcard--skeleton, main.page .atile--skeleton'))
      window.qcBlank = true;
  }).observe(document.body, { childList: true, subtree: true });
}`;

/** Tag the cards or tiles on screen, so a remount (a new node) is seen. */
const tag = (page: Page, selector: string) =>
  page.evaluate(
    `document.querySelectorAll(${JSON.stringify(selector)}).forEach((n) => { n.dataset.qcSeen = '1'; })`,
  );

async function typeSlowly(page: Page, input: Locator, text: string): Promise<void> {
  await input.click();
  for (const ch of text) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(60);
  }
}

async function composeThenCommit(page: Page, steps: string[], committed: string) {
  const cdp = await page.context().newCDPSession(page);
  for (const text of steps)
    await cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  await page.waitForTimeout(500);
  return async () => {
    await cdp.send('Input.insertText', { text: committed });
  };
}

for (const shell of ['v1', 'v2'] as const)
  test(`搜尋無感刷新（${shell}）：留下的卡片不重新掛載、不出現空狀態、組字時不搜（QC-181）`, async ({
    desktop,
  }) => {
    test.setTimeout(120_000);
    const { page, backend } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    for (let i = 0; i < 40; i += 1)
      await c.works.create({
        title: i < 12 ? `城市散步 ${String(i + 1)}：京都` : `阳台番茄 ${String(i + 1)}`,
        markdown: '笔记。',
        source: 'mac-app',
      });
    for (let i = 0; i < 6; i += 1)
      await c.assets.upload({
        // A different picture each: the service keeps one copy of identical files.
        data: await pngBytes(200, 150, `#9E44${String(20 + i * 11)}`),
        filename: i < 3 ? `城市散步-${String(i)}.png` : `番茄-${String(i)}.png`,
      });
    await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
    if (shell === 'v2') await switchToV2(page);

    await test.step('作品庫：「城市」→「城市散步」，留下的卡片是同一個節點', async () => {
      await goTo(page, '全部作品');
      const search = page.locator('main.page .page__tools .search input').first();
      const works = countSearches(backend.app.server, 'works');
      await typeSlowly(page, search, '城市');
      const cards = page.locator('.card-grid .wcard');
      await expect(cards).toHaveCount(12);
      await tag(page, '.card-grid .wcard');
      await page.evaluate(WATCH);
      await typeSlowly(page, search, '散步');
      await expect(cards).toHaveCount(12);
      // Every card that stayed is the node it was before: nothing remounted.
      await expect(page.locator('.card-grid .wcard[data-qc-seen="1"]')).toHaveCount(12);
      await search.fill('城市散步 1');
      await expect(cards.first()).toBeVisible();
      await expect.poll(() => cards.count()).toBeLessThan(12);
      await expect(cards.locator('xpath=self::*[not(@data-qc-seen)]')).toHaveCount(0);
      expect(await page.evaluate<boolean>('window.qcBlank')).toBe(false);

      // Composing: no search goes out until the composition ends.
      await search.fill('');
      await search.click();
      const before = works();
      const commit = await composeThenCommit(page, ['f', 'fa', 'fan', 'fanqie'], '番茄');
      expect(works()).toBe(before);
      await commit();
      await expect.poll(() => works()).toBeGreaterThan(before);
      await expect(cards.filter({ hasText: '阳台番茄' }).first()).toBeVisible();
    });

    await test.step('素材庫：同樣不閃、留下的縮圖不換節點', async () => {
      await goTo(page, '素材庫');
      const search = page.getByRole('searchbox', { name: '搜尋素材' });
      const tiles = page.locator('.atile[data-asset-id]');
      await expect(tiles).toHaveCount(6);
      await typeSlowly(page, search, '城市');
      await expect(tiles).toHaveCount(3);
      await tag(page, '.atile[data-asset-id]');
      await page.evaluate(WATCH);
      await typeSlowly(page, search, '散步');
      await expect(tiles).toHaveCount(3);
      await expect(page.locator('.atile[data-asset-id][data-qc-seen="1"]')).toHaveCount(3);
      expect(await page.evaluate<boolean>('window.qcBlank')).toBe(false);
    });
  });
