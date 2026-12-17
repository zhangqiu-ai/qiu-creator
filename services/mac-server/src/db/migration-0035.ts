/**
 * `0035_shared_memory` as it was applied. The checksum covers every byte, so
 * nothing here may change: later schema changes get a migration of their own.
 */
export const SHARED_MEMORY_0035 = /* sql */ `
CREATE TABLE memory_config (key TEXT PRIMARY KEY,value TEXT NOT NULL);
INSERT INTO memory_config VALUES ('epoch','1'), ('background','1'), ('backfill','0'), ('ledger','0');
INSERT INTO memory_config SELECT 'legacyBot',coalesce(max(seq),0) FROM bot_tasks;
INSERT INTO memory_config SELECT 'legacyConversation',coalesce(max(seq),0) FROM work_conversation_messages;
CREATE TABLE memory_sources (
 id TEXT PRIMARY KEY, source_ref TEXT NOT NULL UNIQUE, source_type TEXT NOT NULL, source_revision INTEGER NOT NULL,
 actor TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT, event_at TEXT NOT NULL, recorded_at TEXT NOT NULL,
 options TEXT NOT NULL, text TEXT NOT NULL, blocked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE memory_items (
 id TEXT PRIMARY KEY, subject_id TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT,
 basis TEXT NOT NULL, status TEXT NOT NULL, valid_from TEXT NOT NULL, valid_until TEXT, revision INTEGER NOT NULL,
 supersedes_id TEXT
);
CREATE INDEX memory_scope ON memory_items(scope,scope_id,status);
CREATE VIRTUAL TABLE memory_fts USING fts5(id UNINDEXED,body,tokenize='trigram');
CREATE TABLE memory_evidence (
 item_id TEXT NOT NULL REFERENCES memory_items(id) ON DELETE CASCADE,
 source_id TEXT NOT NULL REFERENCES memory_sources(id) ON DELETE CASCADE,
 source_revision INTEGER NOT NULL, relation TEXT NOT NULL, PRIMARY KEY(item_id,source_id)
);
CREATE INDEX memory_by_source ON memory_evidence(source_id);
CREATE TABLE memory_views (
 id TEXT PRIMARY KEY,scope TEXT NOT NULL,scope_id TEXT,topic TEXT NOT NULL,content TEXT NOT NULL,
 revision INTEGER NOT NULL,read_set TEXT NOT NULL,status TEXT NOT NULL
);
CREATE TABLE memory_outbox (
 id INTEGER PRIMARY KEY,source_id TEXT NOT NULL,source_revision INTEGER NOT NULL,operation TEXT NOT NULL,
 idempotency_key TEXT NOT NULL UNIQUE,attempts INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'pending',
 run_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX memory_pending ON memory_outbox(status,run_at,id);
CREATE TABLE memory_usage (
 id INTEGER PRIMARY KEY,at TEXT NOT NULL,inputs INTEGER NOT NULL,model TEXT NOT NULL,tokens INTEGER NOT NULL,
 elapsed_ms INTEGER NOT NULL,cost REAL NOT NULL
);
CREATE TABLE memory_traces (
 ref TEXT PRIMARY KEY,job_id TEXT,used TEXT NOT NULL, epoch INTEGER NOT NULL, blocked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX memory_job ON memory_traces(job_id);
CREATE TABLE memory_revocations (
 sequence INTEGER PRIMARY KEY,opaque_target TEXT NOT NULL,reason_code TEXT NOT NULL,created_at TEXT NOT NULL
);
CREATE INDEX memory_cut_target ON memory_revocations(opaque_target);
CREATE TRIGGER memory_detach AFTER DELETE ON work_projects BEGIN
 UPDATE memory_config SET value=value+1 WHERE key='epoch';
 DELETE FROM memory_views WHERE scope_id=OLD.work_id OR scope_id=OLD.project_id;
 UPDATE memory_sources SET blocked=1 WHERE json_extract(options,'$.project_id')=OLD.project_id AND json_extract(options,'$.work_id')=OLD.work_id;
END;
CREATE TRIGGER memory_attach AFTER INSERT ON work_projects BEGIN
 UPDATE memory_config SET value=value+1 WHERE key='epoch';
 DELETE FROM memory_views WHERE scope_id=NEW.work_id OR scope_id=NEW.project_id;
END;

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
