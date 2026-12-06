import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';
import {
  editorSide,
  expectSideOn,
  openFan,
  pickStage,
  showStage,
  sideTabEl,
  sideToggle,
  stageFan,
  stages,
} from '../fixtures/side.js';

/*
 * QC-197 (PT-20261204-001, docs/evidence/qc197/qc197.md, variant A): the work's stage is a fan in
 * the main column's lower-left corner, and the work tabs show only while a work is in front.
 * - The fan's centre is the main column's left edge on the status bar's top edge (±1 px), in
 *   every stage, sidebar at 208, dragged wider or a rail, right panel open or not.
 * - Only the fan takes the pointer (a quarter of 48 at rest, 140 open): the text beside it in
 *   the corner is clicked as before. Hover (140 ms in, 280 ms out) or a click opens it; at rest a
 *   click only opens.
 * - Keys: Tab in opens it; arrows move the focus only, Enter or Space switch (manual activation,
 *   UI SDK cancels the arrows' change); Esc closes and keeps the focus; ⌥⌘1–3 switch and open it
 *   for 900 ms.
 * - Not on other pages; there the tabs fold into 「已開 N 個作品 ⌄」, whose menu opens or closes
 *   them; ⌘1–9 open a work from any page. The top bar has no stage, and 「＋」 stays at 760.
 * - Toasts keep clear of it; a file dragged in fades it; the caret line stays above it.
 * - Reduce Motion: no growing, no travelling, it simply opens and switches.
 * - QC-191's single sidebar entry, ⌥⌘0 and ⌃⌘1–6 are unchanged (their steps are kept here).
 */

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
const tablist = (page: Page): Locator => page.getByRole('tablist', { name: '已開啟的作品' });
const chip = (page: Page): Locator => page.locator('.v2-top__open-btn');

interface Corner {
  /** The fan's centre: its box's lower-left corner. */
  fan: { x: number; y: number };
  /** The main column's left edge and the status bar's top edge. */
  column: { x: number; y: number };
}

async function corner(page: Page): Promise<Corner> {
  return page.evaluate<Corner>(`(() => {
    const f = document.querySelector('.v2-fan:not([data-away])').getBoundingClientRect();
    const s = document.querySelector('.tab-pane:not([hidden]) > .v2-status').getBoundingClientRect();
    return { fan: { x: f.left, y: f.bottom }, column: { x: s.left, y: s.top } };
  })()`);
}

/** The topmost element at a point is inside the fan (it would take a click there). */
function fanAt(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate<boolean>(
    `document.elementFromPoint(${String(x)}, ${String(y)})?.closest('.v2-fan') != null`,
  );
}

/** The window's drag region at a point (see window-chrome.spec.ts: a later box wins). */
function dragsAt(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate<boolean>(`(() => {
    let drag = false;
    for (const el of document.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      const value = style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
      if ((value !== 'drag' && value !== 'no-drag') || style.visibility !== 'visible') continue;
      for (const b of el.getClientRects())
        if (${String(x)} >= b.left && ${String(x)} < b.right && ${String(y)} >= b.top && ${String(y)} < b.bottom)
          drag = value === 'drag';
    }
    return drag;
  })()`);
}

async function openWork(page: Page, title: string): Promise<void> {
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page).locator('main.editor')).toBeAttached();
  await expect(bar(page)).toBeVisible();
}

async function waitForRest(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate<number>(
        "document.getAnimations().filter((a) => a.playState === 'running').length",
      ),
    )
    .toBe(0);
}

const TITLES = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];
const BODY = Array.from(
  { length: 40 },
  (_, i) => `第 ${String(i + 1)} 段：今年春天，我在六平米的阳台上种了四棵番茄。`,
).join('\n\n');

test('v2 階段扇形：主欄左下角、只有扇形接收滑鼠、懸停／鍵盤／⌥⌘1–3、分頁只在編輯時顯示、側邊欄一個入口與 ⌃⌘1–6（QC-197）', async ({
  desktop,
}) => {
  test.setTimeout(240_000);
  const { page, backend } = desktop;
  for (const title of TITLES)
    await backend.client.works.create({
      title,
      markdown: `# ${title}\n\n${BODY}\n`,
      source: 'mac-app',
    });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  for (const title of TITLES) await openWork(page, title);
  const fan = stageFan(page);

  await test.step('作品列：沒有模式切換和五顆檢查器圖示，只有「側邊欄」開關與主按鈕', async () => {
    await expect(bar(page).getByRole('radiogroup')).toHaveCount(0);
    await expect(bar(page).getByRole('toolbar', { name: '檢查器' })).toHaveCount(0);
    await expect(bar(page).locator('[data-inspector]')).toHaveCount(0);
    await expect(sideToggle(page)).toHaveAccessibleName('側邊欄');
    await expect(sideToggle(page)).toHaveAttribute('aria-keyshortcuts', 'Alt+Meta+0');
    // The sidebar's own head has no collapse button: the toggle is its one way to close.
    await expect(editorSide(page).locator('.side__collapse')).toHaveCount(0);
    await expect(stages(page).getByRole('radio', { name: '創作' })).toBeChecked();
    // QC-197: nothing of the stage is in the top bar any more.
    await expect(page.locator('.v2-top').getByRole('radiogroup')).toHaveCount(0);
    await expect(page.locator('.v2-pill, .v2-top__pill-hit')).toHaveCount(0);
  });

  await test.step('扇形的圓心在主欄左下角（±1）：三個階段 × 側欄 208／拖寬／圖示列 × 右側面板開／關', async () => {
    const handle = page.locator('.v2-frame__handle');
    for (const sidebar of ['208', 'wide', 'rail'] as const) {
      if (sidebar === 'wide') {
        // The handle's keys (UI SDK Resizable): five steps of 16 px.
        await handle.focus();
        for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
        await expect
          .poll(async () =>
            Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0),
          )
          .toBeGreaterThan(260);
      }
      if (sidebar === 'rail') {
        await page.keyboard.press('Control+Meta+s');
        await expect
          .poll(async () =>
            Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0),
          )
          .toBe(52);
      }
      await waitForRest(page);
      for (const panel of [false, true]) {
        if ((await sideToggle(page).getAttribute('aria-expanded')) !== String(panel))
          await sideToggle(page).click();
        await expect(sideToggle(page)).toHaveAttribute('aria-expanded', String(panel));
        for (const stage of ['create', 'adapt', 'publish'] as const) {
          await showStage(page, stage);
          await page.mouse.move(900, 300);
          await expect(fan).not.toHaveAttribute('data-open', '');
          await expect(fan).toBeVisible();
          await waitForRest(page);
          const c = await corner(page);
          const where = `sidebar ${sidebar} panel ${String(panel)} ${stage}: ${JSON.stringify(c)}`;
          expect(Math.abs(c.fan.x - c.column.x), where).toBeLessThanOrEqual(1);
          expect(Math.abs(c.fan.y - c.column.y), where).toBeLessThanOrEqual(1);
        }
        await showStage(page, 'create');
        await page.mouse.move(900, 300);
      }
      if (sidebar === 'rail') await page.keyboard.press('Control+Meta+s');
    }
    if ((await sideToggle(page).getAttribute('aria-expanded')) === 'true')
      await sideToggle(page).click();
    // Back to 208 (double-click on the handle, QC-187).
    await handle.dblclick();
    await expect
      .poll(async () =>
        Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0),
      )
      .toBe(208);
    await page.mouse.move(900, 300);
  });

  await test.step('命中範圍：只有扇形本身；角落裡扇形外的正文照樣能點', async () => {
    await page.setViewportSize({ width: 760, height: 900 });
    await expect
      .poll(async () =>
        Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0),
      )
      .toBe(52);
    await page.mouse.move(500, 300);
    await expect(fan).not.toHaveAttribute('data-open', '');
    await waitForRest(page);
    const { fan: o } = await corner(page);
    // At rest: within 48 it is the fan, beyond it (still in the fan's square box) the text.
    expect(await fanAt(page, o.x + 20, o.y - 20)).toBe(true);
    expect(await fanAt(page, o.x + 60, o.y - 60)).toBe(false);
    expect(await fanAt(page, o.x + 150, o.y - 150)).toBe(false);
    const text = await page.evaluate<boolean>(
      `document.elementFromPoint(${String(o.x + 60)}, ${String(o.y - 60)})?.closest('.editor__doc') != null`,
    );
    expect(text).toBe(true);
    // A click there puts the caret in the text, in the line under the pointer.
    const line = pane(page).locator('.qc-md-editor__content p').filter({ hasText: '第 1 段' });
    await line.scrollIntoViewIfNeeded();
    await page.evaluate(
      `{ const el = document.querySelector('.tab-pane:not([hidden]) .editor__doc'); el.scrollTop = el.scrollHeight; }`,
    );
    await page.mouse.click(o.x + 60, o.y - 60);
    await expect
      .poll(() =>
        page.evaluate<boolean>("document.activeElement?.closest('.qc-md-editor__content') != null"),
      )
      .toBe(true);
    await expect(fan).not.toHaveAttribute('data-open', '');
    // Open, the hit area is the whole 140, at once.
    await openFan(page);
    expect(await fanAt(page, o.x + 60, o.y - 60)).toBe(true);
    expect(await fanAt(page, o.x + 120, o.y - 60)).toBe(true);
    expect(await fanAt(page, o.x + 130, o.y - 100)).toBe(false);
    await page.mouse.move(500, 300);
    await expect(fan).not.toHaveAttribute('data-open', '');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('懸停意圖：停一下才開，離開稍等才收；收合時點一下只展開、不換階段', async () => {
    await page.mouse.move(900, 300);
    await expect(fan).not.toHaveAttribute('data-open', '');
    const { fan: o } = await corner(page);
    await page.mouse.move(o.x + 20, o.y - 20);
    await expect(fan).toHaveAttribute('data-open', '');
    // Moving between the wedges is still inside.
    await page.mouse.move(o.x + 90, o.y - 30);
    await page.mouse.move(o.x + 30, o.y - 100);
    await expect(fan).toHaveAttribute('data-open', '');
    await page.mouse.move(900, 300);
    await expect(fan).not.toHaveAttribute('data-open', '');
    await page.mouse.move(o.x + 20, o.y - 20, { steps: 1 });
    await page.mouse.click(o.x + 20, o.y - 20);
    await expect(fan).toHaveAttribute('data-open', '');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await pickStage(page, '適配');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    // A pick with the pointer leaves no focus that holds it open.
    await page.mouse.move(900, 300);
    await expect(fan).not.toHaveAttribute('data-open', '');
    await showStage(page, 'create');
    await page.mouse.move(900, 300);
    await expect(fan).not.toHaveAttribute('data-open', '');
  });

  await test.step('鍵盤：Tab 進來就展開；方向鍵只移焦點，Enter／空白鍵才換；Esc 收合、焦點留著', async () => {
    const create = stages(page).getByRole('radio', { name: '創作' });
    const adapt = stages(page).getByRole('radio', { name: '適配' });
    const publish = stages(page).getByRole('radio', { name: '發布' });
    // Into it with Tab (after the work in the order of Tab).
    await create.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(create).not.toBeFocused();
    await page.keyboard.press('Tab');
    await expect(create).toBeFocused();
    await expect(fan).toHaveAttribute('data-open', '');
    // The ring follows the focus, drawn on the fan.
    await expect(fan.locator('.v2-fan__ring')).toHaveCount(1);
    await page.keyboard.press('ArrowRight');
    await expect(adapt).toBeFocused();
    await expect(create).toBeChecked();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await page.keyboard.press('Enter');
    await expect(adapt).toBeChecked();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(adapt).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(publish).toBeFocused();
    // At the end it stops (no wrapping).
    await page.keyboard.press('ArrowDown');
    await expect(publish).toBeFocused();
    await page.keyboard.press('Space');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await expect(create).toBeFocused();
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await page.keyboard.press('Enter');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    // The pointer leaving does not close it while it has the keys.
    await page.mouse.move(900, 300);
    await expect(fan).toHaveAttribute('data-open', '');
    await page.keyboard.press('Escape');
    await expect(fan).not.toHaveAttribute('data-open', '');
    await expect(create).toBeFocused();
    await expect(fan.locator('.v2-fan__ring')).toHaveCount(1);
    // An arrow opens it again.
    await page.keyboard.press('ArrowRight');
    await expect(fan).toHaveAttribute('data-open', '');
    await expect(adapt).toBeFocused();
    // Focus leaving closes it.
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    await expect(fan).not.toHaveAttribute('data-open', '');
    await expect(fan.locator('.v2-fan__ring')).toHaveCount(0);
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  });

  await test.step('⌥⌘1–3 換階段並展開 900ms 再收；⌘1–3 照舊跳分頁', async () => {
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    // When it opens and closes, noted as it happens (the first 適配 may take longer to draw
    // than the 900 ms it stays open); focus and presses beside them, to tell why if it fails.
    await page.evaluate(`{
      const log = (window.qcFan = []);
      const el = document.querySelector('.v2-fan:not([data-away])');
      new MutationObserver(() => log.push([el.hasAttribute('data-open'), performance.now()]))
        .observe(el, { attributes: true, attributeFilter: ['data-open'] });
      for (const type of ['focusin', 'focusout', 'pointerdown'])
        document.addEventListener(type, (e) => log.push([type, performance.now(), String(e.target.className)]), true);
      addEventListener('keydown', () => { window.qcKey = performance.now(); }, { capture: true, once: true });
    }`);
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(fan).toHaveAttribute('data-open', '');
    await expect(fan).not.toHaveAttribute('data-open', '');
    const log = await page.evaluate<[boolean | string, number][]>('window.qcFan');
    const pressed = await page.evaluate<number>('window.qcKey');
    const record = `key at ${String(pressed)}: ${JSON.stringify(log)}`;
    const changes = log.filter(([what]) => typeof what === 'boolean');
    expect(
      changes.map(([open]) => open),
      record,
    ).toEqual([true, false]);
    // Closed 900 ms after the key at the earliest.
    expect((changes[1]?.[1] ?? 0) - pressed, record).toBeGreaterThanOrEqual(900);
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await expect(stages(page).getByRole('radio', { name: '發布' })).toBeChecked();
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    for (const [i, radio] of ['創作', '適配', '發布'].entries())
      await expect(stages(page).getByRole('radio', { name: radio })).toHaveAttribute(
        'aria-keyshortcuts',
        `Alt+Meta+${String(i + 1)}`,
      );
    await expect(fan).not.toHaveAttribute('data-open', '');
    await page.keyboard.press('Meta+1');
    await expect(tablist(page).getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Meta+2');
    await expect(tablist(page).getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('⌥⌘0 開關側邊欄回到上次的分頁；⌃⌘1–5 開到該分頁，再按一次收起', async () => {
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    const keys = [
      ['Control+Meta+Digit1', 'AI'],
      ['Control+Meta+Digit2', '歷史'],
      ['Control+Meta+Digit3', '素材'],
      ['Control+Meta+Digit4', '屬性'],
      ['Control+Meta+Digit5', '發布快覽'],
    ] as const;
    for (const [key, name] of keys) {
      await page.keyboard.press(key);
      await expectSideOn(page, name);
      await expect(sideTabEl(page, name)).toHaveAttribute(
        'aria-keyshortcuts',
        `Control+Meta+${key.slice(-1)}`,
      );
    }
    // The tab already in front: its key closes the sidebar.
    await page.keyboard.press('Control+Meta+Digit5');
    await expect(sideToggle(page)).toHaveAttribute('aria-expanded', 'false');
    // ⌃⌘6 is 提案, which is there only while a proposal waits: nothing happens now.
    await page.keyboard.press('Control+Meta+Digit6');
    await expect(sideToggle(page)).toHaveAttribute('aria-expanded', 'false');
    // ⌥⌘0 opens it on the last tab (發布快覽), and closes it.
    await page.keyboard.press('Alt+Meta+Digit0');
    await expectSideOn(page, '發布快覽');
    await page.keyboard.press('Alt+Meta+Digit0');
    await expect(sideToggle(page)).toHaveAttribute('aria-expanded', 'false');
  });

  await test.step('提示：開關寫上次的分頁與全部的鍵；分頁寫名稱與鍵', async () => {
    await expect(sideToggle(page)).toHaveAttribute(
      'data-tip',
      '打開側邊欄（上次：發布快覽）  ⌥⌘0\n頁間 ⌃⌘1 · 歷史 ⌃⌘2 · 素材 ⌃⌘3 · 屬性 ⌃⌘4 · 發布快覽 ⌃⌘5',
    );
    await sideToggle(page).hover();
    const tip = page.locator('.tip:popover-open');
    await expect(tip).toContainText('打開側邊欄（上次：發布快覽）');
    await expect(tip).toContainText('屬性 ⌃⌘4');
    // Two lines, not one long one.
    expect(Math.round((await tip.boundingBox())?.height ?? 0)).toBeGreaterThan(30);
    await sideToggle(page).click();
    await expect(sideToggle(page)).toHaveAttribute('data-tip', '收起側邊欄  ⌥⌘0');
    await expect(sideTabEl(page, '歷史')).toHaveAttribute('data-tip', '歷史  ⌃⌘2');
    await sideToggle(page).click();
    await page.mouse.move(700, 600);
  });

  await test.step('避讓：正文捲動留 72；檔案拖進來時扇形淡到 35%；選單打開時懸停不展開', async () => {
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    expect(
      await page.evaluate<string>(
        `getComputedStyle(document.querySelector('.tab-pane:not([hidden]) .editor__doc')).scrollPaddingBottom`,
      ),
    ).toBe('72px');
    // Typing on the last line: the line stays above the fan (Lexical follows the caret itself).
    await page.evaluate(
      `{ const el = document.querySelector('.tab-pane:not([hidden]) .editor__doc'); el.scrollTop = el.scrollHeight; }`,
    );
    await pane(page).locator('.qc-md-editor__content p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('新的一行');
    const gap = await page.evaluate<{ caret: number; fanTop: number }>(`(() => {
      const s = getSelection();
      const r = s.getRangeAt(0).getBoundingClientRect();
      const block = s.focusNode instanceof Element ? s.focusNode : s.focusNode.parentElement;
      const b = r.height > 0 ? r : block.getBoundingClientRect();
      const f = document.querySelector('.v2-fan:not([data-away])').getBoundingClientRect();
      return { caret: b.bottom, fanTop: f.bottom - 48 };
    })()`);
    expect(gap.caret, JSON.stringify(gap)).toBeLessThanOrEqual(gap.fanTop + 1);
    await page.keyboard.press('Meta+z');
    // A file dragged over the text: the drop frame leads, the fan steps back.
    await page.evaluate(`{
      const el = document.querySelector('.tab-pane:not([hidden]) .editor__doc');
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'a.png', { type: 'image/png' }));
      const r = el.getBoundingClientRect();
      const at = { clientX: r.left + r.width / 2, clientY: r.top + 200, dataTransfer: dt, bubbles: true, cancelable: true };
      el.dispatchEvent(new DragEvent('dragenter', at));
      el.dispatchEvent(new DragEvent('dragover', at));
    }`);
    await expect(pane(page).locator('.drop')).toBeVisible();
    const opacity = (): Promise<number> =>
      page.evaluate<number>(
        `Number(getComputedStyle(document.querySelector('.v2-fan:not([data-away])')).opacity)`,
      );
    await expect.poll(opacity).toBeCloseTo(0.35, 2);
    await page.evaluate(
      `document.querySelector('.tab-pane:not([hidden]) .editor__doc').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: document.body }))`,
    );
    await expect(pane(page).locator('.drop')).toHaveCount(0);
    await expect.poll(opacity).toBe(1);
    // A menu open (here 「＋」's): the pointer on the fan does not open it, the menu is above it.
    await page.locator('.v2-top__new button').click();
    await expect(page.getByRole('menu', { name: '新建作品' })).toBeVisible();
    const { fan: o } = await corner(page);
    await page.mouse.move(o.x + 20, o.y - 20);
    await page.waitForTimeout(400);
    await expect(fan).not.toHaveAttribute('data-open', '');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: '新建作品' })).toHaveCount(0);
    await page.mouse.move(900, 300);
  });

  await test.step('提示讓位：760 時 toast 的左緣離收合扇形右緣至少 12；1440 照常置中', async () => {
    for (const width of [760, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.mouse.move(width - 100, 300);
      // Closing a tab says so in a toast (重新開啟).
      await page.keyboard.press('Meta+n');
      await page
        .getByRole('menu', { name: '新建作品' })
        .getByRole('menuitem', { name: '文章' })
        .click();
      await expect(bar(page)).toBeVisible();
      await pane(page).locator('main.editor .qc-md-editor__content').click();
      await page.keyboard.press('Meta+w');
      const toast = page.locator('.toast-stack .toast').first();
      await expect(toast).toBeVisible();
      await waitForRest(page);
      const m = await page.evaluate<{
        toast: number;
        toastRight: number;
        fan: number;
        mid: number;
      }>(`(() => {
        const t = document.querySelector('.toast-stack .toast').getBoundingClientRect();
        const f = document.querySelector('.v2-fan:not([data-away])').getBoundingClientRect();
        return { toast: t.left, toastRight: t.right, fan: f.left + 48, mid: innerWidth / 2 };
      })()`);
      const where = `${String(width)}: ${JSON.stringify(m)}`;
      expect(m.toast - m.fan, where).toBeGreaterThanOrEqual(11.5);
      expect(m.toastRight, where).toBeLessThanOrEqual(width - 11.5);
      if (width === 1440)
        expect(Math.abs((m.toast + m.toastRight) / 2 - m.mid), where).toBeLessThanOrEqual(1);
      await toast
        .getByRole('button', { name: '關閉' })
        .click()
        .catch(() => undefined);
    }
  });

  await test.step('適配窄於 860：發布資料是主欄，捲到底時最後一行在收合扇形上方', async () => {
    await page.setViewportSize({ width: 760, height: 900 });
    await page.mouse.move(660, 300);
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(page.locator('.tabs-area')).toHaveAttribute('data-narrow', '');
    await waitForRest(page);
    const m = await page.evaluate<{ pad: number; last: number; fanTop: number }>(`(() => {
      const p = document.querySelector('.tab-pane:not([hidden]) > .v2-stage > .panel .pd');
      p.scrollTop = p.scrollHeight;
      const kids = [...p.children].filter((c) => c.getClientRects().length > 0);
      const f = document.querySelector('.v2-fan:not([data-away])').getBoundingClientRect();
      return {
        pad: parseFloat(getComputedStyle(p).paddingBottom),
        last: kids[kids.length - 1].getBoundingClientRect().bottom,
        fanTop: f.bottom - 48,
      };
    })()`);
    expect(m.pad, JSON.stringify(m)).toBeGreaterThanOrEqual(72);
    expect(m.last, JSON.stringify(m)).toBeLessThanOrEqual(m.fanTop);
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForRest(page);
  });

  await test.step('滾輪：滑鼠在扇形上（收合 48 內、展開 140 內）照樣捲動底下的正文；雙指縮放不捲（QC-201）', async () => {
    const DOC = '.tab-pane:not([hidden]) > main .editor__doc';
    const PANEL = '.tab-pane:not([hidden]) > .v2-stage > .panel .pd';
    const top = async (sel: string): Promise<number> =>
      Math.round(await page.evaluate<number>(`document.querySelector('${sel}').scrollTop`));
    const reset = (sel: string): Promise<unknown> =>
      page.evaluate(`document.querySelector('${sel}').scrollTop = 0`);
    // At rest: moving the pointer there would open the fan, so the wheel is sent to what is
    // under that point (the fan, checked first), as the pointer's wheel would be.
    const atRest = async (sel: string, where: string): Promise<void> => {
      await page.mouse.move(900, 300);
      await expect(fan).not.toHaveAttribute('data-open', '');
      await waitForRest(page);
      await reset(sel);
      const { fan: o } = await corner(page);
      const x = o.x + 20;
      const y = o.y - 20;
      expect(await fanAt(page, x, y), where).toBe(true);
      // QC-201: a trackpad pinch (a wheel with ctrlKey) zooms; over the fan it scrolls nothing,
      // as beside it. The fan's handler runs as the event is sent, so the text would move now.
      await page.evaluate(`document.elementFromPoint(${String(x)}, ${String(y)}).dispatchEvent(
        new WheelEvent('wheel', { deltaY: 200, ctrlKey: true, clientX: ${String(x)}, clientY: ${String(y)}, bubbles: true }))`);
      expect(await top(sel), `${where} pinch`).toBe(0);
      await page.evaluate(`document.elementFromPoint(${String(x)}, ${String(y)}).dispatchEvent(
        new WheelEvent('wheel', { deltaY: 200, clientX: ${String(x)}, clientY: ${String(y)}, bubbles: true }))`);
      await expect.poll(() => top(sel), where).toBe(200);
      await expect(fan).not.toHaveAttribute('data-open', '');
    };
    // Open: the pointer's own wheel, 113 px from the centre (outside 48, inside 140). The text
    // moves by the event's own pixel delta (what the event says; Chromium's synthetic wheel
    // reports another number than the 300 asked for), all of it and once.
    const whenOpen = async (sel: string, where: string): Promise<void> => {
      await reset(sel);
      const { fan: o } = await corner(page);
      await page.mouse.move(o.x + 20, o.y - 20);
      await expect(fan).toHaveAttribute('data-open', '');
      await page.mouse.move(o.x + 80, o.y - 80);
      expect(await fanAt(page, o.x + 80, o.y - 80), where).toBe(true);
      await page.evaluate(`window.qcWheel = 0; if (!window.qcWheelOn) {
        window.qcWheelOn = true;
        document.addEventListener('wheel', (e) => {
          if (e.deltaMode === 0) window.qcWheel += e.deltaY;
        }, { capture: true, passive: true });
      }`);
      await page.mouse.wheel(0, 300);
      await expect.poll(() => page.evaluate<number>('window.qcWheel'), where).toBeGreaterThan(0);
      const delta = Math.round(await page.evaluate<number>('window.qcWheel'));
      await expect.poll(() => top(sel), where).toBe(delta);
      await page.mouse.move(900, 300);
      await expect(fan).not.toHaveAttribute('data-open', '');
    };
    await atRest(DOC, '創作 收合');
    await whenOpen(DOC, '創作 展開');
    await showStage(page, 'adapt');
    // QC-215: 適配 is the form alone (the original is not a column), so the wheel goes to it.
    // Short enough that 發布資料 scrolls by more than a wheel step.
    await page.setViewportSize({ width: 1440, height: 340 });
    await atRest(PANEL, '適配 發布資料 收合');
    await whenOpen(PANEL, '適配 發布資料 展開');
    await page.setViewportSize({ width: 1440, height: 900 });
    // Short enough that 發布資料 scrolls.
    await page.setViewportSize({ width: 760, height: 700 });
    await expect(page.locator('.tabs-area')).toHaveAttribute('data-narrow', '');
    expect(
      await page.evaluate<number>(
        `(() => { const p = document.querySelector('${PANEL}'); return p.scrollHeight - p.clientHeight; })()`,
      ),
    ).toBeGreaterThan(200);
    await atRest(PANEL, '適配窄版 發布資料 收合');
    await page.setViewportSize({ width: 1440, height: 900 });
    await showStage(page, 'create');
    await page.mouse.move(900, 300);
  });

  await test.step('適配：發布資料任何一行的字與欄位都不碰收合的扇形（1440、1100，從頭捲到尾）', async () => {
    await showStage(page, 'adapt');
    for (const width of [1440, 1100]) {
      await page.setViewportSize({ width, height: 900 });
      await page.mouse.move(width - 100, 300);
      await expect(page.locator('.tabs-area')).not.toHaveAttribute('data-narrow', '');
      await expect(fan).not.toHaveAttribute('data-open', '');
      await waitForRest(page);
      const m = await page.evaluate<{
        hits: string[];
        lines: number;
        minLeft: number;
        fanRight: number;
      }>(`(() => {
        const doc = document.querySelector('.tab-pane:not([hidden]) > .v2-stage .pd');
        const f = document.querySelector('.v2-fan:not([data-away])').getBoundingClientRect();
        const box = { left: f.left, right: f.left + ${String(48)}, top: f.bottom - ${String(48)}, bottom: f.bottom };
        const hits = []; let lines = 0; let minLeft = Infinity;
        const touch = (r, what) => {
          lines += 1;
          minLeft = Math.min(minLeft, r.left);
          if (r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom) hits.push(what);
        };
        for (let at = 0; at <= doc.scrollHeight; at += 40) {
          doc.scrollTop = at;
          // Fields draw their text inside the control: the control's box counts as its line.
          for (const c of doc.querySelectorAll('input, textarea, button, [role=combobox]')) {
            const b = c.getBoundingClientRect();
            if (b.height > 0 && b.width > 0) touch(b, at + ': ' + (c.getAttribute('aria-label') || c.tagName));
          }
          const walk = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (n.textContent.trim() === '') continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) touch(r, at + ': ' + n.textContent.slice(0, 12));
          }
        }
        doc.scrollTop = 0;
        return { hits, lines, minLeft, fanRight: box.right };
      })()`);
      const where = `${String(width)}: ${JSON.stringify({ ...m, hits: m.hits.slice(0, 5) })}`;
      expect(m.lines, where).toBeGreaterThan(40);
      expect(m.hits, where).toEqual([]);
      // No horizontal margin rule here (create's text column keeps 8 px right of the fan): the form
      // is a full-width scroller, and what holds is that no line or control ever meets the fan.
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await showStage(page, 'create');
    await page.mouse.move(900, 300);
  });

  await test.step('頂列：分頁一路排到右邊，「＋」永遠在列上（760 也是），拖曳區照常', async () => {
    // With a few tabs: 「＋」 does not drag, the bar after it does.
    const plus = await page.locator('.v2-top__new button').boundingBox();
    if (plus === null) throw new Error('no 「＋」');
    expect(await dragsAt(page, plus.x + plus.width / 2, plus.y + plus.height / 2)).toBe(false);
    expect(await dragsAt(page, plus.x + plus.width + 40, plus.y + plus.height / 2)).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press('Meta+n');
      await page
        .getByRole('menu', { name: '新建作品' })
        .getByRole('menuitem', { name: '文章' })
        .click();
    }
    await expect(bar(page)).toBeVisible();
    for (const width of [1440, 1100, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await page.mouse.move(width - 100, 400);
      await expect(page.locator('.v2-top__new button')).toBeVisible();
      const m = await page.evaluate<{ tabs: number; plus: number; bar: number }>(`(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return { tabs: r('.v2-top .tabbar').right, plus: r('.v2-top__new').right, bar: r('.v2-top').right };
      })()`);
      const where = `${String(width)}: ${JSON.stringify(m)}`;
      // Eight tabs do not fit: they run past the window's middle up to 「＋」, which ends at the
      // bar's 12 px padding (no stage in the middle any more).
      expect(m.tabs, where).toBeGreaterThan(width / 2);
      expect(Math.abs(m.plus - (m.bar - 12)), where).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('離開作品頁：沒有分頁、沒有扇形，只有「已開 N 個作品 ⌄」；選單回到作品；⌘1 開第一個', async () => {
    const count = await tablist(page).getByRole('tab').count();
    await goTo(page, '全部作品');
    await expect(fan).toHaveCount(0);
    await expect(page.locator('.v2-fan')).toBeHidden();
    await expect(page.locator('.v2-fan')).toHaveAttribute('inert', '');
    await expect(tablist(page)).toBeHidden();
    await expect(page.locator('.v2-tabs__strip')).toHaveAttribute('inert', '');
    await expect(page.locator('.v2-top__new')).toBeHidden();
    await expect(chip(page)).toBeVisible();
    await expect(chip(page)).toHaveAccessibleName(`已開 ${String(count)} 個作品`);
    await expect(chip(page)).toHaveAttribute('aria-haspopup', 'menu');
    // Where the tabs were, the bar drags; the button does not.
    const box = await chip(page).boundingBox();
    if (box === null) throw new Error('no 「已開 N 個作品」');
    expect(await dragsAt(page, box.x + box.width / 2, box.y + box.height / 2)).toBe(false);
    expect(await dragsAt(page, box.x + box.width + 60, box.y + box.height / 2)).toBe(true);
    await chip(page).click();
    const menu = page.getByRole('menu', { name: '已開的作品' });
    await expect(menu).toBeVisible();
    const items = menu.getByRole('menuitem');
    await expect(items).toHaveCount(count + 1);
    await expect(items.first()).toContainText(TITLES[0] ?? '');
    await expect(items.first()).toContainText('⌘1');
    await expect(items.nth(1)).toContainText('⌘2');
    await expect(items.last()).toHaveText('關閉全部作品分頁');
    await items.nth(1).click();
    await expect(bar(page)).toBeVisible();
    await expect(tablist(page)).toBeVisible();
    await expect(tablist(page).getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(chip(page)).toBeHidden();
    await expect(fan).toBeVisible();
    // ⌘1 from another page: to the first work, its tabs back.
    await goTo(page, '素材庫');
    await expect(tablist(page)).toBeHidden();
    await page.keyboard.press('Meta+1');
    await expect(bar(page)).toBeVisible();
    await expect(tablist(page).getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    await expect(fan).toBeVisible();
  });

  await test.step('減少動態效果：沒有長大、沒有位移，直接開、直接換', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const moves = await page.evaluate<string[]>(
      `[...document.querySelectorAll('.v2-fan:not([data-away]), .v2-fan:not([data-away]) *, .v2-top .tab, .v2-top__open')].map((e) => getComputedStyle(e).transitionProperty + ' | ' + getComputedStyle(e).transitionDelay)`,
    );
    for (const m of moves) {
      const [props = '', delays = ''] = m.split(' | ');
      expect(props, m).not.toMatch(/transform|(^|, )d(,|$)|all/);
      expect(
        delays.split(', ').every((x) => x === '0s'),
        m,
      ).toBe(true);
    }
    await page.mouse.move(900, 300);
    const { fan: o } = await corner(page);
    await page.mouse.move(o.x + 20, o.y - 20);
    await expect(fan).toHaveAttribute('data-open', '');
    await pickStage(page, '適配');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await page.mouse.move(900, 300);
    await expect(fan).not.toHaveAttribute('data-open', '');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await showStage(page, 'create');
  });

  await test.step('關閉全部作品分頁：都關掉，「已開 N 個作品」跟著不見', async () => {
    await goTo(page, '全部作品');
    await chip(page).click();
    await page
      .getByRole('menu', { name: '已開的作品' })
      .getByRole('menuitem', { name: '關閉全部作品分頁' })
      .click();
    await expect(chip(page)).toHaveCount(0);
    await expect(tablist(page).getByRole('tab')).toHaveCount(0);
    await expect(page.locator('.v2-fan')).toHaveCount(0);
  });
});
