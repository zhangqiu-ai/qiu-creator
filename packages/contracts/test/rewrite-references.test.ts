import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ConversationConflictSchema,
  ErrorResponseSchema,
  RewriteResultSchema,
  WorkTextFieldResultSchema,
} from '../src/index.js';

/**
 * A rewrite kept back for its pictures, as installed phones read it
 * (TestFlight build 18): shapes written out or without `references`, and error
 * codes closed. Do not extend them with the current schema.
 */
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const references = { missing: ['assets/a.png'], added: [] };

describe('what a rewrite did to pictures and links', () => {
  it('leaves phones that do not know it a result, a candidate and a reason', () => {
    const InstalledDraft = z.object({
      status: z.enum(['written', 'skipped']),
      reason: z.enum(['user_edited']).nullable(),
      revision_id: z.string().nullable(),
    });
    const result = RewriteResultSchema.parse({
      type: 'rewrite',
      source_revision: '11111111-1111-4111-8111-111111111111',
      text: '文',
      range: { start: 0, end: 0 },
      full_markdown: '文',
      draft: { status: 'skipped', reason: null, revision_id: null },
      references,
    });
    const read = RewriteResultSchema.omit({ references: true, draft: true })
      .extend({ draft: InstalledDraft.optional() })
      .parse(wire(result));
    expect(read.draft?.status).toBe('skipped');

    const conflict = ConversationConflictSchema.parse({
      candidate: '文',
      current_revision: '11111111-1111-4111-8111-111111111111',
      references,
    });
    const InstalledConflict = z.object({
      candidate: z.string(),
      current_revision: z.union([z.string(), z.number()]),
    });
    expect(InstalledConflict.parse(wire(conflict)).candidate).toBe('文');

    const field = WorkTextFieldResultSchema.parse({
      field: 'description',
      status: 'failed',
      reason: null,
      error_code: 'references_changed',
      revision_id: null,
      candidate: '文',
      references,
    });
    expect(WorkTextFieldResultSchema.omit({ references: true }).parse(wire(field)).error_code).toBe(
      'references_changed',
    );
  });

  it('is refused with an error code they know', () => {
    const InstalledError = z.object({
      error: z.object({
        code: z.enum(['ai_job_not_acceptable', 'revision_conflict', 'validation_error']),
        message: z.string(),
        details: z.record(z.string(), z.unknown()).optional(),
      }),
    });
    const sent = ErrorResponseSchema.parse({
      error: { code: 'ai_job_not_acceptable', message: 'lost', details: { references } },
    });
    expect(InstalledError.safeParse(wire(sent)).success).toBe(true);
  });
});
