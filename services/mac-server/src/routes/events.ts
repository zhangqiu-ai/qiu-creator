import type { ServerResponse } from 'node:http';
import {
  AGENT_ACTIVITY_EVENT,
  BOT_STREAM_EVENT,
  CONVERSATION_STREAM_EVENT,
  EVENTS_PATH,
  type AgentActivityEvent,
  type BotStreamEvent,
  type ChangeEvent,
  type ConversationStreamEvent,
} from '@qiu-creator/contracts';
import type { AgentActivityService } from '../agents/agent-activity.js';
import { z } from 'zod';
import type { BotService } from '../bot/bot-service.js';
import type { ProjectScope } from '../auth/project-scope.js';
import type { ConversationService } from '../conversation/conversation-service.js';
import type { ChangeFeed } from '../events/change-feed.js';
import type { App } from '../http/app-type.js';
import { eventVisibility } from './session.js';

export const HEARTBEAT_MS = 15_000;

const EventsQuerySchema = z.object({
  /** Resume after this seq (same as the `Last-Event-ID` header, which wins when both are sent). */
  since: z.coerce.number().int().min(0).optional(),
  /** Also send `bot.stream` (QC-285). Apps before it end the stream at an event they do not know. */
  bot_stream: z.literal('1').optional(),
});

function writeEvent(res: ServerResponse, event: ChangeEvent): void {
  res.write(`id: ${event.seq}\nevent: ${event.action}\ndata: ${JSON.stringify(event)}\n\n`);
}

/** QC-096: no `id` line, so `Last-Event-ID` keeps pointing at the change log. */
function writeAgentEvent(res: ServerResponse, event: AgentActivityEvent): void {
  res.write(`event: ${AGENT_ACTIVITY_EVENT}\ndata: ${JSON.stringify(event)}\n\n`);
}

/** QC-208: 頁間 reply deltas; like agent activity, no `id` and never replayed. */
function writeConversationEvent(res: ServerResponse, event: ConversationStreamEvent): void {
  res.write(`event: ${CONVERSATION_STREAM_EVENT}\ndata: ${JSON.stringify(event)}\n\n`);
}

/** QC-285: the Bot's reply as it is written; no `id` and never replayed. */
function writeBotEvent(res: ServerResponse, event: BotStreamEvent): void {
  res.write(`event: ${BOT_STREAM_EVENT}\ndata: ${JSON.stringify(event)}\n\n`);
}

/**
 * `GET /api/v1/events`: Server-Sent Events for work, asset and job changes.
 * Requires the bearer token like every `/api` route, so clients use a
 * fetch-based SSE reader (browser `EventSource` cannot send headers; tokens
 * are never accepted in the URL). Reconnecting with `Last-Event-ID` replays
 * missed events from the durable change log.
 */
export function registerEventRoutes(
  app: App,
  feed: ChangeFeed,
  heartbeatMs = HEARTBEAT_MS,
  scope?: ProjectScope,
  agents?: AgentActivityService,
  conversation?: ConversationService,
  bot?: BotService,
): void {
  const open = new Set<ServerResponse>();

  // End streams before Fastify waits for connections to drain on close.
  app.addHook('preClose', (done) => {
    for (const res of open) res.end();
    open.clear();
    done();
  });

  app.get(
    EVENTS_PATH,
    {
      schema: {
        description:
          'Server-Sent Events stream of change events (event name = action, id = seq, data = ChangeEvent JSON). Send `Last-Event-ID` or `?since=` to replay missed events. A `: ping` comment is sent every 15s. The owner and paired devices also get `agent.activity` blocks (no id, not replayed; data = AgentActivityEvent JSON, QC-096) and `conversation.stream` blocks (頁間 reply deltas and endings; no id, not replayed: after a reconnect read the text with `GET /api/v1/works/:id/conversation`; data = ConversationStreamEvent JSON, QC-208). With `?bot_stream=1` they also get `bot.stream` (the creator Bot writing its reply; no id, not replayed: read the turn with `GET /api/v1/bot/tasks/:id` after a gap; data = BotStreamEvent JSON, QC-285).',
        querystring: EventsQuerySchema,
      },
    },
    (req, reply) => {
      const header = req.headers['last-event-id'];
      const fromHeader =
        typeof header === 'string' && /^\d+$/.test(header) ? Number(header) : undefined;
      const since = fromHeader ?? req.query.since ?? feed.latestSeq();

      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write(`retry: 3000\n: connected seq=${since}\n\n`);
      open.add(res);

      // QC-089: a token limited to projects only gets its works' events.
      const visible = scope === undefined ? () => true : eventVisibility(scope);
      // Subscribe before replaying so nothing committed in between is lost; dedupe by seq.
      let last = since;
      const send = (event: ChangeEvent): void => {
        if (event.seq <= last) return;
        last = event.seq;
        if (visible(event)) writeEvent(res, event);
      };
      const unsubscribeChanges = feed.subscribe(send);
      const isAppClient = req.principal?.kind === 'owner' || req.principal?.kind === 'device';
      // QC-096: agent live status goes to app clients (owner and paired devices) only.
      const unsubscribeAgents =
        agents !== undefined && isAppClient
          ? agents.subscribe((event) => {
              writeAgentEvent(res, event);
            })
          : () => undefined;
      // QC-208: conversation reply deltas go to app clients (owner and paired devices) only.
      const unsubscribeConversation =
        conversation !== undefined && isAppClient
          ? conversation.subscribe((event) => {
              writeConversationEvent(res, event);
            })
          : () => undefined;
      const unsubscribeBot =
        bot !== undefined && isAppClient && req.query.bot_stream === '1'
          ? bot.subscribe((event) => {
              writeBotEvent(res, event);
            })
          : () => undefined;
      const unsubscribe = (): void => {
        unsubscribeChanges();
        unsubscribeAgents();
        unsubscribeConversation();
        unsubscribeBot();
      };
      for (let batch = feed.since(since); batch.length > 0; batch = feed.since(last)) {
        for (const event of batch) send(event);
      }

      const ping = setInterval(() => res.write(': ping\n\n'), heartbeatMs);
      ping.unref();
      const cleanup = (): void => {
        clearInterval(ping);
        unsubscribe();
        open.delete(res);
      };
      req.raw.on('close', cleanup);
      res.on('close', cleanup);
    },
  );
}
