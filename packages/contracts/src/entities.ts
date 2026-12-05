import { z } from 'zod';

/**
 * Core entities from plan section 3. Field names are snake_case to match the
 * HTTP wire format and the SQLite columns.
 */

export const IdSchema = z.uuid();
export const TimestampSchema = z.iso.datetime({ offset: true });
export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'expected lowercase hex sha256');

export const WorkTypeSchema = z.enum(['article', 'image', 'video', 'mixed']);
export type WorkType = z.infer<typeof WorkTypeSchema>;

/** 創作中 / 待審核 / 待發布 / 已發布 */
export const WorkStatusSchema = z.enum(['drafting', 'in_review', 'ready', 'published']);
export type WorkStatus = z.infer<typeof WorkStatusSchema>;

/** managed = lives under `library/`; external = indexed in a mounted folder, never moved. */
export const StorageModeSchema = z.enum(['managed', 'external']);
export type StorageMode = z.infer<typeof StorageModeSchema>;

export const PlatformSchema = z.enum(['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels']);
export type Platform = z.infer<typeof PlatformSchema>;

export const TagSchema = z.string().trim().min(1).max(64);
export const TagsSchema = z.array(TagSchema).max(64);

/** QC-113: a work's group in one project. */
export const WorkProjectGroupSchema = z.object({
  project_id: IdSchema,
  group_id: IdSchema,
  group_name: z.string(),
  /** The group is a series (系列). */
  ordered: z.boolean(),
  /** 1-based episode number in a series; null in a group that is not one. */
  episode: z.number().int().positive().nullable(),
});
export type WorkProjectGroup = z.infer<typeof WorkProjectGroupSchema>;

export const WorkSchema = z.object({
  id: IdSchema,
  title: z.string().min(1).max(500),
  type: WorkTypeSchema,
  status: WorkStatusSchema,
  tags: TagsSchema,
  /** Free-form origin label, e.g. `api:agent-name`, `cli`, `mac-app`. */
  source: z.string().min(1).max(200),
  storage_mode: StorageModeSchema,
  current_revision_id: IdSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  /** External works only: the mount the file lives in (QC-007). Absent or null for managed works. */
  mount_id: IdSchema.nullable().optional(),
  /** External works only: `present`, `missing` (deleted/moved away) or `unmounted`. */
  external_state: z.enum(['present', 'missing', 'unmounted']).nullable().optional(),
  /** External works only: path of the file relative to the mount root. */
  external_path: z.string().nullable().optional(),
  /** Set while the work is in 回收站 (QC-051); null when active. */
  deleted_at: TimestampSchema.nullable().optional(),
  /** When a work in 回收站 is deleted permanently by itself (30 days after `deleted_at`). */
  purge_at: TimestampSchema.nullable().optional(),
  /** Projects the work is in (QC-062), deleted projects left out; archived ones included. */
  project_ids: z.array(IdSchema).optional(),
  /**
   * QC-113: the work's group in each of those projects where it is in one
   * (none listed means 未分組 there), for 「› 分組 #集數」 on cards. Absent
   * from older servers.
   */
  project_groups: z.array(WorkProjectGroupSchema).optional(),
  /** How it was removed; null when active. See `WorkRemovalSchema`. */
  removal: z.enum(['trashed', 'unindexed', 'original_trashed']).nullable().optional(),
});
export type Work = z.infer<typeof WorkSchema>;

export const AssetKindSchema = z.enum(['image', 'video', 'audio', 'markdown', 'other']);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const AssetOriginSchema = z.enum(['upload', 'url', 'folder', 'api', 'manual']);
export type AssetOrigin = z.infer<typeof AssetOriginSchema>;

export const AssetSchema = z.object({
  id: IdSchema,
  kind: AssetKindSchema,
  /** Path relative to `CREATORHUB_HOME` for managed assets; never exposed to clients as a file URL. */
  path: z.string().min(1),
  sha256: Sha256Schema,
  mime_type: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  duration: z.number().nonnegative().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  origin: AssetOriginSchema,
  created_at: TimestampSchema,
});
export type Asset = z.infer<typeof AssetSchema>;

export const WorkAssetRoleSchema = z.enum(['cover', 'body', 'video']);
export type WorkAssetRole = z.infer<typeof WorkAssetRoleSchema>;

export const WorkAssetSchema = z.object({
  work_id: IdSchema,
  asset_id: IdSchema,
  role: WorkAssetRoleSchema,
  position: z.number().int().nonnegative(),
});
export type WorkAsset = z.infer<typeof WorkAssetSchema>;

export const PlatformVariantSchema = z.object({
  id: IdSchema,
  work_id: IdSchema,
  platform: PlatformSchema,
  title: z.string().max(500),
  body: z.string(),
  cover_asset_id: IdSchema.nullable(),
  tags: TagsSchema,
  revision: z.number().int().positive(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type PlatformVariant = z.infer<typeof PlatformVariantSchema>;

export const RevisionSourceSchema = z.enum([
  'create',
  'edit',
  'external',
  'restore',
  'ai_accepted',
]);
export type RevisionSource = z.infer<typeof RevisionSourceSchema>;

export const RevisionSchema = z.object({
  work_id: IdSchema,
  revision_id: IdSchema,
  parent_revision_id: IdSchema.nullable(),
  content_hash: Sha256Schema,
  created_at: TimestampSchema,
  source: RevisionSourceSchema,
  /** For `ai_accepted` revisions: the AI job whose candidate was accepted (QC-022). */
  ai_job_id: IdSchema.nullable().optional(),
  /**
   * The agent behind this revision (QC-089): a proposal the user accepted
   * (`via: proposal`, `source` is `edit`) or a direct body edit by a token
   * allowed to make one (`via: direct`). `restore_to` is the revision just
   * before, kept as the snapshot to restore. Null or absent otherwise.
   */
  agent: z
    .object({
      token_id: IdSchema,
      name: z.string(),
      via: z.enum(['proposal', 'direct']),
      proposal_id: IdSchema.nullable(),
      restore_to: IdSchema.nullable(),
    })
    .nullable()
    .optional(),
});
export type Revision = z.infer<typeof RevisionSchema>;

export const JobStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const ImportMethodSchema = z.enum(['markdown', 'upload', 'url', 'folder']);
export type ImportMethod = z.infer<typeof ImportMethodSchema>;

export const ImportJobSchema = z.object({
  id: IdSchema,
  method: ImportMethodSchema,
  status: JobStatusSchema,
  progress: z.number().min(0).max(1),
  retry_count: z.number().int().nonnegative(),
  error: z.string().nullable(),
  idempotency_key: z.string().min(1).max(200).nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type ImportJob = z.infer<typeof ImportJobSchema>;

export const AIActionSchema = z.enum([
  'suggest_title',
  'suggest_summary',
  'suggest_tags',
  'rewrite',
  'platform_variant',
  'video_understanding',
  /** New API `images/generations` (QC-070). */
  'image_generation',
  /** Write or rewrite a prompt-library entry (QC-075). */
  'prompt_suggestion',
  /** A 頁間 conversation reply (QC-208). */
  'conversation',
]);
export type AIAction = z.infer<typeof AIActionSchema>;

export const AIJobSchema = z.object({
  id: IdSchema,
  work_id: IdSchema.nullable(),
  model: z.string().min(1),
  action: AIActionSchema,
  source_revision: IdSchema.nullable(),
  status: JobStatusSchema,
  result: z.unknown().nullable(),
  usage: z.record(z.string(), z.number()).nullable(),
  cost_estimate: z.number().nonnegative().nullable(),
  error: z.string().nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type AIJob = z.infer<typeof AIJobSchema>;
