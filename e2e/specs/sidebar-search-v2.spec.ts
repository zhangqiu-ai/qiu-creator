import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-189: the v2 sidebar's 搜尋 ⌘K looked selected all the time (a white field with an edge on
 * the grey sidebar). At rest it now shows the sidebar's own colour, in light, dark and the rail;
 * hover, keyboard focus, the open palette and a press each change it.
 */

const NAV = 'nav[aria-label="主導航"]:not([data-leaving])';
const BUTTON = `${NAV} .v2-sb__search`;
const search = (page: Page): Locator =>
  page.getByRole('navigation', { name: '主導航' }).getByRole('button', { name: '搜尋' });
const side = (page: Page): Locator => page.locator('.v2-frame__side');

/** The colour seen behind `selector`: its own fill, or the first filled ancestor's. */
function shown(page: Page, selector: string): Promise<string> {
  return page.evaluate<string>(
    `(() => { for (let at = document.querySelector(${JSON.stringify(selector)}); at !== null; at = at.parentElement) { const bg = getComputedStyle(at).backgroundColor; if (bg !== 'rgba(0, 0, 0, 0)') return bg; } return 'none'; })()`,
  );
}

/** One computed style of the 搜尋 button. */
function style(page: Page, property: string): Promise<string> {
  return page.evaluate<string>(
    `getComputedStyle(document.querySelector(${JSON.stringify(BUTTON)}))[${JSON.stringify(property)}]`,
  );
}

/** A v2 colour token as the page computes it. */
function token(page: Page, name: string): Promise<string> {
  return page.evaluate<string>(
    `(() => { const probe = document.createElement('div'); probe.style.background = 'var(${name})'; document.body.append(probe); const bg = getComputedStyle(probe).backgroundColor; probe.remove(); return bg; })()`,
  );
}

async function atRest(page: Page): Promise<string> {
  const panel = await token(page, '--ui-bg-panel');
  const surface = await token(page, '--ui-bg-surface');
  expect(panel).not.toBe(surface);
  await expect.poll(() => shown(page, BUTTON)).toBe(panel);
  expect(await shown(page, NAV)).toBe(panel);
  expect(await style(page, 'borderTopWidth')).toBe('0px');
  return panel;
}

async function states(page: Page): Promise<void> {
  const button = search(page);
  const rest = await atRest(page);
  const hover = await token(page, '--ui-bg-hover');
  const selected = await token(page, '--ui-bg-selected');

  await button.hover();
  await expect.poll(() => shown(page, BUTTON)).toBe(hover);
  await page.mouse.move(700, 600);
  await expect.poll(() => shown(page, BUTTON)).toBe(rest);

  // Keyboard focus: the ring and the hover fill.
  await page.keyboard.press('Shift');
  await button.focus();
  expect(
    await page.evaluate<boolean>(
      `document.querySelector(${JSON.stringify(BUTTON)}).matches(':focus-visible')`,
    ),
  ).toBe(true);
  await expect.poll(() => shown(page, BUTTON)).toBe(hover);
  expect(await style(page, 'outlineStyle')).not.toBe('none');

  // Open, from here and from ⌘K: aria-expanded and the selected fill, until it closes.
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await page.mouse.move(700, 600);
  await expect.poll(() => shown(page, BUTTON)).toBe(selected);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  await page
    .locator('main')
    .first()
    .click({ position: { x: 5, y: 5 } });
  await expect.poll(() => shown(page, BUTTON)).toBe(rest);
  await page.keyboard.press('Meta+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => shown(page, BUTTON)).toBe(selected);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await page
    .locator('main')
    .first()
    .click({ position: { x: 5, y: 5 } });

  // Pressed: the selected fill while the button is down.
  const box = await button.boundingBox();
  if (box === null) throw new Error('搜尋 is not on screen');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(() => shown(page, BUTTON)).toBe(selected);
  await page.mouse.move(700, 600);
  await page.mouse.up();
  await expect.poll(() => shown(page, BUTTON)).toBe(rest);
}

test('側欄「搜尋 ⌘K」靜止時是側欄底色，不像被選中；滑過、鍵盤焦點、面板開著、按下都有回饋（QC-189）', async ({
  desktop,
}) => {
  const { page } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await expect(search(page)).toBeVisible();

  await test.step('淺色', async () => {
    await page.emulateMedia({ colorScheme: 'light' });
    await states(page);
  });
  await test.step('深色', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await states(page);
  });
  await test.step('收成圖示列：靜止時一樣是側欄底色，滑過才變', async () => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.keyboard.press('Control+Meta+s');
    await expect
      .poll(async () => Math.round((await side(page).boundingBox())?.width ?? 0))
      .toBe(52);
    const rest = await atRest(page);
    await search(page).hover();
    await expect.poll(() => shown(page, BUTTON)).toBe(await token(page, '--ui-bg-hover'));
    await page.mouse.move(700, 600);
    await expect.poll(() => shown(page, BUTTON)).toBe(rest);
    await page.keyboard.press('Control+Meta+s');
    await expect
      .poll(async () => Math.round((await side(page).boundingBox())?.width ?? 0))
      .not.toBe(52);
  });
});
