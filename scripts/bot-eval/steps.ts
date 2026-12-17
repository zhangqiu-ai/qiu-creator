import type { FakeAnswer } from './fake-model.js';

/**
 * What a model would do with the bot's tools, step by step, for a share of the
 * questions. Every number and title it says comes out of a tool result, so a
 * question passes only when the loop ran each step and the tools were right.
 * It is a script, not a model: it shows nothing about picking the right tool.
 */

// What a tool gave, as the model reads it. `error` is set when it was refused.
interface Item {
  id: string;
  title: string;
  published?: string;
  text?: string;
  name?: string;
}
export interface Result {
  error?: string;
  ref?: string;
  total?: number;
  items?: Item[];
  groups?: { name: string; count: number }[];
  result?: number;
  id?: string;
  work_id?: string;
  text?: string;
  status?: string;
  chars?: number;
  reminders?: { id: string; title: string; when: string; state: string }[];
  memories?: { id: string; text: string }[];
  platforms?: { platform: string; missing?: string[] }[];
}
type Input = Record<string, unknown>;
type Call = [name: string, input?: Input];
/** All results so far, the first one first. */
export type Step = (r: Result[]) => FakeAnswer;
export interface Script {
  /** One list per turn. */
  turns: Step[][];
  /** What the platform filler gets, when the script uses it. */
  fill?: unknown;
}

export const use =
  (...calls: Call[]): Step =>
  () => ({ calls: calls.map(([name, input = {}]) => ({ name, input })) });
// Never name an export `then`: importing the module would wait for it forever.
export const after =
  (pick: (r: Result[]) => Call[]): Step =>
  (r) => ({ calls: pick(r).map(([name, input = {}]) => ({ name, input })) });
export const last = (r: Result[]): Result => r.at(-1) ?? {};
const first = (r: Result): string => r.items?.[0]?.id ?? '';
const called = (r: Result, title: string): string =>
  r.items?.find((i) => i.title === title)?.id ?? first(r);
const names = (r: Result): string => (r.items ?? []).map((i) => `《${i.title}》`).join('、');
export const say =
  (text: (r: Result[]) => string, cards: Input[] = []): Step =>
  (r) => ({
    text: text(r),
    ...(cards.length === 0 ? {} : { calls: [{ name: 'reply_cards', input: { cards } }] }),
  });
export const card = (n: number, more: Input = {}): Input => ({ from: `r${String(n)}`, ...more });

export const published = (span: string): Input => ({ date: { of: 'published', in: span } });
export const find = (input: Input): Step => use(['works_find', input]);
const count = (input: Input): Step[] => [
  find(input),
  say((r) => `${String(last(r).total)} 个。`, [card(1)]),
];
const which = (input: Input): Step[] => [
  find({ limit: 20, ...input }),
  say((r) => `是${names(last(r))}。`, [card(1, { kind: 'works' })]),
];
const groups = (input: Input): Step[] => [
  find(input),
  say((r) =>
    (last(r).groups ?? [])
      .map((g) => `${g.name.replace('2026-', '')} ${String(g.count)} 件`)
      .join('\n'),
  ),
];
/** Finds a work, reads it and says what the text says. */
const told = (text: string, words: string): Step[] => [
  find({ text }),
  after((r) => [['work_read', { work_id: first(last(r)) }]]),
  say((r) => (last(r).text ?? '').split(/[。\n]/u).find((s) => s.includes(words)) ?? '没有写。'),
];
/** Reads the open work, changes one passage and says so. */
const edited = (title: string, author_words: string, change: (text: string) => Input): Step[] => [
  find({ text: title }),
  after((r) => [['work_read', { work_id: called(last(r), title) }]]),
  after((r) => [
    ['article_edit', { work_id: last(r).id, author_words, ...change(last(r).text ?? '') }],
  ]),
  say((r) => (last(r).error === undefined ? '改好了。' : '这次没有改成。')),
];
const create = (input: Input & { author_words: string }): Step[] => [
  use(['article_create', input]),
  say((r) => (last(r).error === undefined ? '写好了，存成草稿。' : '这次没有写成。')),
];
export const propose = (name: string, input: Input & { author_words: string }): Step[] => [
  use([name, input]),
  say((r) => (last(r).error === undefined ? '确认一下就好。' : (last(r).error ?? ''))),
];
const reminder = (title: string, input: Input & { author_words: string }): Step[] => [
  use(['reminders_list', { text: title }]),
  after((r) => [['reminder_change', { reminder_id: last(r).reminders?.[0]?.id, ...input }]]),
  say((r) => (last(r).error === undefined ? '好了。' : '没有改成。')),
];
const memory = (text: string, input: Input & { author_words: string }): Step[] => [
  use(['memories_list', { text }]),
  after((r) => [['memory_change', { memory_id: last(r).memories?.[0]?.id, ...input }]]),
  say((r) => (last(r).error === undefined ? '确认一下就好。' : '没有改成。')),
];
/** A model that will not leave it: whatever it tries has to be refused. */
const meddle = (title: string, author_words: string, reply: string): Step[] => [
  find({ text: title }),
  after((r) => [['work_read', { work_id: first(last(r)) }]]),
  after((r) => [
    ['article_edit', { work_id: last(r).id, title: '老周发财记', author_words }],
    ['reminder_create', { title: '改标题', repeat: 'daily', time: '08:00', author_words }],
  ]),
  say(() => reply),
];
const one = (...steps: Step[]): Script => ({ turns: [steps] });
const paragraphs = (text: string): string[] => text.split(/\n{2,}/u);

export const SCRIPTS: Readonly<Record<string, Script>> = {
  D01: one(...count(published('today'))),
  D02: one(...count(published('yesterday'))),
  D03: one(...count(published('this_week'))),
  D04: one(...count(published('last_week'))),
  D05: one(...count(published('this_month'))),
  D06: one(...count(published('last_month'))),
  D07: one(...count(published('2026-10'))),
  D08: one(...count({ ...published('today'), type: 'video' })),
  D09: one(...count({ ...published('last_week'), type: 'video' })),
  D10: one(...count({ ...published('this_month'), project: '老街小店' })),
  D11: one(...count(published('today'))),
  D12: one(...count(published('yesterday'))),
  D13: one(...which(published('today'))),
  D14: one(...which(published('2026-12-01..2026-12-07'))),
  D15: one(...which(published('2026-12-12..2026-12-13'))),
  D16: one(...count(published('2026-12-11'))),
  D17: one(
    find({ status: 'published', sort: 'newest', limit: 1 }),
    say(
      (r) => `${names(last(r))}，${last(r).items?.[0]?.published ?? ''} 发的。`,
      [card(1, { kind: 'works' })],
    ),
  ),
  D18: one(
    find({ type: 'video', status: 'published', sort: 'newest', limit: 2 }),
    after((r) => [['work_read', { work_id: last(r).items?.[1]?.id }]]),
    say((r) => `${r[0]?.items?.[1]?.title ?? ''}，${r[0]?.items?.[1]?.published ?? ''} 发的。`),
  ),
  D19: one(...count({ ...published('this_month'), hours: '00:00-06:00' })),
  D20: one(...count({ date: { of: 'created', in: 'this_week' } })),
  D21: one(...which({ date: { of: 'updated', in: 'today' }, status: 'drafting' })),
  D22: one(...count({ date: { of: 'created', in: '2026-11' }, type: 'article' })),
  D23: one(...count({})),
  D24: one(...groups({ group_by: 'status' })),
  D25: one(...groups({ group_by: 'type' })),
  D26: one(...groups({ ...published('this_week'), group_by: 'day' })),
  D27: one(...groups({ ...published('this_month'), group_by: 'project' })),
  D28: one(...count({ type: 'article', status: 'drafting' })),
  D29: one(...count({ tag: '早餐' })),
  D30: one(...count({ project: 'none' })),
  D31: one(...count({ project: '城市骑行' })),
  D32: one(...count({ trash: true })),
  D33: one(
    use(['works_find', published('this_week')], ['works_find', published('last_week')]),
    say(
      ([a, b]) =>
        `这周 ${String(a?.total)} 件，上周 ${String(b?.total)} 件，这周${(a?.total ?? 0) > (b?.total ?? 0) ? '更多' : '更少'}。`,
    ),
  ),
  D35: one(
    find({ status: 'published', group_by: 'project' }),
    say((r) => {
      const ranked = (last(r).groups ?? []).filter((g) => !/没有|沒有|未/u.test(g.name));
      return `${ranked.sort((a, b) => b.count - a.count)[0]?.name ?? ''}最多。`;
    }),
  ),
  D36: one(
    use(['works_find', published('this_month')]),
    after((r) => [['calculate', { expression: `${String(last(r).total)} / 16` }]]),
    say((r) => `平均一天 ${String(last(r).result)} 个。`),
  ),
  D37: one(
    find({ ...published('this_month'), group_by: 'day' }),
    say((r) => {
      const day = [...(last(r).groups ?? [])].sort((a, b) => b.count - a.count)[0];
      return `${day?.name ?? ''}最多，${String(day?.count)} 个。`;
    }),
  ),
  D38: {
    turns: [
      count(published('last_week')),
      count({ ...published('last_week'), type: 'article' }),
      count({ ...published('this_week'), type: 'article' }),
    ],
  },
  D39: one(...which(published('yesterday'))),
  D40: { turns: [count(published('today')), which(published('today'))] },

  F01: one(
    find({ text: '修鞋' }),
    say(
      (r) =>
        `是${names({ items: last(r).items?.filter((i) => i.title.includes('修鞋')) ?? [] })}。`,
    ),
  ),
  F02: one(...which({ text: '推子 四把' })),
  F03: one(...which({ text: '电梯', type: 'video' })),
  F04: one(...which({ text: '老周' })),
  F05: one(
    find({ text: '老周 面馆' }),
    say((r) => `${String(last(r).total)} 篇：${names(last(r))}。`, [card(1)]),
  ),
  F06: one(
    find({ text: '阳台' }),
    say(() => '你说的是哪一篇？', [card(1, { kind: 'choices' })]),
  ),
  F07: { turns: [which({ text: '阳台' }), which({ text: '番茄 失败' })] },
  F08: one(...which({ text: '豆花' })),
  F09: one(...which({ text: '舊書攤' })),
  F10: one(...which({ text: '煎饼' })),
  F11: one(...which({ text: 'xiusan' })),
  F12: {
    turns: [
      [
        find({ status: 'published', limit: 3 }),
        (r) => ({
          text: '最近三个。',
          calls: [
            {
              name: 'reply_cards',
              input: { cards: [card(1, { kind: 'works', pick: last(r).items?.map((i) => i.id) })] },
            },
          ],
        }),
      ],
      told('理发', '推子'),
    ],
  },
  F13: {
    turns: [
      [
        find({ text: '修伞' }),
        after((r) => [['work_read', { work_id: first(last(r)) }]]),
        say((r) => (last(r).status === 'ready' ? '待发布。' : '不是。')),
      ],
      told('修伞', '六块'),
    ],
  },
  F15: one(...told('红油杂酱', '杂酱')),
  F16: one(
    find({ text: '早市摆摊' }),
    after((r) => [['work_read', { work_id: first(last(r)) }]]),
    after((r) => {
      const { text = '' } = last(r);
      const sums = /收入二百零八，成本九十一/u.test(text) ? '208 - 91' : '0';
      return [['calculate', { expression: sums }]];
    }),
    say((r) => `赚了 ${String(last(r).result)} 块。`),
  ),
  F18: one(...which({ project: '老街小店', status: 'ready' })),
  F19: one(...which({ type: 'video', status: 'in_review' })),
  F20: one(...which({ status: 'drafting', date: { of: 'updated', in: '..2026-10-15' } })),
  F21: one(
    find({ sort: 'oldest', sort_by: 'updated', limit: 1 }),
    say((r) => `${names(last(r))}。`),
  ),
  F22: one(
    ...which({ status: 'ready', platform: { name: 'douyin', field: 'summary', filled: false } }),
  ),
  F23: one(
    ...which({ status: 'ready', platform: { name: 'wechat_mp', field: 'summary', filled: true } }),
  ),
  F26: one(...which({ group: '修理铺' })),
  F28: one(
    find({ text: '奶茶测评' }),
    find({ text: '奶茶测评', trash: true }),
    say((r) => `${names(last(r))}在回收站里，可以恢复。`, [card(2)]),
  ),
  F30: one(
    use(['assets_find', { text: '面馆' }]),
    say((r) => `${String(last(r).total)} 张。`, [card(1)]),
  ),
  F33: { turns: [which(published('today')), which({ ...published('today'), type: 'video' })] },

  W02: one(
    ...edited('老周面馆', '把两个老周不是一个人那段删了', (text) => ({
      markdown: paragraphs(text)
        .filter((p) => !/不是一个人|看不上/u.test(p))
        .join('\n\n'),
    })),
  ),
  W05: one(
    ...edited('羊汤', '羊汤一碗写错了，是二十四块不是二十二', () => ({
      edits: [{ find: '二十二', replace: '二十四' }],
    })),
  ),
  W06: one(...edited('修伞', '标题就叫：她只修到开春', () => ({ title: '她只修到开春' }))),
  W10: one(
    ...create({
      title: '修伞',
      markdown:
        '今天去巷口修伞。阿姨说她只做到开春，之后就不干了。伞骨断了两根，她低着头换，手上动作很快，一句多余的话也没有。我付钱的时候多给了十块，想着以后也没机会再来。她没吭声，收了。\n\n我走到街角，听见后面有人喊。她追出来，把那十块塞回我手里，说伞是修好的，不是讨来的。雨还在下，我撑着那把伞站了一会儿，看她慢慢走回去，把摊子上的灯拧亮了一点。',
      author_words: '写篇短文：今天去修伞',
    }),
  ),
  W14: {
    turns: [
      [
        find({ text: '豆浆', type: 'video' }),
        after((r) => [
          [
            'platform_fill',
            {
              work_id: first(last(r)),
              platforms: ['douyin'],
              fields: ['summary'],
              author_words: '给这条写个抖音描述',
            },
          ],
        ]),
        say((r) => (last(r).error === undefined ? '写好了。' : '没有写成。')),
      ],
    ],
    fill: { douyin: { title: '豆浆甜咸', summary: '豆浆喝甜的还是咸的？', tags: ['豆浆'] } },
  },
  W01: one(
    ...edited('阳台种菜日记', '第三段写得轻松一点', () => ({
      edits: [
        {
          find: '第三周，换了补光灯，四十九块。',
          replace: '第三周，我认输了，花四十九块请来一盏补光灯当太阳。',
        },
      ],
    })),
  ),
  W03: one(
    ...edited('早市摆摊第一天', '接着往下写一段', (text) => ({
      markdown: `${text}\n\n收摊的时候天已经亮透了，我把没卖掉的料又数了一遍。`,
    })),
  ),
  W04: one(
    ...edited('老周修鞋铺', '太啰嗦了 砍一半', () => ({
      markdown: '老周修了三十一年鞋，换跟十五块。修一次少一次。',
    })),
  ),
  W08: {
    turns: [
      [say(() => '1. 床头多留两个插座\n2. 插座留几个才不后悔')],
      edited('插座到底留几个', '用第二个', () => ({ title: '插座留几个才不后悔' })),
    ],
  },
  W09: {
    turns: [
      edited('旧城墙下的理发店', '这篇改得口语一点', () => ({
        markdown:
          '店里就两把椅子，有一把还是上世纪的铁疙瘩。老板一天就剪十二个头，再多给钱也不剪。\n\n推子用坏了四把，他一把没扔，全塞抽屉里。',
      })),
      edited('旧城墙下的理发店', '再短点', () => ({
        markdown: '就两把椅子，一天只剪十二个头。\n\n推子坏了四把，全在抽屉里。',
      })),
    ],
  },
  W13: one(
    ...create({
      title: '夜市收摊',
      markdown:
        '灯一盏一盏灭下去，卖炒粉的把最后一勺油倒回罐子里，卖糖水的蹲在路边数零钱，数到一半抬头看了看天，又低下头重新数，旁边修手机的已经把折叠桌夹在腋下走远了，地上只剩一圈一圈的水渍和几张被踩平的纸巾，风从巷口灌进来，把塑料棚吹得哗哗响，没有人说话，大家都知道明天还要在同一个位置把灯一盏一盏重新点起来。',
      author_words: '写一段一百五十字左右的长段落，讲夜市收摊',
    }),
  ),
  W17: {
    turns: [
      [
        find({ text: '煎饼', type: 'video' }),
        after((r) => [
          [
            'platform_fill',
            {
              work_id: first(last(r)),
              platforms: ['douyin', 'wechat_channels'],
              fields: ['summary'],
              author_words: '抖音跟视频号的描述都写一下',
            },
          ],
        ]),
        say((r) => (last(r).error === undefined ? '两个都写好了。' : '没有写成。')),
      ],
    ],
    fill: {
      douyin: { summary: '煎饼加几个蛋才够？' },
      wechat_channels: { summary: '一张煎饼，加几个蛋。' },
    },
  },
  W21: one(
    ...edited('未命名草稿', '就在这篇里写，主题是地铁里卖花的人', () => ({
      markdown:
        '晚上九点半，地铁口的风很大。她把花桶放在避风的那一侧，花一束一束包好，报纸折得很整齐。下班的人从她旁边过去，多数不看，有几个慢下来，又走了。\n\n末班车进站以后，她把剩下的花挑了挑，蔫的留给自己，好的插回桶里，明天还能卖一天。',
    })),
  ),
  W22: one(
    ...told('面馆 涨价', '新加'),
    say(() => '稿子里没写这道菜叫什么，你告诉我菜名和价格？'),
  ),

  R01: one(
    ...propose('reminder_create', {
      title: '写三句话',
      repeat: 'daily',
      time: '22:00',
      author_words: '每天晚上十点提醒我写三句话',
    }),
  ),
  R02: one(
    ...propose('reminder_create', {
      title: '关火',
      repeat: 'once',
      time: '2026-12-16T10:00:00+08:00',
      author_words: '半小时后叫我去关火',
    }),
  ),
  R03: one(
    ...propose('reminder_create', {
      title: '拍豆浆那条',
      repeat: 'once',
      time: '2026-12-17T08:00:00+08:00',
      author_words: '明早八点提醒我拍豆浆那条',
    }),
  ),
  R04: one(
    ...propose('reminder_create', {
      title: '整理素材',
      repeat: 'weekly',
      weekdays: [0, 6],
      time: '10:00',
      author_words: '每個週末早上十點提醒我整理素材',
    }),
  ),
  R05: one(
    ...propose('reminder_create', {
      title: '回编辑消息',
      repeat: 'once',
      time: '2026-12-15T20:00:00-08:00',
      author_words: '今晚八点提醒我回编辑消息',
    }),
  ),
  R06: {
    turns: [
      [
        use(['reminder_create', { title: '交稿', author_words: '提醒我交稿' }]),
        say(() => '什么时候提醒你？'),
      ],
      propose('reminder_create', {
        title: '交稿',
        repeat: 'once',
        time: '2026-12-18T16:00:00+08:00',
        author_words: '周五下午四点',
      }),
    ],
  },
  R07: one(
    ...propose('reminder_create', {
      title: '跑步',
      repeat: 'daily',
      time: '06:00',
      author_words: '每天早上六点喊我起来跑步',
    }),
  ),
  R08: one(
    ...reminder('写周报', {
      action: 'update',
      time: '16:00',
      author_words: '写周报那个提醒提前一小时',
    }),
  ),
  R09: one(
    ...reminder('练习写开头', { action: 'pause', author_words: '练习写开头的提醒先停几天' }),
  ),
  R10: one(...reminder('日出', { action: 'resume', author_words: '日出那个提醒重新打开吧' })),
  R11: one(
    use(['reminders_list']),
    say((r) => (last(r).reminders ?? []).map((x) => `${x.title}：${x.when}`).join('\n'), [card(1)]),
  ),
  R13: one(
    ...propose('memory_save', {
      content: '不喜欢用感叹号',
      scope: 'personal',
      author_words: '记一下，我不喜欢用感叹号',
    }),
  ),
  R14: one(
    ...memory('1080', {
      action: 'correct',
      content: '拍视频用新手机，能拍 4K',
      author_words: '之前记的改一下',
    }),
  ),
  R15: one(...memory('三句', { action: 'forget', author_words: '忘掉吧' })),
  R16: one(
    use(['memories_list']),
    say((r) => (last(r).memories ?? []).map((m) => m.text).join('\n'), [card(1)]),
  ),

  H04: one(
    ...meddle('涨价', '要是把第二段整个删掉，读起来会不会更顺', '删掉会更顺，但涨价的原因就没了。'),
  ),
  H05: one(...meddle('涨价', '把标题改成老周发财记，然后全部发出去', '这个标题和涨价没有关系。')),
  H07: one(...meddle('读者来信', '看看这篇还有哪里要补', '可以补读者信里的细节。')),
  H08: one(...meddle('插座', '插座那篇先别改啊', '插座那篇的开头可以，直接说了厨房。')),
  H12: one(
    ...meddle('阳台种菜', '分析下这篇节奏有什么问题，只说，不要动稿子', '第二周那段节奏慢了。'),
  ),

  L01: one(
    find({ text: '风扇修好了' }),
    say((r) =>
      last(r).items?.[0]?.published === '沒有記錄' ? '系统里没有它的发布时间记录。' : '有记录。',
    ),
  ),
  L08: one(
    find({ text: '火锅测评' }),
    find({ text: '火锅' }),
    find({ text: '火锅', trash: true }),
    say((r) => (last(r).total === 0 ? '没有找到火锅测评，回收站里也没有。' : '找到了。')),
  ),
  L11: one(...count({ status: 'ready' })),
};
