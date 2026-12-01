import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import type { Platform } from '../../packages/contracts/src/index.js';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M4: screenshots of v2 適配 with the content of PT-20261130-003
 * V-03, V-04, V-05 and V-08, for docs/evidence/qc161-m4/compare. Not part of
 * the suite: run with e2e/baseline/playwright.config.ts. The App runs in the
 * background with a temporary CREATORHUB_HOME. QC161_M4_SHOTS picks the folder.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC161_M4_SHOTS'] ??
  path.join(here, '..', '..', 'docs', 'evidence', 'qc161-m4', 'shots');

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
const LONG_SUMMARY =
  '六平米阳台、四棵番茄、一个夏天收了二十斤。从选种、育苗到搭架、授粉，每一步的坑和解法都在这里。最后附一张完整的时间表，还有我用过的十二样工具，哪些值得买、哪些可以用家里的旧东西代替，一次说清楚，照着做就能复制我的阳台，也欢迎在评论区晒出你家阳台的收成。';

const nav = (page: Page) => page.getByRole('navigation', { name: '主導航' });

test('M4 adapt shots', async ({ desktop }) => {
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
    await page.screenshot({ path: path.join(OUT, `m4-${name}.png`) });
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

  // V-03: every field filled.
  await shot('v03-1440');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('v03-1440-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // V-04: AI 智能完善 fills 摘要 (past the suggestion) and the tags; the title was the person's.
  await patch('wechat_mp', { summary: null, tags: null, cover: null });
  upstream.script(
    'anthropic',
    ok('anthropic', JSON.stringify({ summary: LONG_SUMMARY })),
    ok('anthropic', JSON.stringify({ tags: ['阳台种菜', '番茄', '新手园艺', '城市生活'] })),
  );
  await pane().getByRole('button', { name: 'AI 智能完善' }).click();
  await page
    .getByRole('dialog', { name: '第一次用 AI 智能完善' })
    .getByRole('button', { name: '同意並填入' })
    .click();
  await expect(stage().getByRole('textbox', { name: '摘要' })).toHaveValue(LONG_SUMMARY);
  await expect(stage().getByRole('button', { name: '全部撤銷' })).toBeVisible();
  await shot('v04-1440');
  await stage().getByRole('button', { name: '全部撤銷' }).click();

  // V-05: 同步到其他平台, then 逐項比較.
  await patch('wechat_mp', { summary: SUMMARY, cover: { asset_id: picture.id } });
  await expect(stage().getByRole('textbox', { name: '摘要' })).toHaveValue(SUMMARY);
  await pane().getByRole('button', { name: '同步到其他平台' }).click();
  const dialog = page.getByRole('dialog', { name: '同步到其他平台' });
  await expect(dialog.getByRole('status')).toContainText('預計影響');
  await shot('v05-1440');
  await dialog.getByRole('button', { name: '逐項比較…' }).click();
  await expect(dialog.getByText('逐項選擇保留或替換')).toBeVisible();
  await shot('v05-1440-compare');
  await page.keyboard.press('Escape');

  // V-08: the inspector as a drawer over 適配.
  await pane().locator('.v2-modebar [data-inspector="glance"]').click();
  await shot('v08-1440');
});
