import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  AI_NOTICE_VERSION,
  placeholderCount,
  type AiProvider,
  type WorkDetail,
} from '@qiu-creator/contracts';
import {
  buildServer,
  type BuildServerOptions,
  type CreatorHubServer,
} from '@qiu-creator/mac-server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiProviders, RewriteSession } from '../src/renderer/ai-session.js';
import { WritingService } from '../src/renderer/create/writing.js';
import { DraftSession } from '../src/renderer/draft-session.js';
import { descriptionCounts } from '../src/renderer/image-post.js';
import { WorkSession } from '../src/renderer/work-session.js';

/**
 * 創作's AI (QC-268) against a real mac-server: 起草 with notes and a length, 停止, 接著往下寫 and
 * its 撤銷, and the notice before anything is sent. The provider is an in-process fake.
 */
const TOKEN = 'test-token-0123456789abcdef';

type Providers = NonNullable<NonNullable<BuildServerOptions['ai']>['providers']>;
type FakeProvider = NonNullable<Providers['anthropic']>;
type GenerateArgs = Parameters<FakeProvider['generateText']>;
type Reply = string | ((signal: AbortSignal) => Promise<string>);

class ScriptedProvider implements FakeProvider {
  readonly id = 'anthropic' as const;
  readonly replies: Reply[] = [];
  readonly prompts: string[] = [];
  async generateText(...[request]: GenerateArgs) {
    this.prompts.push(request.prompt);
    const next = this.replies.shift();
    if (next === undefined) throw new Error('no scripted reply');
    return {
      text: typeof next === 'string' ? next : await next(request.signal),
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
const disposers: (() => void)[] = [];

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-mac-create-'));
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
  client = createClient({
    baseUrl: await server.app.listen({ host: '127.0.0.1', port: 0 }),
    token: TOKEN,
  });
  await client.ai.setKey('anthropic', 'sk-ant-fake-0123456789abcdef');
});

afterEach(async () => {
  for (const d of disposers.splice(0)) d();
  await server.app.close();
  fs.rmSync(home, { recursive: true, force: true });
});

async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function article(markdown: string, title = '周末腌一坛泡菜'): Promise<WorkDetail> {
  return client.works.create({ title, markdown, source: 'mac-app' });
}

function drafting(work: WorkDetail) {
  const draft = new DraftSession(client, work.id, new AiProviders(client), () => undefined, 10);
  disposers.push(() => {
    draft.dispose();
  });
  return draft;
}

describe('用 AI 起草', () => {
  it('writes from the title, the notes and the length asked for', async () => {
    await client.ai.consent('anthropic', AI_NOTICE_VERSION);
    const work = await article('');
    const draft = drafting(work);
    provider.replies.push('周六早上去菜市场。\n\n【待补充：坛子的容量】\n');
    await draft.start(work.current_revision_id, null, {
      instruction: '写给第一次做的人。写上坛子的容量。',
      targetChars: 300,
    });
    await until(() => draft.snapshot.phase === 'written', 'the draft');
    expect(provider.prompts[0]).toContain('写给第一次做的人');
    expect(provider.prompts[0]).toContain('300');
    const now = await client.works.get(work.id);
    expect(now.markdown).toContain('周六早上去菜市场。');
    expect(draft.snapshot.written).toContain('周六早上去菜市场。');
    expect(placeholderCount(now.markdown)).toBe(1);
  });

  it('knows a draft well short of the length chosen from one that reached it', async () => {
    await client.ai.consent('anthropic', AI_NOTICE_VERSION);
    const line = (n: number) =>
      `第${String(n)}步，把坛子里的白菜压紧，再倒进凉开水，记下当天的日期。`;
    const brief = line(1);
    const full = Array.from({ length: 12 }, (_, i) => line(i + 1)).join('\n\n');
    for (const [replies, short] of [
      [[brief, brief], true],
      [[full], false],
    ] as const) {
      const work = await article('');
      const draft = drafting(work);
      provider.replies.push(...replies);
      await draft.start(work.current_revision_id, null, { targetChars: 300 });
      await until(() => draft.snapshot.phase === 'written', 'the draft');
      expect(draft.snapshot.short).toBe(short);
      draft.dismiss();
      expect(draft.snapshot.short).toBe(false);
    }
  });

  it('writes nothing once it was stopped', async () => {
    await client.ai.consent('anthropic', AI_NOTICE_VERSION);
    const work = await article('');
    const draft = drafting(work);
    let aborted = false;
    provider.replies.push(
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        }),
    );
    await draft.start(work.current_revision_id, null);
    await until(() => provider.prompts.length === 1, 'the request');
    await draft.stop();
    expect(draft.snapshot.phase).toBe('idle');
    await until(() => aborted, 'the abort');
    expect((await client.works.get(work.id)).current_revision_id).toBe(work.current_revision_id);
  });
});

describe('接著往下寫', () => {
  it('adds text after the end, and 撤銷 takes back only that while nothing was typed since', async () => {
    await client.ai.consent('anthropic', AI_NOTICE_VERSION);
    const work = await article('第一段。\n');
    const session = new WorkSession(client, work, { autosaveMs: 10_000 });
    const rewrite = new RewriteSession(client, session, new AiProviders(client), 10);
    disposers.push(() => {
      rewrite.dispose();
      session.dispose();
    });
    provider.replies.push('第二段是新的。');
    await rewrite.generate({ mode: 'continue', targetChars: 500, range: null });
    await until(() => rewrite.snapshot.done !== null, 'the text');
    expect(session.snapshot.draft.markdown).toMatch(/^第一段。\n\n第二段是新的。/);
    expect(rewrite.snapshot.done?.result.text).toContain('第二段是新的。');

    session.edit({ markdown: `${session.snapshot.draft.markdown}我又加了一句。` });
    expect(rewrite.canUndoByKey()).toBe(false);
    session.edit({ markdown: rewrite.snapshot.done?.written ?? '' });
    expect(rewrite.canUndoByKey()).toBe(true);
    expect(await rewrite.undo()).toBe('restored');
    expect(session.snapshot.draft.markdown).toBe('第一段。\n');
  });
});

describe('who it goes to', () => {
  it('is known before its notice was agreed to, with the cost, and nothing is sent', async () => {
    const work = await article('第一段。\n');
    const writing = new WritingService(client, work.id, new AiProviders(client));
    const service = await writing.load(null);
    expect(service).toMatchObject({ agreed: false, provider: { provider: 'anthropic' } });
    if (service === null) throw new Error('no service');
    const ask = { mode: 'continue', target_chars: 500 } as const;
    await writing.cost(ask, service);
    expect(provider.prompts).toEqual([]);
    await writing.agree(service.provider);
    expect((await writing.load(null))?.agreed).toBe(true);
    expect(await writing.cost(ask, service)).toBeGreaterThan(0);
    expect(provider.prompts).toEqual([]);
  });
});

describe('what is left and what fits', () => {
  it('counts 【待補充】 in either script, and nothing else', () => {
    expect(placeholderCount('a【待補充：價錢】b\n【待补充：地址】\n【重點】待補充')).toBe(2);
  });

  it('holds the shared description against each platform', () => {
    const over = descriptionCounts('字'.repeat(121)).filter((c) => c.over);
    expect(over.map((c) => c.platform)).toEqual(['wechat_mp']);
  });
});
