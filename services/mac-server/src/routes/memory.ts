import {
  IdSchema,
  MemoryReviewActionSchema,
  MemoryReviewQuerySchema,
  MemoryReviewResultSchema,
  MemoryReviewsSchema,
  MemoryReviewSchema,
  MemoryUsesSchema,
  MemoryStateSchema,
  MemoryActionSchema,
  ReminderStateSchema,
  ReminderActionSchema,
  ErrorResponseSchema,
} from '@qiu-creator/contracts';
import { z } from 'zod';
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
  const reviews = memory.pipeline.reviews;
  const reviewId = z.object({ id: IdSchema });
  const mem = { 200: MemoryStateSchema, ...errors };
  const follow = { 200: ReminderStateSchema, ...errors };
  app.get(
    '/api/v1/memory',
    { schema: { description: 'Private memory and supporting sources.', response: mem } },
    () => reviews.state(memory.list()),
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
    (req) => {
      if (req.body.op === 'consolidate') reviews.retryFailed();
      if (req.body.op === 'rollback' && reviews.rollback(req.body.id, req.body.revision))
        return reviews.state(memory.list());
      return reviews.state(memory.apply(req.body));
    },
  );
  app.get(
    '/api/v1/memory/reviews',
    {
      schema: {
        description: 'List visible private memory proposals.',
        querystring: MemoryReviewQuerySchema,
        response: { 200: MemoryReviewsSchema, ...errors },
      },
    },
    (req) => reviews.list(req.query),
  );
  app.get(
    '/api/v1/memory/reviews/:id',
    {
      schema: {
        description: 'Inspect a versioned proposal and its evidence.',
        params: reviewId,
        response: { 200: MemoryReviewSchema, ...errors },
      },
    },
    (req) => reviews.get(req.params.id),
  );
  app.post(
    '/api/v1/memory/reviews/:id/resolve',
    {
      schema: {
        description: 'Resolve one version of a private memory proposal.',
        params: reviewId,
        body: MemoryReviewActionSchema,
        response: { 200: MemoryReviewResultSchema, ...errors },
      },
    },
    (req) => reviews.resolve(req.params.id, req.body, requirePrincipal(req.principal).id),
  );
  app.get(
    '/api/v1/memory/uses/:turn_id',
    {
      schema: {
        description: 'Inspect authorized evidence supplied, applied or cited in a turn.',
        params: z.object({ turn_id: z.string().min(1).max(256) }),
        response: { 200: MemoryUsesSchema, ...errors },
      },
    },
    (req) => reviews.uses(req.params.turn_id),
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
