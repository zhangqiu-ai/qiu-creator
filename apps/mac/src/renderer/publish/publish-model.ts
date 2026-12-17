import {
  adaptToPlatform,
  charCount,
  cropAround,
  overLimitFields,
  PLATFORM_LIMITS,
  platformCompletion,
  platformFields,
  publishCopy,
  type ApplyFieldOutcome,
  type ApplySource,
  type CoverCrop,
  type Platform,
  type PublishCopy,
  type PublishField,
  type VariantCover,
  type VariantFieldMarks,
  type VariantOverrideRevision,
  WORK_TEXT_RULES,
} from '@qiu-creator/contracts';

/**
 * 發布資料 (QC-138, PT-20261129-003): what one platform's four cards show,
 * how complete it is, which revision an AI write was (for 撤銷／重做), and
 * what 「套用到其他平台」 would do to each other platform. Pure; the panel
 * renders it.
 */

/** The values a platform shows now (pending edits first), as the cards read them. */
export interface PublishValues {
  title: string;
  summary: string | null;
  tags: readonly string[];
  /** The platform's own cover, or null while it shows the work's. */
  cover: VariantCover | null;
  /** The cover the platform shows (its own, else what the service gives it), or null. */
  shown: VariantCover | null;
  /** What the cover card shows (own or the work's); null when there is none. */
  coverUrl: string | null;
  /**
   * A 貼圖 on 小紅書 (QC-268): the work's own description, which is the platform's text. The
   * platform keeps no copy of it, so it is shown and written as the work's.
   */
  description?: string;
}

/** The fields 適配 shows on a platform, in the form's order: its own, and a 貼圖's 描述 on 小紅書. */
export function fieldsShown(platform: Platform, v: PublishValues): PublishField[] {
  return v.description === undefined ? platformFields(platform) : [...FIELDS_WITH_TEXT];
}
const FIELDS_WITH_TEXT = ['title', 'summary', 'tags', 'cover'] as const;

/** 摘要／描述 as the platform shows it. */
export function textOf(v: PublishValues): string {
  return v.description ?? v.summary ?? '';
}

/** What each field puts on the clipboard (QC-283); a field the platform does not have is ''. */
export function copyOf(platform: Platform, v: PublishValues): PublishCopy {
  return publishCopy({
    title: v.title,
    summary: fieldsShown(platform, v).includes('summary') ? textOf(v) : null,
    tags: v.tags,
  });
}

/** How much fits: characters, or how many tags; null for no limit (and for the cover). */
export function limitOf(platform: Platform, field: PublishField, v: PublishValues): number | null {
  const l = PLATFORM_LIMITS[platform];
  if (field === 'title') return l.titleMaxChars;
  if (field === 'tags') return l.tagsMax;
  if (field === 'cover') return null;
  return v.description === undefined ? l.summaryMaxChars : WORK_TEXT_RULES.description.max;
}

/** How much is there now: characters, or how many tags; a cover counts as one. */
export function sizeOf(field: PublishField, v: PublishValues): number {
  if (field === 'title') return charCount(v.title);
  if (field === 'tags') return v.tags.length;
  if (field === 'cover') return v.shown !== null || v.coverUrl !== null ? 1 : 0;
  return charCount(textOf(v));
}

export interface Completion {
  /** Fields with something in them (over a limit still counts: PT-20261129-003). */
  filled: number;
  total: number;
  missing: PublishField[];
  /** Some field is over the platform's limit (a red dot instead of amber). */
  over: boolean;
}

/** The values the shared rules look at (QC-161 G6: one rule set, in contracts). */
function completionInput(v: PublishValues) {
  return {
    title: v.title,
    summary: v.summary,
    tags: v.tags,
    // A video's frame is a cover without a picture of its own to show (QC-268).
    hasCover: v.shown !== null || v.coverUrl !== null,
  };
}

/** Over-limit checks of the four cards (titles, 摘要, tags). */
export function overOf(platform: Platform, v: PublishValues): Partial<Record<PublishField, true>> {
  return Object.fromEntries(overLimitFields(platform, completionInput(v)).map((f) => [f, true]));
}

export function completionOf(platform: Platform, v: PublishValues): Completion {
  const c = platformCompletion(platform, completionInput(v));
  return { filled: c.filled, total: c.total, missing: c.missing, over: c.over.length > 0 };
}

/** Why a field still needs work on a platform: nothing in it, or `by` too many (characters, or tags). */
export type Gap =
  { field: PublishField; kind: 'empty' } | { field: PublishField; kind: 'over'; by: number };

/** What a platform still lacks, in the form's order (QC-268): its tab and the form's heading say it. */
export function gapsOf(platform: Platform, v: PublishValues): Gap[] {
  const { missing } = completionOf(platform, v);
  return fieldsShown(platform, v).flatMap((field): Gap[] => {
    const count = sizeOf(field, v);
    if (missing.includes(field) || count === 0) return [{ field, kind: 'empty' }];
    const limit = limitOf(platform, field, v);
    return limit !== null && count > limit ? [{ field, kind: 'over', by: count - limit }] : [];
  });
}

/** A suggestion's length on each platform, and how much of it is too long there (QC-268). */
export function suggestionFits(
  text: string,
  field: 'title' | 'summary',
  platforms: readonly Platform[],
): { platform: Platform; count: number; limit: number | null; over: number }[] {
  const count = charCount(text);
  return platforms.map((platform) => {
    const l = PLATFORM_LIMITS[platform];
    const limit = field === 'title' ? l.titleMaxChars : l.summaryMaxChars;
    return { platform, count, limit, over: limit === null ? 0 : Math.max(0, count - limit) };
  });
}

/** A field's value in a revision's overrides, comparable with `===` (JSON for lists and covers). */
function valueAt(rev: VariantOverrideRevision, field: PublishField): string | null {
  const o = rev.overrides;
  if (o === null) return null;
  switch (field) {
    case 'title':
      return o.title;
    case 'summary':
      return o.summary;
    case 'tags':
      return o.tags === null ? null : JSON.stringify(o.tags);
    case 'cover':
      return o.cover === null ? null : JSON.stringify(o.cover);
  }
}

/**
 * The revision an extraction last wrote `field` in (`revisions` newest first),
 * or null: the newest `ai` revision whose value differs from the one before.
 * 撤銷 sets the field back to the revision before it; 重做 to it again.
 */
export function aiWriteOf(
  revisions: readonly VariantOverrideRevision[],
  field: PublishField,
): number | null {
  for (let i = 0; i < revisions.length; i += 1) {
    const rev = revisions[i];
    if (rev === undefined) continue;
    const older = revisions[i + 1];
    const changed = older === undefined || valueAt(rev, field) !== valueAt(older, field);
    if (!changed) continue;
    // The newest revision that changed the field decides: someone else's change ends the search.
    return rev.source === 'ai' ? rev.revision : null;
  }
  return null;
}

/** Nothing changed `field` since 撤銷 took it back from what the AI wrote in `aiRevision`. */
export function undoStands(
  revisions: readonly VariantOverrideRevision[],
  field: PublishField,
  aiRevision: number,
): boolean {
  const ai = revisions.find((r) => r.revision === aiRevision);
  const i = revisions.findIndex((r, at) => {
    const older = revisions[at + 1];
    return older === undefined || valueAt(r, field) !== valueAt(older, field);
  });
  const before = revisions[i + 1];
  return (
    ai !== undefined &&
    before !== undefined &&
    before.revision >= aiRevision &&
    valueAt(before, field) === valueAt(ai, field)
  );
}

/** Who set a field, as the card says it: AI (undoable), the user, an agent, or nobody (follows／empty). */
export function markOf(
  marks: VariantFieldMarks,
  field: PublishField,
): 'ai' | 'user' | 'agent' | null {
  return marks[field] ?? null;
}

// ---- 套用到其他平台 -----------------------------------------------------------------------

export interface ApplyRow {
  platform: Platform;
  value: unknown;
  outcome: ApplyFieldOutcome;
  /** Ticked at first: everything that will be written (skipped rows cannot be). */
  checked: boolean;
  /** The target's own field was changed by the user: applying replaces it. */
  replacesUser: boolean;
  /** Cover only: the new crop had to move off the source's centre (cut at an edge). */
  edge: boolean;
}

/** The new crop's centre moved more than this (a fraction of the picture) to fit: cut at an edge. */
const EDGE = 0.02;

function centre(c: CoverCrop): { x: number; y: number } {
  return { x: c.x + c.w / 2, y: c.y + c.h / 2 };
}

/** One row per other platform: the adapted value and why, as the service would write it. */
export function applyRows(
  field: PublishField,
  source: ApplySource,
  targets: readonly { platform: Platform; marks: VariantFieldMarks }[],
): ApplyRow[] {
  return targets.map(({ platform, marks }) => {
    const { value, outcome } = adaptToPlatform(field, source, platform);
    let edge = false;
    if (field === 'cover' && source.coverSize !== null && source.cover !== null) {
      const from =
        source.cover.crop ?? cropAround(source.coverSize.width, source.coverSize.height, 1);
      const to =
        value !== null && typeof value === 'object' && 'crop' in value
          ? (value as { crop: CoverCrop }).crop
          : null;
      if (to !== null) {
        const a = centre(from);
        const b = centre(to);
        edge = Math.abs(a.x - b.x) > EDGE || Math.abs(a.y - b.y) > EDGE;
      }
    }
    return {
      platform,
      value,
      outcome,
      checked: outcome.result !== 'skipped',
      replacesUser:
        (marks[field] === 'user' || marks[field] === 'agent') && outcome.result !== 'skipped',
      edge,
    };
  });
}

/** Tags of the works in a project, most used first (「項目常用」), leaving out `except`. */
export function frequentTags(
  works: readonly { id: string; tags: readonly string[] }[],
  except: readonly string[],
  selfId: string,
  max = 8,
): string[] {
  const counts = new Map<string, number>();
  for (const w of works) {
    if (w.id === selfId) continue;
    for (const tag of w.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const skip = new Set(except);
  return [...counts.entries()]
    .filter(([tag]) => !skip.has(tag))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([tag]) => tag);
}

/** Move a crop by `dx`, `dy` (fractions of the picture), kept inside it. */
export function moveCrop(crop: CoverCrop, dx: number, dy: number): CoverCrop {
  const x = Math.min(Math.max(crop.x + dx, 0), 1 - crop.w);
  const y = Math.min(Math.max(crop.y + dy, 0), 1 - crop.h);
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return { x: round(x), y: round(y), w: crop.w, h: crop.h };
}

/**
 * Resize from the bottom-right corner: `dw` is the change of width (a
 * fraction of the picture's width); the height follows the ratio. Kept
 * inside the picture and no smaller than 10% of it.
 */
export function resizeCrop(
  crop: CoverCrop,
  dw: number,
  picture: { width: number; height: number },
  ratio: number,
): CoverCrop {
  const pictureRatio = picture.width / picture.height;
  // h (fraction of height) = w (fraction of width) × pictureRatio / ratio
  const hOf = (w: number) => (w * pictureRatio) / ratio;
  let w = Math.max(crop.w + dw, 0.1);
  w = Math.min(w, 1 - crop.x);
  if (crop.y + hOf(w) > 1) w = ((1 - crop.y) * ratio) / pictureRatio;
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return { x: crop.x, y: crop.y, w: round(w), h: round(hOf(w)) };
}
