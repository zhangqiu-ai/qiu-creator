import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import type { TestServer } from '../../services/mac-server/test/helpers.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-143 本機語意搜尋與找相似 (PT-20261129-005): 語意相近 under 符合, the
 * invite and the consent sheet before any download, download progress with
 * pause, resume, verify, failure and 重新下載, 設定 › 素材搜尋, 找相似 from the
 * menu, ⌘⇧S and the viewer (and back with ⌘[), the 語意 layer of the index.
 * The model is a fake colour model served by a local server: no network.
 * Set QC143_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC143_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc143-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const tile = (page: Page, name: string): Locator =>
  page.locator('button.atile', { hasText: name }).first();
const searchBox = (page: Page): Locator => page.getByRole('searchbox', { name: '搜尋素材' });

async function openAssets(page: Page): Promise<void> {
  await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
  await expect(page.locator('.shell__main > .page h1').first()).toHaveText('素材庫');
}

/** Pictures by colour: the fake model's vectors are colours (no names hold the colour words). */
async function uploadPictures(backend: TestServer): Promise<void> {
  const pics: [string, string][] = [
    ['poster-01.png', '#d01a1a'],
    ['poster-02.png', '#b4201e'],
    ['leaf.png', '#1f9a3a'],
    ['sea.png', '#1b4fc4'],
    ['dusk.png', '#e0761c'],
  ];
  let i = 0;
  for (const [name, color] of pics) {
    i += 1;
    await backend.client.assets.upload({
      data: await pngBytes(120 + i, 90, color),
      filename: name,
    });
  }
}

async function modelReady(backend: TestServer): Promise<void> {
  await backend.client.assets.semanticModel.download();
  await expect
    .poll(async () => (await backend.client.assets.semanticModel.status()).state, {
      timeout: 15_000,
    })
    .toBe('ready');
  await expect
    .poll(
      async () => {
        const s = await backend.client.assets.searchIndex();
        return s.semantic.state === 'idle' && s.semantic.pending === 0 && s.ocr_pending === 0;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
}

test('模型未下載：邀請、同意框（資料來自服務）、可關閉；下載、暫停、續傳、驗證、失敗重下、刪除', async ({
  desktop,
}) => {
  const { page, backend, semantic } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await uploadPictures(backend);
  await openAssets(page);

  await test.step('搜尋時在語意組的位置邀請下載', async () => {
    await searchBox(page).fill('poster');
    await expect(tile(page, 'poster-01.png')).toBeVisible();
    const invite = page.getByRole('region', { name: '想用描述畫面或「找相似」來搜尋？' });
    await expect(invite).toContainText('約 6.3 MB');
    await expect(invite).toContainText('不送雲端');
    await shot(page, '01-invite');
    // Nothing was fetched before the person agrees.
    expect(semantic.server.requests).toEqual([]);
  });

  await test.step('同意框：模型、來源、大小、授權、存放、網路，取消不下載', async () => {
    await page.getByRole('button', { name: '了解並下載…' }).click();
    const sheet = page.getByRole('dialog', { name: '下載本機語意模型？' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Fake colour model');
    const source = semantic.server.manifest.sources[0];
    if (source === undefined) throw new Error('the fake model has no source');
    await expect(sheet).toContainText(source.baseUrl);
    await expect(sheet).toContainText('6.3 MB');
    await expect(sheet.getByRole('link', { name: '開啟授權條款（MIT）' })).toBeVisible();
    await expect(sheet).toContainText('只在下載時連網一次');
    await shot(page, '02-consent');
    await sheet.getByRole('button', { name: '取消' }).click();
    await expect(sheet).toHaveCount(0);
    expect(semantic.server.requests).toEqual([]);
  });

  await test.step('邀請可以關閉', async () => {
    await page.getByRole('button', { name: '不要再提示' }).click();
    await expect(
      page.getByRole('region', { name: '想用描述畫面或「找相似」來搜尋？' }),
    ).toHaveCount(0);
  });

  await test.step('設定 › 素材搜尋：下載進度、暫停、續傳（Range）', async () => {
    semantic.server.mode = 'hold';
    await page.getByRole('button', { name: '素材索引' }).click();
    await page.getByRole('button', { name: '到設定' }).click();
    const set = page.getByRole('region', { name: '素材搜尋' }).first();
    await expect(page.getByRole('heading', { name: '素材搜尋', level: 1 })).toBeVisible();
    await expect(set).toContainText('未下載 · 約 6.3 MB');
    await set.getByRole('button', { name: '下載…' }).click();
    await page
      .getByRole('dialog', { name: '下載本機語意模型？' })
      .getByRole('button', { name: '下載' })
      .click();
    const progress = page.getByRole('group', { name: '下載語意模型' });
    await expect(progress).toBeVisible();
    await expect(progress.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      /^(3[0-9]|4[0-2])$/,
      {
        timeout: 15_000,
      },
    );
    await expect(progress).toContainText('/ 6.3 MB');
    await shot(page, '03-download');
    await progress.getByRole('button', { name: '暫停' }).click();
    await expect(page.getByText('語意模型下載已暫停')).toBeVisible();
    semantic.server.mode = 'fast';
    await page.getByRole('button', { name: '繼續下載' }).click();
    await expect(set).toContainText('已下載 · 6.3 MB · MIT', { timeout: 15_000 });
    // Resumed where it stopped, not from the start.
    expect(
      semantic.server.requests.some((r) => r.file === 'onnx/model.bin' && r.range !== undefined),
    ).toBe(true);
    await shot(page, '04-settings-ready');
  });

  await test.step('刪除模型：先確認，說明影響', async () => {
    await page.getByRole('button', { name: '刪除模型…' }).click();
    const ask = page.getByRole('dialog', { name: '刪除語意模型？' });
    await expect(ask).toContainText('文字搜尋不受影響');
    await ask.getByRole('button', { name: '刪除模型' }).click();
    await expect(page.getByText('未下載 · 約 6.3 MB')).toBeVisible();
  });

  await test.step('所有檔案都損壞 → 失敗；換回正確內容 → 重新下載一次就成功', async () => {
    semantic.server.mode = 'corrupt';
    await page.getByRole('button', { name: '下載…' }).click();
    await page
      .getByRole('dialog', { name: '下載本機語意模型？' })
      .getByRole('button', { name: '下載' })
      .click();
    const failed = page.getByRole('alert').filter({ hasText: '語意模型下載失敗' });
    await expect(failed).toBeVisible({ timeout: 15_000 });
    await expect(failed).toContainText('檔案驗證不符');
    await expect(failed).toContainText('文字搜尋不受影響');
    await shot(page, '05-failed');
    // Every file came back wrong; all of them were removed, so one 重新下載 is enough.
    semantic.server.mode = 'fast';
    const before = semantic.server.requests.length;
    await failed.getByRole('button', { name: '重新下載' }).click();
    await expect(page.getByText('已下載 · 6.3 MB · MIT')).toBeVisible({ timeout: 15_000 });
    // Both files were fetched again from the start (nothing corrupt was kept to resume).
    const again = semantic.server.requests.slice(before);
    expect(new Set(again.map((r) => r.file))).toEqual(
      new Set(['onnx/model.bin', 'tokenizer.json']),
    );
    expect(again.every((r) => r.range === undefined)).toBe(true);
  });
});

test('語意相近與找相似：兩組結果、右鍵與 ⌘⇧S、檢視器、連續找相似、⌘[ 回到原搜尋', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await uploadPictures(backend);
  await modelReady(backend);
  await openAssets(page);

  await test.step('「符合」0 個時語意組上移，標相似度', async () => {
    await searchBox(page).fill('紅');
    const group = page.getByRole('region', { name: '語意相近' });
    await expect(group).toBeVisible();
    await expect(page.getByText('0 個 · 沒有文字命中')).toBeVisible();
    await expect(group.locator('button.atile')).not.toHaveCount(0);
    await expect(group.locator('button.atile').first()).toHaveAccessibleName(/poster-0[12]\.png/);
    await expect(group.locator('.atile__sem b').first()).toHaveText(/^\d+%$/);
    await shot(page, '06-semantic-only');
  });

  await test.step('文字命中在上，語意組不重複', async () => {
    await searchBox(page).fill('poster');
    await expect(page.getByRole('region', { name: '符合' })).toBeVisible();
    await expect(tile(page, 'poster-01.png')).toBeVisible();
    const group = page.getByRole('region', { name: '語意相近' });
    if ((await group.count()) > 0) {
      await expect(group.locator('button.atile', { hasText: 'poster' })).toHaveCount(0);
    }
  });

  await test.step('右鍵「找相似 ⌘⇧S」：標記、參考圖框起、依相似度排序、回到原結果', async () => {
    await tile(page, 'poster-01.png').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '「poster-01.png」的選單' });
    await expect(menu.getByRole('menuitem', { name: /找相似/ })).toContainText('⌘⇧S');
    // QC-145's 複製圖片 sits in the same menu.
    await expect(menu.getByRole('menuitem', { name: /複製圖片/ })).toBeVisible();
    await shot(page, '07-menu');
    await menu.getByRole('menuitem', { name: /找相似/ }).click();
    await expect(page.getByRole('group', { name: '與「poster-01.png」相似' })).toBeVisible();
    const grid = page.getByRole('region', { name: '與「poster-01.png」相似' });
    await expect(grid.locator('.atile-wrap').first()).toHaveClass(/atile-wrap--reference/);
    await expect(grid.locator('button.atile').first()).toContainText('參考圖');
    await expect(grid.locator('button.atile').nth(1)).toHaveAccessibleName(/poster-02\.png/);
    await expect(grid.locator('button.atile').nth(1)).toContainText(/相似度 \d+%/);
    await expect(page.getByRole('button', { name: '回到「poster」的結果' })).toBeVisible();
    await shot(page, '08-similar');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, '08b-similar-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });

  await test.step('連續找相似；⌘[ 一步步退回，最後回到原搜尋', async () => {
    await page
      .getByRole('region', { name: '與「poster-01.png」相似' })
      .locator('button.atile', { hasText: 'dusk.png' })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: /找相似/ }).click();
    await expect(page.getByRole('group', { name: '與「dusk.png」相似' })).toBeVisible();
    // Each reference is a step of its own (QC-141 history).
    const back = page
      .getByRole('group', { name: '視窗控制' })
      .getByRole('button', { name: '後退' });
    await expect(back).toHaveAttribute('data-tip', '後退到「與「poster-01.png」相似」  ⌘[');
    await page.keyboard.press('Meta+[');
    await expect(page.getByRole('group', { name: '與「poster-01.png」相似' })).toBeVisible();
    await expect(back).toHaveAttribute('data-tip', '後退到「素材庫」  ⌘[');
    await page.keyboard.press('Meta+[');
    await expect(searchBox(page)).toHaveValue('poster');
    await expect(tile(page, 'poster-01.png')).toBeVisible();
    await expect(
      page.getByRole('group', { name: '視窗控制' }).getByRole('button', { name: '前進' }),
    ).toHaveAttribute('data-tip', '前進到「與「poster-01.png」相似」  ⌘]');
    await page.keyboard.press('Meta+]');
    await expect(page.getByRole('group', { name: '與「poster-01.png」相似' })).toBeVisible();
    await page.getByRole('button', { name: '回到「poster」的結果' }).click();
    await expect(searchBox(page)).toHaveValue('poster');
  });

  await test.step('連按兩次 ⌘[：還在載入的參考圖不會蓋掉後面那一步，前進仍在', async () => {
    const similarTo = (name: string): Locator =>
      page.getByRole('group', { name: `與「${name}」相似` });
    await tile(page, 'poster-01.png').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /找相似/ }).click();
    await expect(similarTo('poster-01.png')).toBeVisible();
    await page
      .getByRole('region', { name: '與「poster-01.png」相似' })
      .locator('button.atile', { hasText: 'dusk.png' })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: /找相似/ }).click();
    await expect(similarTo('dusk.png')).toBeVisible();
    // ⌘[ does nothing over a menu, and goes from the step the history has recorded.
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(
      page.getByRole('group', { name: '視窗控制' }).getByRole('button', { name: '後退' }),
    ).toHaveAttribute('data-tip', '後退到「與「poster-01.png」相似」  ⌘[');
    // The second press comes while the first step's reference is still loading.
    await page.keyboard.press('Meta+[');
    await page.keyboard.press('Meta+[');
    await expect(searchBox(page)).toHaveValue('poster');
    const forward = page
      .getByRole('group', { name: '視窗控制' })
      .getByRole('button', { name: '前進' });
    await expect(forward).toHaveAttribute('data-tip', '前進到「與「poster-01.png」相似」  ⌘]');
    await expect(similarTo('poster-01.png')).toHaveCount(0);
    await page.keyboard.press('Meta+]');
    await expect(similarTo('poster-01.png')).toBeVisible();
    await expect(forward).toHaveAttribute('data-tip', '前進到「與「dusk.png」相似」  ⌘]');
    await page.getByRole('button', { name: '回到「poster」的結果' }).click();
    await expect(searchBox(page)).toHaveValue('poster');
  });

  await test.step('檢視器裡 ⌘⇧S；檢視器右上的「找相似」', async () => {
    const viewer = page.getByRole('region', { name: /^素材檢視：/ });
    await tile(page, 'poster-02.png').click();
    await expect(viewer).toBeVisible();
    await page.keyboard.press('Meta+Shift+s');
    await expect(viewer).toHaveCount(0);
    await expect(page.getByRole('group', { name: '與「poster-02.png」相似' })).toBeVisible();
    await page.getByRole('button', { name: '結束找相似' }).click();
    await expect(searchBox(page)).toHaveValue('poster');
    await tile(page, 'poster-01.png').click();
    await expect(viewer).toBeVisible();
    await expect(viewer.getByRole('button', { name: '找相似' })).toBeVisible();
    await shot(page, '09-viewer');
    await viewer.getByRole('button', { name: '找相似' }).click();
    await expect(viewer).toHaveCount(0);
    await expect(page.getByRole('group', { name: '與「poster-01.png」相似' })).toBeVisible();
  });
});

test('索引狀態：語意一層、用電池時降速中', async ({ desktop }) => {
  const { page, backend, semantic } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await uploadPictures(backend);
  await modelReady(backend);
  semantic.power.set('battery');
  // New pictures on battery: the slow layers go one at a time.
  for (let i = 0; i < 6; i++) {
    await backend.client.assets.upload({
      data: await pngBytes(200 + i, 100, i % 2 === 0 ? '#444444' : '#888888'),
      filename: `extra-${String(i)}.png`,
    });
  }
  await openAssets(page);
  const status = page.getByRole('button', { name: '素材索引' });
  await expect(status).toContainText('降速中');
  await status.click();
  const pop = page.getByRole('dialog', { name: '素材索引' });
  await expect(pop).toContainText('語意（本機模型）');
  await expect(pop).toContainText('正在用電池：降速建索引');
  await shot(page, '10-index-battery');
});
