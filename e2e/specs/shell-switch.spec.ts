import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { PACKAGED } from '../fixtures/shell.js';

/*
 * QC-161 M2-1, M7: the shell switch and the v2 tokens (PT-20261130-003). v2
 * is the default since M7; this runs in the v1 lane (QC_SHELL=v1, nothing
 * saved), so it starts in v1 with no data-shell attribute and the v1 tokens,
 * and 設定 › 關於 「使用舊版介面」 is on. Turning it off saves v2 and reloads:
 * the old --qc-* names read the v2 tokens, icons draw at 1.75, and in a
 * development run the design sample shows the Token board's values (the
 * packaged app has the switch, not the sample). Turning it on again restores
 * v1 exactly. QC161_SHOTS=<dir> saves the sample for the side-by-side.
 */

async function shot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env['QC161_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await target.screenshot({ path: path.join(dir, `m2-1-${name}.png`) });
}

const about = async (page: Page) => {
  // v2 (QC-161 M2-3) moved 設定 into the workspace menu at the sidebar's foot.
  const foot = page.getByRole('navigation', { name: '主導航' }).locator('.v2-sb__foot');
  if ((await foot.count()) > 0) {
    await foot.getByRole('button', { name: '工作區選單', exact: true }).click();
    await page.getByRole('menuitem', { name: /^設定/ }).click();
  } else {
    await page
      .getByRole('navigation', { name: '主導航' })
      .getByRole('button', { name: '設定', exact: true })
      .click();
  }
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

test('介面版本：v1 lane 從 v1 開始，關掉「使用舊版介面」換成 v2 token，再打開回到 v1 原樣（QC-161 M2-1、M7）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });

  await test.step('預設 v1：沒有 data-shell，舊 token 不變', async () => {
    await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-shell');
    expect(await rootVar(page, '--qc-bg')).toBe('#f6f5f1');
    expect(await rootVar(page, '--qc-accent')).toBe('#2f4fcf');
    await expect(page.locator('svg.icon').first()).toHaveCSS('stroke-width', '1.8px');
  });

  const legacy = () => page.getByRole('switch', { name: '使用舊版介面' });

  await test.step('設定 › 關於：「使用舊版介面」開著（v1），v1 不顯示設計樣本', async () => {
    await about(page);
    await expect(legacy()).toBeChecked();
    await expect(page.getByRole('region', { name: '設計樣本 · v2 token' })).toHaveCount(0);
  });

  await test.step('關掉「使用舊版介面」：重新載入成 v2，舊名稱讀 v2 token，圖示 1.75，設計樣本照 Token 畫板', async () => {
    await legacy().click();
    await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
    expect(await rootVar(page, '--ui-bg-app')).toBe('#f7f7f8');
    expect(await rootVar(page, '--ui-text-muted')).toBe('#686873');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(247, 247, 248)');
    await expect(page.locator('svg.icon').first()).toHaveCSS('stroke-width', '1.75px');
    await about(page);
    await expect(legacy()).not.toBeChecked();
    const sample = page.getByRole('region', { name: '設計樣本 · v2 token' });
    // The design sample is for development runs; the packaged app has only the switch.
    if (PACKAGED) {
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
  });

  await test.step('打開「使用舊版介面」：回到 v1，屬性拿掉，舊 token 與圖示原樣', async () => {
    await about(page);
    await legacy().click();
    await expect(page.locator('html')).not.toHaveAttribute('data-shell', { timeout: 15_000 });
    // The reloaded window is ready once its navigation is back.
    await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
    await expect.poll(() => rootVar(page, '--qc-bg')).toBe('#f6f5f1');
    await expect(page.locator('svg.icon').first()).toHaveCSS('stroke-width', '1.8px');
  });
});
