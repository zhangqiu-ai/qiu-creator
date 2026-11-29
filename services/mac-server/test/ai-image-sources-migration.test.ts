import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { AI_IMAGE_SOURCES_ROLLBACK_SQL, migrations } from '../src/db/migrations.js';
import { makeTempHome } from './helpers.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('migration 0027 rollback (QC-139)', () => {
  it('drops the AI source records only, keeps the assets, and re-applies', () => {
    const home = makeTempHome();
    dirs.push(home);
    const upTo = migrations.filter((m) => m.id <= '0027');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo);
    try {
      const now = '2026-11-29T00:00:00.000Z';
      db.prepare(
        `INSERT INTO assets (id, kind, path, sha256, mime_type, bytes, origin, created_at)
         VALUES ('a1', 'image', 'library/a1.png', ?, 'image/png', 1, 'manual', ?)`,
      ).run('0'.repeat(64), now);
      db.prepare(
        `INSERT INTO asset_ai_sources (asset_id, job_id, candidate_index, work_id, provider, model,
           prompt, purpose, platform, aspect_ratio, generated_at)
         VALUES ('a1', 'j1', 0, NULL, 'new-api', 'm', 'p', 'cover', NULL, '1:1', ?)`,
      ).run(now);
      db.prepare(
        `INSERT INTO asset_ai_candidates (job_id, candidate_index, asset_id) VALUES ('j1', 0, 'a1')`,
      ).run();
      expect(() =>
        db
          .prepare(
            `INSERT INTO asset_ai_sources (asset_id, job_id, candidate_index, provider, model, prompt,
               purpose, aspect_ratio, generated_at) VALUES ('a1', 'j2', 0, 'x', 'm', 'p', 'banner', '1:1', ?)`,
          )
          .run(now),
      ).toThrow(/CHECK/);
      db.exec(AI_IMAGE_SOURCES_ROLLBACK_SQL);
      const tables = db
        .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((t) => t.name);
      expect(tables).not.toContain('asset_ai_sources');
      expect(tables).not.toContain('asset_ai_candidates');
      expect(db.prepare<[], { id: string }>('SELECT id FROM assets').all()).toEqual([{ id: 'a1' }]);
      expect(runMigrations(db, upTo)).toEqual(['0027']);
    } finally {
      db.close();
    }
  });
});
