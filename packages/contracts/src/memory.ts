import { z } from 'zod';
import { IdSchema as id } from './entities.js';

export const MemoryModeSchema = z.enum(['normal', 'read_only', 'off']);
export type MemoryMode = z.infer<typeof MemoryModeSchema>;
export const MemoryScopeSchema = z.enum(['personal', 'project', 'work', 'session']);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;
export const MemoryUseSchema = z.object({
  id,
  revision: z.string(),
  kind: z.enum(['memory', 'work', 'asset']),
  title: z.string(),
});
export type MemoryUse = z.infer<typeof MemoryUseSchema>;
export const MemoryOptions = {
  memory_mode: MemoryModeSchema.optional(),
  project_id: id.optional(),
  session_id: id.optional(),
};
const content = z.string().trim().min(1).max(2000);
const base = { id, revision: z.number().int().positive() };
export const MemoryReviewSettingsSchema = z.strictObject({
  revision: base.revision,
  project_id: id.nullable(),
  semantic: z.boolean(),
  summaries: z.boolean(),
  paused: z.boolean(),
});
export type MemoryReviewSettings = z.infer<typeof MemoryReviewSettingsSchema>;
export const MemoryActionSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('remember'),
    scope: MemoryScopeSchema,
    scope_id: id.optional(),
    content,
    valid_until: z.iso.datetime().optional(),
  }),
  z.object({ op: z.literal('correct'), ...base, content }),
  z.object({ op: z.enum(['disable', 'enable', 'forget', 'rollback']), ...base }),
  z.object({ op: z.literal('delete_source'), id }),
  z.object({ op: z.literal('policy'), project_id: id, inherit: z.boolean() }),
  z.object({ op: z.literal('background'), enabled: z.boolean() }),
  z.object({ op: z.literal('backfill'), enabled: z.boolean(), project_id: id.optional() }),
  z.object({ op: z.literal('consolidate') }),
  MemoryReviewSettingsSchema.extend({ op: z.literal('review_settings') }),
]);
export type MemoryAction = z.infer<typeof MemoryActionSchema>;
export const MemoryItemSchema = z.object({
  ...base,
  scope: MemoryScopeSchema,
  scope_id: id.nullable(),
  content: z.string(),
  kind: z.string(),
  basis: z.enum(['explicit', 'inferred', 'verified_result']),
  status: z.enum(['active', 'disabled', 'needs_review']),
  valid_from: z.string(),
  valid_until: z.string().nullable(),
  sources: z.array(
    z.object({ id, type: z.string(), ref: z.string(), text: z.string(), event_at: z.string() }),
  ),
});
export type MemoryItem = z.infer<typeof MemoryItemSchema>;
export const MemoryStateSchema = z.object({
  capabilities: z.object({ reviews: z.boolean(), summaries: z.boolean() }).optional(),
  state_revision: base.revision.optional(),
  review_count: z.number().int().nonnegative().optional(),
  background_state: MemoryReviewSettingsSchema.optional(),
  items: z.array(MemoryItemSchema),
  views: z.array(
    z.object({
      ...base,
      scope: MemoryScopeSchema,
      scope_id: id.nullable(),
      topic: z.string(),
      content: z.string(),
      previous: z.string().nullable(),
    }),
  ),
  policies: z.array(z.object({ project_id: id, inherit: z.boolean() })),
  pending: z.number(),
  background: z.boolean(),
  backfill: z.boolean(),
  quarantined: z.boolean(),
  degraded: z.boolean().optional(),
  usage: z.object({ runs: z.number(), elapsed_ms: z.number(), cost: z.number() }),
});
export type MemoryState = z.infer<typeof MemoryStateSchema>;

export const MemoryReviewStatusSchema = z.enum([
  'pending',
  'approved',
  'rejected',
  'stale',
  'expired',
]);
export type MemoryReviewStatus = z.infer<typeof MemoryReviewStatusSchema>;
export const MemoryReviewEvidenceSchema = z.object({
  ...base,
  ref: z.string(),
  text: z.string(),
  event_at: z.string(),
});
export type MemoryReviewEvidence = z.infer<typeof MemoryReviewEvidenceSchema>;
export const MemoryReviewSchema = z.object({
  ...base,
  status: MemoryReviewStatusSchema,
  operation: z.enum(['add', 'merge', 'replace', 'narrow', 'expire', 'summary']),
  topic_id: z.string(),
  target_ids: z.array(id),
  scope: MemoryScopeSchema,
  scope_id: id.nullable(),
  platform: z.string().nullable(),
  before: z.array(z.string()),
  after: z.string(),
  reason: z.string(),
  exceptions: z.array(z.string()),
  support: z.array(MemoryReviewEvidenceSchema),
  counterevidence: z.array(MemoryReviewEvidenceSchema),
  sentences: z.array(z.string()),
  expires_at: z.string(),
  manual: z.boolean(),
  valid_until: z.string().nullable(),
});
export type MemoryReview = z.infer<typeof MemoryReviewSchema>;
export const MemoryReviewQuerySchema = z.strictObject({
  status: MemoryReviewStatusSchema.optional(),
  scope: MemoryScopeSchema.optional(),
  scope_id: id.optional(),
  cursor: z
    .string()
    .regex(/^[1-9][0-9]{0,14}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type MemoryReviewQuery = z.infer<typeof MemoryReviewQuerySchema>;
export const MemoryReviewsSchema = z.object({
  items: z.array(MemoryReviewSchema),
  next_cursor: z.string().nullable(),
});
export type MemoryReviews = z.infer<typeof MemoryReviewsSchema>;
const resolution = { revision: base.revision, idempotency_key: z.string().trim().min(1).max(128) };
export const MemoryReviewActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...resolution, action: z.enum(['approve', 'reject']) }),
  z.strictObject({
    ...resolution,
    action: z.literal('edit'),
    content,
    valid_until: z.iso.datetime().nullable().optional(),
  }),
]);
export type MemoryReviewAction = z.infer<typeof MemoryReviewActionSchema>;
export const MemoryReviewResultSchema = z.object({
  ...base,
  status: MemoryReviewStatusSchema,
  item_id: id.nullable(),
  item_revision: base.revision.nullable(),
});
export type MemoryReviewResult = z.infer<typeof MemoryReviewResultSchema>;
const uses = z.array(
  MemoryUseSchema.extend({
    sources: z.array(MemoryReviewEvidenceSchema),
    sentences: z.array(z.string()),
  }),
);
export const MemoryUsesSchema = z.object({ supplied: uses, applied: uses, cited: uses });
export type MemoryUses = z.infer<typeof MemoryUsesSchema>;
