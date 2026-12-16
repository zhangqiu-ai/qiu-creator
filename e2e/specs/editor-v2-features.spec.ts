import { expect, type Locator, type Page } from '@playwright/test';
import { createClient } from '../../packages/api-client/src/index.js';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { showSideTab, sideTabEl, toggleSideTab } from '../fixtures/side.js';
import { yejian } from '../fixtures/yejian.js';
import { toLineEnd } from '../fixtures/editor.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M3: the rest of the M0 feature map's 編輯器 (C) and 右側邊欄 (D)
 * rows, in v2 (editor-v2.spec has the toolbar, title, status bar, 問 AI and
 * the AI inspector). Each step names the rows it covers: conflict and save
 * failure from the status bar (C3, C13), tags and projects in 屬性 (C5, C6),
 * ⌘/ (C7), the slash menu and inserting from 素材 (C9, C10, D6), ⇧⌘K and 語氣
 * (C11), 歷史's comparison (D5), 提案 (D4), a 全文 prompt (D3), and the image
 * post and video editors (C14, C15).
 */

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
const side = (page: Page): Locator => pane(page).locator('section.side');
/** An inspector open: the inspector is the window's, so it may be open already. */
async function show(page: Page, name: string): Promise<void> {
  await showSideTab(page, name);
}

/** Select `text` in the visual editor as a person would (then the mouse comes up). */
async function select(page: Page, text: string): Promise<void> {
  const done = await page.evaluate<boolean>(`(() => {
    const root = document.querySelector('.tab-pane:not([hidden]) .qc-md-editor__content');
    root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.textContent.indexOf(${JSON.stringify(text)});
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + ${String(text.length)});
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      window.dispatchEvent(new MouseEvent('mouseup'));
      return true;
    }
    return false;
  })()`);
  expect(done).toBe(true);
}

async function toV2(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
}

async function open(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page
    .locator('.card-grid .wcard')
    .filter({ has: page.getByText(title, { exact: true }) })
    .first()
    .click();
  await expect(bar(page)).toContainText(title);
}

test('v2 文章：衝突與儲存、屬性標籤與項目、⌘/、斜線與素材插入、⇧⌘K、歷史比較、提案、全文指令（QC-161 M3）', async ({
  desktop,
}) => {
  test.setTimeout(240_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  await c.ai.prompts.create({ name: '文章摘要提取', content: '摘要 {全文}', scene: 'full' });
  await c.projects.create({ name: '城市散步', color: 5 });
  const work = await c.works.create({
    title: '京都散步',
    markdown: '第一段寫紅葉與寺廟。\n\n第二段寫竹林小徑。\n\n第三段寫鴨川。\n',
    source: 'mac-app',
  });
  await c.assets.upload({ data: await pngBytes(400, 300, '#9E4428'), filename: 'kyoto.png' });
  await toV2(page);
  await open(page, '京都散步');
  const md = async () => (await c.works.get(work.id)).markdown;

  await test.step('C5、C6：屬性裡加作品標籤與項目', async () => {
    await toggleSideTab(page, '屬性');
    const props = side(page).getByRole('complementary', { name: '屬性' });
    const tags = props.getByRole('group', { name: '標籤' });
    await tags.getByRole('textbox').fill('紅葉');
    await tags.getByRole('textbox').press('Enter');
    await expect.poll(async () => (await c.works.get(work.id)).tags).toEqual(['紅葉']);
    await props.getByRole('button', { name: /項目/ }).last().click();
    await page.getByRole('option', { name: /城市散步/ }).click();
    await expect.poll(async () => (await c.works.get(work.id)).project_ids?.length ?? 0).toBe(1);
    await page.keyboard.press('Escape');
    await expect(props).toContainText('城市散步');
    await toggleSideTab(page, '屬性');
  });

  await test.step('C7：⌘/ 切換視覺與源碼，狀態列跟著', async () => {
    await content(page).getByText('第三段寫鴨川。').click();
    await page.keyboard.press('Meta+Slash');
    await expect(status(page).getByRole('radio', { name: '源碼' })).toBeChecked();
    await page.keyboard.press('Meta+Slash');
    await expect(status(page).getByRole('radio', { name: '視覺' })).toBeChecked();
  });

  await test.step('C10：空行 / 叫出插入指令，插入分隔線', async () => {
    const para = content(page).locator('p', { hasText: '第三段寫鴨川。' });
    const box = await para.boundingBox();
    await para.click({ position: { x: (box?.width ?? 10) - 4, y: (box?.height ?? 10) / 2 } });
    await page.keyboard.press('Enter');
    await page.keyboard.press('/');
    const list = page.getByRole('listbox', { name: '插入指令' });
    await expect(list.getByRole('option')).toHaveCount(3);
    await page.keyboard.type('分隔');
    await page.keyboard.press('Enter');
    await expect.poll(md).toMatch(/第三段寫鴨川。\n\n---\n/);
  });

  await test.step('C9、D6：素材檢查器 ↩ 把圖片插到游標處', async () => {
    await content(page).getByText('第一段寫紅葉與寺廟。').click();
    await toggleSideTab(page, '素材');
    await pane(page).locator('.v2-assets-side__seg').getByRole('radio', { name: '素材' }).click();
    const drawer = side(page).getByRole('complementary', { name: '素材抽屜' });
    await drawer.getByRole('option').first().focus();
    await page.keyboard.press('Enter');
    await expect.poll(md).toMatch(/!\[[^\]]*\]\(assets\/kyoto\.png\)/);
    await toggleSideTab(page, '素材');
  });

  await test.step('C11：⇧⌘K 從選取直接打開 Prompt；語氣在問 AI 裡輸入', async () => {
    await select(page, '第二段寫竹林小徑');
    await expect(page.getByRole('toolbar', { name: 'AI 工具' })).toBeVisible();
    await page.keyboard.press('Meta+Shift+KeyK');
    const ask = page.getByRole('dialog', { name: '問 AI' });
    await expect(ask.getByRole('listbox', { name: 'Prompt' })).toBeVisible();
    // esc: Prompt goes back to 問 AI's list, its first action focused; esc again closes it.
    await page.keyboard.press('Escape');
    const list = page.getByRole('toolbar', { name: '問 AI' });
    await expect(list.getByRole('button', { name: '潤色' })).toBeFocused();
    // 語氣 from the keys: its field takes the focus, and esc goes back to the list.
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
    await expect(list.getByRole('button', { name: '語氣' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: '語氣' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(list.getByRole('button', { name: '潤色' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(ask).toBeHidden();
    await content(page).getByText('第二段寫竹林小徑。').click({ clickCount: 3 });
    await page
      .getByRole('toolbar', { name: 'AI 工具' })
      .getByRole('button', { name: '問 AI' })
      .click();
    await page
      .getByRole('toolbar', { name: '問 AI' })
      .getByRole('button', { name: '語氣' })
      .click();
    const tone = page.getByRole('textbox', { name: '語氣' });
    await expect(tone).toBeVisible();
    upstream.script('anthropic', ok('anthropic', '第二段寫竹林小徑，風很輕。'));
    await tone.fill('輕鬆');
    await tone.press('Enter');
    await expect.poll(md).toContain('風很輕');
  });

  await test.step('C3、C13：衝突在狀態列，按「比較」打開處理；比對並合併的橫幅照舊', async () => {
    // The written diff from 語氣 closes first, as v1's does (a click in the text, esc).
    await content(page).click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Escape');
    await expect(pane(page).locator('.inline-ai__diff')).toHaveCount(0);
    await content(page).locator('p').first().click();
    await toLineEnd(page);
    await page.keyboard.type('我的修改');
    const now = await c.works.get(work.id);
    await c.works.patch(work.id, {
      base_revision: now.current_revision_id,
      markdown: `${now.markdown}別處的修改\n`,
    });
    await pane(page).getByRole('button', { name: '比對並合併' }).click();
    // The conflict dialog opens on the 409 (it cannot be dismissed without a choice); the
    // status bar says 衝突 and has 對照 to open it again.
    await expect(page.getByRole('dialog', { name: '版本衝突' })).toBeVisible();
    await expect(status(page)).toContainText('衝突');
    await expect(status(page).getByRole('button', { name: '對照' })).toHaveCount(1);
  });
});

test('v2 歷史比較、提案、全文指令（QC-161 M3：D3、D4、D5）', async ({ desktop }) => {
  test.setTimeout(180_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  await c.ai.prompts.create({ name: '文章摘要提取', content: '摘要 {全文}', scene: 'full' });
  const work = await c.works.create({
    title: '京都散步',
    markdown: '第一段寫紅葉。\n\n第二段寫竹林在往裡走。\n',
    source: 'mac-app',
  });
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: '第一段寫紅葉與寺廟。\n\n第二段寫竹林在往裡走。\n',
  });
  await toV2(page);
  await open(page, '京都散步');

  await test.step('D5：歷史點一列，和目前版本逐行比較', async () => {
    await toggleSideTab(page, '歷史');
    const history = side(page).getByRole('complementary', { name: '版本歷史' });
    await history.getByRole('button', { name: /^r1/ }).click();
    const diff = history.getByLabel('與目前版本的差異');
    await expect(diff.locator('ins, del')).not.toHaveCount(0);
    await expect(history.getByRole('button', { name: '恢復此版本' })).toBeEnabled();
  });

  await test.step('D3：全文指令的結果另外顯示，正文不變', async () => {
    await toggleSideTab(page, 'AI');
    // 頁間 (QC-209): the 全文 prompt is in its / list.
    const ai = yejian(page);
    const before = await c.works.get(work.id);
    upstream.script('anthropic', ok('anthropic', '一句話：京都的紅葉與竹林。'));
    await ai.getByRole('textbox', { name: '交代這篇作品' }).click();
    await page.keyboard.type('/');
    await page
      .getByRole('listbox', { name: '指令' })
      .getByRole('option', { name: /文章摘要提取/ })
      .click();
    const cards = ai.getByRole('region', { name: '全文結果' }).getByRole('article');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('京都的紅葉與竹林');
    expect((await c.works.get(work.id)).current_revision_id).toBe(before.current_revision_id);
  });

  await test.step('D4：有待處理提案才出現「提案」檢查器，就地採用', async () => {
    const token = backend.tokens.create({ name: '寫作助手', scopes: ['read', 'propose'] });
    const agent = createClient({ baseUrl: backend.baseUrl, token: token.secret });
    const now = await c.works.get(work.id);
    await agent.proposals.create(
      work.id,
      {
        base_revision: now.current_revision_id,
        markdown: now.markdown.replace('竹林在往裡走', '竹林再往裡走'),
        note: '修正錯字。',
      },
      { idempotencyKey: 'm3-v2-proposal' },
    );
    // QC-191: 提案 is a tab of the sidebar's head while proposals wait.
    await expect(sideTabEl(page, '提案')).toHaveCount(1, { timeout: 15_000 });
    await toggleSideTab(page, '提案');
    await side(page).getByRole('button', { name: '採用', exact: true }).click();
    // An agent's text is converted to the default script (Simplified) by the service.
    await expect
      .poll(async () => (await c.works.get(work.id)).markdown)
      .toMatch(/竹林再往[裡里]走/);
    await expect(sideTabEl(page, '提案')).toHaveCount(0);
  });
});

test('v2 貼圖與視頻編輯器：沒有頁首列，屬性、狀態列與作品內容照舊（QC-161 M3：C14、C15）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const images: string[] = [];
  for (const color of ['#9E4428', '#3E4A57'])
    images.push(
      (await c.assets.upload({ data: await pngBytes(800, 1000, color), filename: `${color}.png` }))
        .asset.id,
    );
  const post = await c.works.create({ title: '周末拍的早餐', type: 'image', source: 'mac-app' });
  await c.works.patch(post.id, {
    base_revision: post.current_revision_id,
    images,
    cover: { asset_id: images[0] ?? '' },
  });
  await c.works.create({ title: '厨房一镜到底', type: 'video', source: 'mac-app' });
  await toV2(page);

  await test.step('C14：貼圖的圖片格、標題字數、封面照舊；類型與版本在屬性', async () => {
    await open(page, '周末拍的早餐');
    await expect(pane(page).locator('.editor__bar')).toHaveCount(0);
    await expect(pane(page).locator('.post__doc')).toBeVisible();
    await expect(pane(page).locator('#post-img-' + (images[0] ?? ''))).toBeVisible();
    await expect(status(page)).toContainText('已儲存');
    await show(page, '屬性');
    const props = side(page).getByRole('complementary', { name: '屬性' });
    await expect(props).toContainText('貼圖');
    await expect(props).toContainText('r2');
    // The same conversation as an article's (QC-268's approved prototype).
    await expect(sideTabEl(page, 'AI')).toBeVisible();
  });

  await test.step('C15：視頻作品打開，沒有頁首列；屬性說是視頻', async () => {
    await open(page, '厨房一镜到底');
    await expect(pane(page).locator('.editor__bar')).toHaveCount(0);
    await expect(pane(page).locator('main.vw')).toBeVisible();
    await expect(status(page)).toContainText('已儲存');
    await show(page, '屬性');
    await expect(side(page).getByRole('complementary', { name: '屬性' })).toContainText('視頻');
  });
});
