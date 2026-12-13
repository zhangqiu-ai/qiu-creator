import { z } from 'zod';
import { IdSchema, TimestampSchema } from './entities.js';

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const timezone = z
  .string()
  .max(100)
  .regex(/^[A-Za-z][\w+./-]*$/)
  .refine((timeZone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone });
      return true;
    } catch {
      return false;
    }
  }, 'expected an IANA time zone');
const quiet = z
  .strictObject({ start: time, end: time })
  .refine((v) => v.start !== v.end)
  .nullable();
const channel = z.enum(['mac', 'mobile']);
const feedback = z.enum(['done', 'dismissed', 'helpful', 'unhelpful']);
const title = z.string().trim().min(1).max(240);
const memoryId = z.string().trim().min(1).max(128);
export const ReminderTriggerSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('once'), at: TimestampSchema }),
  z.strictObject({ kind: z.literal('daily'), time }),
  z.strictObject({
    kind: z.literal('weekly'),
    time,
    weekdays: z
      .array(z.int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length),
  }),
  z.strictObject({
    kind: z.literal('event'),
    event: z.enum(['work_updated', 'task_finished', 'published']),
  }),
]);

const rule = {
  goal_id: IdSchema,
  trigger: ReminderTriggerSchema,
  timezone,
  condition: z.enum(['always', 'not_published_today', 'work_unpublished', 'task_incomplete']),
  channels: z
    .array(channel)
    .min(1)
    .max(2)
    .refine((values) => new Set(values).size === values.length),
  cooldown_minutes: z.int().min(0).max(525600),
};

export const ReminderActionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('create_goal'),
    title,
    memory_id: memoryId.optional(),
    work_id: IdSchema.optional(),
    task_id: IdSchema.optional(),
  }),
  z.strictObject({ type: z.literal('complete_goal'), goal_id: IdSchema }),
  z.strictObject({ type: z.literal('delete_goal'), goal_id: IdSchema }),
  z.strictObject({
    type: z.literal('create_rule'),
    ...rule,
    authorized: z.literal(true),
    quiet: quiet.optional(),
  }),
  z.strictObject({ type: z.literal('authorize'), rule_id: IdSchema, authorized: z.boolean() }),
  z.strictObject({ type: z.literal('delete_rule'), rule_id: IdSchema }),
  z.strictObject({ type: z.literal('feedback'), notification_id: IdSchema, feedback }),
  z.strictObject({
    type: z.literal('register_device'),
    token: z.string().regex(/^(?:[A-Fa-f0-9]{2}){16,256}$/),
    environment: z.enum(['sandbox', 'production']),
    local_synced_at: TimestampSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('sync_local'),
    local_synced_at: TimestampSchema,
  }),
  z.strictObject({ type: z.literal('unregister_device') }),
  z.strictObject({ type: z.literal('ack'), notification_id: IdSchema }),
]);

export const ReminderGoalSchema = z.strictObject({
  id: IdSchema,
  title,
  memory_id: memoryId.nullable(),
  work_id: IdSchema.nullable(),
  task_id: IdSchema.nullable(),
  status: z.enum(['active', 'completed']),
  created_at: TimestampSchema,
});
export const ReminderRuleSchema = z.strictObject({
  id: IdSchema,
  ...rule,
  quiet,
  authorized: z.boolean(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema.optional(),
  next_at: TimestampSchema.nullable(),
});
export const ReminderNotificationSchema = z.strictObject({
  id: IdSchema,
  rule_id: IdSchema,
  goal_id: IdSchema,
  channel,
  device_name: z.string().optional(),
  is_current_device: z.boolean().optional(),
  message: z.string(),
  status: z.enum(['pending', 'sending', 'retry', 'accepted', 'delivered', 'failed', 'cancelled']),
  attempts: z.int().nonnegative(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  next_attempt_at: TimestampSchema.nullable(),
  error: z.string().nullable(),
  feedback: feedback.nullable(),
});
export const ReminderDecisionSchema = z.strictObject({
  id: IdSchema,
  rule_id: IdSchema,
  reason: z.string(),
  created_at: TimestampSchema,
});
export const ReminderStateSchema = z.strictObject({
  goals: z.array(ReminderGoalSchema),
  rules: z.array(ReminderRuleSchema),
  notifications: z.array(ReminderNotificationSchema),
  decisions: z.array(ReminderDecisionSchema),
  device_registered: z.boolean(),
  synced_at: TimestampSchema.optional(),
});
export type ReminderTrigger = z.infer<typeof ReminderTriggerSchema>;
export type ReminderChannel = z.infer<typeof channel>;
export type ReminderFeedback = z.infer<typeof feedback>;
export type ReminderGoal = z.infer<typeof ReminderGoalSchema>;
export type ReminderRule = z.infer<typeof ReminderRuleSchema>;
export type ReminderCondition = ReminderRule['condition'];
export type ReminderNotification = z.infer<typeof ReminderNotificationSchema>;
export type ReminderDecision = z.infer<typeof ReminderDecisionSchema>;
export type ReminderState = z.infer<typeof ReminderStateSchema>;
export type ReminderAction = z.infer<typeof ReminderActionSchema>;
