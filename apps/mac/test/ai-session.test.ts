import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  AI_NOTICE_VERSION,
  type AiProvider,
  type AiProviderStatus,
  type WorkDetail,
} from '@qiu-creator/contracts';
import {
  buildServer,
  type BuildServerOptions,
  type CreatorHubServer,
} from '@qiu-creator/mac-server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AiProviders,
  pickProvider,
  placeAmong,
  RewriteSession,
} from '../src/renderer/ai-session.js';
import { WorkSession } from '../src/renderer/work-session.js';

/**
 * Integration (QC-024): the editor's AI sessions against a real mac-server.
 * The provider is an in-process fake injected into the server: no request
 * leaves the machine, and no key touches the Keychain.
 */
const TOKEN = 'test-token-0123456789abcdef';
const MD = '# 書房改造\n\n第一句。第二句。第三句。\n\n第二段。\n';
const PARA = '第一句。第二句。第三句。';

type ServerAi = NonNullable<BuildServerOptions['ai']>;
type FakeProvider = NonNullable<NonNullable<ServerAi['providers']>['anthropic']>;
type GenerateArgs = Parameters<FakeProvider['generateText']>;
type Reply = string | Error | ((signal: AbortSignal) => Promise<string>);

/** Scripted provider: each call takes the next reply. */
class ScriptedProvider implements FakeProvider {
  readonly id = 'anthropic' as const;
  readonly replies: Reply[] = [];
  readonly prompts: string[] = [];

  async generateText(...[request]: GenerateArgs) {
    this.prompts.push(request.prompt);
    const next = this.replies.shift() ?? new Error('no scripted reply');
    if (next instanceof Error) throw next;
    const text = typeof next === 'string' ? next : await next(request.signal);
    return {
      text,
      model: request.model,
      finish: 'stop' as const,
      usage: { input_tokens: 100, output_tokens: 20 },
    };
  }
}

class MemorySecrets {
  private readonly values = new Map<AiProvider, string>();
  get(p: AiProvider) {
    return Promise.resolve(this.values.get(p) ?? null);
  }
  set(p: AiProvider, v: string) {
    this.values.set(p, v);
    return Promise.resolve();
  }
  delete(p: AiProvider) {
    return Promise.resolve(this.values.delete(p));
  }
}

let server: CreatorHubServer;
let home: string;
let client: CreatorHubClient;
let provider: ScriptedProvider;
let work: WorkDetail;
const disposers: (() => void)[] = [];

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-mac-ai-'));
  provider = new ScriptedProvider();
  server = await buildServer({
    config: { home, token: TOKEN },
    ai: {
      secrets: new MemorySecrets(),
      providers: { anthropic: provider },
      retryBaseMs: 10,
      pollMs: 10,
      timeoutMs: 5000,
    },
  });
  const baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
  client = createClient({ baseUrl, token: TOKEN });
  work = await client.works.create({ title: '書房改造', markdown: MD, source: 'mac-app' });
});

afterEach(async () => {
  for (const d of disposers.splice(0)) d();
  await server.app.close();
  fs.rmSync(home, { recursive: true, force: true });
});

async function ready(): Promise<void> {
  await client.ai.setKey('anthropic', 'sk-ant-fake-0123456789abcdef');
  await client.ai.consent('anthropic', AI_NOTICE_VERSION);
}

function open() {
  const ws = new WorkSession(client, work, { autosaveMs: 10_000 });
  const providers = new AiProviders(client);
  const rewrite = new RewriteSession(client, ws, providers, 20);
  disposers.push(() => {
    rewrite.dispose();
    ws.dispose();
  });
  return { ws, rewrite, providers };
}

async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const paraRange = { start: MD.indexOf(PARA), end: MD.indexOf(PARA) + PARA.length };

describe('pickProvider', () => {
  const status = (provider: AiProvider, key: boolean, ready: boolean) =>
    ({ provider, key_configured: key, ready }) as AiProviderStatus;

  it('takes the first ready provider in order, or says what is missing', () => {
    expect(
      pickProvider([status('openai', true, true), status('gemini', true, true)]).provider?.provider,
    ).toBe('gemini');
    expect(pickProvider([status('anthropic', false, false)])).toEqual({
      provider: null,
      block: 'key',
    });
    expect(pickProvider([status('openai', true, false)])).toEqual({
      provider: null,
      block: 'consent',
    });
  });
});

describe('RewriteSession', () => {
  it('shows 前往設定 instead of sending anything when no key is set', async () => {
    const { rewrite } = open();
    await rewrite.generate({ mode: 'polish', range: null });
    expect(rewrite.snapshot).toMatchObject({ phase: 'idle', block: 'key' });
    expect(provider.prompts).toHaveLength(0);
  });

  it('turns a key removed after the lookup into the same notice', async () => {
    await ready();
    const { rewrite } = open();
    await rewrite.loadProvider();
    expect(rewrite.snapshot.provider?.provider).toBe('anthropic');
    await client.ai.deleteKey('anthropic');
    await rewrite.generate({ mode: 'polish', range: null });
    expect(rewrite.snapshot).toMatchObject({ phase: 'idle', block: 'key' });
  });

  it('says which pictures and links a rewrite loses, and writes it only when applied', async () => {
    const linked = `# 書房改造\n\n見 https://example.com/desk 。\n\n第二段。\n`;
    work = await client.works.create({ title: '書房改造', markdown: linked, source: 'mac-app' });
    await ready();
    const { rewrite } = open();
    const start = linked.indexOf('見');
    const range = { start, end: linked.indexOf('\n\n第二段') };
    provider.replies.push('換了桌子。', '換了桌子。');
    await rewrite.generate({ mode: 'polish', range });
    await until(() => rewrite.snapshot.phase === 'pending', 'kept as a candidate');
    expect(rewrite.snapshot.notice).toContain('少了連結：https://example.com/desk');
    expect(rewrite.snapshot.notice).toContain('原稿沒有變動');
    expect((await client.works.get(work.id)).markdown).toBe(linked);

    expect(await rewrite.accept()).toBe('accepted');
    expect((await client.works.get(work.id)).markdown).toBe(
      '# 書房改造\n\n換了桌子。\n\n第二段。\n',
    );
    expect(rewrite.snapshot.references).toBeNull();
  });

  it('a write the service refuses over a link (422) explains it, and goes through when applied', async () => {
    const linked = '見 https://example.com/desk 。\n';
    work = await client.works.create({ title: '書房改造', markdown: linked, source: 'mac-app' });
    await ready();
    const { rewrite } = open();
    // A result that did not say it: the service still checks the text it is sent.
    const read = client.ai.job.bind(client.ai);
    vi.spyOn(client.ai, 'job').mockImplementation(async (id) => {
      const job = await read(id);
      const json = job.result?.json;
      if (typeof json !== 'object' || json === null) return job;
      return {
        ...job,
        result: {
          ...job.result,
          json: Object.fromEntries(Object.entries(json).filter(([k]) => k !== 'references')),
        },
      } as typeof job;
    });
    const sent = vi.spyOn(client.ai, 'accept');
    provider.replies.push('換了桌子。', '換了桌子。');
    await rewrite.generate({ mode: 'polish', range: { start: 0, end: linked.length - 1 } });
    await until(() => rewrite.snapshot.phase === 'pending', 'refused');
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]?.[2]).not.toHaveProperty('allow_reference_changes');
    expect(rewrite.snapshot.notice).toContain('少了連結：https://example.com/desk');
    expect((await client.works.get(work.id)).markdown).toBe(linked);

    expect(await rewrite.accept()).toBe('accepted');
    expect(sent.mock.calls[1]?.[2]).toMatchObject({ allow_reference_changes: true });
    expect((await client.works.get(work.id)).markdown).toBe('換了桌子。\n');
  });

  it('writes a finished rewrite into the work at once, shows what changed, and 復原 restores it (QC-123)', async () => {
    await ready();
    const { ws, rewrite } = open();
    provider.replies.push('第一句改好了。第二句。第三句也改了。');
    await rewrite.generate({ mode: 'polish', instruction: '更口語', range: paraRange });
    await until(() => rewrite.snapshot.done !== null, 'written');
    expect(provider.prompts[0]).toContain('更口語');

    // In the work without asking: an ai_accepted revision on top of a snapshot of the old text.
    const NEW = '第一句改好了。第二句。第三句也改了。';
    const written = await client.works.get(work.id);
    expect(written.markdown).toBe(`# 書房改造\n\n${NEW}\n\n第二段。\n`);
    expect(ws.snapshot.draft.markdown).toBe(written.markdown);
    const revs = (await client.works.revisions(work.id)).items;
    expect(revs.map((r) => r.source).slice(0, 2)).toEqual(['ai_accepted', 'create']);
    expect((await client.works.revision(work.id, work.current_revision_id)).markdown).toBe(MD);

    // What it changed stays on screen, located in the new text.
    const done = rewrite.snapshot.done;
    expect(rewrite.snapshot).toMatchObject({ phase: 'idle', candidate: null });
    expect(done).toMatchObject({
      label: '已寫入正文',
      revisionId: written.current_revision_id,
      previousRevisionId: work.current_revision_id,
      hunks: 2,
      lengths: { before: 9, after: 15 },
    });
    expect(done?.segments.filter((x) => x.kind === 'change')).toEqual([
      { kind: 'change', before: '第一句。', after: '第一句改好了。', index: 0 },
      { kind: 'change', before: '第三句。', after: '第三句也改了。', index: 1 },
    ]);
    expect(written.markdown.slice(done?.range.start, done?.range.end)).toBe(NEW);
    // What the range held before, for the 原文／改後 summary (QC-210), and the target sent.
    expect(done?.original).toBe('第一句。第二句。第三句。');
    expect(rewrite.target).toEqual(paraRange);

    expect(await rewrite.undo()).toBe('restored');
    const undone = await client.works.get(work.id);
    expect(undone.markdown).toBe(MD);
    expect((await client.works.revisions(work.id)).items.map((r) => r.source).slice(0, 2)).toEqual([
      'restore',
      'ai_accepted',
    ]);
    expect(rewrite.snapshot).toMatchObject({ done: null, phase: 'idle' });
  });

  it('⌘Z takes the write back only while the text is what it left; ⇧⌘Z puts it back (QC-176)', async () => {
    await ready();
    const { ws, rewrite } = open();
    expect(rewrite.canUndoByKey()).toBe(false);
    provider.replies.push('第一句改好了。第二句。第三句也改了。');
    await rewrite.generate({ mode: 'polish', range: paraRange });
    await until(() => rewrite.snapshot.done !== null, 'written');
    const NEW = `# 書房改造\n\n第一句改好了。第二句。第三句也改了。\n\n第二段。\n`;
    expect(ws.snapshot.draft.markdown).toBe(NEW);
    expect(rewrite.snapshot.done?.written).toBe(NEW);
    expect(rewrite.canUndoByKey()).toBe(true);
    expect(rewrite.canRedo()).toBe(false);

    // Typed in: the editor's own undo goes first.
    ws.edit({ markdown: `${NEW}尾巴` });
    expect(rewrite.canUndoByKey()).toBe(false);
    // Undone back to what the write left: the next ⌘Z reaches the write.
    ws.edit({ markdown: NEW });
    expect(rewrite.canUndoByKey()).toBe(true);

    expect(await rewrite.undo()).toBe('restored');
    expect((await client.works.get(work.id)).markdown).toBe(MD);
    expect(rewrite.canUndoByKey()).toBe(false);
    expect(rewrite.canRedo()).toBe(true);

    // ⇧⌘Z: the written text is back as a new revision, with its 復原 again.
    expect(await rewrite.redo()).toBe('restored');
    expect((await client.works.get(work.id)).markdown).toBe(NEW);
    expect((await client.works.revisions(work.id)).items.map((r) => r.source).slice(0, 3)).toEqual([
      'restore',
      'restore',
      'ai_accepted',
    ]);
    expect(rewrite.snapshot.redo).toBeNull();
    expect(rewrite.canUndoByKey()).toBe(true);
    expect(await rewrite.undo()).toBe('restored');
    expect((await client.works.get(work.id)).markdown).toBe(MD);
  });

  it('⇧⌘Z puts nothing back once the text was typed in or saved after the undo (QC-176)', async () => {
    await ready();
    const { ws, rewrite } = open();
    provider.replies.push('第一句改好了。第二句。第三句也改了。');
    await rewrite.generate({ mode: 'polish', range: paraRange });
    await until(() => rewrite.snapshot.done !== null, 'written');
    expect(await rewrite.undo()).toBe('restored');
    expect(rewrite.canRedo()).toBe(true);

    ws.edit({ markdown: `${MD}又寫了一句。\n` });
    expect(rewrite.canRedo()).toBe(false);
    expect(await rewrite.redo()).toBe('blocked');
    await ws.save();
    expect(rewrite.canRedo()).toBe(false);
    expect(await rewrite.redo()).toBe('blocked');
    expect((await client.works.get(work.id)).markdown).toBe(`${MD}又寫了一句。\n`);
  });

  it('完成 closes what the write changed and keeps the text', async () => {
    await ready();
    const { rewrite } = open();
    provider.replies.push('第一句改。第二句。第三句。');
    await rewrite.generate({ mode: 'polish', range: paraRange });
    await until(() => rewrite.snapshot.done !== null, 'written');
    rewrite.dismiss();
    expect(rewrite.snapshot.done).toBeNull();
    expect((await client.works.get(work.id)).markdown).toBe(MD.replace('第一句。', '第一句改。'));
  });

  it('when it cannot be written, it waits as a candidate: part of it, then 插入', async () => {
    await ready();
    const { ws, rewrite } = open();
    const blocked = vi.spyOn(ws, 'acceptAi').mockResolvedValueOnce('blocked');
    provider.replies.push('第一句改好了。第二句。第三句也改了。');
    await rewrite.generate({ mode: 'polish', range: paraRange });
    await until(() => rewrite.snapshot.phase === 'pending', 'candidate');
    expect(rewrite.snapshot.notice).toBe('這個視窗有未儲存或衝突的修改，處理後再採用');
    expect((await client.works.get(work.id)).markdown).toBe(MD);
    blocked.mockRestore();

    rewrite.toggle(0); // keep the first sentence
    expect(rewrite.lengths()).toEqual({ before: 9, after: 12 });
    expect(await rewrite.accept()).toBe('accepted');
    const accepted = await client.works.get(work.id);
    expect(accepted.markdown).toBe('# 書房改造\n\n第一句。第二句。第三句也改了。\n\n第二段。\n');
    expect(rewrite.snapshot.done).toMatchObject({ label: '已部分採用', hunks: 1 });

    vi.spyOn(ws, 'acceptAi').mockResolvedValueOnce('blocked');
    provider.replies.push('全新的一段。');
    const NOW = '第一句。第二句。第三句也改了。';
    const at = accepted.markdown.indexOf(NOW);
    await rewrite.generate({ mode: 'expand', range: { start: at, end: at + NOW.length } });
    await until(() => rewrite.snapshot.phase === 'pending', 'second candidate');
    expect(await rewrite.insert()).toBe('accepted');
    const inserted = (await client.works.get(work.id)).markdown;
    expect(inserted).toBe(
      '# 書房改造\n\n第一句。第二句。第三句也改了。\n\n全新的一段。\n\n第二段。\n',
    );
    const done = rewrite.snapshot.done;
    expect(done?.label).toBe('已插入');
    expect(done?.original).toBe('');
    expect(inserted.slice(done?.range.start, done?.range.end)).toBe('全新的一段。');
  });

  it('saves pending edits before generating, so the candidate is based on them', async () => {
    await ready();
    const { ws, rewrite } = open();
    const edited = MD.replace('第二段。', '第二段改了。');
    ws.edit({ markdown: edited });
    provider.replies.push('改寫。');
    await rewrite.generate({ mode: 'polish', range: null });
    expect((await client.works.get(work.id)).markdown).toBe(edited);
    await until(() => rewrite.snapshot.done !== null, 'written');
    // The write sits on the saved edits: the revision before it is the edited text.
    const before = rewrite.snapshot.done?.previousRevisionId ?? '';
    expect((await client.works.revision(work.id, before)).markdown).toBe(edited);
  });

  it('opens the conflict flow with the composed text when the work changed meanwhile', async () => {
    await ready();
    const { ws, rewrite } = open();
    // The work changes elsewhere while the AI is still writing its answer.
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    provider.replies.push(async () => {
      await gate;
      return '第一句改。第二句。第三句。';
    });
    await rewrite.generate({ mode: 'polish', range: paraRange });
    const other = await client.works.patch(work.id, {
      base_revision: work.current_revision_id,
      markdown: `${MD}別處加的。\n`,
    });
    release();
    await until(() => ws.snapshot.status === 'conflict', 'conflict flow');
    expect(rewrite.snapshot.done).toBeNull();
    expect(ws.snapshot).toMatchObject({
      status: 'conflict',
      conflictRevision: other.current_revision_id,
    });
    expect(ws.snapshot.draft.markdown).toBe(MD.replace('第一句。', '第一句改。'));
    // Nothing was overwritten on the server.
    expect((await client.works.get(work.id)).markdown).toBe(`${MD}別處加的。\n`);
  });

  it('shows a failure with its reason and retries the same job', async () => {
    await ready();
    const { rewrite } = open();
    provider.replies.push(new Error('boom'), '第一句。');
    await rewrite.generate({ mode: 'shorten', range: paraRange });
    await until(() => rewrite.snapshot.phase === 'failed', 'failure');
    expect(rewrite.snapshot.failure?.code).toBe('unknown');
    await rewrite.retry();
    await until(() => rewrite.snapshot.done !== null, 'written after retry');
    expect(rewrite.snapshot.done?.result.text).toBe('第一句。');
  });

  it('stops a running generation', async () => {
    await ready();
    const { rewrite } = open();
    let started = false;
    provider.replies.push(
      (signal) =>
        new Promise((_, reject) => {
          started = true;
          signal.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        }),
    );
    await rewrite.generate({ mode: 'polish', range: null });
    await until(() => started, 'provider call');
    const jobs = await client.ai.jobs({ work_id: work.id });
    await rewrite.stop();
    expect(rewrite.snapshot.phase).toBe('idle');
    const id = jobs.items[0]?.id ?? '';
    expect((await client.ai.job(id)).status).toBe('cancelled');
  });

  it('says so when the rewrite changes nothing, and writes nothing', async () => {
    await ready();
    const { rewrite } = open();
    provider.replies.push(PARA);
    await rewrite.generate({ mode: 'polish', range: paraRange });
    await until(() => rewrite.snapshot.notice !== null, 'no-change notice');
    expect(rewrite.snapshot).toMatchObject({
      phase: 'idle',
      nothing: 'unchanged',
      notice: '這次沒有產生修改',
    });
    expect((await client.works.get(work.id)).markdown).toBe(MD);
    rewrite.dismiss();
    expect(rewrite.snapshot).toMatchObject({ nothing: null, notice: null });
  });

  it('stands among the messages by when it came to what it shows (QC-268)', async () => {
    const at = (s: number) => ({
      created_at: new Date(1_700_000_000_000 + s * 1000).toISOString(),
    });
    const thread = [at(1), at(1), at(5), at(5)];
    expect(placeAmong(thread, at(3).created_at)).toBe(2);
    expect(placeAmong(thread, at(0).created_at)).toBe(0);
    expect(placeAmong(thread, at(9).created_at)).toBe(4);
    expect(placeAmong(thread, null)).toBe(4);

    await ready();
    const { rewrite } = open();
    expect(rewrite.snapshot.at).toBeNull();
    provider.replies.push(MD);
    await rewrite.generate({ mode: 'polish', range: null });
    const asked = rewrite.snapshot.at;
    await until(() => rewrite.snapshot.nothing === 'unchanged', 'the answer');
    const answered = rewrite.snapshot.at;
    expect(Date.parse(answered ?? '')).toBeGreaterThanOrEqual(Date.parse(asked ?? ''));
    await rewrite.loadProvider();
    expect(rewrite.snapshot.at).toBe(answered);
  });

  it.each([
    [null, '已經寫完'],
    ['unsupported', '找不到依據'],
  ])(
    'an article with nothing to add is an answer, not a failure (QC-268): %s',
    async (detail, said) => {
      await ready();
      const { rewrite } = open();
      const read = client.ai.job.bind(client.ai);
      vi.spyOn(client.ai, 'job').mockImplementation(async (id) => {
        const job = await read(id);
        return job.status === 'failed'
          ? { ...job, error_code: 'nothing_to_add', error_detail: detail }
          : job;
      });
      provider.replies.push(' ');
      await rewrite.generate({ mode: 'continue', targetChars: 300, range: null });
      await until(() => rewrite.snapshot.nothing !== null, 'the answer');
      expect(rewrite.snapshot).toMatchObject({
        phase: 'idle',
        nothing: 'finished',
        notice: expect.stringContaining(said) as string,
        failure: null,
        done: null,
      });
      expect((await client.works.get(work.id)).markdown).toBe(MD);
      // Asking again starts over.
      provider.replies.push('第三段。');
      await rewrite.retry();
      expect(rewrite.snapshot.nothing).toBeNull();
      await until(() => rewrite.snapshot.done !== null, 'the write');
    },
  );
});
