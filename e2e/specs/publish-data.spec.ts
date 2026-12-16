import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showStage } from '../fixtures/side.js';

/*
 * QC-138 發布資料 (PT-20261129-003), against a fake Claude and a fake New API
 * relay (no request leaves the machine; CREATORHUB_HOME is temporary):
 * - the first screen of the preview is cards, not a phone; the platform tabs
 *   say how complete each platform is;
 * - 「AI 從正文提取」 asks once what it sends, then fills title, 摘要, tags
 *   and the cover field by field; each says 「AI 填入 · 撤銷」, one can be
 *   undone and redone, the run can be undone at once;
 * - a field the person changed is left alone (faint suggestions instead);
 * - 套用到其他平台 fits the value to each platform, leaves out what does not
 *   fit, and each platform can be undone;
 * - the cover's crop box moves with the keyboard and is stored, 公眾號 with
 *   its own 1:1 box;
 * - a failed field is retried in place; no AI service and an empty text say
 *   why the button is off.
 * QC138_SHOTS=<dir> saves screenshots.
 */

const TITLE = '一人写作的周末流程：从选题到发布';
const CLIP = fileURLToPath(new URL('../fixtures/media/portrait-8s.webm', import.meta.url));
const PARAS = [
  '写了两年公众号，我最大的体会是：流程比灵感可靠。这篇把我每个周末的写作步骤整理出来。',
  '周五晚上翻一遍这周收藏的文章和笔记，挑出一个让我有话想说的题目。',
  '初稿用 Markdown 编辑器，排版一键复制，前后只要五分钟。',
];

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC138_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc138-${name}.png`) });
}

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const split = (page: Page): Locator => pane(page).locator('#preview-panel');
/** These specs stay in the shell they start in: QC_SHELL=v2 is the v2 lane (QC-161). */
const V2 = process.env['QC_SHELL'] === 'v2';
/** v1: the preview's 發布資料 tab; v2: 適配's fields in the stage (QC-161 M4). */
const panel = (page: Page): Locator =>
  V2 ? pane(page).locator('.v2-stage') : split(page).getByRole('region', { name: '發布資料' });
const card = (page: Page, name: string): Locator =>
  panel(page).getByRole('region', { name, exact: true });
const tabs = (page: Page): Locator =>
  (V2 ? pane(page).locator('.v2-platbar') : split(page)).getByRole('tablist', { name: '平台' });
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));

/** 「AI 從正文提取」 (v1, in the preview); v2 has 「AI 補齊」 (QC-268). */
const extractButton = (page: Page): Locator =>
  V2
    ? pane(page).getByRole('button', { name: /^AI 補齊/ })
    : split(page).getByRole('button', { name: 'AI 從正文提取' });
/** The first-use note before anything goes out, and its button. */
const INTRO = V2
  ? { name: 'AI 補齊', agree: '同意並填入' }
  : { name: '第一次用 AI 從正文提取', agree: '同意並提取' };

/** Where the title comes from: v1's radios, v2's 標題來源 menu (QC-161 M4). */
async function expectTitleSource(page: Page, source: '跟隨原稿' | '自訂'): Promise<void> {
  if (V2) {
    // QC-215: the source choice is in the field tools strip, for the field in focus.
    await card(page, '標題').getByRole('textbox', { name: '標題' }).focus();
    await expect(
      page
        .getByRole('toolbar', { name: '平台欄位工具' })
        .getByRole('combobox', { name: '標題來源' }),
    ).toContainText(source);
  } else
    await expect(card(page, '標題').getByRole('radio', { name: source })).toHaveAttribute(
      'aria-checked',
      'true',
    );
}

/**
 * Steps of v1's 發布資料 flow that v2 does with its own design, and the v2 test
 * that checks it (decision 2026-12-02, option A; docs/qc161/v2-spec-parity.md).
 */
const IN_ADAPT_V2 = {
  extract: 'adapt-v2.spec.ts「E7：AI 補齊只填缺的欄位…」與 fill-v2.spec.ts',
  partial: 'fill-v2.spec.ts「AI 沒寫成的欄位…」',
  undo: 'adapt-v2.spec.ts:172「E3：優化標題直接寫入…可撤銷」（單欄撤銷、重做）與 :140（全部撤銷）',
  kept: 'adapt-v2.spec.ts:115「E3、E5：已手改、Agent 已改…」與 :140（手改的欄位 AI 不填）',
  apply: 'adapt-v2.spec.ts:231「v2 同步到其他平台…」:249 只填空白、:262 各平台撤銷、:269 逐項替換',
};
/** In v2, a step another spec covers is recorded here instead of run. */
function coveredInV2(where: string): boolean {
  if (!V2) return false;
  test.info().annotations.push({ type: 'covered in v2 by', description: where });
  return true;
}

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function setUp(desktop: Desktop, options: { ai?: boolean; markdown?: string } = {}) {
  const { page, backend, upstream } = desktop;
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light' });
  const c = backend.client;
  if (options.ai !== false) {
    await c.ai.setKey('anthropic', 'fake-anthropic-key');
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  }
  upstream.modelsReply = { body: { data: [{ id: 'gpt-image-1' }] } };
  const work = await c.works.create({
    title: TITLE,
    markdown: options.markdown ?? `# ${TITLE}\n\n${PARAS.join('\n\n')}\n`,
    source: 'mac-app',
  });
  if (options.markdown === undefined) {
    const srcs: string[] = [];
    for (const [i, [w, h, color]] of (
      [
        [600, 400, '#7A6A58'],
        [1600, 900, '#4B5A6E'],
      ] as const
    ).entries()) {
      const asset = await c.assets.upload({
        data: await pngBytes(w, h, color),
        filename: `p${String(i)}.png`,
      });
      srcs.push((await c.works.attachMedia(work.id, asset.asset.id)).src);
    }
    const fresh = await c.works.get(work.id);
    await c.works.patch(work.id, {
      base_revision: fresh.current_revision_id,
      markdown: `# ${TITLE}\n\n${PARAS[0] ?? ''}\n\n${srcs.map((s) => `![](${s})`).join('\n\n')}\n\n${PARAS.slice(1).join('\n\n')}\n`,
    });
  }
  await page.reload();
  await goTo(page, '全部作品');
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: /一人写作的周末流程/ })
    .click();
  await expect(page.getByRole('tab', { name: /一人写作的周末流程/, selected: true })).toBeVisible();
  if (V2) await showStage(page, 'adapt');
  else {
    await expect(split(page)).toBeVisible();
    await split(page).getByRole('tab', { name: '發布資料' }).click();
  }
  await expect(panel(page)).toBeVisible();
  return { page, c, upstream, work };
}

test('發布資料：卡片、AI 從正文提取與撤銷、手改不覆蓋、套用到其他平台、裁切', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, c, upstream, work } = await setUp(desktop);

  await test.step('發布資料是卡片，沒有手機外框；平台切換顯示完成度', async () => {
    await expect(split(page).locator('.pv-phone')).toBeHidden();
    await expect(card(page, '標題')).toBeVisible();
    await expect(card(page, '標籤')).toBeVisible();
    await expect(card(page, '封面')).toBeVisible();
    // 小紅書 has no 摘要.
    await expect(card(page, '摘要')).toHaveCount(0);
    // The title follows the work and the cover is the first picture; no tags yet.
    await expect(tabs(page).getByRole('tab', { name: /小紅書/ })).toContainText(
      V2 ? '缺標籤' : '2/3',
    );
    await tabs(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await expect(card(page, '摘要')).toBeVisible();
    await expect(tabs(page).getByRole('tab', { name: /公眾號/ })).toContainText(
      V2 ? '差 2 項' : '2/4',
    );
    await expect(card(page, '封面').getByRole('group', { name: '2.35:1 裁切框' })).toBeVisible();
    await expectTitleSource(page, '跟隨原稿');
    await shot(page, '01-cards');
  });

  await test.step('AI 從正文提取：先說明送出什麼；逐欄填入，每欄「AI 填入 · 撤銷」', async () => {
    if (coveredInV2(IN_ADAPT_V2.extract)) return;
    upstream.script('anthropic', {
      ...json({
        wechat_mp: {
          title: '周末 6 小时，一个人写一篇公众号',
          summary: '把周末写作拆成选题、初稿、排版三段，一共约 6 小时。',
          tags: ['写作', '公众号运营', '时间管理'],
        },
      }),
      delayMs: 800,
    });
    await split(page).getByRole('button', { name: 'AI 從正文提取' }).click();
    const intro = page.getByRole('dialog', { name: '第一次用 AI 從正文提取' });
    await expect(intro).toContainText('Claude');
    await intro.getByLabel('之後不再說明').check();
    await shot(page, '02-intro');
    await intro.getByRole('button', { name: '同意並提取' }).click();
    await expect(split(page).getByRole('button', { name: '停止' })).toBeVisible();
    // The text is written in one call (QC-266); the cover waits for it.
    await expect(card(page, '封面').getByText('排隊中')).toBeVisible();
    await shot(page, '03-running');
    const note = panel(page).getByRole('status').filter({ hasText: '剛剛 AI 填入' });
    await expect(note).toContainText('AI 填入 4 欄');
    await expect(card(page, '標題').getByRole('textbox')).toHaveValue(
      '周末 6 小时，一个人写一篇公众号',
    );
    await expect(card(page, '摘要').getByRole('textbox')).toHaveValue(
      '把周末写作拆成选题、初稿、排版三段，一共约 6 小时。',
    );
    await expect(card(page, '標籤')).toContainText('#公众号运营');
    for (const name of ['標題', '摘要', '標籤'])
      await expect(card(page, name).getByText('AI 填入')).toBeVisible();
    await expect(card(page, '封面').getByText('AI 挑選')).toBeVisible();
    await expect(tabs(page).getByRole('tab', { name: /公眾號/ })).toHaveAttribute(
      'title',
      /已填 4／4/,
    );
    const v = await c.variants.get(work.id, 'wechat_mp');
    expect(v.field_marks).toEqual({ title: 'ai', summary: 'ai', tags: 'ai', cover: 'ai' });
    // The cover is the larger body picture, cut to 2.35:1, with a 1:1 box too.
    expect(v.cover).toMatchObject({ crop: expect.any(Object), crop_square: expect.any(Object) });
    await shot(page, '04-filled');
  });

  await test.step('單欄撤銷變「已撤銷 · 重做」，重做回來；全部撤銷回到提取前', async () => {
    if (coveredInV2(IN_ADAPT_V2.undo)) return;
    await card(page, '摘要').getByRole('button', { name: '撤銷' }).click();
    await expect(card(page, '摘要').getByText('已撤銷')).toBeVisible();
    await expect.poll(async () => (await c.variants.get(work.id, 'wechat_mp')).summary).toBeNull();
    await expect(card(page, '摘要').getByRole('textbox')).toHaveValue('');
    await shot(page, '05-undone');
    await card(page, '摘要').getByRole('button', { name: '重做' }).click();
    await expect(card(page, '摘要').getByText('AI 填入')).toBeVisible();
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).summary)
      .toContain('三段');
    await panel(page).getByRole('button', { name: '全部撤銷' }).click();
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).field_marks)
      .toEqual({});
    await expect(card(page, '標題').getByRole('textbox')).toHaveValue(TITLE);
    await expect(card(page, '標題').getByRole('radio', { name: '跟隨原稿' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  await test.step('手改過的標籤不覆蓋：提取跳過它，改給淡色建議', async () => {
    if (coveredInV2(IN_ADAPT_V2.kept)) return;
    const input = card(page, '標籤').getByRole('textbox', { name: '輸入標籤' });
    await input.fill('写作');
    await input.press('Enter');
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).field_marks.tags)
      .toBe('user');
    upstream.script(
      'anthropic',
      json({
        wechat_mp: {
          title: '周末 6 小时，一个人写一篇公众号',
          summary: '把周末写作拆成选题、初稿、排版三段，一共约 6 小时。',
        },
      }),
      // The suggestions for the skipped tags.
      json({ wechat_mp: { tags: [['公众号运营', '时间管理', '个人效率']] } }),
    );
    // ⌥⌘E does the same while 發布資料 is shown.
    await page.keyboard.press('Meta+Alt+KeyE');
    const note = panel(page).getByRole('status').filter({ hasText: '剛剛 AI 填入' });
    await expect(note).toContainText('標籤沒動，因為你改過');
    await expect(card(page, '標籤').getByText('你改過 · 未覆蓋')).toBeVisible();
    const idea = card(page, '標籤').getByRole('button', { name: '+ 时间管理' });
    await expect(idea).toBeVisible();
    expect((await c.variants.get(work.id, 'wechat_mp')).tags).toEqual(['写作']);
    await shot(page, '06-kept-yours');
    await idea.click();
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).tags)
      .toEqual(['写作', '时间管理']);
  });

  await test.step('套用標題到其他平台：放得下的預先勾選，視頻號超過 16 字不勾並標紅', async () => {
    if (coveredInV2(IN_ADAPT_V2.apply)) return;
    await card(page, '標題').getByRole('button', { name: '套用到其他平台' }).click();
    const sheet = page.getByRole('dialog', { name: '套用標題到其他平台' });
    await expect(sheet.getByRole('checkbox', { name: '小紅書' })).toBeChecked();
    await expect(sheet.getByRole('checkbox', { name: '抖音' })).toBeChecked();
    await expect(sheet.getByRole('checkbox', { name: '視頻號' })).not.toBeChecked();
    await expect(sheet.getByRole('checkbox', { name: '視頻號' })).toBeDisabled();
    await expect(sheet).toContainText('超過 16 字，沒有套用');
    await shot(page, '07-apply');
    await sheet.getByRole('button', { name: '套用到 2 個平台' }).click();
    await expect(sheet.getByRole('list', { name: '套用結果' })).toContainText('已套用');
    expect((await c.variants.get(work.id, 'douyin')).title).toBe('周末 6 小时，一个人写一篇公众号');
    // Each platform can be undone on its own.
    await sheet
      .getByRole('listitem')
      .filter({ hasText: '抖音' })
      .getByRole('button', { name: '撤銷' })
      .click();
    await expect(sheet.getByRole('listitem').filter({ hasText: '抖音' })).toContainText('已撤銷');
    await expect
      .poll(async () => (await c.variants.get(work.id, 'douyin')).title_source)
      .toBe('work');
    expect((await c.variants.get(work.id, 'xiaohongshu')).title).toBe(
      '周末 6 小时，一个人写一篇公众号',
    );
    await shot(page, '08-applied');
    await sheet.getByRole('button', { name: '關閉' }).click();
  });

  await test.step('封面：方向鍵移動裁切框並存下；公眾號另有 1:1 框', async () => {
    const cover = card(page, '封面');
    await expect(cover.getByRole('group', { name: '1:1 裁切框' })).toBeVisible();
    const before = (await c.variants.get(work.id, 'wechat_mp')).cover;
    const box = cover
      .getByRole('group', { name: '2.35:1 裁切框' })
      .getByRole('slider', { name: /裁切範圍/ });
    await box.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect
      .poll(async () => JSON.stringify((await c.variants.get(work.id, 'wechat_mp')).cover))
      .not.toBe(JSON.stringify(before));
    await shot(page, '09-crop');
    // The same picture for the other platforms, re-cut to each one's ratio around this crop.
    if (V2) {
      // v2 (QC-161 M4): the cover reaches the platforms with no cover of their own, re-cut to
      // their ratio around this crop.
      // The cover has no field menu: 同步到其他平台 on the mode bar, 封面 ticked (it is not by
      // default, decision 2026-12-01 M4 item 3), the text fields left out.
      await pane(page).getByRole('button', { name: '同步到其他平台' }).click();
      const sync = page.getByRole('dialog', { name: '同步到其他平台' });
      await sync.getByRole('checkbox', { name: '封面' }).check();
      for (const name of ['標題', '摘要'])
        if (await sync.getByRole('checkbox', { name }).isChecked())
          await sync.getByRole('checkbox', { name }).uncheck();
      await expect(sync.getByRole('status')).toContainText('預計影響');
      await shot(page, '09b-apply-cover');
      await sync.getByRole('button', { name: /^同步 \d+ 個欄位$/ }).click();
      await expect(sync).toHaveCount(0);
      await expect
        .poll(async () => (await c.variants.get(work.id, 'douyin')).cover)
        .toMatchObject({ crop: expect.any(Object) });
    } else {
      await cover.getByRole('button', { name: '套用到其他平台' }).click();
      const sheet = page.getByRole('dialog', { name: '套用封面到其他平台' });
      await expect(sheet.getByRole('checkbox')).toHaveCount(3);
      await expect(sheet.locator('.pd-apply__frame')).toHaveCount(3);
      await shot(page, '09b-apply-cover');
      await sheet.getByRole('button', { name: '套用到 3 個平台' }).click();
      await expect(sheet.getByRole('list', { name: '套用結果' })).toContainText('已調整後套用');
      const douyin = (await c.variants.get(work.id, 'douyin')).cover;
      expect(douyin).toMatchObject({ crop: expect.any(Object) });
      await sheet.getByRole('button', { name: '關閉' }).click();
    }
    // Picking another body picture puts it in, centred.
    await cover.getByRole('tab', { name: '正文圖片' }).click();
    await cover.getByRole('button', { name: '第 1 張' }).click();
    await expect
      .poll(async () => (await c.variants.get(work.id, 'wechat_mp')).field_marks.cover)
      .toBe('user');
  });
});

test('發布資料：部分失敗就地重試、AI 未設定、正文為空', async ({ desktop }) => {
  test.setTimeout(120_000);

  await test.step('部分失敗：已填的保留，摘要就地重試', async () => {
    if (coveredInV2(IN_ADAPT_V2.partial)) return;
    const { page, c, upstream, work } = await setUp(desktop);
    await tabs(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    upstream.script(
      'anthropic',
      // The summary came back empty, and asking for it again failed.
      json({
        wechat_mp: { title: '周末 6 小时，一个人写一篇公众号', summary: '', tags: ['写作'] },
      }),
      fail('anthropic', 400, 'bad'),
    );
    await extractButton(page).click();
    await page
      .getByRole('dialog', { name: INTRO.name })
      .getByRole('button', { name: INTRO.agree })
      .click();
    const warn = panel(page).getByRole('alert').filter({ hasText: '摘要沒有產生' });
    await expect(warn).toBeVisible();
    await expect(card(page, '摘要').getByText('產生失敗')).toBeVisible();
    await expect(card(page, '標題').getByText('AI 填入')).toBeVisible();
    await shot(page, '10-partial');
    upstream.script(
      'anthropic',
      json({ wechat_mp: { summary: '把周末写作拆成选题、初稿、排版三段，一共约 6 小时。' } }),
    );
    await warn.getByRole('button', { name: '重試這 1 欄' }).click();
    await expect(card(page, '摘要').getByText('AI 填入')).toBeVisible();
    expect((await c.variants.get(work.id, 'wechat_mp')).title).toBe(
      '周末 6 小时，一个人写一篇公众号',
    );
  });
});

test('發布資料：AI 未設定時按鈕停用並引導；正文為空時說明', async ({ desktop }) => {
  test.setTimeout(90_000);
  const { page } = await setUp(desktop, { ai: false, markdown: `# ${TITLE}\n` });
  await expect(panel(page).getByText(V2 ? '還沒設定 AI' : '還沒設定 AI 服務')).toBeVisible();
  // v2 says so in AI 補齊, once there is an AI to ask (QC-268).
  if (!V2) await expect(panel(page).getByText('正文是空的')).toBeVisible();
  if (V2) {
    await expect(extractButton(page)).toBeDisabled();
    await page.keyboard.press('Alt+Meta+KeyE');
    await expect(page.getByRole('dialog', { name: INTRO.name })).toHaveCount(0);
  } else {
    await expect(extractButton(page)).toBeDisabled();
  }
  await expect(card(page, '封面')).toContainText('正文沒有圖片');
  await shot(page, '11-no-ai-empty');
  // Typing still works.
  await card(page, '標題').getByRole('textbox').fill('手寫的標題');
  await expectTitleSource(page, '自訂');

  // The other languages and dark.
  for (const [lang, name, button, noAi] of [
    [
      'en',
      'Publish info',
      'Fill from text with AI',
      V2 ? 'AI is not set up' : 'No AI service set up',
    ],
    ['zh-Hans', '发布资料', 'AI 从正文提取', V2 ? '还没设置 AI' : '还没设置 AI 服务'],
  ] as const) {
    await page.evaluate(`window.creatorhub.setLanguage('${lang}')`);
    if (V2) {
      await expect(panel(page)).toBeVisible();
      await expect(panel(page).getByText(noAi)).toBeVisible();
    } else {
      await expect(split(page).getByRole('region', { name })).toBeVisible();
      await expect(split(page).getByRole('button', { name: button })).toBeDisabled();
    }
    await shot(page, `11-${lang}`);
  }
  await page.evaluate("window.creatorhub.setLanguage('zh-Hant')");
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(panel(page)).toBeVisible();
  await shot(page, '11-dark');
  await page.emulateMedia({ colorScheme: 'light' });
});

test('發布資料：貼圖的封面是第一張圖，視頻的封面是影片畫格', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1600, height: 1000 });
  const c = backend.client;
  const open = async (title: string) => {
    await page.reload();
    await goTo(page, '全部作品');
    await page
      .getByRole('region', { name: '作品', exact: true })
      .getByRole('button', { name: new RegExp(title) })
      .click();
    await expect(page.getByRole('tab', { name: new RegExp(title), selected: true })).toBeVisible();
    if (V2) await showStage(page, 'adapt');
    else {
      await expect(split(page)).toBeVisible();
      await split(page).getByRole('tab', { name: '發布資料' }).click();
    }
    await expect(panel(page)).toBeVisible();
  };

  await test.step('貼圖：封面＝第一張；點另一張就把它排到第一', async () => {
    const post = await c.works.create({
      title: '京都秋天貼圖',
      type: 'image',
      description: '紅葉。',
    });
    const ids: string[] = [];
    for (const [i, color] of ['#9E4428', '#3E4A57', '#C49A3A'].entries()) {
      const a = (
        await c.assets.upload({
          data: await pngBytes(600, 800, color),
          filename: `k${String(i)}.png`,
        })
      ).asset;
      await c.workAssets.link(post.id, { asset_id: a.id, role: 'body' });
      ids.push(a.id);
    }
    await open('京都秋天貼圖');
    const cover = card(page, '封面');
    await expect(cover).toContainText('第 1 張');
    await expect(cover.getByRole('tab', { name: '貼圖' })).toHaveAttribute('aria-selected', 'true');
    await expect(cover).toContainText('貼圖作品的封面就是第一張圖');
    await shot(page, '12-image-post');
    await cover.getByRole('button', { name: '第 2 張' }).click();
    await expect
      .poll(async () => (await c.variants.get(post.id, 'xiaohongshu')).images[0])
      .toBe(ids[1]);
  });

  await test.step('視頻：影片畫格條，點一格當封面', async () => {
    const film = await c.works.create({ title: '嵐山短片', type: 'video' });
    const clip = (await c.assets.upload({ data: readFileSync(CLIP), filename: 'walk.webm' })).asset;
    backend.db
      .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
      .run(clip.id);
    await c.workAssets.link(film.id, { asset_id: clip.id, role: 'video' });
    await open('嵐山短片');
    const cover = card(page, '封面');
    await expect(cover.getByRole('tab', { name: '影片畫格' })).toBeVisible();
    const frames = cover.getByRole('group', { name: '影片畫格' }).getByRole('button');
    await expect(frames).toHaveCount(8);
    await expect(frames.nth(2).locator('img')).toBeVisible({ timeout: 15_000 });
    await frames.nth(2).click();
    await expect(cover.getByText(/^畫格 /)).toBeVisible();
    await expect
      // Video works preview 抖音 and 視頻號; 抖音 is first.
      .poll(async () => (await c.variants.get(film.id, 'douyin')).cover)
      .toMatchObject({ time_seconds: expect.any(Number) });
    await shot(page, '13-video');
  });
});
