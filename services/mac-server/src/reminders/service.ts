import { randomUUID } from 'node:crypto';
import {
  ReminderActionSchema,
  type ReminderAction,
  type ReminderState,
  type ReminderDecision,
  type ReminderGoal,
} from '@qiu-creator/contracts';
import type { Principal } from '../auth/token-service.js';
import type { Db } from '../db/database.js';
import { notFound, ServiceError } from '../errors.js';
import type { ChangeFeed } from '../events/change-feed.js';
import { message, task, work, type Context } from './business.js';
import { type Sender, type WarnLogger } from './delivery.js';
import {
  active,
  clearLocalSync,
  decision,
  getGoal,
  getRule,
  iso,
  latest,
  readRule,
  revoke,
  setLocalSync,
  type NoticeRow,
  type RuleRow,
} from './records.js';
import { LocalSchedule } from './schedule.js';
import { runWorker } from './worker.js';

export interface ReminderOptions extends Context {
  now?: () => number;
  suspended?: () => boolean;
  send?: Sender;
  feed?: ChangeFeed;
  onWarn?: WarnLogger;
  onError?: (error: Error) => void;
}
function invalid(message: string): never {
  throw new ServiceError(400, 'validation_error', message);
}
function forbidden(): never {
  throw new ServiceError(403, 'forbidden', 'reminder action not permitted');
}

const SCHEDULE_MUTATION_TYPES = new Set<ReminderAction['type']>([
  'create_goal',
  'complete_goal',
  'delete_goal',
  'create_rule',
  'authorize',
  'delete_rule',
]);

export class ReminderService {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;
  private readonly now: () => number;

  constructor(
    private readonly db: Db,
    private readonly options: ReminderOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  setWarnLogger(onWarn: WarnLogger) {
    this.options.onWarn = onWarn;
  }

  start() {
    if (this.timer) return;
    this.stopped = false;
    const poll = () => {
      void this.tick().catch(() => this.options.onError?.(new Error('reminder worker failed')));
    };
    this.timer = setInterval(poll, 15_000);
    this.timer.unref();
    poll();
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }
  tick(): Promise<void> {
    if (this.stopped || this.options.suspended?.()) return Promise.resolve();
    this.running ??= runWorker(
      this.db,
      this.options,
      this.now,
      () => this.stopped || !!this.options.suspended?.(),
    ).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  afterRestore() {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM reminder_devices').run();
      clearLocalSync(this.db);
      const now = iso(this.now());
      for (const row of this.db
        .prepare<[], { id: string }>(
          'SELECT id FROM reminder_rules WHERE authorized_by IS NOT NULL',
        )
        .all())
        revoke(this.db, row.id, now, 'restore_requires_authorization');
    })();
  }
  forgetMemory(id: string) {
    const info = this.db.prepare('DELETE FROM reminder_goals WHERE memory_id=?').run(id);
    if (info.changes > 0) {
      this.options.feed?.record('system', 'reminders', 'reminders.changed', {
        action: 'forget_memory',
      });
    }
  }
  private check(actor: Principal) {
    if (actor.kind === 'agent' || !active(this.db, actor.id)) forbidden();
  }
  list(actor: Principal): ReminderState {
    this.check(actor);
    const syncedAt = iso(this.now());
    const goals = this.db
      .prepare<[], ReminderGoal>('SELECT * FROM reminder_goals ORDER BY rowid DESC')
      .all();
    const rules = this.db
      .prepare<[], RuleRow>('SELECT * FROM reminder_rules ORDER BY rowid DESC')
      .all()
      .map((row) =>
        readRule(active(this.db, row.authorized_by) ? row : { ...row, authorized_by: null }),
      );
    const byGoal = new Map(goals.map((goal) => [goal.id, goal]));
    const byRule = new Map(rules.map((rule) => [rule.id, rule]));
    const rows = this.db
      .prepare<[], NoticeRow & { device_name: string | null }>(
        `SELECT n.*, d.name AS device_name FROM reminder_outbox n
         LEFT JOIN paired_devices d ON d.id=n.target ORDER BY n.rowid DESC LIMIT 100`,
      )
      .all();
    const notifications: ReminderState['notifications'] = [];
    const messages = new Map<string, string>();
    for (const row of rows) {
      const rule = byRule.get(row.rule_id);
      const goal = rule && byGoal.get(rule.goal_id);
      if (!rule || !goal) continue;
      const text = messages.get(rule.id) ?? message(this.db, goal, rule, this.options);
      messages.set(rule.id, text);
      notifications.push({
        id: row.id,
        rule_id: row.rule_id,
        goal_id: goal.id,
        channel: row.target === 'mac' ? 'mac' : 'mobile',
        ...(row.device_name !== null && {
          device_name: row.device_name,
          is_current_device: actor.kind === 'device' && row.target === actor.id,
        }),
        message: text,
        status: row.status,
        attempts: row.attempts,
        created_at: row.created_at,
        updated_at: row.updated_at,
        next_attempt_at: row.next_attempt_at,
        error: row.error,
        feedback: row.feedback,
      });
    }
    return {
      goals,
      rules,
      notifications,
      decisions: this.db
        .prepare<[], ReminderDecision>(
          'SELECT * FROM reminder_decisions ORDER BY rowid DESC LIMIT 100',
        )
        .all(),
      device_registered:
        actor.kind === 'device' &&
        !!this.db.prepare('SELECT 1 FROM reminder_devices WHERE device_id=?').get(actor.id),
      synced_at: syncedAt,
    };
  }
  apply(input: ReminderAction, actor: Principal): ReminderState {
    this.check(actor);
    const parsed = ReminderActionSchema.safeParse(input);
    if (!parsed.success) invalid('invalid reminder action');
    const state = this.db
      .transaction(() => {
        this.mutate(parsed.data, actor);
        return this.list(actor);
      })
      .immediate();
    if (SCHEDULE_MUTATION_TYPES.has(parsed.data.type)) {
      this.options.feed?.record('system', 'reminders', 'reminders.changed', {
        action: parsed.data.type,
      });
    }
    return state;
  }
  private mutate(input: ReminderAction, actor: Principal) {
    const db = this.db;
    const now = this.now();
    const at = iso(now);
    switch (input.type) {
      case 'create_goal': {
        if (input.memory_id && !this.options.memory?.(input.memory_id)) throw notFound('memory');
        if (input.work_id && !work(db, input.work_id)) throw notFound('work');
        if (input.task_id && !task(db, input.task_id)) throw notFound('task');
        db.prepare(
          'INSERT INTO reminder_goals(id,title,memory_id,work_id,task_id,created_at) VALUES(?,?,?,?,?,?)',
        ).run(
          randomUUID(),
          input.title,
          input.memory_id ?? null,
          input.work_id ?? null,
          input.task_id ?? null,
          at,
        );
        return;
      }
      case 'complete_goal':
      case 'delete_goal': {
        const goal = getGoal(db, input.goal_id);
        if (input.type === 'delete_goal')
          db.prepare('DELETE FROM reminder_goals WHERE id=?').run(goal.id);
        else {
          db.prepare("UPDATE reminder_goals SET status='completed' WHERE id=?").run(goal.id);
          for (const row of db
            .prepare<[string], { id: string }>(
              'SELECT id FROM reminder_rules WHERE goal_id=? AND authorized_by IS NOT NULL',
            )
            .all(goal.id))
            revoke(db, row.id, at, 'goal_completed');
        }
        return;
      }
      case 'create_rule': {
        const { goal_id, trigger, timezone, condition, channels, cooldown_minutes, quiet } = input;
        const goal = getGoal(db, goal_id);
        if (goal.status !== 'active') invalid('goal completed');
        if (condition === 'work_unpublished' && !goal.work_id) invalid('work required');
        if (condition === 'task_incomplete' && !goal.task_id) invalid('task required');
        const id = randomUUID();
        const config = JSON.stringify({
          trigger,
          timezone,
          condition,
          channels,
          cooldown_minutes,
          quiet: quiet ?? null,
        });
        const next = new LocalSchedule(timezone).next(trigger, now, true);
        db.prepare(
          `INSERT INTO reminder_rules(id,goal_id,config,authorized_by,authorized_at,created_at,next_at,cursor)
          VALUES (?,?,?,?,?,?,?,?)`,
        ).run(id, goal_id, config, actor.id, at, at, next, latest(db));
        decision(db, id, 'authorized', at);
        return;
      }
      case 'authorize':
      case 'delete_rule': {
        const row = getRule(db, input.rule_id);
        if (input.type === 'delete_rule')
          db.prepare('DELETE FROM reminder_rules WHERE id=?').run(row.id);
        else if (!input.authorized) revoke(db, row.id, at, 'revoked');
        else if (!active(db, row.authorized_by)) {
          if (getGoal(db, row.goal_id).status !== 'active') invalid('goal completed');
          if (row.authorized_by) revoke(db, row.id, at, 'device_revoked');
          const { trigger, timezone } = readRule(row);
          if (trigger.kind === 'once' && (!row.next_at || Date.parse(row.next_at) <= now))
            invalid('one-time reminder expired');
          const next =
            trigger.kind === 'once'
              ? row.next_at
              : new LocalSchedule(timezone).next(trigger, now, true);
          db.prepare(
            'UPDATE reminder_rules SET authorized_by=?,authorized_at=?,next_at=?,cursor=? WHERE id=?',
          ).run(actor.id, at, next, latest(db), row.id);
          decision(db, row.id, 'authorized', at);
        }
        return;
      }
      case 'sync_local': {
        if (actor.kind !== 'device') forbidden();
        setLocalSync(db, actor.id, input.local_synced_at, at);
        return;
      }
      case 'register_device':
      case 'unregister_device': {
        if (actor.kind !== 'device') forbidden();
        if (input.type === 'register_device') {
          const token = input.token.toLowerCase();
          if (
            db
              .prepare('SELECT 1 FROM reminder_devices WHERE token=? AND device_id!=?')
              .get(token, actor.id)
          )
            forbidden();
          db.prepare(
            `INSERT INTO reminder_devices(device_id,token,environment) VALUES (?,?,?)
            ON CONFLICT(device_id) DO UPDATE SET token=excluded.token,environment=excluded.environment`,
          ).run(actor.id, token, input.environment);
          if (input.local_synced_at) {
            setLocalSync(db, actor.id, input.local_synced_at, at);
          }
        } else {
          db.prepare('DELETE FROM reminder_devices WHERE device_id=?').run(actor.id);
          clearLocalSync(db, actor.id);
          db.prepare(
            `UPDATE reminder_outbox SET status='cancelled',updated_at=?,next_attempt_at=NULL,error='unregistered'
            WHERE target=? AND status IN ('pending','sending','retry')`,
          ).run(at, actor.id);
        }
        return;
      }
      case 'ack':
      case 'feedback': {
        const row = db
          .prepare<[string], NoticeRow>('SELECT * FROM reminder_outbox WHERE id=?')
          .get(input.notification_id);
        if (!row) throw notFound('notification');
        if (input.type === 'ack') {
          if (actor.kind !== 'device' || row.target !== actor.id) forbidden();
          if (
            !['sending', 'accepted', 'delivered'].includes(row.status) &&
            row.error !== 'transient' &&
            row.error !== 'outcome_unknown'
          )
            invalid('not sent');
          db.prepare(
            "UPDATE reminder_outbox SET status='delivered',updated_at=?,next_attempt_at=NULL,error=NULL WHERE id=?",
          ).run(at, row.id);
        } else {
          db.prepare('UPDATE reminder_outbox SET feedback=?,updated_at=? WHERE id=?').run(
            input.feedback,
            at,
            row.id,
          );
          if (input.feedback === 'done' || input.feedback === 'dismissed')
            db.prepare(
              `UPDATE reminder_outbox SET status='cancelled',error=?,updated_at=?,next_attempt_at=NULL
              WHERE rule_id=? AND occurrence=? AND status IN ('pending','sending','retry')`,
            ).run(input.feedback, at, row.rule_id, row.occurrence);
          decision(db, row.rule_id, 'feedback_' + input.feedback, at);
        }
        return;
      }
    }
  }
}
