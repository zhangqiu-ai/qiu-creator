import {
  BrowserDraftClaimSchema,
  BrowserDraftJobSchema,
  BrowserDraftLatestSchema,
  BrowserDraftQuerySchema,
  BrowserDraftReportSchema,
  BrowserDraftStartSchema,
  ErrorResponseSchema,
  IdSchema,
} from '@qiu-creator/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requirePrincipal } from '../auth/token-service.js';
import { ServiceError } from '../errors.js';
import type { App } from '../http/app-type.js';
import type { BrowserDrafts } from '../publishing/browser-drafts.js';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const base = '/api/v1/publishing/browser-drafts';
const params = z.strictObject({ id: IdSchema });
const errors = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
  409: ErrorResponseSchema,
  422: ErrorResponseSchema,
};

function caller(req: FastifyRequest, desktopOnly = false) {
  const actor = requirePrincipal(req.principal);
  if (actor.kind === 'owner' && loopback.has(req.socket.remoteAddress ?? '')) return actor;
  if (!desktopOnly && actor.kind === 'device') return actor;
  throw new ServiceError(403, 'forbidden', 'requires a local owner or an authorized device');
}

export function registerBrowserDraftRoutes(app: App, drafts: BrowserDrafts): void {
  app.post(
    base,
    {
      schema: {
        description: 'Hand a versioned draft to the connected Mac browser once. Never publishes.',
        body: BrowserDraftStartSchema,
        response: { 202: BrowserDraftJobSchema, ...errors },
      },
    },
    (req, reply) => {
      const job = drafts.start(caller(req), req.body);
      reply.code(202);
      return job;
    },
  );

  app.get(
    base + '/latest',
    {
      schema: {
        description:
          'Desktop availability and the latest draft from this device for the work and platform.',
        querystring: BrowserDraftQuerySchema,
        response: { 200: BrowserDraftLatestSchema, ...errors },
      },
    },
    (req) => drafts.latest(caller(req), req.query.workId, req.query.platform),
  );

  app.post(
    base + '/:id/cancel',
    {
      schema: {
        description:
          'Stop the handoff. A running draft waits for the desktop to acknowledge cancellation.',
        params,
        response: { 200: BrowserDraftJobSchema, ...errors },
      },
    },
    (req) => drafts.cancel(caller(req), req.params.id),
  );

  app.post(
    base + '/claim',
    {
      schema: {
        description: 'Local owner only. Advertise readiness and claim at most one pending handoff.',
        response: { 200: BrowserDraftClaimSchema, ...errors },
      },
    },
    (req) => {
      caller(req, true);
      return drafts.claim();
    },
  );

  app.post(
    base + '/:id/report',
    {
      schema: {
        description:
          'Local owner only. Report progress and check whether the device requested a stop.',
        params,
        body: BrowserDraftReportSchema,
        response: { 200: BrowserDraftJobSchema, ...errors },
      },
    },
    (req) => {
      caller(req, true);
      return drafts.report(req.params.id, req.body);
    },
  );
}
