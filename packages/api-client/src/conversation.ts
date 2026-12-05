import {
  ClearConversationResponseSchema,
  ConversationPageSchema,
  SendConversationMessageResponseSchema,
  type ClearConversationResponse,
  type ConversationPage,
  type SendConversationMessageRequest,
  type SendConversationMessageResponse,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';

/**
 * 頁間 (QC-208): the work assistant's conversation. Reading needs `read`;
 * sending and clearing are the owner's. Reply deltas arrive as
 * `conversation.stream` events on `GET /api/v1/events`; stop a reply with
 * `ai.cancel(reply.ai_job_id)`.
 */
export interface CreatorHubConversationApi {
  /** Oldest to newest within the page; `before` (a `seq`) pages back. */
  list(workId: string, query?: { before?: number; limit?: number }): Promise<ConversationPage>;
  /** 202: the author message, the reply (`streaming`) and its job. */
  send(
    workId: string,
    input: SendConversationMessageRequest,
  ): Promise<SendConversationMessageResponse>;
  /** Remove the conversation; the work is not touched. */
  clear(workId: string): Promise<ClearConversationResponse>;
}

export function createConversationApi(ctx: Ctx): CreatorHubConversationApi {
  const path = (workId: string): string =>
    `/api/v1/works/${encodeURIComponent(workId)}/conversation`;
  return {
    list: (workId, query = {}) => {
      const params = new URLSearchParams();
      if (query.before !== undefined) params.set('before', String(query.before));
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      const qs = params.toString();
      return call(
        ctx,
        ConversationPageSchema,
        'GET',
        qs === '' ? path(workId) : `${path(workId)}?${qs}`,
      );
    },
    send: (workId, input) =>
      call(ctx, SendConversationMessageResponseSchema, 'POST', `${path(workId)}/messages`, input),
    clear: (workId) => call(ctx, ClearConversationResponseSchema, 'DELETE', path(workId)),
  };
}
