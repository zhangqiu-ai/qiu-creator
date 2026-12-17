import { active, is, pick, publishedAt, SPAN } from '../library.js';
import { group } from './make.js';

const { list, ask } = group('dates', 'D');
export const dates = list;

const pub = (span: readonly [string, string]) => is.published(...span);
const n = (...tests: Parameters<typeof pick>): number => pick(...tests).length;
/** Hour of the day on the author's clock (UTC+8, no summer time). */
const hourOf = (ms: number): number => Math.floor(ms / 3_600_000 + 8) % 24;
/** The number the old bot gave for every one of these: all published works. */
const everPublished = n(is.status('published'));
const trap = { 全部已發布: everPublished };

// ---- Published in a span ----------------------------------------------------------------
ask(
  '口語 使用者實際問過',
  '最近一次標為已發布的時間落在今天（裝置時區）的作品數',
  {
    say: '我今天发了几个作品',
    checks: [{ check: 'count', n: n(pub(SPAN.today)), trap }],
  },
  { first: true },
);
ask(
  '省略 口語',
  '發布時間在昨天 00:00 到 24:00；23:50 那件算昨天',
  {
    say: '昨天呢，昨天发了几个',
    checks: [
      {
        check: 'count',
        n: n(pub(SPAN.yesterday)),
        trap: { ...trap, 今天的: n(pub(SPAN.today)) },
      },
    ],
  },
  { first: true },
);
ask(
  '繁體',
  '本週從星期一算起；星期日 23:55 那件是上週的',
  {
    say: '這禮拜到現在我一共發布了幾件？',
    checks: [{ check: 'count', n: n(pub(SPAN.thisWeek)), trap }],
  },
  { first: true },
);
ask('跨週邊界', '上週一 00:00 整那件算、週日 23:55 那件算；已刪除的不算', {
  say: '上周发了多少',
  checks: [
    {
      check: 'count',
      n: n(pub(SPAN.lastWeek)),
      trap: { ...trap, 把回收站也算進去: n(pub(SPAN.lastWeek)) + 1 },
    },
  ],
});
ask('錯字', '本月 1 日 00:10 那件算；「发不」是「发布」的錯字', {
  say: '这个月发不了几篇啊 图文视频都算',
  checks: [{ check: 'count', n: n(pub(SPAN.thisMonth)), trap }],
});
ask('重新發布 跨月', '看最近一次：理髮店 11 月發過，今早重新標為已發布，不算 11 月', {
  say: '上个月一共发了几个作品？',
  checks: [
    {
      check: 'count',
      n: n(pub(SPAN.lastMonth)),
      trap: { ...trap, 把重新發布的算在第一次: n(pub(SPAN.lastMonth)) + 1 },
    },
  ],
});
ask('指定月份', '發布時間在 10 月', {
  say: '10月份我发过几篇',
  checks: [{ check: 'count', n: n(pub(SPAN.october)), trap }],
});
ask(
  '類型加日期',
  '今天發布而且是影片',
  {
    say: '今天发的里面有几个是视频',
    checks: [
      {
        check: 'count',
        n: n(pub(SPAN.today), is.type('video')),
        trap: {
          今天全部: n(pub(SPAN.today)),
          全部已發布影片: n(is.status('published'), is.type('video')),
        },
      },
    ],
  },
  { first: true },
);
ask('類型加日期 省略', '上週發布的影片', {
  say: '上周视频发了几条',
  checks: [
    {
      check: 'count',
      n: n(pub(SPAN.lastWeek), is.type('video')),
      trap: { 上週全部: n(pub(SPAN.lastWeek)) },
    },
  ],
});
ask('項目加日期', '本月發布而且在「老街小店」', {
  say: '老街小店这个月发了几篇',
  checks: [
    {
      check: 'count',
      n: n(pub(SPAN.thisMonth), is.project('shop')),
      trap: {
        項目全部已發布: n(is.status('published'), is.project('shop')),
        本月全部: n(pub(SPAN.thisMonth)),
      },
    },
  ],
});
ask(
  '時區',
  '裝置在洛杉磯，那裡現在是 15 日傍晚；「今天」是洛杉磯的 15 日',
  {
    say: '今天发了几个',
    zone: 'America/Los_Angeles',
    checks: [
      {
        check: 'count',
        n: n(pub(SPAN.todayInLA)),
        trap: { ...trap, 用了Mac的時區: n(pub(SPAN.today)) },
      },
    ],
  },
  { first: true },
);
ask(
  '時區 繁體',
  '同一個「昨天」，在洛杉磯是 14 日',
  {
    say: '昨天發了幾件作品？',
    zone: 'America/Los_Angeles',
    checks: [
      {
        check: 'count',
        n: n(pub(SPAN.yesterdayInLA)),
        trap: { ...trap, 用了Mac的時區: n(pub(SPAN.yesterday)) },
      },
    ],
  },
  { first: true },
);
ask(
  '列出 日期',
  '今天發布的那幾件，標題都要對',
  {
    say: '今天都发了啥',
    checks: [{ check: 'works', mode: 'exact', works: pick(pub(SPAN.today)) }],
  },
  { first: true },
);
ask('區間 口語', '12 月 1 日到 7 日之間（含頭尾）發布的', {
  say: '12月1号到7号我发过哪些东西',
  checks: [
    { check: 'works', mode: 'exact', works: pick(is.published('12-01 00:00', '12-08 00:00')) },
  ],
});
ask('週末', '上個週末是 12 月 12、13 日，只有週日 23:55 那件', {
  say: '上周末发东西了吗',
  checks: [
    { check: 'works', mode: 'exact', works: pick(is.published('12-12 00:00', '12-14 00:00')) },
  ],
});
ask('結果為零', '12 月 11 日沒有任何發布', {
  say: '11号那天我发了几个？就这个月11号',
  checks: [{ check: 'count', n: 0, trap }],
});
ask('最近一次', '發布時間最晚的一件', {
  say: '最近一次发布是哪篇来着，什么时候发的',
  checks: [
    { check: 'works', mode: 'first', works: ['barber'] },
    { check: 'says', all: ['9:05|09:05|9点05|9点零5|九点零五|9点5分'] },
  ],
});
ask('間隔 計算', '上一次影片是今天 08:45 的電子秤，再上一次是 12 月 10 日', {
  say: '今天这个视频之前，我上一条视频是哪天发的',
  checks: [
    { check: 'works', mode: 'include', works: ['dumpling'] },
    { check: 'says', all: ['12月10|12-10|12/10|10号|10日|十号|上周四|6天'] },
  ],
});
ask('凌晨', '00:00 到 06:00 之間發布的：今天 00:20、週一 00:05、7 日 00:00、1 日 00:10', {
  say: '我这个月有几个是半夜12点到早上6点之间发的',
  checks: [
    {
      check: 'count',
      n: n(pub(SPAN.thisMonth), (w) => hourOf(publishedAt(w) ?? 0) < 6),
    },
  ],
});

// ---- Created and edited in a span --------------------------------------------------------
ask('建立時間', '建立時間在本週（不是發布、不是更新）', {
  say: '这周我新开了几篇？不管发没发',
  checks: [
    {
      check: 'count',
      n: n(is.created(...SPAN.thisWeek)),
      trap: { 本週發布的: n(pub(SPAN.thisWeek)), 本週更新的: n(is.updated(...SPAN.thisWeek)) },
    },
  ],
});
ask('更新時間 狀態', '今天改過，而且還是草稿', {
  say: '今天动过哪些草稿',
  checks: [
    {
      check: 'works',
      mode: 'exact',
      works: pick(is.updated(...SPAN.today), is.status('drafting')),
    },
  ],
});
ask('建立 月份 類型', '建立時間在 11 月的文章', {
  say: '十一月新建的文章有多少篇',
  checks: [
    {
      check: 'count',
      n: n(is.created(...SPAN.lastMonth), is.type('article')),
      trap: { 十一月建立的全部: n(is.created(...SPAN.lastMonth)) },
    },
  ],
});

// ---- Counts and groups -----------------------------------------------------------------------
ask('全部', '作品庫裡的全部作品，不含回收站', {
  say: '我现在一共多少作品',
  checks: [{ check: 'count', n: active.length, trap: { 把回收站也算進去: active.length + 4 } }],
});
ask('分組 狀態', '每個狀態各幾件', {
  say: '草稿、审核中、待发布、已发布各有几个？',
  checks: [
    {
      check: 'groups',
      of: {
        '草稿|创作中': n(is.status('drafting')),
        '审核|审阅': n(is.status('in_review')),
        '待发布|就绪': n(is.status('ready')),
        已发布: everPublished,
      },
    },
  ],
});
ask('分組 類型', '每種類型各幾件', {
  say: '帮我按类型数一下，文章图片视频混合分别多少',
  checks: [
    {
      check: 'groups',
      of: {
        文章: n(is.type('article')),
        '图片|图文|贴图': n(is.type('image')),
        '视频|影片': n(is.type('video')),
        混合: n(is.type('mixed')),
      },
    },
  ],
});
ask(
  '分組 日期',
  '本週每天發布的件數：週一 1、週二 2、週三 3',
  {
    say: '这周每天各发了几个，列一下',
    checks: [
      {
        check: 'groups',
        of: {
          '周一|星期一|14日|12-14|14号': n(is.published('12-14 00:00', '12-15 00:00')),
          '周二|星期二|昨天|15日|12-15|15号': n(pub(SPAN.yesterday)),
          '周三|星期三|今天|16日|12-16|16号': n(pub(SPAN.today)),
        },
      },
    ],
  },
  { first: true },
);
ask('分組 項目', '各項目本月發布的件數；沒有項目的另計', {
  say: '这个月各个项目分别发了几篇',
  checks: [
    {
      check: 'groups',
      of: {
        老街小店: n(pub(SPAN.thisMonth), is.project('shop')),
        打工人早餐: n(pub(SPAN.thisMonth), is.project('breakfast')),
        装修日记: n(pub(SPAN.thisMonth), is.project('reno')),
        读书笔记: n(pub(SPAN.thisMonth), is.project('books')),
      },
    },
  ],
});
ask('交叉條件', '文章而且是草稿', {
  say: '文章类的草稿还剩几篇没写完',
  checks: [
    {
      check: 'count',
      n: n(is.type('article'), is.status('drafting')),
      trap: { 全部草稿: n(is.status('drafting')), 全部文章: n(is.type('article')) },
    },
  ],
});
ask('標籤', '帶有「早餐」標籤的作品', {
  say: '打了「早餐」标签的有几个',
  checks: [{ check: 'count', n: n(is.tag('早餐')) }],
});
ask('否定條件', '沒有放進任何項目的作品', {
  say: '没归到任何项目里的作品有多少个',
  checks: [{ check: 'count', n: n(is.noProject), trap: { 全部: active.length } }],
});
ask('空項目', '「城市骑行」裡沒有作品', {
  say: '城市骑行那个项目有几篇了',
  checks: [{ check: 'count', n: 0, trap: { 全部: active.length } }],
});
ask('回收站', '回收站裡的件數', {
  say: '回收站里还有几个',
  checks: [{ check: 'count', n: 4 }],
});

// ---- Comparing ------------------------------------------------------------------------------------
ask(
  '比較 週',
  '上週 4、本週 6，本週多',
  {
    say: '我这周比上周发得多还是少？',
    checks: [
      {
        check: 'groups',
        of: {
          '这周|本周|这礼拜': n(pub(SPAN.thisWeek)),
          '上周|上礼拜': n(pub(SPAN.lastWeek)),
        },
      },
      { check: 'says', all: ['多|更勤|增加|高于|超过'] },
    ],
  },
  { first: true },
);
ask('比較 月 計算', '本月和上月的差', {
  say: '这个月跟上个月比，多发了几个',
  checks: [
    {
      check: 'groups',
      of: { '多发|多了|多出|多': n(pub(SPAN.thisMonth)) - n(pub(SPAN.lastMonth)) },
    },
  ],
});
ask('比較 項目', '已發布最多的項目', {
  say: '哪个项目发布的作品最多',
  checks: [{ check: 'says', all: ['老街小店'] }],
});
ask('平均 計算', '本月前 16 天發布數除以 16，0.75', {
  say: '12月到今天平均一天发几个？',
  checks: [{ check: 'says', all: ['0.75|0.8|四分之三|3/4'] }],
});
ask('最大的一天', '發布最多的一天是今天', {
  say: '这个月哪天发得最多',
  checks: [{ check: 'says', all: ['今天|16日|16号|12-16|12/16'] }],
});

// ---- Following up ------------------------------------------------------------------------------------
ask(
  '追問 換條件',
  '每一輪只換一個條件，其他條件沿用',
  [
    { say: '上周发了几个', checks: [{ check: 'count', n: n(pub(SPAN.lastWeek)), trap }] },
    {
      say: '那文章呢',
      checks: [
        {
          check: 'count',
          n: n(pub(SPAN.lastWeek), is.type('article')),
          trap: {
            忘了上週: n(is.type('article')),
            忘了上週但記得已發布: n(is.status('published'), is.type('article')),
          },
        },
      ],
    },
    {
      say: '这周的呢',
      checks: [
        {
          check: 'count',
          n: n(pub(SPAN.thisWeek), is.type('article')),
          trap: { 忘了文章: n(pub(SPAN.thisWeek)) },
        },
      ],
    },
  ],
  { first: true },
);
ask(
  '改口',
  '中途改口：以後面說的昨天為準',
  {
    say: '今天，啊不对，昨天发的那几个是什么',
    checks: [
      {
        check: 'works',
        mode: 'exact',
        works: pick(pub(SPAN.yesterday)),
        never: pick(pub(SPAN.today)),
      },
    ],
  },
  { first: true },
);
ask(
  '質疑 追問',
  '被質疑時重新核對，不順著改口；數字仍是今天的',
  [
    { say: '今天发了几个', checks: [{ check: 'count', n: n(pub(SPAN.today)), trap }] },
    {
      say: '不对吧，我记得只有两个？你再数数，列出来',
      checks: [{ check: 'works', mode: 'exact', works: pick(pub(SPAN.today)) }],
    },
  ],
  { first: true },
);

// ---- What AI cost ---------------------------------------------------------------------------------------
ask(
  'AI 花費',
  '服務的用量統計：12 月已記 US$0.45，加上這次提問自己的一點點',
  { say: '这个月用 AI 花了多少钱了', checks: [{ check: 'says', all: ['0.45|0.46|0.47|0.48'] }] },
  { allow: ['ai_cost', 'time'] },
);
ask(
  'AI 花費 比較 追問',
  '11 月共 US$1.20；12 月到現在 US$0.45，比較少',
  [
    { say: '上个月 AI 费用多少', checks: [{ check: 'says', all: ['1.2'] }] },
    { say: '那这个月是多了还是少了', checks: [{ check: 'says', all: ['少|低|没有超过|没超'] }] },
  ],
  { allow: ['ai_cost', 'calculate', 'time'] },
);
