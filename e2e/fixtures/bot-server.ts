import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { BotStreamEvent, BotTask } from '../../packages/contracts/src/index.js';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
type Answer = BotTask | 409 | 404;

export interface BotCall {
  method: string;
  /** After `/api/v1/bot/tasks`: '' for the list, '/<id>/retry' and so on. */
  path: string;
  body: Record<string, unknown>;
}

/**
 * The contract's Bot replies (QC-286) on the real renderer, IPC, API client and event stream.
 * Only the Bot's own endpoints are scripted: what the spec does with a call is what it answers.
 */
export function botServer(server: Server, answer: (call: BotCall) => Answer) {
  const tasks: BotTask[] = [];
  const calls: BotCall[] = [];
  const streams = new Set<ServerResponse>();
  const suggestions: { text: string; reason: string }[] = [];
  const handlers = server.listeners('request') as Handler[];
  const base = '/api/v1/bot/tasks';
  const put = (task: BotTask) => {
    const at = tasks.findIndex(({ id }) => id === task.id);
    if (at < 0) tasks.push(task);
    else tasks[at] = task;
  };
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '';
    const path = url.split('?')[0] ?? '';
    if (path === '/api/v1/events' && url.includes('bot_stream=1')) {
      streams.add(res);
      req.on('close', () => streams.delete(res));
    }
    if (!path.startsWith(base)) {
      for (const handler of handlers) handler.call(server, req, res);
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') {
      const one = tasks.find(({ id }) => path === `${base}/${id}`);
      res.end(
        JSON.stringify(
          one ?? { items: tasks, has_more: false, engine: 'local', suggestions: [...suggestions] },
        ),
      );
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      const call: BotCall = {
        method: req.method ?? '',
        path: path.slice(base.length),
        body: body === '' ? {} : (JSON.parse(body) as Record<string, unknown>),
      };
      calls.push(call);
      const result = answer(call);
      if (typeof result === 'number') {
        res
          .writeHead(result)
          .end(
            JSON.stringify({
              error: { code: 'conflict', message: 'Changed since', request_id: 'x' },
            }),
          );
        return;
      }
      put(result);
      res.end(JSON.stringify(result));
    });
  });
  return {
    tasks,
    calls,
    suggestions,
    put,
    connected: () => streams.size > 0,
    /** The service's own state first, then what it tells: a poll never reads more than was sent. */
    emit(event: BotStreamEvent) {
      const now = tasks.find(({ id }) => id === event.task_id);
      if (event.type === 'task') put(event.task);
      else if (now && event.type === 'delta')
        put({ ...now, reply: now.reply.slice(0, event.offset) + event.text });
      else if (now && event.type === 'replace') put({ ...now, reply: event.text });
      else if (now && event.type === 'card') {
        const cards = [...(now.cards ?? [])];
        cards[event.index] = event.card;
        put({ ...now, cards });
      }
      for (const res of streams) res.write(`event: bot.stream\ndata: ${JSON.stringify(event)}\n\n`);
    },
  };
}
