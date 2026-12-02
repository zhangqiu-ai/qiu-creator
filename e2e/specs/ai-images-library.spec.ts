import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showStage } from '../fixtures/side.js';

/*
 * QC-139 AI 生成的圖片一律存進素材庫, against the local fake relay (no request
 * leaves the machine; CREATORHUB_HOME is temporary):
 * - 發布資料's 封面 card (QC-138) generates four covers under AI 生成; it says
 *   they are in 素材庫, and leaving the page leaves them there;
 * - opened again, 這件作品生成過的封面 lists them, filtered by platform and
 *   ratio, and one click puts an earlier one back;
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
  await goTo(page, '全部作品');
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: new RegExp(TITLE) })
    .click();
  await expect(content(page)).toContainText('三條大橋');
  // QC-138: covers are picked on 發布資料's 封面 card (AI 生成 is one of its sources).
  // v1: the preview's 發布資料 tab; v2: 適配's fields (QC-161 M4). These specs stay in the
  // shell they start in (QC_SHELL=v2 is the v2 lane).
  const openCovers = async () => {
    let fields: Locator;
    if (process.env['QC_SHELL'] === 'v2') {
      // This work in front first (right after the click the pane can be the previous one's).
      await expect(
        page.getByRole('tab', { name: new RegExp(TITLE), selected: true }),
      ).toBeVisible();
      await showStage(page, 'adapt');
      fields = pane(page).locator('.v2-stage');
    } else {
      await expect(split(page)).toBeVisible();
      await split(page).getByRole('tab', { name: '發布資料' }).click();
      fields = split(page).getByRole('region', { name: '發布資料' });
    }
    const card = fields.getByRole('region', { name: '封面', exact: true });
    await card.getByRole('tab', { name: 'AI 生成' }).click();
    return card;
  };
  const cover = await openCovers();

  await test.step('生成 4 張封面：完成就說已存進素材庫；換頁也不會丟', async () => {
    upstream.imageReplies.push(await covers('#9E4428', '#3E4A57', '#5E7A8A', '#B8862B'));
    await expect(cover.getByRole('region', { name: '這件作品生成過的封面' })).toHaveCount(0);
    await cover.getByRole('button', { name: '生成新的…' }).click();
    await cover.getByRole('button', { name: /生成 4 張/ }).click();
    // No price for the fake model: asked once.
    await page
      .getByRole('dialog', { name: '這次生成的費用無法預估' })
      .getByRole('button', { name: '仍要生成' })
      .click();
    await expect(cover.getByRole('status').filter({ hasText: '4 張已存進素材庫' })).toBeVisible();
    await shot(page, '01-covers-saved');
    await expect.poll(async () => (await c.assets.list({ ai_generated: 'true' })).total).toBe(4);
  });

  await test.step('再開：這件作品生成過的封面可依平台、比例篩選，點一張換上', async () => {
    await page.reload();
    await goTo(page, '全部作品');
    await page
      .getByRole('region', { name: '作品', exact: true })
      .getByRole('button', { name: new RegExp(TITLE) })
      .click();
    const again = await openCovers();
    const past = again.getByRole('region', { name: '這件作品生成過的封面' });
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
    await expect
      .poll(async () => (await c.variants.get(work.id, 'xiaohongshu')).cover_source)
      .toBe('override');
    await expect(past.getByRole('list').getByRole('button').nth(2)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await shot(page, '02-past-covers');
    const chosen = (await c.variants.get(work.id, 'xiaohongshu')).cover;
    const id = chosen !== null && 'asset_id' in chosen ? chosen.asset_id : '';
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
    // QC-142: 「AI 生成」 is a filter chip with a menu; its value shows on it once on.
    await page.getByRole('button', { name: 'AI 生成' }).click();
    await page.getByRole('menuitemradio', { name: '全部 AI 生成' }).click();
    await expect(page.getByRole('button', { name: 'AI 生成：全部 AI 生成' })).toBeVisible();
    await expect(tiles).toHaveCount(4);
    // One model, with the count beside it.
    await page.getByRole('button', { name: 'AI 生成：全部 AI 生成' }).click();
    const model = page.getByRole('menuitemradio', { name: IMAGE_MODEL });
    await expect(model).toContainText('4');
    await model.click();
    await expect(page.getByRole('button', { name: `AI 生成：${IMAGE_MODEL}` })).toBeVisible();
    await expect(tiles).toHaveCount(4);
    await shot(page, '03-library-ai');
    // QC-142: searching the model says why in words, from the AI source (模型 · 用途 · 平台).
    await page.getByRole('searchbox').fill(IMAGE_MODEL);
    await expect(tiles.first().locator('.atile__match')).toContainText(
      `AI 生成：${IMAGE_MODEL} · 封面 · 小紅書`,
    );
    await page.getByRole('searchbox').fill('');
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
