import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { PACKAGED, expectSwitchRefused } from '../fixtures/shell.js';

/*
 * QC-161 M2-1: the v1／v2 shell switch and the v2 tokens (PT-20261130-003).
 * A development run starts in v1 with no data-shell attribute and the v1
 * tokens; 設定 › 關於 offers the switch (development only — the packaged app
 * has none, see apps/mac/test/shell.test.ts). Switching reloads into v2: the
 * old --qc-* names read the v2 tokens, icons draw at 1.75, and the design
 * sample shows the Token board's values. Switching back restores v1 exactly.
 * On the packaged app (CREATORHUB_E2E_APP) the v1 steps still run, then it
 * checks there is no switch and a request for v2 is refused (QC-126).
 * QC161_SHOTS=<dir> saves the sample for the side-by-side with the prototype.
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

test('介面版本：開發版預設 v1，切到 v2 換新 token，切回 v1 原樣（QC-161 M2-1）', async ({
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

  if (PACKAGED) {
    await test.step('打包版：設定 › 關於沒有介面版本開關，要求切到 v2 會被拒絕', async () => {
      await about(page);
      await expect(page.getByRole('radiogroup', { name: '介面版本（開發用）' })).toHaveCount(0);
      await expect(page.getByRole('region', { name: '設計樣本 · v2 token' })).toHaveCount(0);
      await expectSwitchRefused(page);
    });
    return;
  }

  await test.step('設定 › 關於：開發版有介面版本開關，v1 不顯示設計樣本', async () => {
    await about(page);
    const group = page.getByRole('radiogroup', { name: '介面版本（開發用）' });
    await expect(group.getByRole('radio', { name: '目前介面（v1）' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByRole('region', { name: '設計樣本 · v2 token' })).toHaveCount(0);
  });

  await test.step('切到 v2：重新載入，舊名稱讀 v2 token，圖示 1.75，設計樣本照 Token 畫板', async () => {
    await page
      .getByRole('radiogroup', { name: '介面版本（開發用）' })
      .getByRole('radio', { name: '新介面（v2，開發中）' })
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
    expect(await rootVar(page, '--ui-bg-app')).toBe('#f7f7f8');
    expect(await rootVar(page, '--ui-text-muted')).toBe('#686873');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(247, 247, 248)');
    await expect(page.locator('svg.icon').first()).toHaveCSS('stroke-width', '1.75px');
    await about(page);
    const sample = page.getByRole('region', { name: '設計樣本 · v2 token' });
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

  await test.step('切回 v1：屬性拿掉，舊 token 與圖示原樣', async () => {
    await page
      .getByRole('radiogroup', { name: '介面版本（開發用）' })
      .getByRole('radio', { name: '目前介面（v1）' })
      .click();
    await expect(page.locator('html')).not.toHaveAttribute('data-shell', { timeout: 15_000 });
    // The reloaded window is ready once its navigation is back.
    await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
    await expect.poll(() => rootVar(page, '--qc-bg')).toBe('#f6f5f1');
    await expect(page.locator('svg.icon').first()).toHaveCSS('stroke-width', '1.8px');
  });
});
