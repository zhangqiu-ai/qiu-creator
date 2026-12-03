import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showStage } from '../fixtures/side.js';

/*
 * QC-190 evidence: the v2 sidebar's foot (設定, 本機服務) beside the page's status bar, in the
 * editor's 創作, 適配 and 發布, light and dark, open and as the rail; each shot is the bottom
 * left of the window, with the two edges measured into lines.json. Not part of the suite:
 *
 *   QC_SHELL=v2 QC190_SHOTS=<dir> pnpm exec playwright test --config=e2e/baseline/playwright.config.ts qc190-shots
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC190_SHOTS'] ?? path.join(here, '..', '..', 'docs', 'evidence', 'qc190', 'after');

const FOOT = 'nav[aria-label="主導航"]:not([data-leaving]) .v2-sb__foot';
const STATUS = '.tab-pane:not([hidden]) .v2-status';

interface Lines {
  foot: number;
  footH: number;
  status: number;
  statusH: number;
}

function lines(page: Page): Promise<Lines> {
  return page.evaluate<Lines>(
    `(() => { const f = document.querySelector(${JSON.stringify(FOOT)}).getBoundingClientRect(); const s = document.querySelector(${JSON.stringify(STATUS)}).getBoundingClientRect(); return { foot: f.top, footH: f.height, status: s.top, statusH: s.height }; })()`,
  );
}

const measured: Record<string, Lines> = {};

async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(700, 300);
  await page.waitForTimeout(400);
  const view = page.viewportSize();
  if (view === null) throw new Error('no viewport');
  measured[name] = await lines(page);
  await page.screenshot({
    path: path.join(OUT, `${name}.png`),
    clip: { x: 0, y: view.height - 90, width: 520, height: 90 },
  });
}

test('QC-190 shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const { page, backend } = desktop;
  await backend.client.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: '# 阳台种番茄的第一个夏天\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n',
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');
  await goTo(page, '全部作品');
  await page
    .locator('.card-grid .wcard, .tbl tr')
    .filter({ hasText: '阳台种番茄' })
    .first()
    .click();
  await expect(page.locator(STATUS)).toBeVisible();
  const side = page.locator('.v2-frame__side');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const stage of ['create', 'adapt', 'publish'] as const) {
      await showStage(page, stage);
      await expect(page.locator(STATUS)).toBeVisible();
      await shot(page, `${scheme}-${stage}`);
    }
    await showStage(page, 'create');
    await page.keyboard.press('Control+Meta+s');
    await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).toBe(52);
    await shot(page, `${scheme}-rail`);
    await page.keyboard.press('Control+Meta+s');
    await expect.poll(async () => Math.round((await side.boundingBox())?.width ?? 0)).not.toBe(52);
  }
  // Pages outside the editor: is there any bar along the bottom to line up with?
  await page.emulateMedia({ colorScheme: 'light' });
  const bars: Record<string, string[]> = {};
  for (const [name, label] of [
    ['library', '全部作品'],
    ['assets', '素材庫'],
    ['ai', 'AI 工作台'],
    ['settings', '設定'],
  ] as const) {
    await goTo(page, label);
    await page.mouse.move(700, 300);
    await page.waitForTimeout(400);
    bars[name] = await page.evaluate<string[]>(
      `[...document.querySelectorAll('.v2-frame__main *')].filter((e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return r.width > 200 && Math.abs(r.bottom - innerHeight) < 2 && parseFloat(c.borderTopWidth) > 0 && r.height < 80; }).map((e) => e.className + ' ' + String(e.getBoundingClientRect().top))`,
    );
    const view = page.viewportSize();
    if (view === null) throw new Error('no viewport');
    await page.screenshot({
      path: path.join(OUT, `page-${name}.png`),
      clip: { x: 0, y: view.height - 90, width: 520, height: 90 },
    });
  }
  writeFileSync(path.join(OUT, 'bars.json'), `${JSON.stringify(bars, null, 2)}\n`);
  writeFileSync(path.join(OUT, 'lines.json'), `${JSON.stringify(measured, null, 2)}\n`);
});
