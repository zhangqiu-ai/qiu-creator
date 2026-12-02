import { expect, type Locator, type Page } from '@playwright/test';

/*
 * QC-161 (v2 spec parity, A rows): going to a page the way each shell offers
 * it. In shell v1 設定, 匯入任務, Prompt and 回收站 are buttons in the sidebar.
 * In shell v2 (QC-180) 回收站 is the last row of 作品, 設定 is the button at
 * the sidebar's foot and 外觀 a category of 設定; 匯入任務 is reached from
 * 素材庫 and Prompt from AI 工作台 (shell-v2.spec checks those entry points
 * themselves). A spec calls goTo() and runs in both shells.
 */

export type Place =
  '全部作品' | '素材庫' | 'AI 工作台' | '匯入任務' | 'Prompt' | '設定' | '回收站' | '外觀';

/** The window's shell, as the page says it (html[data-shell="v2"]). */
export async function shellOf(page: Page): Promise<'v1' | 'v2'> {
  return (await page.locator('html').getAttribute('data-shell')) === 'v2' ? 'v2' : 'v1';
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });

/** v2: 設定, the button at the sidebar's foot. */
async function settingsV2(page: Page): Promise<void> {
  await nav(page)
    .locator('.v2-sb__foot')
    .getByRole('button', { name: '設定', exact: true })
    .click();
  await expect(page.getByRole('navigation', { name: '設定分類' })).toBeVisible();
}

/** Go to `place` in the current shell (zh-Hant names, as the specs use). */
export async function goTo(page: Page, place: Place): Promise<void> {
  if ((await shellOf(page)) === 'v1') {
    if (place === '外觀') throw new Error('shell v1: 外觀 is a category of 設定');
    const button =
      place === '回收站'
        ? nav(page).locator('.sb__foot').getByRole('button', { name: '回收站' })
        : place === '全部作品'
          ? nav(page).getByRole('button', { name: '全部作品', exact: true })
          : nav(page).getByRole('button', { name: place, exact: true });
    await button.click();
    return;
  }
  switch (place) {
    case '全部作品':
      await nav(page)
        .getByRole('button', { name: /^全部作品/ })
        .first()
        .click();
      return;
    case '素材庫':
    case 'AI 工作台':
      await nav(page).getByRole('button', { name: place, exact: true }).click();
      return;
    case '匯入任務':
      await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
      await page.getByRole('button', { name: '匯入任務', exact: true }).click();
      await expect(page.getByRole('heading', { name: '匯入任務', level: 1 })).toBeVisible();
      return;
    case 'Prompt':
      await nav(page).getByRole('button', { name: 'AI 工作台', exact: true }).click();
      await page.getByRole('button', { name: 'Prompt 庫', exact: true }).click();
      await expect(page.getByRole('heading', { name: /Prompt/, level: 1 })).toBeVisible();
      return;
    case '回收站':
      await nav(page).getByRole('button', { name: '回收站', exact: true }).click();
      return;
    case '設定':
      await settingsV2(page);
      return;
    case '外觀':
      await settingsV2(page);
      await page
        .getByRole('navigation', { name: '設定分類' })
        .getByRole('button', { name: '外觀' })
        .click();
      return;
  }
}
