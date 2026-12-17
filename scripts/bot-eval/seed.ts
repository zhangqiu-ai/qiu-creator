// Fills an empty home with the library (library.ts), by living through it:
// the clock is set to each moment in turn and the change made through the
// HTTP API, so every time, revision and publish record is the service's own.
// Run by harness.ts as its own process with clock.mjs preloaded.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createClient } from '../../packages/api-client/src/index.js';
import type { Platform } from '../../packages/contracts/src/index.js';
import { MemorySecretStore } from '../../services/mac-server/src/ai/secret-store.js';
import { buildServer } from '../../services/mac-server/src/index.js';
import { fixedPower } from '../../services/mac-server/src/power/power-source.js';
import { noWakeLocks } from '../../services/mac-server/src/power/sleep-guard.js';
import { MemoryPublishSecretStore } from '../../services/mac-server/src/publishing/secrets.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { setClock } from './clock.mjs';
import type { SeedIds } from './harness.js';
import {
  AI_SPENDING,
  ASSETS,
  at,
  AUTHOR_ZONE,
  historyOf,
  MEMORIES,
  NOW,
  PROJECTS,
  REMINDERS,
  WORKS,
  type WorkSpec,
} from './library.js';
import { databaseOf } from './snapshot.js';

const home = process.env['CREATORHUB_HOME'] ?? '';
const token = process.env['CREATORHUB_TOKEN'] ?? '';
const start = at('07-01 08:00');
setClock(start);

const server = await buildServer({
  config: { home, token },
  ffprobe: null,
  ffmpeg: null,
  backups: { schedule: false },
  sleep: { provider: noWakeLocks },
  ai: { secrets: new MemorySecretStore(), start: false },
  publishing: { secrets: new MemoryPublishSecretStore(), start: false },
  relay: { disabled: true, tunnel: null, secrets: new MemoryPublishSecretStore() },
  assetSearch: { ocr: null, start: false },
  semantic: { factory: null, power: fixedPower('unknown'), start: false },
});
const baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
const client = createClient({ baseUrl, token });

const ids: SeedIds = {
  works: {},
  projects: {},
  groups: {},
  assets: {},
  memories: {},
  reminders: {},
};
const must = (map: Record<string, string>, key: string): string => {
  const id = map[key];
  if (id === undefined) throw new Error(`not seeded yet: ${key}`);
  return id;
};

for (const p of PROJECTS) {
  const made = await client.projects.create({ name: p.name });
  ids.projects[p.key] = made.id;
  for (const g of p.groups ?? [])
    ids.groups[g.key] = (
      await client.projects.createGroup(made.id, { name: g.name, ordered: g.ordered })
    ).id;
}
for (const a of ASSETS) {
  const { asset } = await client.assets.upload({
    data: await pngBytes(640, 480, a.color),
    filename: a.name,
  });
  ids.assets[a.key] = asset.id;
}

// ---- The works, all their changes in order of time ------------------------------------

type Step = { at: number; work: WorkSpec; run: () => Promise<unknown> };
const base = async (work: WorkSpec): Promise<string> =>
  (await client.works.get(must(ids.works, work.key))).current_revision_id;
const steps: Step[] = WORKS.flatMap((work) =>
  historyOf(work).map((h): Step => {
    switch (h.do) {
      case 'create':
        return {
          at: h.at,
          work,
          run: async () => {
            const typed = work.type === 'image' || work.type === 'video';
            const made = await client.works.create({
              title: work.title,
              type: work.type,
              tags: work.tags ?? [],
              source: 'mac-app',
              project_ids: (work.projects ?? []).map((p) => must(ids.projects, p)),
              ...(typed ? { description: work.body } : { markdown: work.body }),
            });
            ids.works[work.key] = made.id;
          },
        };
      case 'status':
        return {
          at: h.at,
          work,
          run: async () =>
            client.works.patch(must(ids.works, work.key), {
              base_revision: await base(work),
              ...(h.status === undefined ? {} : { status: h.status }),
            }),
        };
      case 'edit':
        // Writes the same text again: only the time of the last edit changes.
        return {
          at: h.at,
          work,
          run: async () =>
            client.works.patch(must(ids.works, work.key), {
              base_revision: await base(work),
              title: work.title,
            }),
        };
      case 'trash':
        return {
          at: h.at,
          work,
          run: async () =>
            client.works.trash(must(ids.works, work.key), { base_revision: await base(work) }),
        };
    }
  }),
).sort((a, b) => a.at - b.at);
for (const step of steps) {
  setClock(step.at);
  await step.run();
}

// ---- Groups and platform fields: no work's time of change moves -------------------------

setClock(at('12-15 23:55'));
for (const p of PROJECTS.filter((x) => x.archived !== true))
  for (const g of p.groups ?? []) {
    const members = WORKS.filter((w) => w.group === g.key).sort(
      (a, b) => at(a.created) - at(b.created),
    );
    await client.projects.assignGroup(must(ids.projects, p.key), {
      group_id: must(ids.groups, g.key),
      work_ids: members.map((w) => must(ids.works, w.key)),
    });
  }
for (const work of WORKS) {
  const platforms = new Set<Platform>([
    ...(Object.keys(work.summary ?? {}) as Platform[]),
    ...(Object.keys(work.cover ?? {}) as Platform[]),
    ...(Object.keys(work.platformTitle ?? {}) as Platform[]),
  ]);
  for (const platform of platforms) {
    const cover = work.cover?.[platform];
    const title = work.platformTitle?.[platform];
    const summary = platform === 'xiaohongshu' ? undefined : work.summary?.[platform];
    await client.variants.patch(must(ids.works, work.key), platform, {
      base_revision: 0,
      ...(title === undefined ? {} : { title }),
      ...(summary === undefined ? {} : { summary }),
      ...(cover === undefined ? {} : { cover: { asset_id: must(ids.assets, cover) } }),
    });
  }
}

// ---- Projects put away, memories, reminders ------------------------------------------------

setClock(at('12-01 09:00'));
for (const p of PROJECTS.filter((x) => x.archived === true)) {
  const id = must(ids.projects, p.key);
  const { revision } = await client.projects.get(id);
  await client.projects.patch(id, { base_revision: revision, archived: true });
}
for (const m of MEMORIES) {
  const before = new Set((await client.memory.list()).items.map((i) => i.id));
  const state = await client.memory.apply({
    op: 'remember',
    scope: m.scope,
    content: m.content,
    ...('project' in m ? { scope_id: must(ids.projects, m.project) } : {}),
  });
  const added = state.items.find((i) => !before.has(i.id));
  if (added === undefined) throw new Error(`memory not saved: ${m.key}`);
  ids.memories[m.key] = added.id;
}
setClock(at('12-14 09:00'));
for (const r of REMINDERS) {
  const goals = await client.reminders.apply({ type: 'create_goal', title: r.title });
  const goal = goals.goals.find((g) => g.title === r.title);
  if (goal === undefined) throw new Error(`goal not saved: ${r.key}`);
  const state = await client.reminders.apply({
    type: 'create_rule',
    goal_id: goal.id,
    trigger: r.trigger,
    timezone: process.env['BOT_EVAL_ZONE'] ?? AUTHOR_ZONE,
    condition: 'always',
    channels: ['mac', 'mobile'],
    cooldown_minutes: 0,
    authorized: true,
  });
  const rule = state.rules.find((x) => x.goal_id === goal.id);
  if (rule === undefined) throw new Error(`rule not saved: ${r.key}`);
  ids.reminders[r.key] = rule.id;
  if (r.paused === true)
    await client.reminders.apply({ type: 'authorize', rule_id: rule.id, authorized: false });
}

setClock(Date.parse(NOW));
await server.app.close();

// Works published before the service recorded when: take the record out, as an
// old library has it. There is no API for this, and none is wanted.
const db = new DatabaseSync(databaseOf(home));
for (const work of WORKS.filter((w) => w.noRecord === true)) {
  const id = must(ids.works, work.key);
  db.prepare("DELETE FROM reminder_events WHERE kind = 'published' AND subject = ?").run(id);
  db.prepare("DELETE FROM change_log WHERE entity = 'work' AND entity_id = ?").run(id);
}
// What AI cost before: no API writes past jobs, and none may be paid for here.
const job = db.prepare(
  `INSERT INTO ai_jobs (id, provider, model, action, status, usage, cost_estimate, usage_month, created_at, updated_at)
   VALUES (?, ?, ?, 'rewrite', 'succeeded', '{"input_tokens":8000,"output_tokens":6400}', ?, ?, ?, ?)`,
);
for (const s of AI_SPENDING)
  for (let i = 0; i < s.jobs; i += 1) {
    const time = new Date(at(`${s.month}-02 10:00`) + i * 3_600_000).toISOString();
    job.run(randomUUID(), s.provider, s.model, s.usd / s.jobs, s.month, time, time);
  }
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();
fs.writeFileSync(path.join(home, 'bot-eval-ids.json'), JSON.stringify(ids));
