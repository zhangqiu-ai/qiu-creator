import fs from 'node:fs';
import path from 'node:path';
import { ApiError, createClient } from '@qiu-creator/api-client';
import { WECHAT_LAYOUT_THEMES, type ChangeEvent } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { migrations, WECHAT_LAYOUT_THEME_ROLLBACK_SQL } from '../src/db/migrations.js';
import { authHeaders, makeTempHome, startTestServer, type TestServer } from './helpers.js';

/** QC-136: 公眾號排版主題 per work and the last picked one. Temporary CREATORHUB_HOME; no network. */

const servers: TestServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start(): Promise<TestServer> {
  const s = await startTestServer({ jobs: { start: false } });
  servers.push(s);
  return s;
}

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

const themeOf = (v: {
  layout_theme: string | null;
  layout_theme_effective: string | null;
  layout_theme_source: string | null;
}) => [v.layout_theme, v.layout_theme_effective, v.layout_theme_source];

describe('公眾號 layout theme (QC-136)', () => {
  it('defaults to 素箋; each of the four themes and null can be written, with history and events', async () => {
    const s = await start();
    const work = await s.client.works.create({ title: '京都', markdown: '# 京都\n\n第一段。\n' });
    expect(await s.client.settings.wechatLayoutTheme()).toEqual({
      theme: null,
      effective: 'sujian',
      updated_at: null,
    });
    const views = (await s.client.variants.list(work.id)).items;
    expect(views.map((v) => [v.platform, ...themeOf(v)])).toEqual([
      ['xiaohongshu', null, null, null],
      ['wechat_mp', null, 'sujian', 'default'],
      ['douyin', null, null, null],
      ['wechat_channels', null, null, null],
    ]);

    let revision = 0;
    for (const theme of WECHAT_LAYOUT_THEMES) {
      const v = await s.client.variants.patch(work.id, 'wechat_mp', {
        base_revision: revision,
        layout_theme: theme,
      });
      expect(themeOf(v)).toEqual([theme, theme, 'override']);
      expect(v.revision).toBe(revision + 1);
      revision = v.revision;
    }
    // The same theme again changes nothing.
    const same = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: revision,
      layout_theme: 'moxian',
    });
    expect(same.revision).toBe(revision);

    // null follows the last pick again (the owner's last write: 墨線).
    const follow = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: revision,
      layout_theme: null,
    });
    expect(themeOf(follow)).toEqual([null, 'moxian', 'preference']);
    expect(follow.exists).toBe(true);

    const history = (await s.client.variants.revisions(work.id, 'wechat_mp')).items;
    expect(history.map((r) => r.overrides?.layout_theme)).toEqual([
      null,
      'moxian',
      'liubai',
      'qingdan',
      'sujian',
    ]);
    const events = s.feed
      .since(0)
      .filter((e: ChangeEvent) => e.action === 'work.variant_changed' && e.entity_id === work.id);
    expect(events.map((e) => e.data['fields'])).toEqual(Array(5).fill(['layout_theme']));

    // Dropping every override drops the theme too.
    await s.client.variants.remove(work.id, 'wechat_mp', follow.revision);
    expect(themeOf(await s.client.variants.get(work.id, 'wechat_mp'))).toEqual([
      null,
      'moxian',
      'preference',
    ]);
  });

  it('new works follow the theme the owner picked last; agents do not change it', async () => {
    const s = await start();
    const a = await s.client.works.create({ title: 'A', markdown: 'A\n' });
    const b = await s.client.works.create({ title: 'B', markdown: 'B\n' });
    await s.client.variants.patch(a.id, 'wechat_mp', { base_revision: 0, layout_theme: 'liubai' });
    const setting = await s.client.settings.wechatLayoutTheme();
    expect(setting).toMatchObject({ theme: 'liubai', effective: 'liubai' });
    expect(setting.updated_at).not.toBeNull();

    // A work without its own theme, existing or new, renders with the last pick.
    expect(themeOf(await s.client.variants.get(b.id, 'wechat_mp'))).toEqual([
      null,
      'liubai',
      'preference',
    ]);
    const c = await s.client.works.create({ title: 'C', markdown: 'C\n' });
    expect(themeOf(await s.client.variants.get(c.id, 'wechat_mp'))).toEqual([
      null,
      'liubai',
      'preference',
    ]);

    // An agent's theme is that work's own; the user's pick stays.
    const t = s.tokens.create({ name: 'agent', scopes: ['read', 'write'] });
    const agent = createClient({ baseUrl: s.baseUrl, token: t.secret });
    const set = await agent.variants.patch(b.id, 'wechat_mp', {
      base_revision: 0,
      layout_theme: 'qingdan',
    });
    expect(themeOf(set)).toEqual(['qingdan', 'qingdan', 'override']);
    expect((await s.client.settings.wechatLayoutTheme()).theme).toBe('liubai');
    // Agents may read the setting (any GET needs read).
    expect((await agent.settings.wechatLayoutTheme()).theme).toBe('liubai');

    // The owner choosing the theme a work already has still makes it the pick.
    await s.client.variants.patch(b.id, 'wechat_mp', { base_revision: 1, layout_theme: 'qingdan' });
    expect((await s.client.settings.wechatLayoutTheme()).theme).toBe('qingdan');
  });

  it('only 公眾號 takes a theme; unknown ids, a stale base and a missing base are refused', async () => {
    const s = await start();
    const work = await s.client.works.create({ title: 'T', markdown: 'T\n' });
    for (const platform of ['xiaohongshu', 'douyin', 'wechat_channels'] as const) {
      const err = await apiError(
        s.client.variants.patch(work.id, platform, { base_revision: 0, layout_theme: 'sujian' }),
      );
      expect(err.status).toBe(400);
      expect(err.code).toBe('validation_error');
      expect((await s.client.variants.get(work.id, platform)).exists).toBe(false);
    }
    const res = await fetch(`${s.baseUrl}/api/v1/works/${work.id}/variants/wechat_mp`, {
      method: 'PATCH',
      headers: { ...authHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ base_revision: 0, layout_theme: 'classic' }),
    });
    expect(res.status).toBe(400);

    const v1 = await s.client.variants.patch(work.id, 'wechat_mp', {
      base_revision: 0,
      layout_theme: 'qingdan',
    });
    const stale = await apiError(
      s.client.variants.patch(work.id, 'wechat_mp', { base_revision: 0, layout_theme: 'moxian' }),
    );
    expect(stale.status).toBe(409);
    expect(stale.code).toBe('revision_conflict');
    expect((await s.client.variants.get(work.id, 'wechat_mp')).layout_theme).toBe('qingdan');

    const noBase = await fetch(`${s.baseUrl}/api/v1/works/${work.id}/variants/wechat_mp`, {
      method: 'PATCH',
      headers: { ...authHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ layout_theme: 'moxian' }),
    });
    expect(noBase.status).toBe(428);
    // If-Match works like base_revision.
    const viaHeader = await fetch(`${s.baseUrl}/api/v1/works/${work.id}/variants/wechat_mp`, {
      method: 'PATCH',
      headers: {
        ...authHeaders(),
        'content-type': 'application/json',
        'if-match': `"${String(v1.revision)}"`,
      },
      body: JSON.stringify({ layout_theme: 'moxian' }),
    });
    expect(viaHeader.status).toBe(200);
    expect((await s.client.variants.get(work.id, 'wechat_mp')).layout_theme).toBe('moxian');
  });
});

describe('migration 0025 rollback', () => {
  it('drops the theme columns only, keeps the last pick, and re-applies', () => {
    const home = makeTempHome();
    dirs.push(home);
    const upTo0025 = migrations.filter((m) => m.id <= '0025');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo0025);
    try {
      const now = '2026-11-29T00:00:00.000Z';
      db.prepare(
        `INSERT INTO works (id, title, type, status, source, storage_mode, source_path,
           current_revision_id, created_at, updated_at)
         VALUES ('w1', 'W', 'article', 'drafting', 'mac-app', 'managed', 'works/w1.md', 'r1', ?, ?)`,
      ).run(now, now);
      db.prepare(
        `INSERT INTO platform_variants (id, work_id, platform, revision, created_at, updated_at,
           title, body, overrides_ready, layout_theme)
         VALUES ('v1', 'w1', 'wechat_mp', 1, ?, ?, '', '', 1, 'liubai')`,
      ).run(now, now);
      expect(() =>
        db.prepare("UPDATE platform_variants SET layout_theme = 'classic' WHERE id = 'v1'").run(),
      ).toThrow(/CHECK/);
      db.prepare(
        "INSERT INTO app_settings (key, value, updated_at) VALUES ('wechat_layout_theme', 'liubai', ?)",
      ).run(now);

      db.exec(WECHAT_LAYOUT_THEME_ROLLBACK_SQL);
      const cols = (table: string) =>
        db
          .prepare<[], { name: string }>(`PRAGMA table_info(${table})`)
          .all()
          .map((c) => c.name);
      expect(cols('platform_variants')).not.toContain('layout_theme');
      expect(cols('platform_variant_revisions')).not.toContain('layout_theme');
      expect(
        db.prepare<[], { revision: number }>('SELECT revision FROM platform_variants').get(),
      ).toEqual({ revision: 1 });
      expect(
        db
          .prepare<[], { value: string }>(
            "SELECT value FROM app_settings WHERE key = 'wechat_layout_theme'",
          )
          .get(),
      ).toEqual({ value: 'liubai' });

      expect(runMigrations(db, upTo0025)).toEqual(['0025']);
      expect(cols('platform_variants')).toContain('layout_theme');
      expect(cols('platform_variant_revisions')).toContain('layout_theme');
    } finally {
      db.close();
    }
  });
});
