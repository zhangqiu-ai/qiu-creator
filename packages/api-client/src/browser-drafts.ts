import {
  BrowserDraftClaimSchema,
  BrowserDraftJobSchema,
  BrowserDraftLatestSchema,
  type BrowserDraftJob,
  type BrowserDraftReport,
  type BrowserDraftStart,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';

export interface CreatorHubBrowserDraftsApi {
  start(request: BrowserDraftStart): Promise<BrowserDraftJob>;
  latest(
    workId: string,
    platform: BrowserDraftStart['platform'],
  ): Promise<{ online: boolean; job: BrowserDraftJob | null }>;
  cancel(id: string): Promise<BrowserDraftJob>;
  /** Loopback owner only. Each job can be claimed just once. */
  claim(): Promise<{ job: BrowserDraftJob | null }>;
  report(id: string, report: BrowserDraftReport): Promise<BrowserDraftJob>;
}

const base = '/api/v1/publishing/browser-drafts';
const enc = encodeURIComponent;
export function createBrowserDraftsApi(ctx: Ctx): CreatorHubBrowserDraftsApi {
  return {
    start: (request) => call(ctx, BrowserDraftJobSchema, 'POST', base, request),
    latest: (workId, platform) =>
      call(
        ctx,
        BrowserDraftLatestSchema,
        'GET',
        `${base}/latest?workId=${enc(workId)}&platform=${enc(platform)}`,
      ),
    cancel: (id) => call(ctx, BrowserDraftJobSchema, 'POST', `${base}/${enc(id)}/cancel`),
    claim: () => call(ctx, BrowserDraftClaimSchema, 'POST', `${base}/claim`),
    report: (id, report) =>
      call(ctx, BrowserDraftJobSchema, 'POST', `${base}/${enc(id)}/report`, report),
  };
}
