import { expect, type Locator, type Page } from '@playwright/test';
import { shellOf } from './nav.js';

/**
 * The work editor's right sidebar (QC-085): 預覽, AI, 歷史, 素材 are its
 * tabs. Specs that used the old 預覽 / 歷史 buttons bring a tab forward here.
 * In shell v2 (QC-161) the same panels are inspectors (AI is 頁間, QC-209); since QC-191 their only
 * entry is the sidebar's own head, opened by the 作品列's 側邊欄 toggle;
 * showSideTab() opens the one of that name there. v2 has no 預覽 tab: its
 * preview is the stage of 適配 and 發布: showSideTab(page, '預覽') goes to
 * 適配 there (showStage() for 發布).
 */

/** The visible work tab's sidebar. */
export function editorSide(page: Page): Locator {
  return page.locator('.tab-pane:not([hidden]) section.side');
}

/** The sidebar's panel area of the visible work tab (all its tabs' content). */
export function sidePane(page: Page): Locator {
  return page.locator('.tab-pane:not([hidden]) .side__body');
}

/**
 * Bring a sidebar tab forward, opening the sidebar when it is collapsed.
 * `name` is the tab's label in the current language (預覽, AI, 歷史, 素材, …).
 */
export async function showSideTab(page: Page, name: string): Promise<void> {
  if ((await shellOf(page)) === 'v2') {
    await showInspector(page, name);
    return;
  }
  const side = editorSide(page);
  await expect(side).toBeVisible();
  const label = new RegExp(`^${name}`);
  // Only the sidebar's own tabs (panels have tabs too, like 發布資料's AI 生成).
  const tab = side.getByRole('tab', { name: label }).and(side.locator('.side__tab'));
  if (!(await tab.isVisible())) {
    await side.locator('.side__rail').getByRole('button', { name: label }).click();
  }
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** v2 (QC-217): the top bar's right-corner 側邊欄 toggle. */
export function sideToggle(page: Page): Locator {
  return page.locator('.v2-top__end .v2-modebar__side');
}

/** v2's AI tab is AI (QC-217). */
function headName(name: string): string {
  return name;
}

/** v2: the sidebar's own head tab called `name` in the visible work. */
export function sideHeadTab(page: Page, name: string): Locator {
  const side = editorSide(page);
  // From the start of its name: a count may follow (提案 2).
  return side
    .getByRole('tab', { name: new RegExp(`^${headName(name)}`) })
    .and(side.locator('.side__tab'));
}

/** v2: the sidebar is open on the tab called `name`. */
export async function expectSideOn(page: Page, name: string): Promise<void> {
  await expect(sideToggle(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(sideHeadTab(page, name)).toHaveAttribute('aria-selected', 'true');
}

/** Hide the sidebar (its collapse button; v2: the 作品列's toggle); the editor keeps the room. */
export async function collapseSide(page: Page): Promise<void> {
  const side = editorSide(page);
  if ((await shellOf(page)) === 'v2') {
    const toggle = sideToggle(page);
    if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  } else {
    const button = side.locator('.side__collapse');
    if (await button.isVisible()) await button.click();
  }
  await expect(side.locator('.side__panel')).toBeHidden();
}

/** v2: open the inspector called `name` (AI = 頁間, 屬性, 歷史, 素材, 提案, …) in the sidebar's head. */
async function showInspector(page: Page, name: string): Promise<void> {
  if (/^預覽/.test(name)) {
    await showStage(page, 'adapt');
    return;
  }
  const toggle = sideToggle(page);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const tab = sideHeadTab(page, name);
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/**
 * v2: the work in front to 適配 or 發布 (the mode bar), where the preview is
 * (#preview-panel in the stage). Back to 創作 with 'create'.
 */
export async function showStage(page: Page, mode: 'create' | 'adapt' | 'publish'): Promise<void> {
  const pane = page.locator('.tab-pane:not([hidden])');
  await expect(pane.locator('main.editor')).toBeAttached();
  if ((await pane.getAttribute('data-mode')) !== mode) {
    const name = ({ create: '創作', adapt: '適配', publish: '發布' } as const)[mode];
    await openFan(page);
    await pickStage(page, name);
    await page.mouse.move(10, 10);
    await expect(stageFan(page)).not.toHaveAttribute('data-open', '');
  }
  await expect(pane).toHaveAttribute('data-mode', mode);
  if (mode !== 'create') await expect(pane.locator('#preview-panel')).toBeVisible();
}

/** v2 (QC-217): the merged top-right stage switcher in the mode bar. */
export function stageFan(page: Page): Locator {
  return page.locator('.tab-pane:not([hidden]) .v2-stage-sw');
}

/** v2 (QC-217): hover to expand the top-right stage switcher into the 3-stage control. */
export async function openFan(page: Page): Promise<void> {
  const sw = stageFan(page);
  if ((await sw.getAttribute('data-open')) === null) {
    await page.mouse.move(10, 10);
    await sw.hover();
  }
  await expect(sw).toHaveAttribute('data-open', '');
}

/** v2 (QC-217): pick a stage from the expanded stage switcher. */
export async function pickStage(page: Page, name: '創作' | '適配' | '發布'): Promise<void> {
  await openFan(page);
  await stages(page).getByRole('radio', { name }).click();
}

/**
 * v2 (QC-191): what a click on an inspector icon did before, through the sidebar's one
 * entry: open on `name`, or close when it is already in front (the store's toggleTab).
 */
export async function toggleSideTab(page: Page, name: string): Promise<void> {
  const toggle = sideToggle(page);
  const tab = sideHeadTab(page, name);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  } else if ((await tab.getAttribute('aria-selected')) === 'true') await toggle.click();
  else await tab.click();
}

/** v2 (QC-197): the stage fan's three, 創作／適配／發布 (radios; checked is the stage). */
export function stages(page: Page): Locator {
  return stageFan(page).getByRole('radiogroup', { name: '工作階段' });
}

/** v2: the sidebar head's tab called `name`, shown or not (a hidden panel keeps its tabs). */
export function sideTabEl(page: Page, name: string): Locator {
  return editorSide(page)
    .locator('.side__tab')
    .filter({ hasText: new RegExp(headName(name)) });
}

/** v2: the sidebar is open on the tab called `name` (as an inspector icon was pressed). */
export async function isSideOn(page: Page, name: string): Promise<boolean> {
  return (
    (await sideToggle(page).getAttribute('aria-expanded')) === 'true' &&
    (await sideHeadTab(page, name).getAttribute('aria-selected')) === 'true'
  );
}
