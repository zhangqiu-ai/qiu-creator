import {
  charCount,
  isUntitled,
  placeholderCount,
  WORK_TEXT_RULES,
  type Platform,
  type PublishField,
  type VariantFieldMarks,
  type WorkTextField,
} from '@qiu-creator/contracts';
import type { FillAsk, FillTarget } from './extract-session.js';
import { fieldsShown, limitOf, markOf, sizeOf, type PublishValues } from './publish-model.js';

/**
 * AI 補齊 (QC-268, PT-20261216-001): what each field of a platform needs, what the list ticks at
 * first, and the requests the ticked ones make. Pure; Fill.tsx renders it.
 */

export interface FillRow {
  platform: Platform;
  field: PublishField;
  /** Nothing in it, or past the platform's limit; null when it is fine as it is. */
  need: 'empty' | 'over' | null;
  /** The person (or their agent) set it: never ticked for them. */
  mine: boolean;
  count: number;
  limit: number | null;
  /** The work's own title or description, shared by the platforms; null for a platform's field. */
  own: WorkTextField | null;
  /** A cover with no picture to choose from: only the person can give one. */
  stuck: boolean;
  /** 【待補充】 left in it: only the person knows what goes there, so AI is not offered first. */
  gaps: boolean;
}

/** A work's own title is apart from any platform's; its description is 小紅書's (a 貼圖's). */
export const rowKey = (r: {
  platform: Platform;
  field: PublishField;
  own?: WorkTextField | null;
}): string => (r.own === 'title' ? 'work/title' : `${r.platform}/${r.field}`);

/** 創作 (QC-268): the work's own fields, and a video's cover, which is picked rather than written. */
export function ownRows(v: {
  title: string;
  /** A new work's 未命名 is no title. */
  untitled: boolean;
  /** Absent in an article: its text is not a field. */
  description?: string;
  cover?: { set: boolean; pickable: boolean };
}): FillRow[] {
  const row = (
    field: PublishField,
    own: WorkTextField | null,
    rest: Partial<FillRow>,
  ): FillRow => ({
    platform: 'xiaohongshu',
    field,
    need: null,
    mine: false,
    count: 0,
    limit: null,
    own,
    stuck: false,
    gaps: false,
    ...rest,
  });
  const text = (own: WorkTextField, value: string, empty: boolean): FillRow => {
    const count = empty ? 0 : charCount(value);
    const limit = WORK_TEXT_RULES[own].max;
    return row(own === 'title' ? 'title' : 'summary', own, {
      count,
      limit,
      need: count === 0 ? 'empty' : limit !== null && count > limit ? 'over' : null,
      gaps: placeholderCount(value) > 0,
    });
  };
  return [
    text('title', v.title, v.untitled),
    ...(v.description === undefined
      ? []
      : [text('description', v.description, v.description.trim() === '')]),
    ...(v.cover === undefined
      ? []
      : [
          row('cover', null, {
            count: v.cover.set ? 1 : 0,
            need: v.cover.set ? null : ('empty' as const),
            stuck: !v.cover.set && !v.cover.pickable,
          }),
        ]),
  ];
}

export function fillRows(
  platform: Platform,
  v: PublishValues,
  marks: VariantFieldMarks,
  hasPictures: boolean,
): FillRow[] {
  return fieldsShown(platform, v).map((field) => {
    // A work nobody named passes 未命名 on: no title here either.
    const count = field === 'title' && isUntitled(v.title) ? 0 : sizeOf(field, v);
    const limit = limitOf(platform, field, v);
    const own =
      field === 'summary' && v.description !== undefined ? ('description' as const) : null;
    const mark = own !== null ? null : markOf(marks, field);
    const need = count === 0 ? 'empty' : limit !== null && count > limit ? 'over' : null;
    return {
      platform,
      field,
      need,
      mine: mark === 'user' || mark === 'agent',
      count,
      limit,
      own,
      stuck: field === 'cover' && need === 'empty' && !hasPictures,
      gaps:
        (field === 'title' && placeholderCount(v.title) > 0) ||
        (field === 'summary' && placeholderCount(v.description ?? v.summary ?? '') > 0),
    };
  });
}

/** Shortening it changes the person's own text, and every platform with it: only when they ask. */
export const cutsShared = (r: FillRow): boolean => r.own !== null && r.need === 'over';

/** What the person chose for a row, else what it starts as. */
export function isPicked(r: FillRow, picks: ReadonlyMap<string, boolean>): boolean {
  if (r.need === null || r.stuck) return false;
  return picks.get(rowKey(r)) ?? (!r.mine && !r.gaps && !cutsShared(r));
}

/** How a work without anything to write from is filled, once the person chose. */
export type FillFrom = 'video' | 'title' | null;

function targetsOf(rows: readonly FillRow[]): FillTarget[] {
  const out = new Map<Platform, PublishField[]>();
  for (const r of rows) {
    if (r.own !== null) continue;
    out.set(r.platform, [...(out.get(r.platform) ?? []), r.field]);
  }
  return [...out].map(([platform, fields]) => ({ platform, fields }));
}

/**
 * The requests for the chosen rows: one for every empty field nobody set, then one per kind of
 * field for what the service takes only one at a time (writing a field the person had emptied,
 * shortening). An upload is asked for once, by the first that writes.
 */
export function asksFor(rows: readonly FillRow[], base: string | null, from: FillFrom): FillAsk[] {
  const byField = (list: readonly FillRow[]): FillRow[][] => {
    const kinds = new Map<string, FillRow[]>();
    for (const r of list) {
      const kind = r.own ?? r.field;
      kinds.set(kind, [...(kinds.get(kind) ?? []), r]);
    }
    return [...kinds.values()];
  };
  const empty = rows.filter((r) => r.need === 'empty');
  const groups: [FillRow[], Partial<FillAsk>][] = [
    [empty.filter((r) => !r.mine), {}],
    ...byField(empty.filter((r) => r.mine)).map((list): [FillRow[], Partial<FillAsk>] => [
      list,
      { explicit: true },
    ]),
    ...byField(rows.filter((r) => r.need === 'over')).map((list): [FillRow[], Partial<FillAsk>] => [
      list,
      { instruction: 'shorten' },
    ]),
  ];
  let upload = from === 'video';
  return groups.flatMap(([list, how]): FillAsk[] => {
    const own = list.flatMap((r) => r.own ?? []);
    const text = own.length > 0 && base !== null;
    const targets = targetsOf(list);
    if (targets.length === 0 && !text) return [];
    const writes = how.instruction === undefined;
    const first = writes && upload;
    if (first) upload = false;
    return [
      {
        ...how,
        targets,
        ...(text ? { own: { base, fields: own } } : {}),
        ...(first ? { analyzeVideo: true } : {}),
        ...(writes && from === 'title' ? { titleOnly: true } : {}),
      },
    ];
  });
}

/** What a field's own AI buttons can ask for. */
export type FieldHow = 'main' | 'optimize' | 'shorter' | 'another';

/**
 * One field's button: the person pressed it beside the field, so it may replace what they wrote.
 * `main` is what the button says: fill, shorten to the limit, or improve.
 */
export function askForField(row: FillRow, how: FieldHow, base: string | null): FillAsk {
  const target: Pick<FillAsk, 'targets' | 'own'> =
    row.own !== null
      ? { targets: [], ...(base === null ? {} : { own: { base, fields: [row.own] } }) }
      : { targets: [{ platform: row.platform, fields: [row.field] }] };
  if (how === 'shorter') return { ...target, instruction: 'shorten' };
  if (how === 'another') return { ...target, another: true };
  if (how === 'optimize') return { ...target, instruction: 'optimize' };
  if (row.need === 'over')
    return {
      ...target,
      instruction: 'shorten',
      ...(row.limit === null || row.field === 'tags' ? {} : { targetChars: row.limit }),
    };
  return row.need === 'empty'
    ? { ...target, explicit: true }
    : { ...target, instruction: 'optimize' };
}
