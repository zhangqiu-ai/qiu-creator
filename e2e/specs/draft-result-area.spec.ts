import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { APP_ID, APP_SECRET, CF_TOKEN } from '../../services/mac-server/test/fake-publishing.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { openPlatformScreen } from '../fixtures/preview.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-192: what 傳到草稿箱 says in v2's 發布 (the right column, above 發布檢查) is part of the
 * column, not a small window of its own: no scrollbar of its own, nothing cut off, no empty band
 * under it, and the column's own scroll carries it. Against the service with the fake relay and
 * the fake 公眾號 API (nothing leaves this Mac). QC192_SHOTS=<dir> saves screenshots.
 */

const TITLE = '一人写作的周末流程';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC192_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const sendButton = (page: Page): Locator =>
  pane(page)
    .locator('.v2-modebar__deliver')
    .getByRole('button', { name: /^傳到草稿箱|上傳圖片|傳送中/ });
/** The delivery's state above the preview. */
const status = (page: Page): Locator => pane(page).locator('.v2-deliver__status');
/** What follows the state: the preview (QC-215: the check moved into a popover). */
const check = (page: Page): Locator => pane(page).locator('.pv-stagebox');

interface Box {
  top: number;
  bottom: number;
}
/** Where `el` lies on the page. */
async function boxOf(el: Locator): Promise<Box> {
  const b = await el.boundingBox();
  if (b === null) throw new Error('not on screen');
  return { top: b.y, bottom: b.y + b.height };
}

/**
 * The state is the column's own content: none of its parts scrolls by itself (up to the
 * column), nothing in it is cut by a part with a fixed height, and 發布檢查 follows it at the
 * column's gap (no band left under it).
 */
async function expectInColumn(page: Page, what: string): Promise<void> {
  // 發布檢查 may still be sliding up into the place a result left (QC-192): measure where it rests.
  await expect(status(page).locator('xpath=following-sibling::*[1]')).toHaveCSS(
    'transform',
    'none',
  );
  const probe = `(() => {
    const el = document.querySelector('.tab-pane:not([hidden]) .v2-deliver__status');
    const column = el.closest('.v2-stage');
    const report = [];
    for (const n of [el, ...Array.from(el.querySelectorAll('*'))]) {
      const s = getComputedStyle(n);
      if (s.overflowY === 'auto' || s.overflowY === 'scroll') report.push(n.className + ' scrolls by itself');
      if (n !== el && n.scrollHeight > n.clientHeight + 1 && s.overflowY !== 'visible')
        report.push(n.className + ' cuts ' + (n.scrollHeight - n.clientHeight) + 'px');
    }
    for (let n = el; n !== null && n !== column; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.maxHeight !== 'none') report.push(n.className + ' has max-height ' + s.maxHeight);
    }
    const inner = el.firstElementChild;
    const fits = inner !== null && Math.abs(el.getBoundingClientRect().height - (inner.getBoundingClientRect().height + 12)) <= 1;
    return { report, fits };
  })()`;
  const { report, fits } = await page.evaluate<{ report: string[]; fits: boolean }>(probe);
  expect.soft(report, `${what}: the area is part of the column`).toEqual([]);
  // What the area holds is all there: its box is as tall as its content.
  expect.soft(fits, `${what}: no empty band under the area`).toBe(true);
  // 發布檢查 is the next thing in the column: the gap between is the column's, not a left-over
  // band. It may still be sliding up into its place (QC-192): it ends there.
  await expect
    .poll(async () => (await boxOf(check(page))).top - (await boxOf(status(page))).bottom, {
      message: `${what}: 發布檢查 follows`,
    })
    .toBeGreaterThanOrEqual(0);
  await expect
    .poll(async () => (await boxOf(check(page))).top - (await boxOf(status(page))).bottom)
    .toBeLessThanOrEqual(40);
}

const VARIANTS = [
  { name: 'light-wide', scheme: 'light', width: 1600, height: 960 },
  { name: 'dark-wide', scheme: 'dark', width: 1600, height: 960 },
  { name: 'light-narrow', scheme: 'light', width: 1180, height: 800 },
] as const;

for (const v of VARIANTS) {
  test(`發布右欄：傳到草稿箱的進度、失敗、完成、原草稿不在都是欄裡的內容，不是小窗（QC-192，${v.name}）`, async ({
    desktop,
  }) => {
    test.setTimeout(180_000);
    const { page, backend, publishing } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: v.width, height: v.height });
    await page.emulateMedia({ colorScheme: v.scheme });
    const conn = await c.publishing.connect({ api_token: CF_TOKEN });
    await c.publishing.deploy({ connection_id: conn.id, app_id: APP_ID, app_secret: APP_SECRET });
    const work = await c.works.create({
      title: TITLE,
      markdown: `# ${TITLE}\n\n草稿\n`,
      source: 'mac-app',
    });
    const srcs: string[] = [];
    // A long list of pictures: the progress shows each of them.
    for (let i = 0; i < 9; i += 1) {
      const asset = await c.assets.upload({
        data: await pngBytes(600, 400, `#${(0x30 + i * 16).toString(16)}6A58`),
        filename: `desk-${String(i + 1)}.png`,
      });
      srcs.push((await c.works.attachMedia(work.id, asset.asset.id)).src);
    }
    const fresh = await c.works.get(work.id);
    await c.works.patch(work.id, {
      base_revision: fresh.current_revision_id,
      markdown: [
        `# ${TITLE}`,
        '',
        '写了两年公众号。',
        '',
        ...srcs.map((s) => `![书桌](${s})\n`),
      ].join('\n'),
    });
    await page.reload();
    await switchToV2(page);
    await goTo(page, '全部作品');
    await page
      .getByRole('region', { name: '作品', exact: true })
      .getByRole('button', { name: /一人写作/ })
      .click();
    await expect(page.getByRole('tab', { name: /一人写作/, selected: true })).toBeVisible();
    await openPlatformScreen(page, /公眾號/, '正文');
    const sheet = page.getByRole('dialog', { name: '傳到草稿箱', exact: true });

    await sendButton(page).click();
    const intro = page.getByRole('dialog', { name: '第一次傳到草稿箱' });
    await intro.getByRole('checkbox', { name: '我知道了，之後不再說明' }).check();
    await intro.getByRole('button', { name: '繼續' }).click();

    await test.step('傳送中：每張圖一列，仍是欄裡的內容', async () => {
      let release: () => void = () => undefined;
      publishing.wx.gate = new Promise<void>((r) => {
        release = r;
      });
      await sheet.getByRole('button', { name: '傳到草稿箱' }).click();
      await expect(pane(page).getByRole('list', { name: '傳送進度' })).toBeVisible();
      await expect(status(page)).toBeVisible();
      await expectInColumn(page, 'progress');
      await shot(page, `${v.name}-1-progress`);
      await sendButton(page).click();
      const ask = page.getByRole('dialog', { name: '取消這次傳送？' });
      await expect(ask).toBeVisible();
      await shot(page, `${v.name}-2-cancel-ask`);
      await ask.getByRole('button', { name: '取消傳送' }).click();
      publishing.wx.gate = null;
      release();
      await expect(sendButton(page)).toHaveText('傳到草稿箱');
    });

    await test.step('一張圖被拒：出錯卡片完整顯示', async () => {
      publishing.wx.fail.set('/cgi-bin/media/uploadimg', [40005]);
      await sendButton(page).click();
      await sheet.getByRole('button', { name: '傳到草稿箱' }).click();
      const card = pane(page).getByRole('alert').filter({ hasText: '沒有上傳成功' });
      await expect(card).toBeVisible();
      await expectInColumn(page, 'failed');
      await shot(page, `${v.name}-3-failed`);
      await card.getByRole('button', { name: '略過，留佔位建草稿' }).click();
    });

    await test.step('完成：標題完整，沒有自己的捲軸，按 × 後消失、發布檢查上移', async () => {
      const ok = pane(page).getByRole('status', { name: '已建草稿' });
      await expect(ok).toBeVisible();
      await expectInColumn(page, 'done');
      await shot(page, `${v.name}-4-done`);
      const title = ok.locator('b');
      await expect(title).toBeVisible();
      const t = await boxOf(title);
      const o = await boxOf(ok);
      expect(t.top).toBeGreaterThanOrEqual(o.top);
      expect(t.bottom).toBeLessThanOrEqual(o.bottom);
      const before = await boxOf(check(page));
      await ok.getByRole('button', { name: '關閉' }).click();
      await expect(ok).toHaveCount(0);
      // What stays is the one line about this work's drafts.
      await expect(status(page).locator('.dr-line')).toBeVisible();
      await expect.poll(async () => (await boxOf(check(page))).top).toBeLessThan(before.top);
      await expectInColumn(page, 'dismissed');
      await shot(page, `${v.name}-5-dismissed`);
    });

    await test.step('再傳更新：原草稿不在', async () => {
      publishing.wx.fail.set('/cgi-bin/draft/update', [40007]);
      await sendButton(page).click();
      await sheet.getByRole('button', { name: '更新草稿' }).click();
      const gone = pane(page).getByRole('alert', { name: '原草稿已不在草稿箱' });
      await expect(gone).toBeVisible();
      await expectInColumn(page, 'draft missing');
      await shot(page, `${v.name}-6-draft-missing`);
    });
  });
}
