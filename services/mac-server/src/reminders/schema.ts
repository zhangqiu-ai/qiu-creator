/** Keep the schedule, its authorization, and individual attempts separate from memory. */
export const REMINDER_SQL = /* sql */ `
  CREATE TABLE reminder_goals (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    memory_id TEXT,
    work_id TEXT,
    task_id TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX reminder_memory ON reminder_goals(memory_id) WHERE memory_id IS NOT NULL;
  CREATE TABLE reminder_rules (
    id TEXT PRIMARY KEY,
    goal_id TEXT NOT NULL REFERENCES reminder_goals(id) ON DELETE CASCADE,
    config TEXT NOT NULL,
    authorized_by TEXT,
    authorized_at TEXT,
    created_at TEXT NOT NULL,
    next_at TEXT,
    last_at TEXT,
    cursor INTEGER NOT NULL
  );
  CREATE INDEX reminder_goal_rules ON reminder_rules(goal_id);
  CREATE TABLE reminder_devices (
    device_id TEXT PRIMARY KEY REFERENCES paired_devices(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    environment TEXT NOT NULL CHECK(environment IN ('sandbox','production'))
  );
  CREATE TRIGGER reminder_device_revoked AFTER UPDATE OF revoked_at ON paired_devices
  WHEN NEW.revoked_at IS NOT NULL BEGIN
    DELETE FROM reminder_devices WHERE device_id=NEW.id;
  END;
  CREATE TABLE reminder_decisions (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL REFERENCES reminder_rules(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX reminder_rule_decisions ON reminder_decisions(rule_id);
  CREATE TABLE reminder_outbox (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL REFERENCES reminder_rules(id) ON DELETE CASCADE,
    occurrence TEXT NOT NULL,
    target TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','sending','retry','accepted','delivered','failed','cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    error TEXT,
    feedback TEXT,
    UNIQUE(rule_id,occurrence,target)
  );
  CREATE INDEX reminder_due ON reminder_outbox(next_attempt_at) WHERE next_attempt_at IS NOT NULL;

  -- Capture changes in the business transaction, including when the worker is offline.
  -- A WeChat draft upload and edits to an already published work are not publications.
  CREATE TABLE reminder_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    subject TEXT NOT NULL,
    at TEXT NOT NULL
  );
  CREATE INDEX reminder_event_time ON reminder_events(kind,at);
  CREATE TRIGGER reminder_published_insert AFTER INSERT ON works
  WHEN NEW.status='published' AND NEW.deleted_at IS NULL BEGIN
    INSERT INTO reminder_events(kind,subject,at) VALUES ('published',NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.created_at));
  END;
  CREATE TRIGGER reminder_published AFTER UPDATE OF status ON works
  WHEN OLD.status!='published' AND NEW.status='published' AND NEW.deleted_at IS NULL BEGIN
    INSERT INTO reminder_events(kind,subject,at) VALUES ('published',NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updated_at));
  END;
  CREATE TRIGGER reminder_work_updated AFTER UPDATE OF current_revision_id,status ON works
  WHEN NEW.deleted_at IS NULL AND (NEW.current_revision_id!=OLD.current_revision_id OR NEW.status!=OLD.status)
    AND EXISTS(SELECT 1 FROM reminder_rules WHERE authorized_by IS NOT NULL
      AND json_extract(config,'$.trigger.event')='work_updated') BEGIN
    INSERT INTO reminder_events(kind,subject,at) VALUES ('work_updated',NEW.id,NEW.updated_at);
  END;
  CREATE TRIGGER reminder_task_finished AFTER UPDATE OF state ON bot_tasks
  WHEN json_valid(NEW.state) AND json_valid(OLD.state)
    AND json_extract(NEW.state,'$.task.status') IN ('succeeded','failed','cancelled')
    AND json_extract(OLD.state,'$.task.status') IS NOT json_extract(NEW.state,'$.task.status')
    AND EXISTS(SELECT 1 FROM reminder_rules WHERE authorized_by IS NOT NULL
      AND json_extract(config,'$.trigger.event')='task_finished') BEGIN
    INSERT INTO reminder_events(kind,subject,at)
      VALUES ('task_finished',NEW.id,coalesce(json_extract(NEW.state,'$.task.updated_at'),CURRENT_TIMESTAMP));
  END;
`;
