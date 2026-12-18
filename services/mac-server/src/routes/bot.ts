import {
  BotBriefSettingsSchema,
  BotJoinRequestSchema,
  BotMessageRemovalSchema,
  BotPageSchema,
  BotResolveSchema,
  BotRetryRequestSchema,
  BotQuerySchema,
  BotScheduleListSchema,
  BotScheduleSchema,
  BotSendRequestSchema,
  BotTaskSchema,
  BotUndoRequestSchema,
  ErrorResponseSchema,
  IDEMPOTENT_REPLAYED_HEADER,
  IdSchema,
  PatchBotBriefRequestSchema,
  PatchBotScheduleRequestSchema,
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
  // QC-285: one turn, followed, tried again, added to and taken back.
  app.get(
    '/api/v1/bot/tasks/:id',
    {
      schema: {
        description:
          'One turn as it is now, with the words written so far. For following `bot.stream`: read it when an event was missed.',
        params: z.object({ id: IdSchema }),
        response: { 200: BotTaskSchema, ...errors },
      },
    },
    (req) => bot.get(req.params.id),
  );
  app.post(
    '/api/v1/bot/tasks/:id/retry',
    {
      schema: {
        description:
          'Answer a failed or stopped turn again in place, or one failed step (`change_id`). What was done is not done twice. `attempt` is the one to try again; repeating it changes nothing. 409 `revision_conflict` when the work changed since: send `use_latest` to go on from the latest.',
        params: z.object({ id: IdSchema }),
        body: BotRetryRequestSchema,
        response: { 202: BotTaskSchema, ...errors },
      },
    },
    (req, reply) => {
      const task = bot.retry(req.params.id, req.body, requirePrincipal(req.principal));
      reply.code(202);
      return task;
    },
  );
  app.post(
    '/api/v1/bot/tasks/:id/messages',
    {
      schema: {
        description:
          'Add to the request while the Bot works on it. 409 once the reply is being written or done: send it as a message of its own.',
        params: z.object({ id: IdSchema }),
        body: BotJoinRequestSchema,
        response: { 200: BotTaskSchema, ...errors },
      },
    },
    (req) => bot.join(req.params.id, req.body, requirePrincipal(req.principal)),
  );
  app.post(
    '/api/v1/bot/tasks/:id/undo',
    {
      schema: {
        description:
          'Take back one change of the turn, or do it again (`redo`). 409 `revision_conflict` when it was changed since.',
        params: z.object({ id: IdSchema }),
        body: BotUndoRequestSchema,
        response: { 200: BotTaskSchema, ...errors },
      },
    },
    (req) => bot.undo(req.params.id, req.body, requirePrincipal(req.principal)),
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
  // QC-288: zero-cost daily brief settings & mute/unmute
  app.get(
    '/api/v1/bot/brief',
    {
      schema: {
        description: 'Get zero-cost rule-based daily brief settings and per-rule mute states.',
        response: { 200: BotBriefSettingsSchema, ...errors },
      },
    },
    () => bot.getBrief(),
  );
  app.patch(
    '/api/v1/bot/brief',
    {
      schema: {
        description: 'Toggle daily brief master switch or mute/unmute a specific brief rule.',
        body: PatchBotBriefRequestSchema,
        response: { 200: BotBriefSettingsSchema, ...errors },
      },
    },
    (req) => bot.patchBrief(req.body),
  );
  // QC-288: paid scheduled work management
  app.get(
    '/api/v1/bot/schedules',
    {
      schema: {
        description: 'List active paid scheduled Bot jobs.',
        response: { 200: BotScheduleListSchema, ...errors },
      },
    },
    () => bot.listSchedules(),
  );
  app.patch(
    '/api/v1/bot/schedules/:id',
    {
      schema: {
        description: 'Edit schedule weekday, time, model, or pause/resume state.',
        params: z.object({ id: IdSchema }),
        body: PatchBotScheduleRequestSchema,
        response: { 200: BotScheduleSchema, ...errors },
      },
    },
    (req) => bot.patchSchedule(req.params.id, req.body),
  );
  app.delete(
    '/api/v1/bot/schedules/:id',
    {
      schema: {
        description: 'Soft-delete a paid scheduled Bot job (can be restored with undo).',
        params: z.object({ id: IdSchema }),
        response: { 200: BotScheduleSchema, ...errors },
      },
    },
    (req) => bot.deleteSchedule(req.params.id),
  );
  app.post(
    '/api/v1/bot/schedules/:id/restore',
    {
      schema: {
        description: 'Restore a recently deleted paid scheduled Bot job.',
        params: z.object({ id: IdSchema }),
        response: { 200: BotScheduleSchema, ...errors },
      },
    },
    (req) => bot.restoreSchedule(req.params.id),
  );
  app.post(
    '/api/v1/bot/schedules/:id/run',
    {
      schema: {
        description:
          'Manually run a scheduled Bot job now (read-only, within approved budget cap).',
        params: z.object({ id: IdSchema }),
        response: { 202: BotTaskSchema, ...errors },
      },
    },
    (req, reply) => {
      const task = bot.runSchedule(req.params.id, requirePrincipal(req.principal));
      reply.code(202);
      return task;
    },
  );
}
