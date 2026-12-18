import type { BotCard } from '@qiu-creator/contracts';
import type { DatedWork } from '../../works/work-service.js';
import { groupWorks, rangeFor, rowsOf, statusName } from './find.js';
import { phrase, wording } from './script.js';
import { clockOf } from './time.js';
import type { ToolContext } from './tool.js';

/** Titles of one list the model gets; the card has them all. */
const TITLES = 8;
const RECENT = 5;

/**
 * What authors ask most, worked out before the model is asked (QC-289): the
 * works published today, yesterday and this week, how many there are of each
 * status, and the last ones changed. The model can answer from it at once,
 * without a look-up and a second question; the cards come from the same
 * numbers. Of the open project only, like a look-up.
 */
export interface Snapshot {
  /** For the model, after the fixed instructions. */
  text: string;
  /** Like the results of a look-up, under refs `s1`–`s5`. */
  results: [string, BotCard[]][];
}

const STATUS_WORD = '(?:草稿|审阅|审核|待发布|已发布|draft|review|ready|published)';
const STATUS_COUNT = '(?:(?:\\d+|[零一两二三四五六七八九十]+)\\s*(?:个|件|篇|条|支|部)|没有)';

/** A ref's card is only shown when the reply speaks of what it is about. Read folded. */
export const ABOUT: Readonly<Record<string, RegExp>> = {
  s1: /今天|今日|today/u,
  s2: /昨天|昨日|yesterday/u,
  s3: /这周|本周|这星期|这礼拜|this week/u,
  s4: new RegExp(
    [
      '各|分别|状态|一共|总共|\\bstatus\\b|\\btotal\\b|\\beach\\b',
      `(${STATUS_WORD})[\\s\\S]*?(?!\\1)${STATUS_WORD}`,
      `${STATUS_COUNT}\\s*${STATUS_WORD}`,
      `${STATUS_WORD}[^。！？\\n]{0,6}${STATUS_COUNT}`,
    ].join('|'),
    'u',
  ),
  s5: /最近|刚改|改过|动过|recent|edited|changed/u,
};

function lists(ctx: ToolContext) {
  const project = ctx.input.project_id;
  const all = ctx.works
    .dated()
    .filter((w) => project === undefined || w.project_ids.includes(project));
  const published = (name: string): DatedWork[] => {
    const { start, end } = rangeFor(name, ctx);
    return all
      .filter((w) => w.published_at !== null && w.published_at >= start && w.published_at < end)
      .sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''));
  };
  const today = published('today');
  const yesterday = published('yesterday');
  const week = published('this_week');
  const recent = all.slice(0, RECENT);
  return { project, all, today, yesterday, week, recent };
}

/**
 * The works the snapshot names. Told only for counting and for what was
 * published when: a work the author describes is looked up by their words.
 */
export function namedInSnapshot(ctx: ToolContext): DatedWork[] {
  const { today, yesterday, week, recent } = lists(ctx);
  return [today, yesterday, week].flatMap((w) => w.slice(0, TITLES)).concat(recent);
}

export function snapshot(ctx: ToolContext): Snapshot {
  const to = wording(ctx.lang);
  const say = phrase(to);
  const { project, all, today, yesterday, week, recent } = lists(ctx);
  const titles = (works: readonly DatedWork[]) => works.slice(0, TITLES).map((w) => w.title);
  const list = (works: readonly DatedWork[], show: 'published' | 'status'): BotCard[] =>
    works.length === 0
      ? []
      : [{ kind: 'works', total: works.length, items: rowsOf(works, ctx), show }];
  const days = groupWorks(week, 'day', 'published', ctx);
  const statuses = groupWorks(all, 'status', 'updated', ctx);
  const data = {
    s1: { [to('今天發布')]: today.length, works: titles(today) },
    s2: { [to('昨天發布')]: yesterday.length, works: titles(yesterday) },
    s3: {
      [to('這週發布（週一起）')]: week.length,
      [to('每天')]: Object.fromEntries(days.map((d) => [d.name, d.count])),
      works: titles(week),
    },
    s4: {
      [to('全部作品')]: all.length,
      ...Object.fromEntries(statuses.map((s) => [s.name, s.count])),
    },
    s5: {
      [to('最近改過')]: recent.map((w) => ({
        title: w.title,
        status: statusName(w.status, ctx),
        updated: clockOf(Date.parse(w.updated_at), ctx.zone),
      })),
    },
  };
  return {
    text: [
      say`作品庫現況（剛剛算好的${project === undefined ? '' : '，只算目前的項目'}；s1 到 s5 是 ref，可以放在 ${'§§'} 的 cards）：`,
      JSON.stringify(data),
    ].join('\n'),
    results: [
      ['s5', list(recent, 'status')],
      ['s4', statuses.length === 0 ? [] : [{ kind: 'groups', total: all.length, rows: statuses }]],
      [
        's3',
        week.length === 0
          ? []
          : [{ kind: 'groups', total: week.length, rows: days }, ...list(week, 'published')],
      ],
      ['s2', list(yesterday, 'published')],
      ['s1', list(today, 'published')],
    ],
  };
}
