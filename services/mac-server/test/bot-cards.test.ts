import type { BotChange, BotWork } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { editCard } from '../src/bot/agent/cards.js';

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
