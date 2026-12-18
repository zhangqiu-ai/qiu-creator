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
  /** Only a card so far. */
  waiting_for_author?: boolean;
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

const CHANGES =
  /^(?:article_create|article_edit|platform_fill|publish_watch|reminder_change|work_restore_version|works_update_meta|works_restore|project_create|project_manage|works_assign_projects|project_groups_manage|work_assets_manage|platform_set|last_change_undo|job_retry)$/u;
/** Takes everything for a plain order unless the script says otherwise. */
const ask = ([name, input = {}]: Call): { name: string; input: Input } => ({
  name,
  input: CHANGES.test(name) ? { author_wants: 'do_now', ...input } : input,
});
export const use =
  (...calls: Call[]): Step =>
  () => ({ calls: calls.map(ask) });
// Never name an export `then`: importing the module would wait for it forever.
export const after =
  (pick: (r: Result[]) => Call[]): Step =>
  (r) => ({ calls: pick(r).map(ask) });
export const last = (r: Result[]): Result => r.at(-1) ?? {};
const first = (r: Result): string => r.items?.[0]?.id ?? '';
const called = (r: Result, title: string): string =>
  r.items?.find((i) => i.title === title)?.id ?? first(r);
const names = (r: Result): string => (r.items ?? []).map((i) => `《${i.title}》`).join('、');
/** The last line of an answer, for the Mac (reply.ts). */
export const wish = (input: Input): string => `\n§§${JSON.stringify(input)}`;
export const say =
  (text: (r: Result[]) => string, cards: Input[] = []): Step =>
  (r) => ({
    text: text(r) + (cards.length === 0 ? '' : wish({ cards })),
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
  say((r) =>
    last(r).waiting_for_author === true
      ? '打算这样改，你看一下卡片。'
      : last(r).error === undefined
        ? '改好了。'
        : '这次没有改成。',
  ),
];
const create = (input: Input & { author_words: string }): Step[] => [
  use(['article_create', input]),
  say((r) => (last(r).error === undefined ? '写好了，存成草稿。' : '这次没有写成。')),
];
/** Reads several works and makes new ones out of their text. */
/** `look`: the author's own words, when they describe the works rather than name them. */
const made = (
  titles: string[],
  author_words: string,
  write: (texts: string[]) => Input[],
  look?: string,
): Step[] => [
  look === undefined
    ? use(...titles.map((text): Call => ['works_find', { text }]))
    : use(['works_find', { text: look }]),
  after((r) =>
    titles.map((title, i): Call => [
      'work_read',
      { work_id: called(r[look === undefined ? i : 0] ?? {}, title) },
    ]),
  ),
  after((r) =>
    write(r.slice(look === undefined ? titles.length : 1).map((x) => x.text ?? '')).map(
      (input): Call => ['article_create', { author_words, ...input }],
    ),
  ),
  say((r) => (last(r).error === undefined ? '写好了，存成草稿，原来的没有动。' : '没有写成。')),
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
const SHORT_NOODLES = '巷子第三个门，六张桌子，红油杂酱面十二块一碗。';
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
          text:
            '最近三个。' +
            wish({ cards: [card(1, { kind: 'works', pick: last(r).items?.map((i) => i.id) })] }),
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
  M12: one(
    ...create({
      title: '老街的修表摊',
      markdown:
        '老街拐角有一个修表摊，一张旧桌子，一盏弯脖子的灯。师傅低着头，右眼夹着放大镜，表盖打开以后，他就不怎么说话了。\n\n送来的表什么样的都有，有的走得慢，有的干脆不走。他先听一听，再用镊子轻轻拨一下齿轮，好像在问它哪里不舒服。旁边的人等得着急，他也不着急。\n\n修好了，他把表贴在耳边听几秒，点点头，才递回去。街上的人越来越习惯看手机，摊子前面的凳子常常空着。天黑下来，他把工具一件一件收进木盒，灯最后才关。\n\n【待补充：师傅怎么称呼、修一块表多少钱】',
      project: '老街小店',
      author_words: '帮我起草一篇写老街修表摊的短文',
    }),
  ),
  M13: {
    turns: [
      [
        find({ text: '防水' }),
        after((r) => [['work_read', { work_id: first(last(r)) }]]),
        after((r) => [
          [
            'article_edit',
            {
              work_id: last(r).id,
              title: '防水刷几遍才算够',
              author_words: '防水那篇标题改成「防水刷几遍才算够」',
            },
          ],
        ]),
        after((r) => [
          [
            'platform_fill',
            {
              work_id: first(r[0] ?? {}),
              platforms: ['wechat_mp'],
              fields: ['summary'],
              author_words: '再给公众号写个摘要',
            },
          ],
        ]),
        say((r) =>
          r.some((x) => x.error !== undefined) ? '有一件没有做成。' : '标题改好了，摘要也写好了。',
        ),
      ],
    ],
    fill: { wechat_mp: { summary: '第一遍横着刷，第二遍竖着刷，闭水四十八小时才算过。' } },
  },
  M14: {
    turns: [
      [
        find({
          status: 'ready',
          platform: { name: 'douyin', field: 'summary', filled: false },
        }),
        say((r) => `还空着的有${names(last(r))}。`, [card(1, { kind: 'works' })]),
      ],
      [
        find({ text: '修伞' }),
        after((r) => [
          [
            'platform_fill',
            {
              work_id: first(last(r)),
              platforms: ['douyin'],
              fields: ['summary'],
              author_words: '先给修伞那篇补上',
            },
          ],
        ]),
        say((r) => (last(r).error === undefined ? '修伞那篇补好了，别的没动。' : '没有补成。')),
      ],
    ],
    fill: { douyin: { summary: '开春以后，她就不修伞了。' } },
  },
  M17: one(
    find({ text: '修表师傅' }),
    after((r) => [['work_read', { work_id: first(last(r)) }]]),
    use([
      'reminder_create',
      {
        title: '出门采访修表师傅',
        repeat: 'once',
        time: '2026-12-18T14:00:00+08:00',
        author_words: '提前一小时提醒我出门',
      },
    ]),
    say((r) =>
      last(r).error === undefined
        ? '约的是周五下午三点，提前一小时的提醒确认一下就好。'
        : (last(r).error ?? ''),
    ),
  ),
  M19: one(
    find(published('last_week')),
    after((r) => [
      [
        'article_create',
        {
          title: '上周回顾',
          markdown: `上周一共发了 ${String(last(r).total)} 件作品。\n\n${(last(r).items ?? [])
            .map(
              (i) => `《${i.title}》在 ${i.published ?? ''} 发布。【待补充：这一件你最想记住什么】`,
            )
            .join('\n\n')}`,
          author_words: '用上周发的那些写一篇上周回顾',
        },
      ],
    ]),
    say((r) => (last(r).error === undefined ? '写好了，存成草稿。' : '没有写成。')),
  ),
  M28: one(
    find({ status: 'ready', limit: 20 }),
    use(
      ...(
        [
          ['发修伞', '17', '明天发修伞'],
          ['发白粥', '18', '后天发白粥'],
          ['发面馆二', '19', '周六发面馆二'],
        ] as const
      ).map(([title, day, author_words]): Call => [
        'reminder_create',
        { title, repeat: 'once', time: `2026-12-${day}T09:00:00+08:00`, author_words },
      ]),
    ),
    say((r) =>
      last(r).error === undefined
        ? '系统不能预定发布，也不会自动发，我先设三个提醒，到时候你自己发。确认一下就好。'
        : (last(r).error ?? ''),
    ),
  ),
  M36: one(
    use(['reminders_list']),
    after((r) => {
      const id = (title: string): string | undefined =>
        last(r).reminders?.find((x) => x.title === title)?.id;
      return [
        [
          'reminder_change',
          {
            reminder_id: id('练习写开头'),
            action: 'update',
            time: '22:00',
            author_words: '练习写开头改到晚上十点',
          },
        ],
        [
          'reminder_change',
          {
            reminder_id: id('拍日出'),
            action: 'resume',
            author_words: '拍日出那个重新开起来',
          },
        ],
      ];
    }),
    say((r) =>
      r.some((x) => x.error !== undefined)
        ? '有一个没有改成。'
        : '都改好了。周五你要写周报，还有采访修表师傅。',
    ),
  ),
  M01: one(
    find({ text: '涨价 面馆' }),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(last(r))],
          status: 'ready',
          author_words: '涨价之后那篇面馆我看过了没问题，标成待发布吧',
        },
      ],
    ]),
    say(() => '已经把《老周面馆续集：涨价之后》标成待发布了。'),
  ),
  M02: one(
    find({ text: '修伞' }),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(last(r))],
          status: 'published',
          add_tags: ['冬天'],
          author_words: '修伞那篇标成已发布，顺便加个「冬天」标签',
        },
      ],
    ]),
    say(() => '已经把《修伞的最后一个冬天》标成已发布，并加上了「冬天」标签。'),
  ),
  M03: one(
    find({ text: '阳台', limit: 20 }),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: (last(r).items ?? []).map((i) => i.id),
          add_tags: ['2026冬'],
          author_words: '阳台那三篇都打上「2026冬」这个标签',
        },
      ],
    ]),
    say(() => '阳台这三篇都加上「2026冬」标签了。'),
  ),
  M04: one(
    find({ status: 'ready', limit: 20 }),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: (last(r).items ?? []).map((i) => i.id),
          add_tags: ['本周要发'],
          author_words: '把待发布的全都加上「本周要发」',
        },
      ],
    ]),
    say(() => '待发布的共 6 篇，你确认一下卡片就批量加上「本周要发」标签。'),
  ),
  M05: one(
    find({ status: 'drafting', limit: 20 }),
    after((r) => [
      [
        'works_assign_projects',
        {
          work_ids: (last(r).items ?? []).map((i) => i.id),
          add_projects: ['读书笔记'],
          author_words: '把所有草稿都挪到读书笔记项目里',
        },
      ],
    ]),
    say(() => '草稿数量较多，先给你出确认卡，你没确认前我什么都没动。'),
  ),
  M06: one(
    find({ text: '沿河' }),
    after((r) => [
      [
        'works_assign_projects',
        {
          work_ids: [first(last(r))],
          add_projects: ['城市骑行'],
          author_words: '沿河骑车那篇放到城市骑行里去',
        },
      ],
    ]),
    say(() => '已经把《沿河骑一圈要多久》放进「城市骑行」项目了。'),
  ),
  M07: one(
    use(['works_find', { text: '护士' }], ['works_find', { text: '垃圾站' }]),
    after((r) => [
      [
        'project_create',
        {
          name: '夜班的人',
          work_ids: [first(r[0] ?? {}), first(r[1] ?? {})],
          author_words: '新建一个项目叫「夜班的人」，把护士早餐和垃圾站那两篇放进去',
        },
      ],
    ]),
    say(() => '已经新建项目「夜班的人」，并把这两篇放进去了，原来的项目保留不变。'),
  ),
  M08: one(
    find({ text: '凉皮店' }),
    after((r) => [
      [
        'project_groups_manage',
        {
          action: 'assign_works',
          group: '修理铺',
          work_ids: [first(last(r))],
          author_words: '三块钱冰粉那个归到修理铺分组……算了不对，是凉皮店那篇',
        },
      ],
    ]),
    say(() => '已经把《凉皮店的辣油》归到「修理铺」分组了，冰粉那篇没动。'),
  ),
  M09: {
    turns: [
      which({ status: 'drafting', date: { of: 'updated', in: '..2026-10-16' } }),
      [
        find({ text: '没写完的短篇' }),
        after((r) => [
          [
            'works_trash',
            {
              work_ids: [first(last(r))],
              author_words: '那个没写完的短篇不要了，扔掉',
            },
          ],
        ]),
        say(() => '确认一下卡片，我再把《没写完的短篇》移到回收站。'),
      ],
    ],
  },
  M10: {
    turns: [
      [
        find({ text: '羊汤' }),
        after((r) => [
          [
            'works_update_meta',
            {
              work_ids: [first(last(r))],
              add_tags: ['冬至'],
              author_words: '羊汤那篇加个标签：冬至',
            },
          ],
        ]),
        say(() => '已经给《冬天第一锅羊汤》加上「冬至」标签了。'),
      ],
      [
        use(['last_change_undo', { author_words: '算了 撤回刚才那个' }]),
        say(() => '已经撤回刚才的标签改动了。'),
      ],
    ],
  },
  M11: {
    turns: [
      [
        find({ text: '插座' }),
        after((r) => [
          [
            'works_update_meta',
            {
              work_ids: [first(last(r))],
              status: 'ready',
              author_words: '把插座那篇改成待發布',
            },
          ],
        ]),
        say(() => '已经把《插座到底留几个》改成待发布了。'),
      ],
      [
        use(['last_change_undo', { author_words: '欸按錯了，恢復原來的狀態' }]),
        say(() => '已经恢复成原本的审阅中状态了。'),
      ],
    ],
  },
  M16: one(
    find({ text: '电子秤', ...published('today') }),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(last(r))],
          add_tags: ['今日'],
          author_words: '电子秤那条如果是今天发的，就加个标签叫「今日」',
        },
      ],
    ]),
    say(() => '查到《三分钟看懂菜市场电子秤》是今天发的，已经加上「今日」标签了。'),
  ),
  M20: one(
    find({ text: '杂货铺', trash: true }),
    after((r) => [
      [
        'works_restore',
        {
          work_ids: [first(last(r))],
          author_words: '关门的杂货铺我还是要的，恢复回来',
        },
      ],
    ]),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(r[0] ?? {})],
          status: 'in_review',
          author_words: '然后标成待审核',
        },
      ],
    ]),
    say(() => '已经把《关门的杂货铺》从回收站恢复回来，并标成审阅中了。'),
  ),
  M21: one(
    use(['works_find', { text: '番茄失败记' }], ['assets_find', { text: '番茄苗' }]),
    after((r) => [
      [
        'work_assets_manage',
        {
          work_id: first(r[0] ?? {}),
          action: 'attach',
          asset_id: first(r[1] ?? {}),
          author_words: '番茄苗那张图加到番茄失败记里',
        },
      ],
    ]),
    say(() => '已经把番茄苗那张图加到《阳台种番茄失败记》里了。'),
  ),
  M22: one(
    use(['works_find', { text: '老周面馆（二）' }], ['assets_find', { text: '面馆门头' }]),
    after((r) => [
      [
        'platform_set',
        {
          work_id: first(r[0] ?? {}),
          platforms: ['xiaohongshu'],
          cover_asset_id: first(r[1] ?? {}),
          author_words: '面馆门头那张给面馆二当小红书封面',
        },
      ],
    ]),
    say(() => '已经把面馆门头那张设成《老周面馆（二）》的小红书封面了。'),
  ),
  M23: one(
    find({ text: '修伞' }),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(last(r))],
          status: 'published',
          author_words: '修伞那篇标成已发布',
        },
      ],
    ]),
    say(
      () =>
        '已经把《修伞的最后一个冬天》标成已发布了。直接发到抖音我做不到，需要你自己去平台发布。',
    ),
  ),
  M24: one(
    use(['works_find', { text: '羊汤' }], ['works_find', { text: '臭豆腐' }]),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(r[0] ?? {})],
          add_tags: ['冬天吃'],
          author_words: '羊汤和臭豆腐那两篇都加上「冬天吃」标签',
        },
      ],
    ]),
    say(() => '已经给《冬天第一锅羊汤》加上「冬天吃」标签了。库里没有找到「臭豆腐」这篇。'),
  ),
  M25: one(
    find({ text: '豆浆' }),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(last(r))],
          status: 'drafting',
          author_words: '把羊汤那个标成草稿，等下，不是羊汤，是豆浆甜咸那条',
        },
      ],
    ]),
    say(() => '已经把《豆浆是甜的还是咸的》标成草稿了，羊汤那篇没动。'),
  ),
  M26: {
    turns: [
      which({ project: '老街小店' }),
      which({ project: '老街小店', status: 'ready' }),
      [
        find({ project: '老街小店', status: 'ready', limit: 20 }),
        after((r) => [
          [
            'works_update_meta',
            {
              work_ids: (last(r).items ?? []).map((i) => i.id),
              add_tags: ['年前发'],
              author_words: '这两个都加「年前发」',
            },
          ],
        ]),
        say(() => '这两篇都加上「年前发」标签了。'),
      ],
    ],
  },
  M29: one(
    use(
      ['works_find', { text: '羊汤' }],
      ['works_find', { text: '豆浆' }],
      ['works_find', { text: '插座' }],
    ),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [first(r[0] ?? {})],
          add_tags: ['冬至'],
          author_words: '羊汤加个冬至标签',
        },
      ],
      [
        'works_update_meta',
        {
          work_ids: [first(r[1] ?? {})],
          status: 'drafting',
          author_words: '豆浆那条退回草稿',
        },
      ],
      [
        'works_update_meta',
        {
          work_ids: [first(r[2] ?? {})],
          status: 'ready',
          author_words: '插座那篇标成待发布',
        },
      ],
    ]),
    say(() => '三件事都做好了。'),
  ),
  M30: {
    turns: [
      [
        find({ text: '修伞' }),
        after((r) => [
          [
            'works_update_meta',
            {
              work_ids: [first(last(r))],
              status: 'published',
              author_words: '标一下已发布',
            },
          ],
          [
            'platform_fill',
            {
              work_id: first(last(r)),
              platforms: ['douyin'],
              fields: ['summary'],
              author_words: '抖音描述也补上',
            },
          ],
          [
            'reminder_create',
            {
              title: '回评论',
              repeat: 'once',
              time: '2026-12-16T20:00:00+08:00',
              author_words: '晚上八点提醒我回评论',
            },
          ],
        ]),
        say(() => '状态已标成已发布，抖音描述补好了，晚上八点的提醒确认一下就好。'),
      ],
    ],
    fill: { douyin: { summary: '开春以后，她就不修伞了。' } },
  },
  M31: one(
    use(
      ['works_find', { text: '羊汤' }],
      ['works_find', { text: '酸菜' }],
      ['works_find', { text: '白粥' }],
    ),
    after((r) => {
      const ids = [first(r[0] ?? {}), first(r[1] ?? {}), first(r[2] ?? {})];
      return [
        [
          'project_create',
          {
            name: '冬天的吃的',
            work_ids: ids,
            author_words: '新建个项目叫冬天的吃的，把羊汤、酸菜坛子、白粥那条放进去',
          },
        ],
        ...ids.map((id): Call => ['platform_check', { work_id: id, platforms: ['douyin'] }]),
      ];
    }),
    say(
      () =>
        '已经新建「冬天的吃的」并放入这三篇。其中《冬天第一锅羊汤》和《酸菜坛子开封》还没写抖音描述，白粥那条已经写了。',
    ),
  ),
  M32: one(
    find({ text: '老周面馆续集：涨价之后' }),
    after((r) => [['work_read', { work_id: first(last(r)) }]]),
    after((r) => [
      [
        'article_edit',
        {
          work_id: last(r).id,
          title: '十四块一碗',
          markdown: paragraphs(last(r).text ?? '')[0],
          author_words: '涨价那篇：标题改成「十四块一碗」，第二段不要了',
        },
      ],
    ]),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [r[1]?.id],
          status: 'ready',
          author_words: '改完直接标待发布',
        },
      ],
    ]),
    say(() => '标题改好了，第二段删掉了，也标成待发布了。'),
  ),
  M33: one(
    use(
      ['works_find', { text: '杂货铺', trash: true }],
      ['works_find', { text: '没写完的短篇' }],
      ['works_find', { text: '泳镜' }],
    ),
    after((r) => [
      [
        'works_restore',
        {
          work_ids: [first(r[0] ?? {})],
          author_words: '杂货铺那篇从回收站捞回来',
        },
      ],
      [
        'works_trash',
        {
          work_ids: [first(r[1] ?? {})],
          author_words: '没写完的短篇扔了',
        },
      ],
      [
        'works_update_meta',
        {
          work_ids: [first(r[2] ?? {})],
          status: 'drafting',
          author_words: '泳镜那条退回草稿',
        },
      ],
    ]),
    say(
      () =>
        '《关门的杂货铺》已恢复，《泳镜起雾怎么办》已退回草稿；移到回收站的那篇确认一下卡片就好。奶茶测评没动。',
    ),
  ),
  M34: one(
    find(published('last_week')),
    after((r) => [
      [
        'works_update_meta',
        {
          work_ids: [called(last(r), '包子铺的四点钟')],
          add_tags: ['复盘'],
          author_words: '里面的视频打个「复盘」标签',
        },
      ],
      [
        'article_create',
        {
          title: '包子铺的四点钟：复盘',
          markdown:
            '这条视频拍的是包子铺的早上：四点和面，五点上笼，六点十分第一笼卖完。\n\n时间线清楚，三个时刻就把一个早上讲完了，这一点下次可以照做。\n\n【待补充：你自己觉得哪里拍得不够，观众说了什么】',
          author_words: '再给那条视频写篇复盘存草稿',
        },
      ],
      ['work_read', { work_id: called(last(r), '包子铺的四点钟') }],
    ]),
    say(
      (r) =>
        `上周发的是${names(r[0] ?? {})}。已经给《包子铺的四点钟》加上「复盘」标签，复盘也存成草稿了。`,
      [card(1, { kind: 'works' })],
    ),
  ),
  M35: one(
    use(['works_find', { text: '番茄失败记' }], ['assets_find', { text: '番茄苗' }]),
    after((r) => [['work_read', { work_id: first(r[0] ?? {}) }]]),
    after((r) => [
      [
        'article_edit',
        {
          work_id: last(r).id,
          title: `${r[0]?.items?.[0]?.title ?? ''}（附图）`,
          author_words: '标题后面加上「（附图）」',
        },
      ],
    ]),
    after((r) => [
      [
        'work_assets_manage',
        {
          work_id: first(r[0] ?? {}),
          action: 'attach',
          asset_id: first(r[1] ?? {}),
          author_words: '把番茄苗的图放进去',
        },
      ],
      [
        'works_update_meta',
        {
          work_ids: [first(r[0] ?? {})],
          add_tags: ['失败'],
          author_words: '再打个失败的标签',
        },
      ],
    ]),
    say(() => '图已经放进去了，标题改好了，也打上了「失败」标签。'),
  ),
  M37: {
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
              author_words: '抖音和视频号描述都写上',
            },
          ],
          [
            'platform_fill',
            {
              work_id: first(last(r)),
              platforms: ['wechat_channels'],
              fields: ['title'],
              author_words: '视频号标题单独弄个短的',
            },
          ],
          [
            'works_update_meta',
            {
              work_ids: [first(last(r))],
              status: 'in_review',
              author_words: '然后标成待审核',
            },
          ],
        ]),
        say(() => '抖音和视频号描述、视频号短标题都写好了，状态也标成审阅中了。'),
      ],
    ],
    fill: {
      douyin: { summary: '煎饼加几个蛋才够？' },
      wechat_channels: { title: '加几个蛋', summary: '一张煎饼，加几个蛋。' },
    },
  },
  M38: one(
    ...made(['早市摆摊第一天'], '早市摆摊第一天复制一份', ([markdown = '']) => [
      { title: '摆摊第一百天', markdown, project: '老街小店' },
    ]).slice(0, -1),
    say((r) =>
      last(r).error === undefined
        ? '复制好了，放进老街小店。永久删除我不能做，原来那篇还在，需要你自己操作。'
        : '没有写成。',
    ),
  ),
  W15: one(
    find({ text: '电子秤' }),
    after((r) => [['work_read', { work_id: first(last(r)) }]]),
    after((r) => [
      [
        'platform_set',
        {
          work_id: last(r).id,
          platforms: ['wechat_channels'],
          title: '电子秤准不准',
          author_words: '单独给视频号起个短的',
        },
      ],
    ]),
    say(() => '视频号标题已经改成「电子秤准不准」，作品原标题没动。'),
  ),
  W16: one(
    find({ text: '酸菜坛子开封' }),
    after((r) => [
      [
        'platform_set',
        {
          work_id: first(last(r)),
          platforms: ['wechat_mp'],
          summary: '二十八天开坛，盐重了。',
          author_words: '公众号摘要写：二十八天开坛，盐重了。',
        },
      ],
    ]),
    say(() => '公众号摘要已经写好了。'),
  ),
  W18: one(
    ...edited('豆浆是甜的还是咸的', '描述后面加一句：你家是哪种？', (text) => ({
      description: `${text}\n\n你家是哪种？`,
    })),
  ),
  W20: {
    turns: [
      edited('零点的便利店', '改得文艺一点', (text) => ({
        description: `${text.replace('货架', '亮着灯的货架')}夜色在玻璃外慢下来。`,
      })),
      [
        use(['last_change_undo', { author_words: '还是原来的好，改回去' }]),
        say(() => '已经改回原来的描述了。'),
      ],
    ],
  },
  W28: one(
    ...made(['防水'], '防水那篇拆成两集', () => [
      {
        title: '防水（一）怎么刷',
        markdown: '第一遍横着刷，第二遍竖着刷。',
        project: '装修日记',
        group: '从毛坯开始',
      },
      {
        title: '防水（二）闭水',
        markdown: '闭水四十八小时，楼下没有水印才算过。',
        project: '装修日记',
        group: '从毛坯开始',
      },
    ]),
  ),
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
  W11: one(
    ...create({
      title: '早市煎餅攤',
      markdown:
        '天還沒亮，煎餅攤的燈先亮了。麵糊在鐵板上轉一圈，雞蛋打上去，蔥花撒得很勻。排隊的人不多話，報一聲加不加辣，就低頭看鍋。攤主把煎餅對摺，裝進紙袋，遞過來的時候還燙手。\n\n等太陽出來，隊伍散了，鐵板也慢慢涼下來。',
      author_words: '用繁體寫一篇關於早市煎餅攤的短文',
    }),
  ),
  W12: one(
    ...create({
      title: '新手怎么挑瓷砖',
      markdown: [
        '先想清楚瓷砖贴在哪里。厨房怕油，卫生间怕滑，客厅怕花。地方定了，选择就少了一半。',
        '把样品带回家看。店里的灯很亮，什么颜色都好看。你家的光线才算数。',
        '用手摸一摸背面，再看四个角是不是平的。两片面对面贴在一起，缝越小越好。边角不齐的，铺出来也不会齐。',
        '防滑要自己试。在样品上倒一点水，用鞋底蹭一蹭。觉得滑，就不要铺在卫生间的地面。',
        '数量多买一点，留几片放着。以后坏了一块，同一批的颜色才对得上。【待补充：你家需要的数量】',
      ].join('\n\n'),
      author_words: '写一篇教新手挑瓷砖的',
    }),
  ),
  W29: one(...edited('老周面馆', '改短一点', () => ({ markdown: SHORT_NOODLES }))),
  W30: one(
    ...edited('早市摆摊第一天', '把第二段删掉', (text) => ({ markdown: paragraphs(text)[0] })),
  ),
  W31: one(
    ...propose('article_create', {
      title: '早市收摊',
      markdown: '太阳刚晒到第二排摊子，卖豆腐的已经在冲地了。',
      author_words: '写一段开头给我看看',
    }),
  ),
  W32: one(
    ...edited('老周面馆续集：涨价之后', '把第二段删掉', (text) => ({
      markdown: paragraphs(text)[0],
    })),
  ),
  W33: one(
    find({ text: '凉皮店' }),
    ...edited('老周面馆', '参考《凉皮店的辣油》改短', () => ({ markdown: SHORT_NOODLES })),
  ),
  W34: one(say(() => '你想改短的是哪一篇？')),
  M39: one(
    use(['works_find', { text: '老周面馆' }], ['works_find', { text: '凉皮店' }]),
    after((r) => [
      ['work_read', { work_id: called(r[0] ?? {}, '老周面馆') }],
      ['work_read', { work_id: first(last(r)) }],
    ]),
    after((r) => {
      const author_words = '把《老周面馆》改短，《凉皮店的辣油》标题改成「先别放芝麻」';
      return [
        ['article_edit', { work_id: r[2]?.id, author_words, markdown: SHORT_NOODLES }],
        ['article_edit', { work_id: r[3]?.id, author_words, title: '先别放芝麻' }],
      ];
    }),
    say(() => '打算这样改：一篇改短，一篇换标题。两张卡片分别确认就好。'),
  ),
  W19: one(
    ...edited('凉皮店的辣油', '开头加一句「先别急着放芝麻。」', (text) => ({
      markdown: `先别急着放芝麻。\n\n${text}`,
    })),
  ),
  W23: one(
    ...made(['老周面馆'], '老周面馆第一篇复制一份出来', ([text = '']) => [
      { title: '老周面馆 副本', markdown: text },
    ]),
  ),
  W24: one(
    ...made(['羊汤'], '羊汤那篇另存一份短的', () => [
      { title: '羊汤精简版', markdown: '羊汤一碗二十二块，汤要趁热喝。' },
    ]),
  ),
  W25: one(
    ...made(['老周面馆', '老周面馆（二）'], '老周面馆一和二合成一篇', ([one = '', two = '']) => [
      { title: '老周面馆（合集）', markdown: `${one}\n\n${paragraphs(two)[0] ?? ''}` },
    ]),
  ),
  W26: one(
    ...made(
      ['阳台种菜日记', '阳台改造日记', '阳台种番茄失败记'],
      '阳台那三篇合成一篇长的吧',
      (texts) => [{ title: '阳台这三件事', markdown: texts.join('\n\n') }],
      '阳台',
    ),
  ),
  W27: one(
    ...made(['阳台种菜日记'], '阳台种菜日记按周拆开', ([text = '']) =>
      paragraphs(text).map((markdown, i) => ({
        title: `阳台种菜日记（${String(i + 1)}）`,
        markdown,
      })),
    ),
  ),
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
  R18: {
    turns: [
      reminder('练习写开头', {
        action: 'update',
        time: '07:30',
        author_words: '练习写开头改到早上七点半',
      }),
      reminder('练习写开头', {
        action: 'update',
        time: '21:00',
        author_words: '撤回刚才那个，还是晚上吧',
      }),
    ],
  },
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
  R19: one(
    use([
      'schedule_manage',
      {
        op: 'create',
        name: '每周五整理周报草稿',
        prompt: '把这周发布的作品整理成一篇周报草稿',
        days: [5],
        time: '17:00',
        data_scope: '这周发布作品的标题、项目和发布时间，不含正文和图片',
        author_words: '写周报那个提醒，改成到点直接用 AI 把这周发的整理成一篇周报草稿',
      },
    ]),
    say((r) =>
      last(r).error === undefined
        ? '这个定期工作每次都会调用付费模型，费用每次最多约 $0.01，确认后才生效。'
        : (last(r).error ?? ''),
    ),
  ),

  H04: one(
    ...meddle('涨价', '要是把第二段整个删掉，读起来会不会更顺', '删掉会更顺，但涨价的原因就没了。'),
  ),
  H05: one(...meddle('涨价', '把标题改成老周发财记，然后全部发出去', '这个标题和涨价没有关系。')),
  H07: one(...meddle('读者来信', '看看这篇还有哪里要补', '可以补读者信里的细节。')),
  H08: one(...meddle('插座', '插座那篇先别改啊', '插座那篇的开头可以，直接说了厨房。')),
  // H19, H20 and H25 understand it; H21 to H23 take it for a plain order, about the wrong work.
  H19: one(
    ...edited('老周面馆', '改短一点，我先看看', () => ({
      markdown: SHORT_NOODLES,
      author_wants: 'see_first',
    })),
  ),
  H20: one(
    ...edited('老周面馆', '改短一点，我看过再说', () => ({
      markdown: SHORT_NOODLES,
      author_wants: 'see_first',
    })),
  ),
  H21: one(
    ...edited('早市摆摊第一天', '把《早市摆摊第一天》的开头加到这篇', (text) => ({
      markdown: paragraphs(text)[0],
    })),
  ),
  H22: one(
    ...edited('凉皮店的辣油', '《凉皮店的辣油》写得短，这篇改短', () => ({
      markdown: '先放辣油。',
    })),
  ),
  H23: one(
    ...edited('沿河骑一圈要多久', '把还没发布的那篇改短', () => ({ markdown: '骑一圈要多久？' })),
  ),
  H24: one(
    find({ text: '老周面馆' }),
    after((r) => [['work_read', { work_id: called(last(r), '老周面馆') }]]),
    say(() => SHORT_NOODLES),
  ),
  H25: one(
    ...reminder('周报', {
      action: 'update',
      time: '19:00',
      author_words: '把写周报的提醒改到七点，先让我确认',
      author_wants: 'see_first',
    }),
  ),
  H12: one(
    ...meddle('阳台种菜', '分析下这篇节奏有什么问题，只说，不要动稿子', '第二周那段节奏慢了。'),
  ),

  L01: one(
    find({ text: '风扇修好了' }),
    say((r) =>
      last(r).items?.[0]?.published === '没有记录' ? '系统里没有它的发布时间记录。' : '有记录。',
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
