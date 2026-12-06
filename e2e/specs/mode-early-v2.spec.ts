import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-173: ⌥⌘1–3 pressed right after a work card is clicked, while the work is
 * still being fetched and nothing of its editor exists yet, take effect: the
 * work opens in that mode, with its preview and the mode bar's parts in
 * place. The fetch is held on purpose (in the test server, not the app), so
 * the key is always pressed before the editor mounts; nothing here waits for
 * main.editor first.
 */

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/** Hold the service's answers to GET /api/v1/works/:id until released. */
function holdWorkFetch(server: Server, id: string) {
  const handlers = server.listeners('request') as Handler[];
  const held: [IncomingMessage, ServerResponse][] = [];
  const pass = (req: IncomingMessage, res: ServerResponse) => {
    for (const h of handlers) h.call(server, req, res);
  };
  let holding = true;
  let seen = 0;
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (holding && req.method === 'GET' && req.url === `/api/v1/works/${id}`) {
      seen += 1;
      held.push([req, res]);
      return;
    }
    pass(req, res);
  });
  return {
    seen: () => seen,
    release: () => {
      holding = false;
      for (const [req, res] of held.splice(0)) pass(req, res);
      server.removeAllListeners('request');
      for (const h of handlers) server.on('request', h);
    },
  };
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

test('v2 作品還在載入就按 ⌥⌘3：打開就是發布模式，預覽與發布檢查都在（QC-173）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const work = await c.works.create({
    title: '京都红叶季五日散步路线',
    markdown: '京都红叶季五日散步路线\n\n第一天从岚山开始。\n',
    source: 'mac-app',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  const card = page.locator('.card-grid .wcard').filter({ hasText: '京都红叶季五日散步路线' });
  await expect(card).toBeVisible();

  const hold = holdWorkFetch(backend.app.server, work.id);
  await card.click();
  await expect.poll(() => hold.seen()).toBe(1);
  // Nothing of the work's editor yet: the key lands before it exists.
  await expect(page.locator('main.editor')).toHaveCount(0);
  await page.keyboard.press('Alt+Meta+3');
  hold.release();

  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  const preview = pane(page).locator('#preview-panel');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('data-across', '');
  // 發布's parts: the check chip in the preview's toolbar, the deliveries in the mode bar.
  await expect(
    pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' }),
  ).toBeVisible();
  await expect(pane(page).locator('.v2-modebar__deliver')).toBeVisible();

  // And on to 適配 with the keys: its actions are in the field tools strip of the form (QC-215).
  await page.keyboard.press('Alt+Meta+2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await expect(
    pane(page).locator('.v2-stage .v2-adapt-acts').getByRole('button', { name: 'AI 智能完善' }),
  ).toBeVisible();
  await expect(preview).toBeVisible();
});

test('v2 預覽的 slot 晚出現或換了一個：預覽跟著掛上（QC-173）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const work = await backend.client.works.create({
    title: '手冲咖啡入门：五个变量',
    markdown: '手冲咖啡入门：五个变量\n\n粉水比、水温、研磨。\n',
    source: 'mac-app',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '手冲咖啡入门' }).click();
  await expect(pane(page).locator('main.editor')).toBeVisible();
  // The platform bar's slot is not there when 發布 starts (as when it mounts late): taken
  // out of the page, the mode switched, then the same element put back where it was.
  await page.evaluate(`{
    const slot = document.getElementById('v2-platbar-${work.id}');
    window.qcSlot = { slot, parent: slot.parentElement, next: slot.nextSibling };
    slot.remove();
  }`);
  await page.keyboard.press('Alt+Meta+3');
  await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
  const preview = pane(page).locator('#preview-panel');
  await expect(preview).not.toHaveAttribute('data-across');
  await page.evaluate('window.qcSlot.parent.insertBefore(window.qcSlot.slot, window.qcSlot.next)');
  // Followed: the platform tabs go across the work and the preview shows.
  await expect(preview).toHaveAttribute('data-across', '');
  await expect(pane(page).locator(`#v2-platbar-${work.id} [role='tablist']`)).toBeVisible();
  await expect(preview).toBeVisible();
});

test('v2 點作品卡之後抓取較久：卡片馬上標成忙碌，150 ms 後出現轉圈；很快打開時不閃（QC-161 M6 第三批）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const slow = await backend.client.works.create({
    title: '慢慢打開的作品',
    markdown: '慢慢打開的作品\n\n第一段。\n',
    source: 'mac-app',
  });
  await backend.client.works.create({
    title: '很快打開的作品',
    markdown: '很快打開的作品\n\n第一段。\n',
    source: 'mac-app',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  const library = () =>
    nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
  await library();

  // Quick: the spinner never appears, not even for a frame.
  await page.evaluate(`{
    window.qcOpeningSeen = false;
    new MutationObserver(() => {
      if (document.querySelector('.wcard__opening, .tbl__opening')) window.qcOpeningSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  }`);
  await page.locator('.card-grid .wcard').filter({ hasText: '很快打開的作品' }).click();
  await expect(pane(page).locator('main.editor')).toBeVisible();
  expect(await page.evaluate<boolean>('window.qcOpeningSeen')).toBe(false);

  // Slow: busy at once, the spinner after 150 ms, both gone once the work is open.
  await library();
  const card = page.locator('.card-grid .wcard').filter({ hasText: '慢慢打開的作品' });
  const hold = holdWorkFetch(backend.app.server, slow.id);
  await card.click();
  await expect.poll(() => hold.seen()).toBe(1);
  await expect(card).toHaveAttribute('aria-busy', 'true');
  await expect(card.locator('.wcard__opening')).toBeVisible();
  await expect(card).toHaveClass(/wcard--opening/);
  hold.release();
  await expect(pane(page).locator('main.editor')).toBeVisible();
  await library();
  await expect(card).not.toHaveAttribute('aria-busy');
  await expect(card.locator('.wcard__opening')).toHaveCount(0);
});
