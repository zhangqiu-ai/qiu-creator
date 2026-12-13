import type { ReminderGoal, ReminderRule } from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { LocalSchedule } from './schedule.js';

export interface Context {
  memory?: (id: string) => string | null;
}

export function work(db: Db, id: string) {
  return db
    .prepare<[string], { status: string; title: string }>(
      'SELECT status,title FROM works WHERE id=? AND deleted_at IS NULL',
    )
    .get(id);
}

export function task(db: Db, id: string) {
  return db
    .prepare<[string], { status: string }>(
      "SELECT json_extract(state,'$.task.status') AS status FROM bot_tasks WHERE id=?",
    )
    .get(id);
}

/** A missing publication record cannot prove a negative. Only explicit status
 * transitions have dates. Neither an edit timestamp nor a draft upload does. */
export function blocked(
  db: Db,
  goal: ReminderGoal,
  rule: ReminderRule,
  now: number,
  context: Context,
  evaluatedAt = now,
) {
  if (goal.status !== 'active' || !rule.authorized) return 'not_authorized';
  if (goal.memory_id && !context.memory?.(goal.memory_id)) return 'memory_unavailable';
  const linked = goal.work_id ? work(db, goal.work_id) : undefined;
  if (goal.work_id && !linked) return 'work_unavailable';
  const job = goal.task_id ? task(db, goal.task_id) : undefined;
  if (goal.task_id && !job) return 'task_unavailable';
  if (rule.condition === 'task_incomplete' && job?.status === 'succeeded') return 'task_completed';
  if (rule.condition === 'work_unpublished' && linked?.status === 'published')
    return 'work_published';
  if (rule.condition === 'not_published_today') {
    if (linked?.status === 'published') return 'work_published';
    // A quiet period or retry may have crossed midnight after the original check.
    const start = new LocalSchedule(rule.timezone).dayStart(evaluatedAt);
    if (
      db
        .prepare(
          `SELECT 1 FROM reminder_events WHERE kind='published' AND at>=? AND at<=?
         AND (? IS NULL OR subject=?) LIMIT 1`,
        )
        .get(new Date(start).toISOString(), new Date(now).toISOString(), goal.work_id, goal.work_id)
    )
      return 'published_today';
  }
  return null;
}

/** Resolve suggestions at read/send time. Do not copy draft or memory text to the outbox. */
export function message(db: Db, goal: ReminderGoal, rule: ReminderRule, context: Context) {
  const parts = [goal.title];
  if (rule.condition === 'not_published_today')
    parts.push('未能確認當天是否已發布，請核對發布紀錄。');
  if (rule.condition === 'work_unpublished') parts.push('請核對作品的發布狀態。');
  if (rule.condition === 'task_incomplete') parts.push('請查看 BOT 任務進度。');
  if (rule.trigger.kind === 'event')
    parts.push(
      {
        work_updated: '作品有更新。',
        task_finished: 'BOT 任務已結束，請查看結果。',
        published: '作品已標記為已發布。',
      }[rule.trigger.event],
    );
  if (rule.condition === 'not_published_today' || rule.condition === 'work_unpublished') {
    const draft = db
      .prepare<[string | null, string | null], { title: string }>(
        `
      SELECT title FROM works WHERE deleted_at IS NULL AND status!='published'
      AND (external_state IS NULL OR external_state='present') AND (? IS NULL OR id=?)
      ORDER BY (status='ready') DESC,(status='in_review') DESC,updated_at DESC,id LIMIT 1
    `,
      )
      .get(goal.work_id, goal.work_id);
    if (draft) parts.push('可先檢查《' + draft.title.slice(0, 100) + '》。');
  }
  const preference = goal.memory_id && context.memory?.(goal.memory_id);
  if (preference) parts.push('相關記憶：' + preference.slice(0, 160));
  return parts.join(' ');
}
