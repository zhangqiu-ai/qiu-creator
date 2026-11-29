import { randomUUID } from 'node:crypto';
import {
  DEFAULT_WECHAT_LAYOUT_THEME,
  ApplyVariantFieldsRequestSchema,
  PLATFORM_LIMITS,
  RevertVariantRequestSchema,
  adaptToPlatform,
  PlatformSchema,
  VariantCoverSchema,
  VariantOverrideRevisionSchema,
  VariantFieldMarksSchema,
  VariantViewSchema,
  WechatLayoutThemeSchema,
  charCount,
  type ApplyFieldOutcome,
  type ApplySource,
  type ApplyVariantFieldsRequest,
  type ApplyVariantFieldsResponse,
  type PatchVariantOverridesRequest,
  type RevertVariantRequest,
  type Platform,
  type VariantCover,
  type VariantOverrideRevision,
  type VariantFieldMarks,
  type VariantView,
  type VariantWarning,
  type WechatLayoutTheme,
  type WorkDetail,
} from '@qiu-creator/contracts';
import { checkRevision } from '@qiu-creator/domain';
import {
  checkDerivedLimits,
  deriveWorkVariantBody,
  type DerivedBody,
} from '@qiu-creator/platform-preview';
import type { AssetService } from '../assets/asset-service.js';
import { currentPrincipal } from '../auth/actor-context.js';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import type { WorkMediaService } from '../media/work-media.js';
import type { WorkService } from '../works/work-service.js';
import type { WechatLayoutThemePreference } from './layout-theme.js';

const PLATFORM_ORDER: readonly Platform[] = PlatformSchema.options;

/** Signs nothing anyone uses: source images are read for their asset ids only. */
const SYSTEM_PRINCIPAL = 'system:variants';

interface VariantRow {
  id: string;
  work_id: string;
  platform: string;
  // Pre-QC-084 values, kept untouched for rollback; read only by the backfill.
  title: string;
  body: string;
  cover_asset_id: string | null;
  image_asset_ids: string;
  tags: string;
  inherit: number;
  cover_time_seconds: number | null;
  revision: number;
  created_at: string;
  updated_at: string;
  /** Set on a tombstone: the variant was deleted but its revision counter lives on. */
  deleted_at: string | null;
  // QC-084 overrides (null = follow the work).
  title_override: string | null;
  cover_override: string | null;
  image_order_override: string | null;
  tags_override: string | null;
  body_override: string | null;
  /** 公眾號 layout theme (QC-136); null = follow the last picked one. */
  layout_theme: string | null;
  /** QC-138: 摘要／描述 and who set each field (JSON). */
  summary_override: string | null;
  field_marks: string | null;
  /** 0 until the old values were turned into overrides (`backfill`). */
  overrides_ready: number;
}

interface VariantRevisionRow {
  variant_id: string;
  revision: number;
  source: string;
  title: string;
  body: string;
  cover_asset_id: string | null;
  image_asset_ids: string;
  tags: string;
  created_at: string;
  inherit: number;
  cover_time_seconds: number | null;
  title_override: string | null;
  cover_override: string | null;
  image_order_override: string | null;
  tags_override: string | null;
  body_override: string | null;
  layout_theme: string | null;
  summary_override: string | null;
  field_marks: string | null;
  /** QC-138: the extraction that wrote this revision. */
  ai_job_id: string | null;
  overrides_format: number;
}

/** Stored image override: shown ids in order, work images hidden, ids not in the work. */
interface ImageOrder {
  order: string[];
  hidden: string[];
  extra: string[];
}

interface Overrides {
  title: string | null;
  cover: VariantCover | null;
  images: ImageOrder | null;
  tags: string[] | null;
  body: string | null;
  /** 公眾號 only (QC-136). */
  layout_theme: WechatLayoutTheme | null;
  /** QC-138: 摘要 (公眾號) or 描述 (抖音, 視頻號); never follows the work. */
  summary: string | null;
  /** QC-138: who set each publish field (`ai` or `user`); absent while following or empty. */
  marks: VariantFieldMarks;
}

type OverrideField = Exclude<keyof Overrides, 'marks'>;
const FIELDS: readonly OverrideField[] = [
  'title',
  'cover',
  'images',
  'tags',
  'body',
  'layout_theme',
  'summary',
];

const NO_OVERRIDES: Overrides = {
  title: null,
  cover: null,
  images: null,
  tags: null,
  body: null,
  layout_theme: null,
  summary: null,
  marks: {},
};

/** `marks` with `field` set to `mark`, or without it when `mark` is undefined. */
function setMark(
  marks: VariantFieldMarks,
  field: keyof VariantFieldMarks,
  mark: VariantFieldMarks[keyof VariantFieldMarks],
): VariantFieldMarks {
  const rest = Object.fromEntries(Object.entries(marks).filter(([k]) => k !== field));
  return mark === undefined ? rest : { ...rest, [field]: mark };
}

function parseMarks(raw: string | null): VariantFieldMarks {
  if (raw === null) return {};
  const parsed = VariantFieldMarksSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : {};
}

function parseTheme(raw: string | null): WechatLayoutTheme | null {
  const parsed = WechatLayoutThemeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** What the work gives a platform before overrides. */
interface WorkSource {
  work: WorkDetail;
  cover: VariantCover | null;
  images: string[];
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function jsonArray(raw: string): string[] {
  return stringArray(JSON.parse(raw));
}

function parseCover(raw: string | null): VariantCover | null {
  if (raw === null) return null;
  const parsed = VariantCoverSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

function parseImages(raw: string | null): ImageOrder | null {
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  return {
    order: stringArray(o.order),
    hidden: stringArray(o.hidden),
    extra: stringArray(o.extra),
  };
}

function readOverrides(r: {
  title_override: string | null;
  cover_override: string | null;
  image_order_override: string | null;
  tags_override: string | null;
  body_override: string | null;
  layout_theme: string | null;
  summary_override: string | null;
  field_marks: string | null;
}): Overrides {
  return {
    title: r.title_override,
    cover: parseCover(r.cover_override),
    images: parseImages(r.image_order_override),
    tags: r.tags_override === null ? null : jsonArray(r.tags_override),
    body: r.body_override,
    layout_theme: parseTheme(r.layout_theme),
    summary: r.summary_override,
    marks: parseMarks(r.field_marks),
  };
}

function columns(o: Overrides): (string | null)[] {
  return [
    o.title,
    o.cover === null ? null : JSON.stringify(o.cover),
    o.images === null ? null : JSON.stringify(o.images),
    o.tags === null ? null : JSON.stringify(o.tags),
    o.body,
    o.layout_theme,
    o.summary,
    JSON.stringify(o.marks),
  ];
}

/** Fields an extraction fills and marks (QC-138). */
const PUBLISH_FIELDS = ['title', 'summary', 'tags', 'cover'] as const;
type PublishFieldName = (typeof PUBLISH_FIELDS)[number];

/** An extraction may fill a field that is empty or following the work, or that it wrote last. */
function canFill(o: Overrides, field: PublishFieldName): boolean {
  if (o.marks[field] === 'user') return false;
  return o[field] === null || o.marks[field] === 'ai';
}

const coverFromColumns = (asset: string | null, time: number | null): VariantCover | null =>
  asset !== null ? { asset_id: asset } : time !== null ? { time_seconds: time } : null;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Images a platform shows: the override's order first, then work images it does not mention. */
function applyImages(source: readonly string[], o: ImageOrder | null): string[] {
  if (o === null) return [...source];
  const inWork = new Set(source);
  const extra = new Set(o.extra);
  const hidden = new Set(o.hidden);
  const listed = o.order.filter((id) => inWork.has(id) || extra.has(id));
  const rest = source.filter((id) => !o.order.includes(id) && !hidden.has(id));
  return [...listed, ...rest];
}

/**
 * Platform variants as overrides (QC-084): per work and platform, a title,
 * cover, image order and tags that differ from the work, each null while it
 * follows the work. The body is never stored; it is derived from the saved
 * work with `deriveVariantBody`, the same function the Mac app runs on the
 * unsaved draft. Variants edited before QC-084 may keep a legacy body
 * override, which can only be cleared.
 *
 * Every platform always resolves, with or without a row; a row exists once
 * something was overridden (revision 1 and up). Each override change takes
 * the next revision and a history row, guarded by `revision = <base>`, so
 * two changes from the same base never both land. A deleted row stays as a
 * tombstone so revisions never repeat (QC-019).
 */
export class VariantService {
  constructor(
    private readonly db: Db,
    private readonly works: WorkService,
    private readonly assets: AssetService,
    private readonly media: WorkMediaService,
    private readonly layoutThemes: WechatLayoutThemePreference,
    private readonly feed?: ChangeFeed,
  ) {}

  /** All four platforms, in platform order. */
  async list(workId: string): Promise<VariantView[]> {
    const src = await this.source(workId);
    return PLATFORM_ORDER.map((p) => this.view(src, p, this.readyRow(src, p)));
  }

  async get(workId: string, platform: Platform): Promise<VariantView> {
    const src = await this.source(workId);
    return this.view(src, platform, this.readyRow(src, platform));
  }

  // ---- 發布資料 (QC-138) -------------------------------------------------------------

  /**
   * Which publish fields an extraction may fill now: empty, following the
   * work, or last written by an extraction. A field the user set is never
   * overwritten (one set before QC-138, with no mark, counts as theirs).
   */
  async fillable(workId: string, platform: Platform): Promise<Record<PublishFieldName, boolean>> {
    const src = await this.source(workId);
    const row = this.readyRow(src, platform);
    const o = row === undefined || row.deleted_at !== null ? NO_OVERRIDES : readOverrides(row);
    return {
      title: canFill(o, 'title'),
      summary: canFill(o, 'summary'),
      tags: canFill(o, 'tags'),
      cover: canFill(o, 'cover'),
    };
  }

  /** The revision a platform is at (0 before its first override). */
  async revisionOf(workId: string, platform: Platform): Promise<number> {
    const src = await this.source(workId);
    return this.readyRow(src, platform)?.revision ?? 0;
  }

  /**
   * One field written by an extraction (QC-138): its own revision, marked
   * `ai` with the job. Checked again right before writing, so a field the
   * user changed while the job ran is left alone.
   */
  async writeAi(
    workId: string,
    platform: Platform,
    field: PublishFieldName,
    value: string | string[] | VariantCover,
    jobId: string,
  ): Promise<{
    status: 'written' | 'skipped' | 'unchanged';
    reason: 'user_edited' | 'same' | null;
    revision: number | null;
  }> {
    const src = await this.source(workId);
    const row = this.readyRow(src, platform);
    const current =
      row === undefined || row.deleted_at !== null ? NO_OVERRIDES : readOverrides(row);
    if (!canFill(current, field))
      return { status: 'skipped', reason: 'user_edited', revision: null };
    const next: Overrides = { ...current, marks: { ...current.marks, [field]: 'ai' } };
    if (field === 'title' && typeof value === 'string') next.title = value;
    else if (field === 'summary' && typeof value === 'string') next.summary = value;
    else if (field === 'tags' && Array.isArray(value)) next.tags = [...new Set(value)];
    else if (field === 'cover' && typeof value === 'object' && !Array.isArray(value)) {
      next.cover = this.checkCover(src, value);
    } else {
      throw new ServiceError(400, 'validation_error', `not a ${field} value`);
    }
    if (same(current[field], next[field]))
      return { status: 'unchanged', reason: 'same', revision: null };
    let written = 0;
    this.write(
      workId,
      platform,
      row,
      next,
      (revision) => {
        written = revision;
        this.feed?.record('work', workId, 'work.variant_changed', {
          platform,
          revision,
          fields: [field],
          ai_job_id: jobId,
        });
      },
      jobId,
    );
    return { status: 'written', reason: null, revision: written };
  }

  /**
   * 撤銷 (QC-138): fields back to what they were at `to_revision`, marks
   * included, as a new revision. `to_revision` 0 is before any override.
   */
  async revert(
    workId: string,
    platform: Platform,
    baseRevision: string | null,
    input: RevertVariantRequest,
  ): Promise<VariantView> {
    const req = RevertVariantRequestSchema.parse(input);
    const src = await this.source(workId);
    const row = this.readyRow(src, platform);
    this.checkBase(row, baseRevision);
    const current =
      row === undefined || row.deleted_at !== null ? NO_OVERRIDES : readOverrides(row);
    let target = NO_OVERRIDES;
    if (req.to_revision > 0) {
      const r =
        row === undefined
          ? undefined
          : this.db
              .prepare<[string, number], VariantRevisionRow>(
                'SELECT * FROM platform_variant_revisions WHERE variant_id = ? AND revision = ?',
              )
              .get(row.id, req.to_revision);
      if (r === undefined) throw notFound('variant revision');
      if (r.overrides_format !== 1) {
        throw new ServiceError(400, 'validation_error', 'that revision predates field overrides');
      }
      target = readOverrides(r);
    }
    const fields = req.fields ?? [...PUBLISH_FIELDS];
    const next: Overrides = { ...current, marks: { ...current.marks } };
    for (const f of fields) {
      if (f === 'title') next.title = target.title;
      if (f === 'summary') next.summary = target.summary;
      if (f === 'tags') next.tags = target.tags;
      if (f === 'cover') next.cover = target.cover;
      next.marks = setMark(next.marks, f, target.marks[f]);
    }
    const changed = FIELDS.filter((f) => !same(current[f], next[f]));
    if (changed.length === 0 && same(current.marks, next.marks))
      return this.view(src, platform, row);
    this.write(workId, platform, row, next, (revision) => {
      this.feed?.record('work', workId, 'work.variant_changed', {
        platform,
        revision,
        fields: changed,
        reverted_to: req.to_revision,
      });
    });
    return this.get(workId, platform);
  }

  /**
   * 套用到其他平台 (QC-138): fields of one platform onto others, fitted with
   * `adaptToPlatform` (the same function the App previews with). One revision
   * per target; a stale target base is reported, the others still go.
   */
  async apply(
    workId: string,
    input: ApplyVariantFieldsRequest,
  ): Promise<ApplyVariantFieldsResponse> {
    const req = ApplyVariantFieldsRequestSchema.parse(input);
    const from = await this.get(workId, req.from);
    let coverSize: { width: number; height: number } | null = null;
    if (from.cover !== null && 'asset_id' in from.cover) {
      try {
        const a = this.assets.get(from.cover.asset_id);
        if (a.width !== null && a.height !== null) coverSize = { width: a.width, height: a.height };
      } catch {
        coverSize = null;
      }
    }
    const source: ApplySource = {
      title: from.title,
      summary: from.summary,
      tags: from.tags,
      cover: from.cover,
      coverSize,
    };
    const items: ApplyVariantFieldsResponse['items'] = [];
    for (const target of req.targets) {
      if (target.platform === req.from) continue;
      const src = await this.source(workId);
      const row = this.readyRow(src, target.platform);
      const before = row?.revision ?? 0;
      const outcomes = req.fields.map((f) => adaptToPlatform(f, source, target.platform));
      try {
        this.checkBase(row, String(target.base_revision));
      } catch (err) {
        if (err instanceof ServiceError && err.statusCode === 409) {
          items.push({
            platform: target.platform,
            before_revision: before,
            fields: outcomes.map((o) => o.outcome),
            variant: null,
            error: 'revision_conflict',
          });
          continue;
        }
        throw err;
      }
      const current =
        row === undefined || row.deleted_at !== null ? NO_OVERRIDES : readOverrides(row);
      const next: Overrides = { ...current, marks: { ...current.marks } };
      const fields: ApplyFieldOutcome[] = [];
      for (const { value, outcome } of outcomes) {
        if (outcome.result === 'skipped') {
          fields.push(outcome);
          continue;
        }
        const f = outcome.field;
        const resolved =
          f === 'title' ? (value as string) : f === 'summary' ? (value as string) : value;
        const now =
          f === 'title'
            ? (current.title ?? src.work.title)
            : f === 'summary'
              ? current.summary
              : f === 'tags'
                ? (current.tags ?? [...src.work.tags])
                : current.cover;
        if (same(now, resolved)) {
          fields.push({ field: f, result: 'skipped', reason: 'same' });
          continue;
        }
        if (f === 'title') next.title = value as string;
        if (f === 'summary') next.summary = value as string;
        if (f === 'tags') next.tags = value as string[];
        if (f === 'cover') next.cover = this.checkCover(src, value as VariantCover);
        next.marks[f] = 'user';
        fields.push(outcome);
      }
      const changed = FIELDS.filter((f) => !same(current[f], next[f]));
      if (changed.length > 0) {
        this.write(workId, target.platform, row, next, (revision) => {
          this.feed?.record('work', workId, 'work.variant_changed', {
            platform: target.platform,
            revision,
            fields: changed,
            applied_from: req.from,
          });
        });
      }
      items.push({
        platform: target.platform,
        before_revision: before,
        fields,
        variant: await this.get(workId, target.platform),
        error: null,
      });
    }
    return { items };
  }

  /** Current revision per platform that has a live row (for AI suggestions). */
  liveRevisions(workId: string): Map<Platform, number> {
    this.works.get(workId);
    const rows = this.db
      .prepare<[string], { platform: string; revision: number }>(
        'SELECT platform, revision FROM platform_variants WHERE work_id = ? AND deleted_at IS NULL',
      )
      .all(workId);
    return new Map(rows.map((r) => [PlatformSchema.parse(r.platform), r.revision]));
  }

  /** Revision a write must be based on: the row's, or 0 when there is none. */
  currentRevision(workId: string, platform: Platform): number {
    this.works.get(workId);
    return this.findRow(workId, platform)?.revision ?? 0;
  }

  async patch(
    workId: string,
    platform: Platform,
    baseRevision: string | null,
    change: Omit<PatchVariantOverridesRequest, 'base_revision'>,
  ): Promise<VariantView> {
    if (typeof change.body === 'string') {
      throw new ServiceError(
        400,
        'body_not_editable',
        'the platform body follows the work; edit the work, or send body: null to drop a legacy body override',
      );
    }
    if (change.layout_theme !== undefined && platform !== 'wechat_mp') {
      throw new ServiceError(
        400,
        'validation_error',
        'layout_theme is only for wechat_mp (公眾號 articles)',
        { field: 'layout_theme' },
      );
    }
    if (change.summary !== undefined && PLATFORM_LIMITS[platform].summaryMaxChars === null) {
      throw new ServiceError(400, 'validation_error', `${platform} has no 摘要／描述`, {
        field: 'summary',
      });
    }
    const src = await this.source(workId);
    const row = this.readyRow(src, platform);
    this.checkBase(row, baseRevision);
    const current =
      row === undefined || row.deleted_at !== null ? NO_OVERRIDES : readOverrides(row);
    const next: Overrides = { ...current, marks: { ...current.marks } };
    if (change.title !== undefined) next.title = change.title;
    if (change.summary !== undefined) {
      next.summary = change.summary === null || change.summary === '' ? null : change.summary;
    }
    if (change.tags !== undefined)
      next.tags = change.tags === null ? null : [...new Set(change.tags)];
    if (change.body !== undefined) next.body = null;
    if (change.cover !== undefined) next.cover = this.checkCover(src, change.cover);
    if (change.images !== undefined) {
      next.images = change.images === null ? null : this.imageOrder(src, current, change.images);
    }
    if (change.layout_theme !== undefined) next.layout_theme = change.layout_theme;
    // The owner picking a theme makes it the one new works follow (QC-136),
    // even when this work already had it; agents never change the user's pick.
    const picked =
      change.layout_theme !== undefined &&
      change.layout_theme !== null &&
      currentPrincipal()?.kind !== 'agent'
        ? change.layout_theme
        : null;
    const fields = FIELDS.filter((f) => !same(current[f], next[f]));
    if (fields.length === 0) {
      if (picked !== null) this.layoutThemes.remember(picked);
      return this.view(src, platform, row);
    }
    // QC-138: a field someone set is the user's; following the work again (or empty) clears it.
    for (const f of PUBLISH_FIELDS) {
      if (!fields.includes(f)) continue;
      next.marks = setMark(next.marks, f, next[f] === null ? undefined : 'user');
    }
    this.write(workId, platform, row, next, (revision) => {
      if (picked !== null) this.layoutThemes.remember(picked);
      this.feed?.record('work', workId, 'work.variant_changed', { platform, revision, fields });
    });
    return this.get(workId, platform);
  }

  /**
   * Drop every override: the row becomes a tombstone that takes the next
   * revision and keeps the history, so pre-delete revisions get 409 later.
   */
  async delete(workId: string, platform: Platform, baseRevision: string | null): Promise<void> {
    const src = await this.source(workId);
    const row = this.readyRow(src, platform);
    if (row === undefined || row.deleted_at !== null) throw notFound('platform variant');
    this.checkBase(row, baseRevision);
    const tombstone = row.revision + 1;
    const now = new Date().toISOString();
    this.db.transaction(() => {
      const updated = this.db
        .prepare(
          `UPDATE platform_variants SET title_override = NULL, cover_override = NULL,
             image_order_override = NULL, tags_override = NULL, body_override = NULL,
             layout_theme = NULL, summary_override = NULL, field_marks = NULL,
             revision = ?, deleted_at = ?, updated_at = ?
           WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
        )
        .run(tombstone, now, now, row.id, row.revision);
      if (updated.changes !== 1) throw this.conflict(row.id, String(row.revision));
      this.insertRevision(row.id, tombstone, NO_OVERRIDES, now);
      this.feed?.record('work', workId, 'work.variant_deleted', {
        platform,
        revision: tombstone,
      });
    })();
  }

  /**
   * Deprecated `POST …/variants` (QC-084): give platforms without a live row
   * a row with no overrides (everything follows the work).
   */
  async generate(
    workId: string,
    platforms: readonly Platform[],
  ): Promise<{ created: VariantView[]; skipped: Platform[] }> {
    const src = await this.source(workId);
    const created: VariantView[] = [];
    const skipped: Platform[] = [];
    for (const platform of PLATFORM_ORDER.filter((p) => platforms.includes(p))) {
      const row = this.readyRow(src, platform);
      if (row !== undefined && row.deleted_at === null) {
        skipped.push(platform);
        continue;
      }
      this.write(workId, platform, row, NO_OVERRIDES, (revision) => {
        this.feed?.record('work', workId, 'work.variant_created', { platform, revision });
      });
      created.push(this.view(src, platform, this.findRow(workId, platform)));
    }
    return { created, skipped };
  }

  /**
   * Deprecated `POST …/variants/:platform/draft` (QC-084): follow the work
   * again in every field. Creates an empty row when there is none.
   */
  async redraft(
    workId: string,
    platform: Platform,
    baseRevision: string | null,
  ): Promise<{ variant: VariantView; created: boolean }> {
    const src = await this.source(workId);
    const row = this.readyRow(src, platform);
    if (row === undefined || row.deleted_at !== null) {
      const { created } = await this.generate(workId, [platform]);
      const variant = created[0];
      if (variant === undefined) throw notFound('platform variant');
      return { variant, created: true };
    }
    return {
      variant: await this.patch(workId, platform, baseRevision, {
        title: null,
        cover: null,
        images: null,
        tags: null,
        body: null,
      }),
      created: false,
    };
  }

  revisions(workId: string, platform: Platform): VariantOverrideRevision[] {
    const row = this.requireRow(workId, platform);
    return this.db
      .prepare<[string], VariantRevisionRow>(
        'SELECT * FROM platform_variant_revisions WHERE variant_id = ? ORDER BY revision DESC',
      )
      .all(row.id)
      .map((r) => toRevision(r, platform));
  }

  revision(workId: string, platform: Platform, revision: number): VariantOverrideRevision {
    const row = this.requireRow(workId, platform);
    const r = this.db
      .prepare<[string, number], VariantRevisionRow>(
        'SELECT * FROM platform_variant_revisions WHERE variant_id = ? AND revision = ?',
      )
      .get(row.id, revision);
    if (!r) throw notFound('variant revision');
    return toRevision(r, platform);
  }

  // ---- resolution ---------------------------------------------------------------

  /**
   * What the work gives every platform: title and tags, the body source, the
   * cover (the `cover` link, else the first image; for image and video works
   * their front-matter cover) and the images in order (Markdown images that
   * are assets, then other linked `body` images; or the front-matter images).
   */
  private async source(workId: string): Promise<WorkSource> {
    const work = this.works.get(workId);
    if (work.media != null) {
      const own = [
        ...new Set(work.media.images.flatMap((i) => (i.asset_id === null ? [] : [i.asset_id]))),
      ];
      const c = work.media.cover;
      const cover: VariantCover | null =
        c?.kind === 'frame'
          ? { time_seconds: c.time_seconds }
          : c?.kind === 'image' && c.item.asset_id !== null
            ? { asset_id: c.item.asset_id }
            : own[0] === undefined
              ? null
              : { asset_id: own[0] };
      return { work, cover, images: own };
    }
    const resolved = await this.media.resolve(workId, SYSTEM_PRINCIPAL);
    const links = this.assets.workAssets(workId);
    const images: string[] = [];
    for (const item of resolved.items) {
      if (item.status === 'resolved' && item.kind === 'image' && item.asset_id !== null) {
        if (!images.includes(item.asset_id)) images.push(item.asset_id);
      }
    }
    for (const link of links) {
      if (link.role === 'body' && link.asset.kind === 'image' && !images.includes(link.asset.id)) {
        images.push(link.asset.id);
      }
    }
    const linkedCover = links.find(
      (l) =>
        l.role === 'cover' &&
        (l.asset.kind === 'image' ||
          resolved.items.some((i) => i.asset_id === l.asset.id && i.kind === 'image')),
    )?.asset.id;
    const coverId = linkedCover ?? images[0] ?? null;
    return { work, cover: coverId === null ? null : { asset_id: coverId }, images };
  }

  private view(src: WorkSource, platform: Platform, row: VariantRow | undefined): VariantView {
    const live = row !== undefined && row.deleted_at === null;
    const o = live ? readOverrides(row) : NO_OVERRIDES;
    const work = src.work;
    const body: DerivedBody =
      o.body !== null
        ? {
            format: PLATFORM_LIMITS[platform].bodyFormat,
            text: o.body,
            blocks: [],
            map: [],
          }
        : deriveWorkVariantBody(work, platform);
    const title = o.title ?? work.title;
    const tags = o.tags ?? [...work.tags];
    const images = applyImages(src.images, o.images);
    const hidden = o.images === null ? [] : src.images.filter((id) => !images.includes(id));
    return VariantViewSchema.parse({
      work_id: work.id,
      platform,
      exists: live,
      revision: row?.revision ?? 0,
      title,
      title_source: o.title === null ? 'work' : 'override',
      body: body.text,
      body_source: o.body === null ? 'work' : 'legacy_override',
      body_format: body.format,
      cover: o.cover ?? src.cover,
      cover_source: o.cover === null ? 'work' : 'override',
      images,
      images_source: o.images === null ? 'work' : 'override',
      hidden_images: hidden,
      tags,
      tags_source: o.tags === null ? 'work' : 'override',
      summary: PLATFORM_LIMITS[platform].summaryMaxChars === null ? null : o.summary,
      summary_max_chars: PLATFORM_LIMITS[platform].summaryMaxChars,
      field_marks: o.marks,
      warnings: [
        ...checkDerivedLimits(platform, { title, body, image_asset_ids: images, tags }, work.type),
        ...summaryWarnings(platform, o.summary),
      ],
      ...this.layoutTheme(platform, o.layout_theme),
      updated_at: live ? row.updated_at : null,
    });
  }

  /** 公眾號's own theme and the one it renders with: own, else last picked, else 素箋. */
  private layoutTheme(
    platform: Platform,
    own: WechatLayoutTheme | null,
  ): Pick<VariantView, 'layout_theme' | 'layout_theme_effective' | 'layout_theme_source'> {
    if (platform !== 'wechat_mp') {
      return { layout_theme: null, layout_theme_effective: null, layout_theme_source: null };
    }
    if (own !== null) {
      return { layout_theme: own, layout_theme_effective: own, layout_theme_source: 'override' };
    }
    const picked = this.layoutThemes.current();
    return picked === null
      ? {
          layout_theme: null,
          layout_theme_effective: DEFAULT_WECHAT_LAYOUT_THEME,
          layout_theme_source: 'default',
        }
      : { layout_theme: null, layout_theme_effective: picked, layout_theme_source: 'preference' };
  }

  // ---- migration of pre-QC-084 rows ------------------------------------------------

  /** The row for a platform with its old values turned into overrides (see `backfill`). */
  private readyRow(src: WorkSource, platform: Platform): VariantRow | undefined {
    const row = this.findRow(src.work.id, platform);
    if (row === undefined || row.overrides_ready === 1) return row;
    this.backfill(src, platform, row);
    return this.findRow(src.work.id, platform);
  }

  /**
   * Turn a pre-QC-084 row into overrides (migration 0020, run on first access
   * because it needs the work's files). A field becomes an override only if
   * its value differs from what the work gives now AND the user changed it
   * after the last rule-based draft; a value that only differs because the
   * work changed later follows the work. `inherit` rows follow the work in
   * title, body and tags. The old columns are left as they were, the
   * revision does not move and no event is sent.
   */
  private backfill(src: WorkSource, platform: Platform, row: VariantRow): void {
    let o: Overrides = NO_OVERRIDES;
    if (row.deleted_at === null) {
      const draft = this.db
        .prepare<[string], VariantRevisionRow>(
          `SELECT * FROM platform_variant_revisions
           WHERE variant_id = ? AND source = 'draft' AND overrides_format = 0
           ORDER BY revision DESC LIMIT 1`,
        )
        .get(row.id);
      const old = {
        title: row.title,
        body: row.body.trim(),
        cover: coverFromColumns(row.cover_asset_id, row.cover_time_seconds),
        images: jsonArray(row.image_asset_ids),
        tags: jsonArray(row.tags),
      };
      const drafted =
        draft === undefined
          ? undefined
          : {
              title: draft.title,
              body: draft.body.trim(),
              cover: coverFromColumns(draft.cover_asset_id, draft.cover_time_seconds),
              images: jsonArray(draft.image_asset_ids),
              tags: jsonArray(draft.tags),
            };
      const inherit = row.inherit === 1;
      const keep = (field: keyof typeof old, now: unknown): boolean =>
        !same(old[field], now) && (drafted === undefined || !same(old[field], drafted[field]));
      const work = src.work;
      o = {
        title: !inherit && keep('title', work.title) ? old.title : null,
        body:
          !inherit && keep('body', deriveWorkVariantBody(work, platform).text) ? row.body : null,
        tags: !inherit && keep('tags', [...work.tags]) ? old.tags : null,
        cover: old.cover !== null && keep('cover', src.cover) ? old.cover : null,
        images: keep('images', src.images)
          ? {
              order: old.images,
              hidden: src.images.filter((id) => !old.images.includes(id)),
              extra: old.images.filter((id) => !src.images.includes(id)),
            }
          : null,
        layout_theme: null,
        summary: null,
        marks: {},
      };
    }
    this.db
      .prepare(
        `UPDATE platform_variants SET title_override = ?, cover_override = ?,
           image_order_override = ?, tags_override = ?, body_override = ?, layout_theme = ?,
           summary_override = ?, field_marks = ?, overrides_ready = 1
         WHERE id = ? AND overrides_ready = 0`,
      )
      .run(...columns(o), row.id);
  }

  // ---- writes ---------------------------------------------------------------------

  /** Write overrides as the next revision (new row, revived tombstone, or update). */
  private write(
    workId: string,
    platform: Platform,
    row: VariantRow | undefined,
    o: Overrides,
    record: (revision: number) => void,
    aiJobId: string | null = null,
  ): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      if (row === undefined) {
        const id = randomUUID();
        try {
          this.db
            .prepare(
              `INSERT INTO platform_variants (id, work_id, platform, revision, created_at, updated_at,
                 title_override, cover_override, image_order_override, tags_override, body_override,
                 layout_theme, summary_override, field_marks, overrides_ready)
               VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            )
            .run(id, workId, platform, now, now, ...columns(o));
        } catch (err) {
          // Another write created the row from the same base (0).
          if (err instanceof Error && 'code' in err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            throw new ServiceError(
              409,
              'revision_conflict',
              'platform variant was changed since base_revision; reload and merge before saving',
              {
                current_revision: this.findRow(workId, platform)?.revision ?? null,
                base_revision: '0',
              },
            );
          }
          throw err;
        }
        this.insertRevision(id, 1, o, now, aiJobId);
        record(1);
        return;
      }
      const next = row.revision + 1;
      const updated = this.db
        .prepare(
          `UPDATE platform_variants SET title_override = ?, cover_override = ?,
             image_order_override = ?, tags_override = ?, body_override = ?, layout_theme = ?,
             summary_override = ?, field_marks = ?,
             revision = ?, deleted_at = NULL, updated_at = ?
           WHERE id = ? AND revision = ?`,
        )
        .run(...columns(o), next, now, row.id, row.revision);
      if (updated.changes !== 1) throw this.conflict(row.id, String(row.revision));
      this.insertRevision(row.id, next, o, now, aiJobId);
      record(next);
    })();
  }

  /** History row in the QC-084 format; the old content columns are left empty. */
  private insertRevision(
    variantId: string,
    revision: number,
    o: Overrides,
    at: string,
    aiJobId: string | null = null,
  ): void {
    this.db
      .prepare(
        `INSERT INTO platform_variant_revisions (variant_id, revision, source, title, body,
           cover_asset_id, image_asset_ids, tags, created_at, title_override, cover_override,
           image_order_override, tags_override, body_override, layout_theme, summary_override,
           field_marks, overrides_format, ai_job_id)
         VALUES (?, ?, 'edit', '', '', NULL, '[]', '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(variantId, revision, at, ...columns(o), aiJobId);
  }

  /** A cover override must be an image asset, or a frame of a video work. */
  private checkCover(src: WorkSource, cover: VariantCover | null): VariantCover | null {
    if (cover === null) return null;
    if ('time_seconds' in cover) {
      if (src.work.type !== 'video') {
        throw new ServiceError(400, 'validation_error', 'a frame cover needs a video work');
      }
      return cover;
    }
    this.requireImages([cover.asset_id]);
    return cover;
  }

  /**
   * An images override from the ids to show: they must be images of the work,
   * or extra images the variant already had before QC-084. Work images left
   * out are hidden.
   */
  private imageOrder(src: WorkSource, current: Overrides, ids: readonly string[]): ImageOrder {
    const allowedExtra = new Set(current.images?.extra ?? []);
    const foreign = ids.filter((id) => !src.images.includes(id) && !allowedExtra.has(id));
    if (foreign.length > 0) {
      throw new ServiceError(
        400,
        'validation_error',
        'images must be images of the work; add an image to the work first',
        { invalid_asset_ids: foreign },
      );
    }
    this.requireImages(ids);
    return {
      order: [...ids],
      hidden: src.images.filter((id) => !ids.includes(id)),
      extra: ids.filter((id) => !src.images.includes(id)),
    };
  }

  private requireImages(ids: readonly string[]): void {
    const bad: string[] = [];
    for (const id of new Set(ids)) {
      const row = this.db
        .prepare<[string], { kind: string }>('SELECT kind FROM assets WHERE id = ?')
        .get(id);
      if (row?.kind !== 'image') bad.push(id);
    }
    if (bad.length > 0) {
      throw new ServiceError(
        400,
        'validation_error',
        'cover and images must be existing image assets',
        {
          invalid_asset_ids: bad,
        },
      );
    }
  }

  /** 428 without a base, 409 with `current_revision` (a number) when stale. */
  private checkBase(row: VariantRow | undefined, base: string | null): void {
    const current = row?.revision ?? 0;
    const check = checkRevision(base, String(current));
    if (check.ok) return;
    if (check.reason === 'missing_base') {
      throw new ServiceError(
        428,
        'precondition_required',
        'base_revision or If-Match is required to change a platform variant',
        { current_revision: current },
      );
    }
    if (row === undefined) {
      throw new ServiceError(
        409,
        'revision_conflict',
        'platform variant was changed since base_revision; reload and merge before saving',
        { current_revision: 0, base_revision: check.base },
      );
    }
    throw this.conflict(row.id, check.base);
  }

  private conflict(variantId: string, base: string): ServiceError {
    const current = this.db
      .prepare<[string], { revision: number }>(
        'SELECT revision FROM platform_variants WHERE id = ?',
      )
      .get(variantId);
    return new ServiceError(
      409,
      'revision_conflict',
      'platform variant was changed since base_revision; reload and merge before saving',
      { current_revision: current?.revision ?? null, base_revision: base },
    );
  }

  /** The variant row for a platform, including a tombstone. */
  private findRow(workId: string, platform: Platform): VariantRow | undefined {
    return this.db
      .prepare<[string, string], VariantRow>(
        'SELECT * FROM platform_variants WHERE work_id = ? AND platform = ?',
      )
      .get(workId, platform);
  }

  /** A row with history (live or tombstone); 404 for platforms never overridden. */
  private requireRow(workId: string, platform: Platform): VariantRow {
    this.works.get(workId);
    const row = this.findRow(workId, platform);
    if (!row) throw notFound('platform variant');
    return row;
  }
}

/** QC-138: 摘要／描述 over the platform's reference limit (never blocks a save). */
function summaryWarnings(platform: Platform, summary: string | null): VariantWarning[] {
  const limit = PLATFORM_LIMITS[platform].summaryMaxChars;
  if (limit === null || summary === null) return [];
  const actual = charCount(summary);
  if (actual <= limit) return [];
  return [
    {
      code: 'summary_too_long',
      field: 'summary',
      limit,
      actual,
      message: `摘要共 ${String(actual)} 字，超過參考上限 ${String(limit)} 字`,
    },
  ];
}

function toRevision(r: VariantRevisionRow, platform: Platform): VariantOverrideRevision {
  const modern = r.overrides_format === 1;
  const o = readOverrides(r);
  return VariantOverrideRevisionSchema.parse({
    platform,
    revision: r.revision,
    source: modern ? (r.ai_job_id === null ? 'override' : 'ai') : r.source,
    ai_job_id: r.ai_job_id,
    overrides: modern
      ? {
          title: o.title,
          cover: o.cover,
          images: o.images?.order ?? null,
          hidden_images: o.images?.hidden ?? [],
          tags: o.tags,
          body: o.body,
          layout_theme: o.layout_theme,
          summary: o.summary,
          field_marks: o.marks,
        }
      : null,
    legacy: modern
      ? null
      : {
          title: r.title,
          body: r.body,
          cover: coverFromColumns(r.cover_asset_id, r.cover_time_seconds),
          image_asset_ids: jsonArray(r.image_asset_ids),
          tags: jsonArray(r.tags),
          inherit: r.inherit === 1,
        },
    created_at: r.created_at,
  });
}
