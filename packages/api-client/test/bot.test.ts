import { describe, expect, it } from 'vitest';
import type { BotStreamEvent, BotTask, ChangeEvent } from '@qiu-creator/contracts';
import { botReplies, botStream } from '@qiu-creator/contracts/fixtures/bot';
import { applyBotStream, createClient, type FetchLike } from '../src/index.js';

const change: ChangeEvent = {
  seq: 7,
  entity: 'system',
  entity_id: 'bot',
  action: 'bot.changed',
  data: {},
  created_at: '2026-12-17T12:00:00.000Z',
};
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function play(events: readonly BotStreamEvent[], from?: BotTask) {
  let task = from;
  for (const event of events) task = applyBotStream(task, event) ?? undefined;
  return task;
}

describe('bot.stream (QC-285)', () => {
  it('is asked for by those who listen, and unknown events do not end the stream', async () => {
    const urls: string[] = [];
    const fetch: FetchLike = (url) => {
      urls.push(url);
      return Promise.resolve(
        new Response(
          sse('bot.stream', botStream[0]) +
            sse('from.the.future', { hello: 1 }) +
            sse('bot.stream', { type: 'from_the_future' }) +
            sse('bot.changed', change),
        ),
      );
    };
    const client = createClient({ baseUrl: 'http://mac', token: 't', fetch });
    const changes: ChangeEvent[] = [];
    const streamed: BotStreamEvent[] = [];
    await client.events.subscribe((e) => changes.push(e), {
      onBotStream: (e) => streamed.push(e),
    });
    await client.events.subscribe((e) => changes.push(e));
    expect(urls).toEqual(['http://mac/api/v1/events?bot_stream=1', 'http://mac/api/v1/events']);
    expect(changes).toEqual([change, change]);
    expect(streamed).toEqual([botStream[0]]);
  });

  it('builds the reply; what comes twice or late changes nothing', () => {
    const end = play(botStream);
    expect(end).toEqual(botReplies.works);
    expect(play(botStream.flatMap((e) => [e, e]))).toEqual(end);
    for (const event of botStream) expect(applyBotStream(end, event)?.reply).toBe(end?.reply);
  });

  it('asks for the whole turn after a gap', () => {
    const [begin, , , , second] = botStream;
    if (begin?.type !== 'task' || second === undefined) throw new Error('fixture');
    expect(applyBotStream(undefined, second)).toBeNull();
    expect(applyBotStream(begin.task, second)).toBeNull();
    expect(applyBotStream(begin.task, { ...second, attempt: 2 })).toBeNull();
  });

  it('starts over on a retry, and does not bring deleted words back', () => {
    const again: BotTask = { ...botReplies.failed, attempt: 2, reply: '', status: 'running' };
    const event = { type: 'task' as const, task_id: again.id, attempt: 2, task: again };
    expect(applyBotStream(botReplies.failed, event)).toBe(again);
    const old = { ...event, attempt: 1, task: botReplies.failed };
    expect(applyBotStream(again, old)).toBe(again);
    const removed: BotTask = {
      ...botReplies.failed,
      reply: '',
      reply_deleted_at: '2026-12-17T13:00:00.000Z',
    };
    expect(applyBotStream(removed, old)).toBe(removed);
  });
});
