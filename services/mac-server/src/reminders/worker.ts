import { randomUUID } from 'node:crypto';
import type { ReminderGoal, ReminderRule } from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { blocked, message } from './business.js';
import { sendNative, type Delivery, type Device, type Result } from './delivery.js';
import {
  active,
  decision,
  getGoal,
  getLocalSync,
  getRule,
  isLocalScheduleEligible,
  iso,
  latest,
  readRule,
  revoke,
  ruleUpdatedAt,
  type NoticeRow,
  type RuleRow,
} from './records.js';
import { LocalSchedule } from './schedule.js';
import type { ReminderOptions } from './service.js';
import {
  detectReminderLanguage,
  formatProactiveReminderMessage,
  insertProactiveBotMessage,
} from './proactive.js';

const retryDelays = [60_000, 300_000];
const lease = 120_000;

function hasLocalSyncForRule(db: Db, deviceId: string, ruleModifiedMs: number): boolean {
  const syncedAt = getLocalSync(db, deviceId);
  if (!syncedAt) return false;
  const syncedMs = Date.parse(syncedAt);
  return Number.isFinite(syncedMs) && syncedMs >= ruleModifiedMs;
}

function enqueue(
  db: Db,
  row: RuleRow,
  rule: ReminderRule,
  occurrence: string,
  at: string,
  quiet: string | null,
): 'local_only' | 'queued' {
  const targets: string[] = [];
  let localSkipped = 0;
  const ruleModifiedMs = Date.parse(ruleUpdatedAt(row));
  const canSkipLocal = !quiet && isLocalScheduleEligible(rule) && Number.isFinite(ruleModifiedMs);

  if (rule.channels.includes('mac')) targets.push('mac');
  if (rule.channels.includes('mobile')) {
    const devices = db
      .prepare<[], { device_id: string }>(
        `SELECT device_id FROM reminder_devices
      JOIN paired_devices ON paired_devices.id=device_id WHERE revoked_at IS NULL`,
      )
      .all();
    if (!devices.length) {
      const paired = canSkipLocal
        ? db
            .prepare<[], { id: string }>('SELECT id FROM paired_devices WHERE revoked_at IS NULL')
            .all()
        : [];
      if (paired.some((p) => hasLocalSyncForRule(db, p.id, ruleModifiedMs))) {
        localSkipped++;
      } else {
        targets.push('unregistered');
      }
    }
    for (const device of devices) {
      if (canSkipLocal && hasLocalSyncForRule(db, device.device_id, ruleModifiedMs)) {
        localSkipped++;
      } else {
        targets.push(device.device_id);
      }
    }
  }
  const insert =
    db.prepare(`INSERT INTO reminder_outbox(id,rule_id,occurrence,target,status,next_attempt_at,created_at,updated_at,error)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(rule_id,occurrence,target) DO NOTHING`);
  for (const target of targets) {
    const missing = target === 'unregistered';
    insert.run(
      randomUUID(),
      rule.id,
      occurrence,
      target,
      missing ? 'failed' : 'pending',
      missing ? null : (quiet ?? at),
      at,
      at,
      missing ? 'no_registered_device' : null,
    );
  }
  db.prepare('UPDATE reminder_rules SET last_at=? WHERE id=?').run(quiet ?? at, rule.id);
  return targets.length === 0 && localSkipped > 0 ? 'local_only' : 'queued';
}

function buildProactiveMessage(
  db: Db,
  goal: ReminderGoal,
  rule: ReminderRule,
  options: ReminderOptions,
): { proactiveText: string; suffix: string } {
  const fullMessage = message(db, goal, rule, options);
  const suffix = fullMessage.startsWith(goal.title)
    ? fullMessage.slice(goal.title.length).trim()
    : fullMessage;
  const lang = detectReminderLanguage(db, goal.title);
  const proactiveText = formatProactiveReminderMessage(goal.title, lang, suffix || undefined);
  return { proactiveText, suffix };
}

function evaluate(
  db: Db,
  options: ReminderOptions,
  row: RuleRow,
  goal: ReminderGoal,
  rule: ReminderRule,
  occurrence: string,
  now: number,
) {
  const at = iso(now);
  const stop = blocked(db, goal, rule, now, options);
  if (stop) {
    decision(db, rule.id, stop, at);
    if (stop === 'memory_unavailable') revoke(db, rule.id, at, 'memory_disabled');
    return;
  }
  if (row.last_at && Date.parse(row.last_at) + rule.cooldown_minutes * 60_000 > now) {
    decision(db, rule.id, 'cooldown', at);
    return;
  }
  const quiet = new LocalSchedule(rule.timezone).quietUntil(rule.quiet, now);
  const mode = enqueue(db, row, rule, occurrence, at, quiet);
  row.last_at = quiet ?? at;
  if (!quiet) {
    const { proactiveText } = buildProactiveMessage(db, goal, rule, options);
    insertProactiveBotMessage(db, options.feed, {
      ruleId: rule.id,
      occurrence,
      at,
      message: proactiveText,
    });
  }
  decision(
    db,
    rule.id,
    quiet
      ? 'quiet'
      : rule.condition === 'not_published_today'
        ? 'publication_unconfirmed'
        : mode === 'local_only'
          ? 'local_scheduled'
          : 'queued',
    at,
  );
}

function collect(db: Db, options: ReminderOptions, now: number) {
  const at = iso(now);
  const through = latest(db);
  const rows = db
    .prepare<[string, number], RuleRow>(
      `SELECT * FROM reminder_rules
    WHERE authorized_by IS NOT NULL AND (next_at<=? OR authorized_by!='owner' OR
      (cursor<? AND json_extract(config,'$.trigger.kind')='event'))`,
    )
    .all(at, through);
  for (const row of rows) {
    if (!active(db, row.authorized_by)) {
      revoke(db, row.id, at, 'device_revoked');
      continue;
    }
    const rule = readRule(row);
    const trigger = rule.trigger;
    const goal = getGoal(db, row.goal_id);
    if (trigger.kind === 'event') {
      if (row.cursor >= through) continue;
      const subject = trigger.event === 'task_finished' ? goal.task_id : goal.work_id;
      const events = db
        .prepare<[number, number, string, string | null, string | null], { seq: number }>(
          `SELECT seq FROM reminder_events
        WHERE seq>? AND seq<=? AND kind=? AND (? IS NULL OR subject=?) ORDER BY seq LIMIT 100`,
        )
        .all(row.cursor, through, trigger.event, subject, subject);
      for (const event of events) {
        evaluate(db, options, row, goal, rule, 'event:' + String(event.seq), now);
        if (goal.memory_id && !getRule(db, row.id).authorized_by) break;
      }
      db.prepare('UPDATE reminder_rules SET cursor=? WHERE id=?').run(
        events.length === 100 ? events.at(-1)?.seq : through,
        row.id,
      );
    } else if (row.next_at && row.next_at <= at) {
      const schedule = new LocalSchedule(rule.timezone);
      let due: string | null = row.next_at;
      // After sleep, never replay a backlog of past local days.
      if (trigger.kind !== 'once' && schedule.date(Date.parse(due)) !== schedule.date(now)) {
        due = schedule.next(trigger, schedule.dayStart(now), true);
        decision(db, row.id, 'missed_day', at);
      }
      if (due && due <= at) evaluate(db, options, row, goal, rule, due, now);
      db.prepare('UPDATE reminder_rules SET next_at=? WHERE id=?').run(
        schedule.next(trigger, now),
        row.id,
      );
    }
  }
  if (through > 0)
    db.prepare(
      `DELETE FROM reminder_events WHERE kind!='published' AND seq<=coalesce(
    (SELECT min(cursor) FROM reminder_rules WHERE authorized_by IS NOT NULL AND json_extract(config,'$.trigger.kind')='event'),?)`,
    ).run(through);
  // A local notification has no provider-side idempotency key. After an uncertain
  // crash, expose the uncertainty instead of displaying a second copy.
  db.prepare(
    `UPDATE reminder_outbox SET status='failed',error='outcome_unknown',next_attempt_at=NULL,updated_at=?
    WHERE status='sending' AND next_attempt_at<=? AND (target='mac' OR attempts>?)`,
  ).run(at, at, retryDelays.length);
}

function registered(db: Db, id: string) {
  return db
    .prepare<[string], Device>(
      `SELECT token,environment FROM reminder_devices JOIN paired_devices
    ON paired_devices.id=device_id WHERE device_id=? AND revoked_at IS NULL`,
    )
    .get(id);
}

function claim(
  db: Db,
  id: string,
  options: ReminderOptions,
  now: () => number,
  stopped: () => boolean,
): Delivery | null {
  const epoch = now();
  const at = iso(epoch);
  const row = db
    .prepare<[string, string], NoticeRow>(
      'SELECT * FROM reminder_outbox WHERE id=? AND next_attempt_at<=?',
    )
    .get(id, at);
  if (!row) return null;
  const stored = getRule(db, row.rule_id);
  const rule = readRule(stored);
  const goal = getGoal(db, rule.goal_id);
  const device = row.target === 'mac' ? undefined : registered(db, row.target);
  const reason = !active(db, stored.authorized_by)
    ? 'not_authorized'
    : row.target !== 'mac' && !device
      ? 'device_revoked'
      : blocked(db, goal, rule, epoch, options, Date.parse(row.created_at));
  if (reason) {
    db.prepare(
      "UPDATE reminder_outbox SET status='cancelled',updated_at=?,error=?,next_attempt_at=NULL WHERE id=?",
    ).run(at, reason, id);
    decision(db, rule.id, reason, at);
    return null;
  }
  const schedule = new LocalSchedule(rule.timezone);
  const quiet = schedule.quietUntil(rule.quiet, epoch);
  if (quiet) {
    db.prepare(
      "UPDATE reminder_outbox SET status='retry',next_attempt_at=?,updated_at=? WHERE id=?",
    ).run(quiet, at, id);
    decision(db, rule.id, 'quiet', at);
    return null;
  }
  db.prepare(
    `UPDATE reminder_outbox SET status='sending',attempts=attempts+1,next_attempt_at=?,updated_at=?,error=NULL
    WHERE id=?`,
  ).run(iso(epoch + lease), at, id);
  // Check again across asynchronous Keychain and TLS work, before handing off.
  const valid = () => {
    if (stopped()) return false;
    if (
      !db
        .prepare("SELECT 1 FROM reminder_outbox WHERE id=? AND status='sending' AND attempts=?")
        .get(id, row.attempts + 1)
    )
      return false;
    if (device) {
      const current = registered(db, row.target);
      if (current?.token !== device.token || current.environment !== device.environment)
        return false;
    }
    const time = now();
    return (
      active(db, stored.authorized_by) &&
      !schedule.quietUntil(rule.quiet, time) &&
      !blocked(db, goal, rule, time, options, Date.parse(row.created_at))
    );
  };
  const { proactiveText } = buildProactiveMessage(db, goal, rule, options);
  insertProactiveBotMessage(db, options.feed, {
    ruleId: rule.id,
    occurrence: row.occurrence,
    at,
    message: proactiveText,
  });
  return device
    ? {
        channel: 'mobile',
        device,
        id,
        ruleId: rule.id,
        title: goal.title,
        message: proactiveText,
        valid,
      }
    : { channel: 'mac', message: proactiveText, id, valid };
}

function finish(db: Db, delivery: Delivery, result: Result, epoch: number) {
  const at = iso(epoch);
  const row = db
    .prepare<[string], NoticeRow>("SELECT * FROM reminder_outbox WHERE id=? AND status='sending'")
    .get(delivery.id);
  if (!row) return;
  if (result === 'invalid_device' && delivery.channel === 'mobile')
    db.prepare('DELETE FROM reminder_devices WHERE device_id=? AND token=? AND environment=?').run(
      row.target,
      delivery.device.token,
      delivery.device.environment,
    );
  if (result === 'accepted') {
    db.prepare('UPDATE reminder_rules SET last_at=max(coalesce(last_at,?),?) WHERE id=?').run(
      at,
      at,
      row.rule_id,
    );
  }
  const delay = result === 'transient' ? retryDelays[row.attempts - 1] : undefined;
  const status = delay
    ? 'retry'
    : result === 'accepted' || result === 'cancelled'
      ? result
      : 'failed';
  db.prepare(
    'UPDATE reminder_outbox SET status=?,next_attempt_at=?,updated_at=?,error=? WHERE id=?',
  ).run(
    status,
    delay ? iso(epoch + delay) : null,
    at,
    result === 'accepted' ? null : result,
    delivery.id,
  );
}

export async function runWorker(
  db: Db,
  options: ReminderOptions,
  now: () => number,
  stopped: () => boolean,
) {
  const ids = db
    .transaction(() => {
      collect(db, options, now());
      return db
        .prepare<[string], { id: string }>(
          `SELECT id FROM reminder_outbox WHERE next_attempt_at<=?
      ORDER BY next_attempt_at,rowid LIMIT 50`,
        )
        .all(iso(now()));
    })
    .immediate();
  for (const { id } of ids) {
    if (stopped()) return;
    const delivery = db.transaction(() => claim(db, id, options, now, stopped)).immediate();
    if (!delivery) continue;
    let result: Result;
    try {
      result = await (options.send ?? sendNative)(delivery, options.onWarn);
    } catch {
      result = 'transient';
    }
    db.transaction(() => {
      finish(db, delivery, result, now());
    }).immediate();
  }
}
