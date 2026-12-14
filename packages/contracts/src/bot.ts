import { MemoryUseSchema, MemoryOptions } from './memory.js';
import { z } from 'zod';
import { IdSchema, TimestampSchema, WorkTypeSchema } from './entities.js';
import { AiLanguageRequestShape } from './ai-prompts.js';
import { AiProviderSchema } from './ai.js';
import { IdempotencyKeySchema } from './imports.js';

export const BotEngineSchema = z.enum(['loopx', 'local']);
export const BotStepSchema = z.object({
  label: z.string(),
  status: z.enum(['running', 'waiting', 'succeeded', 'failed', 'cancelled']),
  detail: z.string(),
});
export const BotResolveSchema = z.strictObject({
  confirmation_id: IdSchema,
  approve: z.boolean(),
});
export type BotResolve = z.infer<typeof BotResolveSchema>;
export const BotTaskSchema = z.object({
  confirmation: z
    .strictObject({
      id: IdSchema,
      kind: z.enum(['reminder', 'memory']),
      summary: z.string(),
      expires_at: TimestampSchema,
    })
    .optional(),
  results: z
    .array(z.strictObject({ id: IdSchema, title: z.string(), type: WorkTypeSchema }))
    .optional(),
  memory_used: z.array(MemoryUseSchema).optional(),
  reminder_scheduled: z.boolean().optional(),
  origin: z.enum(['user', 'proactive_reminder']).optional(),
  id: IdSchema,
  seq: z.number().int().positive(),
  text: z.string(),
  reply: z.string(),
  status: z.enum(['queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled']),
  work_id: IdSchema.nullable(),
  work_title: z.string().nullable(),
  steps: z.array(BotStepSchema),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  next_run_at: TimestampSchema.nullable(),
  engine: BotEngineSchema,
  /**
   * The author recalled their message (mobile-bot-cleanup-api): `text` is
   * empty and the message is left out of what later turns send to the model.
   */
  text_recalled_at: TimestampSchema.nullable().optional(),
  /** The author deleted the reply: `reply` is empty, the card and results are gone. */
  reply_deleted_at: TimestampSchema.nullable().optional(),
});
export const BotPageSchema = z.object({
  items: z.array(BotTaskSchema),
  has_more: z.boolean(),
  engine: BotEngineSchema,
});
export const BotQuerySchema = z.object({
  channel: z.literal('home').optional(),
  session_id: IdSchema.optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});
export const BotSendRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(16000),
    idempotency_key: IdempotencyKeySchema,
    ...MemoryOptions,
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((zone) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: zone });
          return true;
        } catch {
          return false;
        }
      }, 'Invalid time zone')
      .optional(),
    channel: z.literal('home').optional(),
    work_id: IdSchema.optional(),
    base_revision: IdSchema.optional(),
    provider: AiProviderSchema.optional(),
    model: z.string().trim().min(1).max(100).optional(),
    ...AiLanguageRequestShape,
  })
  .strict()
  .refine((v) => !v.base_revision || v.work_id !== undefined, {
    message: 'a revision requires a work',
  });
/**
 * One task is one turn: the author's message (`text`) and the reply. Recall
 * removes the author's part, delete the reply; each is soft-deleted on its own.
 */
export const BotMessagePartSchema = z.enum(['text', 'reply']);
export type BotMessagePart = z.infer<typeof BotMessagePartSchema>;
export const BotMessageRemovalKindSchema = z.enum(['recalled', 'deleted']);
export type BotMessageRemovalKind = z.infer<typeof BotMessageRemovalKindSchema>;
/** Changes a removed reply made that stay (reminders, memories, edits to works). */
export const BotSideEffectSchema = z.enum(['reminder', 'memory', 'work']);
export type BotSideEffect = z.infer<typeof BotSideEffectSchema>;
export const BotMessageRemovalSchema = z.object({
  task_id: IdSchema,
  part: BotMessagePartSchema,
  kind: BotMessageRemovalKindSchema,
  removed_at: TimestampSchema,
  /** Already removed before this request: nothing changed. */
  already: z.boolean(),
  /** The task was still running and was stopped first. */
  cancelled: z.boolean(),
  /**
   * The rest of the turn as the history shows it now, or null when nothing of
   * it is left (the client removes the whole row).
   */
  task: BotTaskSchema.nullable(),
  /** Side effects of the removed reply that were kept (e.g. 「提醒仍保留」). */
  kept_side_effects: z.array(BotSideEffectSchema),
});
export type BotMessageRemoval = z.infer<typeof BotMessageRemovalSchema>;
export type BotTask = z.infer<typeof BotTaskSchema>;
export type BotPage = z.infer<typeof BotPageSchema>;
export type BotStep = z.infer<typeof BotStepSchema>;
export type BotSendRequest = z.input<typeof BotSendRequestSchema>;
