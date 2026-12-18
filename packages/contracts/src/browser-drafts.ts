import { z } from 'zod';
import { IdSchema } from './entities.js';

// Only a versioned reference is accepted. The desktop resolves all text and media locally.
export const BrowserDraftQuerySchema = z.strictObject({
  workId: IdSchema,
  platform: z.enum(['wechat_mp', 'xiaohongshu']),
});
export const BrowserDraftStartSchema = BrowserDraftQuerySchema.extend({
  requestId: z.string().regex(/^[a-zA-Z0-9_-]{16,80}$/),
  workRevision: IdSchema,
  variantRevision: z.int().nonnegative(),
});
export type BrowserDraftStart = z.infer<typeof BrowserDraftStartSchema>;

const phase = z.enum([
  'queued',
  'connecting',
  'preparing',
  'opening',
  'uploading',
  'filling',
  'saving',
  'checking',
  'saved',
  'unverified',
  'stopped',
  'error',
]);
const failure = z.enum([
  'network',
  'login',
  'revision',
  'unsupported',
  'material',
  'missing-image',
  'limits',
  'existing',
  'editor',
  'upload',
  'verify',
  'cover',
  'save-unknown',
  'navigation',
  'offline',
  'busy',
]);
export const BrowserDraftReportSchema = z.strictObject({
  phase: phase.exclude(['queued']),
  error: failure.optional(),
});
export type BrowserDraftReport = z.infer<typeof BrowserDraftReportSchema>;

export const BrowserDraftJobSchema = BrowserDraftStartSchema.extend({
  id: IdSchema,
  phase,
  error: failure.optional(),
  cancelRequested: z.boolean(),
});
export type BrowserDraftJob = z.infer<typeof BrowserDraftJobSchema>;
export const BrowserDraftClaimSchema = z.strictObject({ job: BrowserDraftJobSchema.nullable() });
export const BrowserDraftLatestSchema = BrowserDraftClaimSchema.extend({ online: z.boolean() });
