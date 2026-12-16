import type {
  AiProvider,
  ExtractPublishDataRequest,
  Platform,
  PublishField,
  WorkType,
} from '@qiu-creator/contracts';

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
  const empty = field === 'tags' ? (value.tags ?? []).length === 0 : count(value.text) === 0;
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

/** The request that writes the work's own description (image works; 小紅書 posts it), shared by every platform. */
export function buildDescriptionRequest(input: {
  platform: Platform;
  workRevision: string;
  hasText: boolean;
  provider: AiProvider;
  model?: string | undefined;
  language?: ExtractPublishDataRequest['language'];
}): ExtractPublishDataRequest {
  return {
    platform: input.platform,
    targets: [],
    work_fields: ['description'],
    base_revision: input.workRevision,
    ...(input.hasText ? { instruction: 'optimize' as const, explicit: true } : {}),
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
  };
}

/** The request for 「AI 補齊」 over several platforms: only what is missing, nothing the user wrote. */
export function buildFillAllRequest(input: {
  targets: readonly { platform: Platform; fields: readonly PublishField[] }[];
  /** The work's own description too (image works), with the work revision the user saw. */
  workDescription?: { workRevision: string } | undefined;
  provider: AiProvider;
  model?: string | undefined;
  language?: ExtractPublishDataRequest['language'];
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
  };
}

export type OutcomeKey =
  | 'written'
  | 'written_over_target'
  | 'unchanged_same'
  | 'unchanged_no_image'
  | 'skipped_user_edited'
  | 'skipped_source_changed'
  | 'over_limit'
  | 'wrong_language'
  | 'truncated'
  | 'rate_limited'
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
  over_target?: boolean | undefined;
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
      return result.over_target === true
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
    case 'ai_not_configured':
      return 'no_key';
    case 'ai_consent_required':
      return 'consent';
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
  private readonly keys = new Map<string, string>();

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

  /** The key to send for this field; the same one until the run finishes for good. */
  keyFor(slot: string): string {
    const known = this.keys.get(slot);
    if (known !== undefined) return known;
    const made = this.makeKey(`fill-${slot}`);
    this.keys.set(slot, made);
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
