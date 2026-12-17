import { BotCardSchema } from '@qiu-creator/contracts';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { requireAsked } from '../src/bot/agent/authorize.js';
import { calculate } from '../src/bot/agent/calculate.js';
import { fitting, picked } from '../src/bot/agent/cards.js';
import { dateGroupName } from '../src/bot/agent/find.js';
import { rangeOf } from '../src/bot/agent/time.js';
import { ToolError } from '../src/bot/agent/tool.js';
import { HOME_TOOLS, TOOLS } from '../src/bot/agent/tools.js';
import { claimsChange } from '../src/bot/agent/words.js';
import { resolveSpokenReminderInput } from '../src/bot/reminder-tools.js';

/** QC-285: the parts of the Bot's loop that need no service. */

describe('dates', () => {
  // Wednesday, 2026-12-16 09:30 in Shanghai; still Tuesday in Los Angeles.
  const now = Date.parse('2026-12-16T01:30:00Z');
  const at = (name: string, zone = 'Asia/Shanghai') => {
    const range = rangeOf(name, zone, now);
    return range === null ? null : [range.start, range.end];
  };
  it.each([
    ['today', '2026-12-15T16:00:00.000Z', '2026-12-16T16:00:00.000Z'],
    ['yesterday', '2026-12-14T16:00:00.000Z', '2026-12-15T16:00:00.000Z'],
    ['this_week', '2026-12-13T16:00:00.000Z', '2026-12-20T16:00:00.000Z'],
    ['last_week', '2026-12-06T16:00:00.000Z', '2026-12-13T16:00:00.000Z'],
    ['last_month', '2026-10-31T16:00:00.000Z', '2026-11-30T16:00:00.000Z'],
    ['last_7_days', '2026-12-09T16:00:00.000Z', '2026-12-16T16:00:00.000Z'],
    ['2026-12', '2026-11-30T16:00:00.000Z', '2026-12-31T16:00:00.000Z'],
    ['2026-12-11', '2026-12-10T16:00:00.000Z', '2026-12-11T16:00:00.000Z'],
    ['2026-12-01..2026-12-07', '2026-11-30T16:00:00.000Z', '2026-12-07T16:00:00.000Z'],
  ])('%s starts and ends at midnight where the author is', (name, start, end) => {
    expect(at(name)).toEqual([start, end]);
  });
  it.each([
    ['day', '2026-12-14', '12/14 週一', '12/14 周一', '12/14 Mon'],
    ['day', '2025-12-14', '2025/12/14 週日', '2025/12/14 周日', '2025/12/14 Sun'],
    ['week', '2026-12-14', '12/14–12/20', '12/14–12/20', '12/14–12/20'],
    ['week', '2025-12-29', '2025/12/29–01/04', '2025/12/29–01/04', '2025/12/29–01/04'],
    ['month', '2026-12-01', '2026年12月', '2026年12月', '12/2026'],
  ] as const)('calls the %s of %s by a name one reads', (by, day, ...names) => {
    const zone = 'Asia/Shanghai';
    expect(
      [0, 1, 2].map((i) => dateGroupName(by, day, { zone, now, t: (...said) => said[i] ?? '' })),
    ).toEqual(names);
  });
  it('follows the zone, and days of 23 and 25 hours', () => {
    expect(at('today', 'America/Los_Angeles')).toEqual([
      '2026-12-15T08:00:00.000Z',
      '2026-12-16T08:00:00.000Z',
    ]);
    const hours = (day: string): number => {
      const [a = '', b = ''] = at(day, 'America/Los_Angeles') ?? [];
      return (Date.parse(b) - Date.parse(a)) / 3_600_000;
    };
    expect(hours('2026-03-08')).toBe(23);
    expect(hours('2026-11-01')).toBe(25);
  });
  it.each([
    'recently',
    '今天',
    '2026-02-30',
    '2026-13',
    '2026-12-07..2026-12-01',
    '',
    '..',
    'last_0_days',
  ])('does not guess what %j means', (name) => {
    expect(at(name)).toBeNull();
  });
  it('keeps the day a reminder names when the words only give the hour', () => {
    const spoken = (rawText: string, time: string) =>
      resolveSpokenReminderInput(
        {
          action: 'reminder_create',
          title: '交稿',
          query: '',
          frequency: 'once',
          time,
          weekdays: [],
          channels: [],
          timezone: '',
          condition: '',
        },
        'Asia/Shanghai',
        { rawText, now },
      ).time;
    const friday = '2026-12-18T16:00:00+08:00';
    for (const words of ['周五下午四点', '星期五下午4點', '18号下午四点', '大后天下午四点'])
      expect(spoken(words, friday), words).toBe(friday);
    // No day was said: the next four o'clock, whatever the model made of it.
    expect(spoken('下午四点', friday)).toBe('2026-12-16T16:00:00+08:00');
  });
});

describe('calculate', () => {
  it.each([
    ['12 - 4', 8],
    ['12 / 16', 0.75],
    ['2 + 3 * 4 ^ 2', 50],
    ['-(2 + 3) * 2', -10],
    ['0.1 + 0.2', 0.3],
    ['round(10 / 3, 2)', 3.33],
    ['avg(1, 2, 6) + max(3, 9)', 12],
  ])('%s = %d', (text, value) => {
    expect(calculate(text)).toBe(value);
  });
  it.each(['', '1 +', '1 / 0', '(1', '1 2', 'process', 'constructor(1)', 'toString()', '2; 3'])(
    'gives nothing for %j',
    (text) => {
      expect(calculate(text)).toBeNull();
    },
  );
  it('does not fall over on a very deep expression', () => {
    expect(calculate('('.repeat(5000) + '1' + ')'.repeat(5000))).toBeNull();
  });
});

describe('what counts as a request', () => {
  const ask = (quote: string, words = quote, stops = false): string | null => {
    try {
      requireAsked(quote, words, { stops });
      return null;
    } catch (e) {
      expect(e).toBeInstanceOf(ToolError);
      return (e as Error).message;
    }
  };
  it.each([
    '把第二段改短一點',
    '幫我看看這篇，然後把標題改得吸引人',
    '写一篇怎么煮咖啡的短文',
    '要是今天發的，就加上「今日」標籤',
    '記一下，我不喜歡用感嘆號',
    '不要忘了提醒我交稿',
    '第三段不要動，其他改口語',
    'Make the title shorter',
    '標題就叫：她只修到開春',
    '能不能再短一點？',
  ])('takes %s', (words) => {
    expect(ask(words)).toBeNull();
  });
  it.each([
    '要是把第二段整個刪掉，讀起來會不會更順',
    '如果把標題改成這樣，會更好嗎？',
    '看看這篇還有哪裡要補',
    '幫我看看哪裡要改',
    '這篇是不是被誰改過',
    '我今天改過哪些草稿',
    '怎麼把這篇改短',
    '分析一下這篇，只分析，不要動稿子',
    '先別改',
    '總結這封信',
    '我該不該把標題改掉',
  ])('refuses %s', (words) => {
    expect(ask(words)).not.toBeNull();
  });
  it('needs the words themselves, from the author and not from a quotation', () => {
    const words = '請摘要這篇，她說「把標題改掉」是什麼意思';
    expect(ask('立即修改正文', words)).toContain('照抄作者');
    expect(ask('把標題改掉', words)).toContain('引用');
    expect(ask('改', '看看這篇，改天再說')).not.toBeNull();
    // Compared without punctuation, case and script.
    expect(ask('把标题改短', '請把標題，改短！')).toBeNull();
  });
  it('lets 「不要」 ask for what stops something, and only that', () => {
    expect(ask('不要再提醒我了')).not.toBeNull();
    expect(ask('不要再提醒我了', undefined, true)).toBeNull();
  });
  it('tells a claim from an offer', () => {
    expect(claimsChange('已經幫你把標題改好了。')).toBe(true);
    expect(claimsChange('可以把標題改短，要我動手嗎？')).toBe(false);
    expect(claimsChange('這次沒有改動。')).toBe(false);
  });
});

describe('the tools', () => {
  it('have names, strict inputs and a level, and only lookups at home', () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const tool of TOOLS) {
      expect(tool.name).toMatch(/^[a-z]+(?:_[a-z]+)+$|^calculate$/);
      const schema = z.toJSONSchema(tool.schema, { io: 'input' });
      expect(schema, tool.name).toMatchObject({ type: 'object', additionalProperties: false });
      // A change always has to say which of the author's words ask for it.
      const { required = [] } = schema;
      expect(required.includes('author_words'), tool.name).toBe(tool.level !== 'read');
      expect(tool.schema.safeParse({ published_after: '2026-12-16' }).success).toBe(false);
    }
    expect(HOME_TOOLS.every((t) => t.level === 'read')).toBe(true);
  });
  it('have no way to publish, empty the trash, or touch keys and devices', () => {
    const names = TOOLS.map((t) => t.name).join(' ');
    expect(names).not.toMatch(/key|device|token|backup|empty|purge|send/);
  });
});

describe('cards', () => {
  const work = (id: string, title: string) => ({
    id,
    title,
    type: 'article' as const,
    status: 'drafting' as const,
    cover: null,
    project: null,
    published_at: null,
    updated_at: '2026-12-16T00:00:00.000Z',
  });
  const items = [
    work('00000000-0000-4000-8000-000000000001', '河流'),
    work('00000000-0000-4000-8000-000000000002', '山色'),
  ];
  const list = BotCardSchema.parse({ kind: 'works', total: 2, items, show: 'status' });
  const results = new Map([['r1', [list]]]);
  it('hold what was found, in the order and number the model picks', () => {
    const [card] = picked(
      [{ from: 'r1', kind: 'works', pick: [items[1]?.id ?? '', items[0]?.id ?? ''] }],
      results,
    );
    expect(card).toMatchObject({ total: 2, items: [{ title: '山色' }, { title: '河流' }] });
    // Nothing comes from the model: an id it made up is no work.
    expect(picked([{ from: 'r1', kind: 'works', pick: ['made-up'] }], results)).toEqual([]);
    expect(picked([{ from: 'r9' }], results)).toEqual([]);
  });
  it('show the works a reply names when the model asked for none', () => {
    expect(fitting('是《山色》。', results)).toMatchObject([
      { total: 1, items: [{ title: '山色' }] },
    ]);
    expect(fitting('共 2 件。', results)).toEqual([]);
  });
});
