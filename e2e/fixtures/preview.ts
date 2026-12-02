import { expect, type Locator, type Page } from '@playwright/test';
import { shellOf } from './nav.js';
import { showSideTab, showStage } from './side.js';

/*
 * QC-161 (v2 spec parity, B rows): the platform preview in each shell. v1
 * has it in the editor sidebar's 預覽 tab: platform tabs and the 發布資料 ·
 * 刷到時 · 正文 screens are inside #preview-panel. v2 has it in the stage of
 * 適配 and 發布: the platform tabs go across the work (.v2-platbar) and the
 * 刷到時 · 正文 screens are in the stage (發布資料 is 適配's own fields).
 */

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');

/** The platform tabs (tablist 平台) of the work in front. */
export async function platformTabs(page: Page): Promise<Locator> {
  return (await shellOf(page)) === 'v2'
    ? pane(page).locator('.v2-platbar').getByRole('tablist', { name: '平台' })
    : pane(page).locator('#preview-panel').getByRole('tablist', { name: /平台/ });
}

/** Where the 刷到時 · 正文 screen tabs are. */
export async function screens(page: Page): Promise<Locator> {
  return (await shellOf(page)) === 'v2'
    ? pane(page).locator('.v2-stage')
    : pane(page).locator('#preview-panel .pv-stage__screens');
}

/**
 * Show a platform's 刷到時 or 正文 screen: v1's 預覽 tab, v2's 發布 (the
 * deliveries and 排版 are there).
 */
export async function openPlatformScreen(
  page: Page,
  platform: RegExp,
  screen: '刷到時' | '正文',
): Promise<void> {
  if ((await shellOf(page)) === 'v2') await showStage(page, 'publish');
  else await showSideTab(page, '預覽');
  await (await platformTabs(page)).getByRole('tab', { name: platform }).click();
  const tab = (await screens(page)).getByRole('tab', { name: screen });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}
