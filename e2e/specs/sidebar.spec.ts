import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures/desktop.js';

/*
 * QC-041 sidebar v2 (PT-20261119-001 「v2 · 側欄狀態」): groups, resize with
 * limits, collapse to a rail with ⌃⌘S, remembered across reloads, and the
 * service dot with its popover.
 * Set QC041_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC041_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc041-${name}.png`) });
}

/*
 * QC-161: the same steps in shell v2 (PT-20261130-003 board 03): groups 作品, 項目, 工具 with
 * 回收站 as 作品's last row and 設定 an icon at the foot beside the service status; 208 by
 * default, 180–320 when dragged, a 52 px rail. v2's handle (UI SDK Resizable) has no limit
 * label and no double-click reset: those steps are v1's (see the annotations).
 */
const V2 = process.env['QC_SHELL'] === 'v2';
const DEFAULT = V2 ? 208 : 232;
const MIN = V2 ? 180 : 200;
const MAX = 320;
const RAIL = V2 ? 52 : 56;
/** One → on the handle: 16 px wider. */
const STEPPED = DEFAULT + 16;

async function navWidth(page: Page): Promise<number> {
  const b = await page.getByRole('navigation', { name: '主導航' }).boundingBox();
  if (b === null) throw new Error('sidebar not rendered');
  return Math.round(b.width);
}

/**
 * Drag the resize handle by dx and release it. `limit` is the label the sidebar must show at the
 * end of the drag. It is drawn by React after the last pointer move, so it is waited for, never
 * read once (QC-049).
 */
async function dragHandle(page: Page, dx: number, limit: string): Promise<void> {
  const handle = page.getByRole('separator', { name: '調整側欄寬度' });
  const b = await handle.boundingBox();
  if (b === null) throw new Error('no handle');
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  // v2 shows no limit label (the annotation in the test says so).
  if (!V2) await expect(page.locator('.sb__handle-tip')).toHaveText(limit);
  await page.mouse.up();
}

/** Back to the default width: double-click the handle (v1 QC-041; v2 QC-187, 2026-12-02). */
async function resetWidth(page: Page): Promise<void> {
  await page.getByRole('separator', { name: '調整側欄寬度' }).dblclick();
}

/** Wait for the sidebar to be `width` px wide: every layout change here is applied after a render. */
async function expectNavWidth(page: Page, width: number): Promise<void> {
  await expect.poll(() => navWidth(page)).toBe(width);
}

test('側欄：分組、調寬上下限、收起圖示列、記住狀態與服務狀態點', async ({ desktop }) => {
  const { page, backend } = desktop;
  if (V2)
    test.info().annotations.push(
      {
        type: 'not in v2',
        description:
          "the handle's 「最小／最大」 label (v1, QC-041): v2's handle is UI SDK Resizable, which clamps at 180–320 without a label (director's decision 2026-12-02), and its aria-valuenow is a percentage, not pixels; the widths are still checked here",
      },
      {
        type: 'not in v2',
        description:
          '匯入任務 and Prompt in the sidebar, 回收站 in the foot (v1, QC-069): v2 moved them (QC-180)',
      },
      { type: 'covered in v2 by', description: 'shell-v2.spec.ts:92' },
    );
  await page.setViewportSize({ width: 1440, height: 900 });
  const nav = page.getByRole('navigation', { name: '主導航' });
  await expect(nav.getByRole('button', { name: '全部作品', exact: true })).toBeVisible();

  await test.step('分組與預設寬度', async () => {
    const groups = await nav.getByRole('group').all();
    const names = await Promise.all(groups.map((g) => g.getAttribute('aria-label')));
    if (V2) {
      // QC-180: 作品 (回收站 its last row), 項目, 工具; 設定 and the service status at the foot.
      expect(names).toEqual(['作品', '項目', '工具']);
      await expect(nav.getByRole('group', { name: '作品' }).getByRole('button')).toHaveText([
        /^全部作品\d*$/,
        /^未分類\d*$/,
        'Agent 提案',
        /^回收站\d*$/,
      ]);
      await expect(nav.getByRole('group', { name: '項目' }).getByRole('button')).toHaveText([
        '項目',
        '',
        '新建項目',
      ]);
      await expect(nav.getByRole('group', { name: '工具' }).getByRole('button')).toHaveText([
        '素材庫',
        'AI 工作台',
        '創作 Bot',
      ]);
      const bot = nav.getByRole('button', { name: '開啟創作 Bot', exact: true });
      await expect(bot).toHaveAttribute('aria-haspopup', 'dialog');
      await bot.click();
      const dialog = page.getByRole('dialog', { name: '創作 Bot', exact: true });
      await expect(dialog.getByRole('textbox', { name: '交辦訊息' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      const foot = nav.locator('.v2-sb__foot').getByRole('button');
      await expect(foot).toHaveCount(2);
      await expect(foot.nth(0)).toHaveAccessibleName('設定');
      await expect(foot.nth(1)).toHaveAccessibleName('本機服務正常');
      await expect(nav.getByText('發布中心')).toHaveCount(0);
      const settings = await nav.getByRole('button', { name: '設定', exact: true }).boundingBox();
      const ai = await nav.getByRole('button', { name: 'AI 工作台', exact: true }).boundingBox();
      expect(settings?.y ?? 0).toBeGreaterThan((ai?.y ?? 0) + 300);
      await expectNavWidth(page, DEFAULT);
      await shot(page, '01-expanded-light');
      return;
    }
    // QC-069: the works' scopes (no heading), 項目, 素材, 工具; 回收站 and 設定 in the foot.
    expect(names).toEqual(['作品', '項目', '素材', '工具']);
    // QC-091: Agent 提案 under 未分類 (no badge without pending proposals).
    await expect(nav.getByRole('group', { name: '作品' }).getByRole('button')).toHaveText([
      /^全部作品\d*$/,
      /^未分類\d*$/,
      'Agent 提案',
    ]);
    // No projects yet, so 新建項目.
    await expect(nav.getByRole('group', { name: '項目' }).getByRole('button')).toHaveText([
      '項目',
      '',
      '新建項目',
    ]);
    await expect(nav.getByRole('group', { name: '素材' }).getByRole('button')).toHaveText([
      '素材庫',
      '匯入任務',
    ]);
    // QC-075/QC-076: 「Prompt」 replaced 「平台預覽」, which is now a split in the editor.
    await expect(nav.getByRole('group', { name: '工具' }).getByRole('button')).toHaveText([
      'AI 工作台',
      'Prompt',
    ]);
    // QC-141: the service status sits at the foot, under 設定.
    await expect(nav.locator('.sb__foot').getByRole('button')).toHaveText([
      '回收站',
      '設定',
      '本機服務正常',
    ]);
    await expect(nav.getByText('發布中心')).toHaveCount(0);
    // 設定 is pinned at the bottom, below the groups.
    const settings = await nav.getByRole('button', { name: '設定', exact: true }).boundingBox();
    const ai = await nav.getByRole('button', { name: 'AI 工作台', exact: true }).boundingBox();
    expect(settings?.y ?? 0).toBeGreaterThan((ai?.y ?? 0) + 300);
    await expectNavWidth(page, 232);
    await shot(page, '01-expanded-light');
  });

  await test.step('拖曳調寬：最小 200、最大 320、雙擊復原、方向鍵', async () => {
    await dragHandle(page, -120, '最小 200');
    await expectNavWidth(page, MIN);
    await dragHandle(page, 400, '最大 320');
    await expectNavWidth(page, MAX);
    await shot(page, '02-max-320');
    await resetWidth(page);
    await expectNavWidth(page, DEFAULT);
    const handle = page.getByRole('separator', { name: '調整側欄寬度' });
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    // v1 says the width in pixels; v2's Resizable says the sidebar's share of the window.
    if (!V2) await expect(handle).toHaveAttribute('aria-valuenow', '248');
    await expectNavWidth(page, STEPPED);
  });

  await test.step('⌃⌘S 收起成 56 圖示列（v2 52），聚焦時顯示名稱', async () => {
    await page.keyboard.press('Control+Meta+s');
    await expectNavWidth(page, RAIL);
    await expect(
      page.getByRole('group', { name: '視窗控制' }).getByRole('button', { name: '展開側欄' }),
    ).toBeVisible();
    const library = nav.getByRole('button', { name: '全部作品', exact: true });
    await expect(library).toBeVisible();
    // Keyboard focus shows the tooltip (the rail hides the text label).
    await library.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(library).toHaveAttribute('data-tip', '全部作品');
    // QC-065: the rail's tooltip is one floating element, so a scrolling rail cannot clip it.
    await expect(nav.locator('.sb__railtip')).toHaveText('全部作品');
    await shot(page, '03-rail-tooltip');
  });

  await test.step('重新載入後仍是收起；展開後回到 248（v2 224）', async () => {
    await page.reload();
    await expect(nav.getByRole('button', { name: '全部作品', exact: true })).toBeVisible();
    await expectNavWidth(page, RAIL);
    await page
      .getByRole('group', { name: '視窗控制' })
      .getByRole('button', { name: '展開側欄' })
      .click();
    await expectNavWidth(page, STEPPED);
    await page.reload();
    await expect(nav.getByRole('button', { name: '全部作品', exact: true })).toBeVisible();
    await expectNavWidth(page, STEPPED);
    await resetWidth(page);
  });

  await test.step('窄視窗固定為圖示列', async () => {
    await page.setViewportSize({ width: 860, height: 800 });
    await expectNavWidth(page, RAIL);
    await expect(
      page.getByRole('group', { name: '視窗控制' }).getByRole('button', { name: '展開側欄' }),
    ).toHaveAttribute('aria-disabled', 'true');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectNavWidth(page, DEFAULT);
  });

  await test.step('服務狀態點：正常為綠，聚焦顯示詳情', async () => {
    // QC-141: at the foot, named by the line it shows.
    const dot = nav.getByRole('button', { name: '本機服務正常' });
    await expect(dot).toBeVisible();
    // By keyboard: the card opens on keyboard focus (QC-128), as the rail's tips do.
    await dot.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    // A hover card, not a tooltip: it holds buttons (QC-128).
    const pop = page.getByRole('group', { name: '一切正常' });
    await expect(pop).toBeVisible();
    await expect(pop).toContainText('本機服務');
    await expect(pop).toContainText('已連線');
    await expect(pop).toContainText('Agent API');
    await expect(pop).toContainText('可用');
    await expect(pop).toContainText('版本');
    await shot(page, '04-service-popover');
  });

  await test.step('深色', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.mouse.move(800, 400);
    await page.locator('body').click({ position: { x: 800, y: 400 } });
    await shot(page, '05-expanded-dark');
    await page.keyboard.press('Control+Meta+s');
    await nav.getByRole('button', { name: '素材庫', exact: true }).hover();
    // The tooltip floats beside the rail (QC-065: the rail scrolls, without a visible scrollbar).
    await expect(nav.locator('.sb__railtip')).toHaveText('素材庫');
    const tip = await nav.locator('.sb__railtip').boundingBox();
    expect(tip?.x ?? 0).toBeGreaterThan(RAIL);
    await shot(page, '06-rail-dark');
    await page.keyboard.press('Control+Meta+s');
  });

  await test.step('服務停止：紅點與原因', async () => {
    await backend.close();
    const dot = nav.locator('.sb__dot');
    await expect(nav.locator('.sb__svc--bad')).toBeVisible({ timeout: 15_000 });
    await expect(dot).toHaveAttribute('aria-label', '本機服務未回應', { timeout: 15_000 });
    await dot.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    const pop = page.getByRole('group', { name: '本機服務未回應' });
    await expect(pop).toContainText('已中斷');
    await expect(pop).toContainText('無法使用');
    await expect(pop.getByRole('button', { name: '重新檢查' })).toBeVisible();
    await shot(page, '07-service-down-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await shot(page, '08-service-down-light');
  });
});
