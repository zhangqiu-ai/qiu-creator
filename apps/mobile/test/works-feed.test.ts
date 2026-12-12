import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { ListWorksQuery, ListWorksResponse, WorkListItem } from '@qiu-creator/contracts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestArticles, subscribeArticles } from '../src/lib/articleFilter.ts';
import { createWorksFeed } from '../src/lib/worksFeed.ts';
import { trashConfirmed, trashDescription, trashLabel } from '../src/lib/workTrash.ts';

function work(n: number): WorkListItem {
  const timestamp = new Date(n * 1000).toISOString();
  return {
    id: 'work-' + String(n),
    title: 'Same title',
    type: 'article',
    status: 'drafting',
    storage_mode: 'managed',
    source: 'test',
    tags: [],
    created_at: timestamp,
    updated_at: timestamp,
    current_revision_id: 'rev-' + String(n),
  };
}

function page(items: WorkListItem[], next: string | null = null): ListWorksResponse {
  return { items, next_cursor: next, limit: 60, offset: 0, total: items.length };
}

const projects = () => Promise.resolve({ items: [] });
const ids = (feed: ReturnType<typeof createWorksFeed>) =>
  feed.snapshot().items.map((row) => row.id);

void test('article requests reach an existing list or the next mounted list once, latest wins', () => {
  const received: (string | null)[] = [];
  function receive(request: { projectId: string | null }) {
    received.push(request.projectId);
  }
  requestArticles('stale');
  requestArticles();
  const unsubscribe = subscribeArticles(receive);
  requestArticles('project-1');
  unsubscribe();
  requestArticles('project-2');
  const unmountPad = subscribeArticles(receive);
  unmountPad();
  subscribeArticles(receive)();
  assert.deepEqual(received, [null, 'project-1', 'project-2']);
});

void test('keeps server-side article and project filters on every page, deduplicates, and stops at the end', async () => {
  const calls: ListWorksQuery[] = [];
  const filters = { type: 'article', project_id: 'project', q: 'test', status: 'ready' } as const;
  const feed = createWorksFeed(
    (query) => {
      calls.push(query);
      return Promise.resolve(
        query.cursor ? page([work(2), work(1)]) : page([work(3), work(2)], 'abc'),
      );
    },
    projects,
    filters,
    'updated_at',
  );
  await feed.refresh();
  await Promise.all([feed.more(), feed.more()]);
  await feed.more();
  assert.deepEqual(calls, [
    { ...filters, cursor: undefined, limit: 60 },
    { ...filters, cursor: 'abc', limit: 60 },
  ]);
  assert.deepEqual(ids(feed), ['work-3', 'work-2', 'work-1']);
});

void test('creation order includes works from later update-time pages', async () => {
  const feed = createWorksFeed(
    ({ cursor }) =>
      Promise.resolve(
        cursor ? page([work(2)]) : page([{ ...work(1), updated_at: work(3).updated_at }], 'older'),
      ),
    projects,
    {},
    'created_at',
  );
  await feed.refresh();
  assert.deepEqual(ids(feed), ['work-2', 'work-1']);
});

void test('coalesces changes during paging and keeps the visible window until back to top', async () => {
  const pending = Promise.withResolvers<ListWorksResponse>();
  let calls = 0;
  const feed = createWorksFeed(
    () => {
      switch (++calls) {
        case 1:
          return Promise.resolve(page([work(4), work(3)], 'next'));
        case 2:
          return pending.promise;
        case 3:
          return Promise.resolve(page([work(5), work(4)], 'fresh'));
        case 4:
          return Promise.resolve(page([work(3), work(2)], 'last'));
        default:
          return Promise.resolve(page([work(1)]));
      }
    },
    projects,
    {},
    'updated_at',
  );
  await feed.refresh();
  assert.equal(feed.snapshot().away, false);
  feed.setAway(true);
  assert.equal(feed.snapshot().away, true);
  const paging = feed.more();
  await Promise.all([feed.refresh(), feed.refresh(), feed.more()]);
  assert.equal(calls, 2);
  pending.resolve(page([work(2)], 'outdated'));
  await paging;
  assert.equal(calls, 4);
  assert.equal(feed.snapshot().next, 'last');
  assert.equal(feed.snapshot().notice, 'new');
  assert.deepEqual(ids(feed), ['work-4', 'work-3', 'work-2']);
  await feed.more();
  assert.deepEqual(ids(feed), ['work-4', 'work-3', 'work-2', 'work-1']);
  const frames: [boolean, string | undefined][] = [];
  const unsubscribe = feed.subscribe(() => {
    frames.push([feed.snapshot().away, feed.snapshot().items[0]?.id]);
  });
  feed.reveal();
  feed.setAway(false);
  unsubscribe();
  assert.deepEqual(frames, [[false, 'work-5']]);
  assert.equal(feed.snapshot().notice, null);
  assert.deepEqual(ids(feed), ['work-5', 'work-4', 'work-3', 'work-2', 'work-1']);
});

void test('a late response cannot overwrite a new request after cancellation or revive a removed work', async () => {
  const stale = Promise.withResolvers<ListWorksResponse>();
  const beforeTrash = Promise.withResolvers<ListWorksResponse>();
  const replies = [
    stale.promise,
    Promise.resolve(page([work(2)])),
    beforeTrash.promise,
    Promise.resolve(page([])),
  ];
  const feed = createWorksFeed(
    () => replies.shift() ?? Promise.reject(new Error('unexpected')),
    projects,
    {},
    'updated_at',
  );
  const first = feed.refresh();
  feed.cancel();
  await feed.refresh();
  stale.resolve(page([work(1)]));
  await first;
  assert.deepEqual(ids(feed), ['work-2']);
  const late = feed.refresh();
  await feed.remove('work-2');
  beforeTrash.resolve(page([work(2)]));
  await late;
  assert.deepEqual(ids(feed), []);
});

void test('a page failure leaves the cursor intact and only retries on demand', async () => {
  let count = 0;
  const feed = createWorksFeed(
    ({ cursor }) => {
      count++;
      if (!cursor) return Promise.resolve(page([work(2)], 'next'));
      if (count === 2) return Promise.reject(new Error('offline'));
      return Promise.resolve(page([work(1)]));
    },
    projects,
    {},
    'updated_at',
  );
  await feed.refresh();
  await feed.more();
  await feed.more();
  assert.equal(count, 2);
  assert.equal(feed.snapshot().failure?.action, 'more');
  assert.equal(feed.snapshot().next, 'next');
  assert.deepEqual(ids(feed), ['work-2']);
  await feed.more(true);
  assert.equal(feed.snapshot().failure, null);
  assert.deepEqual(ids(feed), ['work-2', 'work-1']);
});

void test('refresh failure keeps all prior pages and distinguishes unchanged from updated', async () => {
  let fail = false;
  let revision = 'before';
  const feed = createWorksFeed(
    ({ cursor }) => {
      if (!cursor)
        return Promise.resolve(page([{ ...work(2), current_revision_id: revision }], 'next'));
      if (fail) return Promise.reject(new Error('offline'));
      return Promise.resolve(page([work(1)]));
    },
    projects,
    {},
    'updated_at',
  );
  await feed.refresh();
  await feed.more();
  await feed.refresh(true);
  assert.equal(feed.snapshot().notice, 'unchanged');
  fail = true;
  revision = 'after';
  await feed.refresh(true);
  assert.equal(feed.snapshot().failure?.action, 'refresh');
  assert.equal(feed.snapshot().items[0]?.current_revision_id, 'before');
  assert.deepEqual(ids(feed), ['work-2', 'work-1']);
  fail = false;
  await feed.refresh(true);
  assert.equal(feed.snapshot().notice, 'updated');
  assert.equal(feed.snapshot().items[0]?.current_revision_id, 'after');
});

void test('a repeated cursor cannot loop or replace a successful page', async () => {
  const feed = createWorksFeed(
    ({ cursor }) => Promise.resolve(page([work(cursor ? 1 : 2)], 'same')),
    projects,
    {},
    'updated_at',
  );
  await feed.refresh();
  await feed.more();
  assert.ok(feed.snapshot().failure);
  assert.deepEqual(ids(feed), ['work-2']);
});

void test('409 stops both trash paths, including repeat attempts with the stale revision', async () => {
  const calls: unknown[] = [];
  const api: Pick<CreatorHubClient['works'], 'trash'> = {
    trash(id, body, options) {
      calls.push([id, body, options]);
      if (calls.length === 1)
        return Promise.reject(Object.assign(new Error('conflict'), { status: 409 }));
      return Promise.resolve({ work: work(1) });
    },
  };
  const first = trashConfirmed(api, 'work-1', 'r1');
  assert.equal(await trashConfirmed(api, 'work-1', 'r1'), 'busy');
  assert.equal(await first, 'conflict');
  assert.equal(await trashConfirmed(api, 'work-1', 'r1'), 'conflict');
  assert.deepEqual(calls, [['work-1', { base_revision: 'r1' }, { ifMatch: 'r1' }]]);
  assert.equal(await trashConfirmed(api, 'work-1', 'r2'), 'moved');
  assert.deepEqual(calls[1], ['work-1', { base_revision: 'r2' }, { ifMatch: 'r2' }]);
});

void test('trash confirmation identifies same-title works and describes recovery in three locales', () => {
  for (const [locale, label] of [
    ['zh-Hant', '移至回收站'],
    ['zh-Hans', '移至回收站'],
    ['en', 'Move to Trash'],
  ] as const) {
    assert.equal(trashLabel(locale), label);
    const message = trashDescription(locale, work(1), ['Project', 'Article']);
    assert.ok(
      message.includes('Same title') && message.includes('Project') && message.includes('Mac'),
    );
    assert.notEqual(message, trashDescription(locale, work(2), ['Project', 'Article']));
  }
});

void test('refresh follows the displaced tail without silently downloading the rest of the library', async () => {
  let library = Array.from({ length: 400 }, (_, i) => work(400 - i));
  const feed = createWorksFeed(
    ({ cursor, limit = 60 }) => {
      const start = cursor ? Number(cursor) : 0;
      const end = start + limit;
      return Promise.resolve({
        ...page(library.slice(start, end), end < library.length ? String(end) : null),
        total: library.length,
      });
    },
    projects,
    {},
    'updated_at',
  );
  await feed.refresh();
  await feed.more();
  feed.setAway(true);
  for (let i = 1; i <= 3; i++) {
    library = [work(400 + i), ...library];
    await feed.refresh();
    assert.equal(feed.snapshot().next, String(120 + i));
    assert.equal(feed.snapshot().items.length, 120);
    assert.equal(feed.snapshot().items.at(-1)?.id, 'work-281');
  }
  feed.setAway(false);
  assert.equal(feed.snapshot().away, false);
  assert.equal(feed.snapshot().items.length, 123);
  assert.equal(feed.snapshot().items[0]?.id, 'work-403');
  await feed.more();
  assert.equal(feed.snapshot().items[123]?.id, 'work-280');
});

void test('an invalid cursor offers a fresh first page and keeps rows until retry succeeds', async () => {
  let replaced = false;
  const feed = createWorksFeed(
    ({ cursor }) => {
      if (cursor)
        return Promise.reject(Object.assign(new Error('invalid cursor'), { status: 400 }));
      return Promise.resolve(replaced ? page([work(3), work(2)]) : page([work(2)], 'invalid'));
    },
    projects,
    {},
    'updated_at',
  );
  await feed.refresh();
  await feed.more();
  assert.equal(feed.snapshot().failure?.action, 'refresh');
  assert.deepEqual(ids(feed), ['work-2']);
  replaced = true;
  await feed.refresh(true);
  assert.deepEqual(ids(feed), ['work-3', 'work-2']);
  assert.equal(feed.snapshot().failure, null);
});

void test('the same article destination can be requested again while mounted', () => {
  const received: unknown[] = [];
  const unsubscribe = subscribeArticles((request) => {
    received.push(request);
  });
  requestArticles();
  requestArticles();
  unsubscribe();
  assert.equal(received.length, 2);
  assert.notEqual(received[0], received[1]);
});
