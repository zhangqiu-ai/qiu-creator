import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { APP_ID, APP_SECRET, CF_TOKEN } from '../../services/mac-server/test/fake-publishing.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { goTo, shellOf } from '../fixtures/nav.js';
import { openPlatformScreen } from '../fixtures/preview.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-137 傳到草稿箱 (PT-20261129-002 v17), against the service with a fake
 * Cloudflare API, the real relay Worker code and a fake 公眾號 API — nothing
 * leaves this Mac. The 排版 row's entry and guide; 設定 › 發布帳號 with the
 * five-step connect and deploy, its failures and a Worker of the same name;
 * the send (first-use note, 確認單, a missing cover, progress, cancel, a
 * picture WeChat refuses, 40164, 更新原草稿 and 原草稿不在) and the records
 * (work list, 歷史, 匯入任務). The AppSecret never stays in a field or the page.
 * QC137_SHOTS=<dir> saves screenshots for the acceptance record.
 */

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];
const TITLE = '一人写作的周末流程';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC137_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc137-${name}.png`) });
}

const split = (page: Page): Locator => page.locator('.tab-pane:not([hidden]) #preview-panel');
const row = (page: Page): Locator => split(page).getByRole('group', { name: '排版' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
/**
 * 傳到草稿箱: in v1's 排版 row, in v2's mode bar (QC-161 M5). Only one of the
 * two places exists in a shell.
 */
const sendButton = (page: Page): Locator =>
  pane(page)
    .locator('.v2-modebar__deliver, #preview-panel [role="group"][aria-label="排版"]')
    .getByRole('button', { name: /^傳到草稿箱|上傳圖片|傳送中/ });

/**
 * Which delivery leads. v1: 複製到公眾號 until an account is set up, then 傳到草稿箱.
 * v2 (QC-161 M5): 傳到草稿箱 is the mode bar's button in every state, 複製到公眾號 is
 * under 更多 (its colour is publish-v2's).
 */
async function expectLead(page: Page, lead: 'copy' | 'send'): Promise<void> {
  if ((await shellOf(page)) === 'v2') {
    await expect(sendButton(page)).toBeVisible();
    await expect(row(page).getByRole('button', { name: '複製到公眾號' })).toHaveCount(0);
    await pane(page)
      .locator('.v2-modebar__deliver')
      .getByRole('button', { name: '更多交付動作' })
      .click();
    await expect(page.getByRole('menuitem', { name: /複製到公眾號/ })).toBeVisible();
    await page.keyboard.press('Escape');
    return;
  }
  const copy = row(page).getByRole('button', { name: '複製到公眾號' });
  if (lead === 'copy') {
    await expect(copy).toHaveClass(/btn--primary/);
    await expect(sendButton(page)).not.toHaveClass(/btn--primary/);
  } else {
    await expect(sendButton(page)).toHaveClass(/btn--primary/);
    await expect(copy).not.toHaveClass(/btn--primary/);
  }
}
const setupDialog = (page: Page): Locator => page.getByRole('dialog', { name: '連接與部署' });

async function e2eState(
  app: ElectronApplication,
): Promise<{ notifications: { title: string; body: string }[]; opened: string[] }> {
  return app.evaluate(() => {
    const g = globalThis as {
      qcE2e?: { notifications: { title: string; body: string }[]; opened: string[] };
    };
    return { notifications: g.qcE2e?.notifications ?? [], opened: g.qcE2e?.opened ?? [] };
  });
}

/** An article with two pictures and a formula (its cover follows the first picture). */
async function makeArticle(desktop: Desktop, title = TITLE, pictures = 2) {
  const c = desktop.backend.client;
  const work = await c.works.create({ title, markdown: `# ${title}\n\n草稿\n`, source: 'mac-app' });
  const srcs: string[] = [];
  for (let i = 0; i < pictures; i += 1) {
    const asset = await c.assets.upload({
      data: await pngBytes(600, 400, i === 0 ? '#7A6A58' : '#3E4A57'),
      filename: `desk-${String(i + 1)}.png`,
    });
    srcs.push((await c.works.attachMedia(work.id, asset.asset.id)).src);
  }
  const fresh = await c.works.get(work.id);
  const markdown = [
    `# ${title}`,
    '',
    '写了两年公众号,我最大的体会是:**流程比灵感可靠**。',
    '',
    ...srcs.map((s) => `![书桌](${s})\n`),
    '## 公式',
    '',
    '$$',
    'W = \\frac{m}{1-\\rho}',
    '$$',
    '',
  ].join('\n');
  await c.works.patch(work.id, { base_revision: fresh.current_revision_id, markdown });
  return work.id;
}

async function openBody(page: Page, title: RegExp): Promise<void> {
  await goTo(page, '全部作品');
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: title })
    .click();
  // The work in front is this one (its tab selected) before the mode is switched: right
  // after the click the visible pane can still be the previous work's.
  await expect(page.getByRole('tab', { name: title, selected: true })).toBeVisible();
  await openPlatformScreen(page, /公眾號/, '正文');
  await expect(row(page)).toBeVisible();
}

/** Connect and deploy through the service directly (for the send specs). */
async function connected(desktop: Desktop): Promise<void> {
  const c = desktop.backend.client;
  const conn = await c.publishing.connect({ api_token: CF_TOKEN });
  await c.publishing.deploy({ connection_id: conn.id, app_id: APP_ID, app_secret: APP_SECRET });
}

test('入口與連接部署：未設定時引導、五步設定、40164 白名單、設定頁；AppSecret 不留在畫面', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, publishing } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  await makeArticle(desktop);
  await page.reload();
  await openBody(page, /一人写作/);

  await test.step('未設定：複製為主，傳到草稿箱出引導小卡', async () => {
    await expectLead(page, 'copy');
    await sendButton(page).click();
    const guide = page.getByRole('dialog', { name: '還沒有設定公眾號帳號' });
    await expect(guide).toBeVisible();
    await shot(page, '01-entry-guide');
    await guide.getByRole('button', { name: '前往 設定 › 發布帳號' }).click();
    await expect(page.getByRole('heading', { name: '發布帳號', level: 1 })).toBeVisible();
    await shot(page, '02-settings-none');
  });

  await test.step('第 1 步：Token 不對時原地說明；換對的才連上', async () => {
    await page.getByRole('button', { name: '連接 Cloudflare…' }).click();
    const dlg = setupDialog(page);
    await dlg.getByLabel('Cloudflare API Token').fill('not-a-token');
    await dlg.getByRole('button', { name: '連接', exact: true }).click();
    await expect(
      dlg.getByRole('alert').filter({ hasText: 'Cloudflare 不認得這個 Token' }),
    ).toBeVisible();
    await shot(page, '03-setup-token-invalid');
    await dlg.getByLabel('Cloudflare API Token').fill(CF_TOKEN);
    await dlg.getByRole('button', { name: '連接', exact: true }).click();
    await expect(dlg).toContainText('已連接 秋割');
  });

  await test.step('第 2–3 步：AppID 與 AppSecret（遮罩），部署前確認，部署', async () => {
    const dlg = setupDialog(page);
    await dlg.getByRole('textbox', { name: 'AppID' }).fill(APP_ID);
    const secret = dlg.getByLabel('AppSecret');
    await expect(secret).toHaveAttribute('type', 'password');
    await secret.fill(APP_SECRET);
    await shot(page, '04-setup-appid');
    await dlg.getByRole('button', { name: '下一步：部署…' }).click();
    await expect(dlg).toContainText('部署轉送服務？');
    await expect(dlg).toContainText('Worker「qc-wechat-relay」');
    await shot(page, '05-setup-confirm');
    // 40164 on the first test, as WeChat answers before the IP is whitelisted.
    publishing.wx.fail.set('/cgi-bin/stable_token', [40164]);
    await dlg.getByRole('button', { name: '部署', exact: true }).click();
    await expect(dlg.getByRole('status').filter({ hasText: '部署完成' })).toBeVisible();
    await shot(page, '06-setup-deployed');
    // The AppSecret is nowhere on the page any more.
    expect(await page.content()).not.toContain(APP_SECRET);
  });

  await test.step('第 4–5 步：測試兩段；40164 顯示出口 IP，複製 IP、已加好再試一次', async () => {
    const dlg = setupDialog(page);
    await dlg.getByRole('button', { name: '下一步：測試連線' }).click();
    const ip = dlg.getByRole('alert').filter({ hasText: '不在 IP 白名單' });
    await expect(ip).toBeVisible();
    await shot(page, '07-setup-ip-whitelist');
    await ip.getByRole('button', { name: '複製 IP' }).click();
    await expect(ip.getByRole('button', { name: '已複製' })).toBeVisible();
    await ip.getByRole('button', { name: '已加好，再試一次' }).click();
    await expect(dlg.locator('.ps-leg--ok')).toHaveCount(2);
    await shot(page, '08-setup-test-ok');
    await dlg.getByRole('button', { name: '完成' }).click();
    await expect(dlg).toHaveCount(0);
  });

  await test.step('設定頁：帳號卡、更換 AppSecret（送出即清空）、解除連接預設不刪轉送服務', async () => {
    const card = page.getByRole('group', { name: '秋割' });
    await expect(card).toContainText('Cloudflare 帳號 · 秋割');
    await expect(card).toContainText('轉送服務 · qc-wechat-relay');
    await shot(page, '09-settings-connected');
    await page.getByRole('button', { name: '更換 AppSecret…' }).click();
    const rotate = page.getByRole('dialog', { name: '更換 AppSecret？' });
    await rotate.getByLabel('AppSecret').fill('another-secret-0002');
    await rotate.getByRole('button', { name: '更換', exact: true }).click();
    await expect(rotate).toHaveCount(0);
    expect(await page.content()).not.toContain('another-secret-0002');
    await page.getByRole('button', { name: '解除連接…' }).click();
    const off = page.getByRole('dialog', { name: '解除連接？' });
    await expect(
      off.getByRole('checkbox', { name: /同時刪除 Cloudflare 上的轉送服務/ }),
    ).not.toBeChecked();
    await shot(page, '10-settings-disconnect');
    await off.getByRole('button', { name: '取消' }).click();
  });

  await test.step('設定後：傳到草稿箱為主、複製為次，下方一行草稿箱狀態', async () => {
    await openBody(page, /一人写作/);
    await expectLead(page, 'send');
    await expect(
      pane(page).getByRole('status').filter({ hasText: '草稿箱：還沒傳過' }),
    ).toBeVisible();
    await shot(page, '11-entry-connected');
  });
});

test('部署失敗與同名 Worker：權限不足、沒有子網域（再輸入 AppSecret）、別人的同名 Worker 先問再改名', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, publishing } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  await goTo(page, '設定');
  await page
    .getByRole('navigation', { name: '設定分類' })
    .getByRole('button', { name: '發布帳號' })
    .click();
  await page.getByRole('button', { name: '連接 Cloudflare…' }).click();
  const dlg = setupDialog(page);

  await test.step('Token 沒有 Workers 權限：權限不足，帳號裡沒有任何改動', async () => {
    publishing.cf.tokens.set('weak-token', new Set());
    await dlg.getByLabel('Cloudflare API Token').fill('weak-token');
    await dlg.getByRole('button', { name: '連接', exact: true }).click();
    await expect(
      dlg.getByRole('alert').filter({ hasText: 'Cloudflare Token 權限不足' }),
    ).toBeVisible();
    await shot(page, '12-deploy-permission');
    expect(publishing.cf.scripts.size).toBe(0);
    await dlg.getByLabel('Cloudflare API Token').fill(CF_TOKEN);
    await dlg.getByRole('button', { name: '連接', exact: true }).click();
  });

  await test.step('沒有 workers.dev 子網域：停在那一步，AppSecret 要再輸入一次', async () => {
    publishing.cf.subdomain = null;
    await dlg.getByRole('textbox', { name: 'AppID' }).fill(APP_ID);
    await dlg.getByLabel('AppSecret').fill(APP_SECRET);
    await dlg.getByRole('button', { name: '下一步：部署…' }).click();
    await dlg.getByRole('button', { name: '部署', exact: true }).click();
    await expect(
      dlg.getByRole('alert').filter({ hasText: '還沒有 workers.dev 子網域' }),
    ).toBeVisible();
    await expect(dlg.locator('[data-deploy-step].dr-step--failed')).toHaveCount(1);
    await shot(page, '13-deploy-no-subdomain');
    await dlg.getByRole('button', { name: '再輸入一次 AppSecret' }).click();
    await expect(dlg.getByLabel('AppSecret')).toHaveValue('');
  });

  await test.step('別人的同名 Worker：部署前先問；改用新名稱部署，原本的不動', async () => {
    publishing.cf.subdomain = 'zq';
    publishing.cf.scripts.set('qc-wechat-relay', {
      plain: {},
      secrets: {},
      script: 'x',
      workersDev: true,
    });
    await dlg.getByLabel('AppSecret').fill(APP_SECRET);
    await dlg.getByRole('button', { name: '下一步：部署…' }).click();
    const exists = dlg.getByRole('alert').filter({ hasText: '帳號裡已有「qc-wechat-relay」' });
    await expect(exists).toBeVisible();
    await expect(dlg.getByRole('button', { name: '部署', exact: true })).toBeDisabled();
    await shot(page, '14-deploy-name-taken');
    await exists.getByRole('button', { name: '改用新名稱部署' }).click();
    await dlg.getByRole('button', { name: '部署', exact: true }).click();
    await expect(dlg.getByRole('status').filter({ hasText: '部署完成' })).toBeVisible();
    expect(publishing.cf.scripts.get('qc-wechat-relay')?.script).toBe('x');
    expect([...publishing.cf.scripts.keys()].some((n) => n !== 'qc-wechat-relay')).toBe(true);
  });
});

test('傳送：首次告知、確認單、缺封面、進度與取消、圖片被拒後略過、成功與通知、再傳更新、原草稿不在、40164', async ({
  desktop,
}) => {
  test.setTimeout(180_000);
  const { page, app, publishing, backend } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  await connected(desktop);
  await makeArticle(desktop);
  await backend.client.works.create({
    title: '只有文字',
    markdown: '# 只有文字\n\n一段話。\n',
    source: 'mac-app',
  });
  await page.reload();

  await test.step('缺封面：擋下並就地引導', async () => {
    await openBody(page, /只有文字/);
    await sendButton(page).click();
    const intro = page.getByRole('dialog', { name: '第一次傳到草稿箱' });
    await expect(intro).toContainText('只轉送、不保存內容');
    await shot(page, '15-first-use');
    await intro.getByRole('checkbox', { name: '我知道了，之後不再說明' }).check();
    await intro.getByRole('button', { name: '繼續' }).click();
    const sheet = page.getByRole('dialog', { name: '傳到草稿箱', exact: true });
    await expect(
      sheet.getByRole('alert').filter({ hasText: '公眾號版本還沒有封面' }),
    ).toBeVisible();
    await expect(sheet.getByRole('button', { name: '傳到草稿箱' })).toBeDisabled();
    await shot(page, '15b-confirm-no-cover');
    await sheet.getByRole('button', { name: '取消' }).click();
  });

  await openBody(page, /一人写作/);
  const sheet = page.getByRole('dialog', { name: '傳到草稿箱', exact: true });

  await test.step('確認單：欄位取自公眾號版本；傳送中按鈕變進度，可以取消', async () => {
    await sendButton(page).click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('textbox', { name: '標題' })).toHaveValue(TITLE);
    await shot(page, '16-confirm');
    let release: () => void = () => undefined;
    publishing.wx.gate = new Promise<void>((r) => {
      release = r;
    });
    await sheet.getByRole('button', { name: '傳到草稿箱' }).click();
    await expect(sendButton(page)).toHaveText(/上傳圖片|傳送中/);
    await expect(pane(page).getByRole('list', { name: '傳送進度' })).toBeVisible();
    await shot(page, '17-progress');
    await sendButton(page).click();
    const ask = page.getByRole('dialog', { name: '取消這次傳送？' });
    await expect(ask).toBeVisible();
    await shot(page, '18-cancel-ask');
    await ask.getByRole('button', { name: '取消傳送' }).click();
    publishing.wx.gate = null;
    release();
    await expect(sendButton(page)).toHaveText('傳到草稿箱');
    expect(publishing.wx.drafts).toHaveLength(0);
  });

  await test.step('一張圖被微信拒收：停在建草稿之前；略過、留佔位建草稿', async () => {
    publishing.wx.fail.set('/cgi-bin/media/uploadimg', [40005]);
    await sendButton(page).click();
    await sheet.getByRole('button', { name: '傳到草稿箱' }).click();
    const card = pane(page).getByRole('alert').filter({ hasText: '沒有上傳成功' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('轉送服務 → 微信');
    await shot(page, '19-partial-failed');
    await card.getByRole('button', { name: '略過，留佔位建草稿' }).click();
    const ok = pane(page).getByRole('status', { name: '已建草稿' });
    await expect(ok).toBeVisible();
    await shot(page, '20-done');
    expect(publishing.wx.drafts).toHaveLength(1);
    await ok.getByRole('button', { name: '到公眾號後台查看' }).click();
    await expect
      .poll(async () => (await e2eState(app)).opened)
      .toContain('https://mp.weixin.qq.com/');
    await expect
      .poll(async () => (await e2eState(app)).notifications.map((n) => n.title))
      .toContain('已建草稿');
  });

  await test.step('再傳：預設更新原草稿；原草稿不在時說明，另建一份', async () => {
    await sendButton(page).click();
    await expect(sheet.getByRole('radio', { name: /更新原草稿/ })).toBeChecked();
    await expect(sheet).toContainText('後台若手動改過那份草稿，會被這次內容蓋掉');
    await shot(page, '21-confirm-resend');
    publishing.wx.fail.set('/cgi-bin/draft/update', [40007]);
    await sheet.getByRole('button', { name: '更新草稿' }).click();
    const gone = pane(page).getByRole('alert', { name: '原草稿已不在草稿箱' });
    await expect(gone).toBeVisible();
    await shot(page, '22-draft-missing');
    await gone.getByRole('button', { name: '另建一份' }).click();
    await expect(sheet.getByRole('radio', { name: /更新原草稿/ })).toHaveCount(0);
    await sheet.getByRole('button', { name: '傳到草稿箱' }).click();
    await expect(pane(page).getByRole('status', { name: '已建草稿' })).toBeVisible();
    expect(publishing.wx.drafts.filter((d) => d.op === 'add')).toHaveLength(2);
  });

  await test.step('40164：錯在轉送服務 → 微信，顯示出口 IP 與下一步', async () => {
    // The relay holds a token by now: WeChat refuses the next call itself.
    publishing.wx.fail.set('/cgi-bin/draft/update', [40164]);
    await sendButton(page).click();
    await sheet.getByRole('button', { name: '更新草稿' }).click();
    const card = pane(page).getByRole('alert').filter({ hasText: 'IP 不在白名單' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('要到公眾號後台');
    await shot(page, '23-error-ip');
    await card.getByRole('button', { name: '複製 IP' }).click();
    await expect(card.getByRole('button', { name: '已複製' })).toBeVisible();
  });
});

test('紀錄：作品列表的草稿箱標記與已修改未重傳、歷史時間軸與傳送紀錄、匯入任務', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  await connected(desktop);
  const workId = await makeArticle(desktop);
  await page.reload();
  await openBody(page, /一人写作/);
  await sendButton(page).click();
  await page
    .getByRole('dialog', { name: '第一次傳到草稿箱' })
    .getByRole('button', { name: '繼續' })
    .click();
  await page
    .getByRole('dialog', { name: '傳到草稿箱', exact: true })
    .getByRole('button', { name: '傳到草稿箱' })
    .click();
  await expect(pane(page).getByRole('status', { name: '已建草稿' })).toBeVisible();

  // The work changes after the send.
  const fresh = await c.works.get(workId);
  await c.works.patch(workId, {
    base_revision: fresh.current_revision_id,
    markdown: `${fresh.markdown}\n又改了一段。\n`,
  });

  await test.step('歷史：修訂與傳送同一條時間軸，可只看傳送；點開看紀錄', async () => {
    await showSideTab(page, '歷史');
    const panel = page.locator('.tab-pane:not([hidden]) #history-panel');
    await expect(panel.locator('[data-send]')).toHaveCount(1);
    await panel.getByRole('tab', { name: '只看傳送' }).click();
    await expect(panel.locator('.revs > li')).toHaveCount(1);
    await shot(page, '24-history');
    await panel.locator('[data-send]').click();
    const rec = page.getByRole('dialog', { name: /^傳送紀錄/ });
    await expect(rec).toContainText('建立草稿');
    await expect(rec).toContainText('media_id');
    await shot(page, '25-record');
    await rec.getByRole('button', { name: /^查看 r/ }).click();
  });

  await test.step('作品列表：草稿箱次數與最後結果，已修改未重傳', async () => {
    await goTo(page, '全部作品');
    const chip = page.locator('[data-draft-chip="ok"]');
    // A short mark; the count, the time and 「已修改，未重傳」 are in its tooltip (QC-193).
    await expect(chip).toHaveText('已送草稿');
    await expect(chip).toHaveAttribute('data-tip', /草稿箱 · 1 次 · .+ 成功 · 已修改，未重傳/);
    await expect(chip).toHaveAttribute('data-modified', 'true');
    await shot(page, '26-library');
  });

  await test.step('匯入任務：列出傳到草稿箱', async () => {
    await goTo(page, '匯入任務');
    await expect(page.getByRole('list', { name: '傳到草稿箱' }).getByRole('listitem')).toHaveCount(
      1,
    );
    await shot(page, '27-imports');
  });
});
