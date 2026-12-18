import { describe, expect, it } from 'vitest';
import {
  AiTaskSchema,
  ConversationCommandSchema,
  ConversationMessageSchema,
  ConversationQuerySchema,
  ConversationStreamEventSchema,
  ConversationTargetSchema,
  SendConversationMessageRequestSchema,
} from '../src/index.js';

const ID = '0f6e2c1a-3b4d-4e5f-8a9b-0c1d2e3f4a5b';
const base = { base_revision: ID, idempotency_key: 'conversation-k1' };

describe('conversation contracts (QC-208)', () => {
  it('takes body targets (full, range, paragraph) and variant fields', () => {
    expect(ConversationTargetSchema.parse({ kind: 'body', scope: 'full' })).toEqual({
      kind: 'body',
      scope: 'full',
    });
    expect(
      ConversationTargetSchema.parse({
        kind: 'body',
        scope: 'paragraph',
        range: { start: 0, end: 12 },
        label: '開場',
      }).kind,
    ).toBe('body');
    expect(
      ConversationTargetSchema.safeParse({
        kind: 'body',
        scope: 'range',
        range: { start: 5, end: 5 },
      }).success,
    ).toBe(false);
    expect(ConversationTargetSchema.safeParse({ kind: 'body', scope: 'range' }).success).toBe(
      false,
    );
    expect(
      ConversationTargetSchema.parse({ kind: 'variant', platform: 'xiaohongshu', field: 'title' }),
    ).toEqual({ kind: 'variant', platform: 'xiaohongshu', field: 'title' });
    // Covers are not text: a conversation cannot rewrite them.
    expect(
      ConversationTargetSchema.safeParse({ kind: 'variant', platform: 'douyin', field: 'cover' })
        .success,
    ).toBe(false);
  });

  it('checks commands', () => {
    expect(ConversationCommandSchema.safeParse({ name: 'tone' }).success).toBe(false);
    expect(ConversationCommandSchema.safeParse({ name: 'tone', tone: '輕鬆' }).success).toBe(true);
    expect(ConversationCommandSchema.safeParse({ name: 'prompt' }).success).toBe(false);
    expect(
      ConversationCommandSchema.safeParse({ name: 'prompt', prompt_id: 'builtin-polish' }).success,
    ).toBe(true);
    expect(
      ConversationCommandSchema.safeParse({ name: 'shorten', prompt_id: 'builtin-polish' }).success,
    ).toBe(false);
    expect(ConversationCommandSchema.safeParse({ name: 'polish', fields: ['title'] }).success).toBe(
      false,
    );
    expect(
      ConversationCommandSchema.safeParse({
        name: 'extract',
        fields: ['title'],
        instruction: 'fill',
      }).success,
    ).toBe(true);
  });

  it('needs text or a command, a variant base for variant targets, a platform for extract', () => {
    const body = { kind: 'body', scope: 'full' } as const;
    const title = { kind: 'variant', platform: 'xiaohongshu', field: 'title' } as const;
    expect(
      SendConversationMessageRequestSchema.safeParse({ ...base, text: ' ', target: body }).success,
    ).toBe(false);
    expect(
      SendConversationMessageRequestSchema.safeParse({
        ...base,
        text: '',
        target: body,
        command: { name: 'polish' },
      }).success,
    ).toBe(true);
    expect(
      SendConversationMessageRequestSchema.safeParse({ ...base, text: '短一點', target: title })
        .success,
    ).toBe(false);
    expect(
      SendConversationMessageRequestSchema.safeParse({
        ...base,
        text: '短一點',
        target: title,
        variant_revision: 0,
      }).success,
    ).toBe(true);
    expect(
      SendConversationMessageRequestSchema.safeParse({
        ...base,
        text: '',
        target: body,
        command: { name: 'extract' },
      }).success,
    ).toBe(false);
    expect(
      SendConversationMessageRequestSchema.safeParse({
        ...base,
        text: 'x'.repeat(4001),
        target: body,
      }).success,
    ).toBe(false);
    expect(
      SendConversationMessageRequestSchema.safeParse({ text: 'hi', target: body }).success,
    ).toBe(false);
  });

  it('pages newest first by default', () => {
    expect(ConversationQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(ConversationQuerySchema.parse({ before: '7', limit: '10' })).toEqual({
      before: 7,
      limit: 10,
    });
    expect(ConversationQuerySchema.safeParse({ limit: 201 }).success).toBe(false);
  });

  it('describes messages, stream events and the job task', () => {
    const message = {
      id: ID,
      work_id: ID,
      seq: 2,
      role: 'assistant',
      text: '已改寫開場',
      target: { kind: 'body', scope: 'range', range: { start: 0, end: 10 }, label: '開場' },
      command: null,
      status: 'done',
      reply_to: ID,
      ai_job_id: ID,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      result: {
        kind: 'body',
        ai_job_id: ID,
        revision_id: ID,
        before_revision: ID,
        range: { start: 0, end: 8 },
        before_chars: 10,
        after_chars: 8,
        restorable: true,
      },
      conflict: null,
      checklists: null,
      error_code: null,
      created_at: '2026-12-05T00:00:00.000Z',
      updated_at: '2026-12-05T00:00:01.000Z',
    };
    expect(ConversationMessageSchema.parse(message).result?.kind).toBe('body');
    expect(
      ConversationMessageSchema.parse({
        ...message,
        memory_used: [],
        memory_sent: [{ id: ID, revision: '1', kind: 'memory', title: '短句' }],
        memory_unmet: [{ content: '正文最多 100 字', actual: 120, limit: 100 }],
        memory_omitted: 3,
      }).memory_omitted,
    ).toBe(3);
    expect(
      ConversationStreamEventSchema.parse({
        type: 'delta',
        work_id: ID,
        message_id: ID,
        offset: 4,
        text: '開場',
      }).type,
    ).toBe('delta');
    expect(
      ConversationStreamEventSchema.safeParse({
        type: 'finished',
        work_id: ID,
        message_id: ID,
        status: 'failed',
      }).success,
    ).toBe(false);
    expect(AiTaskSchema.parse({ type: 'conversation', message_id: ID, reply_to: ID }).type).toBe(
      'conversation',
    );
  });
});
