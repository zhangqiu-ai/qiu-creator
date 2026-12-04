import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';
import {
  editorSide,
  expectSideOn,
  showStage,
  sideTabEl,
  sideToggle,
  stagePill,
  stages,
} from '../fixtures/side.js';

/*
 * QC-191 (PT-20261203-001, docs/evidence/qc191/qc191.md): the work's stage is a pill in the
 * middle of the window's top bar, and the right sidebar has one entry in the mode bar.
 * - The pill's centre is the window's (±1 px) in every stage, sidebar full or rail, right panel
 *   open or not; a stage change does not move it; the closed pill covers no tab.
 * - Hover (140 ms in, 280 ms out), a click, or keyboard focus opens it; ←→ change the stage;
 *   Esc closes it and keeps the focus; ⌥⌘1–3 change the stage and open it for 900 ms.
 * - Not on other pages. Reduce Motion: no transition, it simply opens and switches.
 * - Not the window's drag region: the pill as it is (68 closed, 174 open); the bar beside drags.
 * - The mode bar keeps no mode switch or inspector icons: one 側邊欄 toggle (⌥⌘0), with the
 *   last tab and every tab's key in its tip; the sidebar's tabs take ⌃⌘1–6 (decision
 *   2026-12-03) and close when theirs is in front.
 */

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });

async function centre(page: Page): Promise<{ pill: number; window: number; top: number }> {
  return page.evaluate<{ pill: number; window: number; top: number }>(`(() => {
    const r = document.querySelector('.v2-pill:not([data-away])').getBoundingClientRect();
    return { pill: r.left + r.width / 2, window: innerWidth / 2, top: r.top };
  })()`);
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

const TITLES = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];

test('v2 階段小標籤：視窗正中、不擋分頁、懸停／鍵盤／⌥⌘1–3、側邊欄一個入口與 ⌃⌘1–6（QC-191）', async ({
  desktop,
}) => {
  test.setTimeout(180_000);
  const { page, backend } = desktop;
  for (const title of TITLES)
    await backend.client.works.create({
      title,
      markdown: `# ${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n`,
      source: 'mac-app',
    });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  for (const title of TITLES) await openWork(page, title);
  const pill = stagePill(page);

  await test.step('作品列：沒有模式切換和五顆檢查器圖示，只有「側邊欄」開關與主按鈕', async () => {
    await expect(bar(page).getByRole('radiogroup')).toHaveCount(0);
    await expect(bar(page).getByRole('toolbar', { name: '檢查器' })).toHaveCount(0);
    await expect(bar(page).locator('[data-inspector]')).toHaveCount(0);
    await expect(sideToggle(page)).toHaveAccessibleName('側邊欄');
    await expect(sideToggle(page)).toHaveAttribute('aria-keyshortcuts', 'Alt+Meta+0');
    // The sidebar's own head has no collapse button: the toggle is its one way to close.
    await expect(editorSide(page).locator('.side__collapse')).toHaveCount(0);
    await expect(stages(page).getByRole('radio', { name: '創作' })).toBeChecked();
  });

  await test.step('小標籤在視窗正中（±1）：三個階段 × 側欄完整／圖示列 × 右側面板開／關', async () => {
    const toggleX: number[] = [];
    for (const rail of [false, true]) {
      if (rail) {
        await page.keyboard.press('Control+Meta+s');
        await expect
          .poll(async () =>
            Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0),
          )
          .toBe(52);
        // With motion on, the main column slides into place: measure where it comes to rest.
        await expect
          .poll(() =>
            page.evaluate<number>(
              "document.getAnimations().filter((a) => a.playState === 'running').length",
            ),
          )
          .toBe(0);
      }
      for (const panel of [false, true]) {
        if ((await sideToggle(page).getAttribute('aria-expanded')) !== String(panel))
          await sideToggle(page).click();
        await expect(sideToggle(page)).toHaveAttribute('aria-expanded', String(panel));
        let first: number | null = null;
        for (const stage of ['create', 'adapt', 'publish'] as const) {
          await showStage(page, stage);
          await page.mouse.move(700, 600);
          await expect(pill).not.toHaveAttribute('data-open', '');
          const c = await centre(page);
          const where = `rail ${String(rail)} panel ${String(panel)} ${stage}: ${JSON.stringify(c)}`;
          expect(Math.abs(c.pill - c.window), where).toBeLessThanOrEqual(1);
          // A stage change does not move it.
          if (first === null) first = c.pill;
          else expect(Math.abs(c.pill - first), where).toBeLessThanOrEqual(0.5);
          const box = await sideToggle(page).boundingBox();
          toggleX.push(Math.round(box?.x ?? 0));
        }
        await showStage(page, 'create');
      }
      if (rail) await page.keyboard.press('Control+Meta+s');
    }
    // The toggle stays put in every stage (the primary button keeps one width), panel shut or open.
    expect(new Set(toggleX).size, JSON.stringify(toggleX)).toBe(1);
    await page.mouse.move(700, 600);
    if ((await sideToggle(page).getAttribute('aria-expanded')) === 'true')
      await sideToggle(page).click();
  });

  await test.step('收合的小標籤不擋分頁：分頁區在它左邊 12px 以外，開很多分頁也是', async () => {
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
      await page.mouse.move(width / 2, 600);
      await expect(pill).not.toHaveAttribute('data-open', '');
      const gap = await page.evaluate<{ tabs: number; pill: number; covered: string[] }>(`(() => {
        const p = document.querySelector('.v2-top__pill-hit').getBoundingClientRect();
        const covered = [...document.querySelectorAll('.v2-top [role="tab"], .v2-top .tabbar__all-btn, .v2-top__new button')]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > p.left && r.left < p.right; })
          .map((el) => el.textContent);
        return { tabs: document.querySelector('.v2-top__tabs').getBoundingClientRect().right, pill: p.left, covered };
      })()`);
      const where = `${String(width)}: ${JSON.stringify(gap)}`;
      expect(gap.pill - gap.tabs, where).toBeGreaterThanOrEqual(11.5);
      expect(gap.covered, where).toEqual([]);
      expect(Math.abs((await centre(page)).pill - width / 2), where).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('拖曳區：小標籤只在自己身上不拖（收合 68、展開 174），旁邊的頂列照樣拖', async () => {
    await page.mouse.move(700, 600);
    await expect(pill).not.toHaveAttribute('data-open', '');
    const c = await centre(page);
    const y = c.top + 14;
    expect(await dragsAt(page, c.window, y)).toBe(false);
    expect(await dragsAt(page, c.window - 33, y)).toBe(false);
    expect(await dragsAt(page, c.window + 33, y)).toBe(false);
    expect(await dragsAt(page, c.window + 40, y)).toBe(true);
    expect(await dragsAt(page, c.window + 86, y)).toBe(true);
    await pill.hover();
    await expect(pill).toHaveAttribute('data-open', '');
    expect(await dragsAt(page, c.window - 86, y)).toBe(false);
    expect(await dragsAt(page, c.window + 86, y)).toBe(false);
    expect(await dragsAt(page, c.window + 95, y)).toBe(true);
    // The top of the bar above it drags as before.
    expect(await dragsAt(page, c.window, 3)).toBe(true);
  });

  await test.step('懸停意圖：停一下才開，離開稍等才收；點一下也開（iPad 之後也能用）', async () => {
    await page.mouse.move(700, 600);
    await expect(pill).not.toHaveAttribute('data-open', '');
    const c = await centre(page);
    await page.mouse.move(c.window, c.top + 14);
    await expect(pill).toHaveAttribute('data-open', '');
    await page.mouse.move(c.window, 600);
    await expect(pill).not.toHaveAttribute('data-open', '');
    await pill.click();
    await expect(pill).toHaveAttribute('data-open', '');
    await stages(page).getByRole('radio', { name: '適配' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    // A pick with the pointer leaves no focus that holds it open.
    await page.mouse.move(c.window, 600);
    await expect(pill).not.toHaveAttribute('data-open', '');
    await showStage(page, 'create');
    await page.mouse.move(700, 600);
  });

  await test.step('鍵盤：Tab 進來就展開，←→ 換階段，Esc 收合、焦點留著', async () => {
    // In the order of Tab it follows the window's own buttons (‹ ›), the top row's first.
    await page.locator('.chrome__btn').last().focus();
    await page.keyboard.press('Tab');
    const create = stages(page).getByRole('radio', { name: '創作' });
    await expect(create).toBeFocused();
    await expect(pill).toHaveAttribute('data-open', '');
    await page.keyboard.press('ArrowRight');
    await expect(stages(page).getByRole('radio', { name: '適配' })).toBeChecked();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await page.keyboard.press('ArrowLeft');
    await expect(create).toBeChecked();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await page.keyboard.press('Escape');
    await expect(pill).not.toHaveAttribute('data-open', '');
    await expect(create).toBeFocused();
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  });

  await test.step('⌥⌘1–3 換階段並展開 900ms 再收；⌘1–3 照舊跳分頁', async () => {
    await pane(page).locator('main.editor .qc-md-editor__content').click();
    // When it opens and closes, noted as it happens (the first 適配 may take longer to draw
    // than the 900 ms it stays open); focus and presses beside them, to tell why if it fails.
    await page.evaluate(`{
      const log = (window.qcPill = []);
      const el = document.querySelector('.v2-pill:not([data-away])');
      new MutationObserver(() => log.push([el.hasAttribute('data-open'), performance.now()]))
        .observe(el, { attributes: true, attributeFilter: ['data-open'] });
      for (const type of ['focusin', 'focusout', 'pointerdown'])
        document.addEventListener(type, (e) => log.push([type, performance.now(), String(e.target.className)]), true);
      addEventListener('keydown', () => { window.qcKey = performance.now(); }, { capture: true, once: true });
    }`);
    await page.keyboard.press('Alt+Meta+Digit2');
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await expect(pill).not.toHaveAttribute('data-open', '');
    const log = await page.evaluate<[boolean | string, number][]>('window.qcPill');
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
    for (const radio of ['創作', '適配', '發布'])
      await expect(stages(page).getByRole('radio', { name: radio })).toHaveAttribute(
        'aria-keyshortcuts',
        `Alt+Meta+${String(['創作', '適配', '發布'].indexOf(radio) + 1)}`,
      );
    const tablist = page.getByRole('tablist', { name: '已開啟的作品' });
    await page.keyboard.press('Meta+1');
    await expect(tablist.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Meta+2');
    await expect(tablist.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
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
      '打開側邊欄（上次：發布快覽）  ⌥⌘0\nAI ⌃⌘1 · 歷史 ⌃⌘2 · 素材 ⌃⌘3 · 屬性 ⌃⌘4 · 發布快覽 ⌃⌘5',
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

  await test.step('作品庫等頁面沒有小標籤，分頁區的右界不變', async () => {
    const right = async (): Promise<number> =>
      page.evaluate<number>(
        "document.querySelector('.v2-top__tabs').getBoundingClientRect().right",
      );
    const before = await right();
    await goTo(page, '全部作品');
    await expect(page.locator('.v2-pill:not([data-away])')).toHaveCount(0);
    await expect(page.locator('.v2-pill')).toBeHidden();
    expect(Math.abs((await right()) - before)).toBeLessThanOrEqual(0.5);
    // Not reachable with Tab either.
    await expect(page.locator('.v2-pill')).toHaveAttribute('inert', '');
    await goTo(page, '素材庫');
    await expect(page.locator('.v2-pill')).toBeHidden();
    await page.locator('.v2-top .tab').first().click();
    await expect(stagePill(page)).toBeVisible();
  });

  await test.step('760：「＋」收進「⌄」選單第一項', async () => {
    await page.setViewportSize({ width: 760, height: 900 });
    await expect(page.locator('.v2-top__new')).toBeHidden();
    await page.locator('.v2-top .tabbar__all-btn').click();
    const first = page.getByRole('dialog', { name: '全部分頁' }).locator('.pop__item').first();
    await expect(first).toContainText('新建作品');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('.v2-top__new')).toBeVisible();
  });

  await test.step('減少動態效果：沒有過場，直接開、直接換', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const durations = await page.evaluate<string[]>(
      `[...document.querySelectorAll('.v2-pill:not([data-away]), .v2-pill:not([data-away]) *')].map((e) => getComputedStyle(e).transitionDuration)`,
    );
    for (const d of durations)
      expect(
        d.split(', ').every((x) => x === '0s'),
        d,
      ).toBe(true);
    const c = await centre(page);
    await page.mouse.move(c.window, c.top + 14);
    await expect(pill).toHaveAttribute('data-open', '');
    await stages(page).getByRole('radio', { name: '適配' }).click();
    await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  });
});
