import { z } from 'zod';
import { AiProviderSchema } from './ai.js';
import {
  AssetKindSchema,
  IdSchema,
  PlatformSchema,
  TimestampSchema,
  WorkStatusSchema,
  WorkTypeSchema,
} from './entities.js';
import { MemoryScopeSchema } from './memory.js';

/**
 * Cards of a Bot reply (QC-285, fields from the QC-286 prototype). The model
 * picks the kind and which tool result it shows; the Mac fills in every title
 * and number. A card is what was true when the reply was written: opening a
 * work reads it again.
 *
 * An app shows `unknown` for a card it cannot read, never an error: a newer
 * service may send kinds, or values inside one, that it does not know yet.
 */

/** A work as a row of a card. */
export const BotWorkSchema = z.object({
  id: IdSchema,
  title: z.string(),
  type: WorkTypeSchema,
  status: WorkStatusSchema,
  /** Pass to `workThumbnails.path(id, version)`; null: show the type's icon. */
  cover: z.object({ version: z.string() }).nullable(),
  /** The project the card is about, else the work's first; null without one. */
  project: z.object({ id: IdSchema, name: z.string() }).nullable(),
  /** When it was last marked published; null when it is not, or that was never recorded. */
  published_at: TimestampSchema.nullable(),
  updated_at: TimestampSchema,
});
export type BotWork = z.infer<typeof BotWorkSchema>;

/** Most works, assets or ids one card carries; `total` says how many there are. */
export const BOT_CARD_ITEMS_MAX = 50;
const count = z.number().int().nonnegative();
const works = z.array(BotWorkSchema).max(BOT_CARD_ITEMS_MAX);
const workIds = z.array(IdSchema).max(BOT_CARD_ITEMS_MAX);

/** 作品清單：one is shown large, more than five start with five. */
const WorksCard = z.object({
  kind: z.literal('works'),
  total: count,
  items: works,
  /** The second line of a row: when published, or status and last edit. */
  show: z.enum(['published', 'status']),
});
/** 分組：how many of each. Groups of 0 are left out. */
const GroupsCard = z.object({
  kind: z.literal('groups'),
  total: count,
  rows: z.array(
    z.object({ id: z.string().nullable(), name: z.string(), count, work_ids: workIds }),
  ),
});
/** 項目時間：longest or most recently touched projects. */
const DatesCard = z.object({
  kind: z.literal('dates'),
  rows: z.array(
    z.object({
      id: IdSchema,
      name: z.string(),
      last_at: TimestampSchema.nullable(),
      work_ids: workIds,
    }),
  ),
});
/** 平台資料：what each platform has and still lacks. */
const PlatformsCard = z.object({
  kind: z.literal('platforms'),
  work: BotWorkSchema,
  platforms: z.array(
    z.object({
      platform: PlatformSchema,
      title: z.string(),
      summary: z.string().nullable(),
      tags: z.array(z.string()),
      missing: z.array(z.enum(['title', 'summary', 'tags', 'cover', 'body', 'images'])),
    }),
  ),
});
/** 選項：several works fit. Send the picked one as `work_id` with the next message. */
const ChoicesCard = z.object({ kind: z.literal('choices'), items: works });

/**
 * Something that was done, or not. `id` is for `bot.undo` and for retrying this
 * step alone.
 */
export const BotChangeSchema = z.object({
  id: IdSchema,
  what: z
    .enum([
      'create',
      'body',
      'title',
      'status',
      'tags',
      'project',
      'platform',
      'cover',
      'asset',
      'trash',
      'restore',
      'reminder',
      'memory',
      'other',
    ])
    .catch('other'),
  /** In the language of the request: 「正文改短了」. */
  label: z.string(),
  /** 「標題、描述、3 個標籤；還缺封面」, or why it failed. */
  note: z.string().nullable(),
  platform: PlatformSchema.nullable(),
  state: z.enum(['done', 'failed', 'undone', 'todo']),
  /**
   * Whether 撤銷 (while `done`) or 重做 (while `undone`) works now. False once
   * the author changed the same thing later: offer the work's history.
   */
  can_undo: z.boolean(),
  /** Whether this step alone can be tried again (`failed`). */
  can_retry: z.boolean(),
  /** The revisions 看改動 compares, when it wrote a work's text. */
  from_revision: IdSchema.nullable(),
  to_revision: IdSchema.nullable(),
});
export type BotChange = z.infer<typeof BotChangeSchema>;

/** 做了什麼：two or more things, each undone or tried again by itself. */
const DoneCard = z.object({
  kind: z.literal('done'),
  /** Null when the steps are not about one work. */
  work: BotWorkSchema.nullable(),
  steps: z.array(BotChangeSchema),
});
/** 改稿：the text of one work, and nothing else. */
const EditCard = z.object({
  kind: z.literal('edit'),
  work: BotWorkSchema,
  change: BotChangeSchema,
  /** The changed passages, in order; long texts are cut (`truncated`). */
  diff: z.array(z.object({ op: z.enum(['same', 'removed', 'added']), text: z.string() })),
  truncated: z.boolean(),
  chars_before: count,
  chars_after: count,
});

/** 確認：nothing has happened yet. Answer with `bot.resolve`. */
const ConfirmationCard = z.object({
  kind: z.literal('confirmation'),
  /** The `confirmation_id` of `bot.resolve`. */
  id: IdSchema,
  action: z
    .enum([
      'reminder',
      'memory',
      'batch',
      'trash',
      'wechat_draft',
      'generate_image',
      'scheduled_work',
      'other',
    ])
    .catch('other'),
  /** 「要設這個提醒嗎？」 */
  question: z.string(),
  /** What it is about, when that is not a list of works: 「標題不超過 18 字」. */
  subject: z.string().nullable(),
  /** The works it touches: all of them, up to the card's limit. */
  works,
  works_total: count,
  /** 「每天 20:00」 */
  when: z.string().nullable(),
  next_run_at: TimestampSchema.nullable(),
  /** A reminder: rings one time only, or again and again. Absent on other cards and older replies. */
  once: z.boolean().optional(),
  /** What happens, one line each: 「30 天內可以恢復」. */
  effects: z.array(z.string()),
  /** Null: free. */
  cost_max_usd: z.number().nonnegative().nullable(),
  /** Structured schedule fields for `scheduled_work` confirmation cards (QC-288). */
  schedule: z
    .object({
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      time: z.string().regex(/^\d{2}:\d{2}$/u),
      timezone: z.string(),
      provider: AiProviderSchema,
      model: z.string(),
      data_scope: z.string(),
      previous_when: z.string().nullable().optional(),
    })
    .optional(),
  undoable: z.boolean(),
  /** The main button: 「設定提醒」. */
  confirm_label: z.string(),
  expires_at: TimestampSchema,
  state: z.enum(['pending', 'confirmed', 'cancelled', 'expired', 'replaced', 'failed']),
  /** What came of it: 「提醒已設定」. Null while `pending`. */
  outcome: z.string().nullable(),
  /** Once confirmed and it can be taken back: `bot.undo` with its id. */
  change: BotChangeSchema.nullable(),
});

/** 數字：totals, without the works behind them. At most three. */
const StatsCard = z.object({
  kind: z.literal('stats'),
  /** `text` is the value as shown: 「11」, 「$0.42」, 「3.5 天」. */
  rows: z.array(z.object({ name: z.string(), value: z.number(), text: z.string() })).max(3),
});
/** 素材。 */
const AssetsCard = z.object({
  kind: z.literal('assets'),
  total: count,
  items: z
    .array(
      z.object({
        id: IdSchema,
        name: z.string(),
        kind: AssetKindSchema,
        has_thumbnail: z.boolean(),
      }),
    )
    .max(BOT_CARD_ITEMS_MAX),
});
/** 提醒。 */
const RemindersCard = z.object({
  kind: z.literal('reminders'),
  total: count,
  items: z.array(
    z.object({
      id: IdSchema,
      title: z.string(),
      when: z.string(),
      next_at: TimestampSchema.nullable(),
      /** Rings one time only. Absent in older replies. */
      once: z.boolean().optional(),
      active: z.boolean(),
    }),
  ),
});
/** 記憶。Removed from stored replies once the memory is forgotten. */
const MemoriesCard = z.object({
  kind: z.literal('memories'),
  total: count,
  items: z.array(z.object({ id: IdSchema, scope: MemoryScopeSchema, content: z.string() })),
});
/** 來源：`[n]` in the text is item `n`. */
const SourcesCard = z.object({
  kind: z.literal('sources'),
  items: z.array(
    z.object({
      n: z.number().int().positive(),
      title: z.string(),
      url: z.url({ protocol: /^https?$/ }),
      site: z.string(),
      read_at: TimestampSchema,
    }),
  ),
});
/** 簡報：said by the Mac's own rules, without a model (QC-288). */
const BriefCard = z.object({
  kind: z.literal('brief'),
  rule: z.string(),
  works,
  /** What can be done from here, or null. */
  action: z.enum(['mark_published', 'open']).nullable(),
  /** Offer 不再提這類. */
  can_mute: z.boolean(),
});
const UnknownCard = z.object({ kind: z.literal('unknown') });

export const BotCardSchema = z
  .discriminatedUnion('kind', [
    WorksCard,
    GroupsCard,
    DatesCard,
    PlatformsCard,
    ChoicesCard,
    DoneCard,
    EditCard,
    ConfirmationCard,
    StatsCard,
    AssetsCard,
    RemindersCard,
    MemoriesCard,
    SourcesCard,
    BriefCard,
    UnknownCard,
  ])
  .catch({ kind: 'unknown' });
export type BotCard = z.infer<typeof BotCardSchema>;
export type BotCardOf<K extends BotCard['kind']> = Extract<BotCard, { kind: K }>;
