import type {
  ListWorksQuery,
  ListWorksResponse,
  Project,
  WorkListItem,
} from '@qiu-creator/contracts';

export type WorksSortBy = 'updated_at' | 'created_at';
type Phase = 'initial' | 'sync' | 'refresh' | 'more' | 'idle';
type Notice = 'new' | 'updated' | 'unchanged';
interface Snapshot {
  away: boolean;
  items: WorkListItem[];
  projects: Project[];
  next: string | null;
  phase: Phase;
  failure: { action: 'refresh' | 'more'; error: unknown } | null;
  notice: Notice | null;
}

const pageSize = 60;
export class InvalidWorksCursor extends Error {}

// Mirror the API keyset order (updated_at DESC, id ASC).
function after(item: WorkListItem, tail: WorkListItem): boolean {
  return (
    item.updated_at < tail.updated_at || (item.updated_at === tail.updated_at && item.id > tail.id)
  );
}

function changed(a: WorkListItem[], b: WorkListItem[]): boolean {
  return (
    a.length !== b.length ||
    a.some((item, index) => {
      const other = b[index];
      return (
        item.id !== other?.id ||
        item.current_revision_id !== other.current_revision_id ||
        item.updated_at !== other.updated_at ||
        item.project_ids?.join() !== other.project_ids?.join()
      );
    })
  );
}

/** One instance per client and filter. Late replies cannot publish into another query. */
export function createWorksFeed(
  list: (query: ListWorksQuery) => Promise<ListWorksResponse>,
  projects: () => Promise<{ items: Project[] }>,
  filters: Pick<ListWorksQuery, 'q' | 'type' | 'status' | 'project_id'>,
  sort: WorksSortBy,
) {
  let state: Snapshot = {
    away: false,
    items: [],
    projects: [],
    next: null,
    phase: 'initial',
    failure: null,
    notice: null,
  };
  const listeners = new Set<() => void>();
  function publish(patch: Partial<Snapshot>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => {
      listener();
    });
  }

  let ordered: WorkListItem[] = [];
  let generation = 0;
  let busy = false;
  let queued = false;
  let requestedFeedback = false;
  let total: number | undefined;
  let cursors = new Set<string>();

  function reveal() {
    // Release the native scroll anchor in the same render that prepends new rows.
    if (state.away || state.items !== ordered || state.notice !== null) {
      publish({ away: false, items: ordered, notice: null });
    }
  }

  async function run(action: 'more' | 'refresh', manual = false) {
    const more = action === 'more';
    if (more && (busy || state.next === null || (!manual && state.failure))) return;
    if (manual && !more) requestedFeedback = true;
    if (busy) {
      // Coalesce live events, including those received during pagination.
      queued = true;
      return;
    }
    busy = true;
    const token = ++generation;
    const previous = ordered;
    const tail = previous.at(-1);
    const seen = more ? new Set(cursors) : new Set<string>();
    const rows = new Map((more ? previous : []).map((item) => [item.id, item]));
    let cursor = more ? state.next : null;
    let limit = more ? pageSize : Math.min(200, Math.max(pageSize, previous.length));
    let nextTotal: number;
    const phase = more
      ? 'more'
      : total === undefined
        ? 'initial'
        : requestedFeedback && !state.away
          ? 'refresh'
          : 'sync';
    publish({ phase, failure: null, notice: state.notice === 'new' ? 'new' : null });
    try {
      let activeProjects = state.projects;
      do {
        if (cursor !== null) seen.add(cursor);
        const [page, projectList] = await Promise.all([
          list({ ...filters, limit, cursor: cursor ?? undefined }),
          !more && cursor === null ? projects() : undefined,
        ]);
        if (token !== generation) return;
        if (projectList) activeProjects = projectList.items.filter((project) => !project.archived);
        for (const item of page.items) {
          if (!rows.has(item.id)) rows.set(item.id, item);
        }
        nextTotal = page.total;
        cursor = page.next_cursor;
        if (cursor !== null && seen.has(cursor)) throw new InvalidWorksCursor();
        if (more) break;
        // A refresh must cover the old tail even when new items push it onto another page.
        // The API only orders by update time, so creation order requires all matching pages.
        const last = page.items.at(-1);
        if (sort === 'created_at') continue;
        if (!tail || !last || last.id === tail.id || after(last, tail)) break;
        // One insertion should not double the size of the window on every refresh.
        const outstanding = previous.length + Math.max(0, page.total - (total ?? 0)) - rows.size;
        limit = outstanding > 0 ? Math.min(200, outstanding) : pageSize;
      } while (cursor !== null);

      cursors = seen;
      ordered = [...rows.values()];
      if (sort === 'created_at') {
        ordered.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      }

      let items = ordered;
      let notice = state.notice;
      if (total !== undefined && !more) {
        const displayed = new Set(state.items.map((item) => item.id));
        const added = ordered.some(
          (item) =>
            !displayed.has(item.id) && (!tail || sort === 'created_at' || !after(item, tail)),
        );
        if (added && state.away) notice = 'new';
        else if (changed(previous, ordered)) notice = 'updated';
        else if (requestedFeedback) notice = 'unchanged';
      }

      if (state.away && state.items.length > 0) {
        // Keep the same rows in place (including iPad pairs) until the reader returns to the top.
        const visible = state.items.flatMap((item) => rows.get(item.id) ?? []);
        const appended = more
          ? ordered.slice(previous.length)
          : tail && sort === 'updated_at'
            ? ordered.filter((item) => after(item, tail))
            : [];
        if (visible.length > 0) {
          const retained = new Set(visible.map((item) => item.id));
          items = [...visible, ...appended.filter((item) => !retained.has(item.id))];
        }
      }
      total = nextTotal;
      publish({ items, projects: activeProjects, next: cursor, phase: 'idle', notice });
    } catch (error) {
      if (token !== generation) return;
      const invalidCursor =
        error instanceof InvalidWorksCursor ||
        (cursor !== null &&
          typeof error === 'object' &&
          error !== null &&
          'status' in error &&
          error.status === 400);
      publish({ phase: 'idle', failure: { action: invalidCursor ? 'refresh' : action, error } });
    } finally {
      if (token === generation) {
        busy = false;
        if (!more && !queued) requestedFeedback = false;
        if (queued) {
          queued = false;
          await run('refresh');
        }
      }
    }
  }

  function cancel() {
    generation++;
    busy = queued = requestedFeedback = false;
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => state,
    refresh: (manual = false) => run('refresh', manual),
    more: (manual = false) => run('more', manual),
    cancel,
    reveal,
    setAway(value: boolean) {
      if (value === state.away) return;
      if (value) publish({ away: true });
      else reveal();
    },
    dismissNotice: () => {
      publish({ notice: null });
    },
    remove(id: string) {
      cancel();
      if (total !== undefined && ordered.some((item) => item.id === id)) total--;
      ordered = ordered.filter((item) => item.id !== id);
      publish({ items: state.items.filter((item) => item.id !== id) });
      return run('refresh');
    },
  };
}
