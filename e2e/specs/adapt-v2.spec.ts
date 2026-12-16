import { expect, type Locator, type Page } from '@playwright/test';
import { createClient } from '../../packages/api-client/src/index.js';
import type { Platform } from '../../packages/contracts/src/index.js';
import { ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { test } from '../fixtures/desktop.js';
import { toLineEnd } from '../fixtures/editor.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-161 M4: 適配 in v2 (PT-20261130-003 V-03, V-04, V-05; M0 feature map E1,
 * E3 to E8), against a fake Claude (no request leaves the machine;
 * CREATORHUB_HOME is temporary):
 * - the platform tabs go across the work and say how far each is; the text
 *   is a read-only reference with 編輯原稿; the status bar names the platform
 *   shown first, with what is missing and what is over;
 * - a field set by the person says 已手改, one an agent set says Agent 已改;
 *   跟隨原稿／自訂 and 改回跟隨原稿;
 * - AI 補齊 (QC-268) leaves what the person wrote unticked, 全部撤銷 undoes the
 *   run but keeps a field changed since; 優化標題 and 縮到 N 字 write the field
 *   and can be undone;
 * - 同步到其他平台 works out the impact first, fills blank fields only,
 *   keeps or replaces the others one by one, and each platform is undone on
 *   its own.
 */

const BODY = [
  '今年春天，我在六平米的阳台上种了四棵番茄。最开始只是想试试，没想到一个夏天收了二十斤。',
  '这篇把选种、育苗、搭架和授粉的过程整理出来，每一步我都踩过坑。先说结论：光照比肥料重要，搭架要趁早。',
  '三月中旬播种，用的是育苗块和一个旧鞋盒。第七天出芽，第二十天移进大盆。',
].join('\n\n');
const MY_TITLE = '阳台番茄一个夏天二十斤';
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const stage = (page: Page): Locator => pane(page).locator('.v2-stage');
const field = (page: Page, name: string): Locator =>
  stage(page).getByRole('region', { name, exact: true });
const platforms = (page: Page): Locator =>
  pane(page).locator('.v2-platbar').getByRole('tablist', { name: '平台' });
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function open(desktop: Desktop) {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const created = await c.works.create({
    title: '阳台种番茄的第一个夏天',
    markdown: BODY,
    source: 'mac-app',
    tags: ['阳台种菜', '番茄'],
  });
  const work = created.id;
  const patch = async (platform: Platform, input: object, client = c) => {
    const v = await client.variants.get(work, platform);
    return client.variants.patch(work, platform, { base_revision: v.revision, ...input });
  };
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  return { c, work, patch };
}

test('v2 適配：平台列、唯讀原稿、手改與 Agent 標記、跟隨原稿、AI 補齊與撤銷、優化標題、縮短（QC-161 M4）', async ({
  desktop,
}) => {
  test.setTimeout(180_000);
  const { page, backend, upstream } = desktop;
  const { c, work, patch } = await open(desktop);
  await patch('wechat_mp', { title: MY_TITLE });
  const agent = createClient({
    baseUrl: backend.baseUrl,
    token: backend.tokens.create({ name: 'Codex', scopes: ['read', 'write'] }).secret,
  });
  await patch('douyin', { title: '番茄日记' }, agent);

  await test.step('E1：平台橫跨工作區，各自說填到哪裡；原稿唯讀，編輯原稿回創作', async () => {
    await expect(platforms(page).getByRole('tab')).toHaveCount(4);
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
    await expect(platforms(page).getByRole('tab', { name: /公眾號/ })).toContainText(
      /差 \d 項|缺(標題|摘要|標籤|封面)/,
    );
    // QC-215: the original is not a column; 查看原稿 opens it, read-only, beside the form.
    await expect(pane(page).locator('main')).toBeHidden();
    await stage(page).getByRole('button', { name: '查看原稿' }).click();
    const source = pane(page).getByRole('group', { name: '原稿參考 · 唯讀' });
    await expect(source).toBeVisible();
    await expect(pane(page).locator('.qc-md-editor__content')).toHaveAttribute(
      'contenteditable',
      'false',
    );
    await expect(pane(page).locator('.v2-edtb')).toHaveCount(0);
    await source.getByRole('button', { name: '編輯原稿' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await expect(pane(page).locator('.qc-md-editor__content')).toHaveAttribute(
      'contenteditable',
      'true',
    );
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    // QC-203: the status bar has no platform summary (the tabs above say each one's state); what
    // stays is the draft's version and the save state on the right.
    await expect(status(page).locator('.v2-status__left')).toHaveText('');
    await expect(status(page).locator('[data-platform-icon]')).toHaveCount(0);
    for (const name of ['小紅書', '公眾號', '抖音', '視頻號'])
      await expect(status(page)).not.toContainText(name);
    await expect(status(page).locator('.v2-status__right')).toContainText(/原稿 r\d+/);
    await expect(status(page).locator('.v2-status__right')).toContainText('已儲存');
  });

  await test.step('E3、E5：已手改、Agent 已改；跟隨原稿／自訂；改回跟隨原稿', async () => {
    await expect(field(page, '標題')).toContainText('已手改');
    await expect(field(page, '標題').getByRole('textbox', { name: '標題' })).toHaveValue(MY_TITLE);
    await platforms(page).getByRole('tab', { name: /抖音/ }).click();
    await expect(field(page, '標題')).toContainText('Agent 已改');
    // QC-215: the source choice lives in the field tools strip, for the field in focus.
    await field(page, '標題').getByRole('textbox', { name: '標題' }).focus();
    await pane(page)
      .getByRole('toolbar', { name: '平台欄位工具' })
      .getByRole('combobox', { name: '標題來源' })
      .click();
    await page.getByRole('option', { name: '跟隨原稿' }).click();
    await expect.poll(async () => (await c.variants.get(work, 'douyin')).title_source).toBe('work');
    await expect(field(page, '標題').getByRole('textbox', { name: '標題' })).toHaveValue(
      '阳台种番茄的第一个夏天',
    );
    // Tags of their own, then back to the work's.
    await field(page, '標籤').getByRole('textbox', { name: '輸入標籤' }).fill('新手');
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await c.variants.get(work, 'douyin')).tags_source)
      .toBe('override');
    await field(page, '標籤').getByRole('button', { name: '標籤的更多動作' }).click();
    await page.getByRole('menuitem', { name: '改回跟隨原稿' }).click();
    await expect.poll(async () => (await c.variants.get(work, 'douyin')).tags_source).toBe('work');
    await platforms(page)
      .getByRole('tab', { name: /公眾號/ })
      .click();
  });

  await test.step('E7：AI 補齊只填缺的欄位；全部撤銷保留之後改過的欄位', async () => {
    upstream.script(
      'anthropic',
      json({ wechat_mp: { summary: '六平米阳台、四棵番茄，一个夏天收了二十斤。' } }),
    );
    await page.keyboard.press('Alt+Meta+KeyE');
    const plan = page.getByRole('dialog', { name: 'AI 補齊' });
    await plan.getByRole('button', { name: '開始填 1 項' }).click();
    await expect(field(page, '摘要').getByRole('textbox', { name: '摘要' })).toHaveValue(
      '六平米阳台、四棵番茄，一个夏天收了二十斤。',
    );
    upstream.script('anthropic', json({ wechat_mp: { tags: ['阳台种菜', '番茄', '新手园艺'] } }));
    await field(page, '標籤').getByRole('button', { name: '補標籤' }).click();
    await expect(field(page, '標籤')).toContainText('#新手园艺');
    // 標題 was the person's: left as it was.
    await expect(field(page, '標題').getByRole('textbox', { name: '標題' })).toHaveValue(MY_TITLE);
    await expect(field(page, '摘要')).toContainText('AI 填入');
    // 全部撤銷 takes the last run back; 摘要, of the run before and changed since, stays.
    const summary = field(page, '摘要').getByRole('textbox', { name: '摘要' });
    await summary.click();
    await toLineEnd(page);
    await page.keyboard.type('附工具清单。');
    await expect
      .poll(async () => (await c.variants.get(work, 'wechat_mp')).summary)
      .toContain('附工具清单');
    await stage(page).getByRole('button', { name: '全部撤銷' }).click();
    await expect
      .poll(async () => (await c.variants.get(work, 'wechat_mp')).tags_source)
      .toBe('work');
    expect((await c.variants.get(work, 'wechat_mp')).summary).toContain('附工具清单');
    await expect(summary).toHaveValue(/附工具清单/);
  });

  await test.step('E3：欄位下有自己的 AI 按鈕（QC-268）；聚焦標題後也能由頁間 /縮短標題 寫入並可撤銷', async () => {
    const title = field(page, '標題');
    await expect(title.getByRole('button', { name: '優化標題' })).toBeVisible();
    await showSideTab(page, 'AI');
    const yj = page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
    await title.getByRole('textbox', { name: '標題' }).click();
    await expect(yj.getByRole('button', { name: /^本輪目標/ })).toContainText('公眾號 · 標題');
    upstream.script(
      'anthropic',
      streamed('anthropic', { chunks: ['六平米阳台，一个夏天收了二十斤番茄'] }),
    );
    await yj.getByRole('button', { name: '/縮短標題' }).click();
    await expect(title.getByRole('textbox', { name: '標題' })).toHaveValue(
      '六平米阳台，一个夏天收了二十斤番茄',
    );
    await expect(title).toContainText('AI 填入');
    await title.getByRole('button', { name: '撤銷' }).click();
    await expect(title.getByRole('textbox', { name: '標題' })).toHaveValue(MY_TITLE);
    await expect(title.getByRole('button', { name: '重做' })).toBeVisible();
    await expect
      .poll(async () => (await c.variants.get(work, 'wechat_mp')).field_marks.title)
      .toBe('user');
  });

  await test.step('E4：摘要超出建議時聚焦摘要，頁間切換為 /縮短摘要 並寫入', async () => {
    await patch('wechat_mp', { summary: `${'番茄'.repeat(70)}。` });
    await expect(field(page, '摘要')).toContainText('超出 21 字（建議）');
    await expect(field(page, '摘要').getByRole('button', { name: '縮到 120 字' })).toBeVisible();
    const yj = page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
    await field(page, '摘要').getByRole('textbox', { name: '摘要' }).click();
    await expect(yj.getByRole('button', { name: /^本輪目標/ })).toContainText('公眾號 · 摘要');
    upstream.script(
      'anthropic',
      streamed('anthropic', { chunks: ['六平米阳台，四棵番茄，二十斤。'] }),
    );
    await yj.getByRole('button', { name: '/縮短摘要' }).click();
    await expect(field(page, '摘要').getByRole('textbox', { name: '摘要' })).toHaveValue(
      '六平米阳台，四棵番茄，二十斤。',
    );
    await expect(field(page, '摘要')).not.toContainText('超出');
  });

  await test.step('E3、E5：v2 沒有 AI 候選標題與建議與常用鈕；聚焦標籤由頁間 /補標籤 寫入', async () => {
    const title = field(page, '標題');
    await expect(title.getByRole('button', { name: 'AI 候選標題' })).toHaveCount(0);
    await expect(title.getByRole('listbox')).toHaveCount(0);

    const tags = field(page, '標籤');
    await expect(tags.getByRole('button', { name: /建議與常用/ })).toHaveCount(0);
    const yj = page.getByRole('complementary', { name: 'AI，作品 AI 助手' });
    await tags.getByRole('textbox', { name: '輸入標籤' }).click();
    await expect(yj.getByRole('button', { name: /^本輪目標/ })).toContainText('公眾號 · 標籤');
    upstream.script('anthropic', streamed('anthropic', { chunks: ['阳台, 种植日记'] }));
    await yj.getByRole('button', { name: '/補標籤' }).click();
    await expect(tags).toContainText('#种植日记');
    await expect
      .poll(async () => (await c.variants.get(work, 'wechat_mp')).tags)
      .toContain('种植日记');

    // One line, growing with its text to three (decision 2026-12-01, M4 item 1).
    const box = title.getByRole('textbox', { name: '標題' });
    const height = async () => Math.round((await box.boundingBox())?.height ?? 0);
    const one = await height();
    expect(one).toBeGreaterThanOrEqual(32);
    expect(one).toBeLessThan(44);
    const before = await box.inputValue();
    await box.fill(`${'阳台种番茄的第一个夏天，'.repeat(6)}从一粒种子到二十斤果实`);
    await expect.poll(height).toBeGreaterThan(one + 10);
    expect(await height()).toBeLessThanOrEqual(Math.round(one * 3));
    await box.fill(before);
    await expect.poll(height).toBe(one);
  });
});

test('v2 同步到其他平台：先算影響、只填空白、逐項保留或替換、各平台各自撤銷（QC-161 M4：E8）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page } = desktop;
  const { c, work, patch } = await open(desktop);
  await patch('wechat_mp', {
    title: MY_TITLE,
    summary: '六平米阳台、四棵番茄，一个夏天收了二十斤。',
    tags: ['阳台种菜', '番茄', '新手园艺'],
  });
  await patch('xiaohongshu', { title: '番茄大丰收' });
  await platforms(page)
    .getByRole('tab', { name: /公眾號/ })
    .click();
  await expect(field(page, '標題').getByRole('textbox', { name: '標題' })).toHaveValue(MY_TITLE);

  const dialog = page.getByRole('dialog', { name: '同步到其他平台' });
  await test.step('只填空白：小紅書手改的標題保留，其他空白欄位填入', async () => {
    await pane(page).getByRole('button', { name: '同步到其他平台' }).click();
    await expect(dialog).toContainText('來源：公眾號');
    await expect(dialog.getByRole('status')).toContainText('預計影響');
    await expect(dialog).toContainText('小紅書的標題（已手改）');
    await dialog.getByRole('button', { name: /^同步 \d+ 個欄位$/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(stage(page).getByRole('status').filter({ hasText: '已同步到' })).toBeVisible();
    expect((await c.variants.get(work, 'xiaohongshu')).title).toBe('番茄大丰收');
    expect((await c.variants.get(work, 'douyin')).title).toBe(MY_TITLE);
    expect((await c.variants.get(work, 'douyin')).summary).toContain('四棵番茄');
  });

  await test.step('撤銷一個平台，其他平台不動', async () => {
    await stage(page).getByRole('button', { name: '撤銷抖音' }).click();
    await expect.poll(async () => (await c.variants.get(work, 'douyin')).title_source).toBe('work');
    expect((await c.variants.get(work, 'douyin')).summary).toBeNull();
    expect((await c.variants.get(work, 'wechat_channels')).title).toBe(MY_TITLE);
  });

  await test.step('逐項比較：替換小紅書的標題', async () => {
    await field(page, '標題').getByRole('button', { name: '標題的更多動作' }).click();
    await page.getByRole('menuitem', { name: '同步這一欄到其他平台…' }).click();
    // Opened from 標題: that field alone.
    await expect(dialog.getByRole('checkbox', { name: '標題' })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: '摘要' })).not.toBeChecked();
    await expect(dialog.getByRole('status')).toContainText('預計影響');
    await dialog.getByRole('button', { name: '逐項比較…' }).click();
    const choice = dialog.getByRole('radiogroup', { name: '小紅書 · 標題：保留或替換' });
    await expect(dialog).toContainText('番茄大丰收');
    await choice.getByRole('radio', { name: '替換' }).click();
    await dialog.getByRole('button', { name: /^同步 \d+ 個欄位$/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await c.variants.get(work, 'xiaohongshu')).title).toBe(MY_TITLE);
  });
});

test('v2 適配的模式列：從寬到窄，放得下就不收，主按鈕永遠在列上、沒有溢出（QC-161 M4）', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page } = desktop;
  await open(desktop);
  const modebar = pane(page).locator('.v2-modebar');
  const primary = modebar.locator('.v2-stage-sw__trigger');
  await page.mouse.move(10, 10);
  await expect(primary).toBeVisible();
  // QC-215: the actions moved from the mode bar into the field tools strip of the form.
  const frame = stage(page).locator('.v2-adapt-acts');
  interface Snap {
    step: number;
    previous: number | null;
    available: number;
    path: number;
    overflow: boolean;
    inside: boolean;
    fold: number;
    need: number;
    needNoStatus: number;
  }
  const read = () =>
    page.evaluate<Snap>(`(() => {
      const bar = document.querySelector('.tab-pane:not([hidden]) .v2-modebar');
      const acts = document.querySelector('.tab-pane:not([hidden]) .v2-stage .v2-adapt-acts');
      const path = bar.querySelector('.v2-modebar__path');
      const main = bar.querySelector('.v2-stage-sw__trigger');
      const b = bar.getBoundingClientRect();
      const m = main.getBoundingClientRect();
      const num = (name) => Number(acts.getAttribute(name));
      return {
        step: num('data-step'),
        previous: acts.hasAttribute('data-previous') ? num('data-previous') : null,
        available: acts.clientWidth,
        path: path.getBoundingClientRect().width,
        overflow: bar.scrollWidth > bar.clientWidth,
        inside: m.left >= b.left - 0.5 && m.right <= b.right + 0.5 && m.width > 0,
        fold: Number(path.getAttribute('data-fold')),
        ...(() => {
          const r = path.querySelector('.v2-modebar__ruler');
          const w = (name) => (r.querySelector('[data-measure="' + name + '"]') || { getBoundingClientRect: () => ({ width: 0 }) }).getBoundingClientRect().width;
          const gap = parseFloat(getComputedStyle(path).columnGap) || 0;
          const title = path.querySelector('.v2-modebar__title').scrollWidth;
          const project = w('project') > 0 ? w('project') + gap : 0;
          const status = w('status') > 0 ? w('status') + gap : 0;
          return { need: title + project + status, needNoStatus: title + project };
        })(),
      };
    })()`);
  await expect(frame).toHaveAttribute('data-step', '0');
  // Steps may go back as it narrows: the bar's status and project fold by their own rules (M2-4)
  // and give the room back. What must hold at every width is below.
  const sweep = async (zoom: string): Promise<boolean> => {
    let folded = false;
    for (let w = 1440; w >= 760; w -= 20) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.evaluate(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))',
      );
      const now = await read();
      const where = `@${String(w)} ${zoom}`;
      expect(now.overflow, where).toBe(false);
      expect(now.inside, where).toBe(true);
      // The path: the status pill folds first, then the project, and only when they do not fit.
      if (now.fold >= 1) expect(now.need, where).toBeGreaterThan(now.path);
      if (now.fold >= 2) expect(now.needNoStatus, where).toBeGreaterThan(now.path);
      if (now.fold === 0) expect(now.need, where).toBeLessThanOrEqual(now.path + 0.5);
      if (now.step > 0) {
        folded = true;
        // Not early: the step before did not fit, and the path had already given way.
        expect(now.previous ?? 0, where).toBeGreaterThan(now.available - 1);
      }
    }
    return folded;
  };
  // At 100% the bar (QC-191: no mode switch or inspector icons on it) holds them all down to
  // 760; at 144% (Electron zoom level 2, as zoom-v2) the bar is ~530 px and they must fold.
  await sweep('100%');
  const zoomTo = (level: number) =>
    desktop.app.evaluate(({ BrowserWindow }, l) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setZoomLevel(l);
    }, level);
  await page.setViewportSize({ width: 1440, height: 800 });
  await zoomTo(2);
  await sweep('144%');
  await expect(primary).toBeVisible();
  // At 760 (144%) the actions are reachable, folded or not (they have their own strip now).
  const more = frame.getByRole('button', { name: '更多' });
  if ((await more.count()) > 0) {
    await more.click();
    await expect(page.getByRole('menuitem', { name: '同步到其他平台' })).toBeVisible();
    await page.keyboard.press('Escape');
  } else {
    await expect(frame.getByRole('button', { name: '同步到其他平台' })).toBeVisible();
  }
  await zoomTo(0);
});

test('v2 貼圖與視頻的適配：原稿是唯讀參考，編輯原稿回創作（QC-161 M5）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  const post = await c.works.create({ title: '周末拍的早餐', type: 'image', source: 'mac-app' });
  await c.works.patch(post.id, {
    base_revision: post.current_revision_id,
    markdown: '三片吐司，一杯咖啡。',
  });
  await c.works.create({
    title: '厨房一镜到底',
    type: 'video',
    source: 'mac-app',
    markdown: '一镜到底拍完早餐。',
  });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  for (const [title, desc] of [
    ['周末拍的早餐', '.post__desc'],
    ['厨房一镜到底', '.post__desc'],
  ] as const) {
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    const text = pane(page).locator(`main ${desc}`);
    await expect(text).toBeVisible();
    await expect(text).not.toHaveAttribute('readonly', /.*/);
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await stage(page).getByRole('button', { name: '查看原稿' }).click();
    const bar = pane(page).getByRole('group', { name: '原稿參考 · 唯讀' });
    await expect(bar).toBeVisible();
    await expect(text).toHaveAttribute('readonly', '');
    // Read-only here is not the work's state: the status bar does not say 唯讀.
    await expect(status(page)).not.toContainText('唯讀');
    await bar.getByRole('button', { name: '編輯原稿' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await expect(text).not.toHaveAttribute('readonly', /.*/);
  }
});
