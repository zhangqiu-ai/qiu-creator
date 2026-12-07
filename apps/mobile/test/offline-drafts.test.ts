import type { WorkDetail } from '@qiu-creator/contracts';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  clearOfflineDraft,
  createMemoryDraftStorage,
  flushOfflineDrafts,
  getOfflineDraft,
  listOfflineDrafts,
  saveOfflineDraft,
  setOfflineDraftStorageForTesting,
  type OfflineDraftSyncClient,
} from '../src/lib/offlineDrafts.ts';

class FakeConflictApiError extends Error {
  status = 409;
  currentRevision: string;

  constructor(message: string, currentRevision: string) {
    super(message);
    this.name = 'ApiError';
    this.currentRevision = currentRevision;
  }
}

function makeWorkDetail(id: string, title: string, markdown: string, rev: string): WorkDetail {
  return {
    id,
    title,
    type: 'article',
    status: 'drafting',
    tags: [],
    source: 'ios-app',
    storage_mode: 'managed',
    current_revision_id: rev,
    created_at: '2026-12-07T00:00:00Z',
    updated_at: '2026-12-07T00:01:00Z',
    markdown,
  };
}

void describe('offlineDrafts storage & flush queue', async () => {
  beforeEach(() => {
    setOfflineDraftStorageForTesting(createMemoryDraftStorage());
  });

  await it('saves, reads, lists (newest first), and clears offline drafts', async () => {
    await saveOfflineDraft({
      workId: 'work-1',
      title: '第一篇草稿',
      body: '# 第一篇\n離線內容',
      baseRevision: 'rev-1',
      updatedAt: '2026-12-07T10:00:00.000Z',
    });
    await saveOfflineDraft({
      workId: 'work-2',
      title: '第二篇草稿',
      body: '# 第二篇\n較新內容',
      baseRevision: 'rev-2',
      updatedAt: '2026-12-07T10:05:00.000Z',
    });

    const one = await getOfflineDraft('work-1');
    assert.ok(one !== null);
    assert.equal(one.title, '第一篇草稿');
    assert.equal(one.baseRevision, 'rev-1');

    const all = await listOfflineDrafts();
    assert.equal(all.length, 2);
    assert.equal(all[0]?.workId, 'work-2');
    assert.equal(all[1]?.workId, 'work-1');

    await clearOfflineDraft('work-1');
    assert.equal(await getOfflineDraft('work-1'), null);
    assert.deepEqual(
      (await listOfflineDrafts()).map((d) => d.workId),
      ['work-2'],
    );
  });

  await it('flushes drafts with base_revision + If-Match and clears only synced drafts', async () => {
    await saveOfflineDraft({
      workId: 'work-sync',
      title: '可同步草稿',
      body: '同步正文',
      baseRevision: 'rev-base-sync',
      updatedAt: '2026-12-07T10:03:00.000Z',
    });
    await saveOfflineDraft({
      workId: 'work-conflict',
      title: '衝突草稿',
      body: '本地離線修改',
      baseRevision: 'rev-stale',
      updatedAt: '2026-12-07T10:02:00.000Z',
    });
    await saveOfflineDraft({
      workId: 'work-offline',
      title: '網路失敗草稿',
      body: '待重試內容',
      baseRevision: 'rev-base-fail',
      updatedAt: '2026-12-07T10:01:00.000Z',
    });

    const patchCalls: {
      id: string;
      baseRevision: string | undefined;
      ifMatch: string | undefined;
    }[] = [];

    const client: OfflineDraftSyncClient = {
      works: {
        patch: (id, input, options) => {
          patchCalls.push({
            id,
            baseRevision: input.base_revision,
            ifMatch: options?.ifMatch,
          });
          if (id === 'work-sync') {
            return Promise.resolve(
              makeWorkDetail(id, input.title ?? '', input.markdown ?? '', 'rev-new-sync'),
            );
          }
          if (id === 'work-conflict') {
            return Promise.reject(
              new FakeConflictApiError('Revision conflict', 'rev-server-latest'),
            );
          }
          return Promise.reject(new Error('Network request failed'));
        },
      },
    };

    const results = await flushOfflineDrafts(client);

    assert.deepEqual(patchCalls, [
      { id: 'work-sync', baseRevision: 'rev-base-sync', ifMatch: 'rev-base-sync' },
      { id: 'work-conflict', baseRevision: 'rev-stale', ifMatch: 'rev-stale' },
      { id: 'work-offline', baseRevision: 'rev-base-fail', ifMatch: 'rev-base-fail' },
    ]);

    assert.equal(results.length, 3);
    const [synced, conflicted, failed] = results;
    assert.ok(synced !== undefined);
    assert.ok(conflicted !== undefined);
    assert.ok(failed !== undefined);

    assert.equal(synced.workId, 'work-sync');
    assert.equal(synced.status, 'synced');
    assert.equal(synced.updatedWork?.current_revision_id, 'rev-new-sync');

    assert.equal(conflicted.workId, 'work-conflict');
    assert.equal(conflicted.status, 'conflict');
    assert.equal(conflicted.currentRevision, 'rev-server-latest');

    assert.equal(failed.workId, 'work-offline');
    assert.equal(failed.status, 'failed');

    // Synced draft is cleared; conflicted and failed drafts MUST remain intact (never overwritten or dropped).
    assert.equal(await getOfflineDraft('work-sync'), null);
    assert.ok((await getOfflineDraft('work-conflict')) !== null);
    assert.ok((await getOfflineDraft('work-offline')) !== null);
  });

  await it('falls back cleanly to memory when default storage is used without native Keychain', async () => {
    setOfflineDraftStorageForTesting(null);
    const saved = await saveOfflineDraft({
      workId: 'work-mem',
      title: '記憶體備援',
      body: '在無 Keychain 環境也可用',
      baseRevision: 'rev-mem-1',
    });
    assert.equal(saved.workId, 'work-mem');
    const loaded = await getOfflineDraft('work-mem');
    assert.equal(loaded?.body, '在無 Keychain 環境也可用');
    await clearOfflineDraft('work-mem');
    assert.equal(await getOfflineDraft('work-mem'), null);
  });
});
