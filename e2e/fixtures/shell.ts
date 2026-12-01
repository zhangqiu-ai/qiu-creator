import { expect, type Page } from '@playwright/test';
import { test } from './desktop.js';

/*
 * QC-126: shell v2 in a run against the packaged app. CREATORHUB_E2E_APP runs
 * the specs on a packaged build, which is always shell v1 with no way to
 * switch (apps/mac/src/main/shell.ts): a check of shell v2 is skipped there,
 * by this condition, never left to fail. A spec that also has v1 steps keeps
 * them and checks instead that the switch is refused (shell-switch,
 * shell-v2-from-v1). New v2 specs switch with switchToV2(), or skip on
 * PACKAGED at the top of the file.
 */

/** The specs run against a packaged app (CREATORHUB_E2E_APP): shell v1 only. */
export const PACKAGED = (process.env['CREATORHUB_E2E_APP'] ?? '') !== '';

export const V2_NOT_PACKAGED = 'shell v2: the packaged app is always shell v1 (QC-161)';

/** Switch the window to shell v2 (it reloads). Skips the test on a packaged app. */
export async function switchToV2(page: Page): Promise<void> {
  test.skip(PACKAGED, V2_NOT_PACKAGED);
  // Switching reloads the window, which ends this evaluation.
  await page.evaluate("window.creatorhub.setShell('v2')").catch(() => undefined);
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2', { timeout: 15_000 });
}

/** On the packaged app: asking for shell v2 is refused and the window stays in v1. */
export async function expectSwitchRefused(page: Page): Promise<void> {
  const refused = await page.evaluate<boolean>(
    "window.creatorhub.setShell('v2').then(() => false, () => true)",
  );
  expect(refused, 'the packaged app refuses to switch to shell v2').toBe(true);
  await expect(page.locator('html')).not.toHaveAttribute('data-shell');
}
