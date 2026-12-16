import {
  ErrorResponseSchema,
  GenerateVariantsRequestSchema,
  GenerateVariantViewsResponseSchema,
  PatchVariantOverridesRequestSchema,
  RedraftVariantRequestSchema,
  VariantOverrideRevisionListResponseSchema,
  VariantOverrideRevisionSchema,
  VariantParamsSchema,
  VariantRevisionParamsSchema,
  VariantViewListResponseSchema,
  VariantViewSchema,
  WorkIdParamsSchema,
  type Platform,
  ApplyVariantFieldsRequestSchema,
  ApplyVariantFieldsResponseSchema,
  RevertVariantRequestSchema,
  UndoVariantChangesRequestSchema,
  UndoVariantChangesResponseSchema,
  PublishChecklistSchema,
} from '@qiu-creator/contracts';
import { currentPrincipal } from '../auth/actor-context.js';
import { ServiceError } from '../errors.js';
import { resolveBaseRevision } from '@qiu-creator/domain';
import { z } from 'zod';
import type { App } from '../http/app-type.js';
import type { VariantService } from '../variants/variant-service.js';
import { withConversion, type TextScriptService } from '../works/text-script-service.js';

const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
};
const writeErrors = { ...errorResponses, 409: ErrorResponseSchema, 428: ErrorResponseSchema };

/** Variant revisions are integers; the ETag is the number in quotes (`"3"`). */
const etag = (revision: number): string => `"${String(revision)}"`;

const DEPRECATED =
  'Deprecated (QC-084): variants are overrides and the body follows the work, so nothing needs generating. Kept for older clients.';

export function registerVariantRoutes(
  app: App,
  variants: VariantService,
  textScripts: TextScriptService,
  options: {
    /** 公眾號 accounts that can take a draft (deployed relays), for 發布檢查 (QC-161 G3). */
    draftAccounts?: () => readonly { name: string }[];
    /**
     * QC-161 G8: throws unless `jobId` is a succeeded video_understanding job
     * of `workId` (404 unknown, 400 `ai_job_not_acceptable` otherwise).
     */
    checkAiJob?: (workId: string, jobId: string) => void;
  } = {},
): void {
  const draftAccounts = options.draftAccounts ?? (() => []);
  /** Effective base from body and If-Match, compared as strings against the current revision. */
  const base = (
    workId: string,
    platform: Platform,
    bodyBase: number | undefined,
    ifMatch: string | undefined,
  ): string | null =>
    resolveBaseRevision(
      bodyBase === undefined ? undefined : String(bodyBase),
      ifMatch,
      String(variants.currentRevision(workId, platform)),
    );

  app.get(
    '/api/v1/works/:id/variants',
    {
      schema: {
        description:
          'All four platforms of a work (小紅書, 公眾號, 抖音, 視頻號) as they would publish: overrides applied to the work, the body derived from the work, each field with its `*_source`, over-limit `warnings` (reference limits; never blocking) and the revision.',
        params: WorkIdParamsSchema,
        response: { 200: VariantViewListResponseSchema, ...errorResponses },
      },
    },
    async (req) => ({ items: await variants.list(req.params.id) }),
  );

  app.post(
    '/api/v1/works/:id/variants',
    {
      schema: {
        description: `${DEPRECATED} Gives the given platforms (default: all four) a row with no overrides; platforms that have one are listed in \`skipped\`.`,
        deprecated: true,
        params: WorkIdParamsSchema,
        body: GenerateVariantsRequestSchema,
        response: { 200: GenerateVariantViewsResponseSchema, ...errorResponses },
      },
    },
    (req) => variants.generate(req.params.id, req.body.platforms),
  );

  app.get(
    '/api/v1/works/:id/variants/:platform',
    {
      schema: {
        description:
          'One platform resolved (QC-084): title, cover, images and tags with `*_source` (`work` or `override`), the body derived from the saved work (`body_source` `legacy_override` for a body edited before QC-084), `warnings` (`body_too_long` with `cut_at` and `source_offset`) and `revision` (0 before the first override; also the ETag).',
        params: VariantParamsSchema,
        response: { 200: VariantViewSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const v = await variants.get(req.params.id, req.params.platform);
      reply.header('etag', etag(v.revision));
      return v;
    },
  );

  app.patch(
    '/api/v1/works/:id/variants/:platform',
    {
      schema: {
        description:
          'Change overrides of one platform: `title`, `cover`, `images` (shown ids in order), `tags`, each a value or null to follow the work again. Requires `base_revision` or `If-Match: "<revision>"` (0 before the first override); a stale base returns 409 with `details.current_revision` and nothing is written. `body` only takes null (drops a legacy body override); a string returns 400 `body_not_editable`. A patch that changes nothing keeps the revision. Other platforms are never touched. Fields set are marked `user` (an agent token: `agent`). QC-161 G8: `ai_job_id` (owner only; agents 403) names the succeeded `video_understanding`, `platform_extract` or `conversation` job of this work the value came from (a fill’s `candidate`, also one over the limit) (another job: 400 `ai_job_not_acceptable`, unknown: 404): fields are then marked `ai`, the revision is `source: ai` with that id, and `POST …/variants/undo` with it reverts them.',
        params: VariantParamsSchema,
        body: PatchVariantOverridesRequestSchema,
        response: { 200: VariantViewSchema, ...writeErrors },
      },
    },
    async (req, reply) => {
      const { id, platform } = req.params;
      const { base_revision: bodyBase, ai_job_id: aiJobId, ...change } = req.body;
      if (aiJobId !== undefined) {
        // QC-161 G8: only the owner applies an AI value; an agent's writes stay marked as its own.
        if (req.principal?.kind === 'agent') {
          throw new ServiceError(403, 'forbidden', 'agents cannot mark a write as AI (ai_job_id)');
        }
        if (options.checkAiJob === undefined) {
          throw new ServiceError(400, 'ai_job_not_acceptable', 'AI values cannot be applied here');
        }
        options.checkAiJob(id, aiJobId);
      }
      // QC-103: an agent's platform title and tags go in the work's script;
      // QC-111: only a new title and new tags, compared with what the
      // platform shows now.
      const shown = req.principal?.kind === 'agent' ? await variants.get(id, platform) : null;
      const { value, conversion } = textScripts.forAgent(
        change,
        () => textScripts.forWork(id),
        () => ({ title: shown?.title, tags: shown?.tags }),
      );
      // QC-138: an agent's 摘要／描述 goes in the work's script too (reported as `description`).
      const summary =
        typeof value.summary === 'string'
          ? textScripts.forAgent(
              { description: value.summary },
              () => textScripts.forWork(id),
              () => ({ description: shown?.summary ?? null }),
            )
          : null;
      const v = await variants.patch(
        id,
        platform,
        base(id, platform, bodyBase, req.headers['if-match']),
        summary === null ? value : { ...value, summary: summary.value.description },
        aiJobId === undefined ? {} : { aiJobId },
      );
      reply.header('etag', etag(v.revision));
      const fields = [...(conversion?.fields ?? []), ...(summary?.conversion?.fields ?? [])];
      const merged =
        fields.length === 0
          ? undefined
          : { script: (conversion ?? summary?.conversion)?.script ?? 'zh-Hans', fields };
      return { ...v, ...withConversion(merged) };
    },
  );

  app.post(
    '/api/v1/works/:id/variants/:platform/revert',
    {
      schema: {
        description:
          '撤銷 (QC-138): set fields (title, summary, tags, cover; all when `fields` is absent) back to what they were at `to_revision`, with their marks, as a new revision. Undo an extraction with its `before_revision`, one field of it with `fields`, or an apply to this platform. Requires `base_revision` or `If-Match`; 409 when stale.',
        params: VariantParamsSchema,
        body: RevertVariantRequestSchema,
        response: { 200: VariantViewSchema, ...writeErrors },
      },
    },
    async (req, reply) => {
      const { id, platform } = req.params;
      const v = await variants.revert(
        id,
        platform,
        base(id, platform, req.body.base_revision, req.headers['if-match']),
        req.body,
      );
      reply.header('etag', etag(v.revision));
      return v;
    },
  );

  app.post(
    '/api/v1/works/:id/variants/apply',
    {
      schema: {
        description:
          '同步到其他平台 (QC-138, QC-161 G2): copy title, summary, tags or cover of `from` to each target, fitted to its limits with `adaptToPlatform`: tags beyond the limit are dropped, a cover is re-cut to the target ratio, a title or summary over the limit is not written (`reason`). `mode`: absent replaces whatever the target has (older clients); `fill_empty` writes only blank target fields (no value of their own) and keeps the rest (`kept_existing`); `choose` also replaces fields with a `replace` decision. `dry_run: true` writes nothing and returns, per field, `blank`, `mark`, `current` and `incoming`. Each target needs its own `base_revision`; a stale one is reported as `revision_conflict` and the others still go. One revision per target (`source: sync`, `written_revision`); undo it with `POST …/variants/undo`.',
        params: WorkIdParamsSchema,
        body: ApplyVariantFieldsRequestSchema,
        response: { 200: ApplyVariantFieldsResponseSchema, ...writeErrors },
      },
    },
    (req) => variants.apply(req.params.id, req.body),
  );

  app.get(
    '/api/v1/works/:id/variants/:platform/checklist',
    {
      schema: {
        description:
          '發布檢查 (QC-161 G3): the platform as saved, checked with the same `publishChecklist` the App runs. Items depend on the platform and the work type; each has `level` (`ok`, `suggestion`, `unverified`, `blocking`), a `code`, the limit and value where it applies, and the deliveries it `blocks`. Only a delivery refuses a blocking item: 傳到草稿箱 (`wechat_draft`, 公眾號 articles) needs a title within 64 characters, a 摘要 within 120 and an image cover (decision 2026-12-01: never cut on the server), and a deployed account (`account`; its name is left out for agent tokens). Reference limits are suggestions; limits with no source are `unverified`.',
        params: VariantParamsSchema,
        response: { 200: PublishChecklistSchema, ...errorResponses },
      },
    },
    async (req) => {
      const agent = currentPrincipal()?.kind === 'agent';
      const accounts = draftAccounts().map((a) => ({ name: agent ? '' : a.name }));
      const list = await variants.checklist(req.params.id, req.params.platform, accounts);
      return agent
        ? { ...list, items: list.items.map((i) => (i.id === 'account' ? { ...i, name: null } : i)) }
        : list;
    },
  );

  app.post(
    '/api/v1/works/:id/variants/undo',
    {
      schema: {
        description:
          "撤銷 (QC-161 G1): undo earlier writes per platform without losing later changes. Name the write by `write_revision` (an apply's `written_revision`, one field's revision) or `ai_job_id` (every field that AI job wrote there); `fields` narrows it. A field goes back to its value and mark from before the write only while it still holds what the write left; otherwise it is `kept_changed`. One new revision per platform (`source: undo`). Each change needs `base_revision`; a stale one is reported as `revision_conflict` and the others still go. 404 when the write is not found; 400 for revisions written before QC-084.",
        params: WorkIdParamsSchema,
        body: UndoVariantChangesRequestSchema,
        response: { 200: UndoVariantChangesResponseSchema, ...writeErrors },
      },
    },
    (req) => variants.undo(req.params.id, req.body),
  );

  app.post(
    '/api/v1/works/:id/variants/:platform/draft',
    {
      schema: {
        description: `${DEPRECATED} Follow the work again in every field. Creates a row (201) when there is none; otherwise requires \`base_revision\` or \`If-Match\` (200).`,
        deprecated: true,
        params: VariantParamsSchema,
        body: RedraftVariantRequestSchema,
        response: { 200: VariantViewSchema, 201: VariantViewSchema, ...writeErrors },
      },
    },
    async (req, reply) => {
      const { id, platform } = req.params;
      const result = await variants.redraft(
        id,
        platform,
        base(id, platform, req.body.base_revision, req.headers['if-match']),
      );
      reply.code(result.created ? 201 : 200).header('etag', etag(result.variant.revision));
      return result.variant;
    },
  );

  app.delete(
    '/api/v1/works/:id/variants/:platform',
    {
      schema: {
        description:
          'Drop every override of one platform (the work is untouched). Requires `If-Match: "<revision>"`. The row becomes a tombstone that takes the next revision and keeps the history, so revisions never repeat and pre-delete revisions get 409.',
        params: VariantParamsSchema,
        response: { 204: z.null(), ...writeErrors },
      },
    },
    async (req, reply) => {
      const { id, platform } = req.params;
      await variants.delete(id, platform, base(id, platform, undefined, req.headers['if-match']));
      reply.code(204);
      return null;
    },
  );

  app.get(
    '/api/v1/works/:id/variants/:platform/revisions',
    {
      schema: {
        description:
          'Override history of one platform, newest first. Revisions from before QC-084 carry their full content in `legacy`.',
        params: VariantParamsSchema,
        response: { 200: VariantOverrideRevisionListResponseSchema, ...errorResponses },
      },
    },
    (req) => ({ items: variants.revisions(req.params.id, req.params.platform) }),
  );

  app.get(
    '/api/v1/works/:id/variants/:platform/revisions/:revision',
    {
      schema: {
        params: VariantRevisionParamsSchema,
        response: { 200: VariantOverrideRevisionSchema, ...errorResponses },
      },
    },
    (req) => variants.revision(req.params.id, req.params.platform, req.params.revision),
  );
}
