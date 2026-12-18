import {
  AcceptRewriteRequestSchema,
  AiEstimateResponseSchema,
  CoverFramesResponseSchema,
  ErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  PlatformSuggestionsRequestSchema,
  RevisionConflictResponseSchema,
  RewriteRequestSchema,
  WorkAiJobParamsSchema,
  WorkAiJobResponseSchema,
  WorkDetailSchema,
  WorkIdParamsSchema,
  ExtractEstimateResponseSchema,
  ExtractPublishDataRequestSchema,
} from '@qiu-creator/contracts';
import { revisionEtag } from '@qiu-creator/domain';
import { z } from 'zod';
import type { AiService } from '../ai/ai-service.js';
import type { ExtractAiService } from '../ai/extract-tasks.js';
import type { TextAiService } from '../ai/text-tasks.js';
import { requirePrincipal, type Principal } from '../auth/token-service.js';
import type { App } from '../http/app-type.js';
import type { IdempotencyService } from '../idempotency/idempotency-service.js';

const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
};
const submitResponses = {
  202: WorkAiJobResponseSchema,
  409: ErrorResponseSchema,
  413: ErrorResponseSchema,
  422: ErrorResponseSchema,
  ...errorResponses,
};

const DEDUPE_NOTE =
  ' Applicable author memories are attached unless `memory_mode: "off"`. An identical request (same work, parameters and `source_revision`) already queued or running returns that job with `in_progress: true`; nothing is sent or charged again. Supports `Idempotency-Key`: the same key and body return the original job as it is now (`Idempotent-Replayed: true`), the same key with a different body is 422.';

/**
 * Text AI on a work (QC-022), owner token only. Both endpoints queue an AI
 * job and return it at once; poll `GET /api/v1/ai/jobs/:id` or follow the
 * `ai_job.*` SSE events. Stop = `POST /api/v1/ai/jobs/:id/cancel`, retry =
 * `POST /api/v1/ai/jobs/:id/retry`.
 */
export function registerAiTextRoutes(
  app: App,
  text: TextAiService,
  ai: AiService,
  idempotency: IdempotencyService,
  extract: ExtractAiService,
): void {
  /** Idempotency-Key handling; a replay returns the job as it is now. */
  const once = (
    principal: Principal | null,
    endpoint: string,
    key: string | string[] | undefined,
    request: unknown,
    create: () => unknown,
    reply: { header: (name: string, value: string) => unknown },
  ): z.infer<typeof WorkAiJobResponseSchema> => {
    const result = idempotency.run(requirePrincipal(principal), endpoint, key, request, () => ({
      statusCode: 202,
      body: create(),
    }));
    const body = WorkAiJobResponseSchema.parse(result.body);
    if (!result.replayed) return body;
    reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return { ...body, job: ai.get(body.job.id) };
  };

  app.post(
    '/api/v1/works/:id/ai/suggestions',
    {
      schema: {
        description:
          'Queue title / summary / tag candidates for each platform, written to fit `PLATFORM_LIMITS`. The result (`PlatformSuggestionsResult`) carries limit warnings per candidate. Nothing is written: apply a candidate with `PATCH /api/v1/works/:id/variants/:platform` and its `base_revision`.' +
          DEDUPE_NOTE,
        params: WorkIdParamsSchema,
        body: PlatformSuggestionsRequestSchema,
        response: submitResponses,
      },
    },
    (req, reply) => {
      reply.code(202);
      return once(
        req.principal,
        'POST /api/v1/works/:id/ai/suggestions',
        req.headers[IDEMPOTENCY_KEY_HEADER],
        { work_id: req.params.id, body: req.body },
        () => text.suggest(req.params.id, req.body),
        reply,
      );
    },
  );

  app.post(
    '/api/v1/works/:id/ai/extract',
    {
      schema: {
        description:
          'AI filling of 發布資料 (QC-138, QC-266): one job for `platform`, for every one of `platforms`, or for `targets` (other fields on each platform); `work_fields` with `base_revision` also writes the work’s own title and description, first. It writes from what the work has (text or description, an earlier video analysis, picture notes, title, tags, projects, and up to nine shrunk pictures of a picture post unless `use_images: false`; listed in the result as `materials`). With nothing to write from it is 409 `no_material`; `title_only` goes on with the title and tags. A video is analysed first only when the user agreed to its upload (`analyze_video`); when that fails nothing is filled. A model that cannot see pictures is 409 `ai_model_no_vision`. One AI call writes every field; the service checks length, characters and language against `PLATFORM_RULES`, and fields that miss are sent back together, at most twice. A field then over the AI’s own target but within the app’s limit is written and marked `over_target`; one past the limit, in the wrong language (`wrong_language`) or cut off (`output_truncated`) is not written: `failed` with `candidate`, `limit` and `actual` where they apply. `source_text` with `shorten` shortens that text instead of the field’s value. Each written field is its own revision marked `ai` (`ai_job_id`); covers are picked from the work’s own pictures or video (no AI image). Only empty fields, fields following the work, or fields an extraction wrote are filled (`only_empty`: not those either); fields the user changed are skipped. `instruction` `optimize` or `shorten` (`target_chars`), `another: true` (換一個) and `explicit: true` take one field and write it even when the user or an agent set it, unless it changed after the request. Progress per field in `progress.fields`. Undo the run with `POST …/variants/undo` and the job’s id, one change per platform. A failed field can be asked for again alone with `fields`.' +
          DEDUPE_NOTE,
        params: WorkIdParamsSchema,
        body: ExtractPublishDataRequestSchema,
        response: submitResponses,
      },
    },
    (req, reply) => {
      reply.code(202);
      return once(
        req.principal,
        'POST /api/v1/works/:id/ai/extract',
        req.headers[IDEMPOTENCY_KEY_HEADER],
        { work_id: req.params.id, body: req.body },
        () => extract.create(req.params.id, req.body),
        reply,
      );
    },
  );

  app.post(
    '/api/v1/works/:id/ai/extract/estimate',
    {
      schema: {
        description:
          'The most that `POST …/ai/extract` with the same body can cost, both rewrites and answers cut off included, and what it would write from; `analysis` is the video analysis apart, `total_max_cost_usd` both. Sends nothing. `estimate.max_cost_usd` null: the price is not known, ask the user before running.',
        params: WorkIdParamsSchema,
        body: ExtractPublishDataRequestSchema,
        response: {
          200: ExtractEstimateResponseSchema,
          409: ErrorResponseSchema,
          413: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    (req) => extract.estimate(req.params.id, req.body),
  );

  app.post(
    '/api/v1/works/:id/ai/rewrite',
    {
      schema: {
        description:
          'Queue a rewrite candidate (polish / shorten / expand / tone / custom) of the whole text or a selection of the current revision, which becomes the job’s `source_revision`, or (`continue`, QC-268) more text after its end. Nothing is written until accepted; only `draft` writes into an empty article by itself. `target_chars`: about how long a draft or continuation should be.' +
          DEDUPE_NOTE,
        params: WorkIdParamsSchema,
        body: RewriteRequestSchema,
        response: submitResponses,
      },
    },
    (req, reply) => {
      reply.code(202);
      return once(
        req.principal,
        'POST /api/v1/works/:id/ai/rewrite',
        req.headers[IDEMPOTENCY_KEY_HEADER],
        { work_id: req.params.id, body: req.body },
        () => text.rewrite(req.params.id, req.body),
        reply,
      );
    },
  );

  app.post(
    '/api/v1/works/:id/ai/rewrite/estimate',
    {
      schema: {
        description:
          'The most that `POST …/ai/rewrite` with the same body can cost (an answer cut off and asked again included) and the month’s budget. Sends nothing. `estimate.max_cost_usd` null: the price is not known.',
        params: WorkIdParamsSchema,
        body: RewriteRequestSchema,
        response: {
          200: AiEstimateResponseSchema,
          409: ErrorResponseSchema,
          413: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    (req) => text.estimateRewrite(req.params.id, req.body),
  );

  app.get(
    '/api/v1/works/:id/ai/cover-frames',
    {
      schema: {
        description:
          'AI 挑一格 (QC-268): the moments the analysis of the work’s video suggests as a cover. Calls no AI and writes nothing; `analyzed: false` when there is no analysis yet.',
        params: WorkIdParamsSchema,
        response: { 200: CoverFramesResponseSchema, ...errorResponses },
      },
    },
    (req) => extract.coverFrames(req.params.id),
  );

  app.post(
    '/api/v1/works/:id/ai/jobs/:jobId/accept',
    {
      schema: {
        description:
          'Accept a rewrite: send the final full Markdown the user composed (all, part or edited; the server never merges). It is written as an `ai_accepted` revision with `base_revision = source_revision`; if the work changed since the candidate was made, 409 and nothing is written. Restorable from history like any revision. A candidate whose `references` say it lost or made up pictures, files or links is refused (422 `ai_job_not_acceptable`, `details.references`) while the text sent still does, unless `allow_reference_changes`.',
        params: WorkAiJobParamsSchema,
        body: AcceptRewriteRequestSchema,
        response: {
          200: WorkDetailSchema,
          409: z.union([RevisionConflictResponseSchema, ErrorResponseSchema]),
          422: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      const work = text.accept(req.params.id, req.params.jobId, req.body);
      reply.header('etag', revisionEtag(work.current_revision_id));
      return work;
    },
  );
}
