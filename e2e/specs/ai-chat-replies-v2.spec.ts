import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268, from the acceptance with real models: the conversation lays a reply's Markdown out
 * (HTML and links stay text), names the command that was pressed, says when nothing changed, and
 * a field written again after 撤銷 offers no 重做. And the notice: agreed to in the settings, it
 * counts at once in a work that is open; its text wraps. The AI service is a fake.
 */

const BODY = '今年春天，我在六平米的阳台上种了四棵番茄。';
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const panel = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
const input = (page: Page): Locator => panel(page).getByRole('textbox', { name: '交代這篇作品' });
const field = (page: Page, name: string): Locator =>
  pane(page).locator('.v2-stage').getByRole('region', { name, exact: true });
/** What the AI says; for a command, that is the new text itself. */
const reply = (text: string) => streamed('anthropic', { chunks: [text] });

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC268_SHOTS'];
  if (dir === undefined) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function openAdapt({ page, backend }: Desktop, { key = true, agreed = true } = {}) {
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  if (key) await c.ai.setKey('anthropic', 'fake-anthropic-key');
  if (key && agreed)
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title: '阳台番茄', markdown: BODY, source: 'mac-app' });
  await switchToV2(page);
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台番茄' }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', /create|adapt/);
  await page.keyboard.press('Alt+Meta+Digit2');
  await pane(page)
    .getByRole('tablist', { name: '平台' })
    .getByRole('tab', { name: /小紅書/ })
    .click();
  await showSideTab(page, 'AI');
  return { c, work };
}

test('v2 對話回覆排版粗體、清單與行內程式碼；HTML 和連結只是文字（QC-268 R8）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  await openAdapt(desktop);
  upstream.script(
    'anthropic',
    reply(
      '先看**光照**，再看 `搭架`：\n\n- 第一条\n- 第二条\n\n<img src=x onerror="document.title=1"> [说明](javascript:alert(1))',
    ),
  );
  await input(page).fill('怎么改？');
  await input(page).press('Enter');
  const said = panel(page).locator('.yj-a').last();
  await expect(said.locator('strong')).toHaveText('光照');
  await expect(said.locator('code').first()).toHaveText('搭架');
  await expect(said.locator('li')).toHaveText(['第一条', '第二条']);
  await expect(said).not.toContainText('**');
  await expect(said).toContainText('<img src=x');
  await expect(said.locator('img, a')).toHaveCount(0);
  await expect(said).toContainText('说明');
  await shot(page, 'r8-reply');
});

test('v2 對話記錄寫按下的指令；改回一樣的字說沒有改動（QC-268 R9）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { c, work } = await openAdapt(desktop);
  upstream.script('anthropic', reply('阳台番茄记'));
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/縮短標題' }).click();
  await expect(panel(page).locator('.yj-u__cmd')).toHaveText('/縮短標題');
  await expect(panel(page).locator('.yj-card[data-result="variant"]')).toContainText('已改寫標題');
  await shot(page, 'r9-command');

  upstream.script('anthropic', reply('阳台番茄记'));
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/縮短標題' }).click();
  await expect(panel(page).locator('.yj-u__cmd')).toHaveCount(2);
  // The server says so itself and writes nothing: no second result, and nothing to undo in it.
  await expect(panel(page).getByText('小红书标题没有改动')).toBeVisible();
  await expect(panel(page).locator('[data-result]')).toHaveCount(1);
  await expect(panel(page).getByRole('button', { name: '復原' })).toHaveCount(1);
  await shot(page, 'unchanged');
  expect((await c.variants.get(work.id, 'xiaohongshu')).title).toBe('阳台番茄记');
});

test('v2 單欄撤銷後對話又寫了同一欄：不再說已撤銷，也沒有重做（QC-268）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  const { c, work } = await openAdapt(desktop);
  const title = field(page, '標題');
  upstream.script(
    'anthropic',
    ok('anthropic', JSON.stringify({ xiaohongshu: { title: '四棵番茄的春天' } })),
  );
  await title.getByRole('button', { name: '優化標題' }).click();
  await expect(title.getByRole('textbox')).toHaveValue('四棵番茄的春天');
  await title.getByRole('button', { name: '撤銷' }).click();
  await expect(title).toContainText('已撤銷');
  await expect(title.getByRole('button', { name: '重做' })).toBeVisible();

  upstream.script('anthropic', reply('六平米种番茄'));
  await panel(page).locator('.yj-qa').getByRole('button', { name: '/縮短標題' }).click();
  await expect(title.getByRole('textbox')).toHaveValue('六平米种番茄');
  await expect(title.getByRole('button', { name: '重做' })).toHaveCount(0);
  await expect(title).not.toContainText('已撤銷');
  await expect(title).toContainText('AI 填入');
  // The write that was taken back is not counted again, with a 全部撤銷 that would do nothing.
  await expect(pane(page).locator('.fill-line')).not.toContainText('AI 填好');
  await expect(pane(page).getByRole('button', { name: '全部撤銷' })).toHaveCount(0);
  await shot(page, 'undone-then-written');
  expect((await c.variants.get(work.id, 'xiaohongshu')).title).toBe('六平米种番茄');
});

test('v2 第一次使用的告知完整換行，不用橫向捲動（QC-268 R7）', async ({ desktop }) => {
  const { page } = desktop;
  await openAdapt(desktop, { agreed: false });
  await field(page, '標籤').getByRole('button', { name: 'AI 填充' }).click();
  const dialog = page.getByRole('dialog', { name: '第一次用 Claude' });
  await expect(dialog).toBeVisible();
  const wide = await dialog
    .locator('*')
    .evaluateAll((all: { scrollWidth: number; clientWidth: number; className: string }[]) =>
      all
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    );
  expect(wide).toEqual([]);
  const box = await dialog.boundingBox();
  expect(box !== null && box.x >= 0 && box.x + box.width <= 1440).toBe(true);
  await shot(page, 'r7-notice');
});

test('v2 作品開著時在設定確認告知：回來就能用，不用重新載入（QC-268 R6）', async ({ desktop }) => {
  const { page, upstream } = desktop;
  await openAdapt(desktop, { key: false });
  const tags = field(page, '標籤');
  await expect(pane(page).locator('.v2-stage')).toContainText('還沒設定 AI');
  await shot(page, 'r6-before');

  await goTo(page, '設定');
  await page.getByRole('button', { name: 'AI 服務' }).first().click();
  await page.locator('.set-pv', { hasText: 'Claude' }).click();
  await page.getByLabel('Claude API 金鑰').fill('fake-anthropic-key');
  await page.getByRole('button', { name: '存到鑰匙圈' }).click();
  await page.getByRole('button', { name: '我已了解，啟用' }).click();
  await expect(page.getByRole('button', { name: '我已了解，啟用' })).toHaveCount(0);

  await page.getByRole('button', { name: /^已開 \d+ 個作品$/ }).click();
  await page
    .getByRole('menu', { name: '已開的作品' })
    .getByRole('menuitem', { name: /^阳台番茄/ })
    .click();
  await expect(pane(page).locator('.v2-stage')).not.toContainText('還沒設定 AI');
  await shot(page, 'r6-after');
  await page.keyboard.press('Alt+Meta+KeyE');
  await expect(page.getByRole('dialog', { name: 'AI 補齊' })).toBeVisible();
  await page.keyboard.press('Escape');
  upstream.script(
    'anthropic',
    ok('anthropic', JSON.stringify({ xiaohongshu: { tags: ['番茄', '阳台'] } })),
  );
  await tags.getByRole('button', { name: 'AI 填充' }).click();
  await expect(tags).toContainText('#番茄');
});
