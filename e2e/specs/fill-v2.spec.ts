import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { videoResult } from '../../services/mac-server/test/fake-gemini-video.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268 (PT-20261216-001): AI on 適配's fields, against local fakes (no request leaves the
 * machine; CREATORHUB_HOME is temporary):
 * - a service gets nothing before its notice was agreed to beside the button;
 * - AI 補齊 leaves what the person wrote unticked, can be stopped, and is undone as one;
 * - a video is uploaded only when that was chosen and ticked;
 * - what is still too long is offered, not written;
 * - a field that failed, a refused run and a changed text each say so, with one way on.
 */

const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));
const BODY = '今年春天，我在六平米的阳台上种了四棵番茄。光照比肥料重要，搭架要趁早。';
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const stage = (page: Page): Locator => pane(page).locator('.v2-stage');
const field = (page: Page, name: string): Locator =>
  stage(page).getByRole('region', { name, exact: true });
const tab = (page: Page, name: RegExp): Locator =>
  pane(page).getByRole('tablist', { name: '平台' }).getByRole('tab', { name });
const plan = (page: Page): Locator => page.getByRole('dialog', { name: 'AI 補齊' });
const first = (page: Page): Locator => page.getByRole('dialog', { name: '第一次用 Claude' });
const bar = (page: Page, name: string | RegExp): Locator =>
  pane(page).locator('.v2-adapt-acts').getByRole('button', { name }).first();

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function agree({ backend }: Desktop): Promise<void> {
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  await backend.client.ai.consent(
    'anthropic',
    backend.ai.providerStatus('anthropic').notice.version,
  );
}

async function openAdapt(page: Page, title: string, platform: RegExp): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', /create|adapt/);
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await tab(page, platform).click();
}

test('v2 欄位的 AI：第一次先說明送給誰，同意前什麼都不送；之後直接寫，可以撤銷（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  const work = await c.works.create({ title: '阳台种番茄', markdown: BODY, source: 'mac-app' });
  await openAdapt(page, '阳台种番茄', /抖音/);
  const summary = field(page, '描述');

  await test.step('說明：送出什麼、送到哪裡、多少錢；取消就什麼都沒發生', async () => {
    await summary.getByRole('button', { name: 'AI 填充' }).click();
    await expect(first(page)).toContainText('Anthropic（Claude）');
    await expect(first(page)).toContainText(/正文 \d+ 字/);
    await expect(first(page)).toContainText(/預估最多 US\$/);
    await first(page).getByRole('button', { name: '取消' }).click();
    await expect(first(page)).toHaveCount(0);
    expect(upstream.for('anthropic')).toHaveLength(0);
    expect(backend.ai.providerStatus('anthropic').ready).toBe(false);
  });

  await test.step('同意並填充：寫進欄位並標 AI 填入', async () => {
    upstream.script('anthropic', json({ douyin: { summary: '四棵番茄的夏天。' } }));
    await summary.getByRole('button', { name: 'AI 填充' }).click();
    await first(page).getByRole('button', { name: '同意並填充' }).click();
    await expect(summary.getByRole('textbox')).toHaveValue('四棵番茄的夏天。');
    await expect(summary).toContainText('AI 填入');
    expect((await c.variants.get(work.id, 'douyin')).field_marks.summary).toBe('ai');
  });

  await test.step('第二次不再問；小箭頭裡換一個寫法；撤銷回到上一句', async () => {
    upstream.script('anthropic', json({ douyin: { summary: '六平米，也能种番茄。' } }));
    await summary.getByRole('button', { name: '描述的其他 AI 動作' }).click();
    await page.getByRole('menuitem', { name: '換一個寫法' }).click();
    await expect(summary.getByRole('textbox')).toHaveValue('六平米，也能种番茄。');
    await expect(first(page)).toHaveCount(0);
    await summary.getByRole('button', { name: '撤銷' }).click();
    await expect(summary.getByRole('textbox')).toHaveValue('四棵番茄的夏天。');
  });
});

test('v2 AI 補齊：手改的不勾、填寫中可停止、全部撤銷保留之後改過的（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const work = await c.works.create({
    title: '阳台番茄全记录！从播种到第一批红果的过程',
    markdown: BODY,
    source: 'mac-app',
  });
  const mine = '我自己写的一个非常非常长的视频号标题';
  await c.variants.patch(work.id, 'wechat_channels', { base_revision: 0, title: mine });
  await openAdapt(page, '阳台番茄全记录', /視頻號/);

  await test.step('清單：自己寫的標題超限也不勾；全部平台列出各自缺的', async () => {
    await bar(page, 'AI 補齊 2 項').click();
    await expect(plan(page).getByRole('checkbox', { name: /^標題/ })).not.toBeChecked();
    await expect(plan(page).getByRole('checkbox', { name: /^描述/ })).toBeChecked();
    await expect(plan(page).getByRole('checkbox', { name: /^標籤/ })).toBeChecked();
    await plan(page).getByRole('radio', { name: '全部平台' }).click();
    await expect(plan(page).getByRole('region', { name: '抖音' })).toBeVisible();
    await plan(page).getByRole('radio', { name: '視頻號' }).click();
  });

  await test.step('停止：已經寫的留著，其餘不動', async () => {
    upstream.script('anthropic', {
      ...json({ wechat_channels: { summary: '太晚了', tags: ['晚'] } }),
      delayMs: 4000,
    });
    await plan(page)
      .getByRole('button', { name: /^開始填 2 項/ })
      .click();
    await expect(tab(page, /視頻號/)).toContainText('填寫中');
    await expect(field(page, '描述')).toContainText('正在寫');
    // ⌥⌘E says why it does nothing now, rather than seem broken.
    await page.keyboard.press('Alt+Meta+KeyE');
    await expect(page.getByText('還在填寫，填完再補齊')).toBeVisible();
    await expect(plan(page)).toHaveCount(0);
    await bar(page, '停止').click();
    await expect(bar(page, 'AI 補齊 2 項')).toBeVisible();
    expect((await c.variants.get(work.id, 'wechat_channels')).summary).toBeNull();
  });

  await test.step('再填一次；改過描述後全部撤銷：標籤退回，描述留著', async () => {
    upstream.script(
      'anthropic',
      json({ wechat_channels: { summary: '四棵番茄。', tags: ['番茄', '阳台'] } }),
    );
    await page.keyboard.press('Alt+Meta+KeyE');
    await plan(page)
      .getByRole('button', { name: /^開始填 2 項/ })
      .click();
    await expect(stage(page)).toContainText('AI 填好 2 項');
    const summary = field(page, '描述').getByRole('textbox');
    await summary.fill('四棵番茄。附工具清单。');
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_channels')).summary)
      .toBe('四棵番茄。附工具清单。');
    await stage(page).getByRole('button', { name: '全部撤銷' }).click();
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_channels')).tags_source)
      .toBe('work');
    const now = await c.variants.get(work.id, 'wechat_channels');
    expect(now.summary).toBe('四棵番茄。附工具清单。');
    expect(now.title).toBe(mine);
  });
});

test('v2 縮到上限：改了幾次還是太長就不寫，「用這句」寫進去後仍說超限（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const title = '阳台番茄全记录！从播种到第一批红果的过程';
  const work = await c.works.create({ title, markdown: BODY, source: 'mac-app' });
  await openAdapt(page, '阳台番茄全记录', /視頻號/);
  const box = field(page, '標題');
  const long = json({ wechat_channels: { title: '从播种到第一批红果的阳台番茄全过程' } });
  upstream.script('anthropic', long, long, long);
  await box.getByRole('button', { name: '縮到 16 字' }).click();
  await expect(box).toContainText('最短還是 17 字');
  await expect(box.getByRole('textbox')).toHaveValue(title);
  expect((await c.variants.get(work.id, 'wechat_channels')).title_source).toBe('work');
  await box.getByRole('button', { name: '用這句' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('从播种到第一批红果的阳台番茄全过程');
  await expect(box).toContainText('AI 填入');
  await expect(tab(page, /視頻號/)).toContainText(/差 \d 項|標題超 1 字/);
  await box.getByRole('button', { name: '撤銷' }).click();
  await expect(box.getByRole('textbox')).toHaveValue(title);

  // Another field filled in between: the first one's text is still there to take.
  upstream.script('anthropic', long, long, long);
  await box.getByRole('button', { name: '縮到 16 字' }).click();
  await expect(box).toContainText('最短還是 17 字');
  const summary = field(page, '描述');
  upstream.script('anthropic', json({ wechat_channels: { summary: '四棵番茄的夏天。' } }));
  await summary.getByRole('button', { name: 'AI 填充' }).click();
  await expect(summary.getByRole('textbox')).toHaveValue('四棵番茄的夏天。');
  await box.getByRole('button', { name: '用這句' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('从播种到第一批红果的阳台番茄全过程');
  await box.getByRole('button', { name: '撤銷' }).click();
  await expect(box.getByRole('textbox')).toHaveValue(title);
  await expect(summary.getByRole('textbox')).toHaveValue('四棵番茄的夏天。');

  upstream.script('anthropic', json({ wechat_channels: { title: '阳台种番茄的一百天' } }));
  await box.getByRole('button', { name: '縮到 16 字' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('阳台种番茄的一百天');
});

test('v2 剛打完還沒存的字：AI 讀到的是畫面上的字，旁邊正在打的也不會被蓋掉或要人選（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const work = await c.works.create({ title: '阳台种番茄', markdown: BODY, source: 'mac-app' });
  await openAdapt(page, '阳台种番茄', /視頻號/);
  const title = field(page, '標題');
  const summary = field(page, '描述');
  const typed = '刚刚打的这一个标题确实写得太长了一点';
  upstream.script('anthropic', {
    ...json({ wechat_channels: { title: '标题写得太长了' } }),
    delayMs: 2500,
  });
  await title.getByRole('textbox').fill(typed);
  await title.getByRole('button', { name: '縮到 16 字' }).click();
  await expect(title).toContainText('正在縮短');
  expect(JSON.stringify(upstream.seen.at(-1)?.body)).toContain(typed);
  await summary.getByRole('textbox').pressSequentially('一边等一边写的描述。', { delay: 250 });
  await expect(title.getByRole('textbox')).toHaveValue('标题写得太长了');
  await expect(summary.getByRole('textbox')).toHaveValue('一边等一边写的描述。');
  await expect
    .poll(async () => {
      const v = await c.variants.get(work.id, 'wechat_channels');
      return [v.title, v.summary];
    })
    .toEqual(['标题写得太长了', '一边等一边写的描述。']);
  await expect(page.getByRole('button', { name: '保留我的' })).toHaveCount(0);
});

test('v2 AI 沒寫成的欄位：就地重試；服務不接受就停下；正文改過先停（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const work = await c.works.create({ title: '阳台种番茄', markdown: BODY, source: 'mac-app' });
  await openAdapt(page, '阳台种番茄', /抖音/);
  const summary = field(page, '描述');
  const banner = stage(page).locator('.fill-banner');

  await test.step('失敗：說原因、原來的內容沒動、重試', async () => {
    upstream.script('anthropic', fail('anthropic', 400, 'bad'));
    await summary.getByRole('button', { name: 'AI 填充' }).click();
    await expect(summary.getByRole('alert')).toContainText('原來的內容沒動');
    // The service asks a busy provider again by itself first; this one stays busy.
    const busy = fail('anthropic', 429, 'slow down');
    upstream.script('anthropic', busy, busy, busy);
    await summary.getByRole('button', { name: '重試' }).click();
    await expect(banner).toContainText('Claude 暫時不接受請求');
  });

  await test.step('正文在填寫中改過：不寫舊的，照新的正文填', async () => {
    upstream.script('anthropic', {
      ...json({ douyin: { summary: '照旧内容写的。' } }),
      delayMs: 2000,
    });
    await banner.getByRole('button', { name: '繼續填' }).click();
    await expect(summary).toContainText('正在寫');
    await c.works.patch(work.id, {
      base_revision: (await c.works.get(work.id)).current_revision_id,
      markdown: `${BODY}六月底收了第一批。`,
    });
    await expect(banner).toContainText('正文剛改過');
    expect((await c.variants.get(work.id, 'douyin')).summary).toBeNull();
    upstream.script('anthropic', json({ douyin: { summary: '六月底的第一批番茄。' } }));
    await banner.getByRole('button', { name: '照新的正文填' }).click();
    await expect(summary.getByRole('textbox')).toHaveValue('六月底的第一批番茄。');
    await expect(banner).toHaveCount(0);
  });
});

test('v2 沒分析過的視頻：先看視頻要另外勾選才上傳；只照標題寫不上傳（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(180_000);
  const { page, backend, upstream, geminiVideo } = desktop;
  const c = backend.client;
  await agree(desktop);
  await c.ai.setKey('gemini', 'AIzaFakeFillSpecKey0123456789');
  const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'tomato.webm' })).asset;
  backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);
  const work = await c.works.create({ title: '阳台番茄收获记', type: 'video', tags: ['番茄'] });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    video_asset_id: clip.id,
  });
  await openAdapt(page, '阳台番茄收获记', /抖音/);

  await test.step('上傳同意預設不勾，沒勾不能開始', async () => {
    await page.keyboard.press('Alt+Meta+KeyE');
    await expect(plan(page).getByRole('radio', { name: /先看視頻再填/ })).toBeChecked();
    const yes = plan(page).getByRole('checkbox', { name: /我了解視頻會上傳到/ });
    await expect(yes).not.toBeChecked();
    await expect(plan(page).getByRole('button', { name: /^上傳並填/ })).toBeDisabled();
  });

  await test.step('只照標題和標籤寫：不上傳，封面留給自己選', async () => {
    await plan(page)
      .getByRole('radio', { name: /只照標題和標籤寫/ })
      .click();
    await expect(plan(page).getByRole('checkbox', { name: /我了解視頻會上傳到/ })).toHaveCount(0);
    await expect(plan(page).getByRole('checkbox', { name: /^封面/ })).not.toBeChecked();
    upstream.script('anthropic', json({ douyin: { summary: '阳台上的番茄。' } }));
    await plan(page).getByRole('button', { name: '開始填 1 項' }).click();
    await expect(field(page, '描述').getByRole('textbox')).toHaveValue('阳台上的番茄。');
    await expect(stage(page)).toContainText('AI 填好 1 項');
    expect(backend.ai.providerStatus('gemini').ready).toBe(false);
    expect((await c.ai.jobs({ work_id: work.id })).items.map((j) => j.task?.type)).not.toContain(
      'video_understanding',
    );
  });

  await test.step('視頻沒看完：說清楚是看視頻失敗；再試要重新勾選同意，不會自己再上傳', async () => {
    geminiVideo.generateReplies.push({ status: 400, body: 'bad' });
    await tab(page, /視頻號/).click();
    await page.keyboard.press('Alt+Meta+KeyE');
    const yes = plan(page).getByRole('checkbox', { name: /我了解視頻會上傳到/ });
    await yes.check();
    await plan(page)
      .getByRole('button', { name: /^上傳並填/ })
      .click();
    const banner = stage(page).locator('.fill-banner');
    await expect(banner).toContainText('這支視頻沒有看完', { timeout: 30_000 });
    expect((await c.variants.get(work.id, 'wechat_channels')).summary).toBeNull();
    await banner.getByRole('button', { name: '重試' }).click();
    await expect(yes).not.toBeChecked();
    await page.keyboard.press('Escape');
  });

  await test.step('視頻號：勾選後先分析再填，封面是看得到的畫面', async () => {
    geminiVideo.generateReplies.push({
      body: videoResult({
        summary: '阳台番茄从播种到收获。',
        title_suggestions: ['阳台番茄收获记'],
        description_suggestions: ['六月底收到第一批红番茄。'],
        key_moments: [],
        cover_suggestions: [{ time_seconds: 1, reason: '红果占满画面。' }],
      }),
    });
    upstream.script('anthropic', json({ wechat_channels: { summary: '六月底的红番茄。' } }));
    await tab(page, /視頻號/).click();
    await page.keyboard.press('Alt+Meta+KeyE');
    await plan(page)
      .getByRole('checkbox', { name: /我了解視頻會上傳到/ })
      .check();
    await plan(page)
      .getByRole('button', { name: /^上傳並填/ })
      .click();
    await expect(field(page, '描述').getByRole('textbox')).toHaveValue('六月底的红番茄。', {
      timeout: 60_000,
    });
    await expect(field(page, '封面').locator('.pd-cover__frame img')).toBeVisible();
    await showSideTab(page, 'AI');
    await expect(pane(page).locator('.vs-frame').first()).toContainText('目前的封面');
  });
});

test('v2 貼圖在小紅書：AI 把描述寫進原稿，撤銷回到沒有描述（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const images: string[] = [];
  for (const color of ['#B5442E', '#2E7A3C'])
    images.push(
      (await c.assets.upload({ data: await pngBytes(600, 800, color), filename: `${color}.png` }))
        .asset.id,
    );
  const work = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, { base_revision: work.current_revision_id, images });
  await openAdapt(page, '阳台收成', /小紅書/);
  upstream.script(
    'anthropic',
    json({
      work: { description: '六月底的第一批番茄。' },
      xiaohongshu: { tags: ['番茄', '阳台'] },
    }),
  );
  await page.keyboard.press('Alt+Meta+KeyE');
  await expect(plan(page)).toContainText('看 2 張圖');
  await plan(page).getByRole('button', { name: '開始填 2 項' }).click();
  const box = field(page, '描述');
  await expect(box.getByRole('textbox')).toHaveValue('六月底的第一批番茄。');
  await expect(field(page, '標籤')).toContainText('#番茄');
  expect((await c.works.get(work.id)).markdown).toContain('六月底的第一批番茄。');
  await box.getByRole('button', { name: '撤銷' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('');
  expect((await c.works.get(work.id)).markdown).not.toContain('第一批番茄');
});

test('v2 貼圖的共用描述超限：沒勾就一字不動，勾了才縮；先說會改原稿（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const picture = (
    await c.assets.upload({ data: await pngBytes(600, 800, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const long = Array.from({ length: 30 }, (_, i) => `${i + 1}. 🍅 ${'番茄'.repeat(18)}`).join('\n');
  const work = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    description: long,
    images: [picture.id],
  });
  const before = (await c.works.get(work.id)).markdown;
  await openAdapt(page, '阳台收成', /小紅書/);
  const box = field(page, '描述');
  await expect(box).toContainText('會改原稿，各平台共用');
  await expect(box.getByRole('button', { name: '縮到 1,000 字' })).toBeVisible();
  const shared = plan(page).getByRole('checkbox', { name: /^描述.*會改原稿，各平台共用/ });

  await test.step('全部平台：預設不勾；填完其他欄位，原稿逐字不變', async () => {
    await page.keyboard.press('Alt+Meta+KeyE');
    await plan(page).getByRole('radio', { name: '全部平台' }).click();
    await expect(shared).not.toBeChecked();
    for (const other of await plan(page).getByRole('checkbox', { checked: true }).all())
      await expect(other).not.toHaveAccessibleName(/會改原稿/);
    await plan(page).getByRole('radio', { name: '小紅書' }).click();
    upstream.script('anthropic', json({ xiaohongshu: { tags: ['番茄'] } }));
    await plan(page)
      .getByRole('button', { name: /^開始填/ })
      .click();
    await expect(field(page, '標籤')).toContainText('#番茄');
    expect((await c.works.get(work.id)).markdown).toBe(before);
  });

  await test.step('發布：一鍵修不含它，那一列先說會改原稿', async () => {
    await page.keyboard.press('Alt+Meta+Digit3');
    const chip = pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' });
    await expect(chip).toHaveText('還差 1 項');
    await chip.click();
    const list = pane(page).locator('.side').getByRole('region', { name: '發布檢查' });
    await expect(list.locator('[data-item="summary"]')).toContainText('會改原稿，各平台共用');
    await expect(list.locator('[data-item="summary"]')).toContainText(/超出 \d+ 字/);
    await expect(list).not.toContainText('項建議');
    // Nothing to fix at once here: only the other platforms are offered.
    await list.getByRole('button', { name: 'AI 修其他平台' }).click();
    await expect(shared).not.toBeChecked();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+Meta+Digit2');
  });

  await test.step('自己勾了才縮短；AI 把分段接成一行就不寫，只能再試一次', async () => {
    await page.keyboard.press('Alt+Meta+KeyE');
    await shared.click();
    const flat = json({ work: { description: '六月底的第一批番茄。' } });
    upstream.script('anthropic', flat, flat, flat);
    await plan(page).getByRole('button', { name: '開始填 1 項' }).click();
    await expect(box).toContainText('AI 把分段接成了一行，沒有寫入。可以再試一次，或自己刪減。');
    await expect(box.getByRole('button', { name: '用這句' })).toHaveCount(0);
    await expect(box).toContainText('會改原稿，各平台共用');
    expect((await c.works.get(work.id)).markdown).toBe(before);
    // Every item is still there, each one shorter: an answer that drops some is not written.
    const short = long.replaceAll('番茄'.repeat(18), '番茄'.repeat(13));
    upstream.script('anthropic', json({ work: { description: short } }));
    await box.getByRole('button', { name: '再試一次' }).click();
    await expect(box.getByRole('textbox')).toHaveValue(short);
    await expect(box).toContainText('寫進原稿，各平台共用');
  });
});

test('v2 貼圖描述的改寫弄丟連結就不寫，說少了哪個，只能再試一次（QC-268）', async ({ desktop }) => {
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const work = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  const text = '六月底的第一批番茄，做法见 https://example.com/tomato 。';
  await c.works.patch(work.id, { base_revision: work.current_revision_id, description: text });
  const before = (await c.works.get(work.id)).markdown;
  await openAdapt(page, '阳台收成', /小紅書/);
  const box = field(page, '描述');
  const lost = json({ work: { description: '六月底的第一批番茄。' } });
  upstream.script('anthropic', lost, lost, lost);
  await box.getByRole('button', { name: '優化描述' }).click();
  await expect(box).toContainText('少了連結：https://example.com/tomato');
  await expect(box).toContainText('沒有寫入');
  await expect(box.getByRole('button', { name: '再試一次' })).toBeVisible();
  await expect(box.getByRole('button', { name: '用這句' })).toHaveCount(0);
  expect((await c.works.get(work.id)).markdown).toBe(before);
});

test('v2 填寫中重新打開：接上同一次進度；斷線時 AI 停用，手填照常（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const work = await c.works.create({ title: '阳台种番茄', markdown: BODY, source: 'mac-app' });
  await openAdapt(page, '阳台种番茄', /抖音/);
  const summary = field(page, '描述');

  await test.step('重新載入後仍在填寫，完成後寫進欄位，只送出一次', async () => {
    const before = upstream.for('anthropic').length;
    upstream.script('anthropic', {
      ...json({ douyin: { summary: '四棵番茄的夏天。' } }),
      delayMs: 6000,
    });
    await summary.getByRole('button', { name: 'AI 填充' }).click();
    await expect(summary).toContainText('正在寫');
    await page.reload();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await tab(page, /抖音/).click();
    await expect(summary).toContainText('正在寫');
    await expect(tab(page, /抖音/)).toContainText('填寫中');
    await expect(summary.getByRole('textbox')).toHaveValue('四棵番茄的夏天。', {
      timeout: 15_000,
    });
    expect(upstream.for('anthropic')).toHaveLength(before + 1);
    expect((await c.ai.jobs({ work_id: work.id })).items).toHaveLength(1);
  });

  await test.step('服務連不上：說明、AI 按鈕停用，欄位仍能打字', async () => {
    const { server } = backend.app;
    await new Promise<void>((done) => {
      server.close(() => {
        done();
      });
      server.closeAllConnections();
    });
    await expect(stage(page)).toContainText('AI 先暫停', { timeout: 30_000 });
    await expect(summary.getByRole('button', { name: '優化描述' })).toBeDisabled();
    await summary.getByRole('textbox').fill('手填的描述');
    await expect(summary.getByRole('textbox')).toHaveValue('手填的描述');
  });
});

test('v2 視頻的 AI 分頁也能對話：一次填點名的幾欄，列出寫了什麼，全部撤銷（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'tomato.webm' })).asset;
  const work = await c.works.create({
    title: '阳台番茄收获记',
    type: 'video',
    markdown: BODY,
    source: 'mac-app',
  });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    video_asset_id: clip.id,
  });
  await openAdapt(page, '阳台番茄收获记', /抖音/);
  await showSideTab(page, 'AI');
  const panel = page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
  await expect(panel.getByRole('complementary', { name: 'AI 理解' })).toBeVisible();

  await test.step('先讓描述填一次失敗：對話填好後，失敗的說明要跟著消失', async () => {
    upstream.script('anthropic', fail('anthropic', 400, 'bad'));
    await field(page, '描述').getByRole('button', { name: 'AI 填充' }).click();
    await expect(field(page, '描述').getByRole('button', { name: '重試' })).toBeVisible();
  });

  await test.step('說到哪幾欄就填哪幾欄，兩個平台各自的內容都列出來', async () => {
    upstream.script(
      'anthropic',
      // The words alone may not settle it: the model is asked first.
      json({ change_now: 'yes' }),
      streamed('anthropic', {
        chunks: [],
        tool: {
          targets: [
            { platform: 'douyin', fields: ['summary', 'tags'] },
            { platform: 'wechat_channels', fields: ['summary', 'tags'] },
          ],
          work_fields: [],
          only_empty: false,
          title_only: false,
        },
        toolName: 'fill_platforms',
      }),
      json({
        douyin: { summary: '四棵番茄的夏天。', tags: ['番茄', '阳台'] },
        wechat_channels: { summary: '六月底的第一批红果。', tags: ['种菜'] },
      }),
    );
    const input = panel.getByRole('textbox', { name: '交代這篇作品' });
    await input.fill('抖音和視頻號的描述、標籤一次填好');
    await input.press('Enter');
    const card = panel.locator('.yj-card[data-result="extract"]');
    await expect(card).toContainText('已填好抖音、視頻號');
    await expect(card).toContainText('四棵番茄的夏天。');
    await expect(card).toContainText('六月底的第一批红果。');
    await expect(card).toContainText('#番茄 #阳台');
    await expect(field(page, '描述').getByRole('textbox')).toHaveValue('四棵番茄的夏天。');
    await expect(field(page, '描述')).toContainText('AI 填入');
    await expect(field(page, '描述').getByRole('button', { name: '重試' })).toHaveCount(0);
  });

  await test.step('欄位選單的「告訴 AI 怎麼改…」到對話，對象就是那一欄', async () => {
    await field(page, '描述').getByRole('button', { name: /其他/ }).click();
    await page.getByRole('menuitem', { name: '告訴 AI 怎麼改…' }).click();
    await expect(panel.locator('.yj-tchip')).toContainText('描述');
  });

  await test.step('全部撤銷：兩個平台一起退回', async () => {
    await panel
      .locator('.yj-card[data-result="extract"]')
      .getByRole('button', { name: '全部撤銷' })
      .click();
    for (const p of ['douyin', 'wechat_channels'] as const)
      await expect.poll(async () => (await c.variants.get(work.id, p)).summary).toBeNull();
    await expect(field(page, '描述').getByRole('textbox')).toHaveValue('');
  });
});
