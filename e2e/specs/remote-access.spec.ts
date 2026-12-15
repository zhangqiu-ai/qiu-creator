import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import type { CreatorHubClient } from '../../packages/api-client/src/index.js';
import { test } from '../fixtures/desktop.js';
import { FakeRelay } from '../fixtures/fake-relay.js';
import { goTo } from '../fixtures/nav.js';

/*
 * 設定 › 外出連線 (PT-20261215-001): the switch and what it says about sleep,
 * adding a phone by QR code or code, the phones added and revoking one. The
 * relay itself is e2e/fixtures/fake-relay.ts: nothing leaves this Mac.
 * Set REMOTE_SHOTS=<dir> to save a screenshot of each state, light and dark.
 */

const SHOTS = process.env['REMOTE_SHOTS'] ?? '';

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === '') return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(1300, 880);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

const cats = (page: Page): Locator => page.getByRole('navigation', { name: '設定分類' });
const toggle = (page: Page): Locator => page.getByRole('switch', { name: /^外出連線/ });
const row = (page: Page, text: string): Locator => page.locator('.set-row', { hasText: text });
const qr = (page: Page): Locator => page.getByRole('img', { name: '登記用的 QR code' });

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await goTo(page, '設定');
  await cats(page)
    .getByRole('button', { name: /^外出連線/ })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: '外出連線' })).toBeFocused();
}

async function pair(
  client: CreatorHubClient,
  name: string,
  platform: 'ios' | 'ipados',
): Promise<string> {
  const { code } = await client.devices.createPairCode();
  return (await client.devices.pair({ code, device_name: name, platform })).device_id;
}

test('外出連線：開關先說明睡眠，登記手機的 QR code、代碼、過期與取消', async ({ desktop }) => {
  const { page, backend, app } = desktop;
  const relay = new FakeRelay(backend.app.server);
  const phone = await pair(backend.client, 'iPhone 16 Pro', 'ios');
  await open(page);

  await test.step('關閉時：不能登記，取消對話框不會打開，焦點回到開關', async () => {
    await expect(toggle(page)).not.toBeChecked();
    await expect(page.getByText('已關閉', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '顯示 QR code' })).toBeDisabled();
    await expect(page.getByText('還沒有登記的手機')).toBeVisible();
    await shot(page, 'mac-1-off');
    await toggle(page).click();
    const dialog = page.getByRole('dialog', { name: '打開外出連線？' });
    await expect(dialog).toContainText('接電源時不會自動睡眠');
    await expect(dialog.getByRole('button', { name: '打開' })).toBeFocused();
    await shot(page, 'mac-1-confirm');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
    expect(relay.status.enabled).toBe(false);
  });

  await test.step('打開：啟動中，然後正常；第一台手機直接看到 QR code', async () => {
    relay.holdSwitch = true;
    await toggle(page).press('Space');
    await page.getByRole('button', { name: '打開', exact: true }).click();
    await expect(page.getByText('啟動中…')).toBeVisible();
    await expect(toggle(page)).toBeChecked();
    await shot(page, 'mac-1-starting');
    await expect.poll(() => relay.release !== null).toBe(true);
    relay.release?.();
    relay.holdSwitch = false;
    await expect(page.getByText('正常', { exact: true })).toBeVisible();
    await expect(page.getByText(/檢查 · 反應 45 毫秒$/)).toBeVisible();
    await expect(qr(page)).toBeVisible();
    await expect(page.getByText(/^剩餘 04:5\d$/)).toBeVisible();
    await expect(cats(page).getByRole('img', { name: '外出連線正常' })).toBeVisible();
    await shot(page, 'mac-2-qr');
  });

  await test.step('代碼備用：分組顯示，複製的是不含空白的代碼', async () => {
    await page.getByRole('button', { name: '掃不了？用代碼' }).click();
    await expect(page.getByText('7K3M QX9T 4HWA R2VE 8NPC 6JYD F5')).toBeVisible();
    await shot(page, 'mac-2-code');
    await page.getByRole('button', { name: '複製代碼' }).click();
    await expect(page.getByRole('button', { name: '已複製' })).toBeVisible();
    // e2e copies go to the main process's fake clipboard, never the system one (QC-151).
    const copied = await app.evaluate(() => {
      const g = globalThis as { qcE2e?: { clipboard: { text?: string } | null } };
      return g.qcE2e?.clipboard?.text;
    });
    expect(copied).toBe(FakeRelay.CODE);
    await page.getByRole('button', { name: '改用 QR code' }).click();
    await expect(qr(page)).toBeVisible();
  });

  await test.step('手機登記好：QR code 收起，裝置出現在清單', async () => {
    relay.addCertificate(phone, { status: 'pending' });
    await expect(page.getByText('iPhone 16 Pro 已登記')).toBeVisible();
    await expect(qr(page)).toHaveCount(0);
    await expect(row(page, '還沒在外面用過')).toContainText('iPhone 16 Pro');
    await shot(page, 'mac-2-done');
    await page.getByRole('button', { name: '完成', exact: true }).click();
  });

  await test.step('離開頁面就清掉代碼：回來時要重新產生', async () => {
    await page.getByRole('button', { name: '顯示 QR code' }).click();
    await expect(qr(page)).toBeVisible();
    await cats(page).getByRole('button', { name: '外觀' }).click();
    await cats(page)
      .getByRole('button', { name: /^外出連線/ })
      .click();
    await expect(page.getByRole('button', { name: '顯示 QR code' })).toBeEnabled();
    await expect(qr(page)).toHaveCount(0);
    await expect.poll(() => relay.codeOpen).toBe(false);
    const stored = await page.evaluate<string>(
      'JSON.stringify([localStorage, sessionStorage, location.href])',
    );
    expect(stored).not.toContain(FakeRelay.CODE);
  });

  await test.step('過期：代碼從畫面移除，可以重新產生', async () => {
    relay.codeSeconds = 3;
    await page.getByRole('button', { name: '顯示 QR code' }).click();
    await expect(page.getByText('已過期')).toBeVisible();
    await expect(qr(page)).toHaveCount(0);
    expect(await page.content()).not.toContain('7K3M');
    await shot(page, 'mac-2-expired');
    relay.codeSeconds = 300;
    await page.getByRole('button', { name: '重新產生' }).click();
    await expect(qr(page)).toBeVisible();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(qr(page)).toHaveCount(0);
    await expect.poll(() => relay.codeOpen).toBe(false);
  });

  await test.step('產生失敗：說明原因，可以再試', async () => {
    relay.failing.add('POST /devices/certificate-codes');
    await page.getByRole('button', { name: '顯示 QR code' }).click();
    await expect(page.getByText('無法產生 QR code，請再試一次')).toBeVisible();
    relay.failing.clear();
  });
});

test('外出連線：撤銷裝置、防止睡眠的文字、關閉立刻生效', async ({ desktop }) => {
  const { page, backend } = desktop;
  const relay = new FakeRelay(backend.app.server);
  const phone = await pair(backend.client, 'iPhone 16 Pro', 'ios');
  const pad = await pair(backend.client, 'iPad Air', 'ipados');
  relay.turnOn();
  relay.addCertificate(phone, {
    last_used_at: new Date(Date.now() - 12 * 60_000).toISOString(),
    expires_at: '2028-01-16T09:00:00.000Z',
  });
  relay.addCertificate(phone, {
    status: 'pending',
    connected: true,
    expires_at: '2028-01-16T09:00:00.000Z',
  });
  relay.addCertificate(pad, {
    last_used_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    expires_at: new Date(Date.now() + 22.5 * 86_400_000).toISOString(),
  });
  await open(page);

  await test.step('撤銷：先確認；更換中的新舊兩張一起撤銷；失敗時裝置留著並說明', async () => {
    await expect(row(page, 'iPad Air')).toContainText('23 天後到期，回家連一次 Wi-Fi 會自動延長');
    await expect(row(page, 'iPhone 16 Pro')).toContainText('12 分鐘前使用 · 2028/01/16 到期');
    await shot(page, 'mac-1-ok');
    await expect(row(page, 'iPhone 16 Pro')).toContainText('正在外面使用');
    await page.getByRole('button', { name: '撤銷 iPhone 16 Pro' }).click();
    const dialog = page.getByRole('dialog', { name: '撤銷 iPhone 16 Pro 的外出連線？' });
    await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused();
    await shot(page, 'mac-3-revoke');
    relay.failing.add('DELETE /devices/certificates/00000000-0000-4000-8000-000000000001');
    await dialog.getByRole('button', { name: '撤銷' }).click();
    await expect(row(page, 'iPhone 16 Pro')).toContainText('沒有撤銷成功');
    relay.failing.clear();
    await page.getByRole('button', { name: '撤銷 iPhone 16 Pro' }).click();
    await dialog.getByRole('button', { name: '撤銷' }).click();
    await expect(row(page, 'iPhone 16 Pro')).toHaveCount(0);
    await expect(row(page, 'iPad Air')).toBeVisible();
    expect(relay.certificates.filter((c) => c.device_id === phone).map((c) => c.status)).toEqual([
      'revoked',
      'revoked',
    ]);
    // Only remote access went: the phone is still paired for home.
    const paired = await backend.client.devices.list();
    expect(paired.items.find((d) => d.id === phone)?.revoked_at).toBeNull();
  });

  await test.step('「本機服務」的防止睡眠跟著外出連線改字', async () => {
    await cats(page)
      .getByRole('button', { name: /^本機服務/ })
      .click();
    await expect(row(page, '防止睡眠')).toContainText('接電源時不睡眠');
    await shot(page, 'mac-5-service');
    await cats(page)
      .getByRole('button', { name: /^外出連線/ })
      .click();
  });

  await test.step('關閉不再詢問；失敗時說明仍連得到，成功後防止睡眠恢復原字', async () => {
    relay.failing.add('PATCH /relay');
    await toggle(page).click();
    await expect(page.getByText(/沒有關掉，外面仍然連得到/)).toBeVisible();
    await expect(toggle(page)).toBeChecked();
    relay.failing.clear();
    await toggle(page).click();
    await expect(page.getByText('已關閉', { exact: true })).toBeVisible();
    expect(relay.status.enabled).toBe(false);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('登記會保留，重新打開就能用。')).toBeVisible();
    await cats(page)
      .getByRole('button', { name: /^本機服務/ })
      .click();
    await expect(row(page, '防止睡眠')).toContainText('任務進行時自動');
  });
});

test('外出連線：尚未設定、讀取失敗、變慢與連不上、Shadowrocket 步驟', async ({ desktop }) => {
  const { page, backend } = desktop;
  const relay = new FakeRelay(backend.app.server);
  relay.status = { ...relay.status, state: 'error', error: 'not_configured', relay: null };
  await open(page);

  await test.step('尚未設定：開關停用，不當成錯誤', async () => {
    await expect(page.getByText('尚未設定', { exact: true })).toBeVisible();
    await expect(toggle(page)).toBeDisabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '顯示 QR code' })).toBeDisabled();
    await expect(page.getByText('先打開外出連線')).toHaveCount(0);
    await shot(page, 'mac-1-not-configured');
  });

  await test.step('變慢：分類亮黃點，提示設成直連', async () => {
    relay.status = { ...relay.status, relay: FakeRelay.RELAY };
    relay.turnOn({
      check: { checked_at: new Date().toISOString(), latency_ms: 2300, result: 'slow' },
    });
    await expect(page.getByText('外出連線變慢，可能走了代理')).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/反應 2,300 毫秒$/)).toBeVisible();
    await expect(cats(page).getByRole('img', { name: '外出連線變慢' })).toBeVisible();
    await shot(page, 'mac-4-slow');
  });

  await test.step('設定步驟：Mac 與 iPhone 分頁，用方向鍵切換，規則可以複製', async () => {
    await page.getByRole('button', { name: '設定步驟' }).click();
    const dialog = page.getByRole('dialog', { name: '讓外出連線直連' });
    await expect(dialog.getByText('DOMAIN,out.example.com,DIRECT')).toBeVisible();
    await expect(dialog.getByText('IP-CIDR,203.0.113.10/32,DIRECT,no-resolve')).toBeVisible();
    await shot(page, 'mac-4-steps-mac');
    await dialog.getByRole('tab', { name: 'Mac' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('tab', { name: 'iPhone' })).toBeFocused();
    await expect(dialog.getByText(/「全局路由」是「配置」/)).toBeVisible();
    await shot(page, 'mac-4-steps-iphone');
    await dialog.getByRole('button', { name: '複製第 2 條規則' }).click();
    await expect(dialog.getByRole('button', { name: '已複製' })).toBeVisible();
    relay.turnOn();
    await dialog.getByRole('button', { name: '設好了，重新檢查' }).click();
    await expect(page.getByText('正常', { exact: true })).toBeVisible();
  });

  await test.step('連不上：說明原因與重試；家裡仍能登記手機', async () => {
    relay.turnOn({ tunnel: 'disconnected', check: null });
    await page.getByRole('button', { name: '重新檢查' }).click();
    await expect(page.getByText('這台 Mac 連不到外出連線')).toBeVisible();
    await expect(page.getByRole('button', { name: '顯示 QR code' })).toBeEnabled();
    await shot(page, 'mac-1-bad');
    await shot(page, 'mac-3-empty');
    relay.turnOn();
    await page.getByRole('button', { name: '現在重試' }).click();
    await expect(page.getByText('正常', { exact: true })).toBeVisible();
  });

  await test.step('檢查沒有完成：說明並可再試', async () => {
    relay.failing.add('POST /relay/check');
    await page.getByRole('button', { name: '重新檢查' }).click();
    await expect(page.getByText('沒有完成檢查，請再試一次')).toBeVisible();
    relay.failing.clear();
    await page.getByRole('button', { name: '重新檢查' }).click();
    await expect(page.getByText('沒有完成檢查，請再試一次')).toHaveCount(0);
  });

  await test.step('啟動失敗：現在重試會重新啟動', async () => {
    relay.turnOn({ state: 'error', error: 'listen_failed', tunnel: null, check: null });
    await page.getByRole('button', { name: '重新檢查' }).click();
    await expect(page.getByText('外出連線沒有啟動成功')).toBeVisible();
    await expect(page.getByRole('button', { name: '顯示 QR code' })).toBeDisabled();
    await page.getByRole('button', { name: '現在重試' }).click();
    await expect(page.getByText('正常', { exact: true })).toBeVisible();
  });

  await test.step('服務中途不回應：不再顯示正常，恢復後自動更新', async () => {
    relay.failing.add('GET /relay').add('POST /relay/check');
    await page.getByRole('button', { name: '重新檢查' }).click();
    await expect(page.getByText('讀不到外出連線的狀態')).toBeVisible();
    await expect(page.getByText('正常', { exact: true })).toHaveCount(0);
    await expect(cats(page).getByRole('img', { name: '外出連線正常' })).toHaveCount(0);
    relay.failing.clear();
    await expect(page.getByText('正常', { exact: true })).toBeVisible({ timeout: 8000 });
  });

  await test.step('讀不到狀態：可以重試，不留空白', async () => {
    await cats(page).getByRole('button', { name: '關於' }).click();
    relay.failing.add('GET /relay');
    await goTo(page, '全部作品');
    await goTo(page, '設定');
    await cats(page)
      .getByRole('button', { name: /^外出連線/ })
      .click();
    await expect(page.getByText('讀不到外出連線的狀態')).toBeVisible();
    relay.failing.clear();
    await page.getByRole('button', { name: '重試' }).click();
    await expect(toggle(page)).toBeChecked();
  });
});
