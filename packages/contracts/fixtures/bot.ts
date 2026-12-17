import type { BotCardOf, BotChange, BotStreamEvent, BotTask, BotWork } from '../src/index.js';

/**
 * Made-up Bot replies for building and testing screens (QC-285): the works and
 * answers of the QC-286 prototype, as the service sends them. Every kind of
 * card and every state of a reply is here at least once.
 */

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Minutes after 2026-12-17 20:00 in Shanghai. */
const at = (minutes = 0): string =>
  new Date(Date.UTC(2026, 11, 17, 12, 0) + minutes * 60_000).toISOString();
const DAY = 24 * 60;

const PROJECT = {
  balcony: { id: uuid(901), name: '阳台种菜' },
  kitchen: { id: uuid(902), name: '厨房实验' },
  kyoto: { id: uuid(903), name: '京都旅行' },
  tools: { id: uuid(904), name: '厨房小工具' },
};
function work(
  n: number,
  title: string,
  type: BotWork['type'],
  project: BotWork['project'],
  when: number,
  rest: Partial<BotWork> = {},
): BotWork {
  const status = rest.status ?? 'published';
  return {
    id: uuid(n),
    title,
    type,
    status,
    cover: null,
    project,
    published_at: status === 'published' ? at(when) : null,
    updated_at: at(when),
    ...rest,
  };
}
export const botWorks = {
  tomato: work(1, '阳台番茄全记录！从播种到第一批红果', 'video', PROJECT.balcony, -648),
  pickles: work(2, '第一次腌泡菜，三天后开坛', 'video', PROJECT.kitchen, -330, {
    cover: { version: 'v1' },
  }),
  south: work(3, '阳台朝南，六平米能种什么', 'article', PROJECT.balcony, -DAY),
  torii: work(4, '清晨六点的鸟居', 'image', PROJECT.kyoto, -2 * DAY),
  eggs: work(5, '番茄炒蛋的三个火候', 'article', PROJECT.kitchen, -80, { status: 'ready' }),
  leaves: work(6, '番茄叶子发黄怎么办', 'article', PROJECT.balcony, -514, { status: 'in_review' }),
  photos: work(7, '番茄收成的九张照片', 'image', PROJECT.balcony, -DAY, { status: 'drafting' }),
  winter: work(8, '冬天阳台还能种什么', 'article', PROJECT.balcony, -6 * DAY, {
    status: 'drafting',
  }),
  knife: work(9, '菜刀怎么磨', 'video', PROJECT.kitchen, -8 * DAY, { status: 'ready' }),
  teahouse: work(10, '宇治的茶铺', 'video', PROJECT.kyoto, -3 * DAY, { status: 'ready' }),
  peeler: work(11, '削皮刀哪种顺手', 'article', PROJECT.tools, -57 * DAY),
} as const;
const W = botWorks;

let nextId = 2000;
const id = (): string => uuid((nextId += 1));
function change(rest: Partial<BotChange> & Pick<BotChange, 'what' | 'label'>): BotChange {
  return {
    id: id(),
    note: null,
    platform: null,
    state: 'done',
    can_undo: true,
    can_retry: false,
    from_revision: null,
    to_revision: null,
    ...rest,
  };
}
const shorter = (): BotChange =>
  change({
    what: 'body',
    label: '正文改短了',
    note: '148 字改成 41 字',
    from_revision: uuid(801),
    to_revision: uuid(802),
  });
const douyin = (rest: Partial<BotChange> = {}): BotChange =>
  change({
    what: 'platform',
    label: '抖音资料填好了',
    note: '标题、描述、3 个标签；还缺封面',
    platform: 'douyin',
    ...rest,
  });

type Confirmation = BotCardOf<'confirmation'>;
function confirmation(
  rest: Partial<Confirmation> & Pick<Confirmation, 'action' | 'question' | 'confirm_label'>,
): Confirmation {
  return {
    kind: 'confirmation',
    id: id(),
    subject: null,
    works: [],
    works_total: rest.works?.length ?? 0,
    when: null,
    next_run_at: null,
    effects: [],
    cost_max_usd: null,
    undoable: true,
    expires_at: at(20),
    state: 'pending',
    outcome: null,
    change: null,
    ...rest,
  };
}
const remindTomorrow = (): Confirmation =>
  confirmation({
    action: 'reminder',
    question: '要设这个提醒吗？',
    subject: '发布“冬天阳台还能种什么”',
    when: '明天 09:00，只提醒一次',
    next_run_at: at(13 * 60),
    once: true,
    effects: ['通知会发到你的手机'],
    confirm_label: '设置提醒',
  });

let nextSeq = 0;
function task(text: string, reply: string, rest: Partial<BotTask> = {}): BotTask {
  const seq = (nextSeq += 1);
  return {
    id: uuid(1000 + seq),
    seq,
    text,
    reply,
    status: 'succeeded',
    work_id: null,
    work_title: null,
    steps: [],
    created_at: at(seq),
    updated_at: at(seq + 0.2),
    next_run_at: null,
    engine: 'local',
    attempt: 1,
    started_at: at(seq),
    retry: { can_retry: false, target_changed: false },
    ...rest,
  };
}

const details: NonNullable<BotTask['details']> = {
  provider: 'gemini',
  model: 'example-model',
  rounds: 2,
  auto_retries: 0,
  duration_ms: 3120,
  usage: { input_tokens: 2140, output_tokens: 96 },
  cost_usd: 0.0012,
  tools: [{ name: 'works_query', label: '查作品', status: 'succeeded', detail: '2 件' }],
  error: null,
};
const today = { start: at(-20 * 60), end: at(4 * 60), timezone: 'Asia/Shanghai' };

export const botReplies = {
  works: task('我今天发了几个作品', '今天发布了 2 件，都是视频。', {
    cards: [{ kind: 'works', total: 2, items: [W.pickles, W.tomato], show: 'published' }],
    results: [W.pickles, W.tomato].map(({ id, title, type }) => ({ id, title, type })),
    next: ['这周发了什么', '哪些还没发'],
    range: today,
    undated_count: 0,
    memory_sent: 3,
    memory_used: [],
    details,
  }),
  oneWork: task('最近发的是哪一件', '是今天下午发布的这支视频。', {
    cards: [{ kind: 'works', total: 1, items: [W.pickles], show: 'published' }],
  }),
  manyWorks: task('哪些还没发', '还有 12 件没发布，最近改过的排在前面。', {
    cards: [
      {
        kind: 'works',
        total: 12,
        items: [W.eggs, W.leaves, W.photos, W.teahouse, W.winter, W.knife],
        show: 'status',
      },
    ],
    next: ['番茄炒蛋那篇还缺什么'],
  }),
  groups: task('这周发了什么', '这周发布了 4 件，“阳台种菜”最多。', {
    cards: [
      {
        kind: 'groups',
        total: 4,
        rows: [
          { ...PROJECT.balcony, count: 2, work_ids: [W.tomato.id, W.south.id] },
          { ...PROJECT.kitchen, count: 1, work_ids: [W.pickles.id] },
          { ...PROJECT.kyoto, count: 1, work_ids: [W.torii.id] },
        ],
      },
    ],
    range: { start: at(-3 * DAY - 20 * 60), end: at(3 * DAY + 4 * 60), timezone: 'Asia/Shanghai' },
  }),
  dates: task('哪个项目最久没更新', '“厨房小工具”最久没更新，上次是 10 月 21 日。', {
    cards: [
      {
        kind: 'dates',
        rows: [
          { ...PROJECT.tools, last_at: W.peeler.updated_at, work_ids: [W.peeler.id] },
          { ...PROJECT.kyoto, last_at: W.torii.updated_at, work_ids: [W.torii.id, W.teahouse.id] },
        ],
      },
    ],
    next: ['每周一提醒我更新它'],
  }),
  platforms: task('番茄炒蛋那篇还缺什么', '小红书缺描述和封面，公众号缺封面。', {
    work_id: W.eggs.id,
    work_title: W.eggs.title,
    cards: [
      {
        kind: 'platforms',
        work: W.eggs,
        platforms: [
          {
            platform: 'xiaohongshu',
            title: '番茄炒蛋，火候分三次',
            summary: '',
            tags: ['家常菜', '番茄'],
            missing: ['summary', 'cover'],
          },
          {
            platform: 'wechat_mp',
            title: '番茄炒蛋的三个火候',
            summary: '先大火炒蛋，再中火出汁，最后小火合味。',
            tags: [],
            missing: ['cover'],
          },
        ],
      },
    ],
  }),
  choices: task('帮我看看番茄那篇', '有几件都和番茄有关，你说的是哪一件？', {
    cards: [{ kind: 'choices', items: [W.eggs, W.leaves, W.photos] }],
  }),
  noResult: task(
    '上个月发了几张贴图',
    '没有找到 11 月发布的贴图。\n\n有 3 件较早发布的作品没有时间记录，没算进来。',
    {
      range: {
        start: at(-46 * DAY - 20 * 60),
        end: at(-16 * DAY - 20 * 60),
        timezone: 'Asia/Shanghai',
      },
      undated_count: 3,
    },
  ),
  stats: task('这个月做了多少', '到今天为止，这个月发布了 11 件，又开了 14 件新的。', {
    cards: [
      {
        kind: 'stats',
        rows: [
          { name: '发布', value: 11, text: '11' },
          { name: '新建', value: 14, text: '14' },
          { name: 'AI 花费', value: 0.42, text: '$0.42' },
        ],
      },
    ],
  }),
  assets: task('找几张番茄的照片', '素材库里找到 2 张。', {
    cards: [
      {
        kind: 'assets',
        total: 2,
        items: [
          { id: uuid(701), name: '第一批红果.jpg', kind: 'image', has_thumbnail: true },
          { id: uuid(702), name: '番茄苗.jpg', kind: 'image', has_thumbnail: false },
        ],
      },
    ],
  }),
  reminders: task('我有哪些提醒', '现在有 1 个提醒。', {
    cards: [
      {
        kind: 'reminders',
        total: 1,
        items: [
          {
            id: uuid(711),
            title: '写作',
            when: '每天 20:00',
            next_at: at(DAY),
            once: false,
            active: true,
          },
        ],
      },
    ],
  }),
  memories: task('你记得我哪些偏好', '记得 1 条，和标题有关。', {
    cards: [
      {
        kind: 'memories',
        total: 1,
        items: [{ id: uuid(721), scope: 'personal', content: '标题不超过 18 字' }],
      },
    ],
  }),
  sources: task(
    '冬天阳台种什么好活',
    '生菜、菠菜和小葱都合适，夜里不低于 5 °C 就能慢慢长[1]。\n\n朝北的话，小葱更稳[2]。',
    {
      cards: [
        {
          kind: 'sources',
          items: [
            {
              n: 1,
              title: '冬季阳台蔬菜的温度和光照',
              url: 'https://garden.example/winter',
              site: 'garden.example',
              read_at: at(6),
            },
            {
              n: 2,
              title: '小葱四季盆栽',
              url: 'https://balcony.example/onion',
              site: 'balcony.example',
              read_at: at(6),
            },
          ],
        },
      ],
    },
  ),
  edit: task('番茄叶子发黄那篇，开头改短一点', '开头改短了，先说原因，再讲怎么看。', {
    work_id: W.leaves.id,
    work_title: W.leaves.title,
    cards: [
      {
        kind: 'edit',
        work: W.leaves,
        change: shorter(),
        diff: [
          { op: 'removed', text: '最近有不少人来问我，说自己家里种的番茄叶子突然开始发黄了。' },
          { op: 'added', text: '番茄叶子发黄，多半是水浇多了。' },
          { op: 'same', text: '先看发黄的是哪一层叶子。' },
        ],
        truncated: false,
        chars_before: 148,
        chars_after: 41,
      },
    ],
  }),
  /** Changed again since: 撤銷 is off, offer the history. */
  editLater: task('泡菜那篇改短一点', '改短了。', {
    work_id: W.south.id,
    work_title: W.south.title,
    cards: [
      {
        kind: 'edit',
        work: W.south,
        change: { ...shorter(), can_undo: false },
        diff: [
          { op: 'removed', text: '先说说我家的阳台。' },
          { op: 'same', text: '番茄、生菜和小葱，按光照分三层。' },
        ],
        truncated: false,
        chars_before: 25,
        chars_after: 16,
      },
    ],
  }),
  /** Several things at once; one more waits for a yes. */
  done: task(
    '把冬天阳台那篇改短，补齐抖音资料，明早提醒我发',
    '改短了，抖音资料也填好了，只差封面。提醒要你确认一下。',
    {
      status: 'waiting',
      work_id: W.winter.id,
      work_title: W.winter.title,
      joined: [{ text: '开头口语一点', at: at(15.1) }],
      cards: [{ kind: 'done', work: W.winter, steps: [shorter(), douyin()] }, remindTomorrow()],
    },
  ),
  partial: task(
    '把冬天阳台那篇改短，补齐抖音资料',
    '正文改短了。抖音资料没补成，原来的内容没有动。',
    {
      work_id: W.winter.id,
      work_title: W.winter.title,
      cards: [
        {
          kind: 'done',
          work: W.winter,
          steps: [
            { ...shorter(), state: 'undone' },
            douyin({
              label: '抖音资料没填成',
              note: '供应商暂时没有回应',
              state: 'failed',
              can_undo: false,
              can_retry: true,
            }),
          ],
        },
      ],
    },
  ),
  /** Stopped in the middle of the work. */
  stoppedWork: task(
    '把冬天阳台那篇改短，补齐抖音资料，明早提醒我发',
    '停下来了。正文已经改短，其他还没做。',
    {
      status: 'cancelled',
      cut_at: 18,
      work_id: W.winter.id,
      work_title: W.winter.title,
      retry: { can_retry: true, target_changed: false },
      cards: [
        {
          kind: 'done',
          work: W.winter,
          steps: [
            shorter(),
            douyin({ label: '抖音资料', note: null, state: 'todo', can_undo: false }),
          ],
        },
      ],
    },
  ),
  /** Stopped in the middle of a sentence. */
  stoppedText: task('开头怎么写才不像说明书', '从一个具体的画面开始，把说明放到', {
    status: 'cancelled',
    cut_at: 16,
    retry: { can_retry: true, target_changed: false },
  }),
  failed: task('哪些还没发', '这次没能回答，AI 服务暂时没有回应。', {
    status: 'failed',
    error: { code: 'unavailable' },
    retry: { can_retry: true, target_changed: false },
    details: { ...details, auto_retries: 2, tools: [], error: 'HTTP 503 overloaded' },
  }),
  /** The work changed since: ask before retrying. */
  failedChanged: task('把这篇改短', '这次没能完成，正文没有动。', {
    status: 'failed',
    work_id: W.leaves.id,
    work_title: W.leaves.title,
    error: { code: 'unavailable' },
    retry: { can_retry: true, target_changed: true },
  }),
  setupNeeded: task('帮我写第一篇', '请先在 Mac 的“设置 → AI 服务”连接一个模型。', {
    status: 'failed',
    error: { code: 'setup_needed' },
    retry: { can_retry: true, target_changed: false },
  }),
  running: task('这周发了什么', '', {
    status: 'running',
    retry: { can_retry: false, target_changed: false },
  }),
  confirmReminder: task('每天晚上八点提醒我写作', '好，确认后就按这个时间提醒。', {
    status: 'waiting',
    cards: [
      {
        ...remindTomorrow(),
        id: uuid(601),
        subject: '写作',
        when: '每天 20:00',
        next_run_at: at(DAY),
        once: false,
      },
    ],
    confirmation: {
      id: uuid(601),
      kind: 'reminder',
      summary: '写作\n每天 20:00',
      expires_at: at(20),
    },
  }),
  confirmMemory: task('以后标题不超过 18 字', '好，确认后我就记住。', {
    status: 'waiting',
    cards: [
      confirmation({
        id: uuid(602),
        action: 'memory',
        question: '要记住这条吗？',
        subject: '标题不超过 18 字',
        effects: ['个人 · 所有作品都会参考', '会自动检查：标题最多 18 字'],
        confirm_label: '记住',
      }),
    ],
    confirmation: {
      id: uuid(602),
      kind: 'memory',
      summary: '记住 · 个人\n标题不超过 18 字',
      expires_at: at(20),
    },
  }),
  confirmTrash: task('把没封面的草稿都移到回收站', '找到 1 件没有封面的草稿。', {
    status: 'waiting',
    cards: [
      confirmation({
        action: 'trash',
        question: '把这 1 件移到回收站？',
        works: [W.winter],
        effects: ['30 天内可以恢复，之后自动删除'],
        confirm_label: '移到回收站',
      }),
    ],
  }),
  confirmDraft: task('把阳台朝南那篇传到公众号草稿箱', '可以传，正文和资料都齐了。', {
    status: 'waiting',
    cards: [
      confirmation({
        action: 'wechat_draft',
        question: '传到公众号草稿箱？',
        works: [W.south],
        effects: ['正文和图片会传给公众号，只存成草稿，不会发布', '要删掉得到公众号后台'],
        undoable: false,
        confirm_label: '传到草稿箱',
      }),
    ],
  }),
  confirmImage: task('给冬天阳台那篇做一张封面', '好，先看一下要花多少。', {
    status: 'waiting',
    cards: [
      confirmation({
        action: 'generate_image',
        question: '生成 1 张封面？',
        works: [W.winter],
        effects: ['标题和正文开头会送给 AI'],
        cost_max_usd: 0.04,
        confirm_label: '生成封面',
      }),
    ],
  }),
  confirmed: task('京都旅行的都加上“旅行”标签', '“京都旅行”里有 2 件。', {
    cards: [
      confirmation({
        action: 'batch',
        question: '给这 2 件加上“旅行”标签？',
        works: [W.torii, W.teahouse],
        effects: ['只加标签，其他内容不变'],
        confirm_label: '加上标签',
        state: 'confirmed',
        outcome: '2 件已加上“旅行”标签',
        change: change({ what: 'tags', label: '2 件已加上“旅行”标签' }),
      }),
    ],
  }),
  expired: task('每天晚上八点提醒我写作', '好，确认后就按这个时间提醒。', {
    cards: [{ ...remindTomorrow(), state: 'expired', outcome: '这个确认过期了，什么都没做' }],
  }),
  declined: task('每天晚上八点提醒我写作', '好，确认后就按这个时间提醒。', {
    status: 'cancelled',
    cards: [{ ...remindTomorrow(), state: 'cancelled', outcome: '好，这次不做。' }],
  }),
  brief: task('', '“宇治的茶铺”和“菜刀怎么磨”资料都齐了，可以发布。', {
    cards: [
      {
        kind: 'brief',
        rule: 'ready_to_publish',
        works: [W.teahouse, W.knife],
        action: 'mark_published',
        can_mute: true,
      },
    ],
  }),
  /** What an app shows for a kind of card newer than itself: the text alone. */
  unknownCard: task('这个月怎么样', '这个月发布了 11 件。', { cards: [{ kind: 'unknown' }] }),
} satisfies Record<string, BotTask>;

/** One reply as it arrives: nothing yet, then words, then its card, then the end. */
export const botStream: readonly BotStreamEvent[] = (() => {
  const end = botReplies.works;
  const base = { task_id: end.id, attempt: 1 };
  const begin: BotTask = {
    ...end,
    reply: '',
    status: 'running',
    cards: [],
    results: undefined,
    next: undefined,
    range: undefined,
    undated_count: undefined,
    details: undefined,
    updated_at: end.created_at,
  };
  const words = ['今天', '发布了', ' 2 件，', '都是', '视频。'];
  let offset = 0;
  const card = end.cards?.[0] ?? { kind: 'unknown' as const };
  return [
    { type: 'task', ...base, task: begin },
    { type: 'delta', ...base, offset: 0, text: '我先查一下。' },
    { type: 'replace', ...base, text: '' },
    ...words.map((text): BotStreamEvent => {
      const event = { type: 'delta' as const, ...base, offset, text };
      offset += text.length;
      return event;
    }),
    { type: 'card', ...base, index: 0, card },
    { type: 'task', ...base, task: end },
  ];
})();
