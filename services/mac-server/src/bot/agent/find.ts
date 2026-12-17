import {
  BOT_CARD_ITEMS_MAX,
  type BotCardOf,
  type BotWork,
  type Platform,
  type WorkStatus,
  type WorkType,
} from '@qiu-creator/contracts';
import { fold } from '../../memory/retrieval.js';
import { workGroupsOf } from '../../projects/project-groups.js';
import type { DatedWork } from '../../works/work-service.js';
import { hasField, missingOn } from './platform-text.js';
import { clockOf, dayOf, RANGE_HELP, rangeOf, weekOf, type Range } from './time.js';
import { ToolError, type Services, type ToolContext } from './tool.js';

export const PLATFORM_NAMES: Record<Platform, string> = {
  xiaohongshu: '小红书',
  wechat_mp: '公众号',
  douyin: '抖音',
  wechat_channels: '视频号',
};
export function platformName(p: Platform, ctx: Pick<ToolContext, 't'>): string {
  const hant = {
    xiaohongshu: '小紅書',
    wechat_mp: '公眾號',
    douyin: '抖音',
    wechat_channels: '視頻號',
  };
  const en = {
    xiaohongshu: 'Xiaohongshu',
    wechat_mp: 'WeChat Official Account',
    douyin: 'Douyin',
    wechat_channels: 'WeChat Channels',
  };
  return ctx.t(hant[p], PLATFORM_NAMES[p], en[p]);
}
export function typeName(type: WorkType, ctx: Pick<ToolContext, 't'>): string {
  const { t } = ctx;
  return {
    article: t('文章', '文章', 'Articles'),
    image: t('貼圖', '贴图', 'Image posts'),
    video: t('影片', '视频', 'Videos'),
    mixed: t('混合', '混合', 'Mixed'),
  }[type];
}
export function statusName(status: WorkStatus, ctx: Pick<ToolContext, 't'>): string {
  const { t } = ctx;
  return {
    drafting: t('草稿', '草稿', 'Drafts'),
    in_review: t('審閱中', '审核中', 'In review'),
    ready: t('待發布', '待发布', 'Ready'),
    published: t('已發布', '已发布', 'Published'),
  }[status];
}

export interface NamedProject {
  id: string;
  name: string;
}

/** The one project a name or id stands for. Never a guess: several or none is an error. */
export function projectOf(name: string, { projects }: Services): NamedProject {
  const all = projects.list();
  const wanted = fold(name);
  const exact = all.filter((p) => p.id === name || fold(p.name) === wanted);
  const found = exact.length > 0 ? exact : all.filter((p) => fold(p.name).includes(wanted));
  const [only] = found;
  if (only && found.length === 1) return { id: only.id, name: only.name };
  throw new ToolError(
    (found.length > 1
      ? `有 ${String(found.length)} 個項目都像「${name}」：`
      : `沒有叫「${name}」的項目。現有：`) +
      (found.length > 1 ? found : all).map((p) => p.name).join('、'),
  );
}

export function rangeFor(name: string, ctx: Pick<ToolContext, 'zone' | 'now'>): Range {
  const range = rangeOf(name, ctx.zone, ctx.now);
  if (range) return range;
  throw new ToolError(`看不懂日期「${name}」，沒有查詢。可用：${RANGE_HELP}。`);
}

export interface Filter {
  text?: string | undefined;
  project?: string | undefined;
  group?: string | undefined;
  type?: WorkType | undefined;
  status?: WorkStatus | undefined;
  tag?: string | undefined;
  trash?: boolean | undefined;
  date?: { of: 'published' | 'created' | 'updated'; in: string } | undefined;
  /** `22:00-06:00`: the time of day of `date.of`. */
  hours?: string | undefined;
  has_cover?: boolean | undefined;
  platform?:
    { name: Platform; field: 'title' | 'summary' | 'tags' | 'cover'; filled: boolean } | undefined;
}
export interface Found {
  works: DatedWork[];
  /** They fit, but when they were published was never recorded. */
  undated: DatedWork[];
  range: Range | null;
  project: NamedProject | null;
  /** Works the platform has no such field for, so neither filled nor empty. */
  inapplicable: number;
}

const HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-4]):([0-5]\d)$/u;

/** The works every condition fits. A condition that cannot be applied is an error, not left out. */
export async function findWorks(f: Filter, ctx: ToolContext): Promise<Found> {
  const unassigned = f.project === 'none';
  // The project that is open narrows it, unless the author says otherwise.
  const wanted = f.project ?? ctx.input.project_id ?? 'all';
  const project = unassigned || wanted === 'all' ? null : projectOf(wanted, ctx);
  const base = {
    scope: f.trash === true ? ('trash' as const) : ('active' as const),
    ...(project === null ? {} : { project_id: project.id }),
    ...(unassigned ? { unassigned: '1' as const } : {}),
    ...(f.tag === undefined ? {} : { tag: f.tag }),
  };
  const terms = f.text?.trim().split(/\s+/u).filter(Boolean) ?? [];
  let works = ctx.works.dated({ ...base, ...(terms[0] === undefined ? {} : { q: terms[0] }) });
  for (const q of terms.slice(1)) {
    const also = new Set(ctx.works.dated({ ...base, q }).map((w) => w.id));
    works = works.filter((w) => also.has(w.id));
  }
  if (f.type !== undefined) works = works.filter((w) => w.type === f.type);
  if (f.status !== undefined) works = works.filter((w) => w.status === f.status);
  if (f.group !== undefined) {
    const wanted = fold(f.group);
    works = works.filter((w) =>
      workGroupsOf(ctx.db, w.id).some((g) => fold(g.group_name).includes(wanted)),
    );
  }
  const of = f.date?.of ?? 'updated';
  const at = (w: DatedWork): string | null =>
    ({ published: w.published_at, created: w.created_at, updated: w.updated_at })[of];
  let undated: DatedWork[] = [];
  let range: Range | null = null;
  if (of === 'published') {
    works = works.filter((w) => w.status === 'published');
    undated = works.filter((w) => w.published_at === null);
    works = works.filter((w) => w.published_at !== null);
  }
  if (f.date !== undefined) {
    const within = rangeFor(f.date.in, ctx);
    range = within;
    works = works.filter((w) => {
      const when = at(w) ?? '';
      return when >= within.start && when < within.end;
    });
  }
  if (f.hours !== undefined) {
    if (f.date === undefined) throw new ToolError('hours 要和 date 一起用，才知道是哪一個時間。');
    const m = HOURS.exec(f.hours);
    if (!m) throw new ToolError('hours 的格式是 22:00-06:00。');
    const from = `${m[1] ?? ''}:${m[2] ?? ''}`;
    const to = `${m[3] ?? ''}:${m[4] ?? ''}`;
    works = works.filter((w) => {
      const time = clockOf(Date.parse(at(w) ?? ''), ctx.zone).slice(11);
      return from < to ? time >= from && time < to : time >= from || time < to;
    });
  }
  if (f.has_cover !== undefined) {
    const covers = coversOf(works, ctx);
    works = works.filter((w) => covers.has(w.id) === f.has_cover);
  }
  let inapplicable = 0;
  const field = f.platform;
  if (field !== undefined) {
    const fitting = works.filter((w) => hasField(field.name, w.type, field.field));
    inapplicable = works.length - fitting.length;
    works = fitting;
    const fits = await Promise.all(
      works.map(
        async (w) =>
          missingOn(await ctx.variants.get(w.id, field.name), w.type).includes(field.field) !==
          field.filled,
      ),
    );
    works = works.filter((_, i) => fits[i]);
  }
  return { works, undated, range, project, inapplicable };
}

/** Cover versions of the works that have one. Opens each file, a page at a time. */
function coversOf(works: readonly DatedWork[], ctx: Services): Map<string, string> {
  const out = new Map<string, string>();
  for (let n = 0; n < works.length; n += 50)
    for (const item of ctx.works.list({ ids: works.slice(n, n + 50).map((w) => w.id) }).items)
      if (item.card_image) out.set(item.id, item.card_image.version);
  return out;
}

/** Works as rows of a card. `project`: the one the card is about. */
export function rowsOf(
  works: readonly DatedWork[],
  ctx: Services,
  project: NamedProject | null = null,
): BotWork[] {
  const shown = works.slice(0, BOT_CARD_ITEMS_MAX);
  const covers = coversOf(shown, ctx);
  const names = new Map(ctx.projects.list().map((p) => [p.id, p.name]));
  return shown.map((w) => {
    const id = project?.id ?? w.project_ids[0];
    const name = id === undefined ? undefined : names.get(id);
    const version = covers.get(w.id);
    return {
      id: w.id,
      title: w.title,
      type: w.type,
      status: w.status,
      cover: version === undefined ? null : { version },
      project: id === undefined || name === undefined ? null : { id, name },
      published_at: w.published_at,
      updated_at: w.updated_at,
    };
  });
}

/** One work as a row, or null once it is gone. */
export function rowOf(id: string, ctx: Services): BotWork | null {
  const work = ctx.works.dated({ ids: [id] })[0];
  return work === undefined ? null : (rowsOf([work], ctx)[0] ?? null);
}

export type GroupBy = 'project' | 'type' | 'status' | 'day' | 'week' | 'month' | 'tag';
type Row = BotCardOf<'groups'>['rows'][number];

/** Groups by date carry it as their `id`: 「2026-12-14」, 「2026-12」. */
export const isDated = (by: GroupBy): boolean => by === 'day' || by === 'week' || by === 'month';

const WEEKDAYS = {
  zh: ['日', '一', '二', '三', '四', '五', '六'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};
type Names = Pick<ToolContext, 't' | 'zone' | 'now'>;

/** 「12/14」, with the year when it is not this one. */
const shortDay = (day: string, { zone, now }: Names): string =>
  (day.slice(0, 4) === dayOf(now, zone).slice(0, 4) ? day.slice(5) : day).replaceAll('-', '/');
/** What a group by date is called; `day` is its day, or the Monday of its week. */
export function dateGroupName(by: 'day' | 'week' | 'month', day: string, ctx: Names): string {
  const { t } = ctx;
  const start = Date.parse(`${day}T00:00:00Z`);
  if (by === 'week') {
    const sunday = new Date(start + 6 * 86_400_000).toISOString().slice(0, 10);
    return `${shortDay(day, ctx)}–${shortDay(sunday, ctx)}`;
  }
  if (by === 'month') {
    const [year = '', month = ''] = day.split('-');
    const name = `${year}年${String(Number(month))}月`;
    return t(name, name, `${month}/${year}`);
  }
  const at = new Date(start).getUTCDay();
  const zh = WEEKDAYS.zh[at] ?? '';
  return `${shortDay(day, ctx)} ${t(`週${zh}`, `周${zh}`, WEEKDAYS.en[at] ?? '')}`;
}

/** How many of each, most first; dates in order. Nothing is left out: no project is a row too. */
export function groupWorks(
  works: readonly DatedWork[],
  by: GroupBy,
  of: 'published' | 'created' | 'updated',
  ctx: ToolContext,
): Row[] {
  const { t, zone } = ctx;
  const projects = new Map(ctx.projects.list().map((p) => [p.id, p.name]));
  const keys = (w: DatedWork): [string | null, string][] => {
    const date = { published: w.published_at, created: w.created_at, updated: w.updated_at }[of];
    // Not yet published, or when was never recorded: a group of its own.
    if (isDated(by) && date === null)
      return [[null, t('沒有發布時間', '没有发布时间', 'No publishing date')]];
    const when = Date.parse(date ?? '');
    switch (by) {
      case 'type':
        return [[w.type, typeName(w.type, ctx)]];
      case 'status':
        return [[w.status, statusName(w.status, ctx)]];
      case 'tag':
        return w.tags.length === 0
          ? [[null, t('沒有標籤', '没有标签', 'No tag')]]
          : w.tags.map((tag) => [tag, tag]);
      case 'project': {
        const own = w.project_ids.flatMap((id): [string, string][] => {
          const name = projects.get(id);
          return name === undefined ? [] : [[id, name]];
        });
        return own.length === 0 ? [[null, t('未歸項目', '未归项目', 'No project')]] : own;
      }
      case 'day':
        return [[dayOf(when, zone), dateGroupName(by, dayOf(when, zone), ctx)]];
      case 'week':
        return [[weekOf(when, zone), dateGroupName(by, weekOf(when, zone), ctx)]];
      case 'month':
        return [[dayOf(when, zone).slice(0, 7), dateGroupName(by, dayOf(when, zone), ctx)]];
    }
  };
  const rows = new Map<string | null, Row>();
  for (const w of works)
    for (const [id, name] of keys(w)) {
      const row = rows.get(id) ?? { id, name, count: 0, work_ids: [] };
      row.count += 1;
      if (row.work_ids.length < BOT_CARD_ITEMS_MAX) row.work_ids.push(w.id);
      rows.set(id, row);
    }
  const dates = isDated(by);
  return [...rows.values()].sort((a, b) =>
    dates
      ? // Without a date comes last.
        Number(a.id === null) - Number(b.id === null) || (a.id ?? '').localeCompare(b.id ?? '')
      : b.count - a.count || a.name.localeCompare(b.name),
  );
}
