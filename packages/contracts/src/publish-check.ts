import { z } from 'zod';
import { PlatformSchema, type Platform } from './entities.js';
import { platformFields } from './publish-data.js';
import {
  DELIVERY_LIMITS,
  PLATFORM_LIMITS,
  charCount,
  imagesLimit,
  type PlatformCompletion,
  type PublishField,
  type VariantCover,
} from './variants.js';

/**
 * 填寫進度與發布檢查 (QC-161 G6, G3). One place for the rules the App's
 * platform switcher, status bar, 發布快覽, 發布檢查 and agents use; pure, so
 * the App runs them on what the user is typing and the server on what is
 * saved.
 */

// ---- 交付動作的硬上限 ---------------------------------------------------------------

/** What the App can deliver to a platform. Only 公眾號 articles have one: 傳到草稿箱. */
export const DeliveryActionSchema = z.enum(['wechat_draft']);
export type DeliveryAction = z.infer<typeof DeliveryActionSchema>;

/** The delivery a platform has for a work type, if any. */
export function deliveryActions(platform: Platform, workType: string): DeliveryAction[] {
  return platform === 'wechat_mp' && workType === 'article' ? ['wechat_draft'] : [];
}

// ---- 填寫進度 (G6) -----------------------------------------------------------------

/** What the progress counts look at: the values a platform shows. */
export interface CompletionInput {
  title: string;
  summary: string | null;
  tags: readonly string[];
  /** A cover is shown (the platform's own or the work's). */
  hasCover: boolean;
}

/** What the apps call a new work, in every language they have: nobody has named it yet. */
const UNTITLED: ReadonlySet<string> = new Set([
  '',
  '未命名',
  '未命名作品',
  '未命名文章',
  'untitled',
  'untitled work',
  'untitled article',
]);

/** The whole title is the one a new work is made with; a title that only contains it is the author's. */
export const isUntitled = (title: string): boolean => UNTITLED.has(title.trim().toLowerCase());

function isFilled(field: PublishField, v: CompletionInput): boolean {
  switch (field) {
    case 'title':
      return !isUntitled(v.title);
    case 'summary':
      return (v.summary ?? '').trim() !== '';
    case 'tags':
      return v.tags.length > 0;
    case 'cover':
      return v.hasCover;
  }
}

/** Title, 摘要 and tags over the platform's reference limits. */
export function overLimitFields(platform: Platform, v: CompletionInput): PublishField[] {
  const l = PLATFORM_LIMITS[platform];
  const out: PublishField[] = [];
  if (l.titleMaxChars !== null && charCount(v.title) > l.titleMaxChars) out.push('title');
  if (l.summaryMaxChars !== null && charCount(v.summary ?? '') > l.summaryMaxChars)
    out.push('summary');
  if (l.tagsMax !== null && v.tags.length > l.tagsMax) out.push('tags');
  return out;
}

/**
 * n/m 已填 for a platform: a title following the work and the work's cover
 * count as filled; a field over its limit still counts (the switcher shows
 * that separately from `over`).
 */
export function platformCompletion(platform: Platform, v: CompletionInput): PlatformCompletion {
  const fields = platformFields(platform);
  const missing = fields.filter((f) => !isFilled(f, v));
  return {
    filled: fields.length - missing.length,
    total: fields.length,
    missing,
    over: overLimitFields(platform, v),
  };
}

// ---- 發布檢查 (G3) -----------------------------------------------------------------

/**
 * How sure a rule is (方案 10.9):
 * - `blocking`: a delivery refuses it; only the actions in `blocks` are stopped.
 *   Also text with gaps left for the author, on every platform.
 * - `suggestion`: a reference value or a missing field the platform can do
 *   without; the user may go on.
 * - `unverified`: a limit with no source we could check; shown as a hint,
 *   never as the platform's rule.
 * - `ok`: nothing to fix.
 */
export const CheckLevelSchema = z.enum(['ok', 'suggestion', 'unverified', 'blocking']);
export type CheckLevel = z.infer<typeof CheckLevelSchema>;

export const CheckCodeSchema = z.enum([
  'filled',
  'missing',
  'too_long',
  'too_many',
  'cover_not_image',
  'no_account',
  'account_ready',
]);
export type CheckCode = z.infer<typeof CheckCodeSchema>;

export const PublishCheckItemSchema = z.object({
  /** Stable id: the field, or `body`, `images`, `account`. */
  id: z.enum(['title', 'summary', 'cover', 'tags', 'body', 'images', 'account']),
  /** The field to jump to (去修改), or null (`account`). */
  field: z.enum(['title', 'summary', 'cover', 'tags', 'body', 'images']).nullable(),
  level: CheckLevelSchema,
  code: CheckCodeSchema,
  /** The limit and the value (`too_long`, `too_many`), or the account's name. */
  limit: z.number().int().nonnegative().nullable(),
  actual: z.number().int().nonnegative().nullable(),
  name: z.string().nullable(),
  /**
   * How many 「【待補充：…】」 a draft left in this text for the author. The item
   * is then `blocking` with code `missing` (installed phones know no other
   * code); only the author can fill them in, so offer 去修正 and no AI fix.
   */
  placeholders: z.number().int().positive().optional(),
  /** Deliveries this item stops (blocking only). */
  blocks: z.array(DeliveryActionSchema),
});
export type PublishCheckItem = z.infer<typeof PublishCheckItemSchema>;

export const PublishChecklistSchema = z.object({
  platform: PlatformSchema,
  items: z.array(PublishCheckItemSchema),
  /** The platform's deliveries for this work, and what blocks each. Empty: preview only. */
  actions: z.array(
    z.object({
      action: DeliveryActionSchema,
      blocked_by: z.array(PublishCheckItemSchema.shape.id),
    }),
  ),
  counts: z.object({
    blocking: z.number().int().nonnegative(),
    suggestion: z.number().int().nonnegative(),
    unverified: z.number().int().nonnegative(),
  }),
});
export type PublishChecklist = z.infer<typeof PublishChecklistSchema>;

/** The gaps 用 AI 起草 leaves for the author: 「【待補充：…】」, in either script. */
export const placeholderCount = (text: string): number =>
  text.match(/【\s*待[補补]充[^】\n]*】?/g)?.length ?? 0;

/** What the checklist looks at: a platform as it would publish. */
export interface ChecklistInput {
  title: string;
  summary: string | null;
  tags: readonly string[];
  cover: VariantCover | null;
  /** The derived body (or legacy override) as the platform shows it. */
  body: string;
  images: readonly string[];
}

export interface ChecklistContext {
  workType: string;
  /**
   * 公眾號 accounts that can take a draft (deployed relays); null when not
   * known (then no account item is shown).
   */
  accounts: readonly { name: string }[] | null;
}

/**
 * 發布檢查 for one platform (方案 11.2, PT-20261130-003 V-06). Items depend
 * on the platform and the work: a field the platform lacks is not listed,
 * and the account only where there is a delivery.
 */
export function publishChecklist(
  platform: Platform,
  v: ChecklistInput,
  ctx: ChecklistContext,
): PublishChecklist {
  const l = PLATFORM_LIMITS[platform];
  const actions = deliveryActions(platform, ctx.workType);
  const draft = actions.includes('wechat_draft');
  const hard = DELIVERY_LIMITS.wechat_draft;
  const items: PublishCheckItem[] = [];
  const item = (
    id: PublishCheckItem['id'],
    level: CheckLevel,
    code: CheckCode,
    extra: Partial<
      Pick<PublishCheckItem, 'limit' | 'actual' | 'name' | 'blocks' | 'placeholders'>
    > = {},
  ): void => {
    items.push({
      id,
      field: id === 'account' ? null : id,
      level,
      code,
      limit: extra.limit ?? null,
      actual: extra.actual ?? null,
      name: extra.name ?? null,
      ...(extra.placeholders === undefined ? {} : { placeholders: extra.placeholders }),
      blocks: level === 'blocking' ? (extra.blocks ?? []) : [],
    });
  };
  const unverified = new Set(l.unverified ?? []);
  /** Text with a gap left for the author is not ready anywhere, whatever else is wrong with it. */
  const unfinished = (id: 'title' | 'summary' | 'body', value: string): boolean => {
    const placeholders = placeholderCount(value);
    if (placeholders === 0) return false;
    item(id, 'blocking', 'missing', { placeholders, blocks: actions });
    return true;
  };
  /** A text field: empty, over a delivery limit, over a reference limit, or fine. */
  const text = (
    id: 'title' | 'summary',
    value: string,
    reference: number | null,
    deliveryMax: number | null,
    requiredForDraft: boolean,
  ): void => {
    if (unfinished(id, value)) return;
    const n = charCount(value.trim());
    if (n === 0) {
      if (draft && requiredForDraft) item(id, 'blocking', 'missing', { blocks: ['wechat_draft'] });
      else item(id, 'suggestion', 'missing');
      return;
    }
    if (id === 'title' && isUntitled(value)) {
      item(id, 'suggestion', 'missing');
      return;
    }
    const length = charCount(value);
    if (draft && deliveryMax !== null && length > deliveryMax) {
      item(id, 'blocking', 'too_long', {
        limit: deliveryMax,
        actual: length,
        blocks: ['wechat_draft'],
      });
      return;
    }
    if (reference !== null && length > reference) {
      item(id, unverified.has(id) ? 'unverified' : 'suggestion', 'too_long', {
        limit: reference,
        actual: length,
      });
      return;
    }
    item(id, 'ok', 'filled', { actual: length });
  };

  text('title', v.title, l.titleMaxChars, draft ? hard.titleMaxChars : null, true);
  if (l.summaryMaxChars !== null) {
    // An empty 摘要 is allowed by 草稿箱; what 公眾號 shows instead is not verified.
    text('summary', v.summary ?? '', l.summaryMaxChars, draft ? hard.digestMaxChars : null, false);
  }
  if (v.cover === null) {
    if (draft) item('cover', 'blocking', 'missing', { blocks: ['wechat_draft'] });
    else item('cover', 'suggestion', 'missing');
  } else if (draft && !('asset_id' in v.cover)) {
    item('cover', 'blocking', 'cover_not_image', { blocks: ['wechat_draft'] });
  } else {
    item('cover', 'ok', 'filled');
  }
  if (v.tags.length === 0) item('tags', 'suggestion', 'missing');
  else if (l.tagsMax !== null && v.tags.length > l.tagsMax) {
    item('tags', unverified.has('tags') ? 'unverified' : 'suggestion', 'too_many', {
      limit: l.tagsMax,
      actual: v.tags.length,
    });
  } else item('tags', 'ok', 'filled', { actual: v.tags.length });

  const body = charCount(v.body);
  if (unfinished('body', v.body)) {
    // Listed already.
  } else if (v.body.trim() === '') item('body', 'suggestion', 'missing');
  else if (l.bodyMaxChars !== null && body > l.bodyMaxChars) {
    item('body', unverified.has('body') ? 'unverified' : 'suggestion', 'too_long', {
      limit: l.bodyMaxChars,
      actual: body,
    });
  } else item('body', 'ok', 'filled', { actual: body });

  const maxImages = imagesLimit(platform, ctx.workType);
  if (maxImages !== null && v.images.length > maxImages) {
    item('images', unverified.has('images') ? 'unverified' : 'suggestion', 'too_many', {
      limit: maxImages,
      actual: v.images.length,
    });
  }

  if (draft && ctx.accounts !== null) {
    const first = ctx.accounts[0];
    if (first === undefined)
      item('account', 'blocking', 'no_account', { blocks: ['wechat_draft'] });
    else item('account', 'ok', 'account_ready', { name: first.name });
  }

  const count = (level: CheckLevel) => items.filter((i) => i.level === level).length;
  return {
    platform,
    items,
    actions: actions.map((action) => ({
      action,
      blocked_by: items.filter((i) => i.blocks.includes(action)).map((i) => i.id),
    })),
    counts: {
      blocking: count('blocking'),
      suggestion: count('suggestion'),
      unverified: count('unverified'),
    },
  };
}
