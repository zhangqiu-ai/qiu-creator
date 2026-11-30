import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION, type AiProvider, type WorkDetail } from '@qiu-creator/contracts';
import {
  buildServer,
  type BuildServerOptions,
  type CreatorHubServer,
} from '@qiu-creator/mac-server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FULL_TEXT_KEPT,
  forgetFullTextResults,
  FullTextSession,
} from '../src/renderer/ai-fulltext.js';
import { AiProviders } from '../src/renderer/ai-session.js';
import { WorkSession } from '../src/renderer/work-session.js';

/**
 * Integration (QC-151): 全文 prompts in the AI panel against a real mac-server.
 * Their results are shown apart and never written into the work.
 * The provider is an in-process fake injected into the server: no request
 * leaves the machine, and no key touches the Keychain.
 */
const TOKEN = 'test-token-0123456789abcdef';
const MD = '# 書房改造\n\n第一句。第二句。第三句。\n\n第二段。\n';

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
  forgetFullTextResults();
  for (const d of disposers.splice(0)) d();
  await server.app.close();
  fs.rmSync(home, { recursive: true, force: true });
});

async function ready(): Promise<void> {
  await client.ai.setKey('anthropic', 'sk-ant-fake-0123456789abcdef');
  await client.ai.consent('anthropic', AI_NOTICE_VERSION);
}

function open(of: WorkDetail = work) {
  const ws = new WorkSession(client, of, { autosaveMs: 10_000 });
  const providers = new AiProviders(client);
  const full = new FullTextSession(client, ws, providers, 20);
  disposers.push(() => {
    full.dispose();
    ws.dispose();
  });
  return { ws, full };
}

async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function summaryPrompt(name = '文章摘要提取') {
  return client.ai.prompts.create({ name, content: '摘要 {全文}', scene: 'full' });
}

describe('FullTextSession', () => {
  it('shows the result apart and leaves the work and its history as they were', async () => {
    await ready();
    const prompt = await summaryPrompt();
    const before = await client.works.get(work.id);
    const revs = (await client.works.revisions(work.id)).items.length;
    const { full } = open();
    provider.replies.push('這篇講書房改造。\n\n- 第一點');
    await full.generate({ promptId: prompt.id, promptName: prompt.name });
    await until(() => full.snapshot.results.length === 1, 'result');
    const [r] = full.snapshot.results;
    expect(r?.text).toBe('這篇講書房改造。\n\n- 第一點');
    expect(r?.input.promptName).toBe('文章摘要提取');
    expect(r?.model.provider).toBe('anthropic');
    expect(full.snapshot.phase).toBe('idle');
    // The prompt read the whole article.
    expect(provider.prompts[0]).toContain('第二段。');
    const after = await client.works.get(work.id);
    expect(after.markdown).toBe(before.markdown);
    expect(after.current_revision_id).toBe(before.current_revision_id);
    expect((await client.works.revisions(work.id)).items).toHaveLength(revs);
  });

  it('saves the text on screen first, so the prompt reads what the person sees', async () => {
    await ready();
    const prompt = await summaryPrompt();
    const { ws, full } = open();
    ws.edit({ markdown: `${MD}\n剛打的第三段。\n` });
    provider.replies.push('摘要');
    await full.generate({ promptId: prompt.id, promptName: prompt.name });
    await until(() => full.snapshot.results.length === 1, 'result');
    expect(provider.prompts[0]).toContain('剛打的第三段。');
  });

  it('重新生成 adds a newer result on top and keeps the earlier ones, up to the limit', async () => {
    await ready();
    const prompt = await summaryPrompt();
    const { full } = open();
    provider.replies.push('第 1 版');
    await full.generate({ promptId: prompt.id, promptName: prompt.name, instruction: '短一點' });
    await until(() => full.snapshot.results.length === 1, 'first');
    for (let i = 2; i <= FULL_TEXT_KEPT + 1; i++) {
      provider.replies.push(`第 ${String(i)} 版`);
      await full.regenerate(full.snapshot.results[0]?.id ?? '');
      await until(
        () => full.snapshot.results[0]?.text === `第 ${String(i)} 版`,
        `version ${String(i)}`,
      );
    }
    expect(full.snapshot.results.map((r) => r.text)).toEqual(
      Array.from({ length: FULL_TEXT_KEPT }, (_, i) => `第 ${String(FULL_TEXT_KEPT + 1 - i)} 版`),
    );
    // Run again with what the first run was given.
    expect(provider.prompts.every((p) => p.includes('短一點'))).toBe(true);
  });

  it('keeps each work’s results when it is left and opened again, until removed', async () => {
    await ready();
    const prompt = await summaryPrompt();
    const first = open();
    provider.replies.push('甲的摘要');
    await first.full.generate({ promptId: prompt.id, promptName: prompt.name });
    await until(() => first.full.snapshot.results.length === 1, 'result');
    first.full.dispose();

    const other = await client.works.create({
      title: '另一篇',
      markdown: '# 另一篇\n',
      source: 'mac-app',
    });
    expect(open(other).full.snapshot.results).toHaveLength(0);

    const again = open();
    expect(again.full.snapshot.results.map((r) => r.text)).toEqual(['甲的摘要']);
    const id = again.full.snapshot.results[0]?.id ?? '';
    again.full.remove(id);
    expect(again.full.snapshot.results).toHaveLength(0);
    expect(open().full.snapshot.results).toHaveLength(0);
  });

  it('reports a failure, and 重試 runs the same prompt again', async () => {
    await ready();
    const prompt = await summaryPrompt();
    const { full } = open();
    provider.replies.push(new Error('boom'), '重試後的摘要');
    await full.generate({ promptId: prompt.id, promptName: prompt.name });
    await until(() => full.snapshot.phase === 'failed', 'failure');
    expect(full.snapshot.failure?.code).toBe('unknown');
    expect(full.snapshot.results).toHaveLength(0);
    await full.retry();
    await until(() => full.snapshot.results.length === 1, 'retried');
    expect(full.snapshot.results[0]?.text).toBe('重試後的摘要');
    expect(full.snapshot.failure).toBeNull();
  });

  it('asks for a key first when no provider is ready', async () => {
    const prompt = await summaryPrompt();
    const { full } = open();
    await full.generate({ promptId: prompt.id, promptName: prompt.name });
    expect(full.snapshot.block).toBe('key');
    expect(full.snapshot.phase).toBe('idle');
    expect(provider.prompts).toHaveLength(0);
  });
});
