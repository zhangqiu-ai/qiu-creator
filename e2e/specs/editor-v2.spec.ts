import { expect, type Locator, type Page } from '@playwright/test';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { expectSideOn, toggleSideTab } from '../fixtures/side.js';
import { rewriteReply, yejian, yejianWritten } from '../fixtures/yejian.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M3: the v2 text and inspectors (PT-20261130-003 V-01, V-02, the
 * 檢查器 board and the collapse board ③), on what v1 does (M0 feature map C
 * and D). The title is the text's first line; the toolbar is the app's own and
 * folds into 「更多」 by its width; 視覺／源碼, the words selected and the save
 * time are in the status bar; 屬性 holds 狀態, tags, projects and the version;
 * the selection bar is 粗體 斜體 連結 | 問 AI | 更多 and 問 AI lists the AI
 * actions; AI writes into the text, the AI inspector says what it wrote and
 * undoes it; 提取發布資料 goes to 適配 and presses its extract button; 歷史's
 * rows restore; 素材 is three across and the arrows follow.
 */

const BODY = [
  '今年春天，我在六平米的阳台上种了四棵番茄。',
  '',
  '这篇把选种、育苗、搭架和授粉的过程整理出来。',
  '',
  '三月中旬播种，第七天出芽，第二十天移进大盆。',
  '',
].join('\n');

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const format = (page: Page): Locator => pane(page).getByRole('toolbar', { name: '格式' });
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
const side = (page: Page): Locator => pane(page).locator('section.side');
const selectionBar = (page: Page): Locator => page.getByRole('toolbar', { name: 'AI 工具' });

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
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      window.dispatchEvent(new MouseEvent('mouseup'));
      return true;
    }
    return false;
  })()`);
  expect(done).toBe(true);
}

test('v2 正文與檢查器：標題、工具列、狀態列、屬性、問 AI、AI 寫入與撤銷、歷史恢復、素材（QC-161 M3）', async ({
  desktop,
}) => {
  test.setTimeout(240_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const project = await c.projects.create({ name: '阳台种菜', color: 3 });
  const work = await c.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: BODY,
    source: 'mac-app',
    project_ids: [project.id],
    tags: ['番茄'],
  });
  // r2, so 歷史 has an older one to restore.
  await c.works.patch(work.id, {
    base_revision: work.current_revision_id,
    markdown: `${BODY}四月搭架。\n`,
  });
  for (const color of ['#9E4428', '#3E4A57', '#7A6A58', '#A86522', '#5E4130'])
    await c.assets.upload({ data: await pngBytes(400, 300, color), filename: `${color}.png` });

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: work.title }).first().click();
  await expect(content(page)).toContainText('四月搭架');
  const md = async () => (await c.works.get(work.id)).markdown;

  await test.step('標題是正文第一行：改了就存，↩ 進正文；沒有頁首列', async () => {
    await expect(pane(page).locator('.editor__bar')).toHaveCount(0);
    const title = pane(page).getByRole('textbox', { name: '標題', exact: true });
    await expect(title).toHaveValue(work.title);
    await title.fill('阳台种番茄的第一个夏天（修订）');
    await expect
      .poll(async () => (await c.works.get(work.id)).title)
      .toBe('阳台种番茄的第一个夏天（修订）');
    await title.press('Enter');
    await expect(content(page)).toBeFocused();
    await expect(bar(page)).toContainText('（修订）');
  });

  await test.step('工具列：粗體、段落樣式、清單、復原，都是視覺編輯器自己的指令', async () => {
    await expect(format(page).getByRole('button', { name: '撤銷' })).toBeVisible();
    await select(page, '第七天出芽');
    await format(page).getByRole('button', { name: '粗體', exact: true }).click();
    await expect
      .poll(async () => (await c.works.get(work.id)).markdown)
      .toContain('**第七天出芽**');
    await expect(format(page).getByRole('button', { name: '粗體', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await format(page).getByRole('button', { name: '撤銷' }).click();
    await expect.poll(async () => (await c.works.get(work.id)).markdown).not.toContain('**');
    await select(page, '这篇把选种');
    const block = format(page).getByRole('combobox', { name: '段落' });
    const plainWidth = (await block.boundingBox())?.width ?? 0;
    await block.click();
    await page.getByRole('option', { name: '標題 2' }).click();
    await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('## 这篇把选种');
    // In a heading the button names it, at the same width (folding measures this button).
    await expect(block).toContainText('標題 2');
    expect((await block.boundingBox())?.width ?? 0).toBeCloseTo(plainWidth, 0);
    await format(page).getByRole('button', { name: '撤銷' }).click();
    await select(page, '三月中旬播种');
    await format(page).getByRole('button', { name: '清單', exact: true }).click();
    await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('- 三月中旬');
    await format(page).getByRole('button', { name: '撤銷' }).click();
    await expect
      .poll(async () => (await c.works.get(work.id)).markdown)
      .not.toContain('- 三月中旬');
    // 斜體 and 底線 from the bar; 行內程式碼 from 「更多」, which has the rest of v1's toolbar.
    await select(page, '第二十天移进大盆');
    await format(page).getByRole('button', { name: '斜體', exact: true }).click();
    await expect.poll(md).toContain('*第二十天移进大盆*');
    await format(page).getByRole('button', { name: '斜體', exact: true }).click();
    await format(page).getByRole('button', { name: '底線', exact: true }).click();
    await expect.poll(md).toContain('<u>第二十天移进大盆</u>');
    await format(page).getByRole('button', { name: '底線', exact: true }).click();
    await expect.poll(md).not.toContain('<u>');
    await format(page).getByRole('button', { name: '更多', exact: true }).click();
    for (const name of ['行內程式碼', '待辦清單', '表格', '程式碼區塊', '分隔線'])
      await expect(page.getByRole('menuitem', { name })).toBeVisible();
    await page.getByRole('menuitem', { name: '行內程式碼' }).click();
    await expect.poll(md).toContain('`第二十天移进大盆`');
    await format(page).getByRole('button', { name: '撤銷' }).click();
    await expect.poll(md).not.toContain('`');
    // 連結 opens MDXEditor's link dialog on the selection.
    await select(page, '第七天出芽');
    await format(page).getByRole('button', { name: '連結', exact: true }).click();
    await expect(page.locator('[class*="linkDialogEditForm"]')).toBeVisible();
    await page.keyboard.press('Escape');
    // 插入: 從素材庫 and 上傳圖片, as v1's 插入 menu.
    await format(page).getByRole('button', { name: /^插入/ }).click();
    await expect(page.getByRole('menuitem', { name: /從素材庫/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /上傳圖片/ })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('狀態列：已選取字數、視覺／源碼切換、儲存時間', async () => {
    await select(page, '第七天出芽');
    await expect(status(page)).toContainText('已選取 5 字');
    await expect(status(page)).toContainText(/已儲存\s*\d\d:\d\d/);
    await status(page).getByRole('radio', { name: '源碼' }).click();
    await expect(pane(page).locator('textarea.qc-md-editor__source')).toBeVisible();
    // Source mode: the format commands are off, 插入 still works.
    await expect(format(page).getByRole('button', { name: '粗體', exact: true })).toBeDisabled();
    await expect(format(page).getByRole('button', { name: /^插入/ })).toBeEnabled();
    await status(page).getByRole('radio', { name: '視覺' }).click();
    await expect(content(page)).toBeVisible();
    await expect(format(page).getByRole('button', { name: '粗體', exact: true })).toBeEnabled();
  });

  await test.step('屬性：狀態立即存；版本連到歷史；歷史的列可直接恢復（先確認）', async () => {
    await toggleSideTab(page, '屬性');
    const props = side(page).getByRole('complementary', { name: '屬性' });
    await props.getByRole('combobox', { name: '狀態' }).click();
    await page.getByRole('option', { name: '待審核' }).click();
    await expect.poll(async () => (await c.works.get(work.id)).status).toBe('in_review');
    await expect(bar(page)).toContainText('待審核');
    await props.getByRole('button', { name: '在「歷史」查看' }).click();
    await expectSideOn(page, '歷史');
    const history = side(page).getByRole('complementary', { name: '版本歷史' });
    const before = (await c.works.revisions(work.id)).items.length;
    await history.getByRole('button', { name: '恢復 r1', exact: true }).click();
    const confirm = history.getByRole('alertdialog', { name: '確認恢復' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: '確認恢復' }).click();
    await expect.poll(async () => (await c.works.revisions(work.id)).items.length).toBe(before + 1);
    expect((await c.works.revisions(work.id)).items[0]?.source).toBe('restore');
    await expect(content(page)).not.toContainText('四月搭架');
  });

  await test.step('選取工具列：粗體 斜體 連結 | 問 AI | 更多；問 AI 列出 AI 動作', async () => {
    // On the first paragraph there is no room above without covering the title: it goes below.
    await select(page, '今年春天');
    await expect(selectionBar(page)).toBeVisible();
    const titleBox = await pane(page)
      .getByRole('textbox', { name: '標題', exact: true })
      .boundingBox();
    const barBox = await selectionBar(page).boundingBox();
    const titleBottom = (titleBox?.y ?? 0) + (titleBox?.height ?? 0);
    expect(barBox?.y ?? 0).toBeGreaterThanOrEqual(titleBottom - 1);
    await page.keyboard.press('Escape');
    await select(page, '第七天出芽');
    await expect(selectionBar(page)).toBeVisible();
    for (const name of ['粗體', '斜體', '連結', '問 AI', '更多'])
      await expect(selectionBar(page).getByRole('button', { name, exact: true })).toBeVisible();
    await selectionBar(page).getByRole('button', { name: '問 AI', exact: true }).click();
    const ask = page.getByRole('toolbar', { name: '問 AI' });
    await expect(ask).toBeVisible();
    for (const name of ['潤色', '擴寫', '縮寫', '語氣', '配圖'])
      await expect(ask.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(ask.getByRole('button', { name: /^Prompt…/ })).toHaveAttribute(
      'aria-keyshortcuts',
      'Meta+Shift+K',
    );
    // 潤色 writes into the text at once (決策 2026-11-28).
    upstream.script('anthropic', ok('anthropic', '第七天冒出两片子叶'));
    await ask.getByRole('button', { name: '潤色', exact: true }).click();
    await expect
      .poll(async () => (await c.works.get(work.id)).markdown)
      .toContain('第七天冒出两片子叶');
    expect((await c.works.revisions(work.id)).items[0]?.source).toBe('ai_accepted');
  });

  await test.step('AI 檢查器：作用範圍、已寫入正文（差異、撤銷、快照在歷史）、建議直接執行', async () => {
    await toggleSideTab(page, 'AI');
    // 頁間 (QC-209): the toolbar's write has its card there.
    const ai = yejian(page);
    const written = ai.getByRole('status', { name: '已寫入正文' });
    await expect(written).toContainText('寫入前已留快照');
    await expect(written.locator('ins')).not.toHaveCount(0);
    await written.getByRole('button', { name: /撤銷|復原/ }).click();
    await expect.poll(async () => (await c.works.get(work.id)).markdown).not.toContain('两片子叶');
    expect((await c.works.revisions(work.id)).items[0]?.source).toBe('restore');
    // No caret in the text (the undo above reloaded it): the round's target is the whole text,
    // and /縮寫 asks 「改寫全文？」 first (M4). A caret alone would make it its paragraph.
    await expect(ai.getByRole('button', { name: /^本輪目標/ })).toContainText('原稿 · 全文');
    upstream.script(
      'anthropic',
      rewriteReply(
        'anthropic',
        '春天在阳台种了四棵番茄。\n\n选种、育苗、搭架、授粉。\n\n三月播种，二十天移盆。',
      ),
    );
    const before = (await c.works.get(work.id)).markdown;
    const callsBefore = upstream.for('anthropic').length;
    const shorten = ai.locator('.yj-qa').getByRole('button', { name: '/縮寫', exact: true });
    await shorten.click();
    const ask = ai.getByRole('alertdialog', { name: '改寫全文確認' });
    await expect(ask).toContainText(/改寫全文（\d+ 字）？/);
    await expect(ask.getByRole('button', { name: /^改寫全文/ })).toBeFocused();
    // Esc: nothing goes out, the press is back where it was.
    await page.keyboard.press('Escape');
    await expect(ask).toHaveCount(0);
    await expect(shorten).toBeFocused();
    expect(upstream.for('anthropic')).toHaveLength(callsBefore);
    expect((await c.works.get(work.id)).markdown).toBe(before);
    // ↩ on 改寫全文 sends it.
    await shorten.click();
    await expect(ask.getByRole('button', { name: /^改寫全文/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await c.works.get(work.id)).markdown).toContain('二十天移盆');
    await expect(yejianWritten(page)).toBeVisible();
  });

  await test.step('/提取發布資料（創作中）：切到適配，按下那裡的 AI 智能完善', async () => {
    // 頁間 (QC-209): in 創作 the command goes to 適配's own button (in 適配 it runs in 頁間).
    const ai = yejian(page);
    await ai.getByRole('textbox', { name: '交代這篇作品' }).click();
    await page.keyboard.type('/');
    await page
      .getByRole('listbox', { name: '指令' })
      .getByRole('option', { name: /提取發布資料/ })
      .click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    // The first time, the extract button explains what it sends before anything goes out.
    await expect(page.getByRole('dialog', { name: '第一次用 AI 智能完善' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  });

  await test.step('素材：三欄，方向鍵照著欄走（↩ 插入在 editor-v2-features）', async () => {
    // QC-169: the tab being left must not share the height with the one opening, which
    // then jumped to the full height: the drawer's box is the same from its first frame.
    await page.evaluate(`(() => {
      window.__drawerBoxes = [];
      const t0 = performance.now();
      const frame = () => {
        const d = document.querySelector('#asset-drawer');
        if (d !== null) {
          const b = d.getBoundingClientRect();
          window.__drawerBoxes.push(Math.round(b.y) + ',' + Math.round(b.height));
        }
        if (performance.now() - t0 < 800) requestAnimationFrame(frame);
        else window.__drawerBoxesDone = true;
      };
      requestAnimationFrame(frame);
    })()`);
    await toggleSideTab(page, '素材');
    await pane(page).locator('.v2-assets-side__seg').getByRole('radio', { name: '素材' }).click();
    const drawer = side(page).getByRole('complementary', { name: '素材抽屜' });
    const tiles = drawer.getByRole('option');
    await expect(tiles).toHaveCount(5);
    const top = async (i: number) => Math.round((await tiles.nth(i).boundingBox())?.y ?? 0);
    expect(await top(1)).toBe(await top(0));
    expect(await top(2)).toBe(await top(0));
    expect(await top(3)).toBeGreaterThan(await top(0));
    await expect.poll(() => page.evaluate<boolean>('window.__drawerBoxesDone === true')).toBe(true);
    const boxes = await page.evaluate<string[]>('window.__drawerBoxes');
    expect(boxes.length).toBeGreaterThan(3);
    expect([...new Set(boxes)], 'the drawer never moves or resizes while it opens').toHaveLength(1);
    await tiles.first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(tiles.nth(3)).toBeFocused();
  });

  await test.step('窄：檢查器開著時工具列收進「更多」，沒有橫向捲軸', async () => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await toggleSideTab(page, '屬性');
    const strip = pane(page).locator('.v2-edtb');
    await expect
      .poll(() =>
        strip.evaluate((n) => {
          const el = n as unknown as { scrollWidth: number; clientWidth: number };
          return el.scrollWidth - el.clientWidth;
        }),
      )
      .toBeLessThanOrEqual(0);
    await expect(format(page).getByRole('button', { name: '底線', exact: true })).toHaveCount(0);
    // Folded, a mark still says whether it is on.
    // The whole text was shortened above: 二十天 is in what 縮寫 wrote.
    await select(page, '二十天');
    await format(page).getByRole('button', { name: '更多', exact: true }).click();
    const underline = page.getByRole('menuitemcheckbox', { name: /^底線/ });
    await expect(underline).toHaveAttribute('aria-checked', 'false');
    await underline.click();
    await expect.poll(md).toContain('<u>二十天</u>');
    // A checkbox item: the menu stays open and the item now says it is on.
    await expect(underline).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
  });
});
