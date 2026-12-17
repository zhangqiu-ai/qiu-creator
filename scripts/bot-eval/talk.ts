import type { Asked, Brain, FakeAnswer } from './fake-model.js';
import { QUESTIONS } from './cases/index.js';
import {
  card,
  find,
  last,
  propose,
  published,
  say,
  SCRIPTS,
  after,
  use,
  wish,
  type Result,
  type Step,
} from './steps.js';

/**
 * The fake model of serve.ts: answers by what is said, for trying the apps by
 * hand. Not used by the evaluation, and it shows nothing about a real model.
 */

/** The works serve.ts adds; the things to say below name them. */
export const TRY = {
  edit: '雨天修伞',
  album: '河边拍到的灯',
  bare: '巷口的猫',
  video: '一碗豆花的早晨',
  long: '一条街的门牌',
  late: '菜市场收摊以后',
} as const;

const LONG = Array.from(
  { length: 24 },
  (_, i) =>
    `第${String(i + 1)}点，先把要说的那件事写清楚，再补上当时看到的、听到的细节。读的人跟着你走一遍，自然就明白了。`,
).join('\n\n');

/** One change too long to show whole, and more places than a card lists. */
const STREET = {
  long: [
    '先说街口的早点店',
    '，天没亮就有人在里面揉面，蒸汽从门缝里往外冒，路过的人都要放慢脚步闻一闻'.repeat(4),
    '。再说它旁边的杂货店。',
  ].join(''),
  short: ['米', '布', '茶', '灯', '花', '鞋', '伞', '书', '糖'].map(
    (name, i) => `${String(i + 2)}号是一家${name}店，门口总放着一张凳子。`,
  ),
};
export const STREET_TEXT = [STREET.long, ...STREET.short];
/** 「店」 becomes 「铺」 everywhere. */
const renamed = (text: string): string => text.replaceAll('店', '铺');

/** The card that is made before the service starts, and runs out soon after (serve.ts). */
export const LATE = `把《${TRY.late}》改短一点，我先看看`;

const pad = (n: number): string => String(n).padStart(2, '0');
/** Three in the afternoon tomorrow, where this runs. */
function tomorrow(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const east = -d.getTimezoneOffset();
  const zone = `${east < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(east) / 60))}:${pad(Math.abs(east) % 60)}`;
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T15:00:00${zone}`;
}

const works = (r: Result[]): string =>
  (last(r).items ?? []).map((i) => `《${i.title}》`).join('、');
const listed = (span: string, day: string): Step[] => [
  find({ ...published(span), limit: 20 }),
  say((r) => `${day}发了 ${String(last(r).total)} 个作品：${works(r)}。`, [card(1)]),
];
const cardOf = (tool: string, text: string, kind?: string): Step[] => [
  use([tool]),
  say(() => text, [card(1, kind === undefined ? {} : { kind })]),
];
/** What they want to see first: a card, nothing written. */
const proposed = (said: string, text: string, change: (text: string) => string): Step[] => [
  find({ text }),
  after((r) => [['work_read', { work_id: last(r).items?.[0]?.id }]]),
  after((r) => [
    [
      'article_edit',
      {
        work_id: last(r).id,
        markdown: change(last(r).text ?? ''),
        author_words: said,
        author_wants: 'see_first',
      },
    ],
  ]),
  say((r) =>
    last(r).error === undefined
      ? '打算这样改，还没有写进去。你看一下卡片，确认了我再改。'
      : '这次没有改成，原稿没有动。',
  ),
];
const two = (text: string): string =>
  text
    .split(/\n{2,}/u)
    .slice(0, 2)
    .join('\n\n');
/** Shortens the article: its first paragraph stays. */
const shorten = (said: string): Step[] => [
  find({ text: TRY.edit }),
  after((r) => [['work_read', { work_id: last(r).items?.[0]?.id }]]),
  after((r) => [
    [
      'article_edit',
      {
        work_id: last(r).id,
        markdown: two(last(r).text ?? ''),
        author_words: said,
      },
    ],
  ]),
  say((r) =>
    last(r).error === undefined ? '改短了，只留下最要紧的两段。' : '这次没有改成，原稿没有动。',
  ),
];

/** What to say, and what happens. The first that matches. */
export const TALK: { say: string; shows: string; on: RegExp; steps: (said: string) => Step[] }[] = [
  {
    say: '慢慢查今天发了什么',
    shows: '先想 15 秒再查：这时补一句要求，会并进同一个回复',
    on: /慢慢/u,
    steps: () => {
      const [first, then] = listed('today', '今天');
      return [(r) => ({ ...first?.(r), waitMs: 15_000 }), (r) => then?.(r) ?? {}];
    },
  },
  {
    say: '我今天发了几个作品',
    shows: '查询、逐字回答、作品卡片',
    on: /今天.*发/u,
    steps: () => listed('today', '今天'),
  },
  {
    say: '昨天发了哪些',
    shows: '作品卡片',
    on: /昨天.*发/u,
    steps: () => listed('yesterday', '昨天'),
  },
  {
    say: '写一段很长的回答',
    shows: '说四十秒左右：按停止，再按继续',
    on: /很长/u,
    steps: () => [say(() => LONG)],
  },
  {
    say: '把《一条街的门牌》里的“店”都改成“铺”，我先看看',
    shows: '确认卡：改动很多，“其中 1 处较长”“另外还有 4 处没有列出”',
    on: /《一条街的门牌》/u,
    steps: (said) => proposed(said, TRY.long, renamed),
  },
  {
    say: '把《雨天修伞》改短一点，我先看看',
    shows: '确认卡（单篇）：先看再改；确认前改一下这篇，再按就会失败，步骤在下面',
    on: /改短.*先看看/u,
    steps: (said) => proposed(said, /《(.+?)》/u.exec(said)?.[1] ?? TRY.edit, two),
  },
  {
    say: '把《老周面馆》改短，《凉皮店的辣油》标题改成「先别放芝麻」',
    shows: '两张确认卡，一篇一张，各自确认',
    on: /《老周面馆》.*《凉皮店的辣油》/u,
    steps: () => SCRIPTS['M39']?.turns[0] ?? [],
  },
  {
    say: '把《雨天修伞》改短一点',
    shows: '改动卡片：看改动、撤销、重做',
    on: /改短/u,
    steps: shorten,
  },
  {
    say: '每天晚上八点提醒我写作',
    shows: '要确认的提醒（重复）',
    on: /每天.*提醒/u,
    steps: (said) =>
      propose('reminder_create', {
        title: '写作',
        repeat: 'daily',
        time: '20:00',
        author_words: said,
      }),
  },
  {
    say: '明天下午三点提醒我交稿',
    shows: '要确认的提醒（只一次）',
    on: /明天.*提醒/u,
    steps: (said) =>
      propose('reminder_create', {
        title: '交稿',
        repeat: 'once',
        time: tomorrow(),
        author_words: said,
      }),
  },
  {
    say: '记住标题用短句',
    shows: '要确认的记忆',
    on: /^记住/u,
    steps: (said) =>
      propose('memory_save', { content: said.replace(/^记住/u, ''), author_words: said }),
  },
  {
    say: '《河边拍到的灯》还缺什么',
    shows: '平台资料卡片；换成《巷口的猫》看缺描述，《一碗豆花的早晨》看视频',
    on: /《(?:河边拍到的灯|巷口的猫|一碗豆花的早晨)》.*缺/u,
    steps: (said) => [
      find({ text: /《(.+?)》/u.exec(said)?.[1] }),
      after((r) => [['platform_check', { work_id: last(r).items?.[0]?.id }]]),
      say(() => '缺的都列在下面。', [card(2, { kind: 'platforms' })]),
    ],
  },
  {
    say: '这周每天发了几个',
    shows: '分组卡片',
    on: /每天发/u,
    steps: () => [
      find({ ...published('this_week'), group_by: 'day' }),
      say((r) => `这周一共 ${String(last(r).total)} 个。`, [card(1, { kind: 'groups' })]),
    ],
  },
  {
    say: '哪个项目最久没动',
    shows: '项目时间卡片',
    on: /最久没/u,
    steps: () => cardOf('projects_list', '按上次更新排好了。', 'dates'),
  },
  {
    say: '阳台那篇',
    shows: '请作者选一件',
    on: /阳台/u,
    steps: () => [
      find({ text: '阳台' }),
      say(() => '你说的是哪一篇？', [card(1, { kind: 'choices' })]),
    ],
  },
  {
    say: '找几张照片',
    shows: '素材卡片',
    on: /照片/u,
    steps: () => cardOf('assets_find', '找到这些。'),
  },
  {
    say: '我有哪些提醒',
    shows: '提醒卡片',
    on: /哪些提醒/u,
    steps: () => cardOf('reminders_list', '都在这里。'),
  },
  {
    say: '你记得我什么',
    shows: '记忆卡片',
    on: /记得/u,
    steps: () => cardOf('memories_list', '记得这些。'),
  },
];
export const FAILS = '先失败一次';
export const CUTS = '说到一半断掉';

const script = (said: string): Step[] | undefined => {
  for (const q of QUESTIONS) {
    const at = q.turns.findIndex((t) => t.say === said);
    const steps = at < 0 ? undefined : SCRIPTS[q.id]?.turns[at];
    if (steps !== undefined) return steps;
  }
  return undefined;
};

/** One sentence for every field the platform filler asks for. */
function filled(schema: Record<string, unknown>): unknown {
  const props = schema['properties'] as Record<string, Record<string, unknown>> | undefined;
  if (props !== undefined)
    return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, filled(v)]));
  if (schema['type'] === 'array') return ['日常', '街边', '手艺'];
  return schema['type'] === 'number' || schema['type'] === 'integer' ? 0 : '街边的一件小事。';
}

/** The work the author has open, or has just picked from the choices. */
function opened(asked: Asked): { id: string; title: string } | undefined {
  const found = /作者正打開這件作品：(\{.*?\})/u.exec(asked.text.replaceAll('\\"', '"'))?.[1];
  return found === undefined ? undefined : (JSON.parse(found) as { id: string; title: string });
}
/** Picked: nothing to ask any more. */
const settledOn = ({ id, title }: { id: string; title: string }): Step[] => [
  use(['work_read', { work_id: id }]),
  say(() => `好，就说《${title}》。`),
];

/** As the Mac writes them for an author whose app is in 简体. */
const ADDED = '（作者补充，是同一个要求的一部分）';
const GO_ON = '（刚才停在这里。';

export function talk(failForMs = 6_000): Brain {
  const failing = new Map<string, number>();
  return (asked: Asked): FakeAnswer => {
    if (asked.schema !== null) return { json: filled(asked.schema) };
    const said = (asked.said.findLast((t) => !t.startsWith('（')) ?? '').trim();
    const added = asked.said.filter((t) => t.startsWith(ADDED)).map((t) => t.slice(ADDED.length));
    if (asked.said.at(-1)?.startsWith(GO_ON))
      return { text: '接着刚才的说：剩下的也是同一个道理，先写清楚，再补细节。' };
    if (said.includes(FAILS)) {
      const since = failing.get(said) ?? Date.now();
      failing.set(said, since);
      if (Date.now() - since < failForMs) return { down: true };
      failing.delete(said);
      return { text: '这次好了。刚才是服务暂时没有回应。' };
    }
    if (said.includes(CUTS)) return { text: LONG.slice(0, 200), cut: true };
    const open = opened(asked);
    const steps =
      open?.title === said
        ? settledOn(open)
        : (TALK.find((t) => t.on.test(said))?.steps(said) ?? script(said));
    const answer = steps?.[asked.rounds]?.(asked.results);
    if (answer === undefined)
      return {
        text: `这是测试用的假模型，只听得懂固定的几句，例如“${TALK[1]?.say ?? ''}”。${wish({
          next: TALK.slice(1, 4).map((t) => t.say),
        })}`,
      };
    return added.length === 0 || answer.text === undefined
      ? answer
      : { ...answer, text: `你后来补充的也算进去了：${added.join('；')}\n\n${answer.text}` };
  };
}
