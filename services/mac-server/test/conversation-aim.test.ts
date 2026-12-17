import type { BodyTarget } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { aimedTarget, aimedText, aimOf, strayOf } from '../src/conversation/aim.js';
import { aimLine, strayRedoLine } from '../src/conversation/conversation-prompts.js';

const TITLE = '# 陽台種薄荷';
const ONE = '薄荷很好養。春天最適合開始。';
const S1 = '第一步，選一個有洞的盆。底下墊幾塊碎瓦片。';
const S2 = '第二步，把土鬆一鬆。可以摻一點營養土。澆水澆到盆底流出來。';
const S3 = '第三步，放在有光的窗邊。別讓正午的太陽直曬。';
const CARE = '## 平常照顧';
const CARE1 = '土乾了再澆水。葉子黃了就剪掉。';
const END = '剪下來的葉子可以泡茶。慢慢來就好。';
const TEXT = [TITLE, ONE, S1, S2, S3, CARE, CARE1, END].join('\n\n');

const FULL: BodyTarget = { kind: 'body', scope: 'full' };
const at = (part: string, scope: 'paragraph' | 'range' = 'paragraph', label = '段落') => {
  const start = TEXT.indexOf(part);
  return { kind: 'body' as const, scope, range: { start, end: start + part.length }, label };
};
const units = (message: string, target: BodyTarget = FULL) => {
  const aim = aimOf(message, TEXT, target);
  const all = [TITLE, ONE, S1, S2, S3, CARE, CARE1, END];
  return aim?.parts.map((p) => [...p.units].map((i) => all[i]));
};
const whole = (message: string, after: string) => strayOf(message, TEXT, after, FULL, after);
const swap = (from: string, to: string) => TEXT.replace(from, to);

describe('the part a message names', () => {
  it.each<[string, string[]]>([
    ['刪掉第二步裡摻營養土那句', [S2]],
    ['删掉第二步里掺营养土那句', [S2]],
    ['第一段再輕鬆點', [ONE]],
    ['第 2 段縮短', [S1]],
    ['最後一段改得有力一點', [END]],
    ['倒數第二段刪掉', [CARE1]],
    ['開頭換個說法', [ONE]],
    ['結尾加一句提醒', [END]],
    ['第三步寫清楚一點', [S3]],
    ['平常照顧那一節精簡一下', [CARE, CARE1, END]],
    ['把「底下墊幾塊碎瓦片」刪掉', [S1]],
    ['把泡茶那句刪掉', [END]],
    ['shorten the second paragraph', [S1]],
  ])('%s', (message, expected) => {
    expect(units(message)).toEqual([expected]);
  });

  it.each(['寫得輕鬆一點', '全文縮短', '最後幫我整篇潤色一下', '每一段都縮短'])(
    'names none: %s',
    (message) => {
      expect(aimOf(message, TEXT, FULL)).toBeNull();
    },
  );

  it('gives the words of the part: 「第三段」 is counted, not 「第三步」', () => {
    const passage = (message: string) => {
      const aim = aimOf(message, TEXT, FULL);
      return aim === null ? null : aimedText(aim, TEXT);
    };
    expect(passage('第三段改得輕鬆一點')).toBe(S2);
    expect(passage('第三步改得輕鬆一點')).toBe(S3);
    expect(passage('刪掉第二步裡摻營養土那句')).toBe('可以摻一點營養土。');
    expect(passage('平常照顧那一節精簡一下')).toBe([CARE, CARE1, END].join('\n\n'));
    expect(passage('囉嗦的那句刪掉')).toBeNull();
    expect(passage('除了第一段，其他都縮短')).toBeNull();

    const aim = aimOf('第三段改得輕鬆一點', TEXT, FULL);
    if (aim === null) throw new Error('names a part');
    expect(aimLine(aim, true, S2).join('\n')).toContain(`<要改的段落>\n${S2}\n</要改的段落>`);
    expect(strayRedoLine({ why: 'elsewhere', texts: [S3] }, S2)).toContain(S2);
    expect(strayRedoLine({ why: 'elsewhere', texts: [S3] }, null)).not.toContain('要改的段落');
  });

  it('says what is not there, and not what is to be added', () => {
    expect(aimOf('第五步寫短一點', TEXT, FULL)).toMatchObject({ missing: true, name: '第五步' });
    expect(aimOf('加一個第四步', TEXT, FULL)?.missing ?? false).toBe(false);
  });

  it('leaves alone what is to stay, or only to go by', () => {
    expect(units('除了第一段，其他都縮短')?.[0]).not.toContain(ONE);
    expect(units('第二步不要動，其他改口語一點')?.[0]).not.toContain(S2);
    expect(units('把第三步改得像第一段一樣輕鬆')).toEqual([[S3]]);
  });

  it('counts the paragraphs as the screen does when the caret is in it', () => {
    expect(units('第 5 段縮短', at(S3, 'paragraph', '第 5 段'))).toEqual([[S3]]);
  });
});

describe('the target a message works on', () => {
  it('is the whole text when another part is named', () => {
    expect(aimedTarget('删掉第二步里掺营养土那句', TEXT, at(S3))).toEqual(FULL);
    expect(aimedTarget('第一段再輕鬆點', TEXT, at(S3, 'range'))).toEqual(FULL);
  });
  it('stays when it is the one named, or none is', () => {
    const here = at(S2);
    expect(aimedTarget('刪掉摻營養土那句', TEXT, here)).toBe(here);
    expect(aimedTarget('寫短一點', TEXT, here)).toBe(here);
    expect(aimedTarget('刪掉這段', TEXT, here)).toBe(here);
  });
});

describe('what a rewrite did besides', () => {
  const ask = '刪掉第二步裡摻營養土那句';
  it('takes the change asked for', () => {
    expect(whole(ask, swap('可以摻一點營養土。', ''))).toBeNull();
    expect(whole('第一段再輕鬆點', swap(ONE, '薄荷超好養，春天開始最剛好。'))).toBeNull();
    expect(whole('結尾加一句提醒', swap(END, `${END}記得戴手套。`))).toBeNull();
    expect(whole('刪掉第三步', swap(`${S3}\n\n`, ''))).toBeNull();
    expect(whole('把第一步和第二步對調', swap(`${S1}\n\n${S2}`, `${S2}\n\n${S1}`))).toBeNull();
  });
  it.each<[string, string, string]>([
    ['another paragraph gone', ask, swap(`${S3}\n\n`, '').replace('可以摻一點營養土。', '')],
    ['another sentence of it gone', ask, swap('可以摻一點營養土。澆水澆到盆底流出來。', '')],
    [
      'a sentence gone elsewhere',
      '第一段再輕鬆點',
      swap(ONE, '薄荷超好養。').replace('慢慢來就好。', ''),
    ],
    ['a paragraph put elsewhere', '第一段再輕鬆點', `${TEXT}\n\n花了一下午。`],
    ['what is there changed by an addition', '結尾加一句提醒', swap(END, '記得戴手套。')],
  ])('finds %s', (_, message, after) => {
    expect(whole(message, after)).toMatchObject({ why: 'elsewhere' });
  });

  const empty = (message: string, target: BodyTarget, text = '') => {
    if (target.scope === 'full') throw new Error('not a part');
    const { start, end } = target.range;
    return strayOf(message, TEXT, TEXT.slice(0, start) + text + TEXT.slice(end), target, text);
  };
  it('empties a part only when it is what is to go', () => {
    expect(empty('刪掉這段', at(S3))).toBeNull();
    expect(empty('刪掉第三步', at(S3))).toBeNull();
    expect(empty('刪除掉，多餘的。', at(S3, 'range'))).toBeNull();
    expect(empty('刪掉這句', at(S3))).toEqual({ why: 'emptied' });
    expect(empty('刪掉', at(S3))).toEqual({ why: 'emptied' });
    expect(empty('潤色這段', at(S3, 'range'))).toEqual({ why: 'emptied' });
    expect(empty('刪掉正午的太陽那句', at(S3, 'range'))).toEqual({ why: 'emptied' });
  });
  it('does not lose most of a part unasked', () => {
    expect(empty('改得順一點', at(S2), '把土鬆一鬆。')).toEqual({ why: 'emptied' });
    expect(empty('寫短一點', at(S2), '把土鬆一鬆。')).toBeNull();
  });
});
