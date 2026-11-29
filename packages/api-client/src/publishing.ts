import {
  CloudflareConnectionSchema,
  DeployRelayResponseSchema,
  PublicationListResponseSchema,
  PublicationSchema,
  PublicationSummaryResponseSchema,
  PublishAccountSchema,
  PublishAccountsResponseSchema,
  PublishTestResultSchema,
  RelayNameCheckSchema,
  WorkPublicationsResponseSchema,
  type CloudflareConnection,
  type ConnectCloudflareRequest,
  type CreatePublicationRequest,
  type DeployRelayRequest,
  type DeployRelayResponse,
  type Publication,
  type PublicationListResponse,
  type PublicationSummaryResponse,
  type PublishAccount,
  type PublishAccountsResponse,
  type PublishTestResult,
  type RelayNameCheck,
  type ReplaceAppSecretRequest,
  type ReplaceCloudflareTokenRequest,
  type ResolvePublicationRequest,
  type WorkPublicationsResponse,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import { call, type Ctx } from './imports.js';

/**
 * 公眾號草稿箱直傳 (QC-137): accounts, the relay Worker and sends. Owner
 * token only; every call is something the user started in the App.
 */
export interface CreatorHubPublishingApi {
  accounts(): Promise<PublishAccountsResponse>;
  connect(input: ConnectCloudflareRequest): Promise<CloudflareConnection>;
  replaceCloudflareToken(
    connectionId: string,
    input: ReplaceCloudflareTokenRequest,
  ): Promise<CloudflareConnection>;
  disconnectConnection(connectionId: string): Promise<void>;
  /** Before asking for the AppSecret: is the Worker name free, ours or someone else's? */
  checkName(connectionId: string, scriptName?: string): Promise<RelayNameCheck>;
  deploy(input: DeployRelayRequest): Promise<DeployRelayResponse>;
  redeploy(accountId: string): Promise<DeployRelayResponse>;
  replaceAppSecret(accountId: string, input: ReplaceAppSecretRequest): Promise<PublishAccount>;
  rotateRelayToken(accountId: string): Promise<PublishAccount>;
  test(accountId: string): Promise<PublishTestResult>;
  disconnect(accountId: string, options?: { deleteWorker?: boolean }): Promise<void>;
  /** 傳到草稿箱 (202): follow it with `publication(id)` and `publication.changed` events. */
  send(workId: string, input: CreatePublicationRequest): Promise<Publication>;
  publication(id: string): Promise<Publication>;
  cancel(id: string): Promise<Publication>;
  resolve(id: string, input: ResolvePublicationRequest): Promise<Publication>;
  forWork(workId: string): Promise<WorkPublicationsResponse>;
  summaries(workIds: readonly string[]): Promise<PublicationSummaryResponse>;
  /** Recent sends on every work (匯入任務). */
  recent(limit?: number): Promise<PublicationListResponse>;
}

const enc = encodeURIComponent;
const Empty = z.null();

export function createPublishingApi(ctx: Ctx): CreatorHubPublishingApi {
  return {
    accounts: () => call(ctx, PublishAccountsResponseSchema, 'GET', '/api/v1/publishing/accounts'),
    connect: (input) =>
      call(ctx, CloudflareConnectionSchema, 'POST', '/api/v1/publishing/cloudflare/connect', input),
    replaceCloudflareToken: (id, input) =>
      call(
        ctx,
        CloudflareConnectionSchema,
        'PUT',
        `/api/v1/publishing/cloudflare/${enc(id)}/token`,
        input,
      ),
    disconnectConnection: async (id) => {
      await call(ctx, Empty, 'DELETE', `/api/v1/publishing/cloudflare/${enc(id)}`);
    },
    checkName: (id, scriptName) =>
      call(
        ctx,
        RelayNameCheckSchema,
        'GET',
        `/api/v1/publishing/cloudflare/${enc(id)}/name-check${scriptName === undefined ? '' : `?script_name=${enc(scriptName)}`}`,
      ),
    deploy: (input) =>
      call(ctx, DeployRelayResponseSchema, 'POST', '/api/v1/publishing/accounts/deploy', input),
    redeploy: (id) =>
      call(
        ctx,
        DeployRelayResponseSchema,
        'POST',
        `/api/v1/publishing/accounts/${enc(id)}/redeploy`,
      ),
    replaceAppSecret: (id, input) =>
      call(
        ctx,
        PublishAccountSchema,
        'PUT',
        `/api/v1/publishing/accounts/${enc(id)}/app-secret`,
        input,
      ),
    rotateRelayToken: (id) =>
      call(ctx, PublishAccountSchema, 'POST', `/api/v1/publishing/accounts/${enc(id)}/relay-token`),
    test: (id) =>
      call(ctx, PublishTestResultSchema, 'POST', `/api/v1/publishing/accounts/${enc(id)}/test`),
    disconnect: async (id, options = {}) => {
      const del = options.deleteWorker === true ? 'true' : 'false';
      await call(
        ctx,
        Empty,
        'DELETE',
        `/api/v1/publishing/accounts/${enc(id)}?delete_worker=${del}`,
      );
    },
    send: (workId, input) =>
      call(ctx, PublicationSchema, 'POST', `/api/v1/works/${enc(workId)}/publications`, input),
    publication: (id) => call(ctx, PublicationSchema, 'GET', `/api/v1/publications/${enc(id)}`),
    cancel: (id) => call(ctx, PublicationSchema, 'POST', `/api/v1/publications/${enc(id)}/cancel`),
    resolve: (id, input) =>
      call(ctx, PublicationSchema, 'POST', `/api/v1/publications/${enc(id)}/resolve`, input),
    forWork: (workId) =>
      call(ctx, WorkPublicationsResponseSchema, 'GET', `/api/v1/works/${enc(workId)}/publications`),
    recent: (limit = 50) =>
      call(
        ctx,
        PublicationListResponseSchema,
        'GET',
        `/api/v1/publications?limit=${String(limit)}`,
      ),
    summaries: (workIds) =>
      call(
        ctx,
        PublicationSummaryResponseSchema,
        'GET',
        `/api/v1/publications/summary?work_ids=${enc(workIds.join(','))}`,
      ),
  };
}
