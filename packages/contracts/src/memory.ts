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
  background: z.boolean(),
  backfill: z.boolean(),
  quarantined: z.boolean(),
  degraded: z.boolean().optional(),
  usage: z.object({ runs: z.number(), elapsed_ms: z.number(), cost: z.number() }),
});
export type MemoryState = z.infer<typeof MemoryStateSchema>;
