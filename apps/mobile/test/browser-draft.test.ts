import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserDraftJob, BrowserDraftStart } from '@qiu-creator/contracts';
import {
  activeDraft,
  restoreDraftStatus,
  browserPlatform,
  needsReview,
  sameDraft,
  startConfirmedDraft,
  type DraftVersion,
} from '../src/lib/browserDraft.ts';

const request: BrowserDraftStart = {
  requestId: 'mob-draft-abcdef012345',
  workId: 'w1',
  workRevision: 'r1',
  variantRevision: 0,
  platform: 'xiaohongshu',
};
const queued: BrowserDraftJob = { ...request, id: 'j1', phase: 'queued', cancelRequested: false };
const current = () => request;
const never = (): never => assert.fail('must not send a draft');

void test('only supported kinds are offered on phones and tablets', () => {
  assert.equal(browserPlatform('article', 'wechat_mp'), 'wechat_mp');
  assert.equal(browserPlatform('image', 'wechat_mp'), null);
  assert.equal(browserPlatform('article', 'xiaohongshu'), 'xiaohongshu');
  assert.equal(browserPlatform('image', 'xiaohongshu'), 'xiaohongshu');
  for (const p of ['wechat_mp', 'xiaohongshu', 'douyin', 'wechat_channels'] as const) {
    assert.equal(browserPlatform('video', p), null);
    assert.equal(browserPlatform('mixed', p), null);
  }
  assert.equal(browserPlatform('article', 'douyin'), null);
  assert.equal(browserPlatform('image', 'wechat_channels'), null);
});

void test('send the confirmed work and platform revisions once, including first variant revision zero', async () => {
  const sent: BrowserDraftStart[] = [];
  const result = await startConfirmedDraft(
    {
      latest: (work, platform) => {
        assert.equal(work, request.workId);
        assert.equal(platform, request.platform);
        return Promise.resolve({ online: true, job: null });
      },
      start: (command) => {
        sent.push(command);
        return Promise.resolve(queued);
      },
    },
    request,
    null,
    current,
  );
  assert.deepEqual(sent, [request]);
  assert.deepEqual(result, queued);
});

void test('stop before sending when the page leaves, source changes or a save is pending', async () => {
  for (const next of [
    null,
    { ...request, workRevision: 'r2' },
    { ...request, variantRevision: 1 },
    { ...request, workId: 'w2' },
    { ...request, platform: 'wechat_mp' as const },
  ]) {
    let visible: DraftVersion | null = request;
    const outcome = await startConfirmedDraft(
      {
        latest: () => {
          visible = next;
          return Promise.resolve({ online: true, job: null });
        },
        start: never,
      },
      request,
      null,
      () => visible,
    );
    assert.equal(outcome, null);
  }
  assert.equal(
    await startConfirmedDraft({ latest: never, start: never }, request, null, () => null),
    null,
  );
});

void test('reject an offline Mac, simultaneous request, changed history or already saved revision', async () => {
  const saved: BrowserDraftJob = { ...queued, phase: 'saved' };
  for (const [online, job, seen] of [
    [false, null, null],
    [true, queued, queued.id],
    [true, saved, saved.id],
    [true, { ...saved, workId: 'other' }, saved.id],
    [true, { ...saved, id: 'other', workRevision: 'r2' }, saved.id],
    [true, null, saved.id],
    [true, queued, null],
  ] as const) {
    assert.equal(
      await startConfirmedDraft(
        { latest: () => Promise.resolve({ online, job }), start: never },
        request,
        seen,
        current,
      ),
      null,
    );
  }
});

void test('a newly confirmed revision may follow a saved draft, with no retries after a lost response', async () => {
  const old: BrowserDraftJob = { ...queued, workRevision: 'r0', phase: 'saved' };
  assert.equal(sameDraft(old, request), false);
  let calls = 0;
  const latest = () => Promise.resolve({ online: true, job: old });
  await assert.rejects(
    startConfirmedDraft(
      {
        latest,
        start: () => {
          calls++;
          return Promise.reject(Error('lost reply'));
        },
      },
      request,
      old.id,
      current,
    ),
    /lost reply/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    startConfirmedDraft(
      {
        latest,
        start: () => Promise.resolve({ ...queued, requestId: 'unrelated' }),
      },
      request,
      old.id,
      current,
    ),
    /mismatch/,
  );
});

void test('cancel remains pending until a terminal phase and uncertain outcomes need explicit review', () => {
  assert.equal(activeDraft({ ...queued, phase: 'checking', cancelRequested: true }), true);
  for (const phase of ['unverified', 'stopped', 'saved', 'error'] as const) {
    assert.equal(activeDraft({ ...queued, phase }), false);
    assert.equal(needsReview({ ...queued, phase }), phase !== 'saved');
  }
  assert.equal(needsReview({ ...queued, phase: 'error', error: 'upload' }), true);
  assert.equal(needsReview({ ...queued, phase: 'error', error: 'login' }), false);
  assert.equal(needsReview(null), false);
});

void test('a service restart cannot clear an upload that was in flight', () => {
  const missing = { online: true, job: null };
  const lost = restoreDraftStatus(
    { online: true, job: { ...queued, phase: 'uploading' } },
    missing,
  );
  assert.equal(lost.job?.phase, 'unverified');
  assert.equal(needsReview(lost.job), true);
  assert.deepEqual(restoreDraftStatus(lost, missing), lost);
  const recovered = { online: true, job: { ...queued, phase: 'saved' as const } };
  assert.deepEqual(restoreDraftStatus(lost, recovered), recovered);
  assert.deepEqual(restoreDraftStatus(null, missing), missing);
});
