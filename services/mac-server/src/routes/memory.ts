import {
  MemoryStateSchema,
  MemoryActionSchema,
  ReminderStateSchema,
  ReminderActionSchema,
  ErrorResponseSchema,
} from '@qiu-creator/contracts';
import { requirePrincipal } from '../auth/token-service.js';
import type { App } from '../http/app-type.js';
import type { MemoryService } from '../memory/service.js';
import type { ReminderService } from '../reminders/service.js';
export function registerMemoryRoutes(app: App, memory: MemoryService, reminders: ReminderService) {
  const errors = {
    400: ErrorResponseSchema,
    401: ErrorResponseSchema,
    403: ErrorResponseSchema,
    404: ErrorResponseSchema,
    409: ErrorResponseSchema,
    422: ErrorResponseSchema,
  };
  const mem = { 200: MemoryStateSchema, ...errors };
  const follow = { 200: ReminderStateSchema, ...errors };
  app.get(
    '/api/v1/memory',
    { schema: { description: 'Private memory and supporting sources.', response: mem } },
    () => memory.list(),
  );
  app.post(
    '/api/v1/memory',
    {
      schema: {
        description: 'Manage personal memory and recall policies.',
        body: MemoryActionSchema,
        response: mem,
      },
    },
    (req) => memory.apply(req.body),
  );
  app.get(
    '/api/v1/reminders',
    { schema: { description: 'List authorized follow-ups and delivery state.', response: follow } },
    (req) => reminders.list(requirePrincipal(req.principal)),
  );
  app.post(
    '/api/v1/reminders',
    {
      schema: {
        description: 'Manage goals, schedules and device notifications.',
        body: ReminderActionSchema,
        response: follow,
      },
    },
    (req) => reminders.apply(req.body, requirePrincipal(req.principal)),
  );
}
