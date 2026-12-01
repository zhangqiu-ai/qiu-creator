import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { fail, ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { collapseSide, showSideTab } from '../fixtures/side.js';

/*
 * QC-161 M0 baseline screenshots: the App as it is before the UI/UX overhaul,
 * at 1440×900 and 1024×768 (and the 760 minimum), for later before/after
 * comparison (plan 21.3 V-01–V-10 and the main pages). Not part of the e2e
 * suite (its testDir is e2e/specs): run with e2e/baseline/playwright.config.ts. The App runs in
 * the background with a temporary CREATORHUB_HOME and a fake AI (the e2e
 * desktop fixture); every text below is sample content written for this.
 * Each scene records its own failure and the run goes on, so a missing shot
 * is listed in shots/<size>/failures.json instead of hiding the rest.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(here, '..', '..', 'docs', 'qc161', 'm0', 'shots');

const TITLE = '阳台种番茄的第一个夏天';
const BODY = [
  '今年春天，我在六平米的阳台上种了四棵番茄。最开始只是想试试，没想到一个夏天收了二十斤。',
  '这篇把选种、育苗、搭架和授粉的过程整理出来，每一步我都踩过坑。',
  '## 选种',
  '阳台光照有限，优先选樱桃番茄和早熟品种，抗病性比产量更重要。',
  '## 搭架',
  '苗高二十厘米就要搭架，晚了根系会被竹竿伤到。',
  '先说结论：光照比肥料重要，搭架要趁早。',
];

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const split = (page: Page): Locator => pane(page).locator('#preview-panel');
const json = (value: unknown) => ok('anthropic', JSON.stringify(value));

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function seed(desktop: Desktop) {
  const c = desktop.backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', desktop.backend.ai.providerStatus('anthropic').notice.version);
  const project = await c.projects.create({ name: '阳台种菜' });
  await c.projects.create({ name: '家常菜' });
  const work = await c.works.create({
    title: TITLE,
    markdown: `# ${TITLE}\n\n${BODY.join('\n\n')}\n`,
    source: 'mac-app',
    project_ids: [project.id],
    tags: ['园艺'],
  });
  const srcs: string[] = [];
  for (const [i, [w, h, color]] of (
    [
      [1600, 900, '#B5452F'],
      [900, 1200, '#6E8B4A'],
    ] as const
  ).entries()) {
    const asset = await c.assets.upload({
      data: await pngBytes(w, h, color),
      filename: `tomato-${String(i)}.png`,
    });
    srcs.push((await c.works.attachMedia(work.id, asset.asset.id)).src);
  }
  const fresh = await c.works.get(work.id);
  await c.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown: `# ${TITLE}\n\n${BODY.slice(0, 2).join('\n\n')}\n\n![](${srcs[0] ?? ''})\n\n${BODY.slice(2).join('\n\n')}\n\n![](${srcs[1] ?? ''})\n`,
  });
  await c.works.create({
    title: '周末腌一坛泡菜',
    markdown: '# 周末腌一坛泡菜\n\n萝卜、豇豆和仔姜，盐水比例一比十。\n',
    source: 'mac-app',
  });
  await c.works.create({ title: '秋天的阳台改造', type: 'image', description: '三张前后对比。' });
  await c.works.create({ title: '十分钟凉拌黄瓜', type: 'video' });
  await c.ai.prompts.create({ name: '文章摘要提取', content: '摘要 {全文}', scene: 'full' });
  return { c, work };
}

async function openWork(page: Page, title: RegExp): Promise<void> {
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: title })
    .click();
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
}

for (const size of [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1024x768', width: 1024, height: 768 },
]) {
  test(`M0 baseline ${size.name}`, async ({ desktop }) => {
    test.setTimeout(600_000);
    const { page, app, upstream } = desktop;
    const dir = path.join(SHOTS, size.name);
    mkdirSync(dir, { recursive: true });
    const failures: { scene: string; error: string }[] = [];
    const shot = async (name: string) => {
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(dir, `${name}.png`) });
    };
    const scene = async (name: string, run: () => Promise<void>) => {
      try {
        // Close whatever the last scene left open (a dialog, a menu).
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await run();
        await shot(name);
      } catch (err) {
        failures.push({
          scene: name,
          error: err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err),
        });
      }
    };

    await page.setViewportSize({ width: size.width, height: size.height });
    await page.emulateMedia({ colorScheme: 'light' });

    // V-10 (empty): before any content.
    await page.reload();
    await scene('V10a-library-empty', async () => {
      await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
    });

    await seed(desktop);
    await page.reload();

    await scene('P01-library', async () => {
      await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
      await expect(page.getByRole('region', { name: '作品', exact: true })).toContainText(
        '阳台种番茄',
      );
    });
    await scene('V01-editor-side-closed', async () => {
      await openWork(page, /阳台种番茄/);
      await collapseSide(page);
    });
    await scene('P02-editor-source', async () => {
      await pane(page).getByRole('button', { name: '原始碼', exact: true }).click();
    });
    await scene('V02-editor-ai', async () => {
      await pane(page).getByRole('button', { name: '視覺', exact: true }).click();
      await showSideTab(page, 'AI');
    });
    await scene('P03-editor-history', async () => {
      await showSideTab(page, '歷史');
    });
    await scene('P04-editor-assets', async () => {
      await showSideTab(page, '素材');
    });
    await scene('P05-preview-publish-xhs', async () => {
      await showSideTab(page, '預覽');
      await split(page).getByRole('tab', { name: '發布資料' }).click();
    });
    await scene('V03-publish-wechat-filled', async () => {
      await showSideTab(page, '預覽');
      await split(page)
        .getByRole('tablist', { name: '平台' })
        .getByRole('tab', { name: /公眾號/ })
        .click();
      upstream.script(
        'anthropic',
        json({ title: '阳台种番茄的第一个夏天：从一粒种子到二十斤果实' }),
        json({
          summary:
            '六平米阳台种四棵番茄，一个夏天收了二十斤。从选种、育苗到搭架、授粉，记录每一步踩过的坑。',
        }),
        json({ tags: ['阳台种菜', '番茄', '新手园艺'] }),
      );
      await split(page).getByRole('button', { name: 'AI 從正文提取' }).click();
      const intro = page.getByRole('dialog', { name: /第一次/ });
      if (await intro.isVisible().catch(() => false)) {
        await intro.getByLabel('之後不再說明').check();
        await intro.getByRole('button', { name: '同意並提取' }).click();
      }
      await expect(split(page).getByRole('status').filter({ hasText: '剛剛 AI 填入' })).toBeVisible(
        { timeout: 20_000 },
      );
    });
    await scene('V04-publish-over-and-candidates', async () => {
      await showSideTab(page, '預覽');
      await split(page)
        .getByRole('tablist', { name: '平台' })
        .getByRole('tab', { name: /視頻號/ })
        .click();
      await split(page)
        .getByRole('region', { name: '發布資料' })
        .getByRole('textbox', { name: '標題' })
        .fill('六平米阳台种番茄的第一个夏天全记录');
      upstream.script(
        'anthropic',
        json({
          wechat_channels: {
            titles: ['阳台番茄一夏收二十斤', '新手种番茄的五个坑', '番茄为什么比市场甜？'],
          },
        }),
      );
      await split(page).getByRole('button', { name: 'AI 候選標題' }).click();
      await expect(split(page).getByRole('option')).not.toHaveCount(0, { timeout: 15_000 });
    });
    await scene('V05-apply-to-others', async () => {
      await showSideTab(page, '預覽');
      await split(page)
        .getByRole('tablist', { name: '平台' })
        .getByRole('tab', { name: /公眾號/ })
        .click();
      await split(page)
        .getByRole('region', { name: '發布資料' })
        .getByRole('region', { name: '標題', exact: true })
        .getByRole('button', { name: '套用到其他平台' })
        .click();
      await expect(page.getByRole('dialog', { name: /套用標題到其他平台/ })).toBeVisible();
    });
    await scene('V06a-preview-feed', async () => {
      // Esc also closes the side drawer at narrow widths: show the preview again.
      await showSideTab(page, '預覽');
      await split(page).getByRole('tab', { name: '刷到時' }).click();
    });
    await scene('V06b-preview-body-wechat-layout', async () => {
      await showSideTab(page, '預覽');
      await split(page).getByRole('tab', { name: '正文' }).click();
    });
    await scene('V08-left-collapsed-side-open', async () => {
      await showSideTab(page, '預覽');
      await page.getByRole('button', { name: '收起側欄' }).first().click();
    });
    await scene('V09a-dark-editor-preview', async () => {
      await page
        .getByRole('button', { name: '展開側欄' })
        .first()
        .click()
        .catch(() => undefined);
      await page.emulateMedia({ colorScheme: 'dark' });
      await showSideTab(page, '預覽');
      await split(page).getByRole('tab', { name: '發布資料' }).click();
    });
    await scene('V09b-dark-library', async () => {
      await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
    });
    await page.emulateMedia({ colorScheme: 'light' });

    await scene('V10b-ai-failure', async () => {
      await openWork(page, /阳台种番茄/);
      await showSideTab(page, 'AI');
      upstream.script('anthropic', fail('anthropic', 500, 'upstream down'));
      const panel = page.getByRole('complementary', { name: 'AI' });
      await panel.locator('.ai__preset').filter({ hasText: '潤色' }).click();
      await panel.getByRole('button', { name: '改寫全文' }).click();
      await expect(panel.getByRole('alert')).toBeVisible({ timeout: 20_000 });
    });
    await scene('V10c-service-down', async () => {
      await app.evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows())
          w.webContents.send('creatorhub:event-status', 'reconnecting');
      });
      await page.waitForTimeout(800);
    });
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows())
        w.webContents.send('creatorhub:event-status', 'open');
    });

    const pages: [string, string][] = [
      ['P06-agent-proposals', 'Agent 提案'],
      ['P07-assets', '素材庫'],
      ['P08-imports', '匯入任務'],
      ['P09-ai-workbench', 'AI 工作台'],
      ['P10-prompts', 'Prompt'],
      ['P11-trash', '回收站'],
      ['P12-settings', '設定'],
    ];
    for (const [name, label] of pages)
      await scene(name, async () => {
        await nav(page).getByRole('button', { name: label, exact: true }).click();
      });
    await scene('P13-image-post', async () => {
      await openWork(page, /秋天的阳台改造/).catch(async () => {
        await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
        await page
          .getByRole('region', { name: '作品', exact: true })
          .getByRole('button', { name: /秋天的阳台改造/ })
          .click();
      });
    });
    await scene('P14-video-work', async () => {
      await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
      await page
        .getByRole('region', { name: '作品', exact: true })
        .getByRole('button', { name: /十分钟凉拌黄瓜/ })
        .click();
    });

    // V-07 at the App's minimum window (760 wide, decisions 2026-11-30).
    if (size.width === 1024) {
      await page.setViewportSize({ width: 760, height: 768 });
      await scene('V07-min-760-editor', async () => {
        await openWork(page, /阳台种番茄/);
      });
      await scene('V07b-min-760-preview-drawer', async () => {
        await showSideTab(page, '預覽');
      });
    }

    writeFileSync(path.join(dir, 'failures.json'), `${JSON.stringify(failures, null, 2)}\n`);
  });
}
