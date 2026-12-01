import fs from 'node:fs';
import path from 'node:path';
import { ApiError, createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  AI_NOTICE_VERSION,
  ExtractPublishDataResultSchema,
  type ExtractPublishDataResult,
  type Platform,
  type TokenScope,
} from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { migrations, VARIANT_REVISION_ACTOR_ROLLBACK_SQL } from '../src/db/migrations.js';
import { FakeAiServer, ok } from './fake-ai.js';
import { pngBytes } from './fixtures.js';
import { makeTempHome, startTestServer, type TestServer } from './helpers.js';

/**
 * QC-161 G5, G1, G2: agent marks and revision actors, the guarded undo, and
 * 同步到其他平台 with fill_empty／choose／dry_run. Fake AI; temporary home.
 */

const KEY = 'sk-proj-fake-sync-undo-0123456789';
const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const f of fakes.splice(0)) await f.stop();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10, timeoutMs: 2000 },
  });
  servers.push(s);
  await s.client.ai.setKey('openai', KEY);
  await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  return { s, fake };
}

const ALL: TokenScope[] = ['read', 'import', 'write', 'propose'];

function agent(s: TestServer): { client: CreatorHubClient; id: string } {
  const t = s.tokens.create({ name: 'sync agent', scopes: ALL });
  return { client: createClient({ baseUrl: s.baseUrl, token: t.secret }), id: t.token.id };
}

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

const json = (value: unknown) => ok('openai', JSON.stringify(value), 'gpt-5.5');

/** An article with one picture. */
async function article(s: TestServer) {
  const work = await s.client.works.create({
    title: 'Kyoto autumn',
    markdown: '# Kyoto\n\nRed.\n',
  });
  const pic = (
    await s.client.assets.upload({ filename: 'p.png', data: await pngBytes(1200, 800, '#00aa00') })
  ).asset;
  const { src } = await s.client.works.attachMedia(work.id, pic.id);
  const fresh = await s.client.works.get(work.id);
  const updated = await s.client.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown: `# Kyoto\n\nRed.\n\n![](${src})\n`,
  });
  return { work: updated, pic };
}

async function extract(
  s: TestServer,
  workId: string,
  platform: Platform,
): Promise<{ jobId: string; result: ExtractPublishDataResult }> {
  const { job } = await s.client.ai.extract(workId, { platform, provider: 'openai' });
  await s.ai.drain();
  const done = await s.client.ai.job(job.id);
  return { jobId: job.id, result: ExtractPublishDataResultSchema.parse(done.result?.json) };
}

const rev = async (s: TestServer, workId: string, platform: Platform) =>
  (await s.client.variants.get(workId, platform)).revision;

describe('agent marks and revision actors (QC-161 G5)', () => {
  it('marks an agent’s fields as the agent’s, records who wrote each revision, and AI leaves them alone', async () => {
    const { s, fake } = await start();
    const { work } = await article(s);
    const bot = agent(s);
    const byAgent = await bot.client.variants.patch(work.id, 'douyin', {
      base_revision: 0,
      tags: ['autumn'],
    });
    expect(byAgent.field_marks).toEqual({ tags: 'agent' });
    const byOwner = await s.client.variants.patch(work.id, 'douyin', {
      base_revision: byAgent.revision,
      summary: 'mine',
    });
    expect(byOwner.field_marks).toEqual({ tags: 'agent', summary: 'user' });

    fake.script('openai', json({ title: 'AI title' }));
    const { result, jobId } = await extract(s, work.id, 'douyin');
    expect(result.fields.map((f) => [f.field, f.status, f.reason])).toEqual([
      ['title', 'written', null],
      ['summary', 'skipped', 'user_edited'],
      ['tags', 'skipped', 'user_edited'],
      ['cover', 'written', null],
    ]);

    const history = (await s.client.variants.revisions(work.id, 'douyin')).items;
    // Newest first: cover (ai), title (ai), summary (owner), tags (agent).
    expect(history.map((h) => [h.revision, h.source])).toEqual([
      [4, 'ai'],
      [3, 'ai'],
      [2, 'override'],
      [1, 'override'],
    ]);
    expect(history[0]).toMatchObject({ ai_job_id: jobId, actor: null });
    expect(history[2]?.actor).toEqual({ kind: 'owner' });
    expect(history[3]?.actor).toEqual({ kind: 'agent', token_id: bot.id, name: 'sync agent' });
  });
});

describe('undo (QC-161 G1)', () => {
  it('undoes an AI run but keeps the field the user changed since', async () => {
    const { s, fake } = await start();
    const { work } = await article(s);
    fake.script(
      'openai',
      json({ title: 'AI title' }),
      json({ summary: 'AI summary' }),
      json({ tags: ['ai'] }),
    );
    const { jobId } = await extract(s, work.id, 'wechat_mp');
    const filled = await s.client.variants.get(work.id, 'wechat_mp');
    expect(filled.field_marks).toEqual({ title: 'ai', summary: 'ai', tags: 'ai', cover: 'ai' });
    const edited = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: filled.revision,
      summary: 'my summary',
    });

    const res = await s.client.variants.undo(work.id, {
      changes: [{ platform: 'wechat_mp', base_revision: edited.revision, ai_job_id: jobId }],
    });
    const [item] = res.items;
    expect(item?.fields).toEqual([
      { field: 'title', result: 'reverted' },
      { field: 'summary', result: 'kept_changed' },
      { field: 'tags', result: 'reverted' },
      { field: 'cover', result: 'reverted' },
    ]);
    expect(item?.written_revision).toBe(edited.revision + 1);
    expect(item?.variant).toMatchObject({
      title: work.title,
      title_source: 'work',
      summary: 'my summary',
      tags_source: 'work',
      cover_source: 'work',
      field_marks: { summary: 'user' },
    });
    const [latest] = (await s.client.variants.revisions(work.id, 'wechat_mp')).items;
    expect(latest).toMatchObject({ source: 'undo', actor: { kind: 'owner' } });

    // Undoing again changes nothing: nothing is written.
    const again = await s.client.variants.undo(work.id, {
      changes: [
        { platform: 'wechat_mp', base_revision: item?.written_revision ?? 0, ai_job_id: jobId },
      ],
    });
    expect(again.items[0]).toMatchObject({ written_revision: null, error: null });
    expect(again.items[0]?.fields.map((f) => f.result)).toEqual([
      'same',
      'kept_changed',
      'same',
      'same',
    ]);
  });

  it('undoes a sync on several platforms, one field if asked; a stale platform alone is reported', async () => {
    const { s } = await start();
    const { work } = await article(s);
    await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      title: 'Source title',
      tags: ['a', 'b'],
    });
    const synced = await s.client.variants.apply(work.id, {
      from: 'wechat_mp',
      fields: ['title', 'tags'],
      mode: 'fill_empty',
      targets: [
        { platform: 'xiaohongshu', base_revision: 0 },
        { platform: 'douyin', base_revision: 0 },
      ],
    });
    const [xhs, dy] = synced.items;
    expect(xhs?.written_revision).toBe(1);
    expect(dy?.written_revision).toBe(1);
    // The user then edits 小紅書's tags; 抖音 is changed by someone else after.
    await s.client.variants.patch(work.id, 'xiaohongshu', { base_revision: 1, tags: ['mine'] });
    await s.client.variants.patch(work.id, 'douyin', { base_revision: 1, summary: 'later' });

    const res = await s.client.variants.undo(work.id, {
      changes: [
        { platform: 'xiaohongshu', base_revision: 2, write_revision: 1 },
        { platform: 'douyin', base_revision: 1, write_revision: 1, fields: ['title'] },
      ],
    });
    expect(res.items[0]?.fields).toEqual([
      { field: 'title', result: 'reverted' },
      { field: 'tags', result: 'kept_changed' },
    ]);
    expect(res.items[0]?.variant).toMatchObject({ title_source: 'work', tags: ['mine'] });
    expect(res.items[1]).toMatchObject({ error: 'revision_conflict', variant: null, fields: [] });

    const fixed = await s.client.variants.undo(work.id, {
      changes: [{ platform: 'douyin', base_revision: 2, write_revision: 1, fields: ['title'] }],
    });
    expect(fixed.items[0]?.fields).toEqual([{ field: 'title', result: 'reverted' }]);
    expect(fixed.items[0]?.variant).toMatchObject({ title_source: 'work', tags: ['a', 'b'] });
  });

  it('rejects unknown writes, both or neither of write_revision and ai_job_id', async () => {
    const { s } = await start();
    const { work } = await article(s);
    await s.client.variants.patch(work.id, 'douyin', { base_revision: 0, title: 'x' });
    const missing = await apiError(
      s.client.variants.undo(work.id, {
        changes: [{ platform: 'douyin', base_revision: 1, write_revision: 9 }],
      }),
    );
    expect(missing.status).toBe(404);
    const noJob = await apiError(
      s.client.variants.undo(work.id, {
        changes: [
          {
            platform: 'douyin',
            base_revision: 1,
            ai_job_id: '00000000-0000-4000-8000-000000000000',
          },
        ],
      }),
    );
    expect(noJob.status).toBe(404);
    const noRow = await apiError(
      s.client.variants.undo(work.id, {
        changes: [{ platform: 'xiaohongshu', base_revision: 0, write_revision: 1 }],
      }),
    );
    expect(noRow.status).toBe(404);
    for (const change of [
      { platform: 'douyin' as const, base_revision: 1 },
      {
        platform: 'douyin' as const,
        base_revision: 1,
        write_revision: 1,
        ai_job_id: '00000000-0000-4000-8000-000000000000',
      },
    ]) {
      const bad = await apiError(s.client.variants.undo(work.id, { changes: [change] }));
      expect(bad.status).toBe(400);
    }
  });
});

describe('同步到其他平台 modes (QC-161 G2)', () => {
  async function setup() {
    const { s } = await start();
    const { work, pic } = await article(s);
    await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      title: 'Source title',
      summary: 'Source summary',
      tags: ['a', 'b'],
      cover: { asset_id: pic.id },
    });
    // 抖音: the user's title, an agent's tags, an AI summary; the cover follows the work.
    await s.client.variants.patch(work.id, 'douyin', { base_revision: 0, title: 'My title' });
    await agent(s).client.variants.patch(work.id, 'douyin', { base_revision: 1, tags: ['bot'] });
    return { s, work };
  }

  it('fill_empty writes only blank fields, marks them, and records the sync', async () => {
    const { s, work } = await setup();
    const res = await s.client.variants.apply(work.id, {
      from: 'wechat_mp',
      fields: ['title', 'summary', 'tags', 'cover'],
      mode: 'fill_empty',
      targets: [{ platform: 'douyin', base_revision: 2 }],
    });
    const [dy] = res.items;
    expect(dy?.fields.map((f) => [f.field, f.result, f.reason])).toEqual([
      ['title', 'skipped', 'kept_existing'],
      ['summary', 'applied', null],
      ['tags', 'skipped', 'kept_existing'],
      ['cover', 'adjusted', 'cover_recropped'],
    ]);
    expect(dy?.written_revision).toBe(3);
    expect(dy?.variant).toMatchObject({
      title: 'My title',
      summary: 'Source summary',
      tags: ['bot'],
      cover_source: 'override',
      field_marks: { title: 'user', tags: 'agent', summary: 'user', cover: 'user' },
    });
    const [latest] = (await s.client.variants.revisions(work.id, 'douyin')).items;
    expect(latest).toMatchObject({
      revision: 3,
      source: 'sync',
      applied_from: 'wechat_mp',
      actor: { kind: 'owner' },
    });
  });

  it('choose replaces only what was decided; the rest of the filled fields are kept', async () => {
    const { s, work } = await setup();
    const res = await s.client.variants.apply(work.id, {
      from: 'wechat_mp',
      fields: ['title', 'tags', 'summary'],
      mode: 'choose',
      decisions: [
        { platform: 'douyin', field: 'title', action: 'replace' },
        { platform: 'douyin', field: 'tags', action: 'keep' },
      ],
      targets: [{ platform: 'douyin', base_revision: 2 }],
    });
    expect(res.items[0]?.fields.map((f) => [f.field, f.result, f.reason])).toEqual([
      ['title', 'applied', null],
      ['tags', 'skipped', 'kept_existing'],
      ['summary', 'applied', null],
    ]);
    expect(res.items[0]?.variant).toMatchObject({
      title: 'Source title',
      tags: ['bot'],
      summary: 'Source summary',
    });
  });

  it('dry_run writes nothing and shows each field’s state', async () => {
    const { s, work } = await setup();
    const res = await s.client.variants.apply(work.id, {
      from: 'wechat_mp',
      fields: ['title', 'tags', 'summary'],
      mode: 'fill_empty',
      dry_run: true,
      targets: [
        { platform: 'douyin', base_revision: 2 },
        { platform: 'xiaohongshu', base_revision: 0 },
      ],
    });
    expect(res.dry_run).toBe(true);
    expect(await rev(s, work.id, 'douyin')).toBe(2);
    expect(await rev(s, work.id, 'xiaohongshu')).toBe(0);
    const [dy, xhs] = res.items;
    expect(dy?.written_revision).toBeNull();
    expect(dy?.fields).toEqual([
      {
        field: 'title',
        result: 'skipped',
        reason: 'kept_existing',
        blank: false,
        mark: 'user',
        current: 'My title',
        incoming: 'Source title',
      },
      {
        field: 'tags',
        result: 'skipped',
        reason: 'kept_existing',
        blank: false,
        mark: 'agent',
        current: ['bot'],
        incoming: ['a', 'b'],
      },
      {
        field: 'summary',
        result: 'applied',
        reason: null,
        blank: true,
        mark: null,
        current: null,
        incoming: 'Source summary',
      },
    ]);
    expect(xhs?.fields.find((f) => f.field === 'summary')).toMatchObject({
      result: 'skipped',
      reason: 'no_summary',
      blank: true,
      incoming: null,
    });
  });

  it('without mode still replaces everything (older clients); decisions need choose', async () => {
    const { s, work } = await setup();
    const res = await s.client.variants.apply(work.id, {
      from: 'wechat_mp',
      fields: ['title', 'tags'],
      targets: [{ platform: 'douyin', base_revision: 2 }],
    });
    expect(res.items[0]?.variant).toMatchObject({ title: 'Source title', tags: ['a', 'b'] });
    expect(res.dry_run).toBeUndefined();
    const bad = await apiError(
      s.client.variants.apply(work.id, {
        from: 'wechat_mp',
        fields: ['title'],
        mode: 'fill_empty',
        decisions: [{ platform: 'douyin', field: 'title', action: 'replace' }],
        targets: [{ platform: 'douyin', base_revision: 3 }],
      }),
    );
    expect(bad.status).toBe(400);
  });

  it('an agent’s sync marks the fields as the agent’s', async () => {
    const { s, work } = await setup();
    const res = await agent(s).client.variants.apply(work.id, {
      from: 'wechat_mp',
      fields: ['title'],
      mode: 'fill_empty',
      targets: [{ platform: 'wechat_channels', base_revision: 0 }],
    });
    expect(res.items[0]?.variant?.field_marks).toEqual({ title: 'agent' });
    const [latest] = (await s.client.variants.revisions(work.id, 'wechat_channels')).items;
    expect(latest).toMatchObject({ source: 'sync', actor: { kind: 'agent', name: 'sync agent' } });
  });
});

describe('migration 0031 rollback', () => {
  it('drops the new columns, turns agent marks into user marks, and re-applies', () => {
    const home = makeTempHome();
    dirs.push(home);
    const upTo = migrations.filter((m) => m.id <= '0031');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo);
    try {
      db.exec(
        `INSERT INTO works (id, title, type, status, source, storage_mode, source_path,
           current_revision_id, created_at, updated_at)
         VALUES ('w1', 't', 'article', 'drafting', 'test', 'managed', 'p', 'r1', 'x', 'x')`,
      );
      db.exec(
        `INSERT INTO platform_variants (id, work_id, platform, title, body, image_asset_ids, tags,
           revision, created_at, updated_at, field_marks, overrides_ready)
         VALUES ('v1', 'w1', 'douyin', '', '', '[]', '[]', 1, 'x', 'x', '{"tags":"agent"}', 1)`,
      );
      db.exec(
        `INSERT INTO platform_variant_revisions (variant_id, revision, source, title, body,
           image_asset_ids, tags, created_at, field_marks, overrides_format, actor)
         VALUES ('v1', 1, 'edit', '', '', '[]', '[]', 'x', '{"tags":"agent"}', 1, '{"kind":"owner"}')`,
      );
      db.exec(VARIANT_REVISION_ACTOR_ROLLBACK_SQL);
      const cols = db
        .prepare<[], { name: string }>('PRAGMA table_info(platform_variant_revisions)')
        .all()
        .map((c) => c.name);
      expect(cols).not.toContain('actor');
      expect(cols).not.toContain('applied_from');
      expect(cols).not.toContain('undo_of');
      expect(cols).toContain('ai_job_id');
      const marks = db
        .prepare<[], { field_marks: string }>('SELECT field_marks FROM platform_variants')
        .get();
      expect(marks?.field_marks).toBe('{"tags":"user"}');
      expect(runMigrations(db, upTo)).toEqual(['0031']);
    } finally {
      db.close();
    }
  });
});
