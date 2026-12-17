import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import type { BotTask } from '../../../../../packages/contracts/src/index.js';
import { ok, streamed } from '../../../../../services/mac-server/test/fake-ai.js';
import { test } from '../../../../../e2e/fixtures/desktop.js';
import { setLanguage } from '../../../../../e2e/fixtures/layout-stress.js';
import { snapshot } from './snapshot.js';

/*
 * QC-277: the app of today wherever memory shows or will show (hidden window, temp CREATORHUB_HOME,
 * fake AI, made-up works and memories, 簡體 interface), for the prototype html/memory/ to start from.
 *
 * Writes html/app-snapshots/mem-*.js and docs/evidence/qc277/app/*.png.
 * Run: npx playwright test -c docs/design/prototype/html/tools/playwright.config.ts memory-capture
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const shotDir = path.join(repo, 'docs/evidence/qc277/app');
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const DRAFT = [
  '三月中旬，我在朝南的阳台上种下第一批番茄。第七天出芽的时候，窗台上像冒出一排小绿点！',
  '选的是矮生小番茄，植株不高，六平米的阳台也放得下。育苗盒搁在窗边，每天喷一次水，第二十天移进大盆。',
  '五月第一次开花，我用棉签给每朵花授粉。六月底，第一批果子转红了，那天早上我在阳台站了很久。',
  '浇水放在早上七点前，盛夏时傍晚再补一次。搭架要趁早，等植株倒了再搭，根会松。',
].join('\n\n');
const TITLE = '阳台种番茄';
/** 21 characters: over the 18 the made-up memory asks for. */
const LONG = '六平米朝南阳台种番茄，一百天收到第一批红果';

const at = '2026-12-16T08:20:00.000Z';
const base = { engine: 'loopx', work_id: null, work_title: null, next_run_at: null } as const;
/** The Bot's record as the service would send it: a question answered with memories, and one to confirm. */
function botTasks(): BotTask[] {
  const step = { status: 'succeeded', label: '理解交办', detail: '' } as const;
  return [
    {
      ...base,
      id: crypto.randomUUID(),
      seq: 1,
      text: '帮我想三个阳台番茄的标题',
      reply: '1. 阳台番茄，一百天见红果\n2. 六平米种出一盆小番茄\n3. 第一次种番茄就收成了',
      status: 'succeeded',
      steps: [step],
      created_at: at,
      updated_at: at,
      memory_used: [
        { id: crypto.randomUUID(), revision: '1', kind: 'memory', title: '标题不超过 18 字' },
        { id: crypto.randomUUID(), revision: '1', kind: 'memory', title: '语气平实，像和朋友聊天' },
      ],
    },
    {
      ...base,
      id: crypto.randomUUID(),
      seq: 2,
      text: '以后标题不超过 18 字',
      reply: '请确认要记住的内容。',
      status: 'waiting',
      steps: [step],
      created_at: at,
      updated_at: at,
      confirmation: {
        id: crypto.randomUUID(),
        kind: 'memory',
        summary: '记住 · 个人\n标题不超过 18 字',
        expires_at: new Date(Date.now() + 600_000).toISOString(),
      },
    },
  ];
}

test('QC-277 capture where memory shows', async ({ desktop }) => {
  test.setTimeout(420_000);
  await mkdir(shotDir, { recursive: true });
  const { backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const balcony = await c.projects.create({ name: '阳台种菜', color: 2 });
  await c.projects.create({ name: '京都旅行', color: 5 });
  const work = await c.works.create({ title: TITLE, markdown: '', source: 'mac-app' });
  await c.projects.batchWorks({ work_ids: [work.id], add: [balcony.id] });
  for (const [content, scope, scope_id] of [
    ['语气平实，像和朋友聊天', 'personal', undefined],
    ['不要用感叹号', 'personal', undefined],
    ['标题不超过 18 字', 'personal', undefined],
    ['标题不超过 24 字', 'project', balcony.id],
    ['阳台朝南，六平米', 'project', balcony.id],
  ] as const)
    await c.memory.apply({ op: 'remember', scope, scope_id, content });

  const page = await setLanguage(desktop, 'zh-Hans', 'v2');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-shell', 'v2');

  const capture = async (name: string) => {
    await page.waitForTimeout(700);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(shotDir, `${name}-${theme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.waitForTimeout(250);
    await snapshot(page, `mem-${name}`, {
      assets: { thumbnail: (id) => c.assets.thumbnail(id), get: (id) => c.assets.get(id) },
    });
  };
  const nav = page.getByRole('navigation', { name: '主导航' });

  // 創作: the empty article, its draft, the toolbar's menu
  await nav
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: TITLE }).first().click();
  const start = pane(page).locator('.cr-start');
  await expect(start).toBeVisible();
  await start.locator('textarea').fill('从播种写到第一批红果，写给第一次种的人');
  await expect(start.locator('.cr-start__line')).toContainText('US$');
  await capture('start');
  upstream.script('anthropic', ok('anthropic', DRAFT), ok('anthropic', DRAFT));
  await start.locator('.ui-btn--ai').click();
  await expect(pane(page).locator('.cr-note[data-tone="ok"]')).toBeVisible({ timeout: 20_000 });
  await capture('drafted');
  await pane(page).locator('[data-tb="ai"]').click();
  await expect(page.locator('.cr-menu__head')).toBeVisible();
  await capture('docmenu');
  await page.keyboard.press('Escape');

  // the work's own title, written by AI
  upstream.script('anthropic', ok('anthropic', JSON.stringify({ work: { title: LONG } })));
  const own = pane(page).locator('.own-place--title');
  await own.locator('.fill-pair .ui-btn').first().click();
  await expect(own).toContainText('AI 填入', { timeout: 20_000 });
  await capture('titled');
  await own.locator('.fill-split').click();
  await capture('titlemenu');
  await page.keyboard.press('Escape');

  // the work's conversation
  await pane(page)
    .locator('.v2-modebar__side')
    .or(page.locator('.v2-modebar__side'))
    .first()
    .click();
  const side = pane(page).locator('section.side');
  await expect(side).toBeVisible();
  await side.getByRole('tab', { name: /^AI/ }).first().click();
  const yj = side.locator('[role="complementary"], aside').first();
  await yj.locator('textarea').first().fill('这篇的开头写得怎么样？');
  upstream.script(
    'anthropic',
    streamed('anthropic', {
      chunks: ['开头有画面，', '“一排小绿点”很具体。', '可以再早一句说清是第一次种。'],
    }),
  );
  await page.keyboard.press('Enter');
  await expect(yj).toContainText('第一次种', { timeout: 20_000 });
  await capture('chat');
  await page.locator('.v2-modebar__side').first().click();

  // 適配: 抖音's fields, the plan, a field written, its menu
  await page.keyboard.press('Alt+Meta+Digit2');
  await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
  await pane(page).locator('.v2-platbar [role="tab"]').filter({ hasText: '抖音' }).click();
  await capture('adapt');
  await pane(page).locator('.v2-adapt-acts button').filter({ hasText: 'AI 补齐' }).first().click();
  await expect(page.locator('.fill-pop--plan .fill-cost')).toContainText('US$');
  await capture('plan');
  await page.keyboard.press('Escape');
  const title = pane(page).locator('.v2-stage').getByRole('region', { name: '标题', exact: true });
  upstream.script('anthropic', ok('anthropic', JSON.stringify({ douyin: { title: LONG } })));
  await title.locator('.fill-pair .ui-btn').first().click();
  await expect(title).toContainText('AI 填入', { timeout: 20_000 });
  await capture('filled');
  await title.locator('.fill-split').click();
  await capture('fieldmenu');
  await page.keyboard.press('Escape');

  // settings › 記憶與提醒
  await nav.getByRole('button', { name: /^设置/ }).first().click();
  await page
    .getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: '记忆与提醒' })
    .click();
  await expect(page.locator('.mem-row')).not.toHaveCount(0);
  await capture('settings');
  await page.locator('.mem-row').first().getByRole('button', { name: '忘记' }).click();
  await expect(page.getByRole('dialog', { name: '忘记' })).toBeVisible();
  await capture('forget');
  await page.keyboard.press('Escape');

  // the Bot: its record is scripted, everything around it is the app's
  const tasks = botTasks();
  const server = backend.app.server;
  const handlers = server.listeners('request') as ((
    q: IncomingMessage,
    s: ServerResponse,
  ) => void)[];
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url?.split('?')[0] === '/api/v1/bot/tasks') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ items: tasks, has_more: false, engine: 'loopx' }));
      return;
    }
    for (const h of handlers) h.call(server, req, res);
  });
  await nav.getByRole('button', { name: /^AI/ }).first().click();
  await page.getByRole('button', { name: '创作 Bot', exact: true }).first().click();
  const bot = page.getByRole('dialog', { name: '创作 Bot' });
  await expect(bot.locator('.bot-confirm')).toBeVisible();
  await bot.locator('.mem-details > .btn').first().click();
  await capture('botsources');
  await bot.locator('.choice button').last().click();
  await expect(page.locator('.qpop')).toBeVisible();
  await page.waitForTimeout(800);
  await capture('models');
});
