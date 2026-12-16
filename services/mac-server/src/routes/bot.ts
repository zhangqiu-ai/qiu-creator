import {
  BotMessageRemovalSchema,
  BotPageSchema,
  BotResolveSchema,
  BotQuerySchema,
  BotSendRequestSchema,
  BotTaskSchema,
  ErrorResponseSchema,
  IDEMPOTENT_REPLAYED_HEADER,
  IdSchema,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import { requirePrincipal } from '../auth/token-service.js';
import type { BotService } from '../bot/bot-service.js';
import type { App } from '../http/app-type.js';

export function registerBotRoutes(app: App, bot: BotService) {
  const errors = {
    400: ErrorResponseSchema,
    401: ErrorResponseSchema,
    403: ErrorResponseSchema,
    404: ErrorResponseSchema,
    409: ErrorResponseSchema,
    422: ErrorResponseSchema,
  };
  app.get(
    '/api/v1/bot/tasks',
    {
      schema: {
        description: 'Shared creator bot history for the Mac and paired devices.',
        querystring: BotQuerySchema,
        response: { 200: BotPageSchema, ...errors },
      },
    },
    (req) => bot.list(req.query),
  );
  app.post(
    '/api/v1/bot/tasks',
    {
      schema: {
        description:
          'Durably delegate a creator task. Same author and request key return the latest task state.',
        body: BotSendRequestSchema,
        response: { 202: BotTaskSchema, ...errors },
      },
    },
    async (req, reply) => {
      const result = await bot.send(req.body, requirePrincipal(req.principal));
      if (result.replayed) reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
      reply.code(202);
      return result.task;
    },
  );
  app.post(
    '/api/v1/bot/tasks/:id/resolve',
    {
      schema: {
        description: 'Approve or decline one server-held proposal exactly once.',
        params: z.object({ id: IdSchema }),
        body: BotResolveSchema,
        response: { 200: BotTaskSchema, ...errors },
      },
    },
    (req) => bot.resolve(req.params.id, req.body, requirePrincipal(req.principal)),
  );
  // mobile-bot-cleanup-api: a task is one turn, the author's message and the reply.
  app.delete(
    '/api/v1/bot/tasks/:id/text',
    {
      schema: {
        description:
          "Recall the author's message: it leaves the history and later turns' context (soft delete, no time limit). A turn still in progress is stopped and its unfinished reply removed too; a finished reply stays. Repeating returns 200 with `already: true`. Emits `bot.changed` (`data.change: message_removed`).",
        params: z.object({ id: IdSchema }),
        response: { 200: BotMessageRemovalSchema, ...errors },
      },
    },
    (req) => bot.removeMessage(req.params.id, 'text', requirePrincipal(req.principal)),
  );
  app.delete(
    '/api/v1/bot/tasks/:id/reply',
    {
      schema: {
        description:
          "Delete the reply: it leaves the history and later turns' context (soft delete). A turn still in progress is stopped first. Reminders, memories and work edits it made are kept and listed in `kept_side_effects`. Repeating returns 200 with `already: true`. Emits `bot.changed` (`data.change: message_removed`).",
        params: z.object({ id: IdSchema }),
        response: { 200: BotMessageRemovalSchema, ...errors },
      },
    },
    (req) => bot.removeMessage(req.params.id, 'reply', requirePrincipal(req.principal)),
  );
  app.post(
    '/api/v1/bot/tasks/:id/cancel',
    {
      schema: {
        description: 'Stop future work without undoing already completed steps.',
        params: z.object({ id: IdSchema }),
        response: { 200: BotTaskSchema, ...errors },
      },
    },
    (req) => bot.cancel(req.params.id),
  );
}
