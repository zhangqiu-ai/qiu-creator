import type { CreatorHubBrowserDraftsApi } from '@qiu-creator/api-client';
import type {
  BrowserDraftJob,
  BrowserDraftStart,
  Platform,
  WorkType,
} from '@qiu-creator/contracts';

export type BrowserPlatform = BrowserDraftStart['platform'];
export type DraftVersion = Omit<BrowserDraftStart, 'requestId'>;
export type DraftStatus = { online: boolean; job: BrowserDraftJob | null };

export function browserPlatform(type: WorkType, platform: Platform): BrowserPlatform | null {
  if (platform === 'wechat_mp' && type === 'article') return platform;
  if (platform === 'xiaohongshu' && (type === 'article' || type === 'image')) return platform;
  return null;
}

export function activeDraft(job: BrowserDraftJob | null): boolean {
  return !!job && !['saved', 'stopped', 'unverified', 'error'].includes(job.phase);
}

// The Mac may restart while a job is running. A missing history entry
// cannot establish that no upload occurred.
export function restoreDraftStatus(previous: DraftStatus | null, next: DraftStatus): DraftStatus {
  if (next.job || !previous?.job) return next;
  const job = previous.job;
  if (!activeDraft(job)) return { ...next, job };
  return { ...next, job: { ...job, phase: 'unverified', error: 'save-unknown' } };
}

export function sameDraft(a: DraftVersion, b: DraftVersion): boolean {
  return (
    a.workId === b.workId &&
    a.platform === b.platform &&
    a.workRevision === b.workRevision &&
    a.variantRevision === b.variantRevision
  );
}

export function needsReview(job: BrowserDraftJob | null): boolean {
  return (
    !!job &&
    (job.phase === 'unverified' ||
      job.phase === 'stopped' ||
      (job.phase === 'error' &&
        ![
          'busy',
          'offline',
          'revision',
          'login',
          'unsupported',
          'limits',
          'material',
          'missing-image',
        ].includes(job.error ?? '')))
  );
}

// Recheck both the displayed revision and the latest job after the native alert.
// Neither a reconnect nor a lost response may trigger a second start.
export async function startConfirmedDraft(
  api: Pick<CreatorHubBrowserDraftsApi, 'latest' | 'start'>,
  request: BrowserDraftStart,
  reviewedJob: string | null,
  current: () => DraftVersion | null,
): Promise<BrowserDraftJob | null> {
  const valid = () => {
    const version = current();
    return version !== null && sameDraft(request, version);
  };
  if (!valid()) return null;
  const { online, job } = await api.latest(request.workId, request.platform);
  if (
    !online ||
    !valid() ||
    (job?.id ?? null) !== reviewedJob ||
    (job &&
      (job.workId !== request.workId ||
        job.platform !== request.platform ||
        (job.phase === 'saved' && sameDraft(job, request)))) ||
    activeDraft(job)
  )
    return null;
  const result = await api.start(request);
  if (!sameDraft(request, result) || result.requestId !== request.requestId)
    throw Error('draft response mismatch');
  return result;
}
