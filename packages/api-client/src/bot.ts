import {
  BotBriefSettingsSchema,
  BotMessageRemovalSchema,
  BotPageSchema,
  BotScheduleListSchema,
  BotScheduleSchema,
  BotTaskSchema,
  type BotBriefSettings,
  type BotJoinRequest,
  type BotMessageRemoval,
  type BotPage,
  type BotResolve,
  type BotRetryRequest,
  type BotSchedule,
  type BotScheduleList,
  type BotTask,
  type BotSendRequest,
  type BotUndoRequest,
  type PatchBotBriefRequest,
  type PatchBotScheduleRequest,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';

export interface CreatorHubBotApi {
  list(query?: {
    channel?: 'home';
    session_id?: string;
    before?: number;
    limit?: number;
  }): Promise<BotPage>;
  /** One turn as it is now, with the text written so far (QC-285). */
  get(id: string): Promise<BotTask>;
  send(input: BotSendRequest): Promise<BotTask>;
  /** Answer the same message again in place, or go on where it was stopped (QC-285). */
  retry(id: string, input: BotRetryRequest): Promise<BotTask>;
  /** One more wish for the reply being worked on; 409 once it is being written (QC-285). */
  join(id: string, input: BotJoinRequest): Promise<BotTask>;
  /** 撤銷 or 重做 one change of a reply (QC-285). */
  undo(id: string, input: BotUndoRequest): Promise<BotTask>;
  resolve(id: string, input: BotResolve): Promise<BotTask>;
  cancel(id: string): Promise<BotTask>;
  /** Recall the author's message of a turn (a running turn is stopped first). */
  recall(id: string): Promise<BotMessageRemoval>;
  /** Delete the reply of a turn; its reminders and other side effects stay. */
  deleteReply(id: string): Promise<BotMessageRemoval>;
  /** Zero-cost daily brief settings (QC-288). */
  getBrief(): Promise<BotBriefSettings>;
  patchBrief(input: PatchBotBriefRequest): Promise<BotBriefSettings>;
  /** Paid scheduled work management (QC-288). */
  listSchedules(): Promise<BotScheduleList>;
  patchSchedule(id: string, input: PatchBotScheduleRequest): Promise<BotSchedule>;
  deleteSchedule(id: string): Promise<BotSchedule>;
  restoreSchedule(id: string): Promise<BotSchedule>;
  runSchedule(id: string): Promise<BotTask>;
}
export function createBotApi(ctx: Ctx): CreatorHubBotApi {
  const base = '/api/v1/bot/tasks';
  const post = (id: string, what: string, input: unknown) =>
    call(ctx, BotTaskSchema, 'POST', `${base}/${encodeURIComponent(id)}/${what}`, input);
  return {
    list: (query = {}) => {
      const params = new URLSearchParams();
      if (query.channel) params.set('channel', query.channel);
      if (query.session_id) params.set('session_id', query.session_id);
      if (query.before !== undefined) params.set('before', String(query.before));
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      return call(ctx, BotPageSchema, 'GET', params.size ? base + '?' + params.toString() : base);
    },
    get: (id) => call(ctx, BotTaskSchema, 'GET', `${base}/${encodeURIComponent(id)}`),
    retry: (id, input) => post(id, 'retry', input),
    join: (id, input) => post(id, 'messages', input),
    undo: (id, input) => post(id, 'undo', input),
    send: (input) => call(ctx, BotTaskSchema, 'POST', base, input),
    resolve: (id, input) =>
      call(ctx, BotTaskSchema, 'POST', base + '/' + encodeURIComponent(id) + '/resolve', input),
    cancel: (id) =>
      call(ctx, BotTaskSchema, 'POST', base + '/' + encodeURIComponent(id) + '/cancel', {}),
    recall: (id) =>
      call(ctx, BotMessageRemovalSchema, 'DELETE', base + '/' + encodeURIComponent(id) + '/text'),
    deleteReply: (id) =>
      call(ctx, BotMessageRemovalSchema, 'DELETE', base + '/' + encodeURIComponent(id) + '/reply'),
    getBrief: () => call(ctx, BotBriefSettingsSchema, 'GET', '/api/v1/bot/brief'),
    patchBrief: (input) => call(ctx, BotBriefSettingsSchema, 'PATCH', '/api/v1/bot/brief', input),
    listSchedules: () => call(ctx, BotScheduleListSchema, 'GET', '/api/v1/bot/schedules'),
    patchSchedule: (id, input) =>
      call(
        ctx,
        BotScheduleSchema,
        'PATCH',
        `/api/v1/bot/schedules/${encodeURIComponent(id)}`,
        input,
      ),
    deleteSchedule: (id) =>
      call(ctx, BotScheduleSchema, 'DELETE', `/api/v1/bot/schedules/${encodeURIComponent(id)}`),
    restoreSchedule: (id) =>
      call(
        ctx,
        BotScheduleSchema,
        'POST',
        `/api/v1/bot/schedules/${encodeURIComponent(id)}/restore`,
        {},
      ),
    runSchedule: (id) =>
      call(ctx, BotTaskSchema, 'POST', `/api/v1/bot/schedules/${encodeURIComponent(id)}/run`, {}),
  };
}
