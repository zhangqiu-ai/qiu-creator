import { randomUUID } from 'node:crypto';
import {
  type ReminderGoal,
  type ReminderNotification,
  type ReminderRule,
} from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { notFound } from '../errors.js';

export interface RuleRow {
  id: string;
  goal_id: string;
  config: string;
  authorized_by: string | null;
  created_at: string;
  next_at: string | null;
  last_at: string | null;
  cursor: number;
}
export type NoticeRow = Omit<
  ReminderNotification,
  'goal_id' | 'message' | 'channel' | 'device_name' | 'is_current_device'
> & {
  target: string;
  occurrence: string;
};

export function readRule(row: RuleRow): ReminderRule {
  const { id, goal_id, created_at, next_at, authorized_by } = row;
  const config = JSON.parse(row.config) as Pick<
    ReminderRule,
    'timezone' | 'channels' | 'trigger' | 'cooldown_minutes' | 'quiet' | 'condition'
  >;
  return {
    id,
    goal_id,
    created_at,
    authorized: authorized_by !== null,
    next_at: authorized_by ? next_at : null,
    ...config,
  };
}
export function getGoal(db: Db, id: string) {
  const goal = db
    .prepare<[string], ReminderGoal>('SELECT * FROM reminder_goals WHERE id=?')
    .get(id);
  if (!goal) throw notFound('goal');
  return goal;
}
export function getRule(db: Db, id: string) {
  const rule = db.prepare<[string], RuleRow>('SELECT * FROM reminder_rules WHERE id=?').get(id);
  if (!rule) throw notFound('rule');
  return rule;
}
export function decision(db: Db, ruleId: string, reason: string, now: string) {
  db.prepare('INSERT INTO reminder_decisions(id,rule_id,reason,created_at) VALUES (?,?,?,?)').run(
    randomUUID(),
    ruleId,
    reason,
    now,
  );
}
export function revoke(db: Db, ruleId: string, now: string, reason: string) {
  db.prepare('UPDATE reminder_rules SET authorized_by=NULL,authorized_at=NULL WHERE id=?').run(
    ruleId,
  );
  db.prepare(
    `UPDATE reminder_outbox SET status='cancelled',updated_at=?,next_attempt_at=NULL,error=?
    WHERE rule_id=? AND status IN ('pending','sending','retry')`,
  ).run(now, reason, ruleId);
  decision(db, ruleId, reason, now);
}
export function active(db: Db, actor: string | null) {
  return (
    actor === 'owner' ||
    !!db.prepare('SELECT 1 FROM paired_devices WHERE id=? AND revoked_at IS NULL').get(actor)
  );
}
export function latest(db: Db) {
  return (
    db.prepare<[], { seq: number }>('SELECT coalesce(max(seq),0) AS seq FROM reminder_events').get()
      ?.seq ?? 0
  );
}
export function iso(now: number) {
  return new Date(now).toISOString();
}
