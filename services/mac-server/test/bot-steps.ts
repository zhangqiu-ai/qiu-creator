import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
  AI_NOTICE_VERSION,
  type AiProvider,
  type BotSendRequest,
  type BotTask,
} from '@qiu-creator/contracts';
import { afterEach } from 'vitest';
import { MemorySecretStore } from '../src/ai/secret-store.js';
import {
  FakeAiServer,
  streamed,
  type FakeReply,
  type SeenRequest,
  type StreamScript,
} from './fake-ai.js';
import { makeTempHome, startTestServer, type TestServer } from './helpers.js';

/** What a scripted model does in one step of the Bot's loop (QC-285), in OpenAI's format. */

type CallInput = [name: string, input?: Record<string, unknown>];

const CHANGES = /^(?:article_create|article_edit|platform_fill|publish_watch|reminder_change)$/u;
/** A model that takes everything for a plain order, unless a test has it say otherwise. */
export const call = (name: string, input: Record<string, unknown> = {}) => ({
  name,
  input: CHANGES.test(name) ? { author_wants: 'do_now', ...input } : input,
});
/** Calls tools, all at once. */
export const uses = (...calls: CallInput[]): FakeReply =>
  streamed('openai', { chunks: [], calls: calls.map(([name, input]) => call(name, input)) });

/** Answers, with cards (`reply_cards`) when given. */
export const says = (
  text: string,
  cards?: Record<string, unknown>,
  script: Partial<StreamScript> = {},
): FakeReply =>
  streamed('openai', {
    chunks: [text],
    ...(cards === undefined ? {} : { calls: [{ name: 'reply_cards', input: cards }] }),
    ...script,
  });

/** What the tools gave so far, as the model reads it: the last one first. */
export function results(seen: SeenRequest | undefined): Record<string, unknown>[] {
  const input = (seen?.body['input'] ?? []) as { type?: string; output?: string }[];
  return input
    .filter((i) => i.type === 'function_call_output')
    .map((i): Record<string, unknown> => {
      try {
        return JSON.parse(i.output ?? '') as Record<string, unknown>;
      } catch {
        return { error: i.output };
      }
    })
    .reverse();
}

export const send = (text: string) => ({
  text,
  idempotency_key: randomUUID(),
  provider: 'openai' as const,
});

/** The turn once nothing runs any more. */
export async function settled(s: TestServer, { id }: { id: string }): Promise<BotTask> {
  for (let n = 0; n < 200; n++) {
    const task = (await s.client.bot.list()).items.find((x) => x.id === id);
    if (task && task.status !== 'queued' && task.status !== 'running') return task;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Delegation did not progress');
}

/** A service on a temp home with a scripted provider; cleaned up after each test. */
export function botLab() {
  const homes: string[] = [];
  const servers = new Set<TestServer>();
  const fakes: FakeAiServer[] = [];
  afterEach(async () => {
    for (const s of servers) await s.close();
    servers.clear();
    for (const f of fakes.splice(0)) await f.stop();
    for (const d of homes.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  async function serve(home: string, fake: FakeAiServer, secrets = new MemorySecretStore()) {
    const s = await startTestServer({
      home,
      ai: { secrets, baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10 },
    });
    servers.add(s);
    return s;
  }
  async function start() {
    const fake = new FakeAiServer();
    await fake.start();
    fakes.push(fake);
    const home = makeTempHome();
    homes.push(home);
    const secrets = new MemorySecretStore();
    const s = await serve(home, fake, secrets);
    await s.client.ai.setKey('openai', 'fake-loop-openai-key');
    await s.client.ai.consent('openai', AI_NOTICE_VERSION);
    /** The service goes away in the middle, and another starts on the same library. */
    const restart = async (): Promise<TestServer> => {
      await s.close();
      servers.delete(s);
      return serve(home, fake, secrets);
    };
    return { s, fake, restart };
  }
  /** No provider was ever set up. */
  async function without(): Promise<TestServer> {
    const s = await startTestServer({ ai: { start: true } });
    servers.add(s);
    return s;
  }
  return { start, without };
}

export async function ask(s: TestServer, text: string, more: Partial<BotSendRequest> = {}) {
  return settled(s, await s.client.bot.send({ ...send(text), ...more }));
}
export const status = async (promise: Promise<unknown>): Promise<number | null> =>
  promise.then(
    () => null,
    (e: unknown) => (e as { status: number }).status,
  );
export const held = (reply: FakeReply, delayMs = 400): FakeReply => ({ ...reply, delayMs });
export const sent = (seen: SeenRequest | undefined): string => JSON.stringify(seen?.body ?? {});

/** Any provider, with a key and the author's consent. */
export async function setUp(s: TestServer, provider: AiProvider): Promise<void> {
  const relay = provider === 'new-api';
  // The relay's stored address is never reached: the adapter goes to the fake.
  const { notice } = await s.client.ai.setKey(
    provider,
    'fake-loop-key-0123456789',
    ...(relay ? ['https://relay.invalid/v1'] : []),
  );
  await s.client.ai.consent(
    provider,
    notice.version,
    ...(relay ? [notice.credential_id ?? ''] : []),
  );
}
