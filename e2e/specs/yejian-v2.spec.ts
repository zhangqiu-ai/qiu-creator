import { expect, type Locator, type Page } from '@playwright/test';
import { ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-209 頁間 (PT-20261205-001): v2's side panel is the work's conversation.
 * Quick and slow replies stream in; 停止 keeps the text so far and writes
 * nothing; a rewrite is written once and restored once from its card; a
 * target changed meanwhile keeps the AI text as a candidate (409) that can be
 * applied to the current version; a platform field target stays when the
 * platform in 適配 changes; / opens the commands. The AI service is a fake.
 */

const P1 = '今年春天，我在六平米的阳台上种了四棵番茄。';
const P2 = '三月中旬播种，第七天出芽，第二十天移进大盆。';
const BODY = `${P1}\n\n${P2}\n`;
const P2_NEW = '三月中旬播种，一周发芽，二十天后移进大盆。';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const panel = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
const input = (page: Page): Locator => panel(page).getByRole('textbox', { name: '交代這篇作品' });
const chip = (page: Page): Locator => panel(page).getByRole('button', { name: /^本輪目標/ });

async function open(desktop: Desktop) {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
  await expect(content(page)).toContainText(P2);
  await showSideTab(page, 'AI');
  await expect(panel(page)).toBeVisible();
  const server = async () => (await c.works.get(work.id)).markdown;
  return { c, work, server };
}

/** A caret in the second paragraph (no selection): commands act on it, words on the whole text. */
async function caretInP2(page: Page): Promise<void> {
  await content(page).getByText(P2).click();
  await expect(panel(page).locator('.yj-qa__scope')).toHaveText('指令只改第 2 段');
  await expect(chip(page)).toContainText('原稿 · 全文');
}

test('頁間：空狀態與範例、作者靠右、快回覆逐字出現；選字中的 Enter 不送出，什麼都沒寫（QC-209）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { work, server } = await open(desktop);
  await expect(panel(page).locator('.yj-empty')).toContainText('AI 陪你改這篇');
  await expect(page.locator('.side__tab', { hasText: 'AI' })).toHaveAttribute(
    'aria-label',
    'AI，作品 AI 助手',
  );

  // The Enter that picks an IME candidate never sends.
  await input(page).fill('開場怎麼樣');
  await page.evaluate(`(() => {
    const box = document.querySelector('.yj textarea');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
  })()`);
  await expect(panel(page).locator('.yj-u')).toHaveCount(0);
  await input(page).fill('');

  upstream.script('anthropic', streamed('anthropic', { chunks: ['第二段', '最拖。'] }));
  await panel(page).getByRole('button', { name: '哪一段讀起來最拖？' }).click();
  await expect(panel(page).locator('.yj-u')).toHaveText('哪一段讀起來最拖？');
  await expect(panel(page).locator('.yj-a')).toHaveText('第二段最拖。');
  await expect(panel(page).locator('.yj-caret')).toHaveCount(0);
  await expect(panel(page).locator('.yj-card')).toHaveCount(0);
  expect(await server()).toBe(BODY);
  expect((await desktop.backend.client.conversation.list(work.id)).items).toHaveLength(2);
});

test('頁間：慢回覆有停止，停止後原文沒有改動、已收到的字留著（QC-209）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { server } = await open(desktop);
  await caretInP2(page);
  upstream.script(
    'anthropic',
    streamed('anthropic', { chunks: ['先看第一段', '再看第二段'], pauseAfter: 3, pauseMs: 8000 }),
  );
  // A plain question: words that may or may not ask for a change are judged by the model first.
  await input(page).fill('哪一段讀起來最拖？');
  await input(page).press('Enter');
  await expect(panel(page).locator('.yj-a')).toContainText('先看第一段');
  const row = panel(page).getByRole('status').filter({ hasText: '正在回覆' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '停止' }).click();
  await expect(
    panel(page).getByRole('status').filter({ hasText: '已停止，原文沒有改動' }),
  ).toBeVisible();
  await expect(panel(page).locator('.yj-a')).toHaveText('先看第一段');
  expect(await server()).toBe(BODY);
});

test('頁間：/潤色 寫入一次、結果卡有差異，復原一次就回到原文（QC-209）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { c, work, server } = await open(desktop);
  await caretInP2(page);
  upstream.script('anthropic', streamed('anthropic', { chunks: [P2_NEW] }));
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/潤色' }).click();
  await expect(panel(page).locator('.yj-u__cmd')).toHaveText('/潤色');
  const card = panel(page).locator('.yj-card[data-result="body"]');
  await expect(card).toContainText('已潤色 原稿 · 第 2 段');
  await expect.poll(server).toBe(`${P1}\n\n${P2_NEW}\n`);
  await expect(content(page)).toContainText(P2_NEW);
  await expect(card.locator('.yj-diff ins').first()).toBeVisible();
  const history = await c.works.revisions(work.id);
  expect(history.items.filter((r) => r.source === 'ai_accepted')).toHaveLength(1);

  await card.getByRole('button', { name: '復原' }).click();
  await expect.poll(server).toBe(BODY);
  await expect(content(page)).toContainText(P2);
  // Restored, the card folds to one line; opened again, it has no 復原 left.
  const mini = panel(page).locator('.yj-mini');
  await expect(mini).toContainText('已復原：已潤色 原稿 · 第 2 段');
  await mini.getByRole('button', { name: '查看' }).click();
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: '復原' })).toHaveCount(0);
  const after = await c.works.revisions(work.id);
  expect(after.items.filter((r) => r.source === 'restore')).toHaveLength(1);
});

test('頁間：送出後那段又被改過（409），改寫留成候選卡，可以套用到目前版本（QC-209）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c, work, server } = await open(desktop);
  await caretInP2(page);
  upstream.script(
    'anthropic',
    streamed('anthropic', {
      chunks: ['三月中旬播种，', '一周发芽。'],
      pauseAfter: 3,
      pauseMs: 1500,
    }),
  );
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/縮寫' }).click();
  await expect(panel(page).getByRole('status').filter({ hasText: '正在' })).toBeVisible();
  // Another window changes the same paragraph meanwhile.
  const now = await c.works.get(work.id);
  const theirs = BODY.replace('第七天出芽', '第七天终于出芽');
  await c.works.patch(work.id, { base_revision: now.current_revision_id, markdown: theirs });
  const cand = panel(page).locator('.yj-cand');
  await expect(cand).toContainText('沒寫進去，先留在這裡');
  await expect(cand.locator('.yj-cand__text')).toHaveText('三月中旬播种，一周发芽。');
  expect(await server()).toBe(theirs);
  await expect(content(page)).toContainText('第七天终于出芽');

  await cand.getByRole('button', { name: '套用到目前版本' }).click();
  await expect.poll(server).toBe(`${P1}\n\n三月中旬播种，一周发芽。\n`);
  await expect(cand).toContainText('已套用到目前版本');
});

test('頁間：改寫弄丟連結時留成候選，說少了哪個、原稿沒有變動，仍可自己套用（QC-268）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c, work, server } = await open(desktop);
  const linked = BODY.replace('移进大盆', '移进大盆，见 https://example.com/pot');
  await c.works.patch(work.id, { base_revision: work.current_revision_id, markdown: linked });
  await expect(content(page)).toContainText('example.com/pot');
  await content(page).getByText('三月中旬播种').click();
  const lost = streamed('anthropic', { chunks: ['三月中旬播种，一周发芽。'] });
  upstream.script('anthropic', lost, lost);
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/縮寫' }).click();
  const cand = panel(page).locator('.yj-cand');
  await expect(cand).toContainText('少了連結：https://example.com/pot');
  await expect(cand).toContainText('原稿沒有變動');
  await expect(cand).not.toContainText('又改過');
  expect(await server()).toBe(linked);
  await cand.getByRole('button', { name: '套用到目前版本' }).click();
  await expect.poll(server).toBe(`${P1}\n\n三月中旬播种，一周发芽。\n`);
});

test('頁間：目標選「小紅書 · 標題」後切換平台不變，送出寫進小紅書標題，結果卡帶平台圖示（QC-209）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c, work } = await open(desktop);
  await chip(page).click();
  await page.getByRole('menuitemradio', { name: '小紅書 · 標題' }).click();
  await expect(chip(page)).toContainText('小紅書 · 標題');

  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await pane(page)
    .locator('.v2-platbar')
    .getByRole('tablist', { name: '平台' })
    .getByRole('tab', { name: /公眾號/ })
    .click();
  await showSideTab(page, 'AI');
  await expect(chip(page)).toContainText('小紅書 · 標題');

  upstream.script(
    'anthropic',
    streamed('anthropic', { chunks: ['換一個。'], tool: { text: '阳台番茄日记' } }),
  );
  await input(page).fill('標題換一個');
  await input(page).press('Enter');
  const card = panel(page).locator('.yj-card[data-result="variant"]');
  await expect(card).toContainText('已改寫標題');
  await expect(card.locator('.yj-card__ttl svg, .yj-card__ttl img').first()).toBeVisible();
  await expect
    .poll(async () => (await c.variants.get(work.id, 'xiaohongshu')).title)
    .toBe('阳台番茄日记');
  expect((await c.variants.get(work.id, 'wechat_mp')).title).not.toBe('阳台番茄日记');
  await expect(chip(page)).toContainText('小紅書 · 標題');
});

test('頁間：/ 打開指令清單可篩選，全文改寫先確認、Esc 取消（QC-209）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { server } = await open(desktop);
  await input(page).click();
  await page.keyboard.type('/');
  const list = page.getByRole('listbox', { name: '指令' });
  await expect(list).toBeVisible();
  await expect(list).toContainText('改寫');
  await expect(list).toContainText('/提取發布資料');
  await page.keyboard.type('改寫全');
  await expect(list.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  const confirm = panel(page).getByRole('alertdialog', { name: '改寫全文確認' });
  await expect(confirm).toContainText(/改寫全文（\d+ 字）？/);
  await expect(chip(page)).toContainText('原稿 · 全文');
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  expect(await server()).toBe(BODY);

  // Confirmed with ↩, it is sent and written.
  upstream.script('anthropic', streamed('anthropic', { chunks: [`${P1}\n\n${P2_NEW}`] }));
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/潤色' }).click();
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(server).toContain(P2_NEW);
});

test('頁間：適配中 /提取發布資料 在頁間提取，寫進目前平台，結果卡帶平台圖示（QC-209）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { c, work } = await open(desktop);
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await showSideTab(page, 'AI');
  const json = (value: unknown) => ok('anthropic', JSON.stringify(value));
  upstream.script(
    'anthropic',
    json({ xiaohongshu: { title: '阳台番茄日记', tags: ['番茄', '阳台种菜'] } }),
  );
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/提取發布資料' }).click();
  const card = panel(page).locator('.yj-card[data-result="extract"]');
  await expect(card).toBeVisible();
  await expect(card.locator('.yj-card__ttl svg, .yj-card__ttl img').first()).toBeVisible();
  await expect
    .poll(async () => (await c.variants.get(work.id, 'xiaohongshu')).title)
    .toBe('阳台番茄日记');
  // It stays in 適配, and the body is untouched.
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  expect((await c.works.get(work.id)).markdown).toBe(BODY);
});

test('AI：選取正文段落後底色保留、輸入框顯示引用、送出後聊天氣泡附帶引用（QC-218）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  await open(desktop);
  // Select the second paragraph in the visual editor.
  await content(page).getByText(P2).click({ clickCount: 3 });
  await expect(chip(page)).toContainText('原稿 · 選取');
  // Move focus to the AI composer: persistent highlight stays on the paragraph, quote shows in box.
  await input(page).click();
  await expect(content(page).locator('[data-ai-sel]')).toHaveCount(1);
  await expect(panel(page).locator('.yj-quote')).toContainText(P2);
  upstream.script('anthropic', streamed('anthropic', { chunks: ['這段可以更緊湊。'] }));
  await input(page).fill('這段怎麼改？');
  await input(page).press('Enter');
  const authorBubble = panel(page).locator('.yj-u').last();
  await expect(authorBubble.locator('.yj-u__quote')).toContainText(P2);
  await expect(authorBubble).toContainText('這段怎麼改？');
  await expect(panel(page).locator('.yj-a').last()).toContainText('這段可以更緊湊。');
});
