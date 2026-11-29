import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-139 AI 生成的圖片一律存進素材庫, against the local fake relay (no request
 * leaves the machine; CREATORHUB_HOME is temporary):
 * - 選封面 generates four covers; the sheet says they are in 素材庫, and
 *   closing it leaves them there;
 * - opened again, 這件作品生成過的封面 lists them, filtered by platform and
 *   ratio, and one click (then 設為封面) puts an earlier one back;
 * - 素材庫 marks AI images with 「AI」, filters 「AI 生成」, and the info card
 *   shows the model, the prompt, the work, platform, use and time.
 * QC139_SHOTS=<dir> saves screenshots.
 */

const IMAGE_MODEL = 'gpt-image-1';
const TITLE = '週末去鴨川散步';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC139_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc139-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const split = (page: Page): Locator => pane(page).locator('#preview-panel');
const shown = (page: Page, name: 'publish' | 'feed' | 'body'): Locator =>
  split(page).locator(`.pv-page:not([inert]) [data-screen="${name}"]`);
const content = (page: Page): Locator =>
  page.locator('.tab-pane:not([hidden]) .qc-md-editor__content');

async function covers(...colors: string[]) {
  const data = await Promise.all(
    colors.map(async (c) => ({ b64_json: (await pngBytes(300, 400, c)).toString('base64') })),
  );
  return { body: { created: 1, data } };
}

test('AI 圖片一律進素材庫：封面回看與篩選、素材庫 AI 標記與篩選、資訊卡（QC-139）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  const c = backend.client;
  const relay = await c.ai.setKey(
    'new-api',
    'sk-relay-fake-0123456789',
    'https://relay.invalid/v1',
  );
  await c.ai.consent('new-api', relay.notice.version, relay.notice.credential_id ?? '');
  upstream.modelsReply = { body: { data: [{ id: IMAGE_MODEL }] } };
  const work = await c.works.create({
    title: TITLE,
    markdown: `# ${TITLE}\n\n傍晚沿著鴨川走到三條大橋。\n`,
    source: 'mac-app',
  });
  // One image that is not AI's, for the library filter.
  await c.assets.upload({ data: await pngBytes(600, 400, '#888888'), filename: 'photo.png' });

  await page.reload();
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: new RegExp(TITLE) })
    .click();
  await expect(content(page)).toContainText('三條大橋');
  await expect(split(page)).toBeVisible();
  await split(page).getByRole('tab', { name: '發布編輯' }).click();
  const sheet = split(page).getByRole('dialog', { name: '選封面' });

  await test.step('生成 4 張封面：完成就說已存進素材庫；關掉選封面也不會丟', async () => {
    upstream.imageReplies.push(await covers('#9E4428', '#3E4A57', '#5E7A8A', '#B8862B'));
    await shown(page, 'publish').getByRole('button', { name: '選封面' }).click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('region', { name: '這件作品生成過的封面' })).toHaveCount(0);
    await sheet.getByRole('button', { name: /生成 4 張/ }).click();
    // No price for the fake model: asked once.
    await page
      .getByRole('dialog', { name: '這次生成的費用無法預估' })
      .getByRole('button', { name: '仍要生成' })
      .click();
    await expect(sheet.getByRole('status').filter({ hasText: '4 張已存進素材庫' })).toBeVisible();
    await shot(page, '01-covers-saved');
    await sheet.getByRole('button', { name: '取消' }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(async () => (await c.assets.list({ ai_generated: 'true' })).total).toBe(4);
  });

  await test.step('再開選封面：這件作品生成過的封面可依平台、比例篩選，點一張換上', async () => {
    await shown(page, 'publish').getByRole('button', { name: '選封面' }).click();
    const past = sheet.getByRole('region', { name: '這件作品生成過的封面' });
    await expect(past.getByRole('list').getByRole('button')).toHaveCount(4);
    const platforms = past.getByRole('radiogroup', { name: '平台' });
    await expect(platforms.getByRole('radio')).toHaveText(['全部', '小紅書']);
    await expect(platforms.getByRole('radio', { name: '小紅書' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await platforms.getByRole('radio', { name: '全部' }).click();
    await expect(past.getByRole('list').getByRole('button')).toHaveCount(4);
    await past.getByRole('list').getByRole('button').nth(2).click();
    await expect(past.getByRole('list').getByRole('button').nth(2)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await shot(page, '02-past-covers');
    await sheet.getByRole('button', { name: '設為封面' }).click();
    await expect
      .poll(async () => (await c.variants.get(work.id, 'xiaohongshu')).cover_source)
      .toBe('override');
    const cover = (await c.variants.get(work.id, 'xiaohongshu')).cover;
    const id = cover !== null && 'asset_id' in cover ? cover.asset_id : '';
    expect((await c.assets.get(id)).ai_source).toMatchObject({
      purpose: 'cover',
      platform: 'xiaohongshu',
      model: IMAGE_MODEL,
    });
    // Nothing went to 回收站 on the way.
    expect((await c.assets.list({ scope: 'trash' })).total).toBe(0);
  });

  await test.step('素材庫：AI 圖片有「AI」標記，「AI 生成」只列它們', async () => {
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    const tiles = page.locator('button.atile');
    await expect(tiles).toHaveCount(5);
    await expect(page.locator('button.atile .atile__ai')).toHaveCount(4);
    await expect(
      page.locator('button.atile', { hasText: 'photo.png' }).locator('.atile__ai'),
    ).toHaveCount(0);
    const filter = page.getByRole('button', { name: 'AI 生成' });
    await filter.click();
    await expect(filter).toHaveAttribute('aria-pressed', 'true');
    await expect(tiles).toHaveCount(4);
    await shot(page, '03-library-ai');
  });

  await test.step('資訊卡：模型、提示詞、作品、平台、用途、生成時間；點作品打開它', async () => {
    await page.locator('button.atile').first().click();
    const viewer = page.getByRole('region', { name: /^素材檢視：/ });
    await expect(viewer).toBeVisible();
    await page.keyboard.press('i');
    const info = page
      .getByRole('group', { name: '素材資訊' })
      .getByRole('region', { name: 'AI 生成資訊' });
    await expect(info).toBeVisible();
    await expect(info).toContainText(IMAGE_MODEL);
    await expect(info).toContainText('封面 · 3:4');
    await expect(info).toContainText('小紅書');
    await expect(info).toContainText('生成時間');
    await expect(info.locator('.aview__prompt')).toContainText(TITLE);
    await shot(page, '04-info-card');
    await info.getByRole('button', { name: new RegExp(TITLE) }).click();
    await expect(content(page)).toContainText('三條大橋');
  });
});
