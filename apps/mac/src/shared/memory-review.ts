import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  MemoryReview,
  MemoryReviewAction,
  MemoryReviewQuery,
  MemoryReviews,
} from '@qiu-creator/contracts';

type ReviewApi = Pick<CreatorHubClient['memory'], 'reviews' | 'review' | 'resolve'>;
type Notice =
  'approved' | 'rejected' | 'edited' | 'expired' | 'processed' | 'conflict' | 'failed' | 'missing';
type Snapshot = MemoryReviews & { busy: boolean; detail?: MemoryReview; notice?: Notice };

function unavailable(item: MemoryReview): Notice | undefined {
  if (
    item.status === 'expired' ||
    (item.status === 'pending' &&
      (Date.parse(item.expires_at) <= Date.now() ||
        (item.valid_until !== null && Date.parse(item.valid_until) <= Date.now())))
  )
    return 'expired';
  if (item.status === 'stale') return 'conflict';
  if (item.status !== 'pending') return 'processed';
  return undefined;
}

function failure(e: unknown): Notice {
  const status = typeof e === 'object' && e && 'status' in e ? e.status : undefined;
  if (status === 409) return 'conflict';
  return status === 403 || status === 404 ? 'missing' : 'failed';
}

// A single queue per mounted scope. No review bodies or operation keys are persisted.
export class ReviewQueue {
  private state: Snapshot = { items: [], next_cursor: null, busy: true };
  private listeners = new Set<() => void>();
  private sequence = 0;
  private writing = false;
  private attempt?: { signature: string; key: string };

  private readonly api: ReviewApi;
  private readonly query: Pick<MemoryReviewQuery, 'scope' | 'scope_id'>;
  private readonly newKey: () => string;
  constructor(
    api: ReviewApi,
    query: Pick<MemoryReviewQuery, 'scope' | 'scope_id'>,
    newKey: () => string,
  ) {
    this.api = api;
    this.query = query;
    this.newKey = newKey;
  }

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private update(next: Snapshot) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  async load(more = false, notice?: Notice) {
    if (this.writing) return;
    const n = ++this.sequence;
    const cursor = more ? (this.state.next_cursor ?? undefined) : undefined;
    const items = cursor ? this.state.items : [];
    this.update({ items, next_cursor: null, busy: true, notice });
    try {
      const page = await this.api.reviews({
        ...this.query,
        status: 'pending',
        limit: cursor ? 20 : 3,
        cursor,
      });
      if (n !== this.sequence) return;
      const byId = new Map([...items, ...page.items].map((item) => [item.id, item]));
      this.update({
        items: [...byId.values()].filter((i) => !unavailable(i)),
        next_cursor: page.next_cursor,
        busy: false,
        notice,
      });
    } catch (e) {
      if (n === this.sequence)
        this.update({ items: [], next_cursor: null, busy: false, notice: failure(e) });
    }
  }

  async inspect(item: MemoryReview) {
    if (this.state.busy) return;
    if (this.state.detail?.id === item.id) {
      this.update({ ...this.state, detail: undefined });
      return;
    }
    const n = ++this.sequence;
    this.update({ ...this.state, detail: undefined, busy: true, notice: undefined });
    try {
      const detail = await this.api.review(item.id);
      if (n !== this.sequence) return;
      const issue =
        unavailable(detail) ?? (detail.revision !== item.revision ? 'conflict' : undefined);
      if (issue) {
        await this.load(false, issue);
        return;
      }
      this.update({ ...this.state, detail, busy: false });
    } catch (e) {
      if (n === this.sequence) await this.load(false, failure(e));
    }
  }

  async decide(item: MemoryReview, action: MemoryReviewAction['action'], content?: string) {
    if (this.state.busy || this.state.detail !== item) return false;
    const issue = unavailable(item);
    if (issue) {
      await this.load(false, issue);
      return false;
    }
    const value = content?.trim() ?? '';
    if (action === 'edit' && (!value || value.length > 2000 || value === item.after)) return false;
    const signature = JSON.stringify([item.id, item.revision, action, value]);
    if (signature !== this.attempt?.signature) this.attempt = { signature, key: this.newKey() };
    const base = { revision: item.revision, idempotency_key: this.attempt.key };
    this.writing = true;
    this.update({ ...this.state, busy: true, notice: undefined });
    let notice: Notice;
    let success = false;
    try {
      const result = await this.api.resolve(
        item.id,
        action === 'edit'
          ? { ...base, action, content: value, valid_until: item.valid_until }
          : { ...base, action },
      );
      this.attempt = undefined;
      notice =
        result.status === 'pending'
          ? 'edited'
          : result.status === 'stale'
            ? 'conflict'
            : result.status;
      success = true;
    } catch (e) {
      notice = failure(e);
      if (notice === 'conflict') {
        try {
          const current = await this.api.review(item.id);
          notice = unavailable(current) ?? 'conflict';
        } catch {
          /* A conflict never authorizes displaying an old version. */
        }
      }
    } finally {
      this.writing = false;
    }
    await this.load(false, notice);
    return success;
  }
}

// A missing turn on a current server is not permission to show the cached title.
export async function readTurnUses(
  api: Pick<CreatorHubClient['memory'], 'uses' | 'list'>,
  turnId: string,
) {
  try {
    return await api.uses(turnId);
  } catch (e) {
    if (typeof e === 'object' && e && 'status' in e && e.status === 404) {
      const state = await api.list();
      if (state.capabilities === undefined && !state.quarantined) return 'legacy' as const;
    }
    return 'missing' as const;
  }
}
