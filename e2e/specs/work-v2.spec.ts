import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import {
  editorSide,
  expectSideOn,
  openFan,
  pickStage,
  stageFan,
  stages,
  toggleSideTab,
} from '../fixtures/side.js';

/*
 * QC-161 M2-4: the v2 work frame (PT-20261130-003 boards 06, V-01–V-09). Each
 * work is in 創作, 適配 or 發布 (the switch, ⌥⌘1–3, the primary button; kept
 * per work, across reloads; QC-191: the switch is the top bar's pill); the
 * inspectors are the sidebar's tabs, opened by the mode bar's toggle (AI, 歷史,
 * 素材, 屬性, 發布快覽; no AI for 貼圖); 適配 shows 發布資料 beside the text and
 * 發布 the preview beside its checklist; the status bar follows the mode.
 * Also: ⌥⌘K for a link (⌘K is search), ⇧⌘P goes to 發布, the sidebar shows
 * the work's project and its rail keeps 工具 in sight with many projects, and
 * the M0 findings fixed in v2 (跟隨 governs the highlight, over a limit has its
 * own icon). QC161_SHOTS=<dir> saves shots for the side-by-side.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC161_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.mouse.move(0, 450);
  await page.evaluate('document.activeElement && document.activeElement.blur()');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(dir, `m2-4-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
// QC-191: the stage is the top bar's pill; the inspectors are the sidebar's own tabs.
const modes = (page: Page): Locator => stages(page);
const expectStage = async (page: Page, name: '創作' | '適配' | '發布'): Promise<void> => {
  await openFan(page);
  await expect(modes(page).getByRole('radio', { name })).toBeChecked();
  await page.mouse.move(10, 10);
  await expect(stageFan(page)).not.toHaveAttribute('data-open', '');
};
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });

const LONG = '阳台种番茄的第一个夏天：从一粒种子到二十斤果实的完整记录';

async function openWork(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(bar(page)).toBeVisible();
}

test('v2 作品外框：三模式、檢查器、狀態列、⌥⌘K、側欄項目（QC-161 M2-4）', async ({ desktop }) => {
  test.setTimeout(240_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const project = await c.projects.create({ name: '阳台种菜', color: 3 });
  await c.works.create({
    title: LONG,
    markdown: `# ${LONG}\n\n今年春天，我在六平米的阳台上种了四棵番茄。\n\n三月中旬播种，第七天出芽。\n`,
    source: 'mac-app',
    project_ids: [project.id],
    tags: ['番茄'],
  });
  await c.works.create({ title: '周末拍的六张早餐', type: 'image', source: 'mac-app' });
  for (let i = 0; i < 22; i += 1)
    await c.projects.create({ name: `另一个项目 ${String(i + 1)}`, color: i % 8 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await expect(nav(page)).toBeVisible();

  await test.step('創作：模式列（路徑、狀態、模式、檢查器、進入適配），狀態列，側欄選中所屬項目', async () => {
    await openWork(page, LONG);
    await expect(bar(page)).toContainText('阳台种菜');
    await expect(bar(page)).toContainText('創作中');
    await expectStage(page, '創作');
    await expect(bar(page).locator('.v2-stage-sw__trigger')).toContainText('創作');
    await expect(status(page)).toContainText('字');
    await expect(status(page)).toContainText('已儲存');
    // QC-161 M3: 視覺／源碼 is at the status bar's right; the version is in 屬性.
    await expect(status(page).getByRole('radio', { name: '視覺' })).toBeChecked();
    await expect(nav(page).locator('.sb-proj__row--holds')).toHaveText(/阳台种菜/);
    await shot(page, 'create-1440');
  });

  await test.step('檢查器：AI、屬性（狀態、標籤、項目）、發布快覽，一次一個，可關', async () => {
    const side = pane(page).locator('section.side');
    await toggleSideTab(page, 'AI');
    await expectSideOn(page, 'AI');
    await expect(side.locator('.side__panel')).toBeVisible();
    await shot(page, 'create-ai');
    await toggleSideTab(page, '屬性');
    const props = side.getByRole('complementary', { name: '屬性' });
    await expect(props.getByRole('combobox', { name: '狀態' })).toContainText('創作中');
    await expect(props).toContainText('r1');
    await expect(props.getByRole('button', { name: '在「歷史」查看' })).toBeVisible();
    await expect(props.getByRole('group', { name: '標籤' })).toContainText('番茄');
    await expect(props).toContainText('阳台种菜');
    // The text column no longer carries the status, tags and project row.
    await expect(pane(page).locator('main .editor__meta')).toHaveCount(0);
    await shot(page, 'create-props');
    await toggleSideTab(page, '發布快覽');
    const glance = side.getByRole('complementary', { name: '發布快覽' });
    await expect(glance.getByRole('button', { name: /小紅書/ })).toBeVisible();
    await expect(glance.getByRole('button', { name: /公眾號/ })).toBeVisible();
    await shot(page, 'create-glance');
    // Every leaving copy, as it is put in (it may be gone before a later look).
    await page.evaluate(`{
      window.qcCopies = [];
      new MutationObserver((list) => {
        for (const m of list)
          for (const n of m.addedNodes)
            if (n instanceof HTMLElement && n.hasAttribute('data-leaving'))
              window.qcCopies.push({ inert: n.inert, hidden: n.getAttribute('aria-hidden'), pointer: getComputedStyle(n).pointerEvents });
      }).observe(document.body, { childList: true, subtree: true });
    }`);
    await toggleSideTab(page, '發布快覽');
    // The panel, not its leaving copy that fades out beside it (QC-182 B2, motion on).
    await expect(side.locator('.side__panel:not([data-leaving])')).toBeHidden();
    // While the copy is there it is only a picture: inert, hidden from assistive technology,
    // not hit by the pointer, and Tab never lands in it. It goes once its fade ends.
    const copy = page.locator('[data-leaving]');
    const leaving = await page.evaluate<
      { inert: boolean; hidden: string | null; pointer: string; hit: boolean; focused: boolean }[]
    >(`[...document.querySelectorAll('[data-leaving]')].map((el) => {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        inert: el.inert,
        hidden: el.getAttribute('aria-hidden'),
        pointer: getComputedStyle(el).pointerEvents,
        hit: at !== null && el.contains(at),
        focused: el.contains(document.activeElement),
      };
    })`);
    for (const c of leaving)
      expect(c).toEqual({
        inert: true,
        hidden: 'true',
        pointer: 'none',
        hit: false,
        focused: false,
      });
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate<boolean>(
        "[...document.querySelectorAll('[data-leaving]')].some((el) => el.contains(document.activeElement))",
      ),
    ).toBe(false);
    await expect(copy).toHaveCount(0);
    const made =
      await page.evaluate<{ inert: boolean; hidden: string | null; pointer: string }[]>(
        'window.qcCopies',
      );
    // With motion on the panel leaves a copy (QC-182 B2); in test mode none is made.
    expect(made.length > 0).toBe(process.env['QC_E2E_MOTION'] === 'on');
    for (const c of made) expect(c).toEqual({ inert: true, hidden: 'true', pointer: 'none' });
  });

  await test.step('發布快覽 → 適配：發布資料在主區，原稿在左；over 有自己的圖示', async () => {
    await toggleSideTab(page, '發布快覽');
    await pane(page)
      .getByRole('complementary', { name: '發布快覽' })
      .getByRole('button', { name: /公眾號/ })
      .click();
    await expectStage(page, '適配');
    // M4 (V-03): the platform tabs go across the work, above the original and the fields.
    const platbar = pane(page).locator('.v2-platbar');
    await expect(platbar.getByRole('tab', { name: /公眾號/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // QC-215: the form is the workspace; the original is a reference opened from 查看原稿.
    await expect(pane(page).locator('main')).toBeHidden();
    // The title is over 小紅書's 20: its tab counts it and names it in words (QC-268), no dot.
    const redbook = platbar.getByRole('tab', { name: /小紅書/ });
    await expect(redbook).toContainText('差 2 項');
    await expect(redbook).toHaveAttribute('title', /標題.*超.*\d+ 字/);
    // QC-203: the status bar does not repeat the platforms; the tab above is where 小紅書 says it.
    await expect(status(page)).not.toContainText('小紅書');
    await expect(status(page).locator('[data-platform-icon]')).toHaveCount(0);
    await expect(bar(page).locator('.v2-stage-sw__trigger')).toContainText('適配');
    // The original is a read-only reference here (M4): no format toolbar, 編輯原稿 instead.
    await pane(page).locator('.v2-stage').getByRole('button', { name: '查看原稿' }).click();
    await expect(pane(page).locator('main .v2-edtb')).toHaveCount(0);
    await expect(
      pane(page)
        .getByRole('group', { name: '原稿參考 · 唯讀' })
        .getByRole('button', { name: '編輯原稿' }),
    ).toBeVisible();
    await pane(page)
      .getByRole('group', { name: '原稿參考 · 唯讀' })
      .getByRole('button', { name: '收起原稿' })
      .click();
    await shot(page, 'adapt-1440');
    // QC-215: the inspector is docked beside the form from 960 wide, covering no field; it keeps
    // its width and runs down to the status bar like the docked one in 創作.
    // The inspector's open state is the person's, kept from 創作: make sure it is open on this tab.
    if ((await pane(page).locator('.side.side--collapsed').count()) === 0)
      await expect(pane(page).locator('section.side:not(.side--drawer)')).toBeVisible();
    else await toggleSideTab(page, '發布快覽');
    const panel = pane(page).locator(
      'section.side:not(.side--drawer) .side__panel:not([hidden]):not([data-leaving])',
    );
    await expect(panel).toBeVisible();
    // 380 with the 1 px divider the docked inspector carries.
    expect(Math.round((await panel.boundingBox())?.width ?? 0)).toBeGreaterThanOrEqual(379);
    const panelBox = await panel.boundingBox();
    const stageBox = await pane(page).locator('.v2-stage').boundingBox();
    expect(Math.round((stageBox?.x ?? 0) + (stageBox?.width ?? 0))).toBeLessThanOrEqual(
      Math.round(panelBox?.x ?? 0),
    );
    await shot(page, 'adapt-docked');
    await toggleSideTab(page, '發布快覽');
    await expect(panel).toBeHidden();
    await expect(page.locator('[data-leaving]')).toHaveCount(0);
  });

  await test.step('窄視窗：適配與發布改成單欄，不留一片空白', async () => {
    const stage = pane(page).locator('.v2-stage');
    const area = page.locator('.tabs-area');
    for (const [w, h] of [
      [1024, 768],
      [760, 640],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await expect(area).toHaveAttribute('data-narrow', '');
      await expect(pane(page).locator('main')).toBeHidden();
      // The one column is the stage, across the work area.
      await expect
        .poll(async () => {
          const a = await area.boundingBox();
          const s = await stage.boundingBox();
          return Math.round((a?.width ?? 0) - (s?.width ?? 0));
        })
        .toBeLessThanOrEqual(1);
    }
    await shot(page, 'adapt-760');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(area).not.toHaveAttribute('data-narrow', '');
    // Wide again: still the form alone (the original is out of the way until 查看原稿).
    await expect(pane(page).locator('main')).toBeHidden();
  });

  await test.step('發布：預覽加發布檢查；跟隨只在正文，並且管高亮（M0）', async () => {
    await pickStage(page, '發布');
    await expectStage(page, '發布');
    await expect(pane(page).locator('main')).toBeHidden();
    // M5 (V-06): 發布檢查 is the chosen platform's items; the chip in the
    // preview's toolbar says how many are left (QC-215, QC-268), not the status bar.
    await expect(
      pane(page).locator('.v2-stage').getByRole('button', { name: '打開發布檢查' }),
    ).toContainText(/還差 \d+ 項/);
    await expect(status(page)).not.toContainText(/還差/);
    const stage = pane(page).locator('.v2-stage');
    // QC-223: 正文 is on the left (default) and shows 跟隨; 刷到時 is on the right and hides 跟隨.
    const tabs = stage.getByRole('tablist').first().getByRole('tab');
    await expect(tabs).toHaveText(['正文', '刷到時']);
    const follow = stage.locator('.pv-follow');
    await expect(follow).toBeVisible();
    await stage.getByRole('tab', { name: '刷到時' }).click();
    await expect(stage.locator('.pv-follow')).toHaveCount(0);
    // QC-162: 小紅書's card shows two lines of the long title and an ellipsis, no half of a third;
    // the whole title is its tip.
    await pane(page)
      .locator('.v2-platbar')
      .getByRole('tab', { name: /小紅書/ })
      .click();
    const cardTitle = stage.locator('.ph-mine .ph-fcard__t');
    await expect(cardTitle).toHaveAttribute('title', LONG);
    // Layout sizes, not screen boxes: the phone is drawn scaled.
    const cut = await cardTitle.evaluate((n) => {
      const button = n as unknown as {
        clientHeight: number;
        firstElementChild: { offsetHeight: number };
      };
      const style = (
        globalThis as unknown as {
          getComputedStyle: (e: unknown) => {
            lineHeight: string;
            paddingTop: string;
            paddingBottom: string;
          };
        }
      ).getComputedStyle(n);
      const text = button.firstElementChild.offsetHeight;
      return {
        lines: text / parseFloat(style.lineHeight),
        // The button holds the text and its padding, nothing more.
        gap:
          button.clientHeight -
          parseFloat(style.paddingTop) -
          parseFloat(style.paddingBottom) -
          text,
      };
    });
    expect(cut.lines).toBeGreaterThan(1.95);
    expect(cut.lines).toBeLessThan(2.05);
    expect(Math.abs(cut.gap)).toBeLessThanOrEqual(1);
    await stage.getByRole('tab', { name: '正文' }).click();
    await expect(follow).toBeVisible();
    await shot(page, 'publish-1440');
    if ((await follow.getAttribute('aria-pressed')) === 'true') await follow.click();
    await expect(stage.locator('.curp')).toHaveCount(0);
  });

  await test.step('⌥⌘1–3 切模式；每件作品記得自己的模式，重新載入後也是', async () => {
    await page.keyboard.press('Alt+Meta+Digit1');
    await expectStage(page, '創作');
    await openWork(page, '周末拍的六张早餐');
    // 貼圖 has the AI tab too (QC-268).
    await expect(editorSide(page).locator('.side__tab').filter({ hasText: 'AI' })).toHaveCount(1);
    await expect(editorSide(page).locator('.side__tab').filter({ hasText: '歷史' })).toHaveCount(1);
    await expectStage(page, '創作');
    await page.keyboard.press('Alt+Meta+Digit3');
    await expectStage(page, '發布');
    await page
      .getByRole('tablist', { name: '已開啟的作品' })
      .getByRole('tab', { name: /阳台种番茄/ })
      .click();
    await expectStage(page, '創作');
    await page.reload();
    await expect(nav(page)).toBeVisible();
    // Each work's mode is kept on this Mac, whichever tabs come back.
    await openWork(page, '周末拍的六张早餐');
    await expectStage(page, '發布');
    await openWork(page, LONG);
    await expectStage(page, '創作');
  });

  await test.step('⇧⌘P 到發布再回來；⌥⌘K 在選取文字時插入連結', async () => {
    await page.keyboard.press('Meta+Shift+KeyP');
    await expectStage(page, '發布');
    await page.keyboard.press('Meta+Shift+KeyP');
    await expectStage(page, '創作');
    await expect(
      pane(page).getByRole('toolbar', { name: '格式' }).getByRole('button', { name: '連結' }),
    ).toHaveAttribute('aria-keyshortcuts', 'Alt+Meta+K');
    // A selection made with the keys, as a person would.
    await pane(page).locator('.qc-md-editor__content p').first().click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Alt+Meta+KeyK');
    await expect(page.locator('[class*="linkDialogEditForm"]')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('側欄收成圖示列：項目一個按鈕，清單可捲動，工具仍在畫面內', async () => {
    await page.keyboard.press('Control+Meta+s');
    await expect
      .poll(async () =>
        Math.round((await page.locator('.v2-frame__side').boundingBox())?.width ?? 0),
      )
      .toBe(52);
    await expect(nav(page).locator('.sb-proj__row')).toHaveCount(0);
    const tools = nav(page).getByRole('button', { name: '素材庫', exact: true });
    const box = await tools.boundingBox();
    expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThan(900);
    await nav(page).getByRole('button', { name: '項目', exact: true }).click();
    const menu = page.getByRole('menu', { name: '項目' });
    await expect(menu.getByRole('menuitem')).toHaveCount(23);
    expect(
      await menu.evaluate((n) => {
        const el = n as unknown as { scrollHeight: number; clientHeight: number };
        return el.scrollHeight > el.clientHeight;
      }),
    ).toBe(true);
    await shot(page, 'rail-projects');
    await menu.getByRole('menuitem', { name: '阳台种菜' }).click();
    await expect(page.getByRole('heading', { name: '阳台种菜', level: 1 })).toBeVisible();
    await page.keyboard.press('Control+Meta+s');
  });
});
