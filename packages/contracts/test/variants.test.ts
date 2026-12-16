import { describe, expect, it } from 'vitest';
import {
  charCount,
  checkVariantLimits,
  imagesLimit,
  ListWorksQuerySchema,
  PatchVariantRequestSchema,
  PatchWorkRequestSchema,
  PLATFORM_LIMITS,
  PLATFORM_RULES,
  PlatformSchema,
  ruleMax,
  ruleViolation,
} from '../src/index.js';

const empty = { title: '', body: '', image_asset_ids: [], tags: [] };

describe('platform limits', () => {
  it('has reference limits for every platform', () => {
    expect(Object.keys(PLATFORM_LIMITS).sort()).toEqual([...PlatformSchema.options].sort());
    expect(PLATFORM_LIMITS.wechat_mp.bodyFormat).toBe('markdown');
    expect(PLATFORM_LIMITS.xiaohongshu.bodyFormat).toBe('plain');
  });

  it('are made from the one set of rules, unchanged by QC-266', () => {
    const numbers = PlatformSchema.options.map((p) => {
      const l = PLATFORM_LIMITS[p];
      return [p, l.titleMaxChars, l.bodyMaxChars, l.summaryMaxChars, l.imagesMax, l.tagsMax];
    });
    expect(numbers).toEqual([
      ['xiaohongshu', 20, 1000, null, 18, 10],
      ['wechat_mp', 64, 20000, 120, null, null],
      ['douyin', 30, 1000, 1000, 35, 5],
      ['wechat_channels', 16, 1000, 1000, 9, null],
    ]);
    for (const p of PlatformSchema.options) {
      for (const field of ['title', 'summary', 'tags'] as const) {
        const rule = PLATFORM_RULES[p][field];
        if (rule === null) continue;
        expect(rule.target[0]).toBeLessThanOrEqual(rule.target[1]);
        expect(rule.target[1]).toBeLessThanOrEqual(rule.max ?? Infinity);
      }
    }
  });

  it('names what breaks a rule with the numbers, and a lower limit asked for', () => {
    expect(ruleViolation('wechat_channels', 'title', '字'.repeat(16))).toBeNull();
    expect(ruleViolation('wechat_channels', 'title', '🍁'.repeat(17))).toEqual({
      kind: 'too_long',
      limit: 16,
      actual: 17,
    });
    expect(ruleViolation('douyin', 'tags', ['a', 'b', 'c', 'd', 'e', 'f'])).toEqual({
      kind: 'too_many',
      limit: 5,
      actual: 6,
    });
    expect(ruleViolation('wechat_mp', 'tags', [])?.kind).toBe('empty');
    expect(ruleViolation('douyin', 'summary', '字'.repeat(9), { maxChars: 8 })).toMatchObject({
      limit: 8,
    });
  });

  it('holds what the AI writes to the strictest source for the kind of work', () => {
    const title = '字'.repeat(21);
    expect(ruleViolation('douyin', 'title', title, { workType: 'video' })).toBeNull();
    expect(ruleViolation('douyin', 'title', title, { workType: 'image' })?.limit).toBe(20);
    expect(ruleMax('wechat_mp', 'title', { workType: 'article' })).toBe(32);
    // What the user types is warned about at the wider limit, as before.
    expect(PLATFORM_LIMITS.wechat_mp.titleMaxChars).toBe(64);
    expect(PLATFORM_LIMITS.douyin.titleMaxChars).toBe(30);
  });

  it('knows the least length and the characters of a 視頻號 short title', () => {
    expect(ruleViolation('wechat_channels', 'title', '傳檔案')).toEqual({
      kind: 'too_short',
      limit: 6,
      actual: 3,
    });
    expect(ruleViolation('wechat_channels', 'title', '「快傳」怎麼用？10%')).toBeNull();
    expect(ruleViolation('wechat_channels', 'title', '手機互傳，真快！')).toMatchObject({
      kind: 'characters',
      characters: '，！',
    });
  });

  it('counts code points, so CJK and emoji count as one', () => {
    expect(charCount('京都')).toBe(2);
    expect(charCount('🍁a')).toBe(2);
  });

  it('warns only above the limit, and skips null limits', () => {
    const t = PLATFORM_LIMITS.xiaohongshu.titleMaxChars ?? 0;
    expect(checkVariantLimits('xiaohongshu', { ...empty, title: 'a'.repeat(t) })).toEqual([]);
    expect(
      checkVariantLimits('xiaohongshu', { ...empty, title: 'a'.repeat(t + 1) }).map((w) => w.code),
    ).toEqual(['title_too_long']);
    const many = Array.from({ length: 500 }, (_, i) => String(i));
    expect(
      checkVariantLimits('wechat_mp', { ...empty, image_asset_ids: many, tags: many }),
    ).toEqual([]);
  });

  it('accepts custom limits', () => {
    const limits = { ...PLATFORM_LIMITS, douyin: { ...PLATFORM_LIMITS.douyin, tagsMax: 1 } };
    expect(checkVariantLimits('douyin', { ...empty, tags: ['a', 'b'] }, limits)[0]).toMatchObject({
      code: 'too_many_tags',
      limit: 1,
      actual: 2,
    });
  });

  it('requires at least one field to patch', () => {
    expect(PatchVariantRequestSchema.safeParse({ base_revision: 1 }).success).toBe(false);
    expect(
      PatchVariantRequestSchema.safeParse({ base_revision: 1, cover_asset_id: null }).success,
    ).toBe(true);
  });
});

describe('image posts and video works (QC-045/046)', () => {
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

  it('warns past 20 images for a 公眾號 image post, but not for an article', () => {
    expect(PLATFORM_LIMITS.wechat_mp.imagePostImagesMax).toBe(20);
    expect(imagesLimit('wechat_mp', 'image')).toBe(20);
    expect(imagesLimit('wechat_mp', 'article')).toBeNull();
    expect(imagesLimit('xiaohongshu', 'image')).toBe(18);
    const v = { ...empty, image_asset_ids: ids(21) };
    expect(checkVariantLimits('wechat_mp', v, PLATFORM_LIMITS, 'image')).toEqual([
      expect.objectContaining({ code: 'too_many_images', limit: 20, actual: 21 }),
    ]);
    expect(checkVariantLimits('wechat_mp', v)).toEqual([]);
    expect(
      checkVariantLimits(
        'wechat_mp',
        { ...empty, image_asset_ids: ids(20) },
        PLATFORM_LIMITS,
        'image',
      ),
    ).toEqual([]);
  });

  it('takes images, cover and inherit on a variant patch, one name at a time', () => {
    const [a] = ids(1);
    expect(PatchVariantRequestSchema.parse({ inherit: true })).toEqual({ inherit: true });
    expect(PatchVariantRequestSchema.parse({ cover: { time_seconds: 3 } }).cover).toEqual({
      time_seconds: 3,
    });
    expect(() =>
      PatchVariantRequestSchema.parse({ cover: { asset_id: a, time_seconds: 1 } }),
    ).toThrow();
    expect(() => PatchVariantRequestSchema.parse({ images: [a], image_asset_ids: [a] })).toThrow();
    expect(() => PatchVariantRequestSchema.parse({ cover: null, cover_asset_id: null })).toThrow();
  });

  it('accepts the typed work fields on a work patch and the ids query', () => {
    const [a, b] = ids(2);
    expect(
      PatchWorkRequestSchema.parse({ images: [a, b], cover: { asset_id: a }, description: 'x' }),
    ).toMatchObject({ images: [a, b] });
    expect(() => PatchWorkRequestSchema.parse({ images: [a, a] })).toThrow();
    expect(() => PatchWorkRequestSchema.parse({ markdown: 'x', description: 'y' })).toThrow();
    expect(() => PatchWorkRequestSchema.parse({ ai_job_id: a })).toThrow();
    expect(PatchWorkRequestSchema.parse({ video_asset_id: null })).toEqual({
      video_asset_id: null,
    });
    expect(
      ListWorksQuerySchema.parse({ ids: ` ${String(a)}, ${String(b)},${String(a)} ` }).ids,
    ).toEqual([a, b]);
    expect(() => ListWorksQuerySchema.parse({ ids: 'not-an-id' })).toThrow();
    expect(() => ListWorksQuerySchema.parse({ ids: ids(201).join(',') })).toThrow();
  });
});
