import fs from 'node:fs';
import { ApiError, createClient, videoUnderstandingOf } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeGeminiVideo } from './fake-gemini-video.js';
import { mp4Bytes } from './fixtures.js';
import { startTestServer, type TestServer } from './helpers.js';

/**
 * QC-161 G8: a video understanding title suggestion applied to a platform
 * title with `ai_job_id`: marked `ai`, a `source: ai` revision, undoable with
 * `POST …/variants/undo`. Fake Gemini; temporary home.
 */

const KEY = 'AIzaFakeVideoKey0123456789';
const servers: TestServer[] = [];
const fakes: FakeGeminiVideo[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const fake = new FakeGeminiVideo();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: {
      baseUrls: { gemini: fake.baseUrl() },
      retryBaseMs: 10,
      pollMs: 10,
      timeoutMs: 2000,
      video: { chunkBytes: 256 * 1024, pollMs: 10, processingTimeoutMs: 2000 },
    },
  });
  servers.push(s);
  await s.client.ai.setKey('gemini', KEY);
  await s.client.ai.consent('gemini', AI_NOTICE_VERSION);
  return s;
}

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

/** A video work with its video analysed; the job and its first title suggestion. */
async function analysedVideoWork(
  s: TestServer,
  name = 'walk.mp4',
  withWorkId = false,
  size = 300 * 1024,
) {
  const w = await s.client.works.create({ title: '雨天散步', type: 'video' });
  const v = (await s.client.assets.upload({ data: mp4Bytes(size), filename: name })).asset;
  s.db.prepare('UPDATE assets SET duration = 30 WHERE id = ?').run(v.id);
  await s.client.works.patch(w.id, { base_revision: w.current_revision_id, video_asset_id: v.id });
  const { job } = await s.client.ai.analyzeVideo(v.id, withWorkId ? { work_id: w.id } : {});
  await s.ai.drain();
  const done = await s.client.ai.job(job.id);
  expect(done.status).toBe('succeeded');
  const suggestion = videoUnderstandingOf(done)?.title_suggestions[0];
  if (suggestion === undefined) throw new Error('no title suggestion');
  return { work: w, jobId: job.id, suggestion };
}

describe('AI values applied to platform fields (QC-161 G8)', () => {
  it('marks the field ai, records the job, and undoes it by job or by revision', async () => {
    const s = await start();
    const { work, jobId, suggestion } = await analysedVideoWork(s);
    const v = await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      title: suggestion,
      ai_job_id: jobId,
    });
    expect(v).toMatchObject({ title: suggestion, field_marks: { title: 'ai' } });
    const [rev] = (await s.client.variants.revisions(work.id, 'douyin')).items;
    expect(rev).toMatchObject({
      revision: 1,
      source: 'ai',
      ai_job_id: jobId,
      actor: { kind: 'owner' },
    });
    expect(
      s.feed
        .since(0)
        .filter((e) => e.action === 'work.variant_changed')
        .at(-1)?.data,
    ).toMatchObject({ ai_job_id: jobId });

    const byJob = await s.client.variants.undo(work.id, {
      changes: [{ platform: 'douyin', base_revision: 1, ai_job_id: jobId }],
    });
    expect(byJob.items[0]?.fields).toEqual([{ field: 'title', result: 'reverted' }]);
    expect(byJob.items[0]?.variant).toMatchObject({ title_source: 'work', field_marks: {} });

    // Applied again on another platform, then undone by its revision.
    const again = await s.client.variants.patch(work.id, 'xiaohongshu', {
      base_revision: 0,
      title: suggestion,
      ai_job_id: jobId,
    });
    const byRevision = await s.client.variants.undo(work.id, {
      changes: [{ platform: 'xiaohongshu', base_revision: again.revision, write_revision: 1 }],
    });
    expect(byRevision.items[0]?.fields).toEqual([{ field: 'title', result: 'reverted' }]);
  });

  it('undo keeps a title the user changed after applying it', async () => {
    const s = await start();
    const { work, jobId, suggestion } = await analysedVideoWork(s);
    await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      title: suggestion,
      ai_job_id: jobId,
    });
    const mine = await s.client.variants.patch(work.id, 'douyin', {
      base_revision: 1,
      title: '我自己的',
    });
    expect(mine.field_marks).toEqual({ title: 'user' });
    const res = await s.client.variants.undo(work.id, {
      changes: [{ platform: 'douyin', base_revision: 2, ai_job_id: jobId }],
    });
    expect(res.items[0]).toMatchObject({
      written_revision: null,
      fields: [{ field: 'title', result: 'kept_changed' }],
    });
  });

  it('accepts a cached job made for the same video elsewhere; refuses other jobs, agents and stale bases', async () => {
    const s = await start();
    const first = await analysedVideoWork(s, 'a.mp4');
    // A different video (other bytes), analysed for its own work.
    const other = await analysedVideoWork(s, 'b.mp4', true, 320 * 1024);
    // A job for another work's video.
    const wrong = await apiError(
      s.client.variants.patch(first.work.id, 'douyin', {
        base_revision: 0,
        title: 'x',
        ai_job_id: other.jobId,
      }),
    );
    expect(wrong).toMatchObject({ status: 400, code: 'ai_job_not_acceptable' });
    const unknown = await apiError(
      s.client.variants.patch(first.work.id, 'douyin', {
        base_revision: 0,
        title: 'x',
        ai_job_id: '00000000-0000-4000-8000-000000000000',
      }),
    );
    expect(unknown.status).toBe(404);
    // An agent cannot mark its write as AI.
    const t = s.tokens.create({ name: 'bot', scopes: ['read', 'write'] });
    const bot = createClient({ baseUrl: s.baseUrl, token: t.secret });
    const denied = await apiError(
      bot.variants.patch(first.work.id, 'douyin', {
        base_revision: 0,
        title: 'x',
        ai_job_id: first.jobId,
      }),
    );
    expect(denied).toMatchObject({ status: 403, code: 'forbidden' });
    // Nothing was written by any of these.
    expect((await s.client.variants.get(first.work.id, 'douyin')).revision).toBe(0);
    // A stale base is still 409.
    const stale = await apiError(
      s.client.variants.patch(first.work.id, 'douyin', {
        base_revision: 3,
        title: 'x',
        ai_job_id: first.jobId,
      }),
    );
    expect(stale.status).toBe(409);

    // The same video in a second work reuses the cached job (made for the first work).
    const second = await s.client.works.create({ title: '另一個', type: 'video' });
    const firstVideo = (await s.client.works.get(first.work.id)).media?.video?.asset_id ?? '';
    await s.client.works.patch(second.id, {
      base_revision: second.current_revision_id,
      video_asset_id: firstVideo,
    });
    const cached = await s.client.ai.analyzeVideo(firstVideo, { work_id: second.id });
    expect(cached).toMatchObject({ cached: true });
    expect(cached.job.id).toBe(first.jobId);
    const ok = await s.client.variants.patch(second.id, 'douyin', {
      base_revision: 0,
      title: first.suggestion,
      ai_job_id: first.jobId,
    });
    expect(ok.field_marks).toEqual({ title: 'ai' });
  });
});
