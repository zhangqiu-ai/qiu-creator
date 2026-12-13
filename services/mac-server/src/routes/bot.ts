import {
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
    (req, reply) => {
      const result = bot.send(req.body, requirePrincipal(req.principal));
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
