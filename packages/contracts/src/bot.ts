import { MemoryUseSchema, MemoryOptions } from './memory.js';
import { z } from 'zod';
import { IdSchema, TimestampSchema } from './entities.js';
import { AiLanguageRequestShape } from './ai-prompts.js';
import { AiProviderSchema } from './ai.js';
import { IdempotencyKeySchema } from './imports.js';

export const BotEngineSchema = z.enum(['loopx', 'local']);
export const BotStepSchema = z.object({
  label: z.string(),
  status: z.enum(['running', 'waiting', 'succeeded', 'failed', 'cancelled']),
  detail: z.string(),
});
export const BotTaskSchema = z.object({
  memory_used: z.array(MemoryUseSchema).optional(),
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
export type BotTask = z.infer<typeof BotTaskSchema>;
export type BotPage = z.infer<typeof BotPageSchema>;
export type BotStep = z.infer<typeof BotStepSchema>;
export type BotSendRequest = z.input<typeof BotSendRequestSchema>;
