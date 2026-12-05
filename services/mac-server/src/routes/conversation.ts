import {
  ClearConversationResponseSchema,
  ConversationPageSchema,
  ConversationParamsSchema,
  ConversationQuerySchema,
  ErrorResponseSchema,
  IDEMPOTENT_REPLAYED_HEADER,
  SendConversationMessageRequestSchema,
  SendConversationMessageResponseSchema,
} from '@qiu-creator/contracts';
import { requirePrincipal } from '../auth/token-service.js';
import type { ConversationService } from '../conversation/conversation-service.js';
import type { App } from '../http/app-type.js';

const errors = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
  409: ErrorResponseSchema,
};

/**
 * 頁間 (QC-208): the work assistant's conversation. Reading takes `read`;
 * sending and clearing are the owner's (the App), not agents': an agent
 * changes the text with `PUT /api/v1/works/:id/body`.
 */
export function registerConversationRoutes(app: App, conversation: ConversationService): void {
  app.get(
    '/api/v1/works/:id/conversation',
    {
      schema: {
        description:
          '頁間 conversation of a work, oldest to newest within the page; `before` (a `seq`) pages back, `has_more` says there is more. A reply still streaming carries the text so far, so a client that reconnects reads it here and then follows `conversation.stream` SSE events.',
        params: ConversationParamsSchema,
        querystring: ConversationQuerySchema,
        response: { 200: ConversationPageSchema, ...errors },
      },
    },
    (req) => conversation.list(req.params.id, req.query),
  );

  app.post(
    '/api/v1/works/:id/conversation/messages',
    {
      schema: {
        description:
          'Send a message to 頁間 about `target` (a range or the whole body at `base_revision`, or one platform field at `variant_revision`). Returns 202 with the author message, the reply (`streaming`) and its AI job; deltas arrive as `conversation.stream` SSE events. Commands rewrite the target; free text lets the model answer or rewrite it. A rewrite writes directly: the body as an `ai_accepted` revision (the previous one stays restorable), a platform field marked `ai` with the job id (undo with `POST …/variants/undo`). When the target changed after sending, nothing is written: the reply ends `conflict` and keeps the AI text. `check_publish` runs the publish checklist (no AI, no job); `extract` runs 從正文提取. Stop = `POST /api/v1/ai/jobs/:id/cancel`. The same `idempotency_key` replays the first response as it is now (`Idempotent-Replayed: true`). 409 `work_in_trash`.',
        params: ConversationParamsSchema,
        body: SendConversationMessageRequestSchema,
        response: {
          202: SendConversationMessageResponseSchema,
          422: ErrorResponseSchema,
          ...errors,
        },
      },
    },
    async (req, reply) => {
      const { response, replayed } = await conversation.send(
        req.params.id,
        req.body,
        requirePrincipal(req.principal),
      );
      if (replayed) reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
      reply.code(202);
      return response;
    },
  );

  app.delete(
    '/api/v1/works/:id/conversation',
    {
      schema: {
        description:
          'Clear the conversation of a work; replies still streaming are stopped. The work and its history are not touched.',
        params: ConversationParamsSchema,
        response: { 200: ClearConversationResponseSchema, ...errors },
      },
    },
    (req) => conversation.clear(req.params.id),
  );
}
