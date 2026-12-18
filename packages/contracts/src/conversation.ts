import { MemoryOptions, MemoryResultMarks, MemoryUseSchema } from './memory.js';
import { z } from 'zod';
import {
  AiBudgetStatusSchema,
  AiFailureCodeSchema,
  AiJobRecordSchema,
  AiProviderSchema,
} from './ai.js';
import { AiLanguageRequestShape, PromptIdSchema } from './ai-prompts.js';
import { ReferenceChangesSchema } from './ai-text.js';
import { IdSchema, PlatformSchema, TimestampSchema } from './entities.js';
import { IdempotencyKeySchema } from './imports.js';
import { PublishChecklistSchema } from './publish-check.js';
import {
  ExtractFieldResultSchema,
  ExtractInstructionSchema,
  WorkTextFieldResultSchema,
} from './publish-data.js';
import { PublishFieldSchema } from './variants.js';

/**
 * 頁間 (QC-208, PT-20261205-001): one conversation per work, shared by the
 * 創作, 適配 and 發布 stages. The author sends a message with the target the
 * input shows (「原稿 · 開場」, 「小紅書 · 標題」); the assistant answers in a
 * streamed reply and, when it rewrites, may only change that target.
 *
 * - Slash commands and quick actions always rewrite; free text lets the model
 *   decide between answering and rewriting.
 * - A rewrite is written directly (decision 2026-11-28): the body through the
 *   AI rewrite write (`ai_accepted` revision, snapshot first, the model
 *   named), a platform field through variants (marked `ai`, undoable with
 *   `variants/undo`). Either is one click from being restored.
 * - If the target changed after `base_revision`, nothing is written: the
 *   message ends `conflict` and keeps the AI text for a candidate card.
 * - `check_publish` runs the existing checklist rules, no model. `extract`
 *   runs the existing 提取發布資料 job.
 *
 * Routes:
 * - `GET  /api/v1/works/:id/conversation` → `ConversationPage`
 * - `POST /api/v1/works/:id/conversation/messages` → 202 `SendConversationMessageResponse`
 * - `DELETE /api/v1/works/:id/conversation` → `ClearConversationResponse`
 *   (clears the conversation only, never the work; replies still streaming are stopped)
 * - Stop: `POST /api/v1/ai/jobs/:jobId/cancel` with the reply's `ai_job_id`.
 *
 * The conversation is text only (no files). It goes to 回收站 with the work
 * and is deleted only when the work is deleted for good.
 */

/** Most characters (UTF-16) in one author message. */
export const CONVERSATION_TEXT_MAX = 4000;
export const CONVERSATION_PAGE_DEFAULT = 50;
export const CONVERSATION_PAGE_MAX = 200;
/** A target's display label (「開場」), as the app showed it. */
export const CONVERSATION_TARGET_LABEL_MAX = 40;

export const ConversationRoleSchema = z.enum(['author', 'assistant']);
export type ConversationRole = z.infer<typeof ConversationRoleSchema>;

/**
 * - `streaming`: the reply is being written (assistant only).
 * - `done`: finished; author messages are always `done`.
 * - `stopped`: the author stopped it; the text so far is kept, nothing written.
 * - `failed`: the AI call failed (`error_code`); nothing written, retry by sending again.
 * - `conflict`: the target changed meanwhile; nothing written, `conflict` holds the AI text.
 */
export const ConversationStatusSchema = z.enum([
  'streaming',
  'done',
  'stopped',
  'failed',
  'conflict',
]);
export type ConversationStatus = z.infer<typeof ConversationStatusSchema>;

// ---- Targets ------------------------------------------------------------------------

const RangeSchema = z
  .object({ start: z.number().int().nonnegative(), end: z.number().int().positive() })
  .refine((r) => r.end > r.start, 'range.end must be after range.start');

const TargetLabelSchema = z.string().trim().min(1).max(CONVERSATION_TARGET_LABEL_MAX);

/**
 * The work's Markdown: `full`, or a `range` / `paragraph` of the
 * `base_revision`'s Markdown (UTF-16 offsets, `end` exclusive; a paragraph is
 * sent as its range). `label` is what the input showed (「開場」), kept so the
 * conversation reads the same after a reload.
 */
export const BodyTargetSchema = z.discriminatedUnion('scope', [
  z.object({
    kind: z.literal('body'),
    scope: z.literal('full'),
    label: TargetLabelSchema.optional(),
  }),
  z.object({
    kind: z.literal('body'),
    scope: z.enum(['range', 'paragraph']),
    range: RangeSchema,
    label: TargetLabelSchema.optional(),
  }),
]);
export type BodyTarget = z.infer<typeof BodyTargetSchema>;

/** The text fields of a platform version a conversation can rewrite. */
export const ConversationVariantFieldSchema = PublishFieldSchema.extract([
  'title',
  'summary',
  'tags',
]);
export type ConversationVariantField = z.infer<typeof ConversationVariantFieldSchema>;

/** One field of one platform version (「小紅書 · 標題」). */
export const VariantTargetSchema = z.object({
  kind: z.literal('variant'),
  platform: PlatformSchema,
  field: ConversationVariantFieldSchema,
});
export type VariantTarget = z.infer<typeof VariantTargetSchema>;

export const ConversationTargetSchema = z.union([BodyTargetSchema, VariantTargetSchema]);
export type ConversationTarget = z.infer<typeof ConversationTargetSchema>;

// ---- Commands -----------------------------------------------------------------------

/**
 * A slash command or quick action. Every command except `check_publish`
 * rewrites the target; the model is not asked whether to.
 * - `polish` / `shorten` / `expand`: as the rewrite menu.
 * - `tone`: needs `tone` (「輕鬆口語」).
 * - `prompt`: a prompt-library entry (`prompt_id`); its own model and language win.
 * - `extract`: 提取發布資料 for the target's platform (variant targets only);
 *   `fields` default to every field the platform has, `instruction` to `fill`.
 * - `check_publish`: the publish checklist of the target's platform, or of
 *   every platform for a body target. No model, no cost.
 */
export const ConversationCommandNameSchema = z.enum([
  'polish',
  'shorten',
  'expand',
  'tone',
  'prompt',
  'extract',
  'check_publish',
]);
export type ConversationCommandName = z.infer<typeof ConversationCommandNameSchema>;

export const ConversationCommandSchema = z
  .object({
    name: ConversationCommandNameSchema,
    tone: z.string().trim().min(1).max(100).optional(),
    prompt_id: PromptIdSchema.optional(),
    fields: z.array(PublishFieldSchema).min(1).optional(),
    instruction: ExtractInstructionSchema.optional(),
    /** QC-266, `extract`: several platforms in one go; also allowed on a body target. */
    platforms: z.array(PlatformSchema).min(1).max(4).optional(),
    /** QC-266, `extract`: only fields without a value of their own. */
    only_empty: z.boolean().optional(),
    /** QC-266, `extract`: 換一個, for one text field. */
    another: z.boolean().optional(),
    /** QC-266, `extract`: go on with the title and tags alone. */
    title_only: z.boolean().optional(),
  })
  .refine((c) => c.name !== 'tone' || c.tone !== undefined, {
    message: 'tone needs a tone',
    path: ['tone'],
  })
  .refine((c) => (c.name === 'prompt') === (c.prompt_id !== undefined), {
    message: 'prompt_id goes with the prompt command',
    path: ['prompt_id'],
  })
  .refine(
    (c) =>
      c.name === 'extract' ||
      (c.fields === undefined &&
        c.instruction === undefined &&
        c.platforms === undefined &&
        c.only_empty === undefined &&
        c.another === undefined &&
        c.title_only === undefined),
    {
      message: 'fields, instruction, platforms, only_empty, another and title_only are for extract',
      path: ['fields'],
    },
  );
export type ConversationCommand = z.infer<typeof ConversationCommandSchema>;

// ---- Results ------------------------------------------------------------------------

/**
 * What a reply wrote. Shown as the result card: `before_chars → after_chars`,
 * 定位 (the range or the field), 復原 while `restorable`.
 * - body: the `ai_accepted` revision; `range` is the rewritten text in it.
 *   Restore = `POST /works/:id/revisions/:before_revision/restore`
 *   (`restorable` turns false once the work moved past `revision_id`).
 * - variant: the variant revision, field marked `ai`. Restore =
 *   `POST /works/:id/variants/undo` with this `ai_job_id`.
 */
export const ConversationWriteResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('body'),
    ai_job_id: IdSchema,
    revision_id: IdSchema,
    /** The revision the rewrite replaced (the request's `base_revision`). */
    before_revision: IdSchema,
    /** The rewritten text's range in `revision_id`'s Markdown. */
    range: z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() }),
    before_chars: z.number().int().nonnegative(),
    after_chars: z.number().int().nonnegative(),
    restorable: z.boolean(),
  }),
  z.object({
    kind: z.literal('variant'),
    ai_job_id: IdSchema,
    platform: PlatformSchema,
    field: ConversationVariantFieldSchema,
    revision: z.number().int().positive(),
    before_revision: z.number().int().nonnegative(),
    before_chars: z.number().int().nonnegative(),
    after_chars: z.number().int().nonnegative(),
    restorable: z.boolean(),
  }),
  /** `extract`: the extraction job's outcome per field (each its own `ai` revision). */
  z.object({
    kind: z.literal('extract'),
    ai_job_id: IdSchema,
    platform: PlatformSchema,
    before_revision: z.number().int().nonnegative(),
    fields: z.array(ExtractFieldResultSchema),
    /**
     * QC-266: every platform written to. Restore all of them in one
     * `variants/undo`, one change per platform with this `ai_job_id`.
     */
    platforms: z.array(PlatformSchema).optional(),
    /**
     * QC-268: the work's own title or description, when the author named it.
     * Restore with `POST /works/:id/revisions/:before_work_revision/restore`.
     */
    work_fields: z.array(WorkTextFieldResultSchema).optional(),
    before_work_revision: IdSchema.optional(),
    restorable: z.boolean(),
  }),
]);
export type ConversationWriteResult = z.infer<typeof ConversationWriteResultSchema>;

/**
 * A rewrite that was not written: the target changed after the request (409
 * semantics; the author's change is kept), or with `references`, the text
 * loses or makes up pictures, files or links. `candidate` is the AI text for
 * the target, for the candidate card; the front matter of a work is never in it.
 */
export const ConversationConflictSchema = z.object({
  candidate: z.string(),
  /** body: the work's current revision id; variant: the platform's current revision. */
  current_revision: z.union([IdSchema, z.number().int().nonnegative()]),
  /** Why, when it is not that the target changed. */
  references: ReferenceChangesSchema.optional(),
});
export type ConversationConflict = z.infer<typeof ConversationConflictSchema>;

// ---- Messages -----------------------------------------------------------------------

export const ConversationMessageSchema = z.object({
  memory_used: z.array(MemoryUseSchema).optional(),
  ...MemoryResultMarks,
  id: IdSchema,
  work_id: IdSchema,
  /** Order in the conversation (increasing; never reused after a clear). */
  seq: z.number().int().positive(),
  role: ConversationRoleSchema,
  /**
   * Author: what was sent. Assistant: the reply so far while `streaming`,
   * then all of it; after a reconnect the GET has the full text.
   */
  text: z.string(),
  /** The target the message was sent for; the reply keeps its author's. */
  target: ConversationTargetSchema,
  command: ConversationCommandSchema.nullable(),
  status: ConversationStatusSchema,
  /** Assistant: the author message it answers. Null for author messages. */
  reply_to: IdSchema.nullable(),
  /** Assistant: the job (stop with its cancel); null for `check_publish`. */
  ai_job_id: IdSchema.nullable(),
  provider: AiProviderSchema.nullable(),
  model: z.string().nullable(),
  /** What the reply wrote; null when it only answered, or nothing was written. */
  result: ConversationWriteResultSchema.nullable(),
  /** `conflict` only. */
  conflict: ConversationConflictSchema.nullable(),
  /** `check_publish` only: one checklist per platform checked. */
  checklists: z.array(PublishChecklistSchema).nullable(),
  /** `failed` only. */
  error_code: AiFailureCodeSchema.nullable(),
  /** `failed` only: untranslated provider/network detail with keys stripped (QC-216). */
  error_detail: z.string().nullable().optional(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type ConversationMessage = z.infer<typeof ConversationMessageSchema>;

// ---- Requests and responses ------------------------------------------------------

export const ConversationParamsSchema = z.object({ id: IdSchema });

/** Newest page by default; `before` = the smallest `seq` you have, for older ones. */
export const ConversationQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CONVERSATION_PAGE_MAX)
    .default(CONVERSATION_PAGE_DEFAULT),
});
export interface ConversationQuery {
  before?: number;
  limit?: number;
}

export const ConversationPageSchema = z.object({
  /** Oldest first (the newest at the end). */
  items: z.array(ConversationMessageSchema),
  /** Older messages exist: ask again with `before` = `items[0].seq`. */
  has_more: z.boolean(),
});
export type ConversationPage = z.infer<typeof ConversationPageSchema>;

export const SendConversationMessageRequestSchema = z
  .object({
    /** May be empty only with a command (the quick action's own words are not needed). */
    text: z.string().max(CONVERSATION_TEXT_MAX),
    target: ConversationTargetSchema,
    command: ConversationCommandSchema.optional(),
    /** The work revision the author saw; a body write is made only on top of it. */
    base_revision: IdSchema,
    /**
     * Variant targets: the platform's revision the author saw (0 = no version
     * yet); a field write is made only on top of it. Ignored for body targets.
     */
    variant_revision: z.number().int().nonnegative().optional(),
    /** Same key and body = the same messages back; another body = 422. */
    idempotency_key: IdempotencyKeySchema,
    ...MemoryOptions,
    /**
     * Reply language. Omitted: the interface language, unless the author
     * writes in another language, then that one.
     */
    ...AiLanguageRequestShape,
    /** Omitted: the default chat provider (AI settings). */
    provider: AiProviderSchema.optional(),
    /** Omitted: the prompt's model, else the provider's text model. */
    model: z.string().trim().min(1).max(100).optional(),
  })
  .refine((r) => r.text.trim() !== '' || r.command !== undefined, {
    message: 'send text or a command',
    path: ['text'],
  })
  .refine((r) => r.target.kind !== 'variant' || r.variant_revision !== undefined, {
    message: 'variant targets need variant_revision',
    path: ['variant_revision'],
  })
  .refine(
    (r) =>
      r.command?.name !== 'extract' ||
      r.target.kind === 'variant' ||
      r.command.platforms !== undefined,
    {
      message: 'extract needs a platform target, or platforms',
      path: ['command'],
    },
  );
export type SendConversationMessageRequest = z.input<typeof SendConversationMessageRequestSchema>;

/** 202: both messages as stored; the reply is `streaming` (or already `done` for `check_publish`). */
export const SendConversationMessageResponseSchema = z.object({
  author: ConversationMessageSchema,
  assistant: ConversationMessageSchema,
  /** Null for `check_publish`. */
  job: AiJobRecordSchema.nullable(),
  budget: AiBudgetStatusSchema.nullable(),
});
export type SendConversationMessageResponse = z.infer<typeof SendConversationMessageResponseSchema>;

export const ClearConversationResponseSchema = z.object({
  /** Messages removed. */
  cleared: z.number().int().nonnegative(),
});
export type ClearConversationResponse = z.infer<typeof ClearConversationResponseSchema>;

// ---- Streaming --------------------------------------------------------------------

/**
 * SSE event name on `GET /api/v1/events` for live reply events. Like
 * `agent.activity` these have no `id` and are not replayed: after a
 * reconnect, GET the conversation for the full text, then apply only deltas
 * whose `offset` is at or past the text you have. Status changes are also
 * durable `conversation.message` change events.
 */
export const CONVERSATION_STREAM_EVENT = 'conversation.stream';

const StreamBase = {
  work_id: IdSchema,
  /** The assistant message. */
  message_id: IdSchema,
};

export const ConversationStreamEventSchema = z.discriminatedUnion('type', [
  /** More reply text; `offset` = UTF-16 length of the text before it. */
  z.object({
    type: z.literal('delta'),
    ...StreamBase,
    offset: z.number().int().nonnegative(),
    text: z.string(),
  }),
  /** The model started rewriting the target (正在改寫開場); the body side shows the range. */
  z.object({
    type: z.literal('tool_started'),
    ...StreamBase,
    target: ConversationTargetSchema,
  }),
  /** The service wrote it: play the reveal, show the result card. */
  z.object({ type: z.literal('written'), ...StreamBase, result: ConversationWriteResultSchema }),
  z.object({ type: z.literal('conflict'), ...StreamBase, conflict: ConversationConflictSchema }),
  z.object({
    type: z.literal('failed'),
    ...StreamBase,
    error_code: AiFailureCodeSchema,
    error_detail: z.string().nullable().optional(),
  }),
  /** The reply ended `done` or `stopped`. */
  z.object({
    type: z.literal('finished'),
    ...StreamBase,
    status: z.enum(['done', 'stopped']),
  }),
]);
export type ConversationStreamEvent = z.infer<typeof ConversationStreamEventSchema>;
