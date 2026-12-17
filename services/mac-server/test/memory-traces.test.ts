import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Layout } from '../src/layout.js';
import { MemoryService, type Turn } from '../src/memory/service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { WorkService } from '../src/works/work-service.js';
import { makeTempHome } from './helpers.js';

// QC-278, docs/qiu-creator-memory-architecture-v3.md 6.3: what each operation
// reaches. `look()` reads every column of that table at once, so each test says
// what changed and that all the rest did not.

const clean: (() => void)[] = [];
afterEach(() => {
  for (const fn of clean.splice(0).reverse()) fn();
});

const WORDS = '標題保持簡短';
const OTHER = '文章語氣要溫和';
const REDACTED = JSON.stringify({ system: '', prompt: '已撤回', max_output_tokens: 16 });

function world() {
  const home = makeTempHome();
  const layout = new Layout(home);
  layout.ensureBase();
  const db = openDatabase(layout.databaseFile);
  const m = new MemoryService(db, home);
  clean.push(() => {
    m.close();
    db.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const stopped: string[] = [];
  m.onStopJob((id) => {
    stopped.push(id);
    db.prepare("UPDATE ai_jobs SET status='cancelled' WHERE id=?").run(id);
  });
  const works = new WorkService(db, layout);
  const projects = new ProjectService(db, works, undefined);
  const project = projects.create({ name: '海風', color: 0 }).id;
  const work = works.create({ title: '稿', markdown: '作品正文' });
  const at = new Date().toISOString();
  db.prepare(
    "INSERT INTO platform_variants(id,work_id,platform,title,created_at,updated_at) VALUES('v',?,'douyin','平台標題',?,?)",
  ).run(work.id, at, at);

  const job = (status: string, words: string) => {
    const id = randomUUID();
    db.prepare(
      `INSERT INTO ai_jobs(id,model,action,status,cache_key,result,provider,input,created_at,updated_at)
       VALUES(?,'m','conversation',?,'key',?,'openai',?,?,?)`,
    ).run(
      id,
      status,
      status === 'succeeded' ? JSON.stringify({ text: '答案' }) : null,
      JSON.stringify({ prompt: words }),
      at,
      at,
    );
    return id;
  };
  const turn = (text: string, extra: Partial<Turn> = {}): Turn => {
    const t: Turn = { ref: randomUUID(), text, channel: 'bot', ...extra };
    db.prepare(
      "INSERT INTO bot_tasks(id,actor,request_key,request,state) VALUES(?,'owner',?,?,?)",
    ).run(
      t.ref,
      t.ref,
      JSON.stringify({ text }),
      JSON.stringify({ task: { text, reply: '回覆', steps: [], status: 'succeeded' } }),
    );
    m.recordSource(t);
    return t;
  };
  /** A memory the author said in a Bot turn. */
  const remember = (words: string) => {
    const t = turn('以後請照這樣：' + words);
    const id = m.rememberBot(t, 'personal', words);
    return { id, ref: t.ref };
  };
  const memory = remember(WORDS);
  const other = remember(OTHER);
  /** A turn that was given `uses`, with a job in this state; `used` false: given only. */
  const given = (
    ids: string[],
    {
      used = true,
      status = 'succeeded',
      entry,
      ...extra
    }: Partial<Turn> & {
      used?: boolean;
      status?: string;
      entry?: string;
    } = {},
  ) => {
    const t = turn('聊聊天氣', extra);
    const jobId = job(status, ids.includes(memory.id) ? WORDS : OTHER);
    m.attach(
      t,
      jobId,
      ids.map((id) => ({ id, revision: 1 })),
    );
    if (used) m.noteUsed(t.ref, ids, []);
    if (entry) db.prepare('UPDATE memory_traces SET entry=? WHERE ref=?').run(entry, t.ref);
    return { ref: t.ref, job: jobId, context: extra };
  };
  type Given = ReturnType<typeof given>;

  const used = given([memory.id]);
  const attached = given([memory.id], { used: false });
  const usedRunning = given([memory.id], { status: 'running' });
  const attachedQueued = given([memory.id], { used: false, status: 'queued' });
  const draft = given([memory.id], { entry: 'draft' });
  const inProject = given([memory.id], { project_id: project });
  const otherTurn = given([other.id]);
  const otherRunning = given([other.id], { status: 'running' });
  const plain = given([]);

  const jobOf = (id: string) =>
    db
      .prepare<
        [string],
        { status: string; input: string; result: string | null; cache_key: string | null }
      >('SELECT status,input,result,cache_key FROM ai_jobs WHERE id=?')
      .get(id);
  const screen = (ref: string) =>
    db
      .prepare<[string], { text: string; reply: string }>(
        "SELECT json_extract(state,'$.task.text') text,json_extract(state,'$.task.reply') reply FROM bot_tasks WHERE id=?",
      )
      .get(ref);
  const lookAt = (g: Given) => ({
    inHistory: m.historyAllowed(g.ref, g.context),
    maySend: m.canSend(g.job),
    cited: m.used(g.ref).map((u) => u.id),
    screen: screen(g.ref),
    job: jobOf(g.job),
  });
  const sourceOf = (ref: string) =>
    db
      .prepare<[string], { text: string; blocked: number }>(
        'SELECT text,blocked FROM memory_sources WHERE source_ref=?',
      )
      .get(ref);
  const look = () => ({
    memory:
      db
        .prepare<[string], { content: string; status: string }>(
          'SELECT content,status FROM memory_items WHERE id=?',
        )
        .get(memory.id) ?? null,
    source: sourceOf(memory.ref),
    sourceScreen: screen(memory.ref),
    used: lookAt(used),
    attached: lookAt(attached),
    usedRunning: lookAt(usedRunning),
    attachedQueued: lookAt(attachedQueued),
    draft: lookAt(draft),
    inProject: lookAt(inProject),
    other: {
      memory: m.list().items.find((i) => i.id === other.id)?.content,
      source: sourceOf(other.ref),
      turn: lookAt(otherTurn),
      running: lookAt(otherRunning),
      plain: lookAt(plain),
    },
    works: db.prepare('SELECT * FROM works ORDER BY id').all(),
    revisions: db.prepare('SELECT * FROM revisions ORDER BY revision_id').all(),
    variants: db.prepare('SELECT * FROM platform_variants ORDER BY id').all(),
  });
  return {
    db,
    m,
    works,
    work,
    project,
    memory,
    other,
    turn,
    given,
    look,
    stopped,
    used,
    attached,
    usedRunning,
    attachedQueued,
  };
}
type Look = ReturnType<ReturnType<typeof world>['look']>;
type Given = Look['used'];

/** Forgotten or corrected: gone from what a model sees, still on screen. */
const withdrawn = (g: Given): Given => ({
  ...g,
  inHistory: false,
  maySend: false,
  cited: [],
  job: g.job && { ...g.job, input: REDACTED, cache_key: null, result: null },
});
/** It was only given: its stored request is redacted and the turn goes on. */
const redacted = (g: Given): Given => ({
  ...g,
  maySend: false,
  job: g.job && { ...g.job, input: REDACTED, cache_key: null },
});
const cancelled = (g: Given): Given => ({ ...g, job: g.job && { ...g.job, status: 'cancelled' } });
function afterWithdrawal(before: Look): Look {
  return {
    ...before,
    source: { text: '', blocked: 1 },
    used: withdrawn(before.used),
    attached: redacted(before.attached),
    usedRunning: cancelled(withdrawn(before.usedRunning)),
    attachedQueued: cancelled(redacted(before.attachedQueued)),
    // What a writing task produced belongs to the work.
    draft: { ...withdrawn(before.draft), job: redacted(before.draft).job },
    inProject: withdrawn(before.inProject),
  };
}

describe('what an operation on a memory reaches (QC-278, 6.3)', () => {
  it('starts with every turn in the history and every job allowed', () => {
    const { look } = world();
    const l = look();
    for (const g of [l.used, l.attached, l.usedRunning, l.attachedQueued, l.draft, l.inProject]) {
      expect(g).toMatchObject({ inHistory: true, maySend: true });
      expect(g.job?.input).toContain(WORDS);
    }
    for (const g of [l.other.turn, l.other.running, l.other.plain])
      expect(g).toMatchObject({ inHistory: true, maySend: true });
  });

  it('forget: the memory, its source and the turns that used it', () => {
    const { m, memory, look, stopped, usedRunning, attachedQueued } = world();
    const before = look();
    m.apply({ op: 'forget', id: memory.id, revision: 1 });
    expect(look()).toEqual({ ...afterWithdrawal(before), memory: null });
    expect(stopped.sort()).toEqual([usedRunning.job, attachedQueued.job].sort());
  });

  it('correct: the same, with the new words in place', () => {
    const { m, memory, look, stopped, usedRunning, attachedQueued } = world();
    const before = look();
    m.apply({ op: 'correct', id: memory.id, revision: 1, content: '標題要有描述性' });
    expect(look()).toEqual({
      ...afterWithdrawal(before),
      memory: { content: '標題要有描述性', status: 'active' },
    });
    expect(stopped.sort()).toEqual([usedRunning.job, attachedQueued.job].sort());
    // A later turn uses the new words; the corrected turn does not come back with them.
    expect(m.eligible({ ref: '', text: '', channel: 'bot' }).map((i) => i.content)).toContain(
      '標題要有描述性',
    );
  });

  it('disable: nothing is erased, what used it waits, and enabling brings all of it back', () => {
    const { m, memory, look, stopped } = world();
    const before = look();
    const off = (g: Given, used: boolean): Given => ({
      ...g,
      inHistory: used ? false : g.inHistory,
      maySend: false,
      cited: [],
    });
    m.apply({ op: 'disable', id: memory.id, revision: 1 });
    expect(look()).toEqual({
      ...before,
      memory: { content: WORDS, status: 'disabled' },
      source: { text: before.source?.text, blocked: 2 },
      used: off(before.used, true),
      attached: off(before.attached, false),
      usedRunning: off(before.usedRunning, true),
      attachedQueued: off(before.attachedQueued, false),
      draft: off(before.draft, true),
      inProject: off(before.inProject, true),
    });
    expect(stopped).toEqual([]);
    m.apply({ op: 'enable', id: memory.id, revision: 2 });
    expect(look()).toEqual(before);
  });

  it('recalling the Bot message a memory came from withdraws that memory only', () => {
    const { m, db, memory, look } = world();
    const before = look();
    // As BotService.removeMessage does.
    const at = new Date().toISOString();
    db.prepare('UPDATE bot_tasks SET text_recalled_at=? WHERE id=?').run(at, memory.ref);
    m.retract(memory.ref);
    m.messageRemoved(memory.ref, 'text');
    expect(look()).toEqual({ ...afterWithdrawal(before), memory: null });
    expect(
      db.prepare('SELECT text_recalled_at t FROM bot_tasks WHERE id=?').get(memory.ref),
    ).toEqual({ t: at });
  });

  it('deleting a Bot reply only blocks the result recorded for it', () => {
    const { m, db, look, used } = world();
    m.recordSource(
      { ref: used.ref + ':result', text: '已完成建立原稿', channel: 'result' },
      undefined,
      'tool_result',
    );
    const before = look();
    const source = db.prepare('SELECT text,blocked FROM memory_sources WHERE source_ref=?');
    expect(source.get(used.ref + ':result')).toEqual({ text: '已完成建立原稿', blocked: 0 });
    db.prepare('UPDATE bot_tasks SET reply_deleted_at=? WHERE id=?').run('2026-01-01', used.ref);
    m.retract(used.ref + ':result');
    m.messageRemoved(used.ref, 'reply');
    expect(look()).toEqual(before);
    expect(source.get(used.ref + ':result')).toEqual({ text: '', blocked: 1 });
  });

  it('a project that stops inheriting leaves out only its own turns that used a personal memory', () => {
    const { m, project, look, given } = world();
    const plain = given([], { project_id: project });
    const before = look();
    m.apply({ op: 'policy', project_id: project, inherit: false });
    expect(look()).toEqual({
      ...before,
      inProject: { ...before.inProject, inHistory: false, maySend: false },
    });
    expect(m.historyAllowed(plain.ref, plain.context)).toBe(true);
    expect(m.canSend(plain.job)).toBe(true);
    m.apply({ op: 'policy', project_id: project, inherit: true });
    expect(look()).toEqual(before);
  });

  it('saving a cited work keeps the turn and what it asks to confirm', () => {
    const { m, works, work, turn, look, db } = world();
    const t = turn('這篇在說什麼？');
    m.attach(
      t,
      'a-job',
      [],
      [{ kind: 'work', id: work.id, revision: work.current_revision_id, title: work.title }],
    );
    const cited = m.used(t.ref);
    expect(m.canReuse(t.ref)).toBe(true);
    const before = look();
    works.patch(work.id, { baseRevision: work.current_revision_id, markdown: '存檔後的正文' });
    const after = look();
    expect({ ...after, works: [], revisions: [] }).toEqual({ ...before, works: [], revisions: [] });
    expect(m.historyAllowed(t.ref, {})).toBe(true);
    expect(m.canSend('a-job')).toBe(true);
    expect(m.used(t.ref)).toEqual(cited);
    // QC-285: a turn edits and proposes in one go; what acts on a work checks its revision itself.
    expect(m.canReuse(t.ref)).toBe(true);
    // Deleted is another matter.
    db.prepare('UPDATE works SET deleted_at=? WHERE id=?').run(new Date().toISOString(), work.id);
    expect(m.historyAllowed(t.ref, {})).toBe(false);
  });

  it('adding a memory, and saying a known one again, change nothing else', () => {
    const { m, memory, look, turn } = world();
    const before = look();
    m.apply({ op: 'remember', scope: 'personal', content: '段落之間要留白' });
    expect(look()).toEqual(before);
    expect(m.rememberBot(turn('再說一次'), 'personal', WORDS)).toBe(memory.id);
    expect(m.list().items.find((i) => i.id === memory.id)?.revision).toBe(2);
    expect(look()).toEqual(before);
  });
});

describe('traces (QC-278)', () => {
  it('a memory that ran out leaves its turns in the history, and is not sent again', () => {
    const { m, db, memory, look } = world();
    const before = look();
    db.prepare('UPDATE memory_items SET valid_until=? WHERE id=?').run(
      new Date(0).toISOString(),
      memory.id,
    );
    const after = look();
    expect(after.used).toEqual({ ...before.used, maySend: false, cited: [] });
    expect(after.other).toEqual(before.other);
    expect(m.historyAllowed('unknown', {})).toBe(true);
  });

  it('keeps one trace per request of a turn, and a request sent again is withdrawn with the first', () => {
    const { m, db, memory, used } = world();
    m.attach({ ref: used.ref, text: '', channel: 'bot' }, 'again', [
      { id: memory.id, revision: 1 },
    ]);
    m.noteUsed(used.ref, [memory.id], []);
    expect(m.canSend('again')).toBe(true);
    expect(m.used(used.ref).map((u) => u.id)).toEqual([memory.id]);
    m.apply({ op: 'forget', id: memory.id, revision: 1 });
    expect(m.canSend('again')).toBe(false);
    expect(m.canReuse(used.ref)).toBe(false);
    // Tracking the same request once more does not make it sendable.
    m.attach({ ref: used.ref, text: '', channel: 'bot' }, used.job, []);
    expect(m.canSend(used.job)).toBe(false);
    expect(db.prepare('SELECT count(*) n FROM memory_traces WHERE ref=?').get(used.ref)).toEqual({
      n: 2,
    });
  });

  it('one source stands for one memory', () => {
    const { m, memory, turn } = world();
    const t = turn('標題和語氣都這樣');
    const id = m.rememberBot(t, 'personal', '副標題也要短');
    expect(m.rememberBot(t, 'personal', '副標題也要短')).toBe(id);
    expect(() => m.rememberBot(t, 'personal', '語氣要活潑')).toThrow();
    m.apply({ op: 'forget', id: memory.id, revision: 1 });
    expect(m.list().items.map((i) => i.id)).toContain(id);
  });

  it('gives up a background step after five tries and stops counting it as pending', () => {
    const { m, db } = world();
    db.exec('DELETE FROM memory_outbox');
    db.exec(
      "INSERT INTO memory_outbox(source_id,source_revision,operation,idempotency_key) VALUES('x',1,'withdraw','k')",
    );
    db.exec('DROP TABLE memory_views');
    for (let i = 1; i <= 7; i++) {
      db.exec('UPDATE memory_outbox SET run_at=0');
      m.tick();
      expect(db.prepare('SELECT attempts,status FROM memory_outbox').get()).toEqual({
        attempts: Math.min(i, 5),
        status: i < 5 ? 'pending' : 'failed',
      });
    }
    expect(db.prepare("SELECT count(*) n FROM memory_outbox WHERE status='pending'").get()).toEqual(
      { n: 0 },
    );
  });
});
