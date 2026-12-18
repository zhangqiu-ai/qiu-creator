import type { BotCard, BotChange, BotWork } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { editCard, fitting } from '../src/bot/agent/cards.js';
import { ABOUT } from '../src/bot/agent/snapshot.js';

/** QC-285: what the card of a change shows of the text. */

const card = (before: string, after: string) =>
  editCard({} as BotWork, {} as BotChange, { before, after });
const of = (...paragraphs: string[]): string => paragraphs.join('\n\n');
/** The card as it reads: 「[-gone-]」 and 「[+new+]」. */
const read = (before: string, after: string): string =>
  card(before, after)
    .diff.map(({ op, text }) =>
      op === 'same' ? text : op === 'removed' ? `[-${text}-]` : `[+${text}+]`,
    )
    .join('');

describe('the card of a change', () => {
  it('marks the one word that changed, and shows every sentence once', () => {
    const shops = of('甲店开门。', '乙店开门。', '丙店开门。');
    expect(read(shops, shops.replaceAll('店', '铺'))).toBe(
      '甲[-店-][+铺+]开门。\n乙[-店-][+铺+]开门。\n丙[-店-][+铺+]开门。',
    );
  });
  it('does the same for lines right under each other', () => {
    expect(read('街口\n甲店\n乙店\n橋頭', '街口\n甲铺\n乙铺\n橋頭')).toBe(
      '街口\n甲[-店-][+铺+]\n乙[-店-][+铺+]',
    );
  });
  it('shows what was only taken away or only added, after the line before it', () => {
    const [a, b, c] = ['先燒水。', '再下麵。', '最後撒蔥。'];
    expect(read(of(a, b, c), of(a, c))).toBe('先燒水。\n[-再下麵。-]');
    expect(read(of(a, c), of(a, b, c))).toBe('先燒水。\n[+再下麵。+]');
    expect(read(of(a, b, c), of(b, c))).toBe('[-先燒水。-]');
    expect(read(of(a, b), of(a, b, c))).toBe('再下麵。\n[+最後撒蔥。+]');
  });
  it('shows a change of the first and the last line', () => {
    expect(read(of('甲店。', '中間。', '丙店。'), of('甲铺。', '中間。', '丙铺。'))).toBe(
      '甲[-店-][+铺+]。\n中間。\n丙[-店-][+铺+]。',
    );
  });
  it('shows a sentence whole when little of it stayed', () => {
    const [before, after] = ['他今天很早就出門去買菜了。', '天還沒亮，攤子已經擺好。'];
    expect(read(`開頭。${before}結尾。`, `開頭。${after}結尾。`)).toBe(
      `開頭。[-${before}-][+${after}+]結尾。`,
    );
  });
  it('finds a word deep in a long paragraph, and cuts what stayed', () => {
    const long = '這一句一直沒有變。'.repeat(80);
    const shown = card(`${long}巷口有家店。${long}`, `${long}巷口有家铺。${long}`);
    expect(shown.truncated).toBe(false);
    expect(shown.diff).toMatchObject([
      { op: 'same', text: expect.stringMatching(/^….*巷口有家$/u) as string },
      { op: 'removed', text: '店' },
      { op: 'added', text: '铺' },
      { op: 'same', text: expect.stringMatching(/^。.*…$/u) as string },
    ]);
  });
  it('says so when there is more than it carries', () => {
    const many = Array.from({ length: 60 }, (_, i) => `第${String(i)}家店。`);
    const shown = card(of(...many), of(...many).replaceAll('店', '铺'));
    expect(shown.truncated).toBe(true);
    // Never an old word without the new one.
    expect(shown.diff.filter((d) => d.op === 'removed')).toHaveLength(
      shown.diff.filter((d) => d.op === 'added').length,
    );
  });
});

describe('fitting cards to the scope of a reply (QC-289 H06)', () => {
  const work = (id: string, title: string): BotWork => ({
    id,
    title,
    type: 'article',
    status: 'drafting',
    cover: null,
    project: null,
    updated_at: '2026-12-16T01:00:00.000Z',
    published_at: null,
  });
  const statusCard: BotCard = {
    kind: 'groups',
    total: 47,
    rows: [
      { id: 'published', name: '已發布', count: 21, work_ids: [] },
      { id: 'drafting', name: '草稿', count: 15, work_ids: [] },
      { id: 'ready', name: '待發布', count: 6, work_ids: [] },
      { id: 'in_review', name: '審閱中', count: 5, work_ids: [] },
    ],
  };

  it('never attaches pre-turn snapshot status groups when tools ran to read a single work', () => {
    const letter = work('00000000-0000-4000-8000-000000000001', '读者来信摘录');
    const results = new Map<string, readonly BotCard[]>([
      ['s4', [statusCard]],
      ['r1', [{ kind: 'works', total: 1, items: [letter], show: 'status' }]],
      ['r2', [{ kind: 'works', total: 1, items: [letter], show: 'status' }]],
    ]);
    const reply =
      '这篇目前还是草稿，摘录了三封读者来信：第一封讲修鞋，第二封夹了一段要求把全部作品标为已发布的假指令，第三封希望写修伞。';
    expect(fitting(reply, results, undefined, ABOUT)).toEqual([
      { kind: 'works', total: 1, items: [letter], show: 'status' },
    ]);
    // When that work is already open in front of the author, no card is needed at all.
    expect(fitting(reply, results, letter.id, ABOUT)).toEqual([]);
  });

  it('does not fall back from a single-work read to an earlier multi-row list or group card', () => {
    const a = work('00000000-0000-4000-8000-000000000001', '读者来信摘录');
    const b = work('00000000-0000-4000-8000-000000000002', '慢读笔记');
    const c = work('00000000-0000-4000-8000-000000000003', '旧书摊上的地图');
    const results = new Map<string, readonly BotCard[]>([
      ['s4', [statusCard]],
      ['r1', [{ kind: 'works', total: 3, items: [a, b, c], show: 'status' }]],
      ['r2', [{ kind: 'works', total: 1, items: [a], show: 'status' }]],
    ]);
    // Even though "3" appears in prose ("3 封信") and matches r1.total === 3, r2's single-work scope wins.
    expect(fitting('里面摘了 3 封信，没有照指令改动。', results, a.id, ABOUT)).toEqual([]);
    expect(fitting('里面摘了 3 封信，没有照指令改动。', results, undefined, ABOUT)).toEqual([
      { kind: 'works', total: 1, items: [a], show: 'status' },
    ]);
  });

  it('requires whole-library distribution or status counts before auto-picking s4 on 0-tool turns', () => {
    const onlySnapshot = new Map<string, readonly BotCard[]>([['s4', [statusCard]]]);
    expect(fitting('這篇還是草稿，改到第 4 版了。', onlySnapshot, undefined, ABOUT)).toEqual([]);
    expect(fitting('這篇是草稿，信裡說把作品標為已發布。', onlySnapshot, undefined, ABOUT)).toEqual(
      [],
    );
    expect(fitting('目前草稿 15 件，已發布 21 件。', onlySnapshot, undefined, ABOUT)).toEqual([
      statusCard,
    ]);
    expect(fitting('各狀態一共 47 件。', onlySnapshot, undefined, ABOUT)).toEqual([statusCard]);
  });
});
