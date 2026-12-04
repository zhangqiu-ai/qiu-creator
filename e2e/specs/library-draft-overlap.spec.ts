import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '../../packages/api-client/src/index.js';
import { expect, type Page } from '@playwright/test';
import { APP_ID, APP_SECRET, CF_TOKEN } from '../../services/mac-server/test/fake-publishing.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-195: on a card, the project label (with 「› 系列 #集數」, an Agent's blue one too) and the
 * draft mark beside it never overlap, at any card width; what is squeezed is the project's name
 * (then the series' name), never 「›」 and the episode, and the mark is whole or the icon alone.
 * Against the service with the fake relay and the fake 公眾號 API. QC195_SHOTS=<dir> saves screenshots.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC195_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

const VARIANTS = [
  { name: 'wide', scheme: 'light', width: 1600, height: 900 },
  { name: 'dark-wide', scheme: 'dark', width: 1600, height: 900 },
  { name: 'narrow', scheme: 'light', width: 1000, height: 900 },
  // Cards at their narrowest (three of 164 px across the page).
  { name: 'min', scheme: 'light', width: 790, height: 900 },
] as const;

interface Box {
  x: number;
  y: number;
  right: number;
  bottom: number;
}
interface Row {
  title: string;
  card: Box;
  label: Box | null;
  ep: Box | null;
  sep: Box | null;
  mark: Box | null;
  markWords: boolean;
}

/** Where the project label, its episode and the draft mark of every card (or row) lie. */
async function rows(page: Page, list: boolean): Promise<Row[]> {
  const probe = `((list) => {
    const box = (el) => {
      if (el === null) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, right: b.right, bottom: b.bottom };
    };
    const items = list
      ? Array.from(document.querySelectorAll('tbody tr'))
      : Array.from(document.querySelectorAll('.card-grid .wcard'));
    return items.map((item) => {
      const label = item.querySelector('.plabel');
      const mark = item.querySelector('[data-draft-chip]');
      const text = mark === null ? null : mark.querySelector('.dr-chip__text');
      return {
        title: (item.querySelector(list ? '.tbl__name' : '.wcard__title') || item).textContent,
        card: box(item),
        label: box(label),
        ep: box(label === null ? null : label.querySelector('.plabel__group .num')),
        sep: box(label === null ? null : label.querySelector('.plabel__sep')),
        mark: box(mark),
        markWords: text !== null && getComputedStyle(text).display !== 'none',
      };
    });
  })(${String(list)})`;
  return page.evaluate<Row[]>(probe);
}

const apart = (a: Box, b: Box): boolean => a.right <= b.x + 0.5 || b.right <= a.x + 0.5;
const inside = (a: Box, outer: Box): boolean =>
  a.x >= outer.x - 0.5 && a.right <= outer.right + 0.5;

for (const v of VARIANTS) {
  test(`作品庫：項目標籤（含系列集數）與草稿標記不重疊，集數不被吃掉（QC-195，${v.name}）`, async ({
    desktop,
  }) => {
    test.setTimeout(120_000);
    const { page, backend } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: v.width, height: v.height });
    await page.emulateMedia({ colorScheme: v.scheme });
    const conn = await c.publishing.connect({ api_token: CF_TOKEN });
    const deployed = await c.publishing.deploy({
      connection_id: conn.id,
      app_id: APP_ID,
      app_secret: APP_SECRET,
    });
    const cover = await c.assets.upload({
      data: await pngBytes(600, 400, '#7A6A58'),
      filename: 'cover.png',
    });
    const agentToken = backend.tokens.create({ name: 'Claude Code', scopes: ['read', 'write'] });
    const agent = createClient({ baseUrl: backend.baseUrl, token: agentToken.secret });
    const long = await c.projects.create({ name: '秋哥助手工作台系列', color: 2 });
    const short = await c.projects.create({ name: '思玥', color: 5 });
    const mine = await c.projects.create({ name: '秋哥助手', color: 7 });
    const make = async (title: string) =>
      c.works.create({ title, markdown: `# ${title}\n\n正文。\n`, source: 'mac-app' });
    const works = {
      agentSeries: await make('告別十幾個窗口來回切換'),
      userSeries: await make('共享盤裡的老 Excel 不用重寫'),
      plain: await make('思玥介紹'),
      failedSeries: await make('別再在群裡互發試模記錄'),
      noMark: await make('周五四點半差點翻車'),
      none: await make('qiu-creator in 30 seconds'),
    };
    // An Agent puts a work in a project: the label is the blue one, with the Agent's icon.
    await agent.projects.batchWorks({ work_ids: [works.agentSeries.id], add: [long.id] });
    await c.projects.batchWorks({
      work_ids: [works.userSeries.id, works.failedSeries.id, works.noMark.id],
      add: [long.id],
    });
    await c.projects.batchWorks({ work_ids: [works.plain.id], add: [short.id] });
    await c.projects.batchWorks({ work_ids: [works.userSeries.id], add: [mine.id] });
    const tasks = await c.projects.createGroup(long.id, { name: '任務管理', ordered: true });
    await c.projects.assignGroup(long.id, {
      work_ids: [works.agentSeries.id, works.userSeries.id, works.failedSeries.id, works.noMark.id],
      group_id: tasks.id,
    });
    const sendOne = async (workId: string) => {
      const created = await c.publishing.send(workId, {
        account_id: deployed.account.id,
        base_revision: (await c.works.get(workId)).current_revision_id,
        action: 'create',
        fields: {
          title: '草稿',
          author: '秋',
          digest: '',
          content_source_url: '',
          need_open_comment: true,
          only_fans_can_comment: false,
        },
        cover_asset_id: cover.asset.id,
        figures: [],
      });
      await expect
        .poll(async () => (await c.publishing.publication(created.id)).status)
        .toMatch(/succeeded|failed/);
    };
    await sendOne(works.agentSeries.id);
    await sendOne(works.userSeries.id);
    await sendOne(works.plain.id);
    await sendOne(works.none.id);
    desktop.publishing.wx.fail.set('/cgi-bin/draft/add', [40164]);
    await sendOne(works.failedSeries.id);
    await page.reload();
    await expect(page.locator('.card-grid .wcard')).toHaveCount(6);
    await expect(page.locator('[data-draft-chip]')).toHaveCount(5);
    await expect(page.locator('.plabel--agent .plabel__group')).toHaveCount(1);
    await shot(page, `${v.name}-1-grid`);

    await test.step('格狀：項目標籤與標記不相交；「›」與集數留在標籤裡；標記完整或只剩圖示', async () => {
      const all = await rows(page, false);
      expect(all).toHaveLength(6);
      let withBoth = 0;
      for (const r of all) {
        if (r.label !== null)
          expect(inside(r.label, r.card), `${r.title}: label in card`).toBe(true);
        if (r.mark !== null) expect(inside(r.mark, r.card), `${r.title}: mark in card`).toBe(true);
        if (r.label !== null && r.mark !== null) {
          withBoth += 1;
          expect(apart(r.label, r.mark), `${r.title}: label and mark do not meet`).toBe(true);
        }
        if (r.label !== null && r.ep !== null && r.sep !== null) {
          expect(inside(r.ep, r.label), `${r.title}: the episode is in the label`).toBe(true);
          expect(inside(r.sep, r.label), `${r.title}: › is in the label`).toBe(true);
        }
        // The mark is whole (its words) or the icon alone, never a sliver.
        if (r.mark !== null) {
          expect(r.mark.right - r.mark.x, `${r.title}: mark`).toBeGreaterThanOrEqual(
            r.markWords ? 40 : 16,
          );
        }
      }
      expect(withBoth).toBe(4);
    });

    await page.getByRole('button', { name: '列表' }).click();
    await expect(page.locator('tbody tr')).toHaveCount(6);
    await shot(page, `${v.name}-2-list`);
    await test.step('列表：項目標籤與集數完整，不和標記相交', async () => {
      for (const r of await rows(page, true)) {
        if (r.label !== null && r.mark !== null)
          expect(apart(r.label, r.mark), `${r.title}: label and mark do not meet`).toBe(true);
        if (r.label !== null && r.ep !== null)
          expect(inside(r.ep, r.label), `${r.title}: the episode is in the label`).toBe(true);
      }
    });
  });
}
