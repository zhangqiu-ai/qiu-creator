import { randomUUID } from 'node:crypto';
import type { BotTask } from '@qiu-creator/contracts';
import { streamed, type FakeReply, type SeenRequest, type StreamScript } from './fake-ai.js';
import type { TestServer } from './helpers.js';

/** What a scripted model does in one step of the Bot's loop (QC-285), in OpenAI's format. */

type CallInput = [name: string, input?: Record<string, unknown>];

/** Calls tools, all at once. */
export const uses = (...calls: CallInput[]): FakeReply =>
  streamed('openai', { chunks: [], calls: calls.map(([name, input = {}]) => ({ name, input })) });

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
