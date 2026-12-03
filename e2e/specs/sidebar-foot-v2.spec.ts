import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showStage } from '../fixtures/side.js';

/*
 * QC-190: the v2 sidebar's foot (設定, 本機服務) and the work's status bar (字數, 已儲存) are one
 * band across the bottom of the window: the same top line, the same height, their text on the
 * same middle, in 創作, 適配 and 發布, light and dark, open and as the rail.
 */

const FOOT = 'nav[aria-label="主導航"]:not([data-leaving]) .v2-sb__foot';
const STATUS = '.tab-pane:not([hidden]) .v2-status';

interface Band {
  footTop: number;
  footHeight: number;
  footText: number;
  statusTop: number;
  statusHeight: number;
  statusText: number;
}

/** Where the two bars start, how tall they are, and the middle of their first text. */
function band(page: Page): Promise<Band> {
  return page.evaluate<Band>(
    `(() => {
      const foot = document.querySelector(${JSON.stringify(FOOT)});
      const status = document.querySelector(${JSON.stringify(STATUS)});
      const f = foot.getBoundingClientRect();
      const s = status.getBoundingClientRect();
      const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      return {
        footTop: f.top + parseFloat(getComputedStyle(foot).borderTopWidth) / 2,
        footHeight: f.height,
        footText: mid(foot.querySelector('.sb__dot')),
        statusTop: s.top + parseFloat(getComputedStyle(status).borderTopWidth) / 2,
        statusHeight: s.height,
        statusText: mid(status.querySelector('.v2-status__left')),
      };
    })()`,
  );
}

async function level(page: Page, where: string): Promise<void> {
  await expect(page.locator(STATUS)).toBeVisible();
  const b = await band(page);
  expect(
    Math.abs(b.footTop - b.statusTop),
    `${where}: top lines ${JSON.stringify(b)}`,
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(b.footHeight - b.statusHeight),
    `${where}: heights ${JSON.stringify(b)}`,
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(b.footText - b.statusText),
    `${where}: text ${JSON.stringify(b)}`,
  ).toBeLessThanOrEqual(1);
}

test('側欄底欄和作品狀態列在同一條線：上緣、高度、文字中線一致（QC-190）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await backend.client.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: '# 阳台种番茄的第一个夏天\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n',
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await goTo(page, '全部作品');
  await page
    .locator('.card-grid .wcard, .tbl tr')
    .filter({ hasText: '阳台种番茄' })
    .first()
    .click();
  await expect(page.locator('.qc-md-editor__content').first()).toContainText('六平米');
  const side = page.locator('.v2-frame__side');

  for (const scheme of ['light', 'dark'] as const) {
    await test.step(scheme === 'light' ? '淺色' : '深色', async () => {
      await page.emulateMedia({ colorScheme: scheme });
      for (const stage of ['create', 'adapt', 'publish'] as const) {
        await showStage(page, stage);
        await level(page, `${scheme} ${stage}`);
      }
      await showStage(page, 'create');
      await page.keyboard.press('Control+Meta+s');
      await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).toBe(52);
      await level(page, `${scheme} rail`);
      // The rail's foot still has both: 設定 and the service dot, side by side.
      await expect(
        page.getByRole('navigation', { name: '主導航' }).getByRole('button', { name: '設定' }),
      ).toBeVisible();
      await expect(page.locator(`${FOOT} .sb__dot`)).toBeVisible();
      await page.keyboard.press('Control+Meta+s');
      await expect
        .poll(async () => Math.round((await side.boundingBox())?.width ?? 0))
        .not.toBe(52);
    });
  }
});
