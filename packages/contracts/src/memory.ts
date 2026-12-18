import { z } from 'zod';
import { IdSchema as id, PlatformSchema } from './entities.js';

export const MEMORY_PROMPT_VERSION = 1;

export interface VerifiedMemoryModel {
  readonly provider: string;
  readonly model: string;
  readonly prompt_version: number;
}

export const VERIFIED_MEMORY_MODELS: readonly VerifiedMemoryModel[] = [];

export function isVerifiedMemoryModel(provider: string, model: string): boolean {
  return VERIFIED_MEMORY_MODELS.some(
    (entry) =>
      entry.provider === provider &&
      entry.model === model &&
      entry.prompt_version === MEMORY_PROMPT_VERSION,
  );
}

export const MemoryModeSchema = z.enum(['normal', 'read_only', 'off']);
export type MemoryMode = z.infer<typeof MemoryModeSchema>;
export const WritingMemoryModeSchema = z.enum(['normal', 'off']);
export type WritingMemoryMode = z.infer<typeof WritingMemoryModeSchema>;
export const MemoryScopeSchema = z.enum(['personal', 'project', 'work', 'session']);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;
export const MemoryUseSchema = z.object({
  id,
  revision: z.string(),
  kind: z.enum(['memory', 'work', 'asset']),
  title: z.string(),
});
export type MemoryUse = z.infer<typeof MemoryUseSchema>;

export const MemoryRuleFieldSchema = z.enum(['title', 'summary', 'tags', 'body']);
export type MemoryRuleField = z.infer<typeof MemoryRuleFieldSchema>;
export const MemoryForbidClassSchema = z.enum(['emoji', 'exclamation', 'dash', 'hashtag']);
export type MemoryForbidClass = z.infer<typeof MemoryForbidClassSchema>;

const ruleBase = {
  alias: z.string(),
  platform: PlatformSchema.nullable(),
  field: MemoryRuleFieldSchema.nullable(),
  scope: MemoryScopeSchema,
  date: z.string(),
};

export const MemoryRuleSchema = z.discriminatedUnion('kind', [
  z.object({
    ...ruleBase,
    kind: z.literal('max'),
    value: z.number().int().positive(),
  }),
  z.object({
    ...ruleBase,
    kind: z.literal('forbid'),
    terms: z.array(z.string()),
    classes: z.array(MemoryForbidClassSchema),
  }),
  z.object({
    ...ruleBase,
    kind: z.literal('ending'),
    text: z.string(),
  }),
]);
export type MemoryRule = z.infer<typeof MemoryRuleSchema>;

/**
 * A hard memory rule that remained unmet after rewrites (QC-280).
 * `content` holds only a short canonical rule summary, never raw memory text.
 */
export const MemoryUnmetSchema = z.object({
  alias: z.string().optional(),
  content: z.string(),
  actual: z.number().int().nonnegative().optional(),
  limit: z.number().int().nonnegative().optional(),
});
export type MemoryUnmet = z.infer<typeof MemoryUnmetSchema>;

export const MemoryResultMarks = {
  memory_sent: z.array(MemoryUseSchema).optional(),
  memory_unmet: z.array(MemoryUnmetSchema).optional(),
  memory_omitted: z.number().int().nonnegative().optional(),
};

export const MemoryOptions = {
  memory_mode: MemoryModeSchema.optional(),
  project_id: id.optional(),
  session_id: id.optional(),
};
const content = z.string().trim().min(1).max(2000);
const base = { id, revision: z.number().int().positive() };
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
  rules: z.array(MemoryRuleSchema).optional(),
});
export type MemoryItem = z.infer<typeof MemoryItemSchema>;
export const MemoryStateSchema = z.object({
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
  failed: z.number().int().nonnegative().optional(),
  background: z.boolean(),
  backfill: z.boolean(),
  quarantined: z.boolean(),
  degraded: z.boolean().optional(),
  usage: z.object({ runs: z.number(), elapsed_ms: z.number(), cost: z.number() }),
});
export type MemoryState = z.infer<typeof MemoryStateSchema>;
