import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BotCardSchema,
  BotPageSchema,
  BotRetryRequestSchema,
  BotStreamEventSchema,
  BotTaskSchema,
  IdSchema,
  MemoryUseSchema,
  TimestampSchema,
  WorkTypeSchema,
} from '../src/index.js';
import { botReplies, botStream } from '../fixtures/bot.js';

/** Word for word what iPhone 0.2.0 (26) reads the history with. Never change it. */
const BotEngineSchema26 = z.enum(['loopx', 'local']);
const BotPageSchema26 = z.object({
  items: z.array(
    z.object({
      confirmation: z
        .strictObject({
          id: IdSchema,
          kind: z.enum(['reminder', 'memory']),
          summary: z.string(),
          expires_at: TimestampSchema,
        })
        .optional(),
      results: z
        .array(z.strictObject({ id: IdSchema, title: z.string(), type: WorkTypeSchema }))
        .optional(),
      memory_used: z.array(MemoryUseSchema).optional(),
      reminder_scheduled: z.boolean().optional(),
      origin: z.enum(['user', 'proactive_reminder']).optional(),
      id: IdSchema,
      seq: z.number().int().positive(),
      text: z.string(),
      reply: z.string(),
      status: z.enum(['queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled']),
      work_id: IdSchema.nullable(),
      work_title: z.string().nullable(),
      steps: z.array(
        z.object({
          label: z.string(),
          status: z.enum(['running', 'waiting', 'succeeded', 'failed', 'cancelled']),
          detail: z.string(),
        }),
      ),
      created_at: TimestampSchema,
      updated_at: TimestampSchema,
      next_run_at: TimestampSchema.nullable(),
      engine: BotEngineSchema26,
      text_recalled_at: TimestampSchema.nullable().optional(),
      reply_deleted_at: TimestampSchema.nullable().optional(),
    }),
  ),
  has_more: z.boolean(),
  engine: BotEngineSchema26,
});

const tasks = Object.values(botReplies);
const page = {
  items: tasks,
  has_more: false,
  engine: 'local',
  suggestions: [{ text: '哪些还没发', reason: '2 件已就绪' }],
};

describe('bot replies (QC-285)', () => {
  it('reads every sample whole, with nothing dropped', () => {
    for (const [name, task] of Object.entries(botReplies)) {
      expect(BotTaskSchema.parse(task), name).toEqual(task);
      if (name === 'unknownCard') continue;
      expect(
        (task.cards ?? []).map((c) => c.kind),
        name,
      ).not.toContain('unknown');
    }
  });

  it('has a sample of every card', () => {
    const kinds = new Set(tasks.flatMap((t) => (t.cards ?? []).map((c) => c.kind)));
    expect([...kinds].sort()).toEqual(
      BotCardSchema.unwrap()
        .options.map((o) => o.shape.kind.value)
        .sort(),
    );
  });

  it('is still read by the installed phone, text and old cards included', () => {
    const read = BotPageSchema26.parse(JSON.parse(JSON.stringify(page)));
    expect(read.items.map((t) => t.reply)).toEqual(tasks.map((t) => t.reply));
    expect(read.items.find((t) => t.id === botReplies.works.id)?.results).toHaveLength(2);
    expect(read.items.find((t) => t.id === botReplies.confirmMemory.id)?.confirmation?.kind).toBe(
      'memory',
    );
  });

  it('keeps the rest of a page when one card, code or kind of change is newer than the app', () => {
    const newer = {
      ...botReplies.done,
      error: { code: 'from_the_future' },
      cards: [
        { kind: 'from_the_future', x: 1 },
        { ...botReplies.works.cards?.[0], show: 'from_the_future' },
        {
          kind: 'done',
          work: null,
          steps: [
            {
              id: botReplies.done.id,
              what: 'from_the_future',
              label: 'x',
              note: null,
              platform: null,
              state: 'done',
              can_undo: false,
              can_retry: false,
              from_revision: null,
              to_revision: null,
            },
          ],
        },
      ],
    };
    const read = BotPageSchema.parse({ ...page, items: [newer, botReplies.groups] });
    expect(read.items[0]?.error).toEqual({ code: 'unknown' });
    expect(read.items[0]?.cards).toMatchObject([
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'done', steps: [{ what: 'other', label: 'x' }] },
    ]);
    expect(read.items[1]).toEqual(botReplies.groups);
  });

  it('links only to web pages', () => {
    const card = botReplies.sources.cards?.[0];
    if (card?.kind !== 'sources') throw new Error('no sources');
    const items = [{ ...card.items[0], url: 'javascript:alert(1)' }];
    expect(BotCardSchema.parse({ ...card, items })).toEqual({ kind: 'unknown' });
  });

  it('reads the stream, and a retry needs the attempt on screen', () => {
    for (const event of botStream) expect(BotStreamEventSchema.parse(event)).toEqual(event);
    expect(BotRetryRequestSchema.parse({ attempt: 1 })).toEqual({
      attempt: 1,
      mode: 'retry',
      use_latest: false,
    });
    expect(BotRetryRequestSchema.safeParse({}).success).toBe(false);
  });
});
