import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import type { Platform } from '../../packages/contracts/src/index.js';
import { fail } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M6: screenshots of V-09 (dark: 創作, 適配, 發布) and V-10 (an empty
 * work, an AI failure, a save failure, AI 智能完善 failing), for
 * docs/evidence/qc161-m6/compare. Not part of
 * the suite: run with e2e/baseline/playwright.config.ts. The App runs in the
 * background with a temporary CREATORHUB_HOME. QC161_M6_SHOTS picks the folder.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC161_M6_SHOTS'] ??
  path.join(here, '..', '..', 'docs', 'evidence', 'qc161-m6', 'shots');

const PROJECTS: readonly [string, number][] = [
  ['阳台种菜', 3],
  ['城市散步', 5],
  ['家常早餐', 4],
  ['器材修理', 0],
  ['读书笔记', 7],
];
const TABS = ['阳台种番茄的第一个夏天', '京都红叶季五日散步路线', '手冲咖啡入门：五个变量'];
const SUMMARY =
  '六平米阳台、四棵番茄、一个夏天收了二十斤。从选种、育苗到搭架、授粉，每一步的坑和解法都在这里，附一张时间表和工具清单。';

const nav = (page: Page) => page.getByRole('navigation', { name: '主導航' });

test('M6 dark and failure shots', async ({ desktop }) => {
  test.setTimeout(300_000);
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const ids: string[] = [];
  for (const [name, color] of PROJECTS) ids.push((await c.projects.create({ name, color })).id);
  const picture = (
    await c.assets.upload({ data: await pngBytes(1336, 400, '#B5442E'), filename: 'tomato.png' })
  ).asset;
  const body = (src: string) =>
    [
      '今年春天，我在六平米的阳台上种了四棵番茄。最开始只是想试试，没想到一个夏天收了二十斤。',
      '这篇把选种、育苗、搭架和授粉的过程整理出来，每一步我都踩过坑。先说结论：光照比肥料重要，搭架要趁早。',
      '三月中旬播种，用的是育苗块和一个旧鞋盒。第七天出芽，第二十天移进大盆。阳台朝南，每天能晒到六个小时。',
      `![番茄](${src})`,
      '',
    ].join('\n\n');
  let first = '';
  for (const [i, title] of TABS.entries()) {
    const work = await c.works.create({
      title,
      markdown: '',
      source: 'mac-app',
      project_ids: [ids[i] ?? ''],
      tags: ['阳台种菜', '番茄'],
    });
    const { src } = await c.works.attachMedia(work.id, picture.id);
    await c.works.patch(work.id, { base_revision: work.current_revision_id, markdown: body(src) });
    if (i === 0) first = work.id;
  }
  const patch = async (platform: Platform, input: object) => {
    const v = await c.variants.get(first, platform);
    await c.variants.patch(first, platform, { base_revision: v.revision, ...input });
  };
  await patch('wechat_mp', {
    title: '阳台种番茄的第一个夏天：从一粒种子到二十斤果实',
    summary: SUMMARY,
    tags: ['阳台种菜', '番茄', '新手园艺', '城市生活'],
    cover: { asset_id: picture.id },
  });
  await patch('xiaohongshu', { title: '阳台番茄大丰收｜新手照抄就行' });
  await patch('wechat_channels', { tags: ['种菜', '阳台'] });

  mkdirSync(OUT, { recursive: true });
  const shot = async (name: string) => {
    await page.mouse.move(600, 880);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `m6-${name}.png`) });
  };
  const pane = () => page.locator('.tab-pane:not([hidden])');
  const stage = () => pane().locator('.v2-stage');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
  await expect(nav(page)).toBeVisible();
  for (const title of TABS) {
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(pane()).toHaveCount(1);
  }
  await page
    .getByRole('tablist', { name: '已開啟的作品' })
    .getByRole('tab', { name: new RegExp(TABS[0] ?? '') })
    .click();
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane()).toHaveAttribute('data-mode', 'adapt');
  const platforms = pane().getByRole('tablist', { name: '平台' });
  await platforms.getByRole('tab', { name: /公眾號/ }).click();
  await expect(stage().getByRole('textbox', { name: '標題' })).toHaveValue(/从一粒种子/);

  // V-09: dark, 創作 then 適配 then 發布.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.keyboard.press('Alt+Meta+Digit1');
  await expect(pane()).toHaveAttribute('data-mode', 'create');
  await shot('v09-create');
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane()).toHaveAttribute('data-mode', 'adapt');
  await shot('v09-adapt');
  await page.keyboard.press('Alt+Meta+Digit3');
  await expect(pane()).toHaveAttribute('data-mode', 'publish');
  await shot('v09-publish');
  await page.emulateMedia({ colorScheme: 'light' });

  // 檢查器 board: the assets inspector with its chips and foot (M3 design call 5).
  await page.keyboard.press('Alt+Meta+Digit1');
  await pane().locator('.v2-modebar [data-inspector="assets"]').click();
  await expect(pane().getByRole('complementary', { name: '素材抽屜' })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({
    path: path.join(OUT, 'm6-inspector-assets.png'),
    clip: { x: 1440 - 400, y: 44, width: 400, height: 856 },
  });
  await pane().locator('.v2-modebar [data-inspector="assets"]').click();

  // V-10 ④: AI 智能完善 fails; nothing changed, 重試 in place.
  await page.keyboard.press('Alt+Meta+Digit2');
  upstream.script(
    'anthropic',
    fail('anthropic', 400, 'upstream down'),
    fail('anthropic', 400, 'upstream down'),
    fail('anthropic', 400, 'upstream down'),
  );
  // 抖音 has blank and following fields, so 智能完善 sends something there.
  await pane().locator('.v2-platbar').getByRole('tab', { name: /抖音/ }).click();
  await pane().getByRole('button', { name: 'AI 智能完善' }).click();
  const intro = page.getByRole('dialog', { name: '第一次用 AI 智能完善' });
  if ((await intro.count()) > 0) await intro.getByRole('button', { name: '同意並填入' }).click();
  await expect(stage().getByRole('alert')).toBeVisible({ timeout: 20_000 });
  await shot('v10-adapt-ai-failed');

  // V-10 ②: an AI rewrite fails in 創作; the text stays as it was.
  await page.keyboard.press('Alt+Meta+Digit1');
  await pane().locator('.v2-modebar [data-inspector="ai"]').click();
  upstream.script('anthropic', fail('anthropic', 400, 'upstream down'));
  const aiPanel = pane().locator('section.side').getByRole('complementary', { name: 'AI' });
  await aiPanel.getByRole('button', { name: '潤色', exact: true }).click();
  const go = aiPanel.getByRole('button', { name: '改寫全文' });
  if ((await go.count()) > 0) await go.click();
  await page.waitForTimeout(1500);
  await shot('v10-ai-failed');
  await pane().locator('.v2-modebar [data-inspector="ai"]').click();

  // V-10 ③: saving fails; the tab and the status bar say so, the text stays.
  const service = backend.works;
  const patchWork = service.patch.bind(service);
  service.patch = (id, input) => {
    if (id === first) throw new Error('disk full');
    return patchWork(id, input);
  };
  await pane().locator('.qc-md-editor__content p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('存不進去的句子。');
  await expect(pane().getByRole('contentinfo', { name: '狀態列' })).toContainText('儲存失敗', {
    timeout: 15_000,
  });
  await shot('v10-save-failed');
  service.patch = patchWork;

  // V-10 ①: an empty work, made with ⌘N as a person would.
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.keyboard.press('Meta+n');
  await page
    .getByRole('menu', { name: '新建作品' })
    .getByRole('menuitem', { name: '文章' })
    .click();
  await expect(pane().locator('[data-lexical-editor]')).toBeVisible();
  // 未命名: 用 AI 起草 is there, disabled, with the reason under it.
  const start = pane().getByRole('group', { name: '從標題開始' });
  await expect(start.getByRole('button', { name: '用 AI 起草' })).toBeDisabled();
  await shot('v10-empty');
  await pane().getByRole('textbox', { name: '標題' }).fill('阳台种番茄的第一个夏天');
  await expect(start.getByRole('button', { name: '用 AI 起草' })).toBeEnabled();
  await shot('v10-empty-titled');
});
