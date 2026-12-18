import { z } from 'zod';
import {
  AiProviderSchema,
  CreateAiJobResponseSchema,
  RewriteRequestModeSchema,
  SuggestionFieldSchema,
} from './ai.js';
import {
  AiConcreteLanguageSchema,
  AiLanguageRequestShape,
  AiLanguageSourceSchema,
  AiModelSourceSchema,
  PromptIdSchema,
} from './ai-prompts.js';

/** What a candidate says about how it was written (QC-075); absent on older jobs. */
const CandidateMarks = {
  /** The language the AI was told to write in (never `follow`). */
  language: AiConcreteLanguageSchema.optional(),
  /** `prompt` = 「prompt 指定」. */
  language_source: AiLanguageSourceSchema.optional(),
  model_source: AiModelSourceSchema.optional(),
};
import { IdSchema, PlatformSchema, TagSchema } from './entities.js';
import { MarkdownSchema } from './api.js';
import { MemoryResultMarks, MemoryUnmetSchema, WritingMemoryModeSchema } from './memory.js';
import { VariantWarningSchema } from './variants.js';

/**
 * Text AI tasks (QC-022). Both kinds run as AI jobs on the QC-021 runner:
 * stop = `POST /api/v1/ai/jobs/:id/cancel`, retry = `POST /api/v1/ai/jobs/:id/retry`
 * (a retry replays the same prompt, so it stays on the same source revision).
 * Results are candidates only; nothing is written until the user accepts.
 */

const ModelSchema = z.string().trim().min(1).max(100);
const AiRunSchema = {
  provider: AiProviderSchema,
  /** Omitted: the prompt's default model (same provider), else the provider's text model. */
  model: ModelSchema.optional(),
  /**
   * Output language (QC-075); omitted: the preference. A prompt with its own
   * language wins; `follow` detects the source (the selection).
   */
  ...AiLanguageRequestShape,
  /**
   * A prompt-library entry (QC-075), its variables expanded on the server.
   * Its own model and language win over the request's. Rewrites: its content
   * is the instruction (built-ins map to their mode); suggestions: a `title`
   * prompt adds to the request. Another scene: 400.
   */
  prompt_id: PromptIdSchema.optional(),
  /** QC-280: `off` skips author memories for this single run (default: `normal`). */
  memory_mode: WritingMemoryModeSchema.optional(),
};

// ---- Platform suggestions ---------------------------------------------------------

/** A lean for AI title candidates (QC-138). */
export const TitleDirectionSchema = z.enum(['casual', 'numbers', 'question']);
export type TitleDirection = z.infer<typeof TitleDirectionSchema>;

const ALL_PLATFORMS = PlatformSchema.options;
const ALL_FIELDS = SuggestionFieldSchema.options;

export const PlatformSuggestionsRequestSchema = z.object({
  ...AiRunSchema,
  platforms: z
    .array(PlatformSchema)
    .min(1)
    .max(4)
    .default([...ALL_PLATFORMS]),
  fields: z
    .array(SuggestionFieldSchema)
    .min(1)
    .max(3)
    .default([...ALL_FIELDS]),
  /** Candidates per field and platform. */
  count: z.number().int().min(1).max(5).default(3),
  /**
   * Which way the title candidates lean (QC-138 標題卡: 更口語／帶數字／提問式).
   * Omitted: as before. 「換一批」 is the same request sent again.
   */
  direction: TitleDirectionSchema.optional(),
});
export type PlatformSuggestionsRequest = z.input<typeof PlatformSuggestionsRequestSchema>;

/** One text candidate with its limit warnings (never blocking). */
export const TextCandidateSchema = z.object({
  text: z.string(),
  warnings: z.array(VariantWarningSchema),
  memory_unmet: z.array(MemoryUnmetSchema).optional(),
});
export type TextCandidate = z.infer<typeof TextCandidateSchema>;

export const TagsCandidateSchema = z.object({
  tags: z.array(TagSchema),
  warnings: z.array(VariantWarningSchema),
  memory_unmet: z.array(MemoryUnmetSchema).optional(),
});
export type TagsCandidate = z.infer<typeof TagsCandidateSchema>;

/** `result.json` of a succeeded platform-suggestions job. Fields not requested are omitted. */
export const PlatformSuggestionsResultSchema = z.object({
  type: z.literal('platform_suggestions'),
  platforms: z.array(
    z.object({
      platform: PlatformSchema,
      titles: z.array(TextCandidateSchema).optional(),
      /** Short intro text; checked against the platform's body limit. */
      summaries: z.array(TextCandidateSchema).optional(),
      tags: z.array(TagsCandidateSchema).optional(),
    }),
  ),
  ...CandidateMarks,
  ...MemoryResultMarks,
});
export type PlatformSuggestionsResult = z.infer<typeof PlatformSuggestionsResultSchema>;

// ---- Rewrite ----------------------------------------------------------------------------

export const RewriteRequestSchema = z
  .object({
    ...AiRunSchema,
    /**
     * Optional with `prompt_id` (then `custom`, or the built-in's own mode).
     * `draft` (QC-161 G9): see `DraftOutcomeSchema`. `continue` (QC-268
     * 接著往下寫): more text after the end, in the language and voice of what
     * is there. Nothing is written: `text` is the new part alone, `range` is
     * empty and at the end, `full_markdown` holds both, to accept as usual.
     */
    mode: RewriteRequestModeSchema.optional(),
    /** Target tone for `tone`, e.g. 「輕鬆口語」. */
    tone: z.string().trim().min(1).max(100).optional(),
    /** Extra instruction; required for `custom`, optional otherwise. */
    instruction: z.string().trim().min(1).max(2000).optional(),
    /**
     * Rewrite only this range of the source revision's Markdown (UTF-16
     * offsets, `end` exclusive). Omit to rewrite the whole text.
     */
    selection: z
      .object({ start: z.number().int().nonnegative(), end: z.number().int().positive() })
      .refine((s) => s.end > s.start, 'selection.end must be after selection.start')
      .optional(),
    /**
     * QC-268, `draft` and `continue`: about how many characters to write
     * (短 300, 中 800, 長 1500). A goal for the model, not a limit: the text is
     * never cut to it.
     */
    target_chars: z.number().int().min(50).max(5000).optional(),
    /**
     * QC-161 G9, `draft` only: the work revision the user saw empty; another
     * current revision is 409 `revision_conflict` and nothing is queued.
     */
    base_revision: IdSchema.optional(),
  })
  .refine((r) => r.mode !== undefined || r.prompt_id !== undefined, {
    message: 'send a mode or a prompt_id',
    path: ['mode'],
  })
  .refine(
    (r) =>
      r.mode !== 'custom' ||
      r.instruction !== undefined ||
      (r.prompt_id !== undefined && !r.prompt_id.startsWith('builtin-')),
    { message: 'custom rewrites need an instruction or a prompt', path: ['instruction'] },
  )
  .refine((r) => r.mode !== 'tone' || r.tone !== undefined, {
    message: 'tone rewrites need a tone',
    path: ['tone'],
  })
  .refine(
    (r) =>
      r.mode !== 'draft' ||
      (r.selection === undefined && r.tone === undefined && r.prompt_id === undefined),
    { message: 'a draft takes only an instruction', path: ['mode'] },
  )
  .refine(
    (r) =>
      r.mode !== 'continue' ||
      (r.selection === undefined && r.tone === undefined && r.prompt_id === undefined),
    { message: 'continue takes only an instruction and target_chars', path: ['mode'] },
  )
  .refine((r) => r.target_chars === undefined || r.mode === 'draft' || r.mode === 'continue', {
    message: 'target_chars is for draft and continue',
    path: ['target_chars'],
  })
  .refine((r) => r.base_revision === undefined || r.mode === 'draft', {
    message: 'base_revision is for draft (rewrites are accepted against their source)',
    path: ['base_revision'],
  });
export type RewriteRequest = z.input<typeof RewriteRequestSchema>;

/**
 * QC-161 G9 「用 AI 起草」: `POST …/ai/rewrite` with `mode: 'draft'` writes a
 * first draft into an empty article (its Markdown only whitespace) from its
 * title and the optional `instruction`. Unlike other rewrites it is written
 * by the server when the job succeeds: an `ai_accepted` revision with the job
 * id, the empty revision kept in history. It is written on the latest
 * revision while the text is still blank: a title, status or tags changed
 * meanwhile are kept (G9b). If the user wrote text meanwhile, nothing is
 * written: `draft.status` `skipped`, `reason` `user_edited`. Errors (400): `draft_needs_empty_work` (there is
 * text), `draft_needs_title` (no title and no instruction),
 * `draft_needs_article` (image and video works).
 */
export const DraftOutcomeSchema = z.object({
  status: z.enum(['written', 'skipped']),
  /** Null when written, and when skipped for the result's `references`. */
  reason: z.enum(['user_edited']).nullable(),
  /** The revision the draft was written as; null when skipped. */
  revision_id: IdSchema.nullable(),
});
export type DraftOutcome = z.infer<typeof DraftOutcomeSchema>;

/**
 * What an AI text did to the pictures, files and links of the work that the
 * author did not ask for. `missing`: paths or addresses that are gone or were
 * changed; `added`: ones the text did not have. Text with such changes is kept
 * as a candidate and not written.
 */
export const ReferenceChangesSchema = z.object({
  missing: z.array(z.string()),
  added: z.array(z.string()),
});
export type ReferenceChanges = z.infer<typeof ReferenceChangesSchema>;

/** `result.json` of a succeeded rewrite job. */
export const RewriteResultSchema = z.object({
  type: z.literal('rewrite'),
  /** The revision the candidate was written from; accepting uses it as `base_revision`. */
  source_revision: IdSchema,
  /** Rewritten text for the selection, or for the whole document. */
  text: z.string(),
  /** Range of the source Markdown that `text` replaces (whole document when no selection). */
  range: z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() }),
  /** Full document with `text` spliced in, for "accept all". */
  full_markdown: z.string(),
  /** `draft` jobs only (QC-161 G9): whether the server wrote it. */
  draft: z.lazy(() => DraftOutcomeSchema).optional(),
  /**
   * `draft` jobs only: it came out well short of the `target_chars` chosen,
   * because the author gave little to go by and nothing was made up to fill
   * it. Say so, and that another draft can be asked for with more to go by.
   * `chars`: what was written, gaps left out; `wanted`: what was chosen.
   */
  short: z
    .object({ chars: z.number().int().nonnegative(), wanted: z.number().int().positive() })
    .optional(),
  /**
   * Present when the candidate still loses or makes up pictures, files or
   * links after asking again: say which. Accepting a text that does is refused
   * (422 `ai_job_not_acceptable`, with them as `details.references`) without `allow_reference_changes`.
   */
  references: ReferenceChangesSchema.optional(),
  ...CandidateMarks,
  ...MemoryResultMarks,
});
export type RewriteResult = z.infer<typeof RewriteResultSchema>;

/**
 * Accept a rewrite. The client sends the final full text it composed (all,
 * part or edited); the server never merges. Written with
 * `base_revision = source_revision`: if the work changed since, 409.
 */
export const AcceptRewriteRequestSchema = z.object({
  markdown: MarkdownSchema,
  title: z.string().trim().min(1).max(500).optional(),
  /** The author saw what the candidate's `references` say and takes it as it is. */
  allow_reference_changes: z.boolean().optional(),
});
export type AcceptRewriteRequest = z.input<typeof AcceptRewriteRequestSchema>;

export const WorkAiJobParamsSchema = z.object({ id: IdSchema, jobId: IdSchema });

/**
 * Response of `POST /works/:id/ai/rewrite` and `/ai/suggestions` (QC-029):
 * the queued job plus whether it is one that was already queued or running.
 */
export const WorkAiJobResponseSchema = CreateAiJobResponseSchema.extend({
  /**
   * True: an identical request (same work, same parameters, same
   * `source_revision`) is already queued or running, and `job` is that one;
   * nothing new was sent or charged. Finished jobs never count: asking again
   * after one finishes generates again.
   */
  in_progress: z.boolean(),
});
export type WorkAiJobResponse = z.infer<typeof WorkAiJobResponseSchema>;
