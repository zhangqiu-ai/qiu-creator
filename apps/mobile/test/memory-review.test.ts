import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { MemoryReview, MemoryReviewAction, MemoryReviewResult } from '@qiu-creator/contracts';
import { ReviewQueue, readTurnUses } from '../../mac/src/shared/memory-review.ts';

function proposal(): MemoryReview {
  return {
    id: randomUUID(),
    revision: 3,
    topic_id: randomUUID(),
    status: 'pending',
    operation: 'replace',
    scope: 'project',
    scope_id: randomUUID(),
    target_ids: [],
    platform: 'wechat_mp',
    before: ['從問題開始'],
    after: '從訪談現場開始',
    expires_at: '2099-01-01T00:00:00Z',
    valid_until: '2098-01-01T00:00:00Z',
    reason: '測試',
    support: [
      {
        id: randomUUID(),
        revision: 1,
        event_at: '2026-01-01T00:00:00Z',
        ref: randomUUID(),
        text: '訪談請寫現場。',
      },
    ],
    counterevidence: [],
    sentences: [],
    exceptions: [],
    manual: false,
  };
}
function receipt(item: MemoryReview): MemoryReviewResult {
  return {
    id: item.id,
    revision: item.revision,
    status: item.status,
    item_id: null,
    item_revision: null,
  };
}

void test('edits require a second decision on the new revision and duplicate taps send one operation', async () => {
  let item = proposal();
  const actions: MemoryReviewAction[] = [];
  const queue = new ReviewQueue(
    {
      reviews: (query) => {
        assert.deepEqual(query, {
          scope: 'project',
          scope_id: item.scope_id,
          status: 'pending',
          limit: 3,
          cursor: undefined,
        });
        return Promise.resolve({
          items: item.status === 'pending' ? [item] : [],
          next_cursor: null,
        });
      },
      review: () => Promise.resolve(item),
      resolve: (id, action) => {
        assert.equal(id, item.id);
        assert.equal(action.revision, item.revision);
        actions.push(action);
        if (action.action === 'edit') {
          assert.equal(action.valid_until, item.valid_until);
          item = { ...item, revision: 4, after: action.content };
        } else item = { ...item, status: 'approved' };
        return Promise.resolve(receipt(item));
      },
    },
    { scope: 'project', scope_id: item.scope_id ?? undefined },
    randomUUID,
  );
  await queue.load();
  const old = item;
  await queue.inspect(old);
  const edit = queue.decide(old, 'edit', '  先寫採訪地點  ');
  assert.equal(queue.snapshot().busy, true);
  assert.equal(await queue.decide(old, 'approve'), false);
  await edit;
  assert.equal(queue.snapshot().notice, 'edited');
  assert.equal(queue.snapshot().items[0]?.after, '先寫採訪地點');
  assert.equal(queue.snapshot().detail, undefined);
  assert.equal(await queue.decide(old, 'approve'), false);
  await queue.inspect(item);
  await queue.decide(item, 'approve');
  assert.deepEqual(
    actions.map((a) => [a.action, a.revision]),
    [
      ['edit', 3],
      ['approve', 4],
    ],
  );
  assert.notEqual(actions[0]?.idempotency_key, actions[1]?.idempotency_key);
  assert.equal(queue.snapshot().notice, 'approved');
  assert.deepEqual(queue.snapshot().items, []);
});

for (const status of ['expired', 'rejected', 'stale', 'approved'] as const) {
  void test('discards private evidence after a conflict with ' + status, async () => {
    let item = proposal();
    let writes = 0;
    const queue = new ReviewQueue(
      {
        reviews: () =>
          Promise.resolve({
            items: item.status === 'pending' ? [item] : [],
            next_cursor: null,
          }),
        review: () => Promise.resolve(item),
        resolve: () => {
          writes++;
          item = { ...item, status, revision: 4 };
          return Promise.reject(Object.assign(new Error('conflict'), { status: 409 }));
        },
      },
      {},
      randomUUID,
    );
    await queue.load();
    await queue.inspect(item);
    assert.equal(await queue.decide(item, 'approve'), false);
    assert.equal(writes, 1);
    assert.equal(
      queue.snapshot().notice,
      status === 'expired' ? 'expired' : status === 'stale' ? 'conflict' : 'processed',
    );
    assert.equal(queue.snapshot().detail, undefined);
    assert.deepEqual(queue.snapshot().items, []);
  });
}

void test('failed transport never implies approval and a repeated decision reuses its key', async () => {
  const item = proposal();
  const keys: string[] = [];
  const queue = new ReviewQueue(
    {
      reviews: () => Promise.resolve({ items: [item], next_cursor: null }),
      review: () => Promise.resolve(item),
      resolve: (_id, action) => {
        keys.push(action.idempotency_key);
        return Promise.reject(new Error('offline'));
      },
    },
    {},
    randomUUID,
  );
  await queue.load();
  for (let i = 0; i < 2; i++) {
    await queue.inspect(item);
    await queue.decide(item, 'reject');
    assert.equal(queue.snapshot().notice, 'failed');
    assert.equal(queue.snapshot().detail, undefined);
  }
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

void test('a missing turn cannot fall back to cached titles on current servers or after device revocation', async () => {
  for (const status of [401, 403, 404, 500]) {
    for (const modern of [true, false]) {
      let lists = 0;
      const value = await readTurnUses(
        {
          uses: () => {
            return Promise.reject(Object.assign(new Error(), { status }));
          },
          list: () => {
            lists++;
            return Promise.resolve({
              items: [],
              views: [],
              policies: [],
              pending: 0,
              background: false,
              backfill: false,
              quarantined: false,
              usage: { runs: 0, cost: 0, elapsed_ms: 0 },
              capabilities: modern ? { reviews: true, summaries: true } : undefined,
            });
          },
        },
        randomUUID(),
      );
      assert.equal(value, status === 404 && !modern ? 'legacy' : 'missing');
      assert.equal(lists, status === 404 ? 1 : 0);
    }
  }
});
