import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-150 語意模型的下載來源與連線方式 (decisions 2026-11-29): the consent
 * sheet and 設定 › 素材搜尋 say where the model comes from (the mirror first,
 * the official source when it fails), as the service lists them, and how
 * the service connects (system proxy, direct, or a PAC / SOCKS setting it
 * cannot follow). While downloading, the card names the source in use; when
 * every source failed, it says what each one answered, with 重新下載.
 * Both sources are a local fake server and the proxy status is the fixture's:
 * no network, and the Mac's own proxy setting is never read.
 * Set QC150_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC150_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc150-${name}.png`) });
}

const consent = (page: Page): Locator => page.getByRole('dialog', { name: '下載本機語意模型？' });
const settings = (page: Page): Locator => page.getByRole('region', { name: '素材搜尋' }).first();

async function openSearchSettings(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: '設定', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: '設定分類' })
    .getByRole('button', { name: '素材搜尋' })
    .click();
  await expect(page.getByRole('heading', { name: '素材搜尋', level: 1 })).toBeVisible();
}

test('來源與連線方式：同意框與設定頁都寫明，資料來自服務（QC-150）', async ({ desktop }) => {
  const { page, semantic } = desktop;
  const [mirror, official] = semantic.server.manifest.sources;
  if (mirror === undefined || official === undefined) throw new Error('the fake has two sources');
  await openSearchSettings(page);

  await test.step('設定頁：來源順序與直接連線', async () => {
    await expect(settings(page)).toContainText('下載來源');
    await expect(settings(page)).toContainText('先從 Fake mirror 下載，失敗時改用 Fake official。');
    await expect(settings(page)).toContainText('直接連線');
  });

  await test.step('同意框：兩個來源的順序與網址、透過系統代理；同意前不連線', async () => {
    semantic.proxy.mode = 'system';
    // The service reads the proxy again for every status.
    await page.reload();
    await openSearchSettings(page);
    await expect(settings(page)).toContainText('透過系統代理（macOS 網路設定）');
    await settings(page).getByRole('button', { name: '下載…' }).click();
    const sheet = consent(page);
    await expect(sheet).toContainText('先從 Fake mirror 下載，失敗時改用 Fake official。');
    await expect(sheet.getByRole('listitem')).toHaveText([mirror.baseUrl, official.baseUrl]);
    await expect(sheet).toContainText('連線方式');
    await expect(sheet).toContainText('透過系統代理（macOS 網路設定）');
    await shot(page, '01-consent-system-proxy');
    expect(semantic.server.requests).toEqual([]);
    await sheet.getByRole('button', { name: '取消' }).click();
    expect(semantic.server.requests).toEqual([]);
  });

  await test.step('PAC 與 SOCKS：說明目前不支援，會改為直接連線', async () => {
    semantic.proxy.unsupported = 'pac';
    await page.reload();
    await openSearchSettings(page);
    await expect(settings(page)).toContainText(
      '系統設定了自動代理（PAC），目前不支援，會改為直接連線',
    );
    await settings(page).getByRole('button', { name: '下載…' }).click();
    await expect(consent(page)).toContainText(
      '系統設定了自動代理（PAC），目前不支援，會改為直接連線',
    );
    await shot(page, '02-consent-pac');
    await consent(page).getByRole('button', { name: '取消' }).click();
    semantic.proxy.unsupported = 'socks';
    await page.reload();
    await openSearchSettings(page);
    await expect(settings(page)).toContainText(
      '系統只設定了 SOCKS 代理，目前不支援，會改為直接連線',
    );
    expect(semantic.server.requests).toEqual([]);
  });
});

test('鏡像失敗時改用官方：下載中顯示正在用哪個來源（QC-150）', async ({ desktop }) => {
  const { page, semantic } = desktop;
  semantic.proxy.mode = 'system';
  semantic.server.failing = { mirror: 'html' };
  semantic.server.mode = 'hold';
  await openSearchSettings(page);
  await settings(page).getByRole('button', { name: '下載…' }).click();
  await consent(page).getByRole('button', { name: '下載' }).click();
  const progress = page.getByRole('group', { name: '下載語意模型' });
  await expect(progress).toContainText('來源：Fake official · 透過系統代理（macOS 網路設定）', {
    timeout: 15_000,
  });
  await expect(progress.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow', '0');
  await shot(page, '03-downloading-official');
  // The mirror was asked first and sent a web page; the official source served the file.
  expect(semantic.server.requests[0]?.source).toBe('mirror');
  expect(semantic.server.requests.some((r) => r.source === 'official')).toBe(true);

  await progress.getByRole('button', { name: '暫停' }).click();
  semantic.server.mode = 'fast';
  await page.getByRole('button', { name: '繼續下載' }).click();
  await expect(settings(page)).toContainText('已下載 · 6.3 MB · MIT', { timeout: 15_000 });
});

test('兩個來源都失敗：分別說明原因，保留重新下載（QC-150）', async ({ desktop }) => {
  const { page, semantic } = desktop;
  semantic.server.failing = { mirror: 'http_status', official: 'html' };
  await openSearchSettings(page);
  await settings(page).getByRole('button', { name: '下載…' }).click();
  await consent(page).getByRole('button', { name: '下載' }).click();
  const failed = page.getByRole('alert').filter({ hasText: '語意模型下載失敗' });
  await expect(failed).toBeVisible({ timeout: 15_000 });
  await expect(failed).toContainText('下載沒有完成。');
  const answers = failed.getByRole('list', { name: '各來源的回應' }).getByRole('listitem');
  await expect(answers).toHaveText([
    /^Fake mirror：伺服器回了錯誤（.+）$/,
    /^Fake official：回的是網頁而不是檔案，可能被攔截（.+）$/,
  ]);
  await expect(failed).toContainText('直接連線');
  await expect(failed).toContainText('文字搜尋不受影響');
  await shot(page, '04-both-failed');

  // Once a source answers again, one 重新下載 is enough.
  semantic.server.failing = {};
  await failed.getByRole('button', { name: '重新下載' }).click();
  await expect(settings(page)).toContainText('已下載 · 6.3 MB · MIT', { timeout: 15_000 });
});
