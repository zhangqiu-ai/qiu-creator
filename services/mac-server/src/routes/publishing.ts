import {
  CloudflareConnectionSchema,
  ConnectCloudflareRequestSchema,
  CreatePublicationRequestSchema,
  DeployRelayRequestSchema,
  DeployRelayResponseSchema,
  DisconnectQuerySchema,
  ErrorResponseSchema,
  IdSchema,
  PublicationListQuerySchema,
  PublicationListResponseSchema,
  PublicationSchema,
  PublicationSummaryQuerySchema,
  PublicationSummaryResponseSchema,
  PublishAccountSchema,
  PublishAccountsResponseSchema,
  PublishTestResultSchema,
  RelayNameCheckQuerySchema,
  RelayNameCheckSchema,
  ReplaceAppSecretRequestSchema,
  ReplaceCloudflareTokenRequestSchema,
  ResolvePublicationRequestSchema,
  WorkPublicationsResponseSchema,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import type { App } from '../http/app-type.js';
import type { PublishAccountService } from '../publishing/accounts.js';
import { PublishFailure } from '../publishing/errors.js';
import type { PublicationService } from '../publishing/publications.js';

const errors = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
  409: ErrorResponseSchema,
  502: ErrorResponseSchema,
};
const IdParams = z.object({ id: IdSchema });

/** A publishing failure as the uniform error body (stable `error.code`, `details.error`). */
async function outward<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof PublishFailure ? err.toServiceError() : err;
  }
}

const OWNER =
  'Owner only (QC-137): an outward action the user starts in the App; agent tokens get 403 and MCP has no tool for it. No secret is ever returned.';

/** 公眾號草稿箱直傳 (QC-137, PT-20261129-002): accounts, the relay Worker, sends and their records. */
export function registerPublishingRoutes(
  app: App,
  accounts: PublishAccountService,
  publications: PublicationService,
): void {
  app.get(
    '/api/v1/publishing/accounts',
    {
      schema: {
        description: `Publishing accounts with their Cloudflare connection, relay (version, \`outdated\`) and last connection test; connections not deployed yet; the relay this App ships. Masked. ${OWNER}`,
        response: { 200: PublishAccountsResponseSchema, ...errors },
      },
    },
    () => accounts.list(),
  );

  app.post(
    '/api/v1/publishing/cloudflare/connect',
    {
      schema: {
        description: `Step 1: connect Cloudflare with an API Token the user made (Workers edit). The token goes into the Keychain. 409 \`cloudflare_account_choice\` lists the accounts when it reaches several. ${OWNER}`,
        body: ConnectCloudflareRequestSchema,
        response: { 200: CloudflareConnectionSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.connect(req.body)),
  );

  app.put(
    '/api/v1/publishing/cloudflare/:id/token',
    {
      schema: {
        description: `更換 Token: a new API Token for the same Cloudflare account. ${OWNER}`,
        params: IdParams,
        body: ReplaceCloudflareTokenRequestSchema,
        response: { 200: CloudflareConnectionSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.replaceCloudflareToken(req.params.id, req.body)),
  );

  app.delete(
    '/api/v1/publishing/cloudflare/:id',
    {
      schema: {
        description: `Forget a Cloudflare connection (and its accounts; their Workers stay). ${OWNER}`,
        params: IdParams,
        response: { 204: z.null(), ...errors },
      },
    },
    async (req, reply) => {
      await outward(() => accounts.disconnectConnection(req.params.id));
      reply.code(204);
      return null;
    },
  );

  app.get(
    '/api/v1/publishing/cloudflare/:id/name-check',
    {
      schema: {
        description: `Before asking for the AppSecret: whether the Worker name (default \`qc-wechat-relay\`) is free, already this App's relay, or someone else's Worker, with the name a deploy would use instead. ${OWNER}`,
        params: IdParams,
        querystring: RelayNameCheckQuerySchema,
        response: { 200: RelayNameCheckSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.checkName(req.params.id, req.query.script_name)),
  );

  app.post(
    '/api/v1/publishing/accounts/deploy',
    {
      schema: {
        description: `Steps 2 and 3: deploy this App's relay Worker into the connected Cloudflare account with the AppID, the AppSecret (passed straight into a Worker secret, never stored) and a new RELAY_TOKEN; enable workers.dev; wait for it to answer. A Worker of the same name this App did not deploy is never replaced unless \`overwrite_foreign\`; another name is used (\`renamed_from\`). ${OWNER}`,
        body: DeployRelayRequestSchema,
        response: { 200: DeployRelayResponseSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.deploy(req.body)),
  );

  app.post(
    '/api/v1/publishing/accounts/:id/redeploy',
    {
      schema: {
        description: `Deploy the relay this App ships again, keeping the Worker's secrets (版本落後). ${OWNER}`,
        params: IdParams,
        response: { 200: DeployRelayResponseSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.redeploy(req.params.id)),
  );

  app.put(
    '/api/v1/publishing/accounts/:id/app-secret',
    {
      schema: {
        description: `更換 AppSecret: written into the Worker secret only. ${OWNER}`,
        params: IdParams,
        body: ReplaceAppSecretRequestSchema,
        response: { 200: PublishAccountSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.replaceAppSecret(req.params.id, req.body)),
  );

  app.post(
    '/api/v1/publishing/accounts/:id/relay-token',
    {
      schema: {
        description: `更換權杖: a new RELAY_TOKEN; the old one stops working at once. ${OWNER}`,
        params: IdParams,
        response: { 200: PublishAccountSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.rotateRelayToken(req.params.id)),
  );

  app.post(
    '/api/v1/publishing/accounts/:id/test',
    {
      schema: {
        description: `測試連線 in two parts: Mac → relay, then relay → 公眾號 (an access token is issued; it is never returned). 40164 gives the caller IP in \`error.ip\`. ${OWNER}`,
        params: IdParams,
        response: { 200: PublishTestResultSchema, ...errors },
      },
    },
    (req) => outward(() => accounts.test(req.params.id)),
  );

  app.delete(
    '/api/v1/publishing/accounts/:id',
    {
      schema: {
        description: `解除連接: forget the account here; with \`delete_worker=true\` also delete the relay Worker on Cloudflare. ${OWNER}`,
        params: IdParams,
        querystring: DisconnectQuerySchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (req, reply) => {
      await outward(() => accounts.disconnect(req.params.id, req.query.delete_worker));
      reply.code(204);
      return null;
    },
  );

  app.post(
    '/api/v1/works/:id/publications',
    {
      schema: {
        description: `傳到草稿箱: lay the work out at \`base_revision\` (409 if it changed) with its 公眾號 theme, upload its pictures (shrunk to fit, originals untouched; content already on 公眾號 is reused) and cover through the relay, and create or update a draft. Never publishes. Runs in the service (202); follow it with \`publication.changed\` events. ${OWNER}`,
        params: IdParams,
        body: CreatePublicationRequestSchema,
        response: { 202: PublicationSchema, ...errors },
      },
    },
    async (req, reply) => {
      const created = await outward(() => publications.create(req.params.id, req.body));
      reply.code(202);
      return created;
    },
  );

  app.get(
    '/api/v1/works/:id/publications',
    {
      schema: {
        description: `A work's sends, newest first, with a summary (count, last, drafts per account, changed since). ${OWNER}`,
        params: IdParams,
        response: { 200: WorkPublicationsResponseSchema, ...errors },
      },
    },
    (req) => publications.forWork(req.params.id),
  );

  app.get(
    '/api/v1/publications',
    {
      schema: {
        description: `Recent sends on every work, newest first (for 匯入任務). ${OWNER}`,
        querystring: PublicationListQuerySchema,
        response: { 200: PublicationListResponseSchema, ...errors },
      },
    },
    (req) => ({ items: publications.recent(req.query.limit) }),
  );

  app.get(
    '/api/v1/publications/summary',
    {
      schema: {
        description: `Send summaries for works in a list (草稿箱 count and last result). ${OWNER}`,
        querystring: PublicationSummaryQuerySchema,
        response: { 200: PublicationSummaryResponseSchema, ...errors },
      },
    },
    (req) => ({ items: publications.summaries(req.query.work_ids) }),
  );

  app.get(
    '/api/v1/publications/:id',
    {
      schema: {
        description: `One send: status, step, every picture's state, error and draft media_id. ${OWNER}`,
        params: IdParams,
        response: { 200: PublicationSchema, ...errors },
      },
    },
    (req) => publications.get(req.params.id),
  );

  app.post(
    '/api/v1/publications/:id/cancel',
    {
      schema: {
        description: `Cancel a send that has not ended. ${OWNER}`,
        params: IdParams,
        response: { 200: PublicationSchema, ...errors },
      },
    },
    (req) => publications.cancel(req.params.id),
  );

  app.post(
    '/api/v1/publications/:id/resolve',
    {
      schema: {
        description: `While \`needs_action\`: retry failed pictures, skip them (a placeholder stays), or accept a picture that only fits at poor quality. ${OWNER}`,
        params: IdParams,
        body: ResolvePublicationRequestSchema,
        response: { 200: PublicationSchema, ...errors },
      },
    },
    (req) => publications.resolve(req.params.id, req.body),
  );
}
