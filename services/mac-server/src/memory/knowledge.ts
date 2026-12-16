import { cosine, judge, type SemanticModel, type DocumentQuery } from './semantic.js';
import { IdSchema, type AssetListItem, type WorkDetail } from '@qiu-creator/contracts';
import {
  matchExcerpt,
  matchesSearch,
  PINYIN_LONG_TEXT_MIN_LENGTH,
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

type Query = {
  terms: (string | undefined)[];
  range?: { from: string; to: string };
  semantic: boolean;
};

function workSources(works: WorkService, { terms, range, semantic }: Query, projectId?: string) {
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
        const excerpt = semantic
          ? (workPlainText(work.type, work.markdown) || work.title).slice(0, 12000)
          : workPassage(work, q);
        if (!excerpt) continue;
        sources.push({
          id: work.id,
          kind: 'work',
          title: work.title,
          revision: work.current_revision_id,
          excerpt,
        });
        if (sources.length >= (semantic ? 96 : perKind)) return sources;
      }
      const oldest = page.items.at(-1);
      if (
        (!range && !semantic) ||
        !oldest ||
        (range && oldest.updated_at < range.from) ||
        !page.next_cursor
      )
        break;
      cursor = page.next_cursor;
    }
    if (sources.length) break;
  }
  return sources;
}

function assetSources(
  works: WorkService,
  assets: AssetService,
  { terms, range, semantic }: Query,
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
      if (sources.length >= (semantic ? 96 : perKind)) break;
    }
    if (sources.length) break;
  }
  return sources;
}

/** Untrusted citations only. Never use an excerpt as the source for a full rewrite. */
export async function searchKnowledge(
  works: WorkService,
  assets: AssetService,
  plan: DocumentQuery | null,
  projectId?: string,
  model?: SemanticModel,
): Promise<Source[]> {
  if (!plan || currentPrincipal()?.scopes.includes('read') === false) return [];
  const limit = currentProjectLimit();
  if (limit && (!projectId || !limit.includes(projectId))) return [];
  if (projectId !== undefined && !IdSchema.safeParse(projectId).success) return [];
  const semantic = !plan.literal && !!plan.query;
  if (semantic && !model) return [];
  if (!semantic && !plan.literal && !plan.from && !plan.to) return [];
  const query: Query = {
    terms: [plan.literal || undefined],
    semantic,
    range:
      plan.from || plan.to
        ? {
            from: plan.from || '0001-01-01T00:00:00.000Z',
            to: plan.to || '9999-12-31T23:59:59.999Z',
          }
        : undefined,
  };
  const sources: Source[] = [];
  try {
    if (projectId) works.requireLiveProjects([projectId]);
    if (plan.works) sources.push(...workSources(works, query, projectId));
    if (plan.assets) sources.push(...assetSources(works, assets, query, projectId));
    if (!semantic || !model || !sources.length) return sources;
    const chunks = sources.flatMap((row) => {
      const points = Array.from(row.excerpt);
      return Array.from({ length: Math.max(1, Math.ceil(points.length / 280)) }, (_, i) => ({
        ...row,
        excerpt: points.slice(i * 280, i * 280 + 320).join(''),
      }));
    });
    const content = (s: Source) => s.title + '\n' + s.excerpt;
    const [q] = await model.embed([plan.query]);
    if (!q) return [];
    const scores: { row: Source; score: number }[] = [];
    for (let i = 0; i < chunks.length; i += 32) {
      const batch = chunks.slice(i, i + 32);
      const vectors = await model.embed(batch.map(content));
      for (const [j, row] of batch.entries())
        scores.push({ row, score: cosine(q, vectors[j] ?? []) });
    }
    const best = scores
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((x) => x.row);
    const decisions = await judge(model, plan.query, best.map(content));
    if (projectId) works.requireLiveProjects([projectId]);
    const visibleAssets = new Set(
      plan.assets ? assetSources(works, assets, query, projectId).map((asset) => asset.id) : [],
    );
    const out: Source[] = [];
    for (const d of decisions.sort((a, b) => b.score - a.score)) {
      const row = best[d.index];
      if (
        !row ||
        d.relation !== 'supports' ||
        d.score < 0.75 ||
        out.some((s) => s.id === row.id) ||
        out.filter((s) => s.kind === row.kind).length >= perKind
      )
        continue;
      if (row.kind === 'work') {
        const live = works.get(row.id);
        if (
          live.deleted_at ||
          live.current_revision_id !== row.revision ||
          (projectId ? !live.project_ids?.includes(projectId) : live.project_ids?.length !== 0)
        )
          continue;
      } else {
        if (!visibleAssets.has(row.id)) continue;
        const live = assets.getWithOcr(row.id);
        if (live.deleted_at || String(live.revision) !== row.revision) continue;
      }
      out.push(row);
    }
    return out;
  } catch (error) {
    if (error instanceof ServiceError && ![404, 409, 413].includes(error.statusCode)) throw error;
    return [];
  }
}
