import {
  AiConsentRequestSchema,
  AiDefaultsSchema,
  PutAiDefaultsRequestSchema,
  AiEstimateResponseSchema,
  AiJobRecordSchema,
  type AiJobRecord,
  AiProviderListResponseSchema,
  AiProviderModelsQuerySchema,
  AiProviderModelsResponseSchema,
  AiProviderParamsSchema,
  AiProviderTestResponseSchema,
  AiProviderStatusSchema,
  AiSettingsSchema,
  AiUsageQuerySchema,
  AiUsageResponseSchema,
  CreateAiJobRequestSchema,
  CreateAiJobResponseSchema,
  ErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IdSchema,
  ListAiJobsQuerySchema,
  ListAiJobsResponseSchema,
  PatchAiProviderRequestSchema,
  PatchAiSettingsRequestSchema,
  SetAiKeyRequestSchema,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import type { AiService } from '../ai/ai-service.js';
import { requirePrincipal, type Principal } from '../auth/token-service.js';
import type { App } from '../http/app-type.js';
import type { IdempotencyService } from '../idempotency/idempotency-service.js';

const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
};
const conflict = { ...errorResponses, 409: ErrorResponseSchema };
const JobParamsSchema = z.object({ id: IdSchema });

/**
 * AI routes. All of `/api/v1/ai/*` is owner-only (see `auth/scopes.ts`):
 * agent tokens can neither manage keys nor spend money on AI calls.
 */
/** Fills in what a job's stored result cannot hold (QC-070: signed candidate URLs). */
export type AiJobDecorator = (job: AiJobRecord, principalId: string) => AiJobRecord;

export function registerAiRoutes(
  app: App,
  ai: AiService,
  idempotency: IdempotencyService,
  decorate: AiJobDecorator = (job) => job,
): void {
  const shown = (job: AiJobRecord, principal: Principal | null): AiJobRecord =>
    decorate(job, requirePrincipal(principal).id);
  // Provider status shows the New API Base URL (QC-057), which lives in the
  // Keychain credential: read it once before the first provider response.
  app.addHook('preHandler', async (req) => {
    if (req.routeOptions.url?.startsWith('/api/v1/ai/providers') === true) {
      await ai.loadNewApiBaseUrl();
    }
  });

  app.get(
    '/api/v1/ai/defaults',
    {
      schema: {
        description:
          'Default provider per task (QC-057): `rewrite`, `title`, `video` (Gemini only). Null = not set; the app keeps choosing the first ready provider.',
        response: { 200: AiDefaultsSchema, ...errorResponses },
      },
    },
    () => ai.defaults(),
  );

  app.put(
    '/api/v1/ai/defaults',
    {
      schema: {
        description:
          'Replace the defaults per task; omitted fields are cleared to null. Provider ids only; `video` must be `gemini` or null.',
        body: PutAiDefaultsRequestSchema,
        response: { 200: AiDefaultsSchema, ...errorResponses },
      },
    },
    (req) => ai.putDefaults(req.body),
  );

  app.get(
    '/api/v1/ai/providers',
    {
      schema: {
        description:
          'AI providers, configured models, key status and first-use consent. Credentials are write-only.',
        response: { 200: AiProviderListResponseSchema, ...errorResponses },
      },
    },
    () => ({ items: ai.listProviders() }),
  );

  app.get(
    '/api/v1/ai/providers/:provider/models',
    {
      schema: {
        description:
          'Models the stored New API key can use, from `GET {base_url}/models` on the relay (QC-054). Call it only when the user opens the model list. Cached for 10 minutes per key and Base URL; `refresh=1` asks again. 409 `ai_key_missing` without a key; 502 `ai_key_invalid` (401/403), `ai_gateway_unreachable` or `ai_gateway_bad_response` with `details.reason`. The key never leaves the Mac. Other providers: 400.',
        params: AiProviderParamsSchema,
        querystring: AiProviderModelsQuerySchema,
        response: { 200: AiProviderModelsResponseSchema, 502: ErrorResponseSchema, ...conflict },
      },
    },
    (req) => ai.listModels(req.params.provider, req.query.refresh === '1'),
  );

  app.post(
    '/api/v1/ai/providers/:provider/test',
    {
      schema: {
        description:
          '測試連線 (QC-057): one free, content-free model-list request to the provider with the stored key (New API: `GET {base_url}/models`; also refreshes the model list cache). Send it only when the user asks. 200 with `ok`, `latency_ms`, `model_count`, `text_model_listed`; a failed probe is still 200 with `ok: false` and `error` (`ai_key_invalid`, `ai_gateway_unreachable` incl. `reason: quota`, `ai_gateway_bad_response`). 409 `ai_key_missing` without a key. The key never leaves the Mac.',
        params: AiProviderParamsSchema,
        response: { 200: AiProviderTestResponseSchema, ...conflict },
      },
    },
    (req) => ai.testProvider(req.params.provider),
  );

  app.patch(
    '/api/v1/ai/providers/:provider',
    {
      schema: {
        description: 'Set the text model (and, for Gemini, the video model).',
        params: AiProviderParamsSchema,
        body: PatchAiProviderRequestSchema,
        response: { 200: AiProviderStatusSchema, ...errorResponses },
      },
    },
    (req) => ai.patchProvider(req.params.provider, req.body),
  );

  app.put(
    '/api/v1/ai/providers/:provider/key',
    {
      schema: {
        description:
          "Store the provider's API key in the macOS Keychain. Write-only: no endpoint returns it, and it is never logged.",
        params: AiProviderParamsSchema,
        body: SetAiKeyRequestSchema,
        response: { 200: AiProviderStatusSchema, ...conflict },
      },
    },
    (req) => ai.setKey(req.params.provider, req.body.api_key, req.body.base_url),
  );

  app.delete(
    '/api/v1/ai/providers/:provider/key',
    {
      schema: {
        description: "Remove the provider's key from the Keychain.",
        params: AiProviderParamsSchema,
        response: { 200: AiProviderStatusSchema, ...conflict },
      },
    },
    (req) => ai.deleteKey(req.params.provider),
  );

  app.post(
    '/api/v1/ai/providers/:provider/consent',
    {
      schema: {
        description:
          'Record that the user read the first-use notice (what is sent to which company). `notice_version` (and `credential_id`, when the notice has one) must be the current one, else 409; jobs are refused until this is done. A paired device may call it too, and `consent.device` then says which.',
        params: AiProviderParamsSchema,
        body: AiConsentRequestSchema,
        response: { 200: AiProviderStatusSchema, ...conflict },
      },
    },
    (req) => {
      const principal = requirePrincipal(req.principal);
      return ai.consent(
        req.params.provider,
        req.body.notice_version,
        req.body.credential_id,
        principal.kind === 'device' ? { id: principal.id, name: principal.name } : undefined,
      );
    },
  );

  app.delete(
    '/api/v1/ai/providers/:provider/consent',
    {
      schema: {
        description:
          'Withdraw the confirmation; queued jobs for this provider then fail instead of sending.',
        params: AiProviderParamsSchema,
        response: { 200: AiProviderStatusSchema, ...errorResponses },
      },
    },
    (req) => ai.withdrawConsent(req.params.provider),
  );

  app.get(
    '/api/v1/ai/settings',
    {
      schema: {
        description:
          'Monthly reminder amount and price overrides (reference prices are estimates).',
        response: { 200: AiSettingsSchema, ...errorResponses },
      },
    },
    () => ai.settings(),
  );

  app.patch(
    '/api/v1/ai/settings',
    {
      schema: {
        body: PatchAiSettingsRequestSchema,
        response: { 200: AiSettingsSchema, ...errorResponses },
      },
    },
    (req) => ai.patchSettings(req.body),
  );

  app.post(
    '/api/v1/ai/estimate',
    {
      schema: {
        description:
          'Estimated cost of a job before sending it, plus the month-to-date budget status. Sends nothing.',
        body: CreateAiJobRequestSchema,
        response: { 200: AiEstimateResponseSchema, ...errorResponses },
      },
    },
    (req) => {
      const estimate = ai.estimate(req.body);
      return { estimate, budget: ai.budget(undefined, estimate.max_cost_usd ?? 0) };
    },
  );

  app.post(
    '/api/v1/ai/jobs',
    {
      schema: {
        description:
          'Queue an AI job (202). Refused with 409 `ai_key_missing` / `ai_consent_required` until the provider has a key and a confirmed notice. Over the monthly reminder amount the job still runs and `budget.warning` says so. Supports `Idempotency-Key`.',
        body: CreateAiJobRequestSchema,
        response: {
          202: CreateAiJobResponseSchema,
          422: ErrorResponseSchema,
          428: ErrorResponseSchema,
          ...conflict,
        },
      },
    },
    (req, reply) => {
      const result = idempotency.run(
        requirePrincipal(req.principal),
        'POST /api/v1/ai/jobs',
        req.headers[IDEMPOTENCY_KEY_HEADER],
        req.body,
        () => ({ statusCode: 202, body: ai.submit(req.body) }),
      );
      const body = CreateAiJobResponseSchema.parse(result.body);
      reply.code(result.statusCode);
      if (result.replayed) reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
      // A replay returns the job as it is now, not as it was when first queued.
      return result.replayed ? { job: ai.get(body.job.id), budget: body.budget } : body;
    },
  );

  app.get(
    '/api/v1/ai/jobs',
    {
      schema: {
        querystring: ListAiJobsQuerySchema,
        response: { 200: ListAiJobsResponseSchema, ...errorResponses },
      },
    },
    (req) => {
      const page = ai.list(req.query);
      return { ...page, items: page.items.map((job) => shown(job, req.principal)) };
    },
  );

  app.get(
    '/api/v1/ai/jobs/:id',
    {
      schema: { params: JobParamsSchema, response: { 200: AiJobRecordSchema, ...errorResponses } },
    },
    (req) => shown(ai.get(req.params.id), req.principal),
  );

  app.post(
    '/api/v1/ai/jobs/:id/cancel',
    {
      schema: {
        description: 'Cancel a queued or running job (a running provider call is aborted).',
        params: JobParamsSchema,
        response: { 200: AiJobRecordSchema, ...conflict },
      },
    },
    (req) => shown(ai.cancel(req.params.id), req.principal),
  );

  app.post(
    '/api/v1/ai/jobs/:id/retry',
    {
      schema: {
        description: 'Re-queue a failed or cancelled job.',
        params: JobParamsSchema,
        response: { 200: AiJobRecordSchema, ...conflict },
      },
    },
    (req) => shown(ai.retry(req.params.id), req.principal),
  );

  app.get(
    '/api/v1/ai/usage',
    {
      schema: {
        description:
          'Tokens and estimated cost per provider for a local month (default: this month).',
        querystring: AiUsageQuerySchema,
        response: { 200: AiUsageResponseSchema, ...errorResponses },
      },
    },
    (req) => ai.usage(req.query.month),
  );
}
