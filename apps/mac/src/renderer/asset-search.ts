import type {
  AssetListItem,
  AssetSearchField,
  AssetSearchMatch,
  ListAssetsQuery,
  Platform,
} from '@qiu-creator/contracts';
import type { MessageKey } from '@qiu-creator/i18n';
import type { IconName } from './Icon.js';

/**
 * 素材庫搜尋 (QC-142, PT-20261129-005, first layer): the filter chips beside
 * the kind segments (AI 生成, 時間, 更多篩選), what they ask the service for,
 * and how a hit's reason (`matches`) reads on a card. Pure; the page renders it.
 */

export type TimeRange = 'any' | 'today' | '7d' | '30d' | 'year';
/** 依匯入時間 (when it came in) or 依拍攝時間 (EXIF). */
export type TimeBasis = 'created' | 'taken';

/** AI 生成: any asset, every AI image, or AI images of one model, use or platform (one at a time). */
export type AiFilter =
  | { kind: 'any' }
  | { kind: 'all' }
  | { kind: 'model'; value: string }
  | { kind: 'purpose'; value: 'image' | 'cover' }
  | { kind: 'platform'; value: Platform };

/** 更多篩選's 有圖中文字／有備註／有標籤 (each on or off). */
export interface HasFilters {
  ocr: boolean;
  note: boolean;
  tags: boolean;
}

export interface SearchFilters {
  ai: AiFilter;
  has: HasFilters;
  time: TimeRange;
  basis: TimeBasis;
  /** 被作品引用 (未引用 is the scope segment). */
  referenced: 'any' | 'true';
  /** With a search: 依相關度 (default) or 最新. */
  sort: 'relevance' | 'newest';
}

export const NO_FILTERS: SearchFilters = {
  ai: { kind: 'any' },
  has: { ocr: false, note: false, tags: false },
  time: 'any',
  basis: 'created',
  referenced: 'any',
  sort: 'relevance',
};

/** `YYYY-MM-DD` of a local date (the service takes a date and includes that whole day). */
function day(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The first day `range` covers, counted back from `now` (local dates). */
export function rangeStart(range: Exclude<TimeRange, 'any'>, now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === '7d') d.setDate(d.getDate() - 6);
  else if (range === '30d') d.setDate(d.getDate() - 29);
  else if (range === 'year') d.setMonth(0, 1);
  return day(d);
}

/** What the filters ask the asset list for (`q`, scope, kind and paging are the page's). */
export function filterQuery(f: SearchFilters, searching: boolean, now: Date): ListAssetsQuery {
  const out: ListAssetsQuery = {};
  if (f.ai.kind === 'all') out.ai_generated = 'true';
  else if (f.ai.kind === 'model') out.ai_model = f.ai.value;
  else if (f.ai.kind === 'purpose') out.ai_purpose = f.ai.value;
  else if (f.ai.kind === 'platform') out.ai_platform = f.ai.value;
  if (f.has.ocr) out.has_ocr = 'true';
  if (f.has.note) out.has_note = 'true';
  if (f.has.tags) out.has_tags = 'true';
  if (f.referenced === 'true') out.referenced = 'true';
  if (f.time !== 'any') {
    const from = rangeStart(f.time, now);
    if (f.basis === 'taken') out.taken_from = from;
    else out.created_from = from;
  }
  if (searching) out.sort = f.sort;
  return out;
}

/** How many filters are on (the sort is not a filter; each 更多篩選 option counts). */
export function activeFilters(f: SearchFilters): number {
  return (
    (f.ai.kind !== 'any' ? 1 : 0) +
    (f.time !== 'any' ? 1 : 0) +
    (f.referenced !== 'any' ? 1 : 0) +
    (f.has.ocr ? 1 : 0) +
    (f.has.note ? 1 : 0) +
    (f.has.tags ? 1 : 0)
  );
}

/** The AI 生成 menu's radio value for a filter, and back. */
export function aiValue(f: AiFilter): string {
  return f.kind === 'any' || f.kind === 'all' ? f.kind : `${f.kind}:${f.value}`;
}
export function aiFilterOf(value: string, platforms: readonly Platform[]): AiFilter {
  if (value === 'all') return { kind: 'all' };
  const [kind, ...rest] = value.split(':');
  const v = rest.join(':');
  if (kind === 'model' && v !== '') return { kind: 'model', value: v };
  if (kind === 'purpose' && (v === 'image' || v === 'cover')) return { kind: 'purpose', value: v };
  const platform = platforms.find((p) => p === v);
  if (kind === 'platform' && platform !== undefined) return { kind: 'platform', value: platform };
  return { kind: 'any' };
}

/** A hit's field: its name on the card and its icon. */
export const MATCH_FIELD: Readonly<
  Record<AssetSearchField, { label: MessageKey; icon: IconName }>
> = {
  name: { label: 'assets.matchName', icon: 'file' },
  path: { label: 'assets.matchPath', icon: 'folder' },
  tags: { label: 'assets.matchTags', icon: 'tag' },
  note: { label: 'assets.matchNote', icon: 'lines' },
  ai_prompt: { label: 'assets.matchAiPrompt', icon: 'spark' },
  ai_meta: { label: 'assets.matchAiMeta', icon: 'spark' },
  work: { label: 'assets.matchWork', icon: 'doc' },
  camera: { label: 'assets.matchCamera', icon: 'image' },
  ocr: { label: 'assets.matchOcr', icon: 'expandText' },
  video_summary: { label: 'assets.matchVideo', icon: 'video' },
  text: { label: 'assets.matchText', icon: 'lines' },
};

/** A snippet cut at its highlights (UTF-16 ranges from the service), in order and inside it. */
export function snippetParts(m: Pick<AssetSearchMatch, 'snippet' | 'highlights'>): {
  text: string;
  hit: boolean;
}[] {
  const ranges = [...m.highlights]
    .filter((r) => r.end > r.start && r.start < m.snippet.length)
    .sort((a, b) => a.start - b.start);
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const r of ranges) {
    const start = Math.max(r.start, at);
    const end = Math.min(r.end, m.snippet.length);
    if (end <= start) continue;
    if (start > at) out.push({ text: m.snippet.slice(at, start), hit: false });
    out.push({ text: m.snippet.slice(start, end), hit: true });
    at = end;
  }
  if (at < m.snippet.length) out.push({ text: m.snippet.slice(at), hit: false });
  return out;
}

/** The fields the results matched in, most common first (「名稱、標籤、提示詞…」 in the group head). */
export function matchedFields(items: readonly AssetListItem[]): AssetSearchField[] {
  const counts = new Map<AssetSearchField, number>();
  for (const a of items)
    for (const f of new Set((a.matches ?? []).map((m) => m.field)))
      counts.set(f, (counts.get(f) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);
}

/** 符合 shows two rows first (12 cards), then 顯示全部. */
export const FIRST_ROWS = 12;
