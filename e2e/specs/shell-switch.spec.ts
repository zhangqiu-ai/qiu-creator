import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { PACKAGED } from '../fixtures/shell.js';

/*
 * QC-161 M2-1, M7: the shell switch and the v2 tokens (PT-20261130-003). v2
 * is the default since M7, and 設定 › 關於 「使用舊版介面」 brings v1 back
 * for one release. This runs in every lane from the shell the lane starts in
 * (QC_SHELL, nothing saved): in the normal and motion lanes v2 → v1 → v2, in
 * the v1 fallback lane v1 → v2 → v1. In v1 there is no data-shell attribute
 * and the v1 tokens; in v2 the old --qc-* names read the v2 tokens, icons draw
 * at 1.75, and in a development run the design sample shows the Token board's
 * values (the packaged app has the switch, not the sample). Each way restores
 * the other exactly. QC161_SHOTS=<dir> saves the sample for the side-by-side.
 */

const START: 'v1' | 'v2' = process.env['QC_SHELL'] === 'v2' ? 'v2' : 'v1';
const OTHER: 'v1' | 'v2' = START === 'v2' ? 'v1' : 'v2';

async function shot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env['QC161_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await target.screenshot({ path: path.join(dir, `m2-1-${name}.png`) });
}

const about = async (page: Page) => {
  await goTo(page, '設定');
  await page
    .getByRole('navigation', { name: '設定分類' })
    .getByRole('button', { name: '關於' })
    .click();
  await expect(page.getByRole('heading', { name: '關於', level: 1 })).toBeVisible();
};

const rootVar = async (page: Page, name: string): Promise<string> =>
  String(
    await page.evaluate(
      `getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(name)}).trim()`,
    ),
  );

/** The window is in v1: no data-shell, the v1 tokens and icons. */
async function expectV1(page: Page): Promise<void> {
  await expect(page.locator('html')).not.toHaveAttribute('data-shell', { timeout: 15_000 });
  // The reloaded window is ready once its navigation is back.
  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  await expect.poll(() => rootVar(page, '--qc-bg')).toBe('#f6f5f1');
  expect(await rootVar(page, '--qc-accent')).toBe('#2f4fcf');
  await expect(page.locator('svg.icon').first()).toHaveCSS('stroke-width', '1.8px');
}

/** The window is in v2: the v2 tokens under the old names too, icons at 1.75. */
async function expectV2(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
  await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
  expect(await rootVar(page, '--ui-bg-app')).toBe('#f7f7f8');
  expect(await rootVar(page, '--ui-text-muted')).toBe('#686873');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(247, 247, 248)');
  await expect(page.locator('svg.icon').first()).toHaveCSS('stroke-width', '1.75px');
}

const expectShell = (page: Page, shell: 'v1' | 'v2') =>
  shell === 'v2' ? expectV2(page) : expectV1(page);

/** 設定 › 關於 in `shell`: 「使用舊版介面」 says which; the design sample only in v2 development runs. */
async function expectAbout(page: Page, shell: 'v1' | 'v2'): Promise<void> {
  await about(page);
  const legacy = page.getByRole('switch', { name: '使用舊版介面' });
  if (shell === 'v1') await expect(legacy).toBeChecked();
  else await expect(legacy).not.toBeChecked();
  const sample = page.getByRole('region', { name: '設計樣本 · v2 token' });
  // The design sample is for development runs; the packaged app has only the switch.
  if (shell === 'v1' || PACKAGED) {
    await expect(sample).toHaveCount(0);
    return;
  }
  await expect(sample).toBeVisible();
  const colors = sample.getByRole('table', { name: '顏色' });
  // 17 on the Token board, and the three subtle status tints (QC-161 M6).
  await expect(colors.getByRole('row')).toHaveCount(1 + 20);
  await expect(colors.getByRole('row', { name: /--status-success-subtle/ })).toContainText(
    '#E3F1E8',
  );
  await expect(colors.getByRole('row', { name: /--text-muted/ })).toContainText('#686873');
  await expect(colors.getByRole('row', { name: /--text-muted/ })).toContainText('#A0A0AC');
  await expect(colors.getByRole('row', { name: /--border-control/ })).toContainText('#8C8C97');
  await expect(sample.locator('.v2-specimen__icons li')).toHaveCount(21);
  await sample.scrollIntoViewIfNeeded();
  await shot(sample, 'specimen-light');
  // The whole colour table on its own, every row in view (QC-161 M2-2 evidence).
  await colors.scrollIntoViewIfNeeded();
  await shot(colors, 'specimen-colors-light');
  await sample.locator('.v2-specimen__icons').scrollIntoViewIfNeeded();
  await shot(sample.locator('.v2-specimen__icons'), 'specimen-icons');
  await shot(sample.locator('.v2-specimen__type'), 'specimen-type');
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await rootVar(page, '--ui-bg-app')).toBe('#1c1c20');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(28, 28, 32)');
  await shot(sample, 'specimen-dark');
  await colors.scrollIntoViewIfNeeded();
  await shot(colors, 'specimen-colors-dark');
  await shot(page, 'settings-about-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, 'settings-about-light');
}

/** Flip 「使用舊版介面」 in 設定 › 關於: the window reloads in the other shell. */
async function flip(page: Page): Promise<void> {
  await about(page);
  await page.getByRole('switch', { name: '使用舊版介面' }).click();
}

test(`介面版本：從 ${START} 用「使用舊版介面」切到 ${OTHER}，再切回 ${START}，token 與圖示都原樣（QC-161 M2-1、M7）`, async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });

  await test.step(`起點 ${START}：外殼、token、圖示與「使用舊版介面」`, async () => {
    await expectShell(page, START);
    await expectAbout(page, START);
  });

  await test.step(`切到 ${OTHER}：重新載入，token 換掉`, async () => {
    await flip(page);
    await expectShell(page, OTHER);
    await expectAbout(page, OTHER);
  });

  await test.step(`切回 ${START}：回到原樣`, async () => {
    await flip(page);
    await expectShell(page, START);
    await expectAbout(page, START);
  });
});
