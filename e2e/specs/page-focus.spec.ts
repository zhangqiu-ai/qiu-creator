import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-140 換頁焦點: after switching pages the new title still takes focus (a
 * screen reader and the keyboard start there), but someone using the pointer
 * sees no focus ring; someone using the keyboard does, and Tab shows it as
 * always.
 * Set QC140_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC140_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc140-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const V2 = process.env['QC_SHELL'] === 'v2';

/** How a page is reached: the mouse clicks, the keyboard focuses and presses Enter. */
type Way = 'pointer' | 'keyboard';

async function press(page: Page, target: Locator, way: Way): Promise<void> {
  if (way === 'pointer') {
    await target.click();
    return;
  }
  await target.focus();
  await page.keyboard.press('Enter');
}

/**
 * A page and how to get there. In shell v1 every page is a sidebar button; in v2
 * (QC-180) 匯入任務 is a button on 素材庫 and Prompt one on AI 工作台, 設定 the button at
 * the sidebar's foot: the page that has the button is reached the same way first.
 */
interface Dest {
  key: string;
  title: string;
  go: (way: Way) => Promise<void>;
}

/** What has focus: its tag, its words and whether a focus ring is drawn. */
const focused = (page: Page) =>
  page.evaluate<{ tag: string; text: string; ring: boolean }>(`(() => {
    const el = document.activeElement;
    const style = getComputedStyle(el);
    return {
      tag: el.tagName,
      text: el.textContent.trim(),
      ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
    };
  })()`);

async function expectTitle(page: Page, title: string, ring: boolean): Promise<void> {
  await expect.poll(() => focused(page)).toMatchObject({ tag: 'H1', ring });
  expect((await focused(page)).text).toContain(title);
}

test('換頁後標題取得焦點但滑鼠看不到框；鍵盤看得到，Tab 照常顯示（QC-140）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const project = await backend.client.projects.create({ name: '京都旅行', color: 2 });
  await backend.client.works.create({
    title: '嵐山篇',
    markdown: '# 嵐山\n',
    source: 'mac-app',
    project_ids: [project.id],
  });
  await page.reload();
  await expect(page.locator('.wcard')).toHaveCount(1);

  const item = (name: string) => nav(page).getByRole('button', { name, exact: true });
  /** A button on the page in front (v2's ways to 匯入任務 and Prompt). */
  const onPage = (name: string) =>
    page.locator('.shell__main').getByRole('button', { name, exact: true });
  const direct = (key: string, target: Locator, title: string): Dest => ({
    key,
    title,
    go: (way) => press(page, target, way),
  });
  /** v2: through the page that has the button, reached the same way. */
  const via = (key: string, from: string, name: string, title: string): Dest => ({
    key,
    title,
    go: async (way) => {
      await press(page, item(from), way);
      await expectTitle(page, from, way === 'keyboard');
      await press(page, onPage(name), way);
    },
  });
  /** Every destination and the title it shows. */
  const pages: Dest[] = [
    direct('assets', item('素材庫'), '素材庫'),
    V2
      ? via('imports', '素材庫', '匯入任務', '匯入任務')
      : direct('imports', item('匯入任務'), '匯入任務'),
    direct('ai', item('AI 工作台'), 'AI 工作台'),
    V2
      ? via('prompts', 'AI 工作台', 'Prompt 庫', 'Prompt')
      : direct('prompts', item('Prompt'), 'Prompt'),
    direct(
      'settings',
      V2
        ? nav(page).locator('.v2-sb__foot').getByRole('button', { name: '設定', exact: true })
        : item('設定'),
      '設定',
    ),
    direct(
      'library',
      nav(page)
        .getByRole('button', { name: /^全部作品/ })
        .first(),
      '全部作品',
    ),
    direct('unsorted', nav(page).getByRole('button', { name: /^未分類/ }), '未分類'),
    direct('proposals', nav(page).getByRole('button', { name: /^Agent 提案/ }), 'Agent 提案'),
    direct('project', nav(page).locator('[data-project-row]', { hasText: '京都旅行' }), '京都旅行'),
    direct('trash', nav(page).getByRole('button', { name: /^回收站/ }), '回收站'),
  ];
  const settings = pages.find((d) => d.key === 'settings');
  if (settings === undefined) throw new Error('no settings destination');

  await test.step('滑鼠換頁：焦點在標題，沒有框', async () => {
    for (const { key, title, go } of pages) {
      await go('pointer');
      await expectTitle(page, title, false);
      if (key === 'assets') await shot(page, 'focus-pointer-assets');
    }
  });

  await test.step('剛打過字再用滑鼠換頁，一樣沒有框', async () => {
    await item('素材庫').click();
    await page.locator('.shell__main').getByRole('searchbox').fill('abc');
    await page.keyboard.press('Backspace');
    await (V2 ? onPage('匯入任務') : item('匯入任務')).click();
    await expectTitle(page, '匯入任務', false);
  });

  await test.step('滑鼠換頁後按別的鍵（捲動、截圖快捷鍵），標題仍沒有框', async () => {
    await item('素材庫').click();
    await expectTitle(page, '素材庫', false);
    for (const key of ['ArrowDown', 'PageDown', 'Meta+Shift+4', 'a']) {
      await page.keyboard.press(key);
      expect(await focused(page)).toMatchObject({ tag: 'H1', ring: false });
    }
    await shot(page, 'focus-pointer-after-key');
  });

  await test.step('滑鼠換頁後按 Tab：下一個控制項照常顯示鍵盤焦點', async () => {
    await item('素材庫').click();
    await expectTitle(page, '素材庫', false);
    await page.keyboard.press('Tab');
    // Whatever it draws (outline or its own ring), it is a keyboard focus.
    await expect
      .poll(() =>
        page.evaluate<boolean>(
          "document.activeElement.tagName !== 'H1' && document.activeElement.matches(':focus-visible')",
        ),
      )
      .toBe(true);
  });

  await test.step('鍵盤換頁：標題有框', async () => {
    for (const { key, title, go } of pages) {
      await go('keyboard');
      await expectTitle(page, title, true);
      if (key === 'assets') await shot(page, 'focus-keyboard-assets');
    }
  });

  await test.step('設定分類：滑鼠沒有框，鍵盤有框', async () => {
    await settings.go('pointer');
    const categories = page.locator('nav.set-nav button');
    await expect(categories.first()).toBeVisible();
    const count = await categories.count();
    expect(count).toBeGreaterThan(3);
    // Each press shows another category (設定 opened on the first), ending back on it.
    for (let i = 1; i <= count; i += 1) {
      await categories.nth(i % count).click();
      await expect.poll(() => focused(page)).toMatchObject({ tag: 'H1', ring: false });
    }
    await categories.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => focused(page)).toMatchObject({ tag: 'H1', ring: true });
  });
});
