import { publishChecklist, type Platform, type WorkType } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { checkLeft, checkRows } from '../src/renderer/publish/check-model.js';
import type { PublishValues } from '../src/renderer/publish/publish-model.js';

/** QC-268: 發布檢查's rows in the side panel, from the checklist the service also uses. */

const values = (over: Partial<PublishValues> = {}): PublishValues => ({
  title: '阳台番茄',
  summary: null,
  tags: [],
  cover: null,
  shown: null,
  coverUrl: null,
  ...over,
});
const rows = (
  platform: Platform,
  workType: WorkType,
  v: PublishValues,
  more: { body?: string; images?: string[]; accounts?: { id: string; name: string }[] } = {},
) =>
  checkRows(
    publishChecklist(
      platform,
      {
        title: v.title,
        summary: v.summary,
        tags: [...v.tags],
        cover: v.shown,
        body: more.body ?? '',
        images: more.images ?? [],
      },
      { workType, accounts: platform === 'wechat_mp' ? (more.accounts ?? []) : null },
    ),
    v,
    workType,
  );

describe('checkRows', () => {
  it('lists the fields in the order of 適配, then the text', () => {
    expect(rows('douyin', 'article', values(), { body: '正文' }).map((r) => r.id)).toEqual([
      'title',
      'summary',
      'tags',
      'cover',
      'body',
    ]);
  });

  it('has no text for a video, also when it is empty', () => {
    const r = rows('wechat_channels', 'video', values());
    expect(r.map((x) => x.id)).toEqual(['title', 'summary', 'tags', 'cover']);
    expect(checkLeft(r)).toEqual({ left: 3, blocking: 0, account: false });
  });

  it('checks the description of a 貼圖 on 小紅書 once, as its 描述', () => {
    const empty = rows('xiaohongshu', 'image', values({ description: '' }));
    expect(empty.map((x) => x.id)).toEqual(['title', 'summary', 'tags', 'cover']);
    expect(empty.find((x) => x.id === 'summary')?.level).toBe('suggestion');
    const filled = rows('xiaohongshu', 'image', values({ description: '红了。' }), {
      body: '红了。',
    });
    expect(filled.find((x) => x.id === 'summary')?.level).toBe('ok');
  });

  it('counts what stops 草稿箱, and the missing account', () => {
    const v = values({ shown: { asset_id: 'a' }, tags: ['番茄'], summary: '短。' });
    const only = checkLeft(rows('wechat_mp', 'article', v, { body: '正文' }));
    expect(only).toEqual({ left: 1, blocking: 1, account: true });
    const ready = checkLeft(
      rows('wechat_mp', 'article', v, { body: '正文', accounts: [{ id: 'x', name: '阳台' }] }),
    );
    expect(ready).toEqual({ left: 0, blocking: 0, account: false });
  });
});
