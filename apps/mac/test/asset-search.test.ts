import type { AssetListItem } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import {
  activeFilters,
  aiFilterOf,
  aiValue,
  filterQuery,
  matchedFields,
  NO_FILTERS,
  rangeStart,
  snippetParts,
} from '../src/renderer/asset-search.js';

/** QC-142 素材庫搜尋: what the filter chips ask for, and how a hit's reason reads. */

describe('篩選膠囊 (QC-142)', () => {
  const now = new Date(2026, 10, 29, 15, 40); // 2026-11-29, local time

  it('counts back whole local days', () => {
    expect(rangeStart('today', now)).toBe('2026-11-29');
    expect(rangeStart('7d', now)).toBe('2026-11-23');
    expect(rangeStart('30d', now)).toBe('2026-10-31');
    expect(rangeStart('year', now)).toBe('2026-01-01');
  });

  it('asks only for what is on; the sort only with a search', () => {
    expect(filterQuery(NO_FILTERS, false, now)).toEqual({});
    expect(filterQuery(NO_FILTERS, true, now)).toEqual({ sort: 'relevance' });
    expect(
      filterQuery(
        {
          ai: { kind: 'all' },
          has: { ocr: true, note: false, tags: true },
          time: '7d',
          basis: 'taken',
          referenced: 'true',
          sort: 'newest',
        },
        true,
        now,
      ),
    ).toEqual({
      ai_generated: 'true',
      has_ocr: 'true',
      has_tags: 'true',
      referenced: 'true',
      taken_from: '2026-11-23',
      sort: 'newest',
    });
    expect(filterQuery({ ...NO_FILTERS, time: 'today' }, false, now)).toEqual({
      created_from: '2026-11-29',
    });
    expect(activeFilters({ ...NO_FILTERS, ai: { kind: 'all' }, time: '30d', sort: 'newest' })).toBe(
      2,
    );
    expect(activeFilters({ ...NO_FILTERS, has: { ocr: true, note: true, tags: false } })).toBe(2);
  });

  it('asks for one AI model, use or platform, and reads the menu value back', () => {
    const one = (ai: Parameters<typeof aiValue>[0]) =>
      filterQuery({ ...NO_FILTERS, ai }, false, now);
    expect(one({ kind: 'model', value: 'gpt-image-2' })).toEqual({ ai_model: 'gpt-image-2' });
    expect(one({ kind: 'purpose', value: 'cover' })).toEqual({ ai_purpose: 'cover' });
    expect(one({ kind: 'platform', value: 'wechat_mp' })).toEqual({ ai_platform: 'wechat_mp' });
    const platforms = ['xiaohongshu', 'wechat_mp'] as const;
    for (const ai of [
      { kind: 'any' },
      { kind: 'all' },
      { kind: 'model', value: 'a:b' },
      { kind: 'purpose', value: 'image' },
      { kind: 'platform', value: 'wechat_mp' },
    ] as const)
      expect(aiFilterOf(aiValue(ai), platforms)).toEqual(ai);
    expect(aiFilterOf('platform:douyin', platforms)).toEqual({ kind: 'any' });
  });
});

describe('命中原因 (QC-142)', () => {
  it('cuts a snippet at its highlights, in order, inside it', () => {
    expect(
      snippetParts({
        snippet: '周末咖啡市集，咖啡',
        highlights: [
          { start: 7, end: 9 },
          { start: 2, end: 4 },
        ],
      }),
    ).toEqual([
      { text: '周末', hit: false },
      { text: '咖啡', hit: true },
      { text: '市集，', hit: false },
      { text: '咖啡', hit: true },
    ]);
    // Overlapping or out-of-range highlights never repeat or overrun the text.
    expect(
      snippetParts({
        snippet: 'abc',
        highlights: [
          { start: 0, end: 2 },
          { start: 1, end: 9 },
          { start: 5, end: 6 },
        ],
      }),
    ).toEqual([
      { text: 'ab', hit: true },
      { text: 'c', hit: true },
    ]);
  });

  it('lists the fields the results matched in, most common first', () => {
    const item = (fields: string[]) =>
      ({
        matches: fields.map((field) => ({ field, snippet: 'x', highlights: [] })),
      }) as unknown as AssetListItem;
    expect(matchedFields([item(['tags', 'ocr']), item(['ocr']), item(['ocr', 'ocr'])])).toEqual([
      'ocr',
      'tags',
    ]);
    expect(matchedFields([item([])])).toEqual([]);
  });
});
