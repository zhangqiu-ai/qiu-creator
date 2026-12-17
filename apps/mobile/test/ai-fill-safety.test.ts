import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestStop } from '../src/lib/stopJob.ts';
import { rewriteUnchanged } from '../src/lib/docSync.ts';
import type { AiJobRecord } from '@qiu-creator/contracts';
import {
  batchKeyName,
  buildDescriptionRequest,
  buildDocRequest,
  descriptionAction,
  descriptionInFillAll,
  buildDraftRequest,
  buildPlanBatches,
  buildTitleRequest,
  buildWorkFillRequest,
  canUndoWorkWrite,
  emptyWorkFields,
  fieldOutcome,
  FillGuard,
  fixBarFor,
  hasCoverSource,
  requestFingerprint,
  runErrorKey,
  slotStatesFromJob,
  slotsFromTask,
  writtenChars,
} from '../src/lib/aiFill.ts';
import { dirtyFieldsOf, syncDraft, variantPatchOf, withLive } from '../src/lib/variantDraft.ts';

function slot<T>(map: Record<string, T>, key: string): T {
  const value = (map as Partial<Record<string, T>>)[key];
  assert.ok(value !== undefined, `no ${key}`);
  return value;
}

const text = (title: string, summary = '', tags = '') => ({ title, summary, tags });

// 1. unsaved text
void test('a refresh from the service keeps the fields the user has typed in', () => {
  const state = syncDraft(undefined, text('old', 's', 'a'));
  const typed = withLive(state, text('my new title', 's', 'a'));
  assert.deepEqual(dirtyFieldsOf(typed), ['title']);
  // the AI wrote the tags meanwhile
  const synced = syncDraft(typed, text('old', 's', 'a b c'));
  assert.equal(synced.draft.title, 'my new title');
  assert.equal(synced.draft.tags, 'a b c');
  assert.deepEqual(dirtyFieldsOf(synced), ['title']);
  // once saved, the service's text is the draft and nothing is dirty
  const saved = syncDraft(synced, text('my new title', 's', 'a b c'));
  assert.deepEqual(dirtyFieldsOf(saved), []);
});

void test('every platform keeps its own typed text', () => {
  const a = withLive(syncDraft(undefined, text('x')), text('typed on a'));
  const b = syncDraft(undefined, text('y'));
  assert.deepEqual(dirtyFieldsOf(a), ['title']);
  assert.deepEqual(dirtyFieldsOf(b), []);
});

// 2. undo of the work's own text
void test('a one-click undo of the description only while it is still the current revision', () => {
  assert.equal(canUndoWorkWrite('r2', 'r2'), true);
  assert.equal(canUndoWorkWrite('r3', 'r2'), false); // edited after the AI wrote
  assert.equal(canUndoWorkWrite(null, 'r2'), false);
  assert.equal(canUndoWorkWrite('r2', null), false);
  assert.equal(canUndoWorkWrite('r2', undefined), false);
});

// 3. each slot keeps its own job
function job(id: string, over: Partial<AiJobRecord>): AiJobRecord {
  return {
    id,
    status: 'succeeded',
    error_code: null,
    result: null,
    progress: null,
    ...over,
  } as unknown as AiJobRecord;
}

void test('a slot remembers the job that wrote it, so an undo never reaches another job', () => {
  const titleJob = job('job-title', {
    result: {
      text: '',
      json: {
        platform: 'douyin',
        before_revision: 3,
        fields: [{ field: 'title', platform: 'douyin', status: 'written' }],
      },
    },
  });
  const tagsJob = job('job-tags', {
    result: {
      text: '',
      json: {
        platform: 'douyin',
        before_revision: 4,
        fields: [{ field: 'tags', platform: 'douyin', status: 'written' }],
      },
    },
  });
  const a = slotStatesFromJob(titleJob, ['douyin:title']);
  const b = slotStatesFromJob(tagsJob, ['douyin:tags']);
  assert.equal(slot(a.next, 'douyin:title').jobId, 'job-title');
  assert.equal(slot(a.next, 'douyin:title').before, 3);
  assert.equal(slot(b.next, 'douyin:tags').jobId, 'job-tags');
  assert.equal(slot(b.next, 'douyin:tags').before, 4);
});

// 4. an over-limit title is its own shorten request
void test('too-long fields are shortened by a request of their own, not left to only_empty', () => {
  const batches = buildPlanBatches({
    picks: [
      { platform: 'xiaohongshu', field: 'tags', shorten: null },
      { platform: 'xiaohongshu', field: 'title', shorten: 20 },
      { platform: 'douyin', field: 'title', shorten: 16 },
    ],
    provider: 'openai',
  });
  assert.equal(batches.length, 3);
  const [fill, a, b] = batches;
  assert.ok(fill && a && b);
  assert.equal(fill.request.only_empty, true);
  assert.deepEqual(fill.slots, ['xiaohongshu:tags']);
  assert.equal(a.request.instruction, 'shorten');
  assert.equal(a.request.explicit, true);
  assert.equal(a.request.target_chars, 20);
  assert.equal(a.request.only_empty, undefined);
  assert.deepEqual(a.slots, ['xiaohongshu:title']);
  assert.equal(b.request.target_chars, 16);
});

void test('the description rides in the fill request against the revision it was saved at', () => {
  const [fill] = buildPlanBatches({
    picks: [],
    workDescription: { workRevision: 'rev-9' },
    provider: 'openai',
  });
  assert.ok(fill);
  assert.deepEqual(fill.request.work_fields, ['description']);
  assert.equal(fill.request.base_revision, 'rev-9');
  assert.deepEqual(fill.slots, ['work:description']);
});

// 5. a cover needs a picture, wherever the work keeps it
void test('an article with a picture in its text has a cover to pick from', () => {
  const base = {
    workType: 'article' as const,
    variantImageCount: 0,
    coverIsAsset: false,
    mediaImageCount: 0,
    markdown: '',
  };
  assert.equal(hasCoverSource(base), false);
  assert.equal(hasCoverSource({ ...base, markdown: '字\n\n![图](assets/a.png)\n' }), true);
  assert.equal(hasCoverSource({ ...base, markdown: '<img src="assets/a.png">' }), true);
  assert.equal(hasCoverSource({ ...base, variantImageCount: 2 }), true);
  assert.equal(hasCoverSource({ ...base, coverIsAsset: true }), true);
  assert.equal(hasCoverSource({ ...base, mediaImageCount: 1 }), true);
  assert.equal(hasCoverSource({ ...base, workType: 'video' }), true);
});

// 6. the idempotency key belongs to the content
void test('a resend with other content gets a new key, the same content keeps its key', () => {
  let n = 0;
  const guard = new FillGuard((prefix) => `${prefix}-${String((n += 1))}`);
  const one = requestFingerprint({ b: 1, a: [2, { y: 1, x: undefined }] });
  assert.equal(one, requestFingerprint({ a: [2, { y: 1 }], b: 1 }));
  const k1 = guard.keyFor('s', one);
  assert.equal(guard.keyFor('s', one), k1);
  assert.notEqual(guard.keyFor('s', requestFingerprint({ b: 2 })), k1);
});

// 7. picking a job up again, and never leaving a slot spinning
void test('a job found waiting is followed for every slot its task names', () => {
  assert.deepEqual(
    slotsFromTask({
      platform: 'xiaohongshu',
      fields: ['title'],
      targets: [
        { platform: 'xiaohongshu', fields: ['title', 'tags'] },
        { platform: 'douyin', fields: ['title'] },
      ],
      work_fields: ['description'],
    }),
    ['work:description', 'xiaohongshu:title', 'xiaohongshu:tags', 'douyin:title'],
  );
  assert.deepEqual(slotsFromTask({ platform: 'douyin', fields: ['title', 'cover'] }), [
    'douyin:title',
    'douyin:cover',
  ]);
});

void test('a queued job still waits; a job that ended settles every slot', () => {
  const names = ['xiaohongshu:title', 'work:description'];
  const queued = slotStatesFromJob(job('q', { status: 'queued' }), names);
  assert.equal(queued.finished, false);
  assert.equal(slot(queued.next, 'work:description').status, 'running');
  const failed = slotStatesFromJob(
    job('f', { status: 'failed', error_code: 'rate_limited' }),
    names,
  );
  assert.equal(failed.finished, true);
  assert.equal(slot(failed.next, 'xiaohongshu:title').status, 'failed');
  assert.equal(slot(failed.next, 'work:description').status, 'failed');
  const ok = slotStatesFromJob(job('o', { status: 'succeeded' }), names);
  assert.equal(slot(ok.next, 'work:description').status, 'done');
});

void test('the description result of a work field is read from work_fields', () => {
  const written = slotStatesFromJob(
    job('d', {
      result: {
        text: '',
        json: {
          work_fields: [{ field: 'description', status: 'written', revision_id: 'rev-5' }],
          before_work_revision: 'rev-4',
        },
      },
    }),
    ['work:description'],
  );
  const got = slot(written.next, 'work:description');
  assert.equal(got.beforeWork, 'rev-4');
  assert.equal(got.result?.revision_id, 'rev-5');
});

// the save sends only what was changed
void test('saving after changing only the tags sends only the tags', () => {
  const state = withLive(syncDraft(undefined, text('t', 's', 'a')), text('t', 's', 'a b'));
  assert.ok(state);
  const parse = (x: string): string[] => x.split(/\s+/u).filter((y) => y !== '');
  assert.deepEqual(variantPatchOf(state, true, parse), { tags: ['a', 'b'] });
});

void test('an emptied title or summary goes as null, cleared tags as an empty list', () => {
  const parse = (x: string): string[] => x.split(/\s+/u).filter((y) => y !== '');
  const state = withLive(syncDraft(undefined, text('t', 's', 'a')), text('  ', '', ''));
  assert.ok(state);
  assert.deepEqual(variantPatchOf(state, true, parse), { title: null, summary: null, tags: [] });
  // a platform without a summary never sends one
  assert.deepEqual(variantPatchOf(state, false, parse), { title: null, tags: [] });
  assert.deepEqual(variantPatchOf(syncDraft(undefined, text('t')), true, parse), {});
});

// the publish check fixes rows in place
void test('a publish-check row gets the AI bar of its own field only while it needs it or has something to undo', () => {
  const base = { hasWorkDescription: false, canCover: true, ran: false };
  assert.equal(fixBarFor({ ...base, id: 'title', level: 'blocking' }), 'title');
  assert.equal(fixBarFor({ ...base, id: 'tags', level: 'suggestion' }), 'tags');
  assert.equal(fixBarFor({ ...base, id: 'title', level: 'ok' }), null);
  assert.equal(fixBarFor({ ...base, id: 'title', level: 'ok', ran: true }), 'title');
  assert.equal(fixBarFor({ ...base, id: 'cover', level: 'blocking', canCover: false }), null);
  assert.equal(fixBarFor({ ...base, id: 'account', level: 'blocking' }), null);
  // 【待補充】 left: only the author fixes it, so no AI button; an AI result to undo keeps its bar.
  assert.equal(fixBarFor({ ...base, id: 'body', level: 'blocking', placeholders: 2 }), null);
  assert.equal(fixBarFor({ ...base, id: 'title', level: 'blocking', placeholders: 1 }), null);
  assert.equal(
    fixBarFor({ ...base, id: 'title', level: 'blocking', placeholders: 1, ran: true }),
    'title',
  );
  assert.equal(fixBarFor({ ...base, id: 'images', level: 'blocking' }), null);
});

void test('the body row is the work description only for an image post on 小紅書', () => {
  const base = { canCover: true, ran: false };
  assert.equal(
    fixBarFor({ ...base, id: 'body', level: 'blocking', hasWorkDescription: false }),
    null,
  );
  assert.equal(
    fixBarFor({ ...base, id: 'body', level: 'blocking', hasWorkDescription: true }),
    'description',
  );
  assert.equal(fixBarFor({ ...base, id: 'body', level: 'ok', hasWorkDescription: true }), null);
});

// the idempotency key must stay within what the service takes (8-200 printable ASCII, no spaces)
void test('a batch of many slots gets a short key name the service accepts', () => {
  const slots = [
    'xiaohongshu:tags',
    'xiaohongshu:cover',
    'wechat_mp:summary',
    'wechat_mp:tags',
    'wechat_mp:cover',
    'douyin:summary',
    'douyin:tags',
    'douyin:cover',
    'wechat_channels:summary',
    'wechat_channels:tags',
    'wechat_channels:cover',
    'work:description',
  ];
  const name = batchKeyName(slots);
  assert.ok(name.length <= 60);
  assert.match(name, /^[\x21-\x7e]+$/u);
  assert.equal(name, batchKeyName(slots));
  assert.notEqual(name, batchKeyName(slots.slice(1)));
  assert.equal(batchKeyName(['douyin:tags']), 'douyin:tags');
});

void test('a check the App does not know gets no AI bar', () => {
  assert.equal(
    fixBarFor({
      id: 'placeholders',
      level: 'blocking',
      hasWorkDescription: false,
      canCover: true,
      ran: false,
    }),
    null,
  );
});

// the create page's requests
void test('a draft is asked against the empty revision with the length and brief', () => {
  assert.deepEqual(
    buildDraftRequest({
      provider: 'openai',
      model: 'm',
      baseRevision: 'rev-1',
      brief: '  写给新手  ',
      length: 'long',
    }),
    {
      provider: 'openai',
      model: 'm',
      mode: 'draft',
      base_revision: 'rev-1',
      target_chars: 1500,
      instruction: '写给新手',
    },
  );
  const bare = buildDraftRequest({
    provider: 'openai',
    baseRevision: 'r',
    brief: ' ',
    length: 'short',
  });
  assert.equal('instruction' in bare, false);
  assert.equal(bare.target_chars, 300);
});

void test('a rewrite takes the selection only when there is one, and continue never does', () => {
  const base = { provider: 'openai' as const };
  assert.equal(
    'selection' in buildDocRequest({ ...base, action: 'polish', selection: null }),
    false,
  );
  assert.equal(
    'selection' in buildDocRequest({ ...base, action: 'polish', selection: { start: 4, end: 4 } }),
    false,
  );
  assert.deepEqual(
    buildDocRequest({ ...base, action: 'shorten', selection: { start: 2, end: 9 } }).selection,
    {
      start: 2,
      end: 9,
    },
  );
  const more = buildDocRequest({ ...base, action: 'continue', selection: { start: 2, end: 9 } });
  assert.equal('selection' in more, false);
  assert.equal(more.target_chars, 300);
  assert.equal(buildDocRequest({ ...base, action: 'tone', tone: '亲切' }).tone, '亲切');
});

void test('the work title is optimized in place with no platform fields', () => {
  const request = buildTitleRequest({
    platform: 'xiaohongshu',
    workRevision: 'rev-2',
    provider: 'openai',
  });
  assert.deepEqual(request.targets, []);
  assert.deepEqual(request.work_fields, ['title']);
  assert.equal(request.base_revision, 'rev-2');
  assert.equal(request.instruction, 'optimize');
  assert.equal(request.explicit, true);
});

void test('written characters leave out punctuation and spaces', () => {
  assert.equal(writtenChars('你好， 世界！ ab'), 5);
});

// 「停止」: what the job wrote stays, the rest goes back to how it was (never shown as failed)
void test('a stopped job keeps what it wrote and drops the slots it never reached', () => {
  const names = ['douyin:title', 'douyin:tags'];
  const stopped = slotStatesFromJob(
    job('s', {
      status: 'cancelled',
      progress: {
        fields: [
          { field: 'title', platform: 'douyin', status: 'written' },
          { field: 'tags', platform: 'douyin', status: 'pending' },
        ],
      },
    } as never),
    names,
  );
  assert.equal(stopped.finished, true);
  assert.equal(stopped.next['douyin:title']?.status, 'done');
  assert.equal(stopped.next['douyin:tags'], undefined);
  assert.deepEqual(stopped.dropped, ['douyin:tags']);
  const none = slotStatesFromJob(job('n', { status: 'cancelled' }), names);
  assert.deepEqual(none.dropped, names);
  assert.deepEqual(none.next, {});
});

// 「AI 補齊 N 項」 on a picture or video work's create page
void test('the create page fills only the empty own fields, and asks to upload a video only when told yes', () => {
  assert.deepEqual(emptyWorkFields({ title: '阳台收成', description: '  ' }), ['description']);
  assert.deepEqual(emptyWorkFields({ title: '', description: '' }), ['title', 'description']);
  assert.deepEqual(emptyWorkFields({ title: 'a', description: 'b' }), []);
  const base = {
    platform: 'douyin' as const,
    workRevision: 'r1',
    fields: ['description' as const],
    provider: 'openai' as const,
  };
  const plain = buildWorkFillRequest(base);
  assert.equal(plain.only_empty, true);
  assert.deepEqual(plain.work_fields, ['description']);
  assert.equal(plain.analyze_video, undefined);
  assert.deepEqual(buildWorkFillRequest({ ...base, analyze: true }).analyze_video, {
    upload_confirmed: true,
  });
  assert.equal(runErrorKey('source_unavailable', false), 'source_gone');
});

void test('credits left out of a description are said so', () => {
  assert.equal(
    fieldOutcome({ field: 'summary', status: 'written', credits: 'left_out' })?.key,
    'written_credits_left_out',
  );
  assert.equal(
    fieldOutcome({ field: 'summary', status: 'written', credits: 'added' })?.key,
    'written',
  );
});

void test('a stop request that does not get through is reported, one that finds the job over is not', async () => {
  const gone = (err: unknown): boolean => err instanceof Error && err.message === 'gone';
  assert.equal(await requestStop(() => Promise.resolve({}), 'j1', gone), 'ok');
  assert.equal(await requestStop(() => Promise.reject(new Error('gone')), 'j1', gone), 'ok');
  assert.equal(await requestStop(() => Promise.reject(new Error('offline')), 'j1', gone), 'failed');
});

void test('shortening the shared description is announced and never part of fill-all', () => {
  const long = '字'.repeat(1010);
  assert.deepEqual(descriptionAction('', 1000), {
    kind: 'fill',
    limit: null,
    rewritesDraft: false,
  });
  assert.deepEqual(descriptionAction(long, 1000), {
    kind: 'shorten',
    limit: 1000,
    rewritesDraft: true,
  });
  assert.equal(descriptionAction('短短的一段', 1000).rewritesDraft, true);
  assert.equal(descriptionInFillAll(''), true);
  assert.equal(descriptionInFillAll(long), false);
  assert.equal(descriptionInFillAll('一段话'), false);
  const req = buildDescriptionRequest({
    platform: 'xiaohongshu',
    workRevision: 'r1',
    hasText: true,
    shorten: 1000,
    provider: 'openai',
  });
  assert.equal(req.instruction, 'shorten');
  assert.equal(req.target_chars, 1000);
});

void test('layout_lost says nothing was written and offers only another try', () => {
  const outcome = fieldOutcome({
    field: 'summary',
    status: 'failed',
    error_code: 'layout_lost',
    candidate: '一整行',
  });
  assert.ok(outcome !== null);
  assert.equal(outcome.key, 'layout_lost');
  assert.equal(outcome.tone, 'bad');
  // No candidate travels with it, so no 「用這句」 can be drawn.
  assert.equal(outcome.candidate, undefined);
});

void test('content_lost says nothing was written and offers only another try', () => {
  const outcome = fieldOutcome({
    field: 'summary',
    status: 'failed',
    error_code: 'content_lost',
    candidate: '被刪光的版本',
  });
  assert.ok(outcome !== null);
  assert.equal(outcome.key, 'content_lost');
  assert.equal(outcome.tone, 'bad');
  assert.equal(outcome.candidate, undefined);
});

void test('a rewrite that comes back as the text that was sent is told apart', () => {
  assert.equal(rewriteUnchanged('# 題\n\n正文\n', '# 題\n\n正文\n'), true);
  assert.equal(rewriteUnchanged('# 題\n\n正文\n', '# 題\n\n改過的正文\n'), false);
});
