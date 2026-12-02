import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { createClient } from '../../packages/api-client/src/index.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { goTo, type Place } from '../fixtures/nav.js';
import { PACKAGED, V2_NOT_PACKAGED, switchToV2 } from '../fixtures/shell.js';

/*
 * QC-161 M6 batch 2: the pages outside the editor (作品庫, 素材庫, 匯入任務,
 * AI 工作台, Prompt 庫, 設定, 回收站, Agent 提案) in shell v1 and v2, at 1440,
 * v2 also at 760 and dark, with long names. Not part of the suite: run with
 * e2e/baseline/playwright.config.ts. QC161_M6_PAGES picks the folder.
 */

test.skip(PACKAGED, V2_NOT_PACKAGED);

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT =
  process.env['QC161_M6_PAGES'] ??
  path.join(here, '..', '..', 'docs', 'evidence', 'qc161-m6', 'pages');

const LONG =
  '阳台种番茄的第一个夏天：从一粒种子到二十斤果实，选种、育苗、搭架、授粉与病虫害防治的完整记录';
const PAGES: readonly (Place | 'Agent 提案')[] = [
  '全部作品',
  '素材庫',
  '匯入任務',
  'AI 工作台',
  'Prompt',
  '設定',
  '回收站',
  'Agent 提案',
];
const FILE: Partial<Record<(typeof PAGES)[number], string>> = {
  全部作品: 'library',
  素材庫: 'assets',
  匯入任務: 'imports',
  'AI 工作台': 'workbench',
  Prompt: 'prompts',
  設定: 'settings',
  回收站: 'trash',
  'Agent 提案': 'proposals',
};

async function go(page: Page, place: (typeof PAGES)[number]): Promise<void> {
  if (place === 'Agent 提案') {
    await page
      .getByRole('navigation', { name: '主導航' })
      .getByRole('button', { name: /^Agent 提案/ })
      .first()
      .click();
    return;
  }
  await goTo(page, place);
}

test('M6 pages, v1 and v2', async ({ desktop }) => {
  test.setTimeout(600_000);
  const { page, backend } = desktop;
  const c = backend.client;
  const projects: string[] = [];
  for (const [name, color] of [
    ['阳台种菜与城市小空间园艺实验记录', 3],
    ['城市散步', 5],
    ['家常早餐', 4],
  ] as const)
    projects.push((await c.projects.create({ name, color })).id);
  for (const [i, color] of ['#9E4428', '#3E4A57', '#7A6A58', '#A86522', '#5E4130'].entries())
    await c.assets.upload({
      data: await pngBytes(800, 600, color),
      filename: i === 0 ? `${LONG}.png` : `${color}.png`,
    });
  const titles = [LONG, '京都红叶季五日散步路线', '手冲咖啡入门：五个变量', '周末腌一坛泡菜'];
  const works: string[] = [];
  for (const [i, title] of titles.entries()) {
    const w = await c.works.create({
      title,
      markdown: `${title}\n\n今年春天，我在六平米的阳台上种了四棵番茄。`,
      source: 'mac-app',
      project_ids: [projects[i % projects.length] ?? ''],
      tags: ['种植', '2026 夏天'],
    });
    works.push(w.id);
  }
  // 回收站: one work there.
  const gone = await c.works.create({ title: '旧的草稿', markdown: '旧的。', source: 'mac-app' });
  await c.works.trash(gone.id, { base_revision: gone.current_revision_id });
  // Agent 提案: one waiting.
  const agent = createClient({
    baseUrl: backend.baseUrl,
    token: backend.tokens.create({ name: '寫作助手', scopes: ['read', 'propose'] }).secret,
  });
  const target = await agent.works.get(works[1] ?? '');
  await agent.proposals.create(
    target.id,
    {
      base_revision: target.current_revision_id,
      markdown: `${target.markdown}\n\n补一段：渡月桥的傍晚。`,
      note: '补上第三天傍晚的路线',
    },
    { idempotencyKey: 'm6-pages-proposal' },
  );

  mkdirSync(OUT, { recursive: true });
  const shot = async (name: string) => {
    await page.mouse.move(700, 880);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  };
  await page.emulateMedia({ colorScheme: 'light' });
  for (const shell of ['v1', 'v2'] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    // The window starts in v1 (no data-shell); v2 is switched to once.
    if (shell === 'v2') await switchToV2(page);
    await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
    for (const place of PAGES) {
      await go(page, place);
      await shot(`${shell}-${FILE[place] ?? place}-1440`);
      if (shell === 'v2') {
        await page.setViewportSize({ width: 760, height: 640 });
        await shot(`${shell}-${FILE[place] ?? place}-760`);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.emulateMedia({ colorScheme: 'dark' });
        await shot(`${shell}-${FILE[place] ?? place}-1440-dark`);
        await page.emulateMedia({ colorScheme: 'light' });
      }
    }
  }
});
