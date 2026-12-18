import { memoryAlias, reportedMemories } from '../memory/prompt.js';
import {
  activeRules,
  checkRules,
  parseRules,
  ruleViolationScore,
  type MemoryViolation,
} from '../memory/rules.js';
import type { MemoryService, Turn } from '../memory/service.js';
import { currentPrincipal } from '../auth/actor-context.js';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  AiConcreteLanguageSchema,
  AiFailureCodeSchema,
  AiProviderSchema,
  charCount,
  ConversationCommandSchema,
  ConversationConflictSchema,
  ConversationQuerySchema,
  ConversationTargetSchema,
  ConversationWriteResultSchema,
  estimateTokens,
  ExtractPublishDataResultSchema,
  NoMaterialDetailsSchema,
  PLATFORM_LIMITS,
  PlatformSchema,
  PublishChecklistSchema,
  PublishFieldSchema,
  platformFields,
  WorkTextFieldSchema,
  type PublishField,
  SendConversationMessageRequestSchema,
  TagSchema,
  type AiConcreteLanguage,
  type AiFailureCode,
  type AiProvider,
  type AiTask,
  type ChangeEvent,
  type ClearConversationResponse,
  type ConversationCommand,
  type ConversationConflict,
  type ConversationMessage,
  type ConversationPage,
  type ConversationQuery,
  type ConversationStatus,
  type ConversationStreamEvent,
  type ConversationTarget,
  type ConversationWriteResult,
  type ExtractPublishDataRequest,
  type ExtractPublishDataResult,
  type MemoryUnmet,
  type Platform,
  type Prompt,
  type PublishChecklist,
  type ReferenceChanges,
  type SendConversationMessageRequest,
  type SendConversationMessageResponse,
  type WorkType,
} from '@qiu-creator/contracts';
import { bodyStart, parseWorkSource } from '@qiu-creator/domain';
import { detectLanguage } from '@qiu-creator/domain/search';
import { z } from 'zod';
import { droppedParts, droppedSections, partsLine } from '../ai/content.js';
import { CHECK_SYSTEM, grounded, saysMore, withoutNewGaps } from '../ai/grounds.js';
import {
  asksToDelete,
  asksToShorten,
  lengthAsked,
  redoLine,
  referenceChanges,
  stillThere,
} from '../ai/references.js';
import type { AiService, AiTaskExecutor } from '../ai/ai-service.js';
import type { AuthorWords, ExtractAiService } from '../ai/extract-tasks.js';
import type { Problem } from '../ai/fill-prompts.js';
import { LANGUAGE_NAMES, prose, resolveLanguage } from '../ai/language.js';
import { builtinRewriteMode, expandPrompt, type PromptService } from '../ai/prompt-service.js';
import {
  isAbort,
  ProviderError,
  providerError,
  retryLimit,
  TOOL_CUT_OFF,
  type AiChatEvents,
  type AiChatRequest,
  type AiChatResult,
  type AiTextResult,
} from '../ai/provider.js';
import type { Principal } from '../auth/token-service.js';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import type { IdempotencyService } from '../idempotency/idempotency-service.js';
import type { VariantService } from '../variants/variant-service.js';
import { isTypedWork } from '../works/typed-media.js';
import { convertMarkdown } from '../works/text-script.js';
import type { WorkService } from '../works/work-service.js';
import { aimedTarget, aimedText, aimOf, asksToTranslate, strayOf, type Stray } from './aim.js';
import {
  type Around,
  intentOf,
  JUDGE_SCHEMA,
  JUDGE_SYSTEM,
  JUDGE_TOKENS,
  judgedChange,
  judgePrompt,
} from './intent.js';
import {
  askLine,
  chatSystem,
  checklistLine,
  commandLine,
  commandSystem,
  conflictLine,
  DONE_LINE,
  extractedLine,
  FILL_TOOL,
  FILL_TOOL_NAME,
  noMaterialLine,
  overLimitLine,
  overTargetLine,
  referencesLine,
  fullBodyDeleteNotAllowedLine,
  inReplyScript,
  rewriteTool,
  nameLabel,
  rewroteLine,
  notShorterLine,
  aimLine,
  madeUpLine,
  notFoundLine,
  strayLine,
  strayRedoLine,
  unchangedLine,
  unchangedRedoLine,
  UNDONE_LINE,
  unmetLine,
  unmetRedoLine,
  type Unmet,
  targetBlock,
  targetLabel,
  workContext,
} from './conversation-prompts.js';

/** Earlier messages sent with a turn, newest kept first, by estimated tokens. */
export const HISTORY_TOKEN_BUDGET = 16_000;
/** How often streamed text is saved while a reply streams (a reconnect reads it live anyway). */
const SAVE_EVERY_MS = 400;
const SEND_ENDPOINT = 'POST /api/v1/works/:id/conversation/messages';

interface MessageRow {
  seq: number;
  id: string;
  work_id: string;
  role: string;
  text: string;
  target: string;
  command: string | null;
  status: string;
  reply_to: string | null;
  ai_job_id: string | null;
  provider: string | null;
  model: string | null;
  base_revision: string | null;
  variant_revision: number | null;
  language: string | null;
  result: string | null;
  conflict: string | null;
  checklists: string | null;
  error_code: string | null;
  error_detail?: string | null;
  created_at: string;
  updated_at: string;
}

const FillInputSchema = z.object({
  targets: z.array(z.object({ platform: PlatformSchema, fields: z.array(PublishFieldSchema) })),
  work_fields: z.array(WorkTextFieldSchema).default([]),
  given: z
    .array(
      z.object({
        platform: z.enum([...PlatformSchema.options, 'work']),
        field: z.enum(['title', 'summary', 'tags', 'description']),
        text: z.string(),
      }),
    )
    .default([]),
  wish: z.string().default(''),
  only_empty: z.boolean(),
  title_only: z.boolean().default(false),
});
const TextInputSchema = z.object({ text: z.string() });
const TagsInputSchema = z.object({ tags: z.array(z.string()) });

function json<T>(schema: z.ZodType<T>, raw: string | null): T | null {
  return raw === null ? null : schema.parse(JSON.parse(raw));
}

function stripFence(text: string): string {
  const m = /^\s*```[a-zA-Z]*\n([\s\S]*?)\n```\s*$/.exec(text);
  return m?.[1] ?? text;
}

/** Tags the model wrote: no `#`, no blanks, no repeats, each a valid tag. */
function cleanTags(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of raw) {
    const tag = t.replace(/^#+/, '').trim();
    if (TagSchema.safeParse(tag).success && !out.includes(tag)) out.push(tag);
  }
  return out;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** The new text a turn gives for a body target; null when it only answered. */
function rewritten(result: AiChatResult, command: boolean): string | null {
  if (command) return stripFence(result.text).trim() || null;
  if (result.toolInput === null || result.toolName === FILL_TOOL_NAME) return null;
  const parsed = TextInputSchema.safeParse(result.toolInput);
  return parsed.success ? stripFence(parsed.data.text).trim() : null;
}

/** What the model said it used of the memories it was given. */
const reportedIn = (result: AiChatResult): unknown =>
  (result.toolInput as { used_memory?: unknown } | null)?.used_memory;

/**
 * 頁間 (QC-208): the conversation of a work, its replies (AI jobs of type
 * `conversation` streaming into the assistant message), the rewrite they
 * may make, and the commands that run existing rules (`check_publish`) or
 * jobs (`extract`).
 *
 * Writes go through the same paths as the rest of the app: the body as an
 * `ai_accepted` revision on the request's `base_revision` (the previous
 * revision stays in history, restorable in one click), a platform field
 * through `VariantService.patch` with the job id (marked `ai`, undoable with
 * `variants/undo`). A 409 there leaves the author's change alone: the reply
 * ends `conflict` with the AI text kept. Nothing is logged.
 */
export class ConversationService {
  private readonly emitter = new EventEmitter();
  /** Text of replies streaming in this process, ahead of what is saved. */
  private readonly live = new Map<string, string>();
  private readonly saveTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly db: Db,
    private readonly feed: ChangeFeed,
    private readonly ai: AiService,
    private readonly works: WorkService,
    private readonly variants: VariantService,
    private readonly prompts: PromptService,
    private readonly extract: ExtractAiService,
    private readonly idempotency: IdempotencyService,
    /** 公眾號 accounts that can take a draft, for the checklist (as the checklist route). */
    private readonly draftAccounts: () => readonly { name: string }[],
    private readonly memory?: MemoryService,
  ) {
    this.emitter.setMaxListeners(0);
    ai.registerExecutor('conversation', (ctx) => this.execute(ctx));
    feed.subscribe((event) => {
      this.onChange(event);
    });
  }

  /** Live reply events for the SSE stream (`conversation.stream`). */
  subscribe(listener: (event: ConversationStreamEvent) => void): () => void {
    this.emitter.on('stream', listener);
    return () => this.emitter.off('stream', listener);
  }

  // ---- Reading ----------------------------------------------------------------------

  list(workId: string, query: ConversationQuery = {}): ConversationPage {
    const q = ConversationQuerySchema.parse(query);
    this.works.get(workId);
    const rows = this.db
      .prepare<[string, number, number], MessageRow>(
        `SELECT m.*, j.error_detail AS error_detail
         FROM work_conversation_messages m
         LEFT JOIN ai_jobs j ON j.id = m.ai_job_id
         WHERE m.work_id = ? AND m.seq < ?
         ORDER BY m.seq DESC LIMIT ?`,
      )
      .all(workId, q.before ?? Number.MAX_SAFE_INTEGER, q.limit + 1);
    const has_more = rows.length > q.limit;
    const current = this.works.get(workId).current_revision_id;
    return {
      items: rows
        .slice(0, q.limit)
        .reverse()
        .map((r) => this.toMessage(r, current)),
      has_more,
    };
  }

  private message(id: string): ConversationMessage {
    const row = this.row(id);
    if (row === undefined) throw notFound('conversation message');
    return this.toMessage(row, this.works.get(row.work_id).current_revision_id);
  }

  private row(id: string): MessageRow | undefined {
    return this.db
      .prepare<[string], MessageRow>(
        `SELECT m.*, j.error_detail AS error_detail
         FROM work_conversation_messages m
         LEFT JOIN ai_jobs j ON j.id = m.ai_job_id
         WHERE m.id = ?`,
      )
      .get(id);
  }

  private toMessage(row: MessageRow, currentRevision: string): ConversationMessage {
    const result = json(ConversationWriteResultSchema, row.result);
    const showMemory = Boolean(row.reply_to && this.memory && currentPrincipal()?.kind !== 'agent');
    const traceRef =
      showMemory && row.reply_to !== null && this.memory !== undefined
        ? this.memory.hasTrace(row.reply_to) || row.ai_job_id === null
          ? row.reply_to
          : `job:${row.ai_job_id}`
        : null;
    const omitted = traceRef !== null && this.memory ? this.memory.omitted(traceRef) : 0;
    const unmet = traceRef !== null && this.memory ? this.memory.unmet(traceRef) : [];
    return {
      ...(showMemory && row.reply_to && this.memory && traceRef !== null
        ? {
            memory_used: this.memory.used(row.reply_to),
            memory_sent: this.memory.sentUses(traceRef),
            ...(omitted > 0 ? { memory_omitted: omitted } : {}),
            ...(unmet.length > 0 ? { memory_unmet: unmet } : {}),
          }
        : {}),
      id: row.id,
      work_id: row.work_id,
      seq: row.seq,
      role: row.role === 'author' ? 'author' : 'assistant',
      text: row.status === 'streaming' ? (this.live.get(row.id) ?? row.text) : row.text,
      target: ConversationTargetSchema.parse(JSON.parse(row.target)),
      command: json(ConversationCommandSchema, row.command),
      status: row.status as ConversationStatus,
      reply_to: row.reply_to,
      ai_job_id: row.ai_job_id,
      provider: row.provider === null ? null : AiProviderSchema.parse(row.provider),
      model: row.model,
      // A body rewrite restores in one click while it is still the current text.
      result:
        result?.kind === 'body'
          ? { ...result, restorable: result.revision_id === currentRevision }
          : result,
      conflict: json(ConversationConflictSchema, row.conflict),
      checklists: json(z.array(PublishChecklistSchema), row.checklists),
      error_code:
        row.error_code === null ? null : AiFailureCodeSchema.catch('unknown').parse(row.error_code),
      error_detail: row.status === 'failed' ? (row.error_detail ?? null) : null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  // ---- Sending ---------------------------------------------------------------------

  /**
   * Store the author's message and its reply, and start the reply. The same
   * `idempotency_key` with the same body returns the same messages as they
   * are now; with another body, 422.
   */
  async send(
    workId: string,
    body: SendConversationMessageRequest,
    principal: Principal,
  ): Promise<{ response: SendConversationMessageResponse; replayed: boolean }> {
    const req = SendConversationMessageRequestSchema.parse(body);
    const result = await this.idempotency.runAsync(
      principal,
      SEND_ENDPOINT,
      req.idempotency_key,
      { work_id: workId, body: req },
      async () => {
        const checklists =
          req.command?.name === 'check_publish' ? await this.checklists(workId, req.target) : null;
        return { statusCode: 202, body: this.create(workId, req, checklists) };
      },
    );
    const stored = result.body as SendConversationMessageResponse;
    if (!result.replayed) return { response: stored, replayed: false };
    return {
      response: {
        author: this.message(stored.author.id),
        assistant: this.message(stored.assistant.id),
        job: stored.job === null ? null : this.ai.get(stored.job.id),
        budget: stored.budget,
      },
      replayed: true,
    };
  }

  private create(
    workId: string,
    req: z.output<typeof SendConversationMessageRequestSchema>,
    checklists: PublishChecklist[] | null,
  ): SendConversationMessageResponse {
    const work = this.works.get(workId);
    if (work.deleted_at != null) {
      throw new ServiceError(409, 'work_in_trash', 'the work is in 最近刪除; restore it first');
    }
    // Throws 404 when the revision is not this work's.
    const base = this.works.revisionMarkdown(workId, req.base_revision);
    const target = req.target;
    const command = req.command ?? null;
    if (target.kind === 'body' && target.scope !== 'full' && target.range.end > base.length) {
      throw new ServiceError(400, 'validation_error', 'the target is outside the text', {
        field: 'target',
        length: base.length,
      });
    }
    // Pictures, cover and tags of an image or video work are not text to rewrite.
    if (
      target.kind === 'body' &&
      target.scope !== 'full' &&
      target.range.start < bodyStart(base) &&
      isTypedWork(this.works.get(workId).type)
    ) {
      throw new ServiceError(400, 'validation_error', 'the target is not in the description', {
        field: 'target',
      });
    }
    if (
      target.kind === 'variant' &&
      target.field === 'summary' &&
      PLATFORM_LIMITS[target.platform].summaryMaxChars === null
    ) {
      throw new ServiceError(400, 'validation_error', `${target.platform} has no 摘要／描述`, {
        field: 'target',
      });
    }
    if (
      command !== null &&
      command.name !== 'check_publish' &&
      command.name !== 'extract' &&
      target.kind === 'body' &&
      this.bodyTargetText(base, target).trim() === ''
    ) {
      throw new ServiceError(400, 'validation_error', 'there is no text to rewrite', {
        field: 'target',
      });
    }
    const { language } = resolveLanguage({
      request: req.language,
      preference: this.ai.outputLanguage(),
      // A message too short to tell is answered in the language of the work.
      source: detectLanguage(req.text) === null ? prose(base.slice(bodyStart(base))) : req.text,
      interfaceLanguage: req.interface_language,
    });
    // The caret was somewhere, but the message names another part: that goes first.
    const aimed =
      target.kind === 'body' && command === null ? aimedTarget(req.text, base, target) : target;
    const now = new Date().toISOString();
    const authorId = randomUUID();
    const replyId = randomUUID();
    return this.db.transaction((): SendConversationMessageResponse => {
      this.insert({
        id: authorId,
        workId,
        role: 'author',
        text: req.text,
        target,
        command,
        status: 'done',
        replyTo: null,
        job: null,
        base: req.base_revision,
        variantRevision: req.variant_revision ?? null,
        language,
        now,
      });
      const actor = currentPrincipal();
      const turn: Turn = {
        ...req,
        ref: authorId,
        channel: 'conversation',
        work_id: workId,
        actor: actor?.id,
        memory_mode: actor?.kind === 'agent' ? 'off' : req.memory_mode,
      };
      this.memory?.recordSource(turn);
      const answer = command === null ? this.memory?.command(turn) : null;
      if (answer) {
        this.insert({
          id: replyId,
          workId,
          role: 'assistant',
          text: answer,
          target,
          command,
          status: 'done',
          replyTo: authorId,
          job: null,
          base: req.base_revision,
          variantRevision: req.variant_revision ?? null,
          language,
          now,
        });
        return {
          author: this.message(authorId),
          assistant: this.message(replyId),
          job: null,
          budget: null,
        };
      }
      if (checklists !== null) {
        const suggestions = checklists.reduce((n, c) => n + c.counts.suggestion, 0);
        const blocking = checklists.reduce((n, c) => n + c.counts.blocking, 0);
        this.insert({
          id: replyId,
          workId,
          role: 'assistant',
          text: checklistLine(suggestions, blocking, language),
          target,
          command,
          status: 'done',
          replyTo: authorId,
          job: null,
          base: req.base_revision,
          variantRevision: req.variant_revision ?? null,
          language,
          now,
        });
        this.db
          .prepare('UPDATE work_conversation_messages SET checklists = ? WHERE id = ?')
          .run(JSON.stringify(checklists), replyId);
        return {
          author: this.message(authorId),
          assistant: this.message(replyId),
          job: null,
          budget: null,
        };
      }
      const provider = req.provider ?? this.defaultProvider(target);
      const submitted =
        command?.name === 'extract'
          ? this.extract.create(workId, {
              platform: extractPlatform(command, target),
              ...(command.platforms === undefined ? {} : { platforms: command.platforms }),
              ...(command.only_empty === undefined ? {} : { only_empty: command.only_empty }),
              ...(command.another === undefined ? {} : { another: command.another }),
              ...(command.title_only === undefined ? {} : { title_only: command.title_only }),
              provider,
              ...(req.model === undefined ? {} : { model: req.model }),
              ...(command.fields === undefined ? {} : { fields: command.fields }),
              ...(command.instruction === undefined ? {} : { instruction: command.instruction }),
              ...(req.interface_language === undefined
                ? {}
                : { interface_language: req.interface_language }),
              ...(actor?.kind === 'agent' || req.memory_mode === 'off'
                ? { memory_mode: 'off' as const }
                : {}),
            })
          : this.submitReply(workId, { ...req, target: aimed }, provider, base, {
              replyId,
              authorId,
              language,
            });
      this.insert({
        id: replyId,
        workId,
        role: 'assistant',
        text: '',
        target: aimed,
        command,
        status: 'streaming',
        replyTo: authorId,
        job: { id: submitted.job.id, provider: submitted.job.provider, model: submitted.job.model },
        base: req.base_revision,
        variantRevision: req.variant_revision ?? null,
        language,
        now,
      });
      return {
        author: this.message(authorId),
        assistant: this.message(replyId),
        job: submitted.job,
        budget: submitted.budget,
      };
    })();
  }

  /** The default chat provider: AI settings' default, else the first one ready. */
  private defaultProvider(target: ConversationTarget): AiProvider {
    const defaults = this.ai.defaults();
    const chosen = target.kind === 'variant' ? defaults.title : defaults.rewrite;
    if (chosen !== null) return chosen;
    const ready = this.ai.listProviders().find((p) => p.ready);
    // None ready: submitting refuses with `ai_key_missing` / `ai_consent_required`.
    return ready?.provider ?? 'anthropic';
  }

  private submitReply(
    workId: string,
    req: z.output<typeof SendConversationMessageRequestSchema>,
    provider: AiProvider,
    base: string,
    ids: { replyId: string; authorId: string; language: AiConcreteLanguage },
  ): ReturnType<AiService['submit']> {
    const command = req.command ?? null;
    const library =
      command?.name === 'prompt' && command.prompt_id !== undefined
        ? this.prompts.resolve(
            command.prompt_id,
            req.target.kind === 'body' ? ['selection', 'full'] : ['title', 'selection', 'full'],
          )
        : null;
    const model =
      library?.model != null
        ? {
            provider: library.model.provider,
            model: library.model.model,
            source: 'prompt' as const,
          }
        : {
            provider,
            model: req.model,
            source: req.model === undefined ? ('default' as const) : ('request' as const),
          };
    if (library !== null) this.prompts.markUsed(library.id);
    const current =
      req.target.kind === 'body' ? this.bodyTargetText(base, req.target) : base.slice(0, 2000);
    const task: AiTask = {
      type: 'conversation',
      message_id: ids.replyId,
      reply_to: ids.authorId,
      language: ids.language,
      language_source: req.language === undefined ? 'detected' : 'request',
      model_source: model.source,
      prompt_id: library?.id ?? null,
    };
    // A message the rules cannot tell is judged first: that call counts in the estimate too.
    const seq = this.row(ids.authorId)?.seq ?? 0;
    const around = this.around(workId, seq, req.target);
    const judging =
      command === null && intentOf(req.text, around) === 'unclear'
        ? `\n\n${JUDGE_SYSTEM}\n\n${judgePrompt(req.text, around)}`
        : '';
    // So may what a rewrite adds be (`grounds.ts`).
    const checking =
      req.target.kind === 'body' && (command !== null || intentOf(req.text, around) !== 'question')
        ? `\n\n${CHECK_SYSTEM}\n\n${current}`
        : '';
    const outputBudget = clamp(estimateTokens(current) * 2.5 + 512, 2048, 32_000);
    return this.ai.submit(
      {
        provider: model.provider,
        ...(model.model === undefined ? {} : { model: model.model }),
        action: 'conversation',
        work_id: workId,
        source_revision: req.base_revision,
        // For the estimate and the record: the work and the message. The
        // executor builds the turn itself (history, target, tool).
        input: {
          system:
            command === null
              ? chatSystem(ids.language, this.works.get(workId).type)
              : commandSystem(),
          prompt: `${workContext(this.works.get(workId).title, base)}\n\n${req.text || '（指令）'}${judging}${checking}`,
          max_output_tokens: outputBudget,
        },
      },
      // Streamed text is already on screen: never run a reply twice.
      { task, maxAttempts: 1 },
    );
  }

  private insert(m: {
    id: string;
    workId: string;
    role: 'author' | 'assistant';
    text: string;
    target: ConversationTarget;
    command: ConversationCommand | null;
    status: ConversationStatus;
    replyTo: string | null;
    job: { id: string; provider: AiProvider; model: string } | null;
    base: string;
    variantRevision: number | null;
    language: AiConcreteLanguage;
    now: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO work_conversation_messages (id, work_id, role, text, target, command, status,
           reply_to, ai_job_id, provider, model, base_revision, variant_revision, language,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        m.id,
        m.workId,
        m.role,
        m.text,
        JSON.stringify(m.target),
        m.command === null ? null : JSON.stringify(m.command),
        m.status,
        m.replyTo,
        m.job?.id ?? null,
        m.job?.provider ?? null,
        m.job?.model ?? null,
        m.base,
        m.variantRevision,
        m.language,
        m.now,
        m.now,
      );
    this.feed.record('work', m.workId, 'conversation.message', {
      message_id: m.id,
      role: m.role,
      status: m.status,
    });
  }

  /** 檢查發布: the existing checklist rules on the platforms as saved; no model. */
  private async checklists(
    workId: string,
    target: ConversationTarget,
  ): Promise<PublishChecklist[]> {
    const platforms: Platform[] =
      target.kind === 'variant' ? [target.platform] : [...PlatformSchema.options];
    const accounts = this.draftAccounts();
    return Promise.all(platforms.map((p) => this.variants.checklist(workId, p, accounts)));
  }

  /** 全文 is the text: the front matter (pictures, cover, tags) is never the target. */
  private bodyRange(
    markdown: string,
    target: Extract<ConversationTarget, { kind: 'body' }>,
  ): { start: number; end: number } {
    return target.scope === 'full'
      ? { start: bodyStart(markdown), end: markdown.length }
      : target.range;
  }

  private bodyTargetText(markdown: string, target: Extract<ConversationTarget, { kind: 'body' }>) {
    const { start, end } = this.bodyRange(markdown, target);
    return markdown.slice(start, end);
  }

  // ---- Clearing --------------------------------------------------------------------

  /** Remove the conversation (the work is untouched); replies still streaming are stopped. */
  clear(workId: string): ClearConversationResponse {
    this.works.get(workId);
    const streaming = this.db
      .prepare<[string], { id: string; ai_job_id: string | null }>(
        `SELECT id, ai_job_id FROM work_conversation_messages
         WHERE work_id = ? AND status = 'streaming'`,
      )
      .all(workId);
    for (const s of streaming) {
      this.live.delete(s.id);
      this.cancelSave(s.id);
      if (s.ai_job_id !== null) this.cancelJob(s.ai_job_id);
    }
    const cleared = this.db.transaction(() => {
      const ids = this.db
        .prepare<[string], { id: string }>(
          "SELECT id FROM work_conversation_messages WHERE work_id=? AND role='author'",
        )
        .all(workId);
      const n = this.db
        .prepare('DELETE FROM work_conversation_messages WHERE work_id = ?')
        .run(workId).changes;
      for (const { id } of ids) this.memory?.purge(id);
      this.feed.record('work', workId, 'conversation.cleared', { cleared: n });
      return n;
    })();
    return { cleared };
  }

  private cancelJob(jobId: string): void {
    try {
      this.ai.cancel(jobId);
    } catch (err) {
      // Already finished: nothing to stop.
      if (!(err instanceof ServiceError) || err.statusCode !== 409) throw err;
    }
  }

  // ---- Running a reply ---------------------------------------------------------------

  private readonly execute: AiTaskExecutor = async (ctx) => {
    const task = ctx.job.task;
    if (task.type !== 'conversation') throw providerError('invalid_output');
    const reply = this.row(task.message_id);
    const author = this.row(task.reply_to);
    // Cleared while queued: nothing to answer.
    if (reply === undefined || author === undefined || reply.base_revision === null) {
      return {
        text: '',
        usage: { input_tokens: 0, output_tokens: 0 },
        model: ctx.job.model,
        finish: 'stop',
      };
    }
    const workId = reply.work_id;
    const target = ConversationTargetSchema.parse(JSON.parse(reply.target));
    const command = json(ConversationCommandSchema, reply.command);
    const language = AiConcreteLanguageSchema.catch('zh-Hant').parse(reply.language);
    const base = this.works.revisionMarkdown(workId, reply.base_revision);
    const current =
      target.kind === 'body'
        ? this.bodyTargetText(base, target)
        : await this.variantText(workId, target.platform, target.field);
    // A restarted run starts the text over.
    this.live.set(reply.id, '');
    this.saveText(reply.id, '');

    const library =
      task.prompt_id == null || command?.name !== 'prompt'
        ? null
        : this.prompts.get(task.prompt_id);
    const turn: Turn = {
      ...this.memory?.options(author.id),
      channel: 'conversation',
      ref: author.id,
      work_id: workId,
      text: author.text,
    };
    const notes = this.memory?.notes(turn);
    const memories = notes?.items ?? [];
    this.memory?.attach(turn, ctx.job.id, memories, [], notes?.omitted ?? 0);
    const memRules = memories.flatMap((m, n) =>
      parseRules(m.content, {
        alias: memoryAlias(n),
        scope: m.scope,
        valid_from: m.valid_from,
        basis: m.basis,
      }),
    );
    const explicitFacts = memories
      .filter((m) => m.kind === 'fact' && m.basis === 'explicit')
      .map((m) => m.content);
    // What each field was when the author asked: a field changed since is theirs.
    const asked = new Map(
      PlatformSchema.options.flatMap((p) =>
        PublishFieldSchema.options.map(
          (f) => [`${p}.${f}`, JSON.stringify(this.variants.fieldState(workId, p, f))] as const,
        ),
      ),
    );
    // The tools only come with a message that asks for a change: what the model cannot call, it
    // cannot write with.
    const around = this.around(workId, author.seq, target);
    const intent = command === null ? intentOf(author.text, around) : null;
    const judged = intent === 'unclear' ? await this.judge(ctx, author.text, around) : null;
    const writes = intent === 'change' || judged?.change === true;
    const aim = writes && target.kind === 'body' ? aimOf(author.text, base, target) : null;
    const passage = aim === null ? null : aimedText(aim, base);
    // The names are in 简体, as the words were read.
    const named =
      language === 'zh-Hant' ? convertMarkdown(aim?.name ?? '', language) : (aim?.name ?? '');
    if (aim?.missing === true) {
      this.finishReply(reply, { status: 'done', text: notFoundLine(named, language) });
      return {
        text: '',
        usage: judged?.usage ?? { input_tokens: 0, output_tokens: 0 },
        model: ctx.job.model,
        finish: 'stop',
      };
    }
    const request: AiChatRequest = {
      model: ctx.job.model,
      system:
        command === null
          ? chatSystem(language, this.works.get(workId).type, writes, judged !== null)
          : commandSystem(),
      context:
        workContext(this.works.get(workId).title, base) +
        (notes === undefined || notes.block === '' ? '' : '\n\n' + notes.block),
      messages: [
        ...this.history(workId, author.seq, turn),
        {
          role: 'user',
          text: [
            this.turnText(
              author.text,
              target,
              current,
              command,
              library,
              base,
              this.works.get(workId).type,
            ),
            ...(aim === null
              ? []
              : aimLine(aim, target.kind === 'body' && target.scope === 'full', passage)),
          ].join('\n\n'),
        },
      ],
      ...(writes ? { tools: [rewriteTool(target, memories.length > 0), FILL_TOOL] } : {}),
      maxOutputTokens: ctx.input.max_output_tokens,
      signal: ctx.signal,
    };
    const events: AiChatEvents = {
      text: (delta) => {
        // Commands stream the new text into the body, not the conversation.
        if (command !== null) return;
        this.appendText(workId, reply.id, delta);
      },
      toolStarted: (name) => {
        // The target is not what a fill changes.
        if (name === FILL_TOOL_NAME) return;
        this.emit({ type: 'tool_started', work_id: workId, message_id: reply.id, target });
      },
    };
    const streamed = await this.stream(ctx, request, command !== null, reply, events);
    const first =
      judged === null
        ? streamed
        : {
            ...streamed,
            usage: {
              input_tokens: streamed.usage.input_tokens + judged.usage.input_tokens,
              output_tokens: streamed.usage.output_tokens + judged.usage.output_tokens,
            },
          };
    let result: AiChatResult =
      command !== null || writes ? first : { ...first, toolInput: null, toolName: null };
    if (ctx.signal.aborted) return result;

    let reported = reportedIn(result);
    let lost: ReferenceChanges | null = null;
    let unmet: Unmet | null = null;
    let stray: Stray | null = null;
    let madeUp = false;
    let bodyMemUnmet: MemoryUnmet[] = [];
    if (target.kind === 'body') {
      const stopped = (): boolean => ctx.signal.aborted;
      const words = [author.text, this.prompts.wordsOf(library?.id ?? null)].join('\n');
      const bodyRules =
        memRules.length === 0
          ? []
          : activeRules(memRules, {
              entry: 'conversation',
              platform: null,
              field: 'body',
              requestText: words,
            });
      const memViolationsOf = (r: AiChatResult): MemoryViolation[] => {
        const text = this.bodyText(base, target, rewritten(r, command !== null));
        if (text === null || text === '' || bodyRules.length === 0) return [];
        return checkRules(bodyRules, text, {
          field: 'body',
          ...(current.trim() === '' ? {} : { beforeText: current }),
        });
      };
      const changesOf = (r: AiChatResult): ReferenceChanges | null => {
        const text = this.bodyText(base, target, rewritten(r, command !== null));
        return text === null || (text === '' && target.scope === 'full')
          ? null
          : referenceChanges(base, this.splice(base, target, text).markdown, {
              words,
              known: request.messages
                .flatMap((m) => (m.role === 'user' ? [m.text] : []))
                .join('\n'),
              emptied: text === '',
            });
      };
      // Parts that shortening took out whole: asked again once, not refused.
      const shortens = command?.name === 'shorten' ? !asksToDelete(words) : asksToShorten(words);
      const partsOf = (r: AiChatResult): string[] => {
        const text = shortens ? this.bodyText(base, target, rewritten(r, command !== null)) : null;
        if (text === null || text === '') return [];
        const before =
          target.scope === 'range' ? base.slice(target.range.start, target.range.end) : base;
        return isTypedWork(this.works.get(workId).type)
          ? droppedParts(before, text)
          : droppedSections(before, text);
      };
      const unmetOf = (r: AiChatResult): Unmet | null => {
        const text = this.bodyText(base, target, rewritten(r, command !== null));
        if (text === null || text === '') return null;
        const kept = stillThere(current, text, author.text);
        const asked = lengthAsked(author.text);
        const got = charCount(prose(text).replace(/\s+/gu, ''));
        const far =
          asked !== null && (got > asked.chars * 1.2 || (!asked.most && got < asked.chars * 0.7));
        return kept.length === 0 && !far
          ? null
          : { kept, length: far ? { asked: asked.chars, got } : null };
      };
      // What the author did not name stays as it is, word for word.
      const strayIn = (r: AiChatResult): Stray | null => {
        const text = this.bodyText(base, target, rewritten(r, command !== null));
        return text === null || command !== null
          ? null
          : strayOf(author.text, base, this.splice(base, target, text).markdown, target, text);
      };
      const leftAsIs = (r: AiChatResult): boolean => {
        const text = this.bodyText(base, target, rewritten(r, command !== null));
        return (
          text !== null &&
          text !== '' &&
          this.splice(base, target, text).markdown.trim() === base.trim()
        );
      };
      const unusable = (r: AiChatResult): boolean => changesOf(r) !== null || strayIn(r) !== null;
      /** How far from what was asked; 0 is done. */
      const short = (u: Unmet | null): number =>
        u === null
          ? 0
          : u.kept.length +
            (u.length === null ? 0 : Math.abs(u.length.got - u.length.asked) / u.length.asked);
      lost = changesOf(result);
      unmet = unmetOf(result);
      stray = strayIn(result);
      const parts = partsOf(result);
      let memViolations = memViolationsOf(result);
      const droppedOf = (r: AiChatResult): string[] => {
        if (asksToDelete(words) || shortens || current.trim() === '') return [];
        const text = this.bodyText(base, target, rewritten(r, command !== null));
        return text === null || text === '' ? [] : droppedParts(current, text);
      };
      const firstDropped = memViolations.length > 0 ? droppedOf(result) : [];
      // The part was named, and came back word for word.
      const asIs = passage !== null && leftAsIs(result);
      if (
        (lost !== null ||
          stray !== null ||
          unmet !== null ||
          parts.length > 0 ||
          asIs ||
          memViolations.length > 0) &&
        !first.again
      ) {
        const before = this.live.get(reply.id) ?? '';
        const wrong = [
          ...(lost === null ? [] : [redoLine(lost)]),
          ...(stray === null ? [] : [strayRedoLine(stray, passage)]),
          ...(parts.length === 0 ? [] : [partsLine(parts)]),
          ...(unmet === null ? [] : [unmetRedoLine(unmet)]),
          ...(asIs && stray === null ? [unchangedRedoLine(passage)] : []),
          ...(memViolations.length === 0
            ? []
            : [
                `上一次的改寫不符合記憶規則：${memViolations.map((v) => v.feedback).join('；')}。從原文重新改寫一次，保留完整內容與原有的圖片、連結，不得整段刪除內容。`,
              ]),
        ].join('\n\n');
        const redone = await this.redo(ctx, request, command !== null, reply, events, wrong);
        if (stopped()) return result;
        if (redone !== null) {
          const usage = {
            input_tokens: result.usage.input_tokens + redone.usage.input_tokens,
            output_tokens: result.usage.output_tokens + redone.usage.output_tokens,
          };
          // An answer without a rewrite does not replace the one there is.
          if (rewritten(redone, command !== null) === null) result = { ...result, usage };
          else if (
            lost === null &&
            stray === null &&
            (unusable(redone) ||
              (memViolations.length > 0 && droppedOf(redone).length > firstDropped.length) ||
              (parts.length === 0 &&
                !asIs &&
                unmet !== null &&
                short(unmetOf(redone)) >= short(unmet)) ||
              (parts.length === 0 &&
                !asIs &&
                unmet === null &&
                ruleViolationScore(memViolationsOf(redone)) >= ruleViolationScore(memViolations)))
          ) {
            // The first one may be written and this one may not, or it is no nearer.
            this.live.set(reply.id, before);
            this.saveText(reply.id, before);
            result = { ...result, usage };
          } else {
            result = { ...redone, usage };
            lost = changesOf(result);
            unmet = unmetOf(result);
            stray = strayIn(result);
            memViolations = memViolationsOf(result);
          }
        }
      }
      reported = reportedIn(result);
      const made = rewritten(result, command !== null);
      const title = this.works.get(workId).title;
      // What the author told here counts too, and no other message's questions do.
      const told = [...request.messages.slice(0, -1), { role: 'user', text: author.text }]
        .flatMap((m) => (m.role === 'user' ? [m.text] : []))
        .join('\n');
      const sources = [title, told, ...explicitFacts, base].join('\n');
      const blank = base.slice(bodyStart(base)).trim() === '';
      const expands = command?.name === 'expand';
      // Another language has none of the same words to go by.
      const translated =
        made !== null &&
        (asksToTranslate(words) ||
          (!blank && (detectLanguage(made) === 'en') !== (detectLanguage(prose(base)) === 'en')));
      if (
        made !== null &&
        made !== '' &&
        lost === null &&
        stray === null &&
        (expands || (!translated && saysMore(made, base, sources)))
      ) {
        // A rewrite says no more than the author did, as a draft does (`grounds.ts`).
        const usage = { ...result.usage };
        const checkedText = await grounded(
          made,
          base,
          sources,
          async (check) => {
            try {
              const said = await this.ai.generateText(
                ctx.job.provider,
                {
                  ...check,
                  model: ctx.job.model,
                  maxOutputTokens: retryLimit(request.maxOutputTokens),
                  signal: ctx.signal,
                },
                ctx.apiKey,
                ctx.baseUrl,
              );
              usage.input_tokens += said.usage.input_tokens;
              usage.output_tokens += said.usage.output_tokens;
              return said.finish === 'max_tokens' ? null : said.text;
            } catch (err) {
              if (isAbort(err, ctx.signal)) throw err;
              return null;
            }
          },
          language,
          expands || blank ? 'new' : 'rewrite',
        );
        if (stopped()) return result;
        const text = expands
          ? checkedText
          : blank
            ? checkedText
            : // A gap goes where something new was asked for; elsewhere it is only a hole.
              /[加補补添]|[寫写]上/u.test(author.text)
              ? checkedText
              : withoutNewGaps(checkedText, base);
        madeUp = !expands && text.trim() === '';
        result =
          command === null ? { ...result, toolInput: { text }, usage } : { ...result, text, usage };
        if (!madeUp) {
          lost = changesOf(result);
          stray = strayIn(result);
          memViolations = memViolationsOf(result);
        }
      }
      bodyMemUnmet = memViolations.map((v) => v.unmet);
    }

    // What to write: a command's whole output, or the tool's input.
    const said =
      command === null
        ? inReplyScript((this.live.get(reply.id) ?? result.text).trim(), language, [
            base,
            current,
            this.works.get(workId).title,
            ...request.messages.flatMap((m) => (m.role === 'user' ? [m.text] : [])),
          ])
        : '';
    if (command === null && result.toolName === FILL_TOOL_NAME) {
      this.memory?.noteUsed(author.id, [], [author.text, said]);
      return this.fill(ctx, reply, result, asked, language);
    }
    let rewrite: string | string[] | null = null;
    let fallbackReply: string | null = null;
    if (command !== null) {
      const out = stripFence(result.text).trim();
      if (out === '') throw providerError('invalid_output', 'empty rewrite');
      rewrite =
        target.kind === 'variant' && target.field === 'tags'
          ? cleanTags(out.split(/[\n,，、]+/))
          : out;
    } else if (result.toolInput !== null) {
      if (target.kind === 'variant' && target.field === 'tags') {
        const parsed = TagsInputSchema.safeParse(result.toolInput);
        if (!parsed.success) throw providerError('invalid_output', 'tool input does not match');
        rewrite = cleanTags(parsed.data.tags);
      } else {
        const parsed = TextInputSchema.safeParse(result.toolInput);
        if (!parsed.success) throw providerError('invalid_output', 'tool input does not match');
        rewrite = stripFence(parsed.data.text).trim();
      }
      const allowDelete = target.kind === 'body' && target.scope !== 'full';
      if (rewrite.length === 0 && !allowDelete) {
        if (target.kind === 'body' && target.scope === 'full') {
          // QC-246: Never fail with `empty rewrite` when the model calls `rewrite_target` with
          // empty text on the full body (e.g. user asked to delete the whole article). Return a
          // helpful reply guiding the user to Work Delete/Trash without mutating the body.
          rewrite = null;
          const guidance = fullBodyDeleteNotAllowedLine(language);
          fallbackReply = said === '' ? guidance : `${said}\n\n${guidance}`;
        } else if (said !== '') {
          // Pure Q&A reply where the model also emitted an empty tool call: keep the text reply.
          rewrite = null;
        } else {
          throw providerError('invalid_output', 'empty rewrite');
        }
      }
    }

    const label = targetLabel(target, language);
    // Pictures that went with an emptied target are said in their own words, below.
    if (madeUp || (stray !== null && !(lost !== null && stray.why === 'emptied'))) {
      this.finishReply(reply, {
        status: 'done',
        text: stray === null ? madeUpLine(label, language) : strayLine(stray, named, language),
      });
      return result;
    }
    this.memory?.noteUsed(author.id, reportedMemories(memories, reported), [
      author.text,
      said,
      ...[rewrite ?? []].flat(),
    ]);
    // In another language the length says nothing.
    const shorter =
      command === null
        ? asksToShorten(author.text) && !asksToTranslate(author.text)
        : command.name === 'shorten' || command.prompt_id === 'builtin-shorten';
    /** Asked for less, and it is no less. Pictures and links do not count. */
    const noShorter = (text: string): boolean => {
      const chars = (t: string): number => charCount(prose(t).replace(/\s+/gu, ''));
      return shorter && text !== '' && chars(text) >= chars(current);
    };
    if (rewrite === null) {
      this.finishReply(reply, {
        status: 'done',
        text: fallbackReply ?? (said === '' ? askLine(language) : said),
      });
      return result;
    }
    if (lost !== null && target.kind === 'body') {
      const given = Array.isArray(rewrite) ? rewrite.join('\n') : rewrite;
      this.finishReply(reply, {
        status: 'conflict',
        text: referencesLine(label, lost, language),
        conflict: {
          candidate: this.bodyText(base, target, given) ?? given,
          current_revision: this.works.get(workId).current_revision_id,
          references: lost,
        },
      });
      return result;
    }
    const usage = { ...result.usage };
    let marked: Problem | null = null;
    let variantMemUnmet: MemoryUnmet[] = [];
    if (target.kind === 'variant') {
      const value =
        target.field === 'tags'
          ? Array.isArray(rewrite)
            ? rewrite
            : cleanTags(rewrite.split('\n'))
          : Array.isArray(rewrite)
            ? rewrite.join('')
            : rewrite;
      const fitted = await this.extract.fit(ctx, workId, target.platform, target.field, value, {
        rules: memRules,
        block: notes?.block ?? '',
        wish: author.text,
        ...(current.trim() === '' ? {} : { beforeText: current }),
      });
      const same = (Array.isArray(fitted.value) ? fitted.value.join('\n') : fitted.value).trim();
      if (same === current.trim()) {
        this.finishReply(reply, { status: 'done', text: unchangedLine(label, language) });
        usage.input_tokens += fitted.usage.input_tokens;
        usage.output_tokens += fitted.usage.output_tokens;
        return { ...result, usage };
      }
      marked = fitted.refused || fitted.violation?.kind === 'memory' ? null : fitted.violation;
      variantMemUnmet = fitted.memoryUnmet;
      usage.input_tokens += fitted.usage.input_tokens;
      usage.output_tokens += fitted.usage.output_tokens;
      rewrite = fitted.value;
      if (target.field !== 'tags' && noShorter(same)) {
        this.finishReply(reply, { status: 'done', text: notShorterLine(label, language) });
        return { ...result, usage };
      }
      if (fitted.refused && fitted.violation !== null) {
        const last = Array.isArray(rewrite) ? rewrite.join('、') : rewrite;
        this.finishReply(reply, {
          status: 'done',
          text: overLimitLine(label, fitted.violation, last, language),
        });
        return { ...result, usage };
      }
    }
    if (target.kind === 'body') {
      const given = Array.isArray(rewrite) ? rewrite.join('\n') : rewrite;
      const text = this.bodyText(base, target, given) ?? given;
      if (text !== '' && this.splice(base, target, text).markdown.trim() === base.trim()) {
        this.finishReply(reply, { status: 'done', text: unchangedLine(label, language) });
        return result;
      }
      if (noShorter(text)) {
        this.finishReply(reply, { status: 'done', text: notShorterLine(label, language) });
        return result;
      }
    }
    const outcome =
      target.kind === 'body'
        ? this.writeBody(workId, reply, target, base, rewrite, ctx.job.id)
        : await this.writeVariant(workId, reply, target, current, rewrite, ctx.job.id);
    if (outcome.kind === 'written') {
      const finalMemUnmet = target.kind === 'body' ? bodyMemUnmet : variantMemUnmet;
      if (finalMemUnmet.length > 0) this.memory?.noteUnmet(author.id, finalMemUnmet);
      this.finishReply(reply, {
        status: 'done',
        text: [
          // The model may say it did all of it: what is true goes instead.
          said === '' || unmet !== null
            ? // One sentence changed is not 「全文」 rewritten.
              rewroteLine(named === '' ? label : nameLabel(named, language), language)
            : said,
          ...(unmet === null ? [] : [unmetLine(unmet, language)]),
          ...(marked === null ? [] : [overTargetLine(label, marked, language)]),
        ].join('\n\n'),
        result: outcome.result,
      });
    } else {
      this.finishReply(reply, {
        status: 'conflict',
        text: conflictLine(label, language),
        conflict: outcome.conflict,
      });
    }
    return { ...result, usage } satisfies AiTextResult;
  };

  /**
   * One turn; asked again once, with twice the room, when what it was to
   * write was cut off: half a rewrite must never reach the work.
   */
  private async stream(
    ctx: Parameters<AiTaskExecutor>[0],
    request: AiChatRequest,
    rewrites: boolean,
    reply: MessageRow,
    events: AiChatEvents,
  ): Promise<AiChatResult & { again: boolean }> {
    const once = (maxOutputTokens: number): Promise<AiChatResult> =>
      this.ai.streamChat(
        ctx.job.provider,
        { ...request, maxOutputTokens },
        ctx.apiKey,
        ctx.baseUrl,
        events,
      );
    const cutOff = (err: unknown): boolean =>
      err instanceof ProviderError && err.detail === TOOL_CUT_OFF;
    let first: AiChatResult | null = null;
    try {
      first = await once(request.maxOutputTokens);
      if (!rewrites || first.finish !== 'max_tokens' || ctx.signal.aborted) {
        return { ...first, again: false };
      }
    } catch (err) {
      if (!cutOff(err)) throw err;
    }
    this.live.set(reply.id, '');
    this.saveText(reply.id, '');
    const second = await once(retryLimit(request.maxOutputTokens));
    if (rewrites && second.finish === 'max_tokens') {
      throw providerError('invalid_output', 'the rewrite was cut off');
    }
    return first === null
      ? { ...second, again: true }
      : {
          ...second,
          again: true,
          usage: {
            input_tokens: first.usage.input_tokens + second.usage.input_tokens,
            output_tokens: first.usage.output_tokens + second.usage.output_tokens,
          },
        };
  }

  /**
   * The same turn once more, with what was wrong with the first rewrite; null
   * when that gave nothing to use (the first one stays).
   */
  private async redo(
    ctx: Parameters<AiTaskExecutor>[0],
    request: AiChatRequest,
    rewrites: boolean,
    reply: MessageRow,
    events: AiChatEvents,
    wrong: string,
  ): Promise<AiChatResult | null> {
    const said = this.live.get(reply.id) ?? '';
    const last = request.messages.at(-1);
    if (last?.role !== 'user') return null;
    this.live.set(reply.id, '');
    this.saveText(reply.id, '');
    try {
      const again = await this.ai.streamChat(
        ctx.job.provider,
        {
          ...request,
          messages: [
            ...request.messages.slice(0, -1),
            { ...last, text: `${last.text}\n\n${wrong}` },
          ],
          maxOutputTokens: retryLimit(request.maxOutputTokens),
        },
        ctx.apiKey,
        ctx.baseUrl,
        events,
      );
      if (again.finish !== 'max_tokens' && rewritten(again, rewrites) !== null) return again;
      this.live.set(reply.id, said);
      this.saveText(reply.id, said);
      return { ...again, text: '', toolInput: null, toolName: null };
    } catch (err) {
      if (isAbort(err, ctx.signal)) throw err;
      this.live.set(reply.id, said);
      this.saveText(reply.id, said);
      return null;
    }
  }

  /** The model asked to fill platform fields: the same engine as the buttons (QC-266). */
  private async fill(
    ctx: Parameters<AiTaskExecutor>[0],
    reply: MessageRow,
    said: AiChatResult,
    asked: ReadonlyMap<string, string>,
    language: AiConcreteLanguage,
  ): Promise<AiTextResult> {
    const parsed = FillInputSchema.safeParse(said.toolInput);
    if (!parsed.success) throw providerError('invalid_output', 'tool input does not match');
    const work = this.works.get(reply.work_id);
    // A platform named twice is one; what it does not have is left out.
    const named = new Map<Platform, Set<PublishField>>();
    for (const t of parsed.data.targets) {
      const fields = named.get(t.platform) ?? new Set<PublishField>();
      const has = platformFields(t.platform);
      const asks = t.fields.length === 0 ? has : t.fields.filter((f) => has.includes(f));
      for (const f of asks) fields.add(f);
      if (fields.size > 0) named.set(t.platform, fields);
    }
    const targets = [...named].map(([platform, fields]) => ({ platform, fields: [...fields] }));
    const workFields = [...new Set(parsed.data.work_fields)].filter(
      (f) => f === 'title' || isTypedWork(work.type),
    );
    if (targets.length === 0 && workFields.length === 0) {
      throw providerError('invalid_output', 'nothing to fill');
    }
    const platforms = targets.map((t) => t.platform);
    const kinds = new Set<string>([
      ...targets.flatMap((t) => t.fields),
      ...workFields.map((f) => `work.${f}`),
    ]);
    const [only] = targets[0]?.fields ?? [];
    const unchanged = work.current_revision_id === this.ai.get(ctx.job.id).source_revision;
    // Text the author chose is written as it is.
    const given = parsed.data.given.flatMap(({ platform, field, text }): AuthorWords['given'] => {
      if (text.trim() === '') return [];
      if (platform === 'work') {
        if (field !== 'title' && field !== 'description') return [];
        return [{ platform, field, text, unchanged }];
      }
      if (field === 'description') return [];
      const expect: unknown = JSON.parse(asked.get(`${platform}.${field}`) ?? 'null');
      return [{ platform, field, text, expect }];
    });
    // One field named: the author means it, whoever wrote it, unless it changed since.
    const explicit =
      !parsed.data.only_empty &&
      kinds.size === 1 &&
      (workFields.length === 0 || unchanged) &&
      platforms.every(
        (p) =>
          only !== undefined &&
          asked.get(`${p}.${only}`) ===
            JSON.stringify(this.variants.fieldState(reply.work_id, p, only)),
      );
    const turnMode =
      reply.reply_to !== null && this.memory?.options(reply.reply_to).memory_mode === 'off'
        ? ('off' as const)
        : undefined;
    const request: ExtractPublishDataRequest = {
      platform: platforms[0] ?? 'xiaohongshu',
      targets,
      provider: ctx.job.provider,
      interface_language: language,
      ...(workFields.length === 0
        ? {}
        : { work_fields: workFields, base_revision: work.current_revision_id }),
      ...(parsed.data.only_empty ? { only_empty: true } : {}),
      ...(parsed.data.title_only ? { title_only: true } : {}),
      ...(explicit ? { explicit: true } : {}),
      ...(turnMode === 'off' ? { memory_mode: 'off' as const } : {}),
    };
    // The engine's result is the reply.
    this.live.set(reply.id, '');
    try {
      const ran = await this.extract.fill(ctx, reply.work_id, request, {
        given,
        wish: parsed.data.wish,
      });
      if (reply.reply_to !== null && (ran.result.memory_unmet?.length ?? 0) > 0) {
        this.memory?.noteUnmet(reply.reply_to, ran.result.memory_unmet ?? []);
      }
      this.finishReply(reply, extractEnding(ctx.job.id, ran.result, language));
      return {
        ...said,
        usage: {
          input_tokens: said.usage.input_tokens + ran.usage.input_tokens,
          output_tokens: said.usage.output_tokens + ran.usage.output_tokens,
        },
      };
    } catch (err) {
      if (!(err instanceof ServiceError) || err.code !== 'no_material') throw err;
      const next = NoMaterialDetailsSchema.safeParse(err.details);
      this.finishReply(reply, {
        status: 'done',
        text: noMaterialLine(next.success ? next.data.next : 'write_text', language),
      });
      return said;
    }
  }

  /** Earlier messages for the turn: finished ones, newest kept first within the budget. */
  private history(
    workId: string,
    beforeSeq: number,
    turn: Turn,
  ): { role: 'user' | 'assistant'; text: string }[] {
    const rows = this.db
      .prepare<
        [string, number],
        Pick<MessageRow, 'role' | 'text' | 'status' | 'id' | 'reply_to' | 'result'>
      >(
        `SELECT id,reply_to,role, text, status, result FROM work_conversation_messages
         WHERE work_id = ? AND seq < ? ORDER BY seq DESC`,
      )
      .all(workId, beforeSeq);
    const kept: { role: 'user' | 'assistant'; text: string }[] = [];
    let used = 0;
    for (const r of rows) {
      if (this.memory && !this.memory.historyAllowed(r.reply_to ?? r.id, turn)) continue;
      if (r.status === 'streaming' || r.text.trim() === '') continue;
      const result = json(ConversationWriteResultSchema, r.result);
      const text =
        result === null
          ? r.text
          : `${r.text}\n${this.undone(workId, result) ? UNDONE_LINE : DONE_LINE}`;
      const cost = estimateTokens(text);
      // The oldest go first.
      if (used + cost > HISTORY_TOKEN_BUDGET) break;
      used += cost;
      kept.push({ role: r.role === 'author' ? 'user' : 'assistant', text });
    }
    kept.reverse();
    // Every provider wants the conversation to start with the author.
    while (kept[0]?.role === 'assistant') kept.shift();
    return kept;
  }

  private around(workId: string, seq: number, target: ConversationTarget): Around {
    return {
      last: this.lastReply(workId, seq),
      picked: target.kind === 'body' && target.scope !== 'full',
    };
  }

  /** Whether a message the rules cannot tell asks for a change now: no answer is a no. */
  private async judge(
    ctx: Parameters<AiTaskExecutor>[0],
    message: string,
    around: Around,
  ): Promise<{ change: boolean; usage: AiTextResult['usage'] }> {
    try {
      const said = await this.ai.generateText(
        ctx.job.provider,
        {
          model: ctx.job.model,
          system: JUDGE_SYSTEM,
          prompt: judgePrompt(message, around),
          jsonSchema: JUDGE_SCHEMA,
          maxOutputTokens: JUDGE_TOKENS,
          signal: ctx.signal,
        },
        ctx.apiKey,
        ctx.baseUrl,
      );
      return { change: said.finish === 'stop' && judgedChange(said.text), usage: said.usage };
    } catch (err) {
      if (isAbort(err, ctx.signal)) throw err;
      return { change: false, usage: { input_tokens: 0, output_tokens: 0 } };
    }
  }

  /** What the assistant said just before this message. */
  private lastReply(workId: string, beforeSeq: number): string | undefined {
    const row = this.db
      .prepare<[string, number], Pick<MessageRow, 'role' | 'text' | 'status'>>(
        `SELECT role, text, status FROM work_conversation_messages
         WHERE work_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1`,
      )
      .get(workId, beforeSeq);
    return row?.role === 'assistant' && row.status === 'done' ? row.text : undefined;
  }

  /** Whether the author took back what a reply wrote. */
  private undone(workId: string, result: ConversationWriteResult): boolean {
    if (result.kind === 'body') {
      // The last time the work went back to either side of this rewrite, it was to the one before.
      const row = this.db
        .prepare<[string, string, string], { undone: number }>(
          `SELECT r.content_hash = b.content_hash AS undone
           FROM revisions r
           JOIN revisions b ON b.revision_id = ?
           JOIN revisions a ON a.revision_id = ?
           WHERE r.work_id = ? AND r.source = 'restore' AND r.rowid > a.rowid
             AND r.content_hash IN (a.content_hash, b.content_hash)
           ORDER BY r.rowid DESC LIMIT 1`,
        )
        .get(result.before_revision, result.revision_id, workId);
      return row?.undone === 1;
    }
    const write =
      result.kind === 'variant' ? { platform: result.platform, revision: result.revision } : null;
    return (
      this.db
        .prepare<[string, string, string | null, number | null], { one: number }>(
          `SELECT 1 AS one
           FROM platform_variant_revisions r JOIN platform_variants v ON v.id = r.variant_id
           WHERE v.work_id = ? AND r.undo_of IS NOT NULL
             AND (json_extract(r.undo_of, '$.ai_job_id') = ?
               OR (v.platform = ? AND json_extract(r.undo_of, '$.write_revision') = ?))
           LIMIT 1`,
        )
        .get(workId, result.ai_job_id, write?.platform ?? null, write?.revision ?? null) !==
      undefined
    );
  }

  /** The author's turn as the model sees it: the target with its text, then the message. */
  private turnText(
    text: string,
    target: ConversationTarget,
    current: string,
    command: ConversationCommand | null,
    library: Prompt | null,
    base: string,
    workType: WorkType,
  ): string {
    const block = targetBlock(target, current, workType, text);
    if (command === null) return `${block}\n\n作者：${text}`;
    const builtin = library?.builtin === true ? builtinRewriteMode(library.id) : undefined;
    const instruction =
      library === null || builtin !== undefined
        ? null
        : expandPrompt(library.content, {
            selection: current,
            title: '',
            text: base,
            language: LANGUAGE_NAMES['zh-Hant'],
          });
    const effective: ConversationCommand =
      builtin === undefined ? command : { name: builtin === 'tone' ? 'polish' : builtin };
    return [
      commandLine(effective, instruction),
      ...(text.trim() === '' ? [] : [`補充指令：${text}`]),
      ...(target.kind === 'variant' && target.field === 'tags'
        ? ['輸出新的一組標籤，每行一個。']
        : []),
      '',
      block,
    ].join('\n');
  }

  private async variantText(
    workId: string,
    platform: Platform,
    field: 'title' | 'summary' | 'tags',
  ): Promise<string> {
    const view = await this.variants.get(workId, platform);
    if (field === 'tags') return view.tags.join('\n');
    return field === 'title' ? view.title : (view.summary ?? '');
  }

  /**
   * The new text of the target. The model saw the front matter as context and
   * may write one of its own: that is not part of it.
   */
  private bodyText(
    base: string,
    target: Extract<ConversationTarget, { kind: 'body' }>,
    given: string | null,
  ): string | null {
    if (given === null) return null;
    const front = this.bodyRange(base, target).start > 0 && target.scope === 'full';
    return front && parseWorkSource(given).frontMatter !== null
      ? given.slice(bodyStart(given)).trim()
      : given;
  }

  /** The whole Markdown with `text` in the target's place. */
  private splice(
    base: string,
    target: Extract<ConversationTarget, { kind: 'body' }>,
    text: string,
  ): { markdown: string; endOffset: number } {
    const range = this.bodyRange(base, target);
    const front = range.start > 0 && target.scope === 'full';
    const original = base.slice(range.start, range.end);
    let markdown: string;
    let endOffset: number;
    if (text === '' && target.scope !== 'full') {
      // QC-219: deleting a selected range or paragraph cleanly collapses surrounding blank lines for whole blocks.
      const beforeText = base.slice(0, range.start);
      const afterText = base.slice(range.end);
      const blockDelete =
        (beforeText === '' || /\r?\n$/.test(beforeText)) &&
        (afterText === '' || /^\r?\n/.test(afterText));
      if (!blockDelete) {
        markdown = beforeText + afterText;
        endOffset = range.start;
      } else if (beforeText === '') {
        markdown = afterText.replace(/^\r?\n+/, '');
        endOffset = 0;
      } else if (afterText === '') {
        markdown = beforeText.replace(/\r?\n+$/, '\n');
        endOffset = markdown.length;
      } else {
        const trimmedBefore = beforeText.replace(/\r?\n+$/, '');
        const trimmedAfter = afterText.replace(/^\r?\n+/, '');
        markdown =
          trimmedBefore === ''
            ? trimmedAfter
            : trimmedAfter === ''
              ? `${trimmedBefore}\n`
              : `${trimmedBefore}\n\n${trimmedAfter}`;
        endOffset = trimmedBefore === '' ? 0 : trimmedBefore.length;
      }
    } else {
      // Keep the target's own leading and trailing whitespace so lines do not glue.
      const lead = /^\s*/.exec(original)?.[0] ?? '';
      const trail = /\s*$/.exec(original)?.[0] ?? '';
      const segment =
        original.trim() === ''
          ? `${front && !base.endsWith('\n') ? '\n' : ''}${text}\n`
          : `${lead}${text}${trail}`;
      markdown = base.slice(0, range.start) + segment + base.slice(range.end);
      endOffset = range.start + segment.length;
    }
    return { markdown, endOffset };
  }

  private writeBody(
    workId: string,
    reply: MessageRow,
    target: Extract<ConversationTarget, { kind: 'body' }>,
    base: string,
    rewrite: string | string[],
    jobId: string,
  ):
    | { kind: 'written'; result: ConversationWriteResult }
    | { kind: 'conflict'; conflict: ConversationConflict } {
    const given = Array.isArray(rewrite) ? rewrite.join('\n') : rewrite;
    const text = this.bodyText(base, target, given) ?? given;
    if (text === '' && target.scope === 'full') {
      throw providerError('invalid_output', 'empty rewrite');
    }
    const { start, end } = this.bodyRange(base, target);
    const original = base.slice(start, end);
    const { markdown, endOffset } = this.splice(base, target, text);
    const before = reply.base_revision ?? '';
    try {
      const work = this.works.acceptAi(workId, before, { markdown, aiJobId: jobId });
      this.ai.markAccepted(jobId, work.current_revision_id);
      return {
        kind: 'written',
        result: {
          kind: 'body',
          ai_job_id: jobId,
          revision_id: work.current_revision_id,
          before_revision: before,
          range: { start: Math.min(start, endOffset), end: endOffset },
          before_chars: charCount(original.trim()),
          after_chars: charCount(text),
          restorable: true,
        },
      };
    } catch (err) {
      if (!(err instanceof ServiceError) || err.statusCode !== 409) throw err;
      return {
        kind: 'conflict',
        conflict: { candidate: text, current_revision: this.works.get(workId).current_revision_id },
      };
    }
  }

  private async writeVariant(
    workId: string,
    reply: MessageRow,
    target: Extract<ConversationTarget, { kind: 'variant' }>,
    current: string,
    rewrite: string | string[],
    jobId: string,
  ): Promise<
    | { kind: 'written'; result: ConversationWriteResult }
    | { kind: 'conflict'; conflict: ConversationConflict }
  > {
    const before = reply.variant_revision ?? 0;
    const value =
      target.field === 'tags'
        ? Array.isArray(rewrite)
          ? rewrite
          : cleanTags(rewrite.split('\n'))
        : Array.isArray(rewrite)
          ? rewrite.join('')
          : rewrite;
    const candidate = Array.isArray(value) ? value.join('\n') : value;
    try {
      const view = await this.variants.patch(
        workId,
        target.platform,
        String(before),
        target.field === 'title'
          ? { title: candidate }
          : target.field === 'summary'
            ? { summary: candidate }
            : { tags: Array.isArray(value) ? value : [value] },
        { aiJobId: jobId },
      );
      return {
        kind: 'written',
        result: {
          kind: 'variant',
          ai_job_id: jobId,
          platform: target.platform,
          field: target.field,
          revision: Math.max(1, view.revision),
          before_revision: before,
          before_chars: charCount(current.replace(/\n/g, '')),
          after_chars: charCount(candidate.replace(/\n/g, '')),
          restorable: true,
        },
      };
    } catch (err) {
      if (!(err instanceof ServiceError) || err.statusCode !== 409) throw err;
      return {
        kind: 'conflict',
        conflict: {
          candidate,
          current_revision: this.variants.currentRevision(workId, target.platform),
        },
      };
    }
  }

  // ---- Live text and endings --------------------------------------------------------

  private appendText(workId: string, messageId: string, delta: string): void {
    if (delta === '') return;
    const before = this.live.get(messageId) ?? '';
    this.live.set(messageId, before + delta);
    this.emit({
      type: 'delta',
      work_id: workId,
      message_id: messageId,
      offset: before.length,
      text: delta,
    });
    if (this.saveTimers.has(messageId)) return;
    const timer = setTimeout(() => {
      this.saveTimers.delete(messageId);
      const text = this.live.get(messageId);
      if (text !== undefined) this.saveText(messageId, text);
    }, SAVE_EVERY_MS);
    timer.unref();
    this.saveTimers.set(messageId, timer);
  }

  private saveText(messageId: string, text: string): void {
    if (!this.db.open) return;
    this.db
      .prepare(
        "UPDATE work_conversation_messages SET text = ?, updated_at = ? WHERE id = ? AND status = 'streaming'",
      )
      .run(text, new Date().toISOString(), messageId);
  }

  private cancelSave(messageId: string): void {
    const timer = this.saveTimers.get(messageId);
    if (timer !== undefined) clearTimeout(timer);
    this.saveTimers.delete(messageId);
  }

  /** End a streaming reply once; later endings (a cancel racing a write) are ignored. */
  private finishReply(
    reply: Pick<MessageRow, 'id' | 'work_id'>,
    end: {
      status: Exclude<ConversationStatus, 'streaming'>;
      text?: string;
      result?: ConversationWriteResult;
      conflict?: ConversationConflict;
      errorCode?: AiFailureCode;
      errorDetail?: string | null;
    },
  ): void {
    if (!this.db.open) return;
    this.cancelSave(reply.id);
    const text = end.text ?? this.live.get(reply.id) ?? null;
    this.live.delete(reply.id);
    const changed = this.db.transaction(() => {
      const n = this.db
        .prepare(
          `UPDATE work_conversation_messages SET status = ?, text = coalesce(?, text), result = ?,
             conflict = ?, error_code = ?, updated_at = ?
           WHERE id = ? AND status = 'streaming'`,
        )
        .run(
          end.status,
          text,
          end.result === undefined ? null : JSON.stringify(end.result),
          end.conflict === undefined ? null : JSON.stringify(end.conflict),
          end.errorCode ?? null,
          new Date().toISOString(),
          reply.id,
        ).changes;
      if (n === 1) {
        const ref = this.row(reply.id)?.reply_to;
        if (ref && end.status === 'done' && end.result && this.memory) {
          this.memory.recordSource(
            {
              ...this.memory.options(ref),
              ref: reply.id,
              work_id: reply.work_id,
              channel: 'result',
              text: '已更新作品版本',
            },
            undefined,
            'tool_result',
          );
        }
        this.feed.record('work', reply.work_id, 'conversation.message', {
          message_id: reply.id,
          role: 'assistant',
          status: end.status,
        });
      }
      return n === 1;
    })();
    if (!changed) return;
    const base = { work_id: reply.work_id, message_id: reply.id };
    if (end.result !== undefined) this.emit({ type: 'written', ...base, result: end.result });
    if (end.conflict !== undefined)
      this.emit({ type: 'conflict', ...base, conflict: end.conflict });
    if (end.status === 'failed') {
      this.emit({
        type: 'failed',
        ...base,
        error_code: end.errorCode ?? 'unknown',
        error_detail: end.errorDetail ?? null,
      });
    } else if (end.status === 'done' || end.status === 'stopped') {
      this.emit({ type: 'finished', ...base, status: end.status });
    }
  }

  private emit(event: ConversationStreamEvent): void {
    this.emitter.emit('stream', event);
  }

  /**
   * Job endings the executor does not see itself: a stop (cancel), a failure,
   * and extraction jobs (`extract` commands) finishing.
   */
  private onChange(event: ChangeEvent): void {
    if (event.entity !== 'job') return;
    if (
      event.action !== 'ai_job.cancelled' &&
      event.action !== 'ai_job.failed' &&
      event.action !== 'ai_job.succeeded'
    ) {
      return;
    }
    if (!this.db.open) return;
    // More than one reply when the same extraction was asked for twice.
    const replies = this.db
      .prepare<[string], MessageRow>(
        `SELECT * FROM work_conversation_messages WHERE ai_job_id = ? AND status = 'streaming'`,
      )
      .all(event.entity_id);
    for (const reply of replies) this.onJobEnd(event, reply);
  }

  private onJobEnd(event: ChangeEvent, reply: MessageRow): void {
    if (event.action === 'ai_job.cancelled') {
      this.finishReply(reply, { status: 'stopped' });
      return;
    }
    const job = this.ai.get(event.entity_id);
    if (event.action === 'ai_job.failed') {
      this.finishReply(reply, {
        status: 'failed',
        errorCode: job.error_code ?? 'unknown',
        errorDetail: job.error_detail ?? null,
      });
      return;
    }
    // Succeeded: only extraction jobs end here (replies end in their executor).
    if (job.task?.type !== 'platform_extract') return;
    const outcome = ExtractPublishDataResultSchema.safeParse(job.result?.json);
    if (!outcome.success) {
      this.finishReply(reply, { status: 'failed', errorCode: 'invalid_output' });
      return;
    }
    const language = AiConcreteLanguageSchema.catch('zh-Hant').parse(reply.language);
    this.finishReply(reply, extractEnding(job.id, outcome.data, language));
  }
}

/** The platform an `extract` command starts from. */
function extractPlatform(command: ConversationCommand, target: ConversationTarget): Platform {
  if (target.kind === 'variant' && command.platforms?.includes(target.platform) !== false) {
    return target.platform;
  }
  const first = command.platforms?.[0];
  if (first === undefined) {
    throw new ServiceError(400, 'validation_error', 'extract needs a platform', {
      field: 'command',
    });
  }
  return first;
}

/** How a reply that filled platform fields ends. */
function extractEnding(
  jobId: string,
  result: ExtractPublishDataResult,
  language: AiConcreteLanguage,
): { status: 'done'; text: string; result: ConversationWriteResult } {
  const written = result.fields.filter((f) => f.status === 'written');
  const work = result.work_fields ?? [];
  return {
    status: 'done',
    text: extractedLine(result, language),
    result: {
      kind: 'extract',
      ai_job_id: jobId,
      platform: result.platform,
      before_revision: result.before_revision,
      fields: result.fields,
      platforms: [...new Set(written.map((f) => f.platform ?? result.platform))],
      ...(work.length === 0
        ? {}
        : { work_fields: work, before_work_revision: result.before_work_revision }),
      restorable: written.length > 0 || work.some((f) => f.status === 'written'),
    },
  };
}
