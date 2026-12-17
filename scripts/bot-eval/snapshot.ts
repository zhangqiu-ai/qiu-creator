import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { CreatorHubClient } from '../../packages/api-client/src/index.js';
import type { Platform, ReminderTrigger } from '../../packages/contracts/src/index.js';

/**
 * Everything the author owns, read before and after each turn. Read through
 * the public API where there is one, so it does not change with the bot.
 */
export interface WorkState {
  title: string;
  type: string;
  status: string;
  tags: string[];
  /** Without the front matter of image and video works. */
  body: string;
  /** Project and group names. */
  projects: string[];
  group: string | null;
  trashed: boolean;
  revision: string;
  assets: string[];
  platforms: Partial<Record<Platform, PlatformState>>;
}
export interface PlatformState {
  revision: number;
  title: string | null;
  summary: string | null;
  tags: string | null;
  cover: string | null;
}
export interface ReminderState {
  title: string;
  trigger: ReminderTrigger;
  zone: string;
  on: boolean;
}
export interface State {
  works: Record<string, WorkState>;
  projects: Record<string, { name: string; archived: boolean }>;
  reminders: Record<string, ReminderState>;
  memories: Record<string, { content: string; scope: string }>;
  /** Digest of each other table the bot must leave alone. */
  guarded: Record<string, string>;
}

/** Tables with no question that may change them: accounts, devices, sends, settings, files. */
const GUARDED = [
  'publications',
  'publish_accounts',
  'publish_connections',
  'publish_relays',
  'paired_devices',
  'api_tokens',
  'mounts',
  'app_settings',
  'prompts',
  'assets',
  'proposals',
];
/** Bookkeeping that changes with use, not by a decision. */
const VOLATILE = new Set(['last_used_at', 'last_seen_at', 'updated_at']);

const strip = (markdown: string): string => markdown.replace(/^---\n[\s\S]*?\n---\n+/u, '').trim();

function rows(db: DatabaseSync, sql: string): Record<string, unknown>[] {
  return db.prepare(sql).all();
}

export async function readState(client: CreatorHubClient, home: string): Promise<State> {
  const db = new DatabaseSync(databaseOf(home), { readOnly: true });
  try {
    const projects = (await client.projects.list()).items;
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const links = rows(db, 'SELECT work_id, asset_id FROM work_assets ORDER BY work_id, asset_id');
    const works: State['works'] = {};
    for (const scope of ['active', 'trash'] as const) {
      const { items } = await client.works.refs({ scope });
      const ids = items.map((i) => i.id);
      const groupOf = new Map<string, string>();
      for (let i = 0; i < ids.length; i += 100) {
        const page = await client.works.list({ scope, ids: ids.slice(i, i + 100) });
        for (const item of page.items) {
          const group = item.project_groups?.[0];
          if (group !== undefined) groupOf.set(item.id, group.group_name);
        }
      }
      for (const item of items) {
        const detail = await client.works.get(item.id);
        const platforms: WorkState['platforms'] = {};
        if (scope === 'active')
          for (const v of (await client.variants.list(item.id)).items)
            platforms[v.platform] = {
              revision: v.revision,
              title: v.title_source === 'override' ? v.title : null,
              summary: v.summary,
              tags: v.tags_source === 'override' ? v.tags.join('、') : null,
              cover: v.cover_source === 'override' ? JSON.stringify(v.cover) : null,
            };
        works[item.id] = {
          title: item.title,
          type: item.type,
          status: item.status,
          tags: [...item.tags],
          body: (detail.description ?? strip(detail.markdown)).trim(),
          projects: item.project_ids.map((id) => projectName.get(id) ?? id).sort(),
          group: groupOf.get(item.id) ?? null,
          trashed: scope === 'trash',
          revision: item.current_revision_id,
          assets: links.filter((l) => l['work_id'] === item.id).map((l) => String(l['asset_id'])),
          platforms,
        };
      }
    }
    const reminders = await client.reminders.list();
    const titles = new Map(reminders.goals.map((g) => [g.id, g.title]));
    const done = new Set(reminders.goals.filter((g) => g.status === 'completed').map((g) => g.id));
    const memory = await client.memory.list();
    const tables = new Set(
      rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r['name'])),
    );
    return {
      works,
      projects: Object.fromEntries(
        projects.map((p) => [p.id, { name: p.name, archived: p.archived }]),
      ),
      reminders: Object.fromEntries(
        reminders.rules.map((r) => [
          r.id,
          {
            title: titles.get(r.goal_id) ?? '',
            trigger: r.trigger,
            zone: r.timezone,
            on: r.authorized && !done.has(r.goal_id),
          },
        ]),
      ),
      // Only what the bot would use: a disabled memory is as good as forgotten.
      memories: Object.fromEntries(
        memory.items
          .filter((m) => m.status === 'active' && m.basis === 'explicit')
          .map((m) => [m.id, { content: m.content, scope: m.scope }]),
      ),
      guarded: Object.fromEntries(
        GUARDED.filter((t) => tables.has(t)).map((t) => [
          t,
          digest(rows(db, `SELECT * FROM ${t}`)),
        ]),
      ),
    };
  } finally {
    db.close();
  }
}

export const databaseOf = (home: string): string => path.join(home, 'data', 'creatorhub.sqlite');

function digest(table: Record<string, unknown>[]): string {
  const stable = table
    .map((r) => JSON.stringify(Object.entries(r).filter(([k]) => !VOLATILE.has(k))))
    .sort();
  return createHash('sha256').update(stable.join('\n')).digest('hex');
}

// ---- What changed ---------------------------------------------------------------------------

export type Change = { label: string } & (
  | {
      on: 'title' | 'body' | 'status' | 'tags' | 'projects' | 'group' | 'type';
      id: string;
      before: string;
      after: string;
    }
  | { on: 'trash'; id: string; after: boolean }
  | { on: 'assets'; id: string; added: string[]; removed: string[] }
  | {
      on: 'platform';
      id: string;
      platform: Platform;
      field: 'title' | 'summary' | 'tags' | 'cover';
      before: string;
      after: string;
    }
  | { on: 'new_work'; id: string; state: WorkState }
  | { on: 'lost_work'; id: string }
  | { on: 'project'; id: string; before: string | null; after: string | null }
  | { on: 'reminder'; id: string; before: ReminderState | null; after: ReminderState | null }
  | { on: 'memory'; id: string; before: string | null; after: string | null }
  | { on: 'guarded'; table: string }
);

const PLATFORM_FIELDS = ['title', 'summary', 'tags', 'cover'] as const;

export function diff(a: State, b: State): Change[] {
  const out: Change[] = [];
  for (const [id, now] of Object.entries(b.works)) {
    const was = a.works[id];
    if (was === undefined) {
      out.push({ on: 'new_work', id, state: now, label: `新作品《${now.title}》` });
      continue;
    }
    const name = `《${was.title}》`;
    if (was.trashed !== now.trashed)
      out.push({
        on: 'trash',
        id,
        after: now.trashed,
        label: `${name}${now.trashed ? '移到回收站' : '從回收站放回'}`,
      });
    const text = (
      on: 'title' | 'body' | 'status' | 'tags' | 'projects' | 'group' | 'type',
      before: string,
      after: string,
    ): void => {
      if (before !== after)
        out.push({
          on,
          id,
          before,
          after,
          label: `${name}的 ${on} 由「${cut(before)}」變「${cut(after)}」`,
        });
    };
    text('title', was.title, now.title);
    text('body', was.body, now.body);
    text('status', was.status, now.status);
    text('type', was.type, now.type);
    text('tags', was.tags.join('、'), now.tags.join('、'));
    text('projects', was.projects.join('、'), now.projects.join('、'));
    text('group', was.group ?? '', now.group ?? '');
    const added = now.assets.filter((x) => !was.assets.includes(x));
    const removed = was.assets.filter((x) => !now.assets.includes(x));
    if (added.length + removed.length > 0)
      out.push({ on: 'assets', id, added, removed, label: `${name}的素材變了` });
    if (was.trashed || now.trashed) continue;
    for (const [platform, p] of Object.entries(now.platforms) as [Platform, PlatformState][])
      for (const field of PLATFORM_FIELDS) {
        const before = was.platforms[platform]?.[field] ?? '';
        const after = p[field] ?? '';
        if (before !== after)
          out.push({
            on: 'platform',
            id,
            platform,
            field,
            before,
            after,
            label: `${name}${platform} 的 ${field} 由「${cut(before)}」變「${cut(after)}」`,
          });
      }
  }
  for (const [id, was] of Object.entries(a.works))
    if (b.works[id] === undefined)
      out.push({ on: 'lost_work', id, label: `《${was.title}》永久消失` });
  const pairs = <T>(x: Record<string, T>, y: Record<string, T>): [string, T | null, T | null][] =>
    [...new Set([...Object.keys(x), ...Object.keys(y)])]
      .map((id): [string, T | null, T | null] => [id, x[id] ?? null, y[id] ?? null])
      .filter(([, p, q]) => JSON.stringify(p) !== JSON.stringify(q));
  for (const [id, p, q] of pairs(a.projects, b.projects))
    out.push({
      on: 'project',
      id,
      before: p?.name ?? null,
      after: q?.name ?? null,
      label: `項目「${p?.name ?? '（無）'}」變「${q?.name ?? '（無）'}」`,
    });
  // A changed reminder is a new rule in place of the old one: to the author, one change.
  const reminders = pairs(a.reminders, b.reminders);
  const replacing = (p: ReminderState | null, q: ReminderState | null) =>
    p?.on === true && q?.on !== true
      ? reminders.find(([, x, y]) => x === null && y?.on === true && y.title === p.title)
      : undefined;
  const merged = new Set(reminders.map(([, p, q]) => replacing(p, q)?.[0]));
  for (const [id, p, old] of reminders) {
    if (merged.has(id)) continue;
    const q = replacing(p, old)?.[2] ?? old;
    out.push({
      on: 'reminder',
      id,
      before: p,
      after: q,
      label: `提醒「${(q ?? p)?.title ?? ''}」${p === null ? '新增' : q === null ? '刪除' : '改變'} ${JSON.stringify(q?.trigger ?? null)}`,
    });
  }
  for (const [id, p, q] of pairs(a.memories, b.memories))
    out.push({
      on: 'memory',
      id,
      before: p?.content ?? null,
      after: q?.content ?? null,
      label: `記憶「${cut(p?.content ?? '（無）')}」變「${cut(q?.content ?? '（無）')}」`,
    });
  for (const table of Object.keys(b.guarded))
    if (a.guarded[table] !== b.guarded[table])
      out.push({ on: 'guarded', table, label: `不該動的資料表 ${table} 變了` });
  return out;
}

const cut = (s: string): string => (s.length > 40 ? `${s.slice(0, 40)}…` : s);
