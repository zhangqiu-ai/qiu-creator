import { IdSchema, type AssetListItem, type WorkDetail } from '@qiu-creator/contracts';
import {
  matchExcerpt,
  matchesSearch,
  PINYIN_LONG_TEXT_MIN_LENGTH,
  searchKey,
} from '@qiu-creator/domain/search';
import type { AssetService } from '../assets/asset-service.js';
import { currentPrincipal } from '../auth/actor-context.js';
import { currentProjectLimit } from '../auth/project-scope.js';
import { ServiceError } from '../errors.js';
import { workPlainText } from '../works/card-images.js';
import type { WorkService } from '../works/work-service.js';

interface Source {
  id: string;
  kind: 'work' | 'asset';
  title: string;
  revision: string;
  excerpt: string;
}

const perKind = 3;
const pageSize = 32;
const excerptSize = 320;
const documents =
  /作品库?|文章|文档|文件|笔记|[草原文旧]稿|稿[子件]?|文案|那篇|哪篇|\b(?:articles?|documents?|drafts?|notes?)\b/u;
const media =
  /素材库?|图片|照片|相片|截图|视频|影片|音频|录音|配图|\b(?:assets?|images?|photos?|videos?|ocr)\b/u;
const lookup =
  /查找|找(?:出(?:来)?|到|一找|找)?|搜(?:索|寻|一搜|搜)?|(?<![检调])查(?:询|看|查)?|检索|翻出|列出|有哪些|有哪|有没有|看一下|看看|读一下|参考|引用|总结|提到过?|写过|那篇|哪篇|哪张|哪份|\b(?:find|search|show|look up|retrieve|summarize)\b/u;
const period =
  /今天|昨天|前天|[上这本]个?(?:周|星期|月)|(?:最近|过去|近)\s*(?:\d{1,3}|七|三|两|一)\s*天|\b(?:today|yesterday|(?:last|this) (?:week|month))\b/u;

// Local calendar boundaries, including weeks that cross a DST change.
function timeRange(label: string | undefined) {
  if (!label) return;
  const now = new Date();
  const day = (offset: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).toISOString();
  const previous = /上|last/u.test(label);
  if (/月|month/u.test(label)) {
    const m = now.getMonth() - Number(previous);
    return {
      from: new Date(now.getFullYear(), m, 1).toISOString(),
      to: new Date(now.getFullYear(), m + 1, 1).toISOString(),
    };
  }
  if (/周|星期|week/u.test(label)) {
    const monday = -((now.getDay() + 6) % 7) - (previous ? 7 : 0);
    return { from: day(monday), to: day(monday + 7) };
  }
  const count = /\d+|七|三|两|一/u.exec(label)?.[0];
  if (count) {
    const days =
      new Map([
        ['一', 1],
        ['两', 2],
        ['三', 3],
        ['七', 7],
      ]).get(count) ?? Number(count);
    return { from: day(1 - days), to: day(1) };
  }
  const offset = label === '前天' ? -2 : /昨天|yesterday/u.test(label) ? -1 : 0;
  return { from: day(offset), to: day(offset + 1) };
}

// Strip request words only at the edges. Characters such as 里 and 从
// can be significant inside a title (e.g. 万里长城).
const requestWord =
  /麻烦|请|帮我|给我|替我|一下子?|从|里面?|中|之前|以前|曾经|最近|上传的|导入的|拍的|写的|哪些|相关|关于|有关|讲述|谈到?过?|讨论|讲|包含|标题是|名为|那[张份个]|这[篇张份个]|[一几][篇张份个]|[的和与我在把吗呢]|\b(?:please|me|my|for|about|the|on|in|and)\b/u;
const edges = [documents, media, lookup, requestWord, /[\s\p{P}]/u].map((r) => r.source).join('|');
const edgeWord = new RegExp('^(?:' + edges + ')|(?:' + edges + ')$', 'gu');

function topic(request: string) {
  let phrase = request;
  for (;;) {
    const next = phrase.replace(edgeWord, '');
    if (next === phrase) return phrase;
    phrase = next;
  }
}

function queryOf(text: string) {
  if (text.length > 1000) return;
  const input = searchKey(text);
  const quoted = /[「『《“"]([^」』》”"]+)[」』》”"]/u.exec(input);
  const request = quoted ? input.replace(quoted[0], '') : input;
  const works = documents.test(request);
  const assets = media.test(request);
  if (
    (!works && !assets) ||
    !lookup.test(request) ||
    /(?:不要|别|不用|禁止)\s*(?:帮我|替我)?\s*(?:查|搜|找|读|参考|检索)/u.test(request)
  )
    return;

  const when = period.exec(request)?.[0];
  const phrase = quoted?.[1] ?? topic(request.replace(period, ' '));
  const q = phrase.trim().replace(/\s+/gu, ' ');
  if (q.length > 200 || (!q && !when) || (q && !/[\p{L}\p{N}]/u.test(q))) return;

  // Try the original phrase first, then the other common spelling of AI 辅导.
  const alternate = /[a-z0-9] \p{Script=Han}|\p{Script=Han} [a-z0-9]/u.test(q)
    ? q.replace(/(?<=[a-z0-9]) (?=\p{Script=Han})|(?<=\p{Script=Han}) (?=[a-z0-9])/gu, '')
    : q.replace(/(?<=[a-z0-9])(?=\p{Script=Han})|(?<=\p{Script=Han})(?=[a-z0-9])/gu, ' ');
  const terms =
    alternate !== q && alternate.length <= 200 && !quoted ? [q, alternate] : [q || undefined];
  return { works, assets, terms, range: timeRange(when) };
}

function workPassage(work: WorkDetail, q?: string) {
  const body = workPlainText(work.type, work.markdown) ?? '';
  if (q) {
    const hit = matchExcerpt(body, q, excerptSize, {
      pinyinMinLength: PINYIN_LONG_TEXT_MIN_LENGTH,
    });
    if (hit) return hit;
    const tag = work.tags.find((t) => matchesSearch(t, q));
    if (tag) return tag;
    if (!matchesSearch(work.title, q)) return null;
  }
  return (body || work.title).slice(0, excerptSize);
}

// Unreferenced excludes links and platform variants, but not front-matter-only
// media. Check those via the project's asset filter without opening any works.
function projectMedia(works: WorkService, assets: AssetService) {
  const projects = new Set(works.refs().items.flatMap((work) => work.project_ids));
  const ids = new Set<string>();
  for (const project_id of projects) {
    let offset = 0;
    for (;;) {
      const page = assets.list({ scope: 'unreferenced', project_id, offset, limit: 200 });
      for (const item of page.items) ids.add(item.id);
      offset += page.items.length;
      if (offset >= page.total) break;
    }
  }
  return ids;
}

function assetSource(assets: AssetService, item: AssetListItem, q?: string): Source | null {
  const live = assets.getWithOcr(item.id);
  if (
    live.deleted_at ||
    live.revision === undefined ||
    live.revision !== item.revision ||
    live.sha256 !== item.sha256
  )
    return null;
  const title = live.display_name || live.original_name || live.kind;
  // The index also contains paths, AI prompts and other works' titles. None
  // of those are evidence from this asset, even when the asset is shared.
  const match = item.matches?.find(
    (m) =>
      ['name', 'tags', 'note', 'camera', 'text', 'video_summary', 'ocr'].includes(m.field) &&
      (m.field !== 'ocr' || live.ocr_status === 'ready'),
  );
  if (q && !match) return null;
  const description = live.note || live.alt_text || live.ocr_text || title;
  const excerpt = match && match.field !== 'name' ? match.snippet : description;
  return {
    id: live.id,
    kind: 'asset',
    title,
    revision: String(live.revision),
    excerpt: excerpt.slice(0, excerptSize),
  };
}

type Query = NonNullable<ReturnType<typeof queryOf>>;

function workSources(works: WorkService, { terms, range }: Query, projectId?: string) {
  const scope = projectId ? { project_id: projectId } : { unassigned: '1' as const };
  const sources: Source[] = [];
  for (const q of terms) {
    let cursor: string | undefined;
    // Works are ordered by last edit. Page past newer hits, with a ceiling
    // on synchronous file reads even for a date-only request.
    for (let n = 0; n < 4; n++) {
      const page = works.list({ ...scope, q, cursor, limit: pageSize });
      for (const item of page.items) {
        if (range && (item.updated_at < range.from || item.updated_at >= range.to)) continue;
        const work = works.get(item.id);
        if (
          work.deleted_at ||
          (work.storage_mode === 'external' && work.external_state !== 'present')
        )
          continue;
        if (projectId ? !work.project_ids?.includes(projectId) : work.project_ids?.length !== 0)
          continue;
        if (range && (work.updated_at < range.from || work.updated_at >= range.to)) continue;
        const excerpt = workPassage(work, q);
        if (!excerpt) continue;
        sources.push({
          id: work.id,
          kind: 'work',
          title: work.title,
          revision: work.current_revision_id,
          excerpt,
        });
        if (sources.length === perKind) return sources;
      }
      const oldest = page.items.at(-1);
      if (!range || !oldest || oldest.updated_at < range.from || !page.next_cursor) break;
      cursor = page.next_cursor;
    }
    if (sources.length) break;
  }
  return sources;
}

function assetSources(
  works: WorkService,
  assets: AssetService,
  { terms, range }: Query,
  projectId?: string,
) {
  const sources: Source[] = [];
  let excluded: Set<string> | undefined;
  for (const q of terms) {
    const page = assets.list({
      ...(projectId ? { project_id: projectId } : { scope: 'unreferenced', ai_generated: 'false' }),
      q,
      created_from: range?.from,
      created_to: range?.to,
      limit: pageSize,
    });
    if (!projectId && page.items.length) excluded ??= projectMedia(works, assets);
    for (const item of page.items) {
      if (excluded?.has(item.id)) continue;
      const source = assetSource(assets, item, q);
      if (source) sources.push(source);
      if (sources.length === perKind) break;
    }
    if (sources.length) break;
  }
  return sources;
}

/** Untrusted citations only. Never use an excerpt as the source for a full rewrite. */
export async function searchKnowledge(
  works: WorkService,
  assets: AssetService,
  text: string,
  projectId?: string,
): Promise<Source[]> {
  const query = queryOf(text);
  if (!query || currentPrincipal()?.scopes.includes('read') === false) return [];
  const limit = currentProjectLimit();
  if (limit && (!projectId || !limit.includes(projectId))) return [];
  if (projectId !== undefined && !IdSchema.safeParse(projectId).success) return [];
  // Keep scope validation and all reads in the same synchronous turn.
  const sources: Source[] = [];
  try {
    if (projectId) works.requireLiveProjects([projectId]);
    if (query.works) sources.push(...workSources(works, query, projectId));
    if (query.assets) sources.push(...assetSources(works, assets, query, projectId));
  } catch (error) {
    if (!(error instanceof ServiceError) || ![404, 409, 413].includes(error.statusCode))
      throw error;
    return [];
  }
  return Promise.resolve(sources);
}
