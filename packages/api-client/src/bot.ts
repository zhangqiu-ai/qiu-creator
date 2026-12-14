import {
  BotMessageRemovalSchema,
  BotPageSchema,
  BotTaskSchema,
  type BotMessageRemoval,
  type BotPage,
  type BotResolve,
  type BotTask,
  type BotSendRequest,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';

export interface CreatorHubBotApi {
  list(query?: {
    channel?: 'home';
    session_id?: string;
    before?: number;
    limit?: number;
  }): Promise<BotPage>;
  send(input: BotSendRequest): Promise<BotTask>;
  resolve(id: string, input: BotResolve): Promise<BotTask>;
  cancel(id: string): Promise<BotTask>;
  /** Recall the author's message of a turn (a running turn is stopped first). */
  recall(id: string): Promise<BotMessageRemoval>;
  /** Delete the reply of a turn; its reminders and other side effects stay. */
  deleteReply(id: string): Promise<BotMessageRemoval>;
}
export function createBotApi(ctx: Ctx): CreatorHubBotApi {
  const base = '/api/v1/bot/tasks';
  return {
    list: (query = {}) => {
      const params = new URLSearchParams();
      if (query.channel) params.set('channel', query.channel);
      if (query.session_id) params.set('session_id', query.session_id);
      if (query.before !== undefined) params.set('before', String(query.before));
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      return call(ctx, BotPageSchema, 'GET', params.size ? base + '?' + params.toString() : base);
    },
    send: (input) => call(ctx, BotTaskSchema, 'POST', base, input),
    resolve: (id, input) =>
      call(ctx, BotTaskSchema, 'POST', base + '/' + encodeURIComponent(id) + '/resolve', input),
    cancel: (id) =>
      call(ctx, BotTaskSchema, 'POST', base + '/' + encodeURIComponent(id) + '/cancel', {}),
    recall: (id) =>
      call(ctx, BotMessageRemovalSchema, 'DELETE', base + '/' + encodeURIComponent(id) + '/text'),
    deleteReply: (id) =>
      call(ctx, BotMessageRemovalSchema, 'DELETE', base + '/' + encodeURIComponent(id) + '/reply'),
  };
}
