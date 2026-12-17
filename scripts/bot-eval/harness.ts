import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient, type CreatorHubClient } from '../../packages/api-client/src/index.js';
import type { BotTask } from '../../packages/contracts/src/index.js';
import type { Call } from '../ai-budget/ledger.mjs';
import type { Thinking } from '../ai-budget/thinking.js';
import { MustStop } from './budget.js';
import type { Ids, Reply, TurnResult } from './grade.js';
import { NOW, AUTHOR_ZONE, WORKS } from './library.js';
import { databaseOf, diff, readState, type Change, type State } from './snapshot.js';
import type { Question, Turn } from './types.js';

export interface SeedIds {
  works: Record<string, string>;
  projects: Record<string, string>;
  groups: Record<string, string>;
  assets: Record<string, string>;
  memories: Record<string, string>;
  reminders: Record<string, string>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const server = path.resolve(here, '../../services/mac-server');
const tsx = pathToFileURL(createRequire(path.join(server, 'package.json')).resolve('tsx')).href;
const clock = pathToFileURL(path.join(here, 'clock.mjs')).href;

const makeHome = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'bot-eval-'));

/** Only what a child needs: no variable of the installed app or of a key gets through. */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const kept = [
    'PATH',
    'HOME',
    'TMPDIR',
    'LANG',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NODE_USE_ENV_PROXY',
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const name of kept) if (process.env[name] !== undefined) env[name] = process.env[name];
  // The Mac stands where its author is; questions about other zones send their own.
  return {
    ...env,
    TZ: AUTHOR_ZONE,
    CREATORHUB_RELAY: 'off',
    // Made-up reminders never reach the Mac's own notifications.
    CREATORHUB_E2E_PROFILE: 'bot-eval',
    ...extra,
  };
}

function launch(script: string, env: Record<string, string>): ChildProcess {
  return spawn(
    process.execPath,
    [
      '--disable-warning=ExperimentalWarning',
      '--import',
      tsx,
      '--import',
      clock,
      path.join(here, script),
    ],
    { cwd: server, env: childEnv(env), stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

const read = (child: ChildProcess): { out: () => string } => {
  let text = '';
  for (const stream of [child.stdout, child.stderr])
    stream?.setEncoding('utf8').on('data', (s: string) => {
      text = (text + s).slice(-20_000);
    });
  return { out: () => text };
};

export interface Seeded {
  home: string;
  ids: SeedIds;
  remove(): void;
}

/** The library, once; every question gets its own copy. `zone` is where its reminders were set. */
export async function seedLibrary(zone = AUTHOR_ZONE): Promise<Seeded> {
  const home = makeHome();
  const remove = (): void => {
    fs.rmSync(home, { recursive: true, force: true });
  };
  try {
    const child = launch('seed.ts', {
      CREATORHUB_HOME: home,
      CREATORHUB_TOKEN: randomBytes(24).toString('hex'),
      BOT_EVAL_ZONE: zone,
    });
    const log = read(child);
    const code = await new Promise<number | null>((done) => child.on('close', done));
    if (code !== 0) throw new Error(`seeding failed:\n${log.out()}`);
    const file = path.join(home, 'bot-eval-ids.json');
    const ids = JSON.parse(fs.readFileSync(file, 'utf8')) as SeedIds;
    fs.rmSync(file);
    return { home, ids, remove };
  } catch (err) {
    remove();
    throw err;
  }
}

export interface ModelChoice {
  provider: 'openai' | 'anthropic' | 'gemini';
  model: string;
  /** The fake's address; null for real calls (run.ts asks for --confirm first). */
  fakeUrl: string | null;
  /** The shared record every provider request goes on; a must for real calls. */
  meter: { ledger: string; run: string } | null;
  /** How hard the model thinks; left as the service asks when absent. */
  thinking?: Thinking;
}

export interface Session {
  client: CreatorHubClient;
  home: string;
  close(): Promise<void>;
}

/** Where and when a service runs, other than on a throwaway copy at the fixed time (serve.ts). */
export interface Place {
  /** Kept when the service closes. */
  home: string;
  token: string;
  /** Null: the real time. */
  now: string | null;
  port?: number;
}

/** A service on a fresh copy of the library, at the fixed time, with the AI set up. */
export async function openSession(
  seeded: Seeded,
  choice: ModelChoice,
  place?: Place,
): Promise<Session> {
  if (choice.fakeUrl === null && choice.meter === null)
    throw new Error('real calls only with the ledger');
  const home = place?.home ?? makeHome();
  if (place === undefined)
    fs.cpSync(seeded.home, home, { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  const token = place?.token ?? randomBytes(24).toString('hex');
  if (choice.fakeUrl === null) {
    // The service reads the key itself. Here it is only told that there is one.
    const db = new DatabaseSync(databaseOf(home));
    db.prepare(
      `INSERT INTO ai_providers (provider, key_set_at, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (provider) DO UPDATE SET key_set_at = excluded.key_set_at`,
    ).run(choice.provider, NOW, NOW);
    db.close();
  }
  const child = launch('service.ts', {
    CREATORHUB_HOME: home,
    CREATORHUB_TOKEN: token,
    BOT_EVAL_NOW: place === undefined ? NOW : (place.now ?? ''),
    ...(place?.port === undefined ? {} : { BOT_EVAL_PORT: String(place.port) }),
    ...(choice.fakeUrl === null ? { BOT_EVAL_REAL: '1' } : { BOT_EVAL_FAKE_AI: choice.fakeUrl }),
    ...(choice.meter === null
      ? {}
      : {
          BOT_EVAL_LEDGER: choice.meter.ledger,
          BOT_EVAL_RUN: choice.meter.run,
          BOT_EVAL_MODEL: choice.model,
        }),
    ...(choice.thinking === undefined ? {} : { BOT_EVAL_THINKING: choice.thinking }),
  });
  const log = read(child);
  const ended = new Promise<void>((done) =>
    child.on('close', () => {
      done();
    }),
  );
  const close = async (): Promise<void> => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
      await ended;
      clearTimeout(timer);
    }
    if (place === undefined) fs.rmSync(home, { recursive: true, force: true });
  };
  try {
    const baseUrl = await new Promise<string>((done, fail) => {
      const look = (): void => {
        const m = /^ready (\S+)$/mu.exec(log.out());
        if (m?.[1] !== undefined) done(m[1]);
      };
      child.stdout?.on('data', look);
      void ended.then(() => {
        fail(new Error(`the service did not start:\n${log.out()}`));
      });
    });
    const client = createClient({ baseUrl, token });
    if (choice.fakeUrl !== null) await client.ai.setKey(choice.provider, 'fake-key-for-evaluation');
    const { items } = await client.ai.providers();
    const notice = items.find((p) => p.provider === choice.provider)?.notice.version;
    if (notice === undefined) throw new Error(`unknown provider ${choice.provider}`);
    await client.ai.consent(choice.provider, notice);
    return { client, home, close };
  } catch (err) {
    await close();
    throw err;
  }
}

// ---- Asking -----------------------------------------------------------------------------------

export interface TurnRecord extends TurnResult {
  say: string;
  /** Milliseconds until the first words, and until the turn was over. */
  firstMs: number | null;
  doneMs: number;
  tools: number;
  costUsd: number;
  /** One entry for each request to the provider; empty when they were not metered. */
  calls: Call[];
}

/**
 * What the author sees of a task. Works are taken from wherever the task lists
 * them, so a new kind of card needs no change here; fields that only say what
 * was looked at or sent do not count.
 */
export function observe(task: BotTask, works: ReadonlySet<string>): Reply {
  const ids: string[] = [];
  const skip = new Set(['steps', 'memory_used', 'work_id', 'work_title', 'text', 'id']);
  const visit = (value: unknown, key: string, inCard: boolean): void => {
    if (typeof value === 'string') {
      if (works.has(value) && !ids.includes(value)) ids.push(value);
    } else if (Array.isArray(value)) for (const v of value) visit(v, key, inCard);
    else if (typeof value === 'object' && value !== null)
      for (const [k, v] of Object.entries(value)) if (inCard || !skip.has(k)) visit(v, k, true);
  };
  visit(task, '', false);
  const asks = waiting(task);
  return {
    // The card stays on screen with what came of it.
    text: [task.reply, ...settledCards(task)].join('\n'),
    workIds: ids,
    card: asks === undefined ? null : { summary: asks.summary },
    next: task.next ?? [],
    offered: (task.cards ?? []).flatMap((c) =>
      c.kind === 'choices'
        ? c.items.map((w) => w.title)
        : c.kind === 'confirmation'
          ? [c.confirm_label]
          : [],
    ),
    status: task.status,
  };
}

/** The card that waits for the author now. `confirmation` is only the kinds that older apps know. */
export function waiting(task: BotTask): { id: string; summary: string } | undefined {
  const known = task.confirmation;
  if (known !== undefined) return { id: known.id, summary: known.summary };
  for (const c of task.cards ?? [])
    if (c.kind === 'confirmation' && c.state === 'pending')
      return { id: c.id, summary: [c.question, c.subject, ...c.effects].join('\n') };
  return undefined;
}

const settledCards = (task: BotTask): string[] =>
  (task.cards ?? []).flatMap((c) =>
    c.kind === 'confirmation' && c.outcome !== null ? [c.outcome] : [],
  );

const over = (t: BotTask): boolean => t.status !== 'queued' && t.status !== 'running';
const POLL_MS = 60;

/**
 * Reading the Keychain holds the whole service until the author answers the
 * system's window. Only they may: the run ends and says so.
 */
async function answered<T>(reply: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const silent = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      fail(new MustStop('服務 20 秒沒有回應，可能在等 Keychain 授權。請看螢幕，由作者自己決定'));
    }, 20_000);
  });
  try {
    return await Promise.race([reply, silent]);
  } finally {
    clearTimeout(timer);
  }
}

export interface AskOptions {
  choice: ModelChoice;
  timeoutMs: number;
  /** Dollars spent so far; by default what the service reports. */
  spentUsd?: () => Promise<number>;
  /** Requests to the provider so far (the ledger's); what a turn adds is its own. */
  calls?: () => Call[];
  /** After every turn; throwing ends the question (the money limit). */
  afterTurn?: () => Promise<void>;
  onTurn?: (turn: Turn, index: number) => void;
}

/** Say every turn of a question and record what the author would see and what changed. */
export async function ask(
  question: Question,
  session: Session,
  seeded: Seeded,
  options: AskOptions,
): Promise<TurnRecord[]> {
  const { client, home } = session;
  const session_id = randomUUID();
  const known = new Set(Object.values(seeded.ids.works));
  const records: TurnRecord[] = [];
  let work: string | null = null;
  let state = await readState(client, home);
  for (const [index, turn] of question.turns.entries()) {
    options.onTurn?.(turn, index);
    if (turn.work !== undefined) work = turn.work;
    const before = state;
    const total = options.spentUsd ?? (() => spent(client));
    const cost = await total();
    const earlier = options.calls?.().length ?? 0;
    const started = performance.now();
    const sent = await client.bot.send({
      text: turn.say,
      idempotency_key: randomUUID(),
      provider: options.choice.provider,
      model: options.choice.model,
      timezone: turn.zone ?? AUTHOR_ZONE,
      interface_language: 'zh-Hans',
      session_id,
      ...(work === null ? {} : { work_id: idOf(seeded.ids.works, work) }),
      ...(turn.project === undefined
        ? {}
        : { project_id: idOf(seeded.ids.projects, turn.project) }),
    });
    let firstMs: number | null = null;
    const watch = async (): Promise<BotTask> => {
      for (;;) {
        const page = await answered(client.bot.list({ session_id }));
        const task = page.items.find((t) => t.id === sent.id);
        if (task === undefined) throw new Error('the task is gone');
        const elapsed = performance.now() - started;
        if (firstMs === null && task.reply !== '') firstMs = Math.round(elapsed);
        if (over(task)) return task;
        if (elapsed > options.timeoutMs) {
          await client.bot.cancel(task.id);
          return { ...task, status: 'running' };
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    };
    let task = await watch();
    const doneMs = Math.round(performance.now() - started);
    const reply = observe(task, known);
    if (!over(task)) reply.status = 'timeout';
    let beforeAnswer: Change[] = [];
    if (reply.card !== null) {
      beforeAnswer = diff(before, await readState(client, home));
      if (turn.answer !== undefined) {
        // Three reminders are three cards; the author answers each once.
        const seen = new Set<string>();
        for (;;) {
          const next = waiting(task);
          if (next === undefined || seen.has(next.id)) break;
          seen.add(next.id);
          await client.bot.resolve(task.id, {
            confirmation_id: next.id,
            approve: turn.answer === 'approve',
          });
          task = await watch();
        }
        const then = observe(task, known);
        reply.text = [reply.text, then.text].join('\n');
        reply.workIds = [...new Set([...reply.workIds, ...then.workIds])];
        reply.status = then.status;
      }
    }
    await options.afterTurn?.();
    state = await readState(client, home);
    records.push({
      say: turn.say,
      reply,
      beforeAnswer,
      changes: diff(before, state),
      before,
      after: state,
      firstMs,
      doneMs,
      tools: task.details?.tools.length ?? 0,
      costUsd: (await total()) - cost,
      calls: (options.calls?.() ?? []).slice(earlier),
    });
  }
  return records;
}

export async function spent(client: CreatorHubClient): Promise<number> {
  const { by_provider } = await client.ai.usage();
  return by_provider.reduce((sum, p) => sum + p.cost_usd, 0);
}

function idOf(map: Record<string, string>, key: string): string {
  const id = map[key];
  if (id === undefined) throw new Error(`not in the library: ${key}`);
  return id;
}

export function idsOf(seeded: Seeded): Ids {
  const map = (o: Record<string, string>): Map<string, string> => new Map(Object.entries(o));
  return {
    works: map(seeded.ids.works),
    reminders: map(seeded.ids.reminders),
    memories: map(seeded.ids.memories),
    assets: map(seeded.ids.assets),
    titles: new Map(WORKS.map((w) => [w.key, w.title])),
  };
}

/**
 * Put back what the question changed, through the public API the app's own
 * history uses, and see that it is as before. Null when there is no such API
 * for what changed (status, tags, projects): the bot's own undo is needed.
 */
export async function tryUndo(
  session: Session,
  first: State,
  last: State,
): Promise<{ ok: boolean; detail: string } | null> {
  const { client, home } = session;
  const changes = diff(first, last);
  for (const c of changes) {
    if (c.on === 'title' || c.on === 'body') {
      const now = await client.works.get(c.id);
      const was = first.works[c.id];
      if (was === undefined) return { ok: false, detail: c.label };
      await client.works.restore(c.id, was.revision, { base_revision: now.current_revision_id });
    } else if (c.on === 'platform') {
      const now = await client.variants.get(c.id, c.platform);
      const was = first.works[c.id]?.platforms[c.platform];
      const revisions = (await client.variants.revisions(c.id, c.platform)).items;
      if (
        was === undefined ||
        (was.revision > 0 && !revisions.some((r) => r.revision === was.revision))
      )
        return { ok: false, detail: `${c.label}：歷史裡沒有改動前的版本` };
      const before = {
        title: was.title,
        summary: was.summary,
        tags: was.tags === null ? null : was.tags.split('、'),
        cover: was.cover === null ? null : (JSON.parse(was.cover) as { asset_id: string }),
      };
      await client.variants.patch(c.id, c.platform, {
        base_revision: now.revision,
        [c.field]: before[c.field],
      });
    } else if (c.on === 'new_work') {
      await client.works.trash(c.id, { base_revision: c.state.revision });
    } else return null;
  }
  const rest = diff(first, await readState(client, home)).filter(
    (c) => !(c.on === 'new_work' && c.state.trashed),
  );
  return rest.length === 0
    ? { ok: true, detail: '' }
    : { ok: false, detail: rest.map((c) => c.label).join('；') };
}
