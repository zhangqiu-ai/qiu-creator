import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  platformCompletion,
  publishChecklist,
  PublishChecklistSchema,
  PlatformSchema,
} from '../src/index.js';

/**
 * The checklist as installed phones know it (TestFlight build 18), written out:
 * its ids, levels and codes are closed there, so a value not in these lists
 * costs them the whole checklist. Do not extend it with the current schema.
 */
const InstalledItemSchema = z.object({
  id: z.enum(['title', 'summary', 'cover', 'tags', 'body', 'images', 'account']),
  field: z.enum(['title', 'summary', 'cover', 'tags', 'body', 'images']).nullable(),
  level: z.enum(['ok', 'suggestion', 'unverified', 'blocking']),
  code: z.enum([
    'filled',
    'missing',
    'too_long',
    'too_many',
    'cover_not_image',
    'no_account',
    'account_ready',
  ]),
  limit: z.number().int().nonnegative().nullable(),
  actual: z.number().int().nonnegative().nullable(),
  name: z.string().nullable(),
  blocks: z.array(z.enum(['wechat_draft'])),
});
const InstalledChecklistSchema = PublishChecklistSchema.extend({
  items: z.array(InstalledItemSchema),
});

describe('gaps left for the author in the publish checklist', () => {
  it('read as a missing blocking field on phones that do not know `placeholders`', () => {
    for (const platform of PlatformSchema.options) {
      const list = publishChecklist(
        platform,
        {
          title: '番茄【待補充：幾棵】',
          summary: '【待补充：收成】',
          tags: [],
          cover: null,
          body: '種在【待補充：哪裡】，【待補充：品種】。',
          images: [],
        },
        { workType: 'article', accounts: [] },
      );
      const sent: unknown = JSON.parse(JSON.stringify(PublishChecklistSchema.parse(list)));
      const read = InstalledChecklistSchema.parse(sent);
      const body = read.items.find((i) => i.id === 'body');
      expect(body).toMatchObject({ field: 'body', level: 'blocking', code: 'missing' });
      expect(body).not.toHaveProperty('placeholders');
      expect(list.items.find((i) => i.id === 'body')?.placeholders).toBe(2);
    }
  });
});

describe('a title nobody has written yet', () => {
  const check = (title: string) =>
    PlatformSchema.options.map((platform) =>
      InstalledChecklistSchema.parse(
        publishChecklist(
          platform,
          { title, summary: '', tags: [], cover: null, body: '文', images: [] },
          { workType: 'article', accounts: [] },
        ),
      ).items.find((i) => i.id === 'title'),
    );
  const left = (title: string) =>
    platformCompletion('douyin', { title, summary: '', tags: [], hasCover: false }).missing;

  it.each(['未命名', ' 未命名作品 ', '未命名文章', 'Untitled', 'Untitled Article'])(
    'is missing: %s',
    (title) => {
      for (const item of check(title)) {
        expect(item).toMatchObject({ level: 'suggestion', code: 'missing' });
      }
      expect(left(title)).toContain('title');
    },
  );

  it.each(['未命名的小河', '給未命名文章取標題', 'Untitled goose'])('is there: %s', (title) => {
    for (const item of check(title)) expect(item).toMatchObject({ level: 'ok', code: 'filled' });
    expect(left(title)).not.toContain('title');
  });
});
