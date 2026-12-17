import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok } from '../../services/mac-server/test/fake-ai.js';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';
import { rewriteReply, yejian, yejianRewrite } from '../fixtures/yejian.js';

/*
 * QC-161 M6: V-10 in v2, against a fake Claude (CREATORHUB_HOME is temporary):
 * an empty work has one place to start (想寫什麼？, 插入素材; QC-268's approved prototype); an AI rewrite
 * that fails leaves the text alone and retries in place; a failed save is
 * said in the top bar and the status bar with the text kept on screen, and
 * no banner over the text; AI 補齊 that writes nothing says so beside each
 * field, with 重試.
 */

const BODY = '今年春天，我在六平米的阳台上种了四棵番茄。\n\n三月中旬播种，第七天出芽。\n';
const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function setUp(desktop: Desktop, { ai = true }: { ai?: boolean } = {}) {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  if (ai) await connectAi(desktop);
  const work = await c.works.create({ title: '阳台番茄', markdown: BODY, source: 'mac-app' });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  return { c, work };
}

async function connectAi({ backend }: Desktop): Promise<void> {
  await backend.client.ai.setKey('anthropic', 'fake-anthropic-key');
  await backend.client.ai.consent(
    'anthropic',
    backend.ai.providerStatus('anthropic').notice.version,
  );
}

async function open(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(content(page)).toBeVisible();
}

async function newArticle(page: Page): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.keyboard.press('Meta+n');
  await page
    .getByRole('menu', { name: '新建作品' })
    .getByRole('menuitem', { name: '文章' })
    .click();
  await expect(content(page)).toBeVisible();
}

test('v2 空作品：從標題開始、插入素材、用 AI 起草（先要標題），一打字就讓開（QC-161 M6：V-10 ①、G9）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c } = await setUp(desktop);
  await newArticle(page);
  const start = pane(page).getByRole('group', { name: '想寫什麼？' });
  await expect(start).toBeVisible();
  // 未命名 is no title: nothing to draft from yet, and it says so.
  const draft = start.getByRole('button', { name: '用 AI 起草' });
  await expect(draft).toBeDisabled();
  await expect(start).toContainText('先寫標題，或在上面說明想寫什麼');
  // In the flow under the empty text, not over it (QC-161 M6 batch 3).
  await settle(page);
  expect(await checkLayout(page)).toEqual([]);
  await start.getByRole('button', { name: '插入素材' }).click();
  await expect(pane(page).getByRole('complementary', { name: '素材抽屜' })).toBeVisible();
  // With a title, the draft is written into the body; who it goes to and its cost are said first.
  await pane(page).getByRole('textbox', { name: '標題' }).fill('阳台番茄的夏天');
  await expect(draft).toBeEnabled();
  await expect(start).toContainText('會把標題和上面這段話送到 Claude');
  await expect(start).toContainText('US$');
  // Far from the 800 characters asked for, so the server asks once more, then writes what it got.
  const short = ok('anthropic', '今年春天在阳台种了四棵番茄。\n\n一个夏天收了二十斤。');
  upstream.script('anthropic', short, short);
  await draft.click();
  await expect(content(page)).toContainText('一个夏天收了二十斤', { timeout: 15_000 });
  await expect(start).toHaveCount(0);
  const work = (await c.works.list({ limit: 10 })).items.find((w) => w.title === '阳台番茄的夏天');
  expect((await c.works.revisions(work?.id ?? '')).items[0]?.source).toBe('ai_accepted');
});

test('v2 沒有設定 AI：「用 AI 起草」看得到、停用並說原因，連上之後就能按（QC-161 M6：G9）', async ({
  desktop,
}) => {
  const { page } = desktop;
  await setUp(desktop, { ai: false });
  await newArticle(page);
  const start = pane(page).getByRole('group', { name: '想寫什麼？' });
  const draft = start.getByRole('button', { name: '用 AI 起草' });
  await pane(page).getByRole('textbox', { name: '標題' }).fill('阳台番茄的夏天');
  // A title is there; AI is not, and that is what it says.
  await expect(draft).toBeVisible();
  await expect(draft).toBeDisabled();
  await expect(start).toContainText('還沒設定 AI');
  await start.getByRole('button', { name: '前往設定' }).click();
  await expect(page.getByRole('tablist', { name: 'AI 服務' })).toBeVisible();
  await connectAi(desktop);
  // Off the work pages the tabs fold into 「已開 N 個作品 ⌄」 (QC-197): back through its menu.
  await page.getByRole('button', { name: /^已開 \d+ 個作品$/ }).click();
  await page
    .getByRole('menu', { name: '已開的作品' })
    .getByRole('menuitem', { name: /^阳台番茄的夏天/ })
    .click();
  await expect(draft).toBeEnabled();
  await expect(start).not.toContainText('還沒設定 AI');
});

test('v2 AI 起草時改了標題：草稿寫進正文、標題留著，不跳版本衝突（QC-161 M6：G9）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c } = await setUp(desktop);
  await newArticle(page);
  const title = pane(page).getByRole('textbox', { name: '標題' });
  // The title says which script the draft is in.
  await title.fill('岚山散步');
  // Short of the length asked for: the server asks twice.
  const short = { ...ok('anthropic', '第一天从岚山开始。'), delayMs: 1000 };
  upstream.script('anthropic', short, short);
  await pane(page)
    .getByRole('group', { name: '想寫什麼？' })
    .getByRole('button', { name: '用 AI 起草' })
    .click();
  // Still typing the title when the draft lands: that edit is not saved yet.
  await title.click();
  await page.keyboard.press('End');
  await title.pressSequentially('：京都与嵯峨野的一天', { delay: 300 });
  await expect(content(page)).toContainText('第一天从岚山开始', { timeout: 15_000 });
  await expect(title).toHaveValue('岚山散步：京都与嵯峨野的一天');
  await expect(page.getByRole('dialog', { name: '版本衝突' })).toHaveCount(0);
  await expect
    .poll(async () => {
      const w = (await c.works.list({ limit: 10 })).items.find((x) =>
        x.title.startsWith('岚山散步'),
      );
      return w === undefined ? null : (await c.works.get(w.id)).title;
    })
    .toBe('岚山散步：京都与嵯峨野的一天');
  await expect(page.getByRole('dialog', { name: '版本衝突' })).toHaveCount(0);
});

test('v2 AI 起草時先打了字：正文不被覆蓋，草稿可以另存（QC-161 M6：G9）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { c } = await setUp(desktop);
  await newArticle(page);
  await pane(page).getByRole('textbox', { name: '標題' }).fill('岚山散步');
  const start = pane(page).getByRole('group', { name: '想寫什麼？' });
  const short = { ...ok('anthropic', '第一天从岚山开始。'), delayMs: 1250 };
  upstream.script('anthropic', short, short);
  await start.getByRole('button', { name: '用 AI 起草' }).click();
  await expect(start.getByRole('button', { name: '正在照標題起草…' })).toBeVisible();
  await content(page).click();
  await page.keyboard.type('我自己先写一句。');
  const kept = pane(page).locator('.v2-draft-kept');
  await expect(kept).toContainText('沒有覆蓋你的正文', { timeout: 15_000 });
  await expect(content(page)).toContainText('我自己先写一句');
  await expect(content(page)).not.toContainText('岚山');
  await settle(page);
  expect(await checkLayout(page)).toEqual([]);
  await kept.getByRole('button', { name: '另存為新作品' }).click();
  await expect
    .poll(
      async () =>
        (await c.works.list({ limit: 20 })).items.filter((w) => w.title === '岚山散步').length,
    )
    .toBe(2);
});

test('v2 AI 起草失敗而正文已經有字：原因照樣看得到（QC-161 M6：G9）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  await setUp(desktop);
  await newArticle(page);
  await pane(page).getByRole('textbox', { name: '標題' }).fill('京都散步');
  const start = pane(page).getByRole('group', { name: '想寫什麼？' });
  upstream.script('anthropic', { ...fail('anthropic', 401, 'invalid x-api-key'), delayMs: 2500 });
  await start.getByRole('button', { name: '用 AI 起草' }).click();
  await content(page).click();
  await page.keyboard.type('我自己先写一句。');
  await expect(start).toHaveCount(0);
  await expect(pane(page).locator('.cr-note')).toContainText('正在照標題起草');
  const failed = pane(page).getByRole('alert').filter({ hasText: '金鑰無效' });
  await expect(failed).toBeVisible({ timeout: 15_000 });
  await expect(content(page)).toContainText('我自己先写一句');
  await failed.getByRole('button', { name: '關閉' }).click();
  await expect(failed).toHaveCount(0);
});

test('v2 AI 失敗：原稿不動、就地重試（QC-161 M6：V-10 ②）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { c, work } = await setUp(desktop);
  await open(page, '阳台番茄');
  await showSideTab(page, 'AI');
  // 頁間 (QC-209): nothing selected, the round's target is the whole text.
  const ai = yejian(page);
  await expect(ai.getByRole('button', { name: /^本輪目標/ })).toContainText('原稿 · 全文');
  upstream.script('anthropic', fail('anthropic', 400, 'bad request'));
  await yejianRewrite(page, '潤色');
  const failed = ai.getByRole('alert');
  await expect(failed).toContainText('原文沒有改動');
  expect((await c.works.get(work.id)).markdown).toBe(BODY);
  upstream.script(
    'anthropic',
    rewriteReply('anthropic', '春天在阳台种了四棵番茄。\n\n三月播种，七天出芽。'),
  );
  await failed.getByRole('button', { name: '重試' }).click();
  await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('七天出芽');
});

test('v2 儲存失敗：狀態列在三個階段都說、內容留在畫面、沒有蓋住正文的橫幅（QC-161 M6：V-10 ③；QC-196）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const { work } = await setUp(desktop);
  await open(page, '阳台番茄');
  const service = backend.works;
  const patch = service.patch.bind(service);
  let failing = true;
  service.patch = (id, input) => {
    if (failing && id === work.id) throw new Error('disk full');
    return patch(id, input);
  };
  await content(page).locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('存不進去的句子。');
  await expect(status(page)).toContainText('儲存失敗');
  await expect(status(page)).toContainText('內容還在這裡');
  // QC-196: the top bar no longer says it; the status bar does in 適配 and 發布 too.
  await expect(page.locator('header.v2-top .ui-save')).toHaveCount(0);
  for (const [key, mode] of [
    ['Alt+Meta+Digit2', 'adapt'],
    ['Alt+Meta+Digit3', 'publish'],
    ['Alt+Meta+Digit1', 'create'],
  ] as const) {
    await status(page).click();
    await page.keyboard.press(key);
    await expect(pane(page)).toHaveAttribute('data-mode', mode);
    await expect(status(page).locator('.ui-save')).toContainText('儲存失敗');
  }
  await expect(pane(page).locator('main .banner--bad')).toHaveCount(0);
  await expect(content(page)).toContainText('存不進去的句子');
  failing = false;
  await status(page).getByRole('button', { name: '重試', exact: true }).click();
  await expect(status(page)).not.toContainText('儲存失敗');

  // The reason is said where the failure is: a blank title cannot be saved, and the status bar says so.
  const title = pane(page).getByRole('textbox', { name: '標題' });
  await title.fill('');
  await expect(status(page).getByRole('alert')).toContainText('標題不可空白');
  await title.fill('阳台番茄');
  await expect(status(page)).not.toContainText('儲存失敗');
});

test('v2 適配的 AI 補齊失敗：欄位都沒動，就地重試（QC-161 M6：V-10 ④）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { c, work } = await setUp(desktop);
  await open(page, '阳台番茄');
  await page.keyboard.press('Alt+Meta+Digit2');
  await pane(page).locator('.v2-platbar').getByRole('tab', { name: /抖音/ }).click();
  upstream.script('anthropic', fail('anthropic', 400, 'bad request'));
  await page.keyboard.press('Alt+Meta+KeyE');
  await page
    .getByRole('dialog', { name: 'AI 補齊' })
    .getByRole('button', { name: /^開始填/ })
    .click();
  const summary = pane(page).locator('.v2-stage').getByRole('region', { name: '描述' });
  await expect(summary.getByRole('alert')).toContainText('原來的內容沒動');
  const v = await c.variants.get(work.id, 'douyin');
  expect(v.summary).toBeNull();
  expect(v.title_source).toBe('work');
  upstream.script('anthropic', json({ douyin: { summary: '四棵番茄的夏天。' } }));
  await summary.getByRole('button', { name: '重試' }).click();
  await expect
    .poll(async () => (await c.variants.get(work.id, 'douyin')).summary)
    .toBe('四棵番茄的夏天。');
});
