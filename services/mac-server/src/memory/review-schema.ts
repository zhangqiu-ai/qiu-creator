export const REVIEW_SQL = /* sql */ `
CREATE TABLE memory_review_settings (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL,
 project_id TEXT, semantic INTEGER NOT NULL, summaries INTEGER NOT NULL, paused INTEGER NOT NULL
);
INSERT INTO memory_review_settings VALUES(1,1,NULL,0,0,0);
CREATE TABLE memory_review_events (
 seq INTEGER PRIMARY KEY, event TEXT NOT NULL, target TEXT NOT NULL, revision INTEGER NOT NULL
);
INSERT INTO memory_review_events VALUES(1,'settings','owner',1);
CREATE TABLE memory_review_topics (
 topic TEXT PRIMARY KEY, scope TEXT NOT NULL, scope_id TEXT, platform TEXT, version INTEGER NOT NULL DEFAULT 1,
 item_id TEXT UNIQUE, item_revision INTEGER, former_id TEXT, claim TEXT, view_revision INTEGER NOT NULL DEFAULT 0,
 lease TEXT, lease_until INTEGER, attempts INTEGER NOT NULL DEFAULT 0, run_at INTEGER NOT NULL DEFAULT 0,
 processed TEXT, processed_model TEXT, rejected_evidence TEXT
);
CREATE INDEX memory_review_project ON memory_review_topics(scope,scope_id,platform);
-- [start, start + length) indexes the exact UTF-8 bytes of source_id at revision.
CREATE TABLE memory_review_signals (
 topic TEXT NOT NULL REFERENCES memory_review_topics(topic), source_id TEXT NOT NULL,
 revision INTEGER NOT NULL, start INTEGER NOT NULL, length INTEGER NOT NULL, excerpt_hash TEXT NOT NULL,
 origin_group TEXT NOT NULL, value_hash TEXT NOT NULL, stance TEXT NOT NULL,
 PRIMARY KEY(topic,source_id,revision,excerpt_hash,value_hash,stance)
);
CREATE INDEX memory_signal_source ON memory_review_signals(source_id);
CREATE TABLE memory_candidates (
 seq INTEGER PRIMARY KEY, id TEXT NOT NULL, revision INTEGER NOT NULL, topic TEXT NOT NULL,
 state TEXT NOT NULL, operation TEXT NOT NULL, expires_at TEXT NOT NULL, dedupe_key TEXT NOT NULL UNIQUE,
 producer_version TEXT NOT NULL, read_set TEXT NOT NULL, payload TEXT, UNIQUE(id,revision)
);
CREATE INDEX memory_review_page ON memory_candidates(state,seq);
CREATE UNIQUE INDEX memory_pending_topic ON memory_candidates(topic) WHERE state='pending';
CREATE TABLE memory_review_receipts (
 identity TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
 PRIMARY KEY(identity,request_key)
);
CREATE TABLE memory_review_dependencies (
 kind TEXT NOT NULL,parent_id TEXT NOT NULL,revision INTEGER NOT NULL,child TEXT NOT NULL,
 PRIMARY KEY(kind,parent_id,revision,child)
);
CREATE INDEX memory_review_reverse ON memory_review_dependencies(child);
CREATE TABLE memory_review_views (
 id TEXT PRIMARY KEY, topic TEXT NOT NULL, revision INTEGER NOT NULL, parent_revision INTEGER,
 approval_id TEXT NOT NULL, approval_revision INTEGER NOT NULL, read_set TEXT NOT NULL,
 active INTEGER NOT NULL, UNIQUE(topic,revision)
);
CREATE UNIQUE INDEX memory_current_summary ON memory_review_views(topic) WHERE active=1;
CREATE TABLE memory_review_sentences (
 id TEXT PRIMARY KEY, view_id TEXT NOT NULL REFERENCES memory_review_views(id) ON DELETE CASCADE,
 position INTEGER NOT NULL, content TEXT NOT NULL, item_id TEXT NOT NULL, item_revision INTEGER NOT NULL,
 UNIQUE(view_id,position)
);
CREATE TABLE memory_review_uses (
 ref TEXT NOT NULL,view_id TEXT NOT NULL, revision INTEGER NOT NULL, settings_revision INTEGER NOT NULL,
 PRIMARY KEY(ref,view_id)
);
CREATE TABLE memory_review_attribution (
 ref TEXT NOT NULL, phase TEXT NOT NULL, item_id TEXT NOT NULL, revision TEXT NOT NULL,
 PRIMARY KEY(ref,phase,item_id,revision)
);
CREATE TRIGGER memory_review_source_removed AFTER DELETE ON memory_sources BEGIN
 UPDATE memory_candidates SET state='stale',payload=NULL WHERE state='pending' AND topic IN
  (SELECT topic FROM memory_review_signals WHERE source_id=OLD.id);
 DELETE FROM memory_review_views WHERE topic IN (SELECT topic FROM memory_review_signals WHERE source_id=OLD.id);
 UPDATE memory_review_topics SET version=version+1,lease=NULL,claim=NULL WHERE topic IN
  (SELECT topic FROM memory_review_signals WHERE source_id=OLD.id);
END;
CREATE TRIGGER memory_review_source_changed AFTER UPDATE OF blocked,source_revision,text,options ON memory_sources
WHEN NEW.blocked<>OLD.blocked OR NEW.source_revision<>OLD.source_revision OR NEW.text<>OLD.text OR NEW.options<>OLD.options BEGIN
 UPDATE memory_candidates SET state='stale',payload=NULL WHERE state='pending' AND topic IN
  (SELECT topic FROM memory_review_signals WHERE source_id=OLD.id);
 DELETE FROM memory_review_views WHERE topic IN (SELECT topic FROM memory_review_signals WHERE source_id=OLD.id);
 UPDATE memory_review_topics SET version=version+1,lease=NULL WHERE topic IN
  (SELECT topic FROM memory_review_signals WHERE source_id=OLD.id);
END;
CREATE TRIGGER memory_review_item_removed AFTER DELETE ON memory_items BEGIN
 DELETE FROM memory_review_views WHERE topic IN (SELECT topic FROM memory_review_topics WHERE item_id=OLD.id);
 UPDATE memory_candidates SET state='stale',payload=NULL WHERE state='pending' AND topic IN
  (SELECT topic FROM memory_review_topics WHERE item_id=OLD.id);
 UPDATE memory_review_topics SET version=version+1,former_id=OLD.id,item_id=NULL,item_revision=NULL,claim=NULL,lease=NULL WHERE item_id=OLD.id;
END;
-- Keep platform restrictions on a manual correction without reviving the old claim.
CREATE TRIGGER memory_review_item_replaced AFTER INSERT ON memory_items
WHEN NEW.supersedes_id IS NOT NULL BEGIN
 UPDATE memory_review_topics SET item_id=NEW.id,item_revision=NEW.revision,former_id=NULL,
 claim=json_object('subject',topic,'predicate',NEW.kind,'value',NEW.content,'content',NEW.content,
 'evidence',NEW.content,'platform',platform,'scope',scope,'disposition','propose','stance','affirmed')
 WHERE former_id=NEW.id AND item_id IS NULL AND scope=NEW.scope AND scope_id IS NEW.scope_id;
END;
CREATE TRIGGER memory_review_item_changed AFTER UPDATE OF revision,status,content,valid_until ON memory_items BEGIN
 DELETE FROM memory_review_views WHERE topic IN (SELECT topic FROM memory_review_topics WHERE item_id=OLD.id);
 UPDATE memory_candidates SET state='stale',payload=NULL WHERE state='pending' AND topic IN
  (SELECT topic FROM memory_review_topics WHERE item_id=OLD.id);
 UPDATE memory_review_topics SET version=version+1,lease=NULL,item_revision=NEW.revision,
 claim=CASE WHEN OLD.content=NEW.content THEN claim ELSE NULL END WHERE item_id=OLD.id;
END;
`;
