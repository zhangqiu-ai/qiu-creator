import { countWords } from './wordCount.ts';
import type {
  AiJobRecord,
  AiProvider,
  ExtractPublishDataRequest,
  MemoryUnmet,
  Platform,
  PublishField,
  RewriteRequest,
  WorkType,
  WritingMemoryMode,
} from '@qiu-creator/contracts';
import { unmetMatchesField } from './memoryUi.ts';

/**
 * Pure logic behind the phone's AI buttons (QC-274): which words a field's
 * button carries, what a request for it looks like, what a result means, and
 * a guard that never lets one field be sent twice at once. Nothing here
 * touches the network or React, so the rules are testable on their own.
 */

/**
 * The platform rules, passed in: contracts' value exports use `.js` import
 * paths that plain Node tests cannot follow, so the screen hands in the real
 * ones (`aiFillRules.ts`) and tests hand in small fakes.
 */
/** The message the Mac's router answers an unknown route with. */
export const ROUTE_NOT_FOUND = 'route not found';

export interface FillRules {
  hasSummary(platform: Platform): boolean;
  /** A title still the system's default name (「未命名」…): not a title the author wrote. */
  untitled?(title: string): boolean;
  violation(
    platform: Platform,
    field: 'title' | 'summary' | 'tags',
    value: string | readonly string[],
    workType: WorkType,
  ): { kind: string; limit: number | null } | null;
}

export type FillKind = 'fill' | 'optimize' | 'shorten' | 'tags' | 'cover_pick' | 'cover_change';

export interface FieldValue {
  /** Text, or the tags joined for counting; a cover is "set" or empty. */
  text: string;
  tags?: readonly string[];
  hasCover?: boolean;
}

const count = (text: string): number => Array.from(text.trim()).length;

/** The kind of button a field shows right now, and the limit when it is "shorten". */
export function fieldAction(
  rules: FillRules,
  platform: Platform,
  field: PublishField,
  value: FieldValue,
  workType: WorkType,
): { kind: FillKind; limit: number | null } {
  if (field === 'cover') {
    return { kind: value.hasCover === true ? 'cover_change' : 'cover_pick', limit: null };
  }
  const empty =
    field === 'tags'
      ? (value.tags ?? []).length === 0
      : count(value.text) === 0 || (field === 'title' && rules.untitled?.(value.text) === true);
  if (empty) return { kind: 'fill', limit: null };
  const violation =
    field === 'tags'
      ? rules.violation(platform, 'tags', value.tags ?? [], workType)
      : rules.violation(platform, field, value.text, workType);
  if (violation !== null && (violation.kind === 'too_long' || violation.kind === 'too_many')) {
    return { kind: 'shorten', limit: violation.limit };
  }
  return { kind: field === 'tags' ? 'tags' : 'optimize', limit: null };
}

export interface FieldRequestInput {
  platform: Platform;
  field: PublishField;
  kind: FillKind;
  provider: AiProvider;
  model?: string | undefined;
  language?: ExtractPublishDataRequest['language'];
  limit?: number | null | undefined;
  memoryMode?: WritingMemoryMode | undefined;
}

/** The request one field's AI button sends: explicit, so a user's own text is rewritten on purpose. */
export function buildFieldRequest(input: FieldRequestInput): ExtractPublishDataRequest {
  const { platform, field, kind } = input;
  const base: ExtractPublishDataRequest = {
    platform,
    fields: [field],
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
  if (kind === 'fill' || kind === 'cover_pick') return base;
  if (kind === 'cover_change') return { ...base, another: true, explicit: true };
  if (kind === 'shorten') {
    return {
      ...base,
      instruction: 'shorten',
      explicit: true,
      ...(input.limit !== null && input.limit !== undefined ? { target_chars: input.limit } : {}),
    };
  }
  if (kind === 'optimize') return { ...base, instruction: 'optimize', explicit: true };
  // 補標籤: more tags written fresh around what is there.
  return { ...base, another: true, explicit: true };
}

export interface PlatformValues {
  title: string;
  summary: string;
  tags: readonly string[];
  hasCover: boolean;
}

/** Fields that are empty or past the platform's limit: what 「AI 補齊」 lists. */
export function missingFields(
  rules: FillRules,
  platform: Platform,
  values: PlatformValues,
  workType: WorkType,
  canCover = true,
): PublishField[] {
  const out: PublishField[] = [];
  const asked: PublishField[] = ['title'];
  if (rules.hasSummary(platform)) asked.push('summary');
  asked.push('tags');
  // A work with no picture has nothing to pick a cover from: not a thing to fill.
  if (canCover) asked.push('cover');
  for (const field of asked) {
    if (field === 'cover') {
      if (!values.hasCover) out.push(field);
      continue;
    }
    const v: FieldValue =
      field === 'tags'
        ? { text: '', tags: values.tags }
        : { text: field === 'title' ? values.title : values.summary };
    const { kind } = fieldAction(rules, platform, field, v, workType);
    if (kind === 'fill' || kind === 'shorten') out.push(field);
  }
  return out;
}

export interface PlatformState {
  /** What is left, in field order. */
  fields: PublishField[];
  /** The one thing left, when it is one: missing, or this many characters over. */
  only?: { field: PublishField; over: number | null } | undefined;
}

/** What the platform row says: what is left on a platform and, for one thing, how. */
export function platformState(
  rules: FillRules,
  platform: Platform,
  values: PlatformValues,
  workType: WorkType,
  canCover: boolean,
): PlatformState {
  const fields = missingFields(rules, platform, values, workType, canCover);
  const first = fields[0];
  if (fields.length !== 1 || first === undefined) return { fields };
  const limit =
    first === 'cover' || first === 'tags'
      ? null
      : fieldAction(
          rules,
          platform,
          first,
          { text: first === 'title' ? values.title : values.summary },
          workType,
        );
  const text = first === 'title' ? values.title : values.summary;
  const over =
    limit !== null && limit.kind === 'shorten' && limit.limit !== null
      ? Math.max(0, Array.from(text).length - limit.limit)
      : null;
  return { fields, only: { field: first, over: over !== null && over > 0 ? over : null } };
}

/** Whether the work's own description is a gap on its platform: empty, or past the limit by `over`. */
export function descriptionGapOf(
  text: string,
  limit: number | null,
): { gap: boolean; over: number } {
  const n = count(text);
  if (n === 0) return { gap: true, over: 0 };
  if (limit !== null && n > limit) return { gap: true, over: n - limit };
  return { gap: false, over: 0 };
}

/**
 * What the AI button under the work's own description (an image post's text) does: write it
 * when empty, shorten it to the limit when over, else polish it. The last two rewrite the
 * draft every platform shares, so the screen says so before the press.
 */
export function descriptionAction(
  text: string,
  limit: number | null,
): { kind: 'fill' | 'optimize' | 'shorten'; limit: number | null; rewritesDraft: boolean } {
  const n = count(text);
  if (n === 0) return { kind: 'fill', limit: null, rewritesDraft: false };
  if (limit !== null && n > limit) return { kind: 'shorten', limit, rewritesDraft: true };
  return { kind: 'optimize', limit: null, rewritesDraft: true };
}

/** 「AI 補齊／修好 N 項」 only ever writes an empty shared description, never rewrites a typed one. */
export function descriptionInFillAll(text: string): boolean {
  return count(text) === 0;
}

/** The request that writes the work's own description (image works; 小紅書 posts it), shared by every platform. */
export function buildDescriptionRequest(input: {
  platform: Platform;
  workRevision: string;
  hasText: boolean;
  /** Shorten to this many characters (explicit, one press). */
  shorten?: number | null | undefined;
  provider: AiProvider;
  model?: string | undefined;
  language?: ExtractPublishDataRequest['language'];
  memoryMode?: WritingMemoryMode | undefined;
}): ExtractPublishDataRequest {
  return {
    platform: input.platform,
    targets: [],
    work_fields: ['description'],
    base_revision: input.workRevision,
    ...(input.shorten !== undefined && input.shorten !== null
      ? { instruction: 'shorten' as const, explicit: true, target_chars: input.shorten }
      : input.hasText
        ? { instruction: 'optimize' as const, explicit: true }
        : {}),
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
}

/**
 * 「AI 補齊 N 項」 on the create page of a picture or video work: the work's own title and
 * description, only the empty ones. A video is looked at only when the user agreed to its
 * upload this time (`analyze`); that agreement is never kept for the next run.
 */
export function buildWorkFillRequest(input: {
  platform: Platform;
  workRevision: string;
  fields: readonly ('title' | 'description')[];
  provider: AiProvider;
  model?: string | undefined;
  language?: ExtractPublishDataRequest['language'];
  analyze?: boolean | undefined;
  memoryMode?: WritingMemoryMode | undefined;
}): ExtractPublishDataRequest {
  return {
    platform: input.platform,
    targets: [],
    work_fields: [...input.fields],
    base_revision: input.workRevision,
    only_empty: true,
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.analyze === true ? { analyze_video: { upload_confirmed: true as const } } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
}

/** Which of the work's own text fields are still empty, for 「AI 補齊 N 項」. */
export function emptyWorkFields(input: {
  title: string;
  description: string;
  /** The title is still the system's default name: it counts as not filled. */
  untitled?: ((title: string) => boolean) | undefined;
}): ('title' | 'description')[] {
  const out: ('title' | 'description')[] = [];
  if (input.title.trim() === '' || input.untitled?.(input.title) === true) out.push('title');
  if (input.description.trim() === '') out.push('description');
  return out;
}

/** The request for 「AI 補齊」 over several platforms: only what is missing, nothing the user wrote. */
export function buildFillAllRequest(input: {
  targets: readonly { platform: Platform; fields: readonly PublishField[] }[];
  /** The work's own description too (image works), with the work revision the user saw. */
  workDescription?: { workRevision: string } | undefined;
  provider: AiProvider;
  model?: string | undefined;
  language?: ExtractPublishDataRequest['language'];
  memoryMode?: WritingMemoryMode | undefined;
}): ExtractPublishDataRequest | null {
  const targets = input.targets
    .filter((t) => t.fields.length > 0)
    .map((t) => ({ platform: t.platform, fields: [...t.fields] }));
  const first = targets[0];
  const asked = input.workDescription;
  if (first === undefined && asked === undefined) return null;
  return {
    platform: first?.platform ?? 'xiaohongshu',
    targets,
    ...(asked !== undefined
      ? { work_fields: ['description' as const], base_revision: asked.workRevision }
      : {}),
    only_empty: true,
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
}

export type OutcomeKey =
  | 'written'
  | 'written_over_target'
  | 'written_credits_left_out'
  | 'written_mine_kept'
  | 'unchanged_same'
  | 'unchanged_no_image'
  | 'skipped_user_edited'
  | 'skipped_source_changed'
  | 'over_limit'
  | 'wrong_language'
  | 'truncated'
  | 'rate_limited'
  | 'layout_lost'
  | 'references_changed'
  | 'content_lost'
  | 'failed';

export interface FieldOutcome {
  key: OutcomeKey;
  /** The tone the row takes: done, nothing happened, or needs the user. */
  tone: 'ok' | 'neutral' | 'bad';
  /** `over_limit`: the shortest try, for the user to pick. */
  candidate?: string;
  limit?: number;
  actual?: number;
}

/** A field's state as the service reports it, finished (`result.json`) or live (`progress.fields`). */
export interface FieldRow {
  /** A platform field, or `description` for the work's own (slot `work:description`). */
  field: string;
  platform?: Platform | undefined;
  status: 'pending' | 'running' | 'written' | 'skipped' | 'unchanged' | 'failed';
  reason?: string | null | undefined;
  error_code?: string | null | undefined;
  candidate?: string | undefined;
  /** A work-field write: the work revision it made (undo is only direct while it is still current). */
  revision_id?: string | null | undefined;
  over_target?: boolean | undefined;
  /** 抖音／視頻號 description: the work's music credits were added or left out. */
  credits?: 'added' | 'left_out' | undefined;
  limit?: number | undefined;
  actual?: number | undefined;
}

/** What one field's result means for the user; every code the service can send has a line. */
export function fieldOutcome(result: FieldRow): FieldOutcome | null {
  const extra = {
    ...(result.candidate !== undefined ? { candidate: result.candidate } : {}),
    ...(result.limit !== undefined ? { limit: result.limit } : {}),
    ...(result.actual !== undefined ? { actual: result.actual } : {}),
  };
  switch (result.status) {
    case 'pending':
    case 'running':
      return null;
    case 'written':
      if (result.credits === 'left_out') return { key: 'written_credits_left_out', tone: 'ok' };
      // 「比建議長度多 N 個」 only when it really is over (the service flags 15/16 at the limit too).
      return result.over_target === true &&
        !(
          result.actual !== undefined &&
          result.limit !== undefined &&
          result.actual <= result.limit
        )
        ? { key: 'written_over_target', tone: 'ok', ...extra }
        : { key: 'written', tone: 'ok' };
    case 'unchanged':
      return result.reason === 'no_image'
        ? { key: 'unchanged_no_image', tone: 'bad' }
        : { key: 'unchanged_same', tone: 'neutral' };
    case 'skipped':
      return result.error_code === 'source_changed'
        ? { key: 'skipped_source_changed', tone: 'bad' }
        : { key: 'skipped_user_edited', tone: 'neutral' };
    case 'failed':
      switch (result.error_code) {
        case 'over_limit':
          return { key: 'over_limit', tone: 'bad', ...extra };
        case 'wrong_language':
          return { key: 'wrong_language', tone: 'bad' };
        case 'output_truncated':
          return { key: 'truncated', tone: 'bad' };
        case 'rate_limited':
          return { key: 'rate_limited', tone: 'bad' };
        // The version that lost its paragraphs is not offered: only another try.
        case 'references_changed':
          return { key: 'references_changed', tone: 'bad' };
        case 'content_lost':
          return { key: 'content_lost', tone: 'bad' };
        case 'layout_lost':
          return { key: 'layout_lost', tone: 'bad' };
        default:
          return { key: 'failed', tone: 'bad' };
      }
  }
}

/** The service's own error codes that end a run before any field is touched. */
export type RunErrorKey =
  | 'no_material'
  | 'no_vision'
  | 'revision_conflict'
  | 'no_key'
  | 'consent'
  | 'budget'
  | 'timeout'
  | 'busy'
  | 'source_gone'
  | 'bad_key'
  | 'blocked'
  | 'offline'
  | 'old_mac'
  | 'other';

export function runErrorKey(code: string | null, offline: boolean): RunErrorKey {
  if (offline) return 'offline';
  switch (code) {
    case 'no_material':
      return 'no_material';
    case 'ai_model_no_vision':
      return 'no_vision';
    case 'revision_conflict':
      return 'revision_conflict';
    case 'ai_key_missing':
    case 'missing_key':
    case 'ai_not_configured':
      return 'no_key';
    case 'invalid_key':
    case 'ai_key_invalid':
      return 'bad_key';
    case 'ai_consent_required':
    case 'consent_required':
      return 'consent';
    case 'rate_limited':
    case 'provider_unavailable':
      return 'busy';
    case 'content_blocked':
      return 'blocked';
    case 'source_unavailable':
    case 'file_processing_failed':
      return 'source_gone';
    case 'ai_budget_exceeded':
    case 'budget_exceeded':
      return 'budget';
    case 'ai_timeout':
    case 'timeout':
      return 'timeout';
    default:
      return 'other';
  }
}

/**
 * One request per field at a time. A second press while the first is in
 * flight, or right after a lost connection, never sends again: it returns the
 * key of the run already there. The key stays the same for a retry of the very
 * same request, so the service sees one job (idempotency).
 */
export class FillGuard {
  private readonly active = new Map<string, string>();
  private readonly keys = new Map<string, { fingerprint: string; key: string }>();

  private readonly makeKey: (prefix: string) => string;

  constructor(makeKey: (prefix: string) => string) {
    this.makeKey = makeKey;
  }

  /** `true` when the caller may send; `false` when this field is already running. */
  begin(slot: string): boolean {
    if (this.active.has(slot)) return false;
    this.active.set(slot, slot);
    return true;
  }

  /**
   * The key to send for this request. The same one for a retry of the very same
   * content (same fingerprint); different content, say after the user changed
   * the text or the ticks before resending, gets a new key, so the service never
   * answers a new request with the old job.
   */
  keyFor(slot: string, fingerprint = ''): string {
    const known = this.keys.get(slot);
    if (known !== undefined && known.fingerprint === fingerprint) return known.key;
    const made = this.makeKey(`fill-${slot}`);
    this.keys.set(slot, { fingerprint, key: made });
    return made;
  }

  /** Finished (written or failed for good): the next press is a new request. */
  finish(slot: string): void {
    this.active.delete(slot);
    this.keys.delete(slot);
  }

  /** Not sent (no connection): free the field, keep the key for the retry. */
  release(slot: string): void {
    this.active.delete(slot);
  }

  isActive(slot: string): boolean {
    return this.active.has(slot);
  }
}

/**
 * What a probe of the estimate route says about the Mac. No error: the route
 * is there. The server's own "route not found" answer: an old Mac. A 404 for
 * the work (deleted meanwhile) proves nothing about the Mac, nor does no answer
 * at all (offline); any other API answer means the route exists.
 */
export function supportFromProbe(
  outcome: { ok: true } | { ok: false; status: number | null; message?: string | undefined },
): 'yes' | 'no' | 'unknown' {
  if (outcome.ok) return 'yes';
  if (outcome.status === null) return 'unknown';
  if (outcome.status === 404) return outcome.message === ROUTE_NOT_FOUND ? 'no' : 'unknown';
  return 'yes';
}

/** A request's content as one stable string: what an idempotency key is bound to. */
export function requestFingerprint(request: unknown): string {
  const norm = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(norm);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => [k, norm(v)]),
      );
    }
    return value;
  };
  return JSON.stringify(norm(request));
}

/** Tags as typed: separated by spaces, commas or #. */
export function parseTags(text: string): string[] {
  return text.split(/[\s,，、#]+/u).filter((x) => x !== '');
}

/**
 * Whether the work has a picture to pick a cover from. An article's pictures
 * are in its text, a picture work's in its media, and the platform's own
 * variant may list more: any of them counts; a video always has its frames.
 */
export function hasCoverSource(input: {
  workType: WorkType;
  variantImageCount: number;
  coverIsAsset: boolean;
  mediaImageCount: number;
  markdown: string;
}): boolean {
  if (input.workType === 'video') return true;
  if (input.variantImageCount > 0 || input.coverIsAsset || input.mediaImageCount > 0) return true;
  return /!\[[^\]]*\]\([^)\s]+/u.test(input.markdown) || /<img\s[^>]*src=/iu.test(input.markdown);
}

/**
 * One-click undo of a work-field write is safe only while that write is still
 * the work's current revision; after any later edit it would also undo that.
 */
export function canUndoWorkWrite(
  current: string | null,
  written: string | null | undefined,
): boolean {
  return current !== null && written !== null && written !== undefined && current === written;
}

export interface PlanPick {
  platform: Platform;
  field: PublishField;
  /** A text past the platform's limit: shorten it to this many characters; null: fill what is empty. */
  shorten: number | null;
}

export interface FillBatch {
  request: ExtractPublishDataRequest;
  /** The slots the batch covers (`platform:field`, `work:description`). */
  slots: string[];
}

/**
 * What the plan sheet sends. Empty fields go in one `only_empty` request; the
 * service never touches a text the user wrote there, so a title that is too
 * long is a request of its own (shorten, explicit, to the limit).
 */
export function buildPlanBatches(input: {
  picks: readonly PlanPick[];
  /** `shorten`: the description is over its limit, so it is cut to it (a request of its own). */
  workDescription?: { workRevision: string; shorten?: number | null | undefined } | undefined;
  provider: AiProvider;
  model?: string | undefined;
  language?: ExtractPublishDataRequest['language'];
  memoryMode?: WritingMemoryMode | undefined;
}): FillBatch[] {
  const common = {
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.memoryMode !== undefined ? { memoryMode: input.memoryMode } : {}),
  };
  const rawCommon = {
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
  const batches: FillBatch[] = [];
  const fills = input.picks.filter((p) => p.shorten === null);
  const targets = new Map<Platform, PublishField[]>();
  for (const pick of fills)
    targets.set(pick.platform, [...(targets.get(pick.platform) ?? []), pick.field]);
  const shortenDescription =
    input.workDescription?.shorten !== undefined && input.workDescription.shorten !== null
      ? input.workDescription
      : undefined;
  const fillDescription = shortenDescription === undefined ? input.workDescription : undefined;
  const request = buildFillAllRequest({
    targets: [...targets].map(([platform, fields]) => ({ platform, fields })),
    workDescription: fillDescription,
    ...common,
  });
  if (shortenDescription !== undefined) {
    batches.push({
      request: buildDescriptionRequest({
        platform: 'xiaohongshu',
        workRevision: shortenDescription.workRevision,
        hasText: true,
        shorten: shortenDescription.shorten ?? null,
        ...common,
      }),
      slots: ['work:description'],
    });
  }
  if (request !== null) {
    batches.push({
      request,
      slots: [
        ...(fillDescription !== undefined ? ['work:description'] : []),
        ...fills.map((p) => `${p.platform}:${p.field}`),
      ],
    });
  }
  for (const pick of input.picks) {
    if (pick.shorten === null) continue;
    batches.push({
      request: {
        platform: pick.platform,
        fields: [pick.field],
        instruction: 'shorten',
        explicit: true,
        target_chars: pick.shorten,
        ...rawCommon,
      },
      slots: [`${pick.platform}:${pick.field}`],
    });
  }
  return batches;
}

/** The slots a job covers, from the task the service recorded (for picking it up again). */
export function slotsFromTask(task: {
  platform: Platform;
  fields: readonly PublishField[];
  platforms?: readonly Platform[] | undefined;
  targets?: readonly { platform: Platform; fields: readonly PublishField[] }[] | undefined;
  work_fields?: readonly string[] | undefined;
}): string[] {
  const out: string[] = (task.work_fields ?? []).map((f) => `work:${f}`);
  if (task.targets !== undefined && task.targets.length > 0) {
    for (const t of task.targets) for (const f of t.fields) out.push(`${t.platform}:${f}`);
  } else {
    for (const p of task.platforms ?? [task.platform])
      for (const f of task.fields) out.push(`${p}:${f}`);
  }
  return out;
}

export interface SlotState {
  status: 'running' | 'done' | 'failed';
  result?: FieldRow;
  /** The job that wrote this slot: undo and 「用這句」 belong to it, not to the latest run. */
  jobId?: string;
  /** The platform's revision before this job's first write. */
  before?: number;
  /** The work's revision before this job's write (`work:` slots). */
  beforeWork?: string;
  /** Memory rules that remained unmet for this field (omitted when `memory_mode === 'off'`). */
  memoryUnmet?: readonly MemoryUnmet[];
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);

function resultOf(job: AiJobRecord): {
  fields: FieldRow[];
  workFields: FieldRow[];
  before: Partial<Record<Platform, number>>;
  beforeWork: string | undefined;
  memoryUnmet: MemoryUnmet[];
} {
  const json = job.result?.json;
  const fields: FieldRow[] = [];
  let workFields: FieldRow[] = [];
  let beforeWork: string | undefined;
  let memoryUnmet: MemoryUnmet[] = [];
  const before: Partial<Record<Platform, number>> = {};
  const memoryOff = job.task?.type === 'platform_extract' && job.task.memory_mode === 'off';
  if (typeof json === 'object' && json !== null) {
    const r = json as {
      platform?: Platform;
      before_revision?: number;
      fields?: FieldRow[];
      platforms?: { platform: Platform; before_revision: number }[];
      work_fields?: FieldRow[];
      before_work_revision?: string;
      memory_unmet?: MemoryUnmet[];
    };
    workFields = r.work_fields ?? [];
    beforeWork = r.before_work_revision;
    if (!memoryOff && Array.isArray(r.memory_unmet)) memoryUnmet = r.memory_unmet;
    for (const f of r.fields ?? []) fields.push(f);
    if (r.platform !== undefined && r.before_revision !== undefined)
      before[r.platform] = r.before_revision;
    for (const p of r.platforms ?? []) before[p.platform] = p.before_revision;
  }
  return { fields, workFields, before, beforeWork, memoryUnmet };
}

/**
 * What a job says about each slot it covers. A slot the job never mentions is
 * still waiting while the job lives, and once the job has ended it is settled
 * (failed, or unchanged when the job succeeded): never left spinning.
 */
export function slotStatesFromJob(
  job: AiJobRecord,
  names: readonly string[],
): {
  next: Record<string, SlotState>;
  done: number;
  finished: boolean;
  /** Stopped by the user: slots it never wrote go back to how they were (not shown as failed). */
  dropped: string[];
  before: Partial<Record<Platform, number>>;
  beforeWork: string | undefined;
} {
  const { fields, workFields, before, beforeWork, memoryUnmet } = resultOf(job);
  const dropped: string[] = [];
  const live = job.progress?.fields ?? [];
  const rows: readonly FieldRow[] = fields.length > 0 ? fields : live;
  const liveWork = (job.progress as { work_fields?: FieldRow[] } | null | undefined)?.work_fields;
  const workRows: readonly FieldRow[] = workFields.length > 0 ? workFields : (liveWork ?? []);
  const finished = TERMINAL.has(job.status);
  const next: Record<string, SlotState> = {};
  let done = 0;
  for (const name of names) {
    const [platform, field] = name.split(':') as [Platform | 'work', string];
    const row =
      platform === 'work'
        ? workRows.find((r) => r.field === field)
        : rows.find((r) => r.field === field && (r.platform ?? platform) === platform);
    if (row === undefined) {
      if (!finished) {
        next[name] = { status: 'running' };
        continue;
      }
      done += 1;
      if (job.status === 'cancelled') {
        dropped.push(name);
        continue;
      }
      next[name] =
        job.status === 'succeeded'
          ? { status: 'done', result: { field, status: 'unchanged', reason: 'same' } }
          : {
              status: 'failed',
              result: { field, status: 'failed', error_code: job.error_code ?? null },
            };
      continue;
    }
    if (row.status === 'pending' || row.status === 'running') {
      if (job.status === 'cancelled') {
        done += 1;
        dropped.push(name);
        continue;
      }
      next[name] = { status: 'running' };
      continue;
    }
    done += 1;
    const unmetField =
      field === 'title' || field === 'summary' || field === 'tags'
        ? field
        : field === 'description'
          ? 'summary'
          : null;
    const fieldUnmet =
      unmetField !== null && memoryUnmet.length > 0
        ? memoryUnmet.filter((u) => unmetMatchesField(u.content, unmetField))
        : [];
    next[name] = {
      status: row.status === 'failed' ? 'failed' : 'done',
      result: row,
      jobId: job.id,
      ...(platform !== 'work' && before[platform] !== undefined
        ? { before: before[platform] }
        : {}),
      ...(platform === 'work' && beforeWork !== undefined ? { beforeWork } : {}),
      ...(fieldUnmet.length > 0 ? { memoryUnmet: fieldUnmet } : {}),
    };
  }
  return { next, done, finished, dropped, before, beforeWork };
}

/**
 * Which AI bar sits under a publish-check row: the field's own, the work's description
 * (an image post's text on 小紅書), or none. A row that is already fine keeps a bar only
 * while there is something to undo there.
 */
export function fixBarFor(args: {
  id: string;
  level: string;
  hasWorkDescription: boolean;
  canCover: boolean;
  /** The field (or description) has an AI result still to undo. */
  ran: boolean;
  /** 【待補充】 left in the field: only the author can fill those, so the AI button stays away. */
  placeholders?: number | undefined;
}): 'title' | 'summary' | 'tags' | 'cover' | 'description' | null {
  const { id, level, ran } = args;
  if (args.placeholders !== undefined && args.placeholders > 0 && !ran) return null;
  if (id === 'body') {
    return args.hasWorkDescription && (level !== 'ok' || ran) ? 'description' : null;
  }
  if (id !== 'title' && id !== 'summary' && id !== 'tags' && id !== 'cover') return null;
  if (id === 'cover' && !args.canCover) return null;
  if (level === 'ok' && !ran) return null;
  return id;
}

/**
 * What a batch's idempotency key is made from. The service takes 8–200 printable ASCII
 * characters, so a batch of many slots (「AI 修好」 on all platforms) is named by a short
 * hash of them; one slot keeps its own name.
 */
export function batchKeyName(slots: readonly string[]): string {
  if (slots.length === 1) return slots[0] ?? '';
  let hash = 5381;
  for (const ch of slots.join('+')) hash = ((hash * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `${slots[0] ?? ''}+${String(slots.length - 1)}more-${hash.toString(36)}`;
}

// ---- the create page: drafting and rewriting the text itself (QC-274) ----

export type DocLength = 'short' | 'mid' | 'long';
/** About how many characters 短／中／長 ask for (a goal for the model, never a cut). */
export const DOC_LENGTH_CHARS: Readonly<Record<DocLength, number>> = {
  short: 300,
  mid: 800,
  long: 1500,
};

export type DocAction = 'continue' | 'polish' | 'shorten' | 'expand' | 'tone';

interface ModelPick {
  provider: AiProvider;
  model?: string | undefined;
}

/** 「用 AI 起草」: the service writes it, against the empty revision the user saw. */
export function buildDraftRequest(
  input: ModelPick & {
    baseRevision: string;
    brief: string;
    length: DocLength;
    memoryMode?: WritingMemoryMode | undefined;
  },
): RewriteRequest {
  const brief = input.brief.trim();
  return {
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    mode: 'draft',
    base_revision: input.baseRevision,
    target_chars: DOC_LENGTH_CHARS[input.length],
    ...(brief !== '' ? { instruction: brief } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
}

/**
 * Continue, polish, shorten, expand or change the tone of the text, or of the passage
 * selected (source mode). A collapsed or missing selection is the whole text.
 */
export function buildDocRequest(
  input: ModelPick & {
    action: DocAction | 'custom';
    selection?: { start: number; end: number } | null | undefined;
    tone?: string | undefined;
    instruction?: string | undefined;
    memoryMode?: WritingMemoryMode | undefined;
  },
): RewriteRequest {
  const sel = input.selection;
  const selected =
    input.action !== 'continue' && sel !== null && sel !== undefined && sel.end > sel.start;
  return {
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    mode: input.action,
    ...(input.action === 'continue' ? { target_chars: DOC_LENGTH_CHARS.short } : {}),
    ...(input.action === 'tone' && input.tone !== undefined ? { tone: input.tone } : {}),
    ...(input.instruction !== undefined && input.instruction.trim() !== ''
      ? { instruction: input.instruction.trim() }
      : {}),
    ...(selected ? { selection: { start: sel.start, end: sel.end } } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
}

/** Characters as Mac counts them (`countWords`), so every screen gives one number. */
export function writtenChars(text: string): number {
  return countWords(text);
}

/** The work's own title: optimized in place, one request with no platform fields. */
export function buildTitleRequest(
  input: ModelPick & {
    platform: Platform;
    workRevision: string;
    /** An empty or default (「未命名」) title is written fresh: no instruction, as 「AI 補齊」 sends. */
    hasText?: boolean;
    /** Shorten to this many characters (explicit, one press). */
    shorten?: number | null | undefined;
    language?: ExtractPublishDataRequest['language'];
    memoryMode?: WritingMemoryMode | undefined;
  },
): ExtractPublishDataRequest {
  return {
    platform: input.platform,
    targets: [],
    work_fields: ['title'],
    base_revision: input.workRevision,
    ...(input.shorten !== undefined && input.shorten !== null
      ? { instruction: 'shorten' as const, explicit: true, target_chars: input.shorten }
      : input.hasText === false
        ? {}
        : { instruction: 'optimize' as const, explicit: true }),
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.memoryMode !== undefined ? { memory_mode: input.memoryMode } : {}),
  };
}

/** One thing 「全部撤銷」 takes back: a platform's fields written by one job. */
export interface UndoAllChange {
  platform: Platform;
  jobId: string;
  fields: PublishField[];
}

/**
 * The platform fields an AI run wrote that are still there (not undone), grouped by platform and
 * job: what 「全部撤銷」 undoes. The work's own description is left to its own undo, which
 * restores the whole text and is only safe while nothing came after.
 */
export function undoAllChanges(
  slots: Readonly<Record<string, { status: string; jobId?: string; written?: boolean }>>,
  undone: Readonly<Record<string, true>>,
): UndoAllChange[] {
  const out = new Map<string, UndoAllChange>();
  for (const [key, slot] of Object.entries(slots)) {
    if (slot.written !== true || slot.status !== 'done' || slot.jobId === undefined) continue;
    if (undone[key] === true) continue;
    const [platform, field] = key.split(':');
    if (platform === undefined || field === undefined || platform === 'work') continue;
    const id = `${platform}:${slot.jobId}`;
    const entry = out.get(id) ?? { platform: platform as Platform, jobId: slot.jobId, fields: [] };
    entry.fields.push(field as PublishField);
    out.set(id, entry);
  }
  return [...out.values()];
}

/** What a description request was made from, noted at the moment it was sent and never updated. */
export interface DescriptionSent {
  text: string;
  revision: string;
  /** The job that request became (bound once, when it first shows). */
  jobId: string | null;
}

/**
 * Whether an AI's suggested description may be written: only while the description is still the
 * text, and the work still the revision, the job was sent with. `unknown`: nothing recorded for
 * this job (the work was reopened), so it cannot be told whether the text moved on.
 */
export function candidateCheck(
  sent: DescriptionSent | null,
  jobId: string,
  current: { text: string; revision: string | null; unsaved: boolean },
): 'ok' | 'stale' | 'unknown' {
  if (sent === null || sent.jobId !== jobId) return 'unknown';
  return !current.unsaved && sent.text === current.text && sent.revision === current.revision
    ? 'ok'
    : 'stale';
}

/** A failed write of a suggestion: the text moved on (409) is told apart from any other failure. */
export function adoptFailure(httpStatus: number | null): 'conflict' | 'failed' {
  return httpStatus === 409 ? 'conflict' : 'failed';
}

/** What an undo response says per field: back as before, kept because it was changed since, or not tried. */
export interface UndoSummary {
  undone: string[];
  kept: string[];
  conflicted: string[];
}

/** Slot keys (`platform:field`) by outcome of one `variants/undo` response. */
export function summarizeUndo(
  items: readonly {
    platform: string;
    fields: readonly { field: string; result: 'reverted' | 'kept_changed' | 'same' }[];
    error: string | null;
  }[],
  asked: readonly { platform: string; fields: readonly string[] }[],
): UndoSummary {
  const out: UndoSummary = { undone: [], kept: [], conflicted: [] };
  for (const want of asked) {
    const item = items.find((i) => i.platform === want.platform);
    for (const field of want.fields) {
      const key = `${want.platform}:${field}`;
      const result = item?.fields.find((f) => f.field === field)?.result;
      if (item === undefined || item.error !== null) out.conflicted.push(key);
      else if (result === 'kept_changed') out.kept.push(key);
      else out.undone.push(key);
    }
  }
  return out;
}

/**
 * Plan rows that start unticked: the shared description when it has text and is over its limit.
 * Shortening it rewrites the original for every platform, so the author ticks it; an empty one
 * is written as usual.
 */
export function defaultUnpicked(descriptionOver: number): string[] {
  return descriptionOver > 0 ? ['xiaohongshu:description'] : [];
}
