import { MemoryUnmetSchema, MemoryUseSchema, MemoryOptions } from './memory.js';
import { z } from 'zod';
import { IdSchema, TimestampSchema, WorkTypeSchema } from './entities.js';
import { AiLanguageRequestShape } from './ai-prompts.js';
import { AiProviderSchema, AiUsageSchema } from './ai.js';
import { BotCardSchema } from './bot-cards.js';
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
  schedule_override: z
    .strictObject({
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
      time: z
        .string()
        .regex(/^\d{2}:\d{2}$/u)
        .optional(),
      provider: AiProviderSchema.optional(),
      model: z.string().trim().min(1).max(100).optional(),
    })
    .optional(),
});
export type BotResolve = z.infer<typeof BotResolveSchema>;

/**
 * Why a reply failed. `reply` already says it to the author in the language of
 * the request; the provider's own words are in `details.error`.
 */
export const BotErrorCodeSchema = z
  .enum([
    /** The provider did not answer, also after the automatic retries. */
    'unavailable',
    /** No key, or the author has not agreed to send content. Not worth a retry as it is. */
    'setup_needed',
    /** This model cannot use tools: pick another one. */
    'tools_unsupported',
    /** The provider refused the content. */
    'refused',
    /** The budget is used up. */
    'budget',
    /** The work, or a memory that was sent along, changed meanwhile. */
    'changed',
    /** The service stopped while the outcome of a step was not known. */
    'interrupted',
    'unknown',
  ])
  .catch('unknown');
export type BotErrorCode = z.infer<typeof BotErrorCodeSchema>;

/** 技術細節：never shown by themselves. */
export const BotDetailsSchema = z.object({
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /** Times the model was asked, automatic retries not counted. */
  rounds: z.number().int().nonnegative(),
  auto_retries: z.number().int().nonnegative(),
  duration_ms: z.number().int().nonnegative().nullable(),
  usage: AiUsageSchema.nullable(),
  /** Null: the model has no known price. */
  cost_usd: z.number().nonnegative().nullable(),
  tools: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      status: z.enum(['running', 'succeeded', 'failed', 'skipped']),
      detail: z.string(),
    }),
  ),
  error: z.string().nullable(),
});
export type BotDetails = z.infer<typeof BotDetailsSchema>;

/**
 * One turn: the author's message and the reply. Everything the QC-285 Bot adds
 * is optional, and goes in new fields: apps already installed parse `status`,
 * `origin`, `confirmation` and `results` strictly, and one value they do not
 * know loses them the whole history. Those keep their old values and shapes.
 */
export const BotTaskSchema = z.object({
  /** The cards under the text, in order. */
  cards: z.array(BotCardSchema).optional(),
  /** Up to three things to say next; tapping one sends it. */
  next: z.array(z.string()).max(3).optional(),
  /** 1, then one more for each retry or 繼續 of the same message. */
  attempt: z.number().int().positive().optional(),
  /** When this attempt began, for 「比平常久一點」 after the page is opened again. */
  started_at: TimestampSchema.optional(),
  /** The author stopped it in the middle: `reply` ends here, offer 繼續. */
  cut_at: z.number().int().nonnegative().nullable().optional(),
  /** What the author added while it was working, part of the same request. */
  joined: z.array(z.object({ text: z.string(), at: TimestampSchema })).optional(),
  /** The dates looked at for 「今天」 or 「這週」: from `start` up to, not including, `end`. */
  range: z
    .object({ start: TimestampSchema, end: TimestampSchema, timezone: z.string() })
    .nullable()
    .optional(),
  /** Works that fit but have no record of when they were published; the text says so. */
  undated_count: z.number().int().nonnegative().optional(),
  /** Whether `bot.retry` works now; `target_changed`: ask before using the latest text. */
  retry: z.object({ can_retry: z.boolean(), target_changed: z.boolean() }).optional(),
  error: z.object({ code: BotErrorCodeSchema }).nullable().optional(),
  details: BotDetailsSchema.optional(),
  /** Memories given to the model; `memory_used` are those it says it used. */
  memory_sent: z.union([z.number().int().nonnegative(), z.array(MemoryUseSchema)]).optional(),
  memory_omitted: z.number().int().nonnegative().optional(),
  memory_unmet: z.array(MemoryUnmetSchema).optional(),
  /**
   * For apps before QC-285, and only its first two kinds: the first pending
   * `confirmation` card. New apps read the cards.
   */
  confirmation: z
    .strictObject({
      id: IdSchema,
      kind: z.enum(['reminder', 'memory']),
      summary: z.string(),
      expires_at: TimestampSchema,
    })
    .optional(),
  /** For apps before QC-285: the works of the first `works` or `choices` card. */
  results: z
    .array(z.strictObject({ id: IdSchema, title: z.string(), type: WorkTypeSchema }))
    .optional(),
  memory_used: z.array(MemoryUseSchema).optional(),
  reminder_scheduled: z.boolean().optional(),
  /** Set on a missed or run scheduled-work turn so `[現在做]` can trigger the schedule directly. */
  schedule_id: IdSchema.optional(),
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
  /** For an empty conversation, worked out by the Mac without a model (QC-288). */
  suggestions: z
    .array(z.object({ text: z.string(), reason: z.string() }))
    .max(3)
    .optional(),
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
 * `POST /api/v1/bot/tasks/:id/retry`: answer the same message again, in place.
 * What was already done is kept and not done twice. Repeating a request gives
 * the turn as it is now.
 */
export const BotRetryRequestSchema = z.strictObject({
  /** The `attempt` on screen. */
  attempt: z.number().int().positive(),
  /** `continue`: go on from where the author stopped it; the text so far stays. */
  mode: z.enum(['retry', 'continue']).default('retry'),
  /** Only this failed step of a `done` card. */
  change_id: IdSchema.optional(),
  /**
   * The author agreed to use the work as it is now. Without it, 409
   * `revision_conflict` when the work changed since the question.
   */
  use_latest: z.boolean().default(false),
  /** Another model than last time. */
  provider: AiProviderSchema.optional(),
  model: z.string().trim().min(1).max(100).optional(),
});
export type BotRetryRequest = z.input<typeof BotRetryRequestSchema>;

/**
 * `POST /api/v1/bot/tasks/:id/messages`: one more wish while it is working,
 * answered in the same reply. 409 `revision_conflict` once the reply is being
 * written or done: send it as a message of its own.
 */
export const BotJoinRequestSchema = z.strictObject({
  text: z.string().trim().min(1).max(4000),
  idempotency_key: IdempotencyKeySchema,
});
export type BotJoinRequest = z.infer<typeof BotJoinRequestSchema>;

/**
 * `POST /api/v1/bot/tasks/:id/undo`: 撤銷 one change, or 重做 it. Repeating
 * changes nothing. 409 `revision_conflict` when the same thing was changed
 * since: nothing is overwritten.
 */
export const BotUndoRequestSchema = z.strictObject({
  change_id: IdSchema,
  redo: z.boolean().default(false),
});
export type BotUndoRequest = z.input<typeof BotUndoRequestSchema>;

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

// ---- Streaming ------------------------------------------------------------------

/**
 * SSE event name on `GET /api/v1/events?bot_stream=1`. Sent only when asked
 * for: the stream reader of apps before QC-285 ends on an event it does not
 * know. No `id` and never replayed: after a reconnect, or when an event does
 * not fit the text at hand, read the turn with `GET /api/v1/bot/tasks/:id`.
 * `applyBotStream` of the API client does all of this.
 */
export const BOT_STREAM_EVENT = 'bot.stream';

const streamBase = { task_id: IdSchema, attempt: z.number().int().positive() };
export const BotStreamEventSchema = z.discriminatedUnion('type', [
  /** The whole turn: it started, its status changed, or it ended. */
  z.object({ type: z.literal('task'), ...streamBase, task: BotTaskSchema }),
  /** More reply text; `offset` = UTF-16 length of the text before it. */
  z.object({
    type: z.literal('delta'),
    ...streamBase,
    offset: z.number().int().nonnegative(),
    text: z.string(),
  }),
  /** The reply so far is this instead: what was said before using a tool is dropped. */
  z.object({ type: z.literal('replace'), ...streamBase, text: z.string() }),
  /** Card number `index`, whole: new, or instead of the one there. */
  z.object({
    type: z.literal('card'),
    ...streamBase,
    index: z.number().int().nonnegative(),
    card: BotCardSchema,
  }),
]);
export type BotStreamEvent = z.infer<typeof BotStreamEventSchema>;

// ---- Daily Brief & Paid Scheduled Work (QC-288) ---------------------------------

export const BotBriefRuleIdSchema = z.enum([
  'ready_to_publish',
  'missing_details',
  'quiet_projects',
]);
export type BotBriefRuleId = z.infer<typeof BotBriefRuleIdSchema>;

export const BotBriefRuleStateSchema = z.object({
  id: BotBriefRuleIdSchema,
  enabled: z.boolean(),
  stopped_at: TimestampSchema.nullable(),
  stopped_from: z.enum(['chat', 'settings']).nullable(),
});
export type BotBriefRuleState = z.infer<typeof BotBriefRuleStateSchema>;

export const BotBriefSettingsSchema = z.object({
  enabled: z.boolean(),
  rules: z.array(BotBriefRuleStateSchema),
  last_sent_date: z.string().nullable(),
});
export type BotBriefSettings = z.infer<typeof BotBriefSettingsSchema>;

export const PatchBotBriefRequestSchema = z.strictObject({
  enabled: z.boolean().optional(),
  rule: BotBriefRuleIdSchema.optional(),
  rule_enabled: z.boolean().optional(),
  from: z.enum(['chat', 'settings']).optional(),
});
export type PatchBotBriefRequest = z.infer<typeof PatchBotBriefRequestSchema>;

export const BotScheduleSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  prompt: z.string().min(1).max(4000),
  /** 0 = Sunday .. 6 = Saturday. */
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  /** Local wall time HH:mm. */
  time: z.string().regex(/^\d{2}:\d{2}$/u),
  timezone: z.string().min(1).max(100),
  provider: AiProviderSchema,
  model: z.string().min(1).max(100),
  data_scope: z.string().min(1).max(500),
  max_cost_usd: z.number().nonnegative(),
  paused: z.boolean(),
  next_run_at: TimestampSchema.nullable(),
  last_run_at: TimestampSchema.nullable(),
  last_status: z.enum(['succeeded', 'failed', 'missed', 'budget']).nullable(),
  deleted_at: TimestampSchema.nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type BotSchedule = z.infer<typeof BotScheduleSchema>;

export const BotScheduleListSchema = z.object({
  items: z.array(BotScheduleSchema),
});
export type BotScheduleList = z.infer<typeof BotScheduleListSchema>;

export const PatchBotScheduleRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/u)
    .optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
  provider: AiProviderSchema.optional(),
  model: z.string().trim().min(1).max(100).optional(),
  paused: z.boolean().optional(),
});
export type PatchBotScheduleRequest = z.infer<typeof PatchBotScheduleRequestSchema>;
