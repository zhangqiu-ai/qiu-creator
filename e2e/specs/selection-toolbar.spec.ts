import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { showSideTab } from '../fixtures/side.js';
import { shellOf } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-140 選取浮動工具列: it stands out from the page in light and dark; opening
 * 語氣 or Prompt never moves it, and the list stays inside the window (opening
 * where there is room, or scrolling); the library's prompts reach the toolbar's
 * list and the AI panel as soon as they change anywhere; a 全文 prompt says why
 * it cannot run on a selection and reads the whole text (its result is shown
 * apart since QC-151, fulltext-results.spec.ts); built-in names follow
 * the interface language.
 * Set QC140_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC140_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc140-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const toolbar = (page: Page): Locator => page.getByRole('toolbar', { name: 'AI 工具' });
const row = (page: Page): Locator => page.locator('.ftb__row');
const picker = (page: Page): Locator => page.getByRole('dialog', { name: 'Prompt' });
const panel = (page: Page): Locator => page.getByRole('complementary', { name: 'AI' });
const chips = (page: Page): Locator => panel(page).locator('.ai__preset');

const PARAGRAPHS = Array.from(
  { length: 14 },
  (_, i) => `第${String(i + 1)}段落寫紅葉與寺廟，清晨的光很好，竹林小徑上的人還不多。`,
);
const MD = ['# 京都散步', ...PARAGRAPHS].join('\n\n');

/** Select the start of paragraph `n` as a person would (then the mouse comes up). */
async function select(page: Page, n: number): Promise<void> {
  const found = await page.evaluate<boolean>(`(() => {
    const root = document.querySelector('.qc-md-editor__content');
    root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    root.focus({ preventScroll: true });
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const at = node.textContent.indexOf('第${String(n)}段落');
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 8);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      window.dispatchEvent(new MouseEvent('mouseup'));
      return true;
    }
    return false;
  })()`);
  expect(found).toBe(true);
  await expect(toolbar(page)).toBeVisible();
}

/** Put paragraph `n` at `y` px from the top of the window, then select it. */
async function selectAt(page: Page, n: number, y: number): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('.ftb')).toHaveCount(0);
  await page.evaluate(`(() => {
    const scroller = document.querySelector('.tab-pane:not([hidden]) .editor__doc');
    const p = [...document.querySelectorAll('.qc-md-editor__content p')]
      .find((el) => el.textContent.startsWith('第${String(n)}段落'));
    scroller.scrollTop += p.getBoundingClientRect().top - ${String(y)};
  })()`);
  await select(page, n);
}

async function box(target: Locator) {
  const b = await target.boundingBox();
  if (b === null) throw new Error('not visible');
  return b;
}

/**
 * The toolbar's row once the toolbar is the only one and its entrance is over:
 * with motion on, it scales in, and the one just dismissed is still fading.
 */
async function settledRow(page: Page) {
  const bar = page.locator('.ftb');
  await expect(bar).toHaveCount(1);
  await expect(bar).toHaveCSS('opacity', '1');
  await expect(bar).toHaveCSS('transform', 'none');
  return box(row(page));
}

/** The popup lies wholly inside the window. */
async function expectInside(page: Page, target: Locator): Promise<void> {
  const view = page.viewportSize();
  if (view === null) throw new Error('no viewport');
  await expect
    .poll(async () => {
      const b = await box(target);
      return b.x >= 0 && b.y >= 0 && b.x + b.width <= view.width && b.y + b.height <= view.height;
    })
    .toBe(true);
}

async function open(desktop: Parameters<Parameters<typeof test>[2]>[0]['desktop']) {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  await c.works.create({ title: '京都散步', markdown: MD, source: 'mac-app' });
  await page.reload();
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: /京都散步/ })
    .click();
  await expect(page.locator('.qc-md-editor__content')).toContainText('第14段落');
  return { page, c };
}

/** WCAG contrast between two computed `rgb()` colours. */
function contrast(a: string, b: string): number {
  const luminance = (css: string) => {
    const [r = 0, g = 0, bl = 0] = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('工具列和頁面分得開：淺色與深色（QC-140）', async ({ desktop }) => {
  const { page } = await open(desktop);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await selectAt(page, 5, 420);
    const colors = await page.evaluate<{
      bar: string;
      edge: string;
      edgeWidth: number;
      paper: string;
      button: string;
      chip: string | null;
    }>(`(() => {
      const css = (selector, prop) => getComputedStyle(document.querySelector(selector))[prop];
      let el = document.querySelector('.qc-md-editor__content');
      while (getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)') el = el.parentElement;
      return {
        bar: css('.ftb', 'backgroundColor'),
        edge: css('.ftb', 'borderTopColor'),
        edgeWidth: parseFloat(css('.ftb', 'borderTopWidth')),
        paper: getComputedStyle(el).backgroundColor,
        button: css('.ftb__btn', 'color'),
        chip: document.querySelector('.ftb .tchip') ? css('.ftb .tchip', 'color') : null,
      };
    })()`);
    await shot(page, `toolbar-${scheme}`);
    // The bar against the page (a non-text boundary): v1's bar is filled in the ink colour, v2's is
    // light and set apart by its edge (QC-184); and its words against the bar.
    const boundary = (await shellOf(page)) === 'v2' ? colors.edge : colors.bar;
    if ((await shellOf(page)) === 'v2') expect(colors.edgeWidth).toBeGreaterThan(0);
    expect(contrast(boundary, colors.paper)).toBeGreaterThanOrEqual(3);
    expect(contrast(colors.button, colors.bar)).toBeGreaterThanOrEqual(4.5);
    if (colors.chip !== null) expect(contrast(colors.chip, colors.bar)).toBeGreaterThanOrEqual(4.5);
  }
});

test('打開 Prompt 或語氣，工具列不移動，清單完整留在視窗裡（QC-140）', async ({ desktop }) => {
  const { page, c } = await open(desktop);
  for (let i = 1; i <= 6; i += 1)
    await c.ai.prompts.create({
      name: `自訂 ${String(i)}`,
      content: '改 {選取}',
      scene: 'selection',
    });
  const prompt = toolbar(page).getByRole('button', { name: 'Prompt', exact: true });
  const footer = picker(page).getByRole('button', { name: /管理 Prompt/ });

  const openedWithoutMoving = async (name: string) => {
    const before = await settledRow(page);
    await prompt.click();
    await expect(picker(page)).toBeVisible();
    await expectInside(page, picker(page));
    await expectInside(page, footer);
    // The open button reads as open, under the pointer too.
    await expect(prompt).toHaveAttribute('aria-expanded', 'true');
    await expect(prompt).toHaveCSS(
      'background-color',
      String(await page.evaluate('getComputedStyle(document.body).backgroundColor')),
    );
    await shot(page, name);
    const after = await settledRow(page);
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
    // The list never covers the toolbar's own row.
    const list = await box(picker(page));
    expect(list.y >= after.y + after.height || list.y + list.height <= after.y).toBe(true);
    await page.keyboard.press('Escape');
    await expect(picker(page)).toHaveCount(0);
    await expect(prompt).toBeFocused();
    expect(Math.abs((await settledRow(page)).y - before.y)).toBeLessThanOrEqual(1);
  };

  await test.step('選取在上方：工具列留在原處', async () => {
    await selectAt(page, 3, 340);
    await openedWithoutMoving('picker-upper');
  });

  await test.step('選取在下方：清單往有空間的方向開', async () => {
    await selectAt(page, 12, 800);
    await openedWithoutMoving('picker-lower');
  });

  await test.step('視窗很矮：限制高度，清單可捲動', async () => {
    await page.setViewportSize({ width: 1440, height: 520 });
    await selectAt(page, 6, 300);
    const before = await settledRow(page);
    await prompt.click();
    await expectInside(page, picker(page));
    await expectInside(page, footer);
    await shot(page, 'picker-short');
    expect(
      await page.evaluate<boolean>(
        `(() => { const el = document.querySelector('.qpop__scroll'); return el.scrollHeight > el.clientHeight; })()`,
      ),
    ).toBe(true);
    expect(Math.abs((await settledRow(page)).y - before.y)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('語氣欄位同樣不推動工具列', async () => {
    await selectAt(page, 8, 460);
    const before = await settledRow(page);
    await toolbar(page).getByRole('button', { name: '語氣', exact: true }).click();
    const field = page.getByRole('textbox', { name: '語氣' });
    await expect(field).toBeFocused();
    await expectInside(page, field);
    expect(Math.abs((await settledRow(page)).y - before.y)).toBeLessThanOrEqual(1);
    await field.fill('輕鬆');
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(toolbar(page)).toBeVisible();
  });
});

/*
 * QC-167: Esc from inside the toolbar puts the selection back, and that must not
 * bring the toolbar up again 200 ms later (with motion on the leaving toolbar
 * hid the gap, so the check for "gone" saw it only some of the time).
 */
for (const shell of ['v1', 'v2'] as const) {
  test(`在工具列裡按 Esc：工具列收起，選取留著，也不會再冒出來（QC-167，${shell}）`, async ({
    desktop,
  }) => {
    if (shell === 'v2') await switchToV2(desktop.page);
    const { page } = await open(desktop);
    await selectAt(page, 3, 340);
    // Into the toolbar (⌘J), then Esc.
    await page.keyboard.press('Meta+j');
    await expect(toolbar(page).locator('button:focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.ftb')).toHaveCount(0);
    // Longer than the pause before a toolbar shows (TOOLBAR_DELAY_MS), and then some.
    await page.waitForTimeout(600);
    await expect(page.locator('.ftb')).toHaveCount(0);
    expect(await page.evaluate<string>('getSelection().toString()')).toContain('第3段落');
    // A new selection still brings it.
    await select(page, 5);
  });
}

test('自訂 prompt 在別處新增、改名、排序、刪除，面板和清單立刻跟上（QC-140）', async ({
  desktop,
}) => {
  const { page, c } = await open(desktop);
  await showSideTab(page, 'AI');
  const presets = ['潤色', '縮寫', '擴寫', '語氣'];
  await select(page, 1);
  await expect(chips(page)).toHaveText(presets);

  // Another client (another window, or an agent) works on the library.
  const first = await c.ai.prompts.create({
    name: '改成口語',
    content: '改寫 {選取}',
    scene: 'selection',
  });
  await expect(chips(page)).toHaveText([...presets, '改成口語']);
  const second = await c.ai.prompts.create({
    name: '加小標',
    content: '改寫 {選取}',
    scene: 'selection',
  });
  await expect(chips(page)).toHaveText([...presets, '改成口語', '加小標']);
  await c.ai.prompts.patch(first.id, { base_revision: first.revision, name: '改成對話' });
  await expect(chips(page)).toHaveText([...presets, '改成對話', '加小標']);
  await c.ai.prompts.reorder([second.id, first.id]);
  await expect(chips(page)).toHaveText([...presets, '加小標', '改成對話']);
  await chips(page).filter({ hasText: '改成對話' }).click();
  await c.ai.prompts.remove(first.id);
  await expect(chips(page)).toHaveText([...presets, '加小標']);
  // The deleted one was picked: the panel goes back to its first way.
  await expect(chips(page).first()).toHaveAttribute('aria-pressed', 'true');

  await test.step('開著的清單也跟上', async () => {
    await select(page, 2);
    await toolbar(page).getByRole('button', { name: 'Prompt', exact: true }).click();
    await expect(picker(page).getByRole('option', { name: /加小標/ })).toBeVisible();
    await c.ai.prompts.create({ name: '清單裡新增', content: '改 {選取}', scene: 'selection' });
    await expect(picker(page).getByRole('option', { name: /清單裡新增/ })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

test('全文指令：清單說明去哪裡用，AI 面板選了就讀整篇（QC-140、QC-151）', async ({ desktop }) => {
  const { page, c } = await open(desktop);
  await showSideTab(page, 'AI');
  const made = await c.ai.prompts.create({
    name: '文章摘要提取',
    content: '摘要 {全文}',
    scene: 'full',
  });
  const chip = chips(page).filter({ hasText: '文章摘要提取' });

  await select(page, 1);
  await expect(chip).toBeVisible();
  await expect(chip).toContainText('全文');
  await expect(panel(page).getByText(/選取：第 /)).toBeVisible();
  await toolbar(page).getByRole('button', { name: 'Prompt', exact: true }).click();
  await expect(picker(page).getByRole('option', { name: /文章摘要提取/ })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(
    picker(page).getByText('「全文」指令讀整篇文章、結果另外顯示：請在右側 AI 面板選用。'),
  ).toBeVisible();
  await shot(page, 'full-picker');
  await page.keyboard.press('Escape');

  // Chosen in the panel it works on the whole article, though text stays selected.
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(
    panel(page).getByText('全文指令：讀整篇文章，結果顯示在下方，不改正文'),
  ).toBeVisible();
  await expect(panel(page).getByRole('button', { name: '依全文生成' })).toBeVisible();
  await shot(page, 'full-panel');
  const before = desktop.upstream.seen.length;
  await panel(page).getByRole('button', { name: '生成', exact: true }).click();
  await expect
    .poll(() => JSON.stringify(desktop.upstream.seen.slice(before)))
    .toContain('第14段落');
  expect((await c.ai.prompts.list()).items.find((p) => p.id === made.id)?.use_count).toBe(1);

  // Another way goes back to the selected text.
  await chips(page).first().click();
  await expect(panel(page).getByText(/選取：/)).toBeVisible();
});

test('內建指令的名稱跟著介面語言（QC-140）', async ({ desktop }) => {
  const { page } = await open(desktop);
  await page.evaluate("window.creatorhub.setLanguage('zh-Hans')");
  await select(page, 2);
  await page.getByRole('toolbar').getByRole('button', { name: 'Prompt', exact: true }).click();
  const names = page.getByRole('dialog', { name: 'Prompt' }).locator('.qpop__name');
  await expect(names).toHaveText(['润色', '扩写', '缩写', '语气', '标题', '封面']);
  await shot(page, 'builtin-zh-Hans');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('navigation').getByRole('button', { name: 'Prompt', exact: true }).click();
  await expect(page.locator('.pl__row b')).toHaveText([
    '润色',
    '扩写',
    '缩写',
    '语气',
    '标题',
    '封面',
  ]);
  await page.evaluate("window.creatorhub.setLanguage('zh-Hant')");
});

test('Prompt 頁開著時，別處的修改和刪除不會被蓋回去（QC-140）', async ({ desktop }) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const c = backend.client;
  const mine = await c.ai.prompts.create({
    name: '甲指令',
    content: '甲 {選取}',
    scene: 'selection',
  });
  await c.ai.prompts.create({ name: '乙指令', content: '乙 {選取}', scene: 'selection' });
  await page.reload();
  await nav(page).getByRole('button', { name: 'Prompt', exact: true }).click();
  const editor = page.getByRole('region', { name: '指令編輯' });
  const name = editor.getByRole('textbox', { name: '名稱' });
  const content = editor.getByRole('textbox', { name: '內容' });
  await expect(name).toHaveValue('甲指令');

  const changed = await c.ai.prompts.patch(mine.id, {
    base_revision: mine.revision,
    content: '別處改的 {選取}',
  });
  await expect(content).toHaveValue('別處改的 {選取}');
  // Longer than the autosave delay: the old text is not written back.
  await page.waitForTimeout(2500);
  expect((await c.ai.prompts.list()).items.find((p) => p.id === mine.id)?.revision).toBe(
    changed.revision,
  );

  // Own edits still save, and are not taken for someone else's.
  await content.fill('我改的 {選取}');
  await expect(editor.getByText('已儲存')).toBeVisible();
  await expect(content).toHaveValue('我改的 {選取}');
  await expect(editor.getByText('這條指令在別處改過')).toHaveCount(0);

  await c.ai.prompts.remove(mine.id);
  await expect(name).toHaveValue('乙指令');
});
