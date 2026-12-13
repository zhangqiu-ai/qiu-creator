export const MEMORY_SQL = /* sql */ `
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
`;
