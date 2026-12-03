import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { APP_ID, APP_SECRET, CF_TOKEN } from '../../services/mac-server/test/fake-publishing.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';

/*
 * QC-193: a work sent to 草稿箱 shows a small mark in the work list; the mark does not widen the
 * card's middle line, push the date down or change the card's structure. Against the service with
 * the fake relay and the fake 公眾號 API (nothing leaves this Mac). QC193_SHOTS=<dir> saves screenshots.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC193_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

const grid = (page: Page): Locator => page.getByRole('region', { name: '作品', exact: true });

const VARIANTS = [
  { name: 'light-wide', scheme: 'light', width: 1600, height: 900 },
  { name: 'dark-wide', scheme: 'dark', width: 1600, height: 900 },
  { name: 'light-narrow', scheme: 'light', width: 1000, height: 900 },
  // Cards at their narrowest (three of 164 px across the page).
  { name: 'light-min', scheme: 'light', width: 790, height: 900 },
] as const;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  right: number;
}
interface CardGeometry {
  title: string;
  card: Rect;
  line: Rect;
  lineChildren: Rect[];
  when: Rect | null;
  sub: Rect;
  subChildren: Rect[];
  mark: string | null;
  tip: string | null;
}

/** Where the parts of every card in the grid lie, read in the page. */
async function geometry(page: Page): Promise<CardGeometry[]> {
  const probe = `(() => {
    const r = (el) => {
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right };
    };
    return Array.from(document.querySelectorAll('.card-grid .wcard')).map((card) => {
      const line = card.querySelector('.wcard__line');
      const sub = card.querySelector('.wcard__sub');
      const when = card.querySelector('.wcard__when');
      const mark = card.querySelector('[data-draft-chip]');
      return {
        title: card.querySelector('.wcard__title').textContent,
        card: r(card),
        line: r(line),
        lineChildren: Array.from(line.children).map(r),
        when: when === null ? null : r(when),
        sub: r(sub),
        subChildren: Array.from(sub.children).map(r),
        mark: mark === null ? null : mark.getAttribute('data-draft-chip'),
        tip: mark === null ? null : mark.getAttribute('data-tip'),
      };
    });
  })()`;
  return page.evaluate<CardGeometry[]>(probe);
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1;

for (const v of VARIANTS) {
  test(`作品庫：草稿箱標記不撐開卡片中間那一行（QC-193，${v.name}）`, async ({ desktop }) => {
    test.setTimeout(120_000);
    const { page, backend, publishing } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: v.width, height: v.height });
    await page.emulateMedia({ colorScheme: v.scheme });
    const conn = await c.publishing.connect({ api_token: CF_TOKEN });
    const deployed = await c.publishing.deploy({
      connection_id: conn.id,
      app_id: APP_ID,
      app_secret: APP_SECRET,
    });
    const account = deployed.account.id;
    const kyoto = await c.projects.create({ name: '京都旅行', color: 2 });
    const cover = await c.assets.upload({
      data: await pngBytes(600, 400, '#7A6A58'),
      filename: 'cover.png',
    });
    const make = async (title: string, project: string | null) => {
      const w = await c.works.create({
        title,
        markdown: `# ${title}\n\n正文。\n`,
        source: 'mac-app',
      });
      if (project !== null) await c.projects.batchWorks({ work_ids: [w.id], add: [project] });
      return w;
    };
    const sendOne = async (workId: string) => {
      const created = await c.publishing.send(workId, {
        account_id: account,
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
    const long = await c.projects.create({ name: '2026 秋冬穿搭與通勤系列企劃', color: 7 });
    const a = await make('嵐山竹林清晨拍攝筆記', kyoto.id);
    const b = await make('伏見稻荷：避開人潮的時段', kyoto.id);
    const d = await make('秋冬通勤穿搭 5 套', long.id);
    await make('2026 年最順手的寫作工具', null);
    await make('一人食：15 分鐘番茄牛腩飯', kyoto.id);
    await make('京都紅葉季七日慢遊路線', kyoto.id);
    await sendOne(a.id);
    await sendOne(d.id);
    publishing.wx.fail.set('/cgi-bin/draft/add', [40164]);
    await sendOne(b.id);
    // The work moved on after its draft: 「已修改，未重傳」.
    const now = await c.works.get(a.id);
    await c.works.patch(a.id, {
      base_revision: now.current_revision_id,
      markdown: '# 改過\n\n新的正文。\n',
    });
    await page.reload();
    await expect(grid(page).locator('.wcard')).toHaveCount(6);
    await expect(page.locator('[data-draft-chip]')).toHaveCount(3);
    await shot(page, `${v.name}-1-grid`);

    await test.step('格狀：中間那一行只有一行、日期靠右不換行；有沒有標記，各卡的行都對齊', async () => {
      const cards = await geometry(page);
      expect(cards).toHaveLength(6);
      for (const c of cards) {
        // The first line is one line: its parts share a top, a height and the card's width.
        for (const part of c.lineChildren) {
          expect(near(part.y + part.h / 2, c.line.y + c.line.h / 2), `${c.title}: one line`).toBe(
            true,
          );
        }
        expect(c.line.h, c.title).toBeLessThanOrEqual(24);
        // The date is at the right edge of the line and is one line of text.
        expect(c.when, c.title).not.toBeNull();
        expect(near(c.when?.right ?? 0, c.line.right), `${c.title}: date at the right`).toBe(true);
        expect(c.when?.h ?? 99, `${c.title}: date on one line`).toBeLessThanOrEqual(20);
        // The second line is one line too, and the mark is at its right end inside the card.
        expect(c.sub.h, c.title).toBeLessThanOrEqual(20);
        for (const part of c.subChildren) {
          expect(part.right, `${c.title}: inside the card`).toBeLessThanOrEqual(c.card.right);
          expect(part.h, `${c.title}: one line`).toBeLessThanOrEqual(20);
        }
      }
      // Cards in a row: the same height, the same place of each line (marked or not).
      const rows = new Map<number, CardGeometry[]>();
      for (const c of cards) {
        const key = Math.round(c.card.y);
        rows.set(key, [...(rows.get(key) ?? []), c]);
      }
      expect([...rows.values()].some((r) => r.length > 1)).toBe(true);
      for (const row of rows.values()) {
        for (const c of row) {
          expect(near(c.card.h, row[0]?.card.h ?? 0), `${c.title}: row height`).toBe(true);
          expect(near(c.line.y, row[0]?.line.y ?? 0), `${c.title}: first line`).toBe(true);
          expect(near(c.sub.y, row[0]?.sub.y ?? 0), `${c.title}: second line`).toBe(true);
        }
      }
      // Marked or not, the structure is the same: a marked card is not taller than an unmarked one.
      const marked = cards.filter((c) => c.mark !== null);
      const plain = cards.filter((c) => c.mark === null);
      expect(marked.map((c) => c.mark).sort()).toEqual(['failed', 'ok', 'ok']);
      for (const c of marked) {
        expect(near(c.card.h, plain[0]?.card.h ?? 0), `${c.title}: height`).toBe(true);
        expect(near(c.line.h, plain[0]?.line.h ?? 0), `${c.title}: first line height`).toBe(true);
      }
    });

    await test.step('標記的 tooltip 有完整資訊；失敗一眼看得出來', async () => {
      const ok = page.locator('[data-draft-chip="ok"]');
      await expect(ok).toHaveCount(2);
      await expect(ok.first()).toHaveText('已送草稿');
      const tips = [
        await ok.nth(0).getAttribute('data-tip'),
        await ok.nth(1).getAttribute('data-tip'),
      ];
      expect(tips.filter((t) => /^草稿箱 · 1 次 · .+ 成功$/.test(t ?? ''))).toHaveLength(1);
      expect(
        tips.filter((t) => /^草稿箱 · 1 次 · .+ 成功 · 已修改，未重傳$/.test(t ?? '')),
      ).toHaveLength(1);
      await expect(page.locator('[data-draft-chip="ok"][data-modified="true"]')).toHaveCount(1);
      const failed = page.locator('[data-draft-chip="failed"]');
      await expect(failed).toHaveText('草稿失敗');
      await expect(failed).toHaveAttribute('data-tip', /^草稿箱 · .+ 傳送失敗$/);
      await expect(failed).toHaveAttribute('aria-label', /傳送失敗/);
      // The tooltip itself, as a person gets it.
      await failed.hover();
      await expect(page.locator('.tip:popover-open')).toContainText('傳送失敗');
    });

    await page.getByRole('button', { name: '列表' }).click();
    await expect(page.locator('[data-draft-chip]')).toHaveCount(3);
    await shot(page, `${v.name}-2-list`);
    await test.step('列表：同一個標記，不改變列高，不撐出標題欄', async () => {
      const trs = page.locator('tbody tr');
      await expect(trs).toHaveCount(6);
      const rows: { h: number; chipRight: number | null; cellRight: number }[] = [];
      for (let i = 0; i < 6; i += 1) {
        const tr = trs.nth(i);
        const row = await tr.boundingBox();
        const cell = await tr.locator('.tbl__title').boundingBox();
        const chip = tr.locator('[data-draft-chip]');
        const chipBox = (await chip.count()) === 0 ? null : await chip.boundingBox();
        rows.push({
          h: row?.height ?? 0,
          chipRight: chipBox === null ? null : chipBox.x + chipBox.width,
          cellRight: cell === null ? 0 : cell.x + cell.width,
        });
      }
      expect(rows).toHaveLength(6);
      for (const r of rows) {
        expect(near(r.h, rows[0]?.h ?? 0), 'row height').toBe(true);
        if (r.chipRight !== null) expect(r.chipRight).toBeLessThanOrEqual(r.cellRight);
      }
    });
  });
}
