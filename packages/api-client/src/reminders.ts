import {
  ReminderStateSchema,
  type ReminderAction,
  type ReminderState,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';

export interface CreatorHubReminderApi {
  list(): Promise<ReminderState>;
  apply(input: ReminderAction): Promise<ReminderState>;
}

export function createReminderApi(ctx: Ctx): CreatorHubReminderApi {
  const path = '/api/v1/reminders';
  return {
    list: () => call(ctx, ReminderStateSchema, 'GET', path),
    apply: (input) => call(ctx, ReminderStateSchema, 'POST', path, input),
  };
}
