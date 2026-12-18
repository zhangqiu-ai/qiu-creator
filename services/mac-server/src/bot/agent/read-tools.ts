import {
  AssetKindSchema,
  PlatformSchema,
  ProjectRulesSchema,
  PublishFieldSchema,
  WorkStatusSchema,
  WorkTypeSchema,
  type BotCard,
  type MemoryUse,
} from '@qiu-creator/contracts';
import { lineChanges, splitLines } from '@qiu-creator/domain';
import { z } from 'zod';
import { fold } from '../../memory/retrieval.js';
import { groupsOf, workGroupsOf } from '../../projects/project-groups.js';
import { isTypedWork } from '../../works/typed-media.js';
import type { DatedWork } from '../../works/work-service.js';
import { describeReminder } from '../reminder-tools.js';
import { calculate } from './calculate.js';
import { WEB_TOOLS } from './web-tools.js';
import { namedInSnapshot } from './snapshot.js';
import {
  findWorks,
  groupWorks,
  isDated,
  platformName,
  projectOf,
  rangeFor,
  rowsOf,
  rowOf,
  type Found,
} from './find.js';
import { checkedField, descriptionOn, hasDescription, platformsFor } from './platform-text.js';
import { clockOf, RANGE_HELP, weekdayOf } from './time.js';
import { tool, ToolError, type ToolContext, type ToolOutcome } from './tool.js';

/** Works the model sees at once; the card may hold more. */

/**
 * A search for the whole title of a work the model only saw in the snapshot,
 * when nobody in the conversation named it (QC-289): the author described a
 * work, and several may fit. Looked up by their words, they choose.
 */
function onlyFromSnapshot(text: string | undefined, ctx: ToolContext): void {
  if (text === undefined) return;
  const asked = fold(text).replace(/\s+/gu, '');
  if (asked.length < 2) return;
  const historyIds = new Set<string>();
  const historyTitles: string[] = [];
  const addWork = (id: string | null | undefined, title: string | null | undefined): void => {
    if (id) historyIds.add(id);
    if (title) historyTitles.push(title);
  };
  for (const t of ctx.history) {
    addWork(t.work_id, t.work_title);
    for (const u of t.memory_used ?? []) {
      if (u.kind === 'work') addWork(u.id, u.title);
    }
    for (const r of t.results ?? []) addWork(r.id, r.title);
    for (const c of t.cards ?? []) {
      switch (c.kind) {
        case 'works':
        case 'choices':
          for (const w of c.items) addWork(w.id, w.title);
          break;
        case 'platforms':
        case 'edit':
          addWork(c.work.id, c.work.title);
          break;
        case 'done':
          if (c.work !== null) addWork(c.work.id, c.work.title);
          break;
        case 'confirmation':
          for (const w of c.works) addWork(w.id, w.title);
          break;
        default:
          break;
      }
    }
  }
  const said = fold(
    [ctx.words, ctx.asked, ...ctx.history.flatMap((t) => [t.text, t.reply]), ...historyTitles].join(
      '\n',
    ),
  ).replace(/\s+/gu, '');
  const seen = namedInSnapshot(ctx).find((w) => {
    const title = fold(w.title).replace(/\s+/gu, '');
    return (
      w.id !== ctx.openWork &&
      !ctx.found.has(w.id) &&
      !historyIds.has(w.id) &&
      title.length >= 2 &&
      asked.includes(title) &&
      !said.includes(title)
    );
  });
  if (seen === undefined) return;
  throw new ToolError(
    ctx.t(
      `作者沒有說《${seen.title}》，它只是作品庫現況裡的一篇。用作者自己描述的詞查；有好幾篇符合，就列出來請作者選。`,
      `作者没有说《${seen.title}》，它只是作品库现况里的一篇。用作者自己描述的词查；有好几篇符合，就列出来请作者选。`,
      `The author did not name “${seen.title}”; it is only in the snapshot of the library. Look up the author's own words, and if several works fit, let them choose.`,
    ),
  );
}

const SHOWN = 20;
/** Characters of a text at once. */
const TEXT = 30_000;
const name = z.string().trim().min(1).max(200);
const date = z.string().trim().min(1).max(40);
/** Told in full once; the other tools point there. */
const SAME_RANGE = '寫法同 works_find 的 date.in';
const workId = z.uuid().describe('作品 id，只能用工具或對話裡給過的');

const when = (iso: string | null, ctx: ToolContext): string | null =>
  iso === null ? null : clockOf(Date.parse(iso), ctx.zone);

/** The work, if it is there to be worked on. */
export function workOf(id: string, ctx: ToolContext) {
  if (ctx.works.dated({ ids: [id] }).length === 0)
    throw new ToolError(
      ctx.works.dated({ ids: [id], scope: 'trash' }).length > 0
        ? '這件作品在回收站裡，要先還原。'
        : '沒有這件作品。先用 works_find 找，不要自己寫 id。',
    );
  return ctx.works.get(id);
}

/** Plain text of a work: description for image/video works, markdown for articles. */
export function bodyTextOf(work: {
  type: string;
  markdown: string;
  description?: string | null;
}): string {
  return isTypedWork(work.type) ? (work.description ?? '') : work.markdown;
}

/** A day or a week ago a publish time was always recorded. */
const RECENT_MS = 8 * 86_400_000;
/**
 * Whether the works without a publish time could belong to the answer. They
 * were published before times were recorded, so not in a range that begins
 * after the first record, nor in one that is about these days (QC-289).
 */
function couldBeIn({ range, undated }: Found, ctx: ToolContext): boolean {
  if (range === null || undated.length === 0) return undated.length > 0;
  const start = Date.parse(range.start);
  if (start > ctx.now - RECENT_MS) return false;
  const first = ctx.works
    .dated()
    .flatMap((w) => (w.published_at === null ? [] : [Date.parse(w.published_at)]));
  return first.length === 0 || start < Math.min(...first);
}

const find = tool({
  name: 'works_find',
  label: (t) => t('查作品', '查作品', 'Look up works'),
  level: 'read',
  covers: ['works_search'],
  description: [
    '查作品庫：找、數、排序、分組、比較都用這個。條件全部同時成立；只給作者說到的條件。',
    '「發了」「發布」看 date.of=published；「新建、開了」看 created；「改過、動過、多久沒動」看 updated。「作品」「東西」包含所有類型，不要自己加 type。',
    'text 查標題、標籤和正文，支援簡繁與拼音；用最有辨識度的幾個字，找不到就換更短的詞或同義詞再查。只找一篇來讀或改時加 include_text=true，剛好 1 件就會附上正文。',
    '數量以 total 為準；items 只有前幾件。比較兩段時間就查兩次。groups 用 group_by 取得。',
  ].join('\n'),
  schema: z.strictObject({
    text: name.optional().describe('用空格分開的詞要同時出現'),
    project: name.optional().describe('項目名稱；all=所有項目，none=沒有歸到項目的'),
    group: name.optional().describe('項目裡的分組或系列名稱'),
    type: WorkTypeSchema.optional().describe('article 文章、image 貼圖、video 影片、mixed 混合'),
    status: WorkStatusSchema.optional().describe(
      'drafting 草稿、in_review 審閱中、ready 待發布（可以發的）、published 已發布',
    ),
    tag: name.optional(),
    date: z
      .strictObject({
        of: z.enum(['published', 'created', 'updated']),
        in: date.describe(RANGE_HELP),
      })
      .optional(),
    hours: z.string().optional().describe('一天裡的時段，例如 00:00-06:00；要和 date 一起用'),
    has_cover: z.boolean().optional(),
    platform: z
      .strictObject({
        name: PlatformSchema,
        field: PublishFieldSchema,
        filled: z.boolean(),
      })
      .optional()
      .describe('某平台的 title、summary（描述或摘要）、tags、cover 填了沒有'),
    trash: z.boolean().optional().describe('true 只查回收站'),
    sort: z.enum(['newest', 'oldest', 'title']).default('newest').describe('依 sort_by 的時間'),
    sort_by: z.enum(['published', 'created', 'updated']).optional(),
    group_by: z.enum(['project', 'type', 'status', 'day', 'week', 'month', 'tag']).optional(),
    limit: z.int().min(1).max(SHOWN).default(10),
    include_text: z
      .boolean()
      .optional()
      .describe('只找一篇來讀或改時給 true：剛好找到 1 件就會一併附上正文'),
  }),
  run: async (input, ctx): Promise<ToolOutcome> => {
    const { limit, sort, group_by, include_text, ...filter } = input;
    onlyFromSnapshot(input.text, ctx);
    const found = await findWorks(filter, ctx);
    const by =
      input.sort_by ??
      input.date?.of ??
      (input.status === 'published' ? ('published' as const) : ('updated' as const));
    const key = (w: DatedWork): string =>
      ({ published: w.published_at, created: w.created_at, updated: w.updated_at })[by] ?? '';
    const works = [...found.works].sort((a, b) =>
      sort === 'title'
        ? a.title.localeCompare(b.title, 'zh')
        : sort === 'newest'
          ? key(b).localeCompare(key(a))
          : // Without a date is neither new nor old.
            (key(a) || '9').localeCompare(key(b) || '9'),
    );
    const names = new Map(ctx.projects.list().map((p) => [p.id, p.name]));
    const q = input.text?.split(/\s+/u)[0];
    const shown = works.slice(0, limit);
    const matches = new Map(
      q === undefined || shown.length === 0
        ? []
        : ctx.works
            .list({ ids: shown.map((w) => w.id), q, ...(input.trash ? { scope: 'trash' } : {}) })
            .items.map((i) => [i.id, i.match_excerpt ?? undefined]),
    );
    const groups = group_by === undefined ? null : groupWorks(works, group_by, by, ctx);
    const cards: BotCard[] = [];
    if (groups !== null)
      cards.push({ kind: 'groups', total: works.length, rows: groups.filter((g) => g.count > 0) });
    if (works.length > 0) {
      const rows = rowsOf(works, ctx, found.project);
      cards.push(
        {
          kind: 'works',
          total: works.length,
          items: rows,
          show: by === 'published' ? 'published' : 'status',
        },
        { kind: 'choices', items: rows },
      );
    }
    const undated = couldBeIn(found, ctx) ? found.undated.length : 0;
    const dateless =
      group_by !== undefined && isDated(group_by)
        ? (groups?.find((g) => g.id === null)?.count ?? 0)
        : 0;
    const single = include_text === true && !input.trash && works.length === 1 ? works[0] : null;
    const inlined =
      single == null
        ? null
        : (() => {
            const full = workOf(single.id, ctx);
            const bodyText = bodyTextOf(full);
            const slice = bodyText.slice(0, TEXT);
            const whole = slice.length === bodyText.length;
            const used: MemoryUse = {
              kind: 'work',
              id: full.id,
              title: full.title,
              revision: full.current_revision_id,
            };
            return {
              id: full.id,
              body: {
                tags: full.tags,
                groups: workGroupsOf(ctx.db, full.id).map((g) => g.group_name),
                chars: countChars(bodyText),
                versions: ctx.works.revisions(full.id).length,
                text: slice,
                ...(whole ? {} : { from: 0, next_from: slice.length, total: bodyText.length }),
              },
              outcome: {
                used: [used],
                ...(whole ? { seen: { id: full.id, revision: full.current_revision_id } } : {}),
                work: { id: full.id, title: full.title, revision: full.current_revision_id },
              },
            };
          })();
    return {
      data: {
        total: works.length,
        ...(groups === null
          ? {}
          : {
              groups: groups.map((g) => ({
                name: g.name,
                ...(group_by !== undefined && isDated(group_by) ? { date: g.id } : {}),
                count: g.count,
              })),
            }),
        items: shown.map((w) => ({
          id: w.id,
          title: w.title,
          type: w.type,
          status: w.status,
          projects: w.project_ids.flatMap((id) => names.get(id) ?? []),
          ...(w.status === 'published'
            ? {
                published:
                  when(w.published_at, ctx) ?? ctx.t('沒有記錄', '没有记录', 'not recorded'),
              }
            : {}),
          created: when(w.created_at, ctx),
          updated: when(w.updated_at, ctx),
          ...(matches.get(w.id) === undefined ? {} : { match: matches.get(w.id) }),
          ...(inlined?.id === w.id ? inlined.body : {}),
        })),
        more: works.length - shown.length,
        applied: { ...filter, ...(found.project ? { project: found.project.name } : {}) },
        ...(found.range === null
          ? {}
          : { from: when(found.range.start, ctx), before: when(found.range.end, ctx) }),
        ...(undated > 0
          ? {
              published_without_record: undated,
              note: `另有 ${String(undated)} 件已發布，但沒有發布時間的記錄，沒算進 total。可能正好在這段時間裡，回答時順帶說一句。`,
            }
          : {}),
        ...(dateless > 0
          ? {
              without_date: dateless,
              date_note: `其中 ${String(dateless)} 件沒有發布時間，另成一組。回答時順帶說一句。`,
            }
          : {}),
        ...(found.inapplicable > 0
          ? {
              not_applicable: `${String(found.inapplicable)} 件沒算進 total：影片只發抖音和視頻號；小紅書的文章直接用正文，沒有描述這一欄。`,
            }
          : {}),
        ...(works.length === 0 && q !== undefined
          ? { hint: '沒有符合的。換更短的詞、同義詞或放寬條件再查一次，再說找不到。' }
          : {}),
      },
      cards,
      ...(inlined === null ? {} : inlined.outcome),
      ...(found.range === null
        ? {}
        : { range: { start: found.range.start, end: found.range.end, timezone: ctx.zone } }),
      undated,
      detail: String(works.length),
    };
  },
});

const read = tool({
  name: 'work_read',
  label: (t) => t('讀作品', '读作品', 'Read a work'),
  level: 'read',
  covers: ['work_get', 'work_revisions'],
  description:
    '讀一件作品：正文（貼圖與影片為描述）、字數、狀態、標籤、項目、分組、已連結素材、最近版本與時間。要引用、摘要、改寫或回答內容問題前先讀，不要憑標題猜。很長時分段，用 from 繼續。',
  schema: z.strictObject({
    work_id: workId,
    from: z.int().min(0).default(0).describe('從第幾個字開始'),
  }),
  run: ({ work_id, from }, ctx) => {
    const work = workOf(work_id, ctx);
    const [dates] = ctx.works.dated({ ids: [work_id] });
    const bodyText = bodyTextOf(work);
    const text = bodyText.slice(from, from + TEXT);
    const row = rowOf(work_id, ctx);
    const whole = from === 0 && text.length === bodyText.length;
    const allRevisions = ctx.works.revisions(work.id);
    const linkedAssets = ctx.assets.workAssets(work.id);
    const used: MemoryUse = {
      kind: 'work',
      id: work.id,
      title: work.title,
      revision: work.current_revision_id,
    };
    return {
      data: {
        id: work.id,
        title: work.title,
        type: work.type,
        status: work.status,
        tags: work.tags,
        projects: ctx.projects
          .list()
          .filter((p) => work.project_ids?.includes(p.id))
          .map((p) => p.name),
        groups: workGroupsOf(ctx.db, work.id).map((g) => g.group_name),
        created: when(work.created_at, ctx),
        updated: when(work.updated_at, ctx),
        ...(work.status === 'published'
          ? {
              published:
                when(dates?.published_at ?? null, ctx) ??
                ctx.t('沒有記錄', '没有记录', 'not recorded'),
            }
          : {}),
        chars: countChars(bodyText),
        versions: allRevisions.length,
        ...(allRevisions.length > 0
          ? {
              recent_revisions: allRevisions.slice(0, 5).map((r) => ({
                revision_id: r.revision_id,
                at: when(r.created_at, ctx),
                by: r.agent?.name ?? (r.source === 'ai_accepted' ? 'AI' : r.source),
              })),
            }
          : {}),
        ...(linkedAssets.length > 0
          ? {
              assets: linkedAssets.map((a) => ({
                id: a.asset.id,
                role: a.role,
                name: a.asset.display_name || a.asset.original_name || a.asset.kind,
                kind: a.asset.kind,
              })),
            }
          : {}),
        text,
        ...(whole ? {} : { from, next_from: from + text.length, total: bodyText.length }),
      },
      used: [used],
      ...(whole ? { seen: { id: work.id, revision: work.current_revision_id } } : {}),
      work: { id: work.id, title: work.title, revision: work.current_revision_id },
      ...(row === null
        ? {}
        : { cards: [{ kind: 'works', total: 1, items: [row], show: 'status' }] }),
      detail: work.title,
    };
  },
});

/** Characters an author counts: without markup, pictures and spaces. */
export function countChars(markdown: string): number {
  return Array.from(
    markdown
      .replace(/^---\n[\s\S]*?\n---(?:\n|$)/u, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
      .replace(/[#*_>`~\s]/gu, ''),
  ).length;
}

const history = tool({
  name: 'work_history',
  label: (t) => t('看版本', '看版本', 'Look at versions'),
  level: 'read',
  covers: ['work_revisions', 'work_diff'],
  description: '一件作品的版本，新的在前。給 revision_id 時，比較那一版和現在差在哪裡。',
  schema: z.strictObject({ work_id: workId, revision_id: z.uuid().optional() }),
  run: ({ work_id, revision_id }, ctx) => {
    const work = workOf(work_id, ctx);
    if (revision_id !== undefined) {
      const old = ctx.works.revision(work_id, revision_id);
      return {
        data: {
          title: work.title,
          compared_with: when(old.created_at, ctx),
          changes: lineChanges(splitLines(old.markdown), splitLines(work.markdown))
            .slice(0, 40)
            .map((c) => ({ removed: c.removed.join('\n'), added: c.added.join('\n') })),
        },
        detail: work.title,
      };
    }
    const all = ctx.works.revisions(work_id);
    return {
      data: {
        title: work.title,
        total: all.length,
        versions: all.slice(0, SHOWN).map((r) => ({
          revision_id: r.revision_id,
          at: when(r.created_at, ctx),
          by: r.agent?.name ?? (r.source === 'ai_accepted' ? 'AI' : r.source),
        })),
      },
      detail: work.title,
    };
  },
});

const platforms = tool({
  name: 'platform_check',
  label: (t) => t('核對平台資料', '核对平台资料', 'Check platform data'),
  level: 'read',
  covers: ['variant_get', 'variant_checklist', 'platform_rules'],
  description: '一件作品在各平台的標題、描述或摘要、標籤、封面，還缺什麼、超過什麼限制、能不能發。',
  schema: z.strictObject({
    work_id: workId,
    platforms: z
      .array(PlatformSchema)
      .min(1)
      .max(4)
      .optional()
      .describe('不給就是這件作品會發的全部平台：影片是抖音和視頻號，其他是四個'),
  }),
  run: async ({ work_id, platforms: wanted }, ctx) => {
    const work = workOf(work_id, ctx);
    const { platforms: names, note } = platformsFor(work.type, wanted);
    const rows = await Promise.all(
      names.map(async (p) => ({
        view: await ctx.variants.get(work_id, p),
        check: await ctx.variants.checklist(work_id, p, ctx.accounts()),
      })),
    );
    const row = rowOf(work_id, ctx);
    return {
      data: {
        title: work.title,
        ...note,
        platforms: rows.map(({ view, check }) => ({
          platform: view.platform,
          name: platformName(view.platform, ctx),
          title: view.title,
          // Nothing to fill in for an article on 小紅書: its text is what is shown.
          ...(hasDescription(view.platform, work.type)
            ? { description: descriptionOn(view, work.type) }
            : {}),
          tags: view.tags,
          has_cover: view.cover !== null,
          blocking: check.counts.blocking,
          problems: check.items
            .filter((i) => i.level !== 'ok')
            .map((i) => ({
              field: checkedField(check, work.type, i.id),
              level: i.level,
              problem: i.code,
              ...(i.limit === null ? {} : { limit: i.limit, actual: i.actual }),
              ...(i.placeholders === undefined ? {} : { left_for_author: i.placeholders }),
            })),
        })),
      },
      ...(row === null
        ? {}
        : {
            cards: [
              {
                kind: 'platforms',
                work: row,
                platforms: rows.map(({ view, check }) => ({
                  platform: view.platform,
                  title: view.title,
                  summary: descriptionOn(view, work.type),
                  tags: view.tags,
                  missing: check.items.flatMap((i) => {
                    const field = checkedField(check, work.type, i.id);
                    return i.level !== 'ok' && i.code === 'missing' && field !== 'account'
                      ? [field]
                      : [];
                  }),
                })),
              },
            ],
          }),
      work: { id: work.id, title: work.title, revision: work.current_revision_id },
      detail: work.title,
    };
  },
});

const projects = tool({
  name: 'projects_list',
  label: (t) => t('查項目', '查项目', 'Look up projects'),
  level: 'read',
  covers: ['projects_list', 'project_get'],
  description:
    '所有項目：作品數、各狀態數量、最近一次更新、分組或系列（依順序）。問哪個項目最久沒更新、系列有哪幾集也用這個。',
  schema: z.strictObject({ project: name.optional().describe('只看這個項目，含分組裡的作品') }),
  run: ({ project }, ctx) => {
    const only = project === undefined ? null : projectOf(project, ctx);
    const rows = ctx.projects
      .list()
      .filter((p) => (only === null ? !p.archived : p.id === only.id))
      .map((p) => {
        const works = ctx.works.dated({ project_id: p.id });
        return { p, works, summary: ctx.projects.summary(p.id), groups: groupsOf(ctx.db, p.id) };
      });
    const titles = new Map(rows.flatMap((r) => r.works.map((w) => [w.id, w.title])));
    const byAge = [...rows].sort((a, b) =>
      (a.summary.last_updated_at ?? '').localeCompare(b.summary.last_updated_at ?? ''),
    );
    return {
      data: {
        total: rows.length,
        projects: rows.map(({ p, summary, groups }) => ({
          name: p.name,
          ...(p.archived ? { archived: true } : {}),
          ...(p.description ? { description: p.description } : {}),
          works: p.work_count,
          by_status: summary.by_status,
          last_updated:
            when(summary.last_updated_at, ctx) ?? ctx.t('還沒有作品', '还没有作品', 'no works yet'),
          groups: groups.map((g) => ({
            name: g.name,
            series: g.ordered,
            works: only === null ? g.work_ids.length : g.work_ids.map((id) => titles.get(id)),
          })),
        })),
      },
      cards: [
        {
          kind: 'dates',
          rows: byAge.map(({ p, works, summary }) => ({
            id: p.id,
            name: p.name,
            last_at: summary.last_updated_at,
            work_ids: works.slice(0, 50).map((w) => w.id),
          })),
        },
        {
          kind: 'groups',
          total: ctx.works.dated().length,
          rows: rows
            .filter((r) => r.works.length > 0)
            .sort((a, b) => b.works.length - a.works.length)
            .map(({ p, works }) => ({
              id: p.id,
              name: p.name,
              count: works.length,
              work_ids: works.slice(0, 50).map((w) => w.id),
            })),
        },
      ],
      detail: only?.name ?? String(rows.length),
    };
  },
});

const assets = tool({
  name: 'assets_find',
  label: (t) => t('找素材', '找素材', 'Look up assets'),
  level: 'read',
  covers: ['assets_search', 'asset_get'],
  description:
    '查素材庫的圖片、影片、音訊和檔案：檔名、標籤、備註、圖中文字、影片內容都能搜。數量以 total 為準。',
  schema: z.strictObject({
    text: name.optional(),
    kind: AssetKindSchema.optional(),
    project: name.optional(),
    added: date.optional().describe(`加入素材庫的時間，${SAME_RANGE}`),
    used: z.boolean().optional().describe('true 有作品用到，false 還沒用過'),
    limit: z.int().min(1).max(SHOWN).default(10),
  }),
  run: ({ text, kind, project, added, used, limit }, ctx) => {
    const range = added === undefined ? null : rangeFor(added, ctx);
    const inside = project === undefined ? null : projectOf(project, ctx);
    const page = ctx.assets.list({
      ...(text === undefined ? {} : { q: text }),
      ...(kind === undefined ? {} : { kind }),
      ...(inside === null ? {} : { project_id: inside.id }),
      ...(range === null
        ? {}
        : {
            created_from: range.start,
            // The query includes its end.
            created_to: new Date(Date.parse(range.end) - 1).toISOString(),
          }),
      ...(used === undefined ? {} : { referenced: used ? 'true' : 'false' }),
      limit: 50,
    });
    const label = (a: (typeof page.items)[number]): string =>
      a.display_name || a.original_name || a.kind;
    return {
      data: {
        total: page.total,
        items: page.items.slice(0, limit).map((a) => ({
          id: a.id,
          name: label(a),
          kind: a.kind,
          added: when(a.created_at, ctx),
          ...(a.tags?.length ? { tags: a.tags } : {}),
          ...(a.note ? { note: a.note.slice(0, 200) } : {}),
          ...(a.matches?.[0] ? { match: a.matches[0].snippet.slice(0, 200) } : {}),
        })),
        more: Math.max(0, page.total - limit),
      },
      cards:
        page.total === 0
          ? []
          : [
              {
                kind: 'assets',
                total: page.total,
                items: page.items.map((a) => ({
                  id: a.id,
                  name: label(a),
                  kind: a.kind,
                  has_thumbnail: a.thumbnail_status === 'ready',
                })),
              },
            ],
      detail: String(page.total),
    };
  },
});

const similarAssets = tool({
  name: 'assets_similar',
  label: (t) => t('找相似素材與規則', '找相似素材与规则', 'Find similar assets and rules'),
  level: 'read',
  covers: [
    'asset_find_similar',
    'work_generated_images',
    'projects_suggest',
    'project_rules_preview',
  ],
  description:
    '找與指定素材視覺或語意相似的素材、查看作品產生過的 AI 配圖，或依項目規則建議作品歸類、預覽項目規則命中的作品。',
  schema: z
    .strictObject({
      asset_id: z.uuid().optional().describe('找與這張素材相似的素材'),
      generated_for_work_id: workId.optional().describe('查這件作品產生過的 AI 配圖'),
      suggest_projects_for_work_id: workId
        .optional()
        .describe('依項目規則建議這件作品適合放進哪些項目'),
      preview_rules_project: name.optional().describe('預覽這個項目的規則會命中哪些作品'),
      rules: ProjectRulesSchema.optional().describe(
        '配合 preview_rules_project 預覽新規則；不給就用項目目前的規則',
      ),
      limit: z.int().min(1).max(SHOWN).default(10),
    })
    .refine(
      (v) =>
        v.asset_id !== undefined ||
        v.generated_for_work_id !== undefined ||
        v.suggest_projects_for_work_id !== undefined ||
        v.preview_rules_project !== undefined,
      '至少要給 asset_id、generated_for_work_id、suggest_projects_for_work_id 或 preview_rules_project 之一',
    ),
  run: async (input, ctx): Promise<ToolOutcome> => {
    const cards: BotCard[] = [];
    const data: Record<string, unknown> = {};
    if (input.asset_id !== undefined) {
      const sim = await ctx.assets.similar(input.asset_id, { limit: input.limit });
      data['similar'] = sim.items.map((x) => ({
        id: x.asset.id,
        name: x.asset.display_name || x.asset.original_name || x.asset.kind,
        kind: x.asset.kind,
        score: round(x.score),
      }));
      if (sim.items.length > 0) {
        cards.push({
          kind: 'assets',
          total: sim.items.length,
          items: sim.items.map((x) => ({
            id: x.asset.id,
            name: x.asset.display_name || x.asset.original_name || x.asset.kind,
            kind: x.asset.kind,
            has_thumbnail: x.asset.thumbnail_status === 'ready',
          })),
        });
      }
    }
    if (input.generated_for_work_id !== undefined) {
      workOf(input.generated_for_work_id, ctx);
      const gen = ctx.assets.generatedFor(input.generated_for_work_id, {
        limit: input.limit,
      });
      data['generated_images'] = gen.map((a) => ({
        id: a.id,
        name: a.display_name || a.original_name || a.kind,
        created: when(a.created_at, ctx),
      }));
      if (gen.length > 0) {
        cards.push({
          kind: 'assets',
          total: gen.length,
          items: gen.map((a) => ({
            id: a.id,
            name: a.display_name || a.original_name || a.kind,
            kind: a.kind,
            has_thumbnail: a.thumbnail_status === 'ready',
          })),
        });
      }
    }
    if (input.suggest_projects_for_work_id !== undefined) {
      workOf(input.suggest_projects_for_work_id, ctx);
      data['suggested_projects'] = ctx.projectRules
        .forWork(input.suggest_projects_for_work_id)
        .map((m) => ({
          project: m.project_name,
          score: round(m.score),
          outcome: m.outcome,
        }));
    }
    if (input.preview_rules_project !== undefined) {
      const named = projectOf(input.preview_rules_project, ctx);
      const p = ctx.projects.get(named.id);
      const rules = input.rules ?? p.rules ?? ProjectRulesSchema.parse({});
      const preview = ctx.projectRules.preview(p.id, { rules, limit: input.limit });
      data['rules_preview'] = {
        project: p.name,
        items: preview.items.map((i) => ({
          work_id: i.work_id,
          title: i.title,
          score: round(i.score),
          outcome: i.outcome,
          member: i.member,
        })),
      };
    }
    return {
      data,
      ...(cards.length > 0 ? { cards } : {}),
    };
  },
});

const jobs = tool({
  name: 'jobs_list',
  label: (t) => t('查任務', '查任务', 'Look up jobs'),
  level: 'read',
  covers: ['jobs_list', 'job_get', 'job_wait'],
  description: '最近的背景任務：匯入素材和 AI 任務，進行中、成功或失敗，失敗的原因。',
  schema: z.strictObject({
    status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
    limit: z.int().min(1).max(SHOWN).default(10),
  }),
  run: ({ status, limit }, ctx) => {
    const ai = ctx.ai
      .list({ limit: 100 })
      .items.filter(
        (j) => j.action !== 'conversation' && (status === undefined || j.status === status),
      );
    const title = (id: string | null): string | undefined =>
      id === null ? undefined : ctx.works.dated({ ids: [id] })[0]?.title;
    const imports = ctx.db
      .prepare<
        [string | null, string | null, number],
        { id: string; method: string; status: string; error: string | null; updated_at: string }
      >(
        `SELECT id,method,status,error,updated_at FROM import_jobs
         WHERE (? IS NULL OR status=?) ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(status ?? null, status ?? null, limit);
    return {
      data: {
        ai: ai.slice(0, limit).map((j) => ({
          what: j.task?.type ?? j.action,
          status: j.status,
          work: title(j.work_id),
          model: j.model,
          at: when(j.updated_at, ctx),
          ...(j.error === null || j.status !== 'failed' ? {} : { error: j.error }),
        })),
        imports: imports.map((j) => ({
          id: j.id,
          method: j.method,
          status: j.status,
          at: when(j.updated_at, ctx),
          ...(j.error === null ? {} : { error: j.error }),
        })),
      },
    };
  },
});

const costs = tool({
  name: 'ai_costs',
  label: (t) => t('查 AI 花費', '查 AI 花费', 'Look up AI costs'),
  level: 'read',
  covers: [],
  description: '某個月的 AI 花費估算（美元）、各供應商次數與用量、每月提醒金額。只能按月查。',
  schema: z.strictObject({
    month: z
      .string()
      .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u)
      .optional()
      .describe('例如 2026-12；不給就是這個月'),
  }),
  run: ({ month }, ctx) => {
    const usage = ctx.ai.usage(month);
    const spent = usage.budget.spent_usd;
    return {
      data: {
        month: usage.month,
        spent_usd: round(spent),
        reminder_usd: usage.budget.budget_usd,
        providers: usage.by_provider.map((p) => ({
          provider: p.provider,
          calls: p.jobs,
          cost_usd: round(p.cost_usd),
          without_price: p.unpriced_jobs,
        })),
        note: '是依公開價格的估算，不是帳單；without_price 的次數沒有算錢。',
      },
      cards: [
        {
          kind: 'stats',
          rows: [
            {
              name: ctx.t('AI 花費', 'AI 花费', 'AI cost'),
              value: round(spent),
              text: `$${spent.toFixed(2)}`,
            },
          ],
        },
      ],
      detail: `$${spent.toFixed(2)}`,
    };
  },
});
const round = (n: number): number => Math.round(n * 10_000) / 10_000;

const DAYS = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
const time = tool({
  name: 'time_range',
  label: (t) => t('看日期', '看日期', 'Work out dates'),
  level: 'read',
  covers: [],
  description: '現在的時間，或一段日期從哪天到哪天、有幾天。日期不要自己推算。',
  schema: z.strictObject({ range: date.optional().describe(SAME_RANGE) }),
  run: ({ range: wanted }, ctx) => {
    const day = (ms: number): string =>
      `${clockOf(ms, ctx.zone)} ${DAYS[weekdayOf(ms, ctx.zone)] ?? ''}`;
    const range = wanted === undefined ? null : rangeFor(wanted, ctx);
    const past =
      range === null ? 0 : Math.min(ctx.now, Date.parse(range.end)) - Date.parse(range.start);
    return {
      data: {
        now: day(ctx.now),
        timezone: ctx.zone,
        ...(range === null
          ? {}
          : {
              from: day(Date.parse(range.start)),
              before: day(Date.parse(range.end)),
              days: Math.round((Date.parse(range.end) - Date.parse(range.start)) / 86_400_000),
              days_so_far_with_today: Math.max(0, Math.ceil(past / 86_400_000)),
            }),
      },
    };
  },
});

const maths = tool({
  name: 'calculate',
  label: (t) => t('計算', '计算', 'Calculate'),
  level: 'read',
  covers: [],
  description:
    '算術。加減乘除、平均、比例、百分比都用這個，不要心算。例如 round(17/16, 1)。函式：sum、avg、min、max、abs、round(數, 位數)、floor、ceil。',
  schema: z.strictObject({ expression: z.string().trim().min(1).max(500) }),
  run: ({ expression }, ctx) => {
    const n = calculate(expression);
    if (n === null) throw new ToolError('算式看不懂，只能有數字、+ - * / ^ ( ) 和說明裡的函式。');
    return {
      data: { expression, result: n },
      cards: [
        {
          kind: 'stats',
          rows: [{ name: ctx.t('結果', '结果', 'Result'), value: n, text: String(n) }],
        },
      ],
      detail: String(n),
    };
  },
});

const reminders = tool({
  name: 'reminders_list',
  label: (t) => t('查提醒', '查提醒', 'Look up reminders'),
  level: 'read',
  covers: [],
  description: '作者設過的提醒：時間、下次什麼時候、開著還是暫停。改或停提醒前先查 id。',
  schema: z.strictObject({ text: name.optional() }),
  run: ({ text }, ctx) => {
    const state = ctx.reminders.list(ctx.actor);
    const items = state.goals
      .filter((g) => text === undefined || fold(g.title).includes(fold(text)))
      .flatMap((goal) => {
        // The rule that counts: the one that is on, else the latest.
        const rules = state.rules.filter((r) => r.goal_id === goal.id);
        const rule = rules.find((r) => r.authorized) ?? rules[0];
        return rule === undefined ? [] : [{ goal, rule }];
      })
      .map(({ goal, rule }) => {
        const over = goal.status === 'completed' || (rule.trigger.kind === 'once' && !rule.next_at);
        return {
          id: goal.id,
          title: goal.title,
          when: describeReminder(rule, ctx.lang, ctx.now),
          next_at: rule.authorized && !over ? rule.next_at : null,
          once: rule.trigger.kind === 'once',
          active: rule.authorized && !over,
          over,
        };
      });
    return {
      data: {
        total: items.length,
        on: items.filter((i) => i.active).length,
        reminders: items.map(({ id, title, when: time, next_at, active, over }) => ({
          id,
          title,
          when: time,
          state: over ? 'over' : active ? 'on' : 'paused',
          next: when(next_at, ctx),
        })),
      },
      cards:
        items.length === 0
          ? []
          : [
              {
                kind: 'reminders',
                total: items.length,
                items: items.map(({ id, title, when, next_at, once, active }) => ({
                  id,
                  title,
                  when,
                  next_at,
                  once,
                  active,
                })),
              },
            ],
      detail: String(items.length),
    };
  },
});

const memories = tool({
  name: 'memories_list',
  label: (t) => t('核對記憶', '核对记忆', 'Review memories'),
  level: 'read',
  covers: [],
  description: '作者要你記住的偏好、決定與事實。作者問「你記得什麼」，或要更正、忘記某一條之前用。',
  schema: z.strictObject({ text: name.optional() }),
  run: ({ text }, ctx): ToolOutcome => {
    if (ctx.turn.memory_mode === 'off') throw new ToolError('作者這次關閉了記憶，不能讀。');
    const items = ctx.memory
      .eligible(ctx.turn)
      .filter((i) => text === undefined || fold(i.content).includes(fold(text)));
    const shown = items.slice(0, 50);
    return {
      data: {
        total: items.length,
        memories: shown.map((i) => ({ id: i.id, scope: i.scope, text: i.content })),
      },
      cards:
        items.length === 0
          ? []
          : [
              {
                kind: 'memories',
                total: items.length,
                items: shown.map((i) => ({ id: i.id, scope: i.scope, content: i.content })),
              },
            ],
      used: shown.map((i) => ({
        kind: 'memory',
        id: i.id,
        title: '',
        revision: String(i.revision),
      })),
      detail: String(items.length),
    };
  },
});

export const READ_TOOLS = [
  find,
  read,
  history,
  platforms,
  projects,
  assets,
  similarAssets,
  jobs,
  costs,
  reminders,
  memories,
  time,
  maths,
  ...WEB_TOOLS,
];
