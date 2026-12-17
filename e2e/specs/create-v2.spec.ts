import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok } from '../../services/mac-server/test/fake-ai.js';
import { videoResult } from '../../services/mac-server/test/fake-gemini-video.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268 (PT-20261216-001): AI in 創作, against local fakes (no request leaves the machine;
 * CREATORHUB_HOME is temporary):
 * - an empty article: notes, a length and the cost, and nothing sent before the notice;
 * - 接著往下寫, the toolbar's menu and 配一張圖, each undone only while the text is as AI left it;
 * - 貼圖 and 視頻: the work's own title and description with the same buttons as 適配, pictures
 *   from words, and a cover from the video's analysis;
 * - the platforms being filled are still said, and stopped, from 創作.
 */

const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));
const BODY = '今年春天，我在六平米的阳台上种了四棵番茄。\n\n光照比肥料重要，搭架要趁早。\n';
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const note = (page: Page): Locator => pane(page).locator('.cr-note');
const first = (page: Page): Locator => page.getByRole('dialog', { name: '第一次用 Claude' });
const place = (page: Page, slot: string): Locator => pane(page).locator(`.own-place--${slot}`);
const modeBar = (page: Page): Locator => pane(page).locator('.v2-modebar');

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

/** WCAG contrast of an element's text on its own (opaque) background. */
async function textContrast(page: Page, selector: string): Promise<number> {
  const colors = await page.evaluate<string[]>(
    `(() => { const s = getComputedStyle(document.querySelector('${selector}')); return [s.color, s.backgroundColor]; })()`,
  );
  const [a = 0, b = 0] = colors.map((css) => {
    const [r = 0, g = 0, bl = 0] = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  });
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC268_SHOTS'];
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function agree({ backend }: Desktop): Promise<void> {
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
}

async function drawWith({ backend, upstream }: Desktop): Promise<void> {
  const c = backend.client;
  const relay = await c.ai.setKey(
    'new-api',
    'sk-relay-fake-0123456789',
    'https://relay.invalid/v1',
  );
  await c.ai.consent('new-api', relay.notice.version, relay.notice.credential_id ?? '');
  upstream.modelsReply = { body: { data: [{ id: 'gpt-image-1' }] } };
  const data = [{ b64_json: (await pngBytes(300, 400, '#B5442E')).toString('base64') }];
  upstream.imageReplies.push({ body: { created: 1, data } });
}

async function open(page: Page, title: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', 'create');
}

const aiMenu = async (page: Page, item: string): Promise<void> => {
  await pane(page).getByRole('button', { name: '用 AI 寫這篇' }).click();
  await page
    .getByRole('menu', { name: '用 AI 寫這篇' })
    .getByRole('menuitem', { name: item })
    .click();
};

test('v2 空白文章起草：補充說明、長度與費用，同意前不送；標出待補充，撤銷與換一版（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  const work = await c.works.create({ title: '周末腌一坛泡菜', markdown: '', source: 'mac-app' });
  await open(page, '周末腌一坛泡菜');
  const start = pane(page).getByRole('group', { name: '想寫什麼？' });

  await test.step('寫補充、選長度；第一次先說明，取消就什麼都沒送', async () => {
    await start.getByRole('textbox', { name: '補充說明' }).fill('写给第一次做的人。写上坛子容量。');
    await start.getByRole('radio', { name: '短' }).click();
    await expect(start).toContainText('約 300 字');
    await start.getByRole('button', { name: '用 AI 起草' }).click();
    await expect(first(page)).toContainText('標題和補充說明');
    await first(page).getByRole('button', { name: '取消' }).click();
    expect(upstream.for('anthropic')).toHaveLength(0);
  });

  await test.step('同意後寫進正文，數出待補充的地方', async () => {
    // Far from the 300 characters asked for: the server asks once more, then writes what it got.
    const short = ok('anthropic', '周六去菜市场。\n\n【待补充：坛子容量】');
    upstream.script('anthropic', short, short);
    await start.getByRole('button', { name: '用 AI 起草' }).click();
    await first(page)
      .getByRole('button', { name: /^同意並/ })
      .click();
    await expect(content(page)).toContainText('周六去菜市场');
    await expect(note(page)).toContainText('發布前請核對事實 · 還有 1 處【待補充】要你補');
    // Far from the length chosen: it says why, where the count is.
    await expect(note(page)).toContainText(
      /AI 起草了 \d+ 字 · 資料較少，所以比所選長度短；撤銷後補充資料，可以重新起草 · 發布前請核對事實/,
    );
    await shot(page, 'draft-check-facts');
    // At its narrowest, beside the side panel: the words wrap, and the buttons stay whole.
    const oneLine = (await note(page).boundingBox())?.height ?? 0;
    await page.setViewportSize({ width: 1024, height: 800 });
    await showSideTab(page, 'AI');
    await settle(page);
    for (const text of [
      '資料較少，所以比所選長度短',
      '發布前請核對事實',
      '還有 1 處【待補充】要你補',
    ])
      await expect(note(page)).toContainText(text);
    expect((await note(page).boundingBox())?.height ?? 0).toBeGreaterThan(oneLine);
    // `trial` clicks nothing, but fails when the button is covered or cut off.
    for (const name of ['撤銷', '換一版'])
      await note(page).getByRole('button', { name }).click({ trial: true });
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'draft-check-facts-narrow');
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(JSON.stringify(upstream.for('anthropic').at(-1))).toContain('写给第一次做的人');
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
  });

  await test.step('換一版：整篇換掉；撤銷：回到空白', async () => {
    const other = ok('anthropic', '周日在家腌泡菜。');
    upstream.script('anthropic', other, other);
    await note(page).getByRole('button', { name: '換一版' }).click();
    await expect(content(page)).toContainText('周日在家腌泡菜');
    await expect(content(page)).not.toContainText('周六去菜市场');
    await note(page).getByRole('button', { name: '撤銷' }).click();
    await expect(start).toBeVisible();
    await expect.poll(async () => (await c.works.get(work.id)).markdown.trim()).toBe('');
  });

  await test.step('寫到所選長度：提示和原來一樣，不提偏短', async () => {
    // 300 characters were chosen; each line says something of its own.
    const full = Array.from(
      { length: 12 },
      (_, i) => `第${String(i + 1)}步，把泡菜坛子里的白菜压紧，再倒进凉开水，记下当天的日期。`,
    ).join('\n\n');
    upstream.script('anthropic', ok('anthropic', full));
    await start.getByRole('button', { name: '用 AI 起草' }).click();
    await expect(note(page)).toContainText(/AI 起草了 \d+ 字 · 發布前請核對事實/);
    await expect(note(page)).not.toContainText('資料較少');
    await note(page).getByRole('button', { name: '撤銷' }).click();
    await expect(start).toBeVisible();
    await expect.poll(async () => (await c.works.get(work.id)).markdown.trim()).toBe('');
  });

  await test.step('草稿自己編了連結：不寫進正文，說多了哪個，草稿留著', async () => {
    const made = ok('anthropic', '做法见 https://example.com/jar 。');
    upstream.script('anthropic', made, made);
    await start.getByRole('button', { name: '用 AI 起草' }).click();
    const kept = pane(page).locator('.v2-draft-kept');
    await expect(kept).toContainText('多了連結：https://example.com/jar');
    await expect(kept).toContainText('沒有寫進正文');
    await expect(kept.getByRole('button', { name: '另存為新作品' })).toBeVisible();
    expect((await c.works.get(work.id)).markdown.trim()).toBe('');
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'draft-link');
    await kept.getByRole('button').last().click();
    await expect(kept).toHaveCount(0);
  });

  await test.step('偏短的草稿自己又改過：不能撤銷了，只說原因', async () => {
    const brief = ok('anthropic', '周六去菜市场买白菜。');
    upstream.script('anthropic', brief, brief);
    await start.getByRole('button', { name: '用 AI 起草' }).click();
    await expect(note(page)).toContainText('撤銷後補充資料');
    await content(page).locator('p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type('我补一句。');
    await expect(note(page)).toContainText('資料較少，所以比所選長度短 · 發布前請核對事實');
    await page.keyboard.press('Meta+a');
    await page.keyboard.press('Backspace');
    await expect.poll(async () => (await c.works.get(work.id)).markdown.trim()).toBe('');
    await expect(start).toBeVisible();
  });

  await test.step('停止：什麼都沒寫進去', async () => {
    upstream.script('anthropic', { ...ok('anthropic', '太晚了。'), delayMs: 5000 });
    await start.getByRole('button', { name: '用 AI 起草' }).click();
    await pane(page).getByRole('toolbar').getByRole('button', { name: '停止' }).click();
    await expect(note(page)).toContainText('已停止，什麼都沒寫進去');
    await expect(start.getByRole('button', { name: '用 AI 起草' })).toBeEnabled();
    expect((await c.works.get(work.id)).markdown.trim()).toBe('');
  });
});

test('v2 文章的 AI：接著往下寫、潤色、優化標題、配一張圖；改過就不撤銷，失敗不動原文（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  await drawWith(desktop);
  const work = await c.works.create({ title: '阳台种番茄', markdown: BODY, source: 'mac-app' });
  await open(page, '阳台种番茄');

  await test.step('接著往下寫：加在最後，撤銷只拿掉新寫的', async () => {
    upstream.script('anthropic', ok('anthropic', '浇水最好在清晨。'));
    await pane(page).locator('.cr-more').getByRole('button', { name: '接著往下寫' }).click();
    await expect(content(page)).toContainText('浇水最好在清晨');
    await expect(content(page)).toContainText('光照比肥料重要');
    await expect(note(page)).toContainText(/AI 接著寫了 \d+ 字 · 發布前請核對事實/);
    await note(page).getByRole('button', { name: '撤銷' }).click();
    await expect(content(page)).not.toContainText('浇水最好在清晨');
    await expect(content(page)).toContainText('光照比肥料重要');
  });

  await test.step('之後自己又寫了：撤銷說明原因，不動文字', async () => {
    upstream.script('anthropic', ok('anthropic', '浇水最好在清晨。'));
    await aiMenu(page, '接著往下寫');
    await expect(note(page)).toContainText('AI 接著寫了');
    await content(page).locator('p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type('我补一句。');
    await note(page).getByRole('button', { name: '撤銷' }).click();
    await expect(page.getByText('這之後你又改過，所以沒有撤銷')).toBeVisible();
    await expect(content(page)).toContainText('我补一句');
    await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('我补一句');
  });

  await test.step('接著寫多了連結：先說明、原稿不動，自己按採用才寫', async () => {
    const before = (await c.works.get(work.id)).markdown;
    const made = ok('anthropic', '更多做法见 https://example.com/pot 。');
    upstream.script('anthropic', made, made);
    await aiMenu(page, '接著往下寫');
    await expect(note(page)).toContainText('多了連結：https://example.com/pot');
    await expect(note(page)).toContainText('原稿沒有變動');
    expect((await c.works.get(work.id)).markdown).toBe(before);
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'go-on-link');
    await note(page).getByRole('button', { name: '採用' }).click();
    await expect(note(page)).toContainText('AI 接著寫了');
    const after = (await c.works.get(work.id)).markdown;
    expect(after.startsWith(before.trimEnd())).toBe(true);
    expect(after).toContain('https://example.com/pot');
    await note(page).getByRole('button', { name: '撤銷' }).click();
    await expect.poll(async () => (await c.works.get(work.id)).markdown).toBe(before);
  });

  await test.step('失敗：原文不動，說原因，可以重試', async () => {
    const before = (await c.works.get(work.id)).markdown;
    upstream.script('anthropic', fail('anthropic', 400, 'bad request'));
    await aiMenu(page, '接著往下寫');
    await expect(note(page)).toHaveAttribute('data-tone', 'bad');
    await expect(note(page)).toContainText('什麼都沒寫進去');
    await expect(note(page).getByRole('button', { name: '重試' })).toBeVisible();
    expect((await c.works.get(work.id)).markdown).toBe(before);
    await note(page).getByRole('button', { name: '關閉' }).click();
    await expect(note(page)).toHaveCount(0);
  });

  await test.step('優化標題：和適配同一組按鈕，寫進作品標題，可撤銷', async () => {
    upstream.script('anthropic', json({ work: { title: '六平米阳台的番茄' } }));
    await place(page, 'title').getByRole('button', { name: '優化標題' }).click();
    const title = pane(page).getByRole('textbox', { name: '標題', exact: true });
    await expect(title).toHaveValue('六平米阳台的番茄');
    await place(page, 'title').getByRole('button', { name: '撤銷' }).click();
    await expect(title).toHaveValue('阳台种番茄');
  });

  await test.step('配一張圖：先看到送去哪、多少錢，畫好放進正文並存進素材', async () => {
    await aiMenu(page, '配一張圖…');
    const dialog = page.getByRole('dialog', { name: '配一張圖' });
    await expect(dialog).toContainText('放在游標那段後面');
    await expect(dialog.getByRole('button', { name: '開始畫' })).toBeDisabled();
    await dialog.getByRole('textbox', { name: '畫什麼' }).fill('窗台上的番茄');
    await expect(dialog).toContainText('gpt-image-1');
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await dialog.getByRole('button', { name: '開始畫' }).click();
    await expect(note(page)).toContainText('已配好一張圖');
    await expect
      .poll(async () => (await c.works.get(work.id)).markdown)
      .toMatch(/!\[[^\]]*\]\(assets\/ai-image-[^)]+\)/);
    expect(upstream.imageRequests).toHaveLength(1);
  });
});

test('v2 創作時各平台還在填：階段列說填到哪、可以停止（QC-268）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  const work = await c.works.create({ title: '阳台种番茄', markdown: BODY, source: 'mac-app' });
  await open(page, '阳台种番茄');
  await aiMenu(page, '填各平台的標題和描述…');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  upstream.script('anthropic', {
    ...json({ xiaohongshu: { tags: ['番茄'] } }),
    delayMs: 8000,
  });
  await page
    .getByRole('dialog', { name: 'AI 補齊' })
    .getByRole('button', { name: /^開始填/ })
    .click();
  await page.keyboard.press('Alt+Meta+Digit1');
  await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  await expect(modeBar(page)).toContainText(/正在填.+ · 第 \d+ 項，共 \d+ 項/);
  await settle(page);
  expect(await checkLayout(page)).toEqual([]);
  await modeBar(page).getByRole('button', { name: '停止' }).click();
  await expect(modeBar(page)).not.toContainText('正在填');
  expect((await c.variants.get(work.id, 'xiaohongshu')).tags).toEqual([]);
});

test('v2 貼圖創作：文案一次補齊、各平台字數、AI 生成圖片加在最後（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await agree(desktop);
  await drawWith(desktop);
  const image = await c.assets.upload({
    data: await pngBytes(600, 800, '#2E7A3C'),
    filename: 'a.png',
  });
  const work = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    images: [image.asset.id],
  });
  await open(page, '阳台收成');
  const description = pane(page).getByRole('textbox', { name: '描述' });

  await test.step('還差描述：AI 補齊只填缺的，標題不動，可撤銷', async () => {
    await expect(place(page, 'head')).toContainText('還差 1 項：描述');
    upstream.script('anthropic', json({ work: { description: '六月底的第一批番茄。' } }));
    await place(page, 'head').getByRole('button', { name: 'AI 補齊 1 項' }).click();
    const plan = page.getByRole('dialog', { name: 'AI 補齊' });
    await expect(plan.getByRole('checkbox', { name: /^標題/ })).not.toBeChecked();
    await plan.getByRole('button', { name: /^開始填 1 項/ }).click();
    await expect(description).toHaveValue('六月底的第一批番茄。');
    await expect(pane(page).getByRole('button', { name: '公眾號 10/120' })).toBeVisible();
    expect((await c.works.get(work.id)).title).toBe('阳台收成');
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await place(page, 'description').getByRole('button', { name: '撤銷' }).click();
    await expect(description).toHaveValue('');
  });

  await test.step('AI 生成…：畫好加在最後一張後面', async () => {
    await pane(page).getByRole('button', { name: 'AI 生成…' }).click();
    const dialog = page.getByRole('dialog', { name: 'AI 生成圖片' });
    await dialog.getByRole('textbox', { name: '畫什麼' }).fill('一篮番茄');
    await dialog.getByRole('button', { name: '開始畫' }).click();
    await expect
      .poll(async () => (await c.works.get(work.id)).media?.images.map((i) => i.asset_id))
      .toHaveLength(2);
    expect((await c.works.get(work.id)).media?.images[0]?.asset_id).toBe(image.asset.id);
  });

  await test.step('「封面」標籤：深色、淺色都看得清楚', async () => {
    await expect(pane(page).locator('.post__badge')).toHaveText('封面');
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect.poll(() => textContrast(page, '.post__badge')).toBeGreaterThanOrEqual(4.5);
      await shot(page, `cover-badge-${colorScheme}`);
    }
  });

  await test.step('側欄的對話是同一個，目標是標題和描述', async () => {
    await showSideTab(page, 'AI');
    await expect(page.getByRole('button', { name: /^本輪目標/ })).toContainText('標題和描述');
  });
});

test('v2 視頻創作：沒分析過就說先分析；分析後挑一格、換一格當封面（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, backend, geminiVideo } = desktop;
  const c = backend.client;
  await agree(desktop);
  await c.ai.setKey('gemini', 'AIzaFakeQc268CreateE2eKey01234567');
  const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'balcony.webm' }))
    .asset;
  backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);
  const work = await c.works.create({ title: '阳台早晨', type: 'video', source: 'mac-app' });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    video_asset_id: clip.id,
  });
  geminiVideo.generateReplies.push({
    body: videoResult({
      cover_suggestions: [
        { time_seconds: 2, reason: '番茄特寫' },
        { time_seconds: 5, reason: '全景' },
      ],
    }),
  });
  const cover = async () => {
    const now = (await c.works.get(work.id)).media?.cover;
    return now?.kind === 'image' ? now.item.asset_id : null;
  };
  await open(page, '阳台早晨');
  await expect(pane(page).locator('video.vw__video')).toBeVisible();

  await test.step('沒分析過：說明先分析，封面沒變', async () => {
    await pane(page).getByRole('button', { name: 'AI 挑一格' }).click();
    await expect(page.getByText('AI 還沒看過這支視頻')).toBeVisible();
    expect(await cover()).toBeNull();
  });

  await test.step('分析後挑一格，再換一格', async () => {
    const side = pane(page).getByRole('complementary', { name: 'AI 理解' });
    await side.getByRole('button', { name: '分析視頻' }).click();
    const dialog = page.getByRole('dialog', { name: /Google/ });
    await dialog.getByRole('checkbox', { name: /我了解視頻會上傳到/ }).check();
    await dialog.getByRole('button', { name: /同意並上傳|上傳並分析/ }).click();
    await expect(side.getByRole('heading', { name: '標題建議' })).toBeVisible();
    await pane(page).getByRole('button', { name: 'AI 挑一格' }).click();
    await expect.poll(cover).not.toBeNull();
    const before = await cover();
    await pane(page).getByRole('button', { name: '換一格' }).click();
    await expect.poll(cover).not.toBe(before);
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
  });
});
