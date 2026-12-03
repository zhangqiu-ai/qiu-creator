import { expect, type Page } from '@playwright/test';

/*
 * The shell in e2e (QC-161). v2 is the default since M7; the lanes start the
 * app where they need it with QC_SHELL (e2e/run.mjs: v2 for normal and motion,
 * v1 for the fallback lane), the packaged app too. A test of v2 itself that
 * must also hold in the v1 lane switches with switchToV2(), the way turning
 * off 設定 › 關於 「使用舊版介面」 does.
 */

/** The specs run against a packaged app (CREATORHUB_E2E_APP). */
export const PACKAGED = (process.env['CREATORHUB_E2E_APP'] ?? '') !== '';

/** Switch the window to shell v2 (it reloads). */
export async function switchToV2(page: Page): Promise<void> {
  // Switching reloads the window, which ends this evaluation.
  await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
}
