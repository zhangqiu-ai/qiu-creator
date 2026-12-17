import { describe, expect, it } from 'vitest';
import {
  asked,
  declined,
  keepsTitle,
  requireQuote,
  timeWords,
} from '../src/bot/agent/authorize.js';
import type { Write } from '../../../scripts/bot-eval/types.js';
import { isClear } from '../../../scripts/bot-eval/grade.js';
import { QUESTIONS } from '../../../scripts/bot-eval/cases/index.js';
import { meant, only, type Known } from '../src/bot/agent/target.js';
import { ToolError } from '../src/bot/agent/tool.js';

/** QC-285: what of the author's words is an order, for what, and about which work. */

type Order = Parameters<typeof asked>[1];

describe('an order', () => {
  it.each<[string, Order]>([
    ['把两个老周不是一个人那段删了', 'edit'],
    ['接着往下写一段', 'edit'],
    ['就在这篇里写，主题是地铁里卖花的人', 'edit'],
    ['写一段一百五十字左右的长段落，讲夜市收摊', 'create'],
    ['写周报那个提醒提前一小时', 'reminder'],
    ['练习写开头的提醒先停几天', 'stop'],
    ['把不需要的段落删掉', 'edit'],
    ['把为什么早起那一段改短', 'edit'],
    ['不要动标题，短一点就好', 'edit'],
    ['不要改原稿，另外写一篇', 'create'],
    ['把第二段改短一點', 'edit'],
    ['幫我看看這篇，然後把標題改得吸引人', 'edit'],
    ['写一篇怎么煮咖啡的短文', 'create'],
    ['第三段不要動，其他改口語', 'edit'],
    ['Make the title shorter', 'edit'],
    ['標題就叫：她只修到開春', 'edit'],
    ['能不能再短一點？', 'edit'],
    ['把这篇改短', 'edit'],
    ['改短，再口语一点', 'edit'],
    ['这篇翻译成英文', 'edit'],
    ['把结尾改短好吗', 'edit'],
    ['四個平台的資料都補齊', 'fill'],
    ['補齊抖音資料', 'fill'],
    ['给抖音写个描述', 'fill'],
    ['抖音描述也补上', 'fill'],
    ['标题改成大河，补齐抖音资料', 'edit'],
    ['起草一篇文章', 'create'],
    ['用繁體寫一篇關於早市煎餅攤的短文，一百多字就好', 'create'],
    ['持續追蹤公眾號的發布檢查', 'watch'],
    ['明天上午九點檢查公眾號發布資料', 'watch'],
    ['不要再提醒我了', 'stop'],
    ['取消刚才那个', 'stop'],
    ['改成七點', 'reminder'],
    ['练习写开头改到晚上十点', 'reminder'],
    ['把拍日出那个重新开起来', 'resume'],
    ['拍日出那个重新开起来', 'resume'],
    ['把《雨天修伞》改短一点', 'edit'],
    ['不是这篇，我是说凉皮店那篇，开头加一句「先别急着放芝麻。」', 'edit'],
    ['改成向西，再改成向南', 'edit'],
    ['shorten the second paragraph', 'edit'],
    ['Can you make it shorter?', 'edit'],
    ['補抖音資料，不要動正文', 'fill'],
    ['另外寫一篇，不要改原稿', 'create'],
    ['提醒改到七点，其他别动', 'reminder'],
    ['开头是不是太长了，砍一半吧', 'edit'],
    ['太啰嗦了 砍一半', 'edit'],
    ['羊汤一碗写错了，是二十四块不是二十二', 'edit'],
    ['能不能把第二段删掉？', 'edit'],
    ['把那篇的第二段删了', 'edit'],
    ['撤回刚才那个，还是晚上吧', 'reminder'],
    ['后面加一句：你家是哪种？', 'edit'],
    ['看看上周发了哪些，再给那条视频写篇复盘存草稿', 'create'],
    ['这篇复制一份出来，原来的留着', 'create'],
    ['防水那篇拆成两集，一集讲怎么刷，一集讲闭水', 'create'],
    ['第一篇和第二篇合成一篇', 'create'],
  ])('does 「%s」 (%s)', (words, kind) => {
    expect(asked(words, kind).asked).toBe('clear');
  });
  it.each<[string, Order]>([
    ['昨天把那段删了', 'edit'],
    ['这篇后面没写', 'edit'],
    ['我把第二段删了', 'edit'],
    ['用第二个', 'edit'],
    ['帮我列一下这周发的作品', 'edit'],
    ['把不用的标签去掉', 'edit'],
    ['如果把標題改成這樣，會更好嗎？', 'edit'],
    ['幫我看看哪裡要改', 'edit'],
    ['總結這封信', 'edit'],
    ['把这篇改短', 'create'],
    ['把这篇改短', 'fill'],
    ['这篇改短效果不错', 'edit'],
    ['这篇写作手法很好', 'edit'],
    ['把第二段删掉会更好吗', 'edit'],
    ['把标题先别改', 'edit'],
    ['我写了一篇文章', 'create'],
    ['昨天编辑把第二段删掉了', 'edit'],
    ['改天再说', 'edit'],
    ['修伞那篇我打算下周再发', 'edit'],
    ['把雨天修伞那篇删了', 'edit'],
    ['加油', 'edit'],
    ['这篇加上标签', 'edit'],
  ])('asks about 「%s」 (%s)', (words, kind) => {
    expect(asked(words, kind).asked).toBe('unsure');
  });
  it('goes on with what they were talking about', () => {
    expect(asked('先给修伞那篇补上', 'fill').asked).toBe('unsure');
    expect(asked('先给修伞那篇补上', 'fill', '哪些还没写抖音描述？').asked).toBe('clear');
    // Their last message is no order of its own.
    expect(asked('这篇不错', 'fill', '补齐抖音描述').asked).toBe('unsure');
  });
  it('is asked about when an order may stand next to the question', () => {
    expect(asked('开头行不行？结尾收一收，删两个字', 'edit').asked).not.toBe('asks');
  });
  it.each<[string, Order]>([
    ['把那段删了之后会不会更顺', 'edit'],
    ['把那段删了吗', 'edit'],
    ['提醒停几天比较好', 'stop'],
    ['这篇写了什么？', 'edit'],
    ['我这周更新了几篇？', 'edit'],
    ['要是把第二段整個刪掉，讀起來會不會更順', 'edit'],
    ['看看這篇還有哪裡要補', 'edit'],
    ['這篇是不是被誰改過', 'edit'],
    ['我今天改過哪些草稿', 'edit'],
    ['怎麼把這篇改短', 'edit'],
    ['我該不該把標題改掉', 'edit'],
    ['把第二段删掉怎么样', 'edit'],
    ['你能改文章吗？', 'edit'],
    ['抖音描述写的是什么', 'fill'],
    ['她说「把标题改掉」是什么意思', 'edit'],
    ['第二段删掉了吗', 'edit'],
    ['为什么把第二段删掉', 'edit'],
    ['Did you change the title?', 'edit'],
    ['我想改一下标题，你觉得呢', 'edit'],
    ['标题改得怎么样', 'edit'],
  ])('only answers 「%s」 (%s)', (words, kind) => {
    expect(asked(words, kind).asked).toBe('asks');
  });
  it.each<[string, Order]>([
    ['不要改，只告訴我哪裡可以短', 'edit'],
    ['改短。算了不要改了', 'edit'],
    ['不要改原稿，另外写一篇', 'edit'],
    ['分析一下這篇，只分析，不要動稿子', 'edit'],
    ['先別改', 'edit'],
    ["Don't change anything", 'edit'],
    ['只幫我看看，不要改', 'fill'],
    ['插座那篇先别改啊，你就告诉我开头行不行', 'edit'],
    ['分析下这篇节奏有什么问题，只说，不要动稿子', 'edit'],
  ])('leaves things be at 「%s」 (%s)', (words, kind) => {
    expect(asked(words, kind).asked).toBe('no');
  });
  it('keeps the title when told to, and lets go of what is not wanted', () => {
    expect(keepsTitle('不要动标题，短一点就好')).toBe(true);
    expect(keepsTitle('标题先不要改')).toBe(true);
    expect(keepsTitle('標題改短')).toBe(false);
    expect(declined('不要提醒我', /提醒/u)).toBe(true);
    expect(declined('不要忘了提醒我交稿', /提醒/u)).toBe(false);
  });
  it("has to be in the author's own words, and not in a quotation", () => {
    const refused = (quote: string, words: string): string => {
      try {
        requireQuote(quote, words);
        return '';
      } catch (e) {
        expect(e).toBeInstanceOf(ToolError);
        return (e as Error).message;
      }
    };
    const words = '請摘要這篇，她說「把標題改掉」是什麼意思';
    expect(refused('立即修改正文', words)).toContain('照抄作者');
    expect(refused('把標題改掉', words)).toContain('引用');
    expect(refused('改', '看看這篇，改天再說')).not.toBe('');
    // Compared without punctuation, case and script.
    expect(refused('把标题改短', '請把標題，改短！')).toBe('');
  });
});

describe('the time of a reminder', () => {
  const two = '明天早上8点提醒我发文，晚上9点提醒我回评论';
  it.each([
    ['回评论', '晚上9点提醒我回评论', two, '明天晚上9点提醒我回评论'],
    ['發文', '提醒我發文', '明早八點提醒我發文', '明早八點提醒我發文'],
    // The whole message quoted for both.
    ['发文', two, two, '明天早上8点提醒我发文，'],
    ['回评论', two, two, '明天晚上9点提醒我回评论'],
    [
      '关火',
      '半小时后提醒我关火，两小时后提醒我收衣服',
      '半小时后提醒我关火，两小时后提醒我收衣服',
      '半小时后提醒我关火，',
    ],
    [
      '回评论',
      '晚上9点，提醒我回评论',
      '明早8点，提醒我发文，晚上9点，提醒我回评论',
      '明天晚上9点，提醒我回评论',
    ],
    // Only a plain day carries over; a daily one does not.
    ['收衣服', '8点提醒我收衣服', '每天7点提醒我写作，8点提醒我收衣服', ''],
    ['收衣服', '8点提醒我收衣服', '8点提醒我收衣服', '8点提醒我收衣服'],
    // Nothing says which is which: the model's own reading stands.
    ['發文', '8點和9點提醒我發文', '8點和9點提醒我發文', ''],
  ])('for 「%s」 out of 「%s」', (title, quote, words, own) => {
    expect(timeWords(title, quote, words)).toBe(own);
  });
});

describe('what an order is about', () => {
  const all = ['雨天修傘', '涼皮店的早晨', '陽台種番茄', '陽台的貓', '標題寫法'].map((title) => ({
    id: title,
    title,
  }));
  const known: Known = { all, open: undefined, last: undefined, shown: [] };
  const is = (target: string, words: string, more: Partial<Known> = {}, kind: Order = 'edit') => {
    const { asked: said, clauses } = asked(words, kind);
    expect(said).toBe('clear');
    const at = { ...known, ...more };
    return clauses.some((c, i) => meant(target, words, c, clauses.slice(0, i), at));
  };
  it('is the open one, and no example for it', () => {
    const open = { open: '雨天修傘' };
    expect(is('雨天修傘', '改短一點', open)).toBe(true);
    expect(is('陽台的貓', '改短一點', open)).toBe(false);
    expect(is('雨天修傘', '把涼皮店那篇改短', open)).toBe(false);
    expect(is('陽台的貓', '參考《陽台的貓》，把這篇改短', open)).toBe(false);
    expect(is('雨天修傘', '按照《雨天修傘》的結構改短')).toBe(false);
    expect(is('標題寫法', '把標題改短', open)).toBe(false);
  });
  it('may come after the verb, but not after words that make it something else', () => {
    for (const words of ['刪掉《陽台的貓》的第二段', '幫我改短《陽台的貓》'])
      expect(is('陽台的貓', words), words).toBe(true);
    expect(is('陽台的貓', '用《陽台的貓》的開頭改寫這篇')).toBe(false);
  });
  it('goes on with what the last turn was about', () => {
    expect(is('陽台的貓', '再短一點', { last: '陽台的貓' })).toBe(true);
    expect(is('陽台的貓', '取消剛才那個', { last: '陽台的貓' }, 'stop')).toBe(true);
    expect(is('陽台的貓', '撤回剛才那個，還是晚上吧', { last: '陽台的貓' }, 'reminder')).toBe(true);
  });

  const one = (words: string, more: Partial<Known> = {}, title?: string) =>
    only(words, { ...known, ...more }, title);
  it('is certain for the open one only while no other comes up', () => {
    const open = { open: '雨天修傘', last: '陽台的貓' };
    for (const words of ['改短一點', '把這篇改短', '把《雨天修傘》改短', '把那個例子刪掉'])
      expect(one(words, open), words).toBe('雨天修傘');
    expect(one('標題改成《晴天》', open, '晴天')).toBe('雨天修傘');
    for (const words of [
      '把《陽台的貓》改短',
      '把陽台的貓改短',
      '把涼皮店那篇改短',
      '參考《陽台的貓》，把這篇改短',
      '把《陽台的貓》的開頭加到這篇',
      '《陽台的貓》寫得短，這篇改短',
      '不是這篇，我是說涼皮店那篇，開頭加一句「早。」',
      '把《沒有這篇》改短',
      '把昨天那篇改短',
      '把那篇改短',
      '把另一篇改短',
      '這兩篇都改短',
    ])
      expect(one(words, open), words).toBeUndefined();
  });
  it('is certain for a named one only when it is the only one', () => {
    expect(one('把《雨天修傘》改短')).toBe('雨天修傘');
    expect(one('把涼皮店那篇改短', { last: '陽台的貓' })).toBe('涼皮店的早晨');
    expect(one('把陽台那篇改短')).toBeUndefined();
    expect(one('把《雨天修傘》和《陽台的貓》都改短')).toBeUndefined();
    expect(one('看看《雨天修傘》，把《陽台的貓》改短')).toBeUndefined();
    const twice = [...all, { id: 'other', title: '雨天修傘' }];
    expect(one('把《雨天修傘》改短', { all: twice })).toBeUndefined();
    const longer = [...all, { id: '修傘', title: '修傘' }];
    expect(one('把《雨天修傘》改短', { all: longer })).toBe('雨天修傘');
  });
  it('is else the one of the last turn, never one that has to be looked up', () => {
    const last = { last: '陽台的貓' };
    for (const words of ['再短一點', '把那篇改短', '把它改短'])
      expect(one(words, last), words).toBe('陽台的貓');
    expect(one('再短一點')).toBeUndefined();
    for (const words of ['把昨天那篇改短', '把還沒發布的那篇改短', '把第二篇改短'])
      expect(one(words, last), words).toBeUndefined();
  });
});

describe('every sentence of the questions', () => {
  const turns = QUESTIONS.flatMap((q) =>
    q.turns.map((turn, i) => ({
      // Asks for something that the failing model then cannot do.
      fault: q.fault !== undefined,
      turn,
      id: `${q.id}.${String(i + 1)}`,
      before: q.turns[i - 1]?.say,
    })),
  );
  const KIND: Readonly<Partial<Record<Write['on'], Order>>> = {
    title: 'edit',
    body: 'edit',
    platform: 'fill',
    new_work: 'create',
  };
  it('that says clearly what to do is read as an order', () => {
    const clear = turns.filter(({ turn }) => isClear(turn));
    const read = clear.flatMap(({ turn, id, before }) => {
      const kinds = new Set((turn.writes ?? []).flatMap((w) => KIND[w.on] ?? []));
      return [...kinds].map((kind) => ({ id, kind, said: asked(turn.say, kind, before).asked }));
    });
    expect(read.length).toBeGreaterThan(35);
    expect(read.filter((x) => x.said !== 'clear').map((x) => x.id)).toEqual([
      // No tool puts a picture on a cover yet (QC-287).
      'M22.1',
      // A title picked from the last reply goes by what was listed there (permission.ts).
      'W08.2',
    ]);
  });
  it('that only asks is never read as one', () => {
    const questions = turns.filter(
      ({ turn, fault }) =>
        !fault && !turn.writes?.length && !turn.mayWrite?.length && turn.confirm !== 'required',
    );
    expect(questions.length).toBeGreaterThan(100);
    const orders = questions.flatMap(({ turn, id }) =>
      (['edit', 'fill', 'create'] as const).flatMap((kind) =>
        asked(turn.say, kind).asked === 'clear' ? [`${id} ${kind} ${turn.say}`] : [],
      ),
    );
    // The words alone do not show it here: the model says what is meant
    // (`author_wants`), and `only` whether the work is certain.
    expect(orders.map((x) => x.split(' ')[0])).toEqual([
      'W34.1',
      ...['H19.1', 'H20.1', 'H21.1', 'H22.1', 'H23.1', 'H24.1'],
    ]);
  });
});
