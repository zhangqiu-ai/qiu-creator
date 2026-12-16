import { isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  MemoryReview,
  MemoryReviewAction,
  MemoryReviewEvidence,
  MemoryReviewQuery,
  MemoryReviewResult,
  MemoryReviewSettings,
  MemoryReviews as ReviewPage,
  MemoryState,
  MemoryItem,
  MemoryUse,
  MemoryUses,
} from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import { ServiceError } from '../errors.js';
import { digest } from './integrity.js';
import { ClaimSchema, type Claim } from './semantic.js';
import type { MemoryService, Turn } from './service.js';

export const OrganizerResultSchema = z.strictObject({
  operation: z.enum(['summary', 'no_change']),
  sentences: z.array(z.string().trim().min(1).max(400)).max(5),
  reason: z.string().trim().min(1).max(500),
});
export type OrganizerResult = z.infer<typeof OrganizerResultSchema>;
export interface OrganizerJob {
  topic: string;
  lease: string;
  readSet: string;
  input: {
    content: string;
    support: string[];
    counterevidence: string[];
    valid_until: string | null;
    platform: 'wechat_mp';
  };
}

type Topic = Pick<MemoryReview, 'scope' | 'scope_id' | 'platform'> & {
  topic: string;
  version: number;
  item_id: string | null;
  item_revision: number | null;
  claim: string | null;
  view_revision: number;
  processed: string | null;
  processed_model: string | null;
  rejected_evidence: string | null;
  lease: string | null;
  lease_until: number | null;
  attempts: number;
};
type Source = MemoryReviewEvidence & {
  scope: string;
  scope_id: string | null;
  actor: string;
  blocked: number;
  options: string;
  source_type: string;
};
type Signal = MemoryReviewEvidence & {
  origin_group: string;
  excerpt_hash: string;
  value_hash: string;
  stance: string;
  start: number;
  length: number;
};
type Payload = { review: MemoryReview; claim: Claim };
type Candidate = Pick<MemoryReview, 'id' | 'revision' | 'operation' | 'expires_at'> & {
  seq: number;
  topic: string;
  state: MemoryReview['status'];
  payload: string | null;
  read_set: string;
  producer_version: string;
};
type View = { id: string; topic: string; revision: number; read_set: string };
type Scope = Pick<MemoryReview, 'scope' | 'scope_id'>;
const hash = (...values: unknown[]) => digest(JSON.stringify(values));
const conflict = () =>
  new ServiceError(409, 'revision_conflict', '這項記憶已更新或失效，請重新載入。');
const hidden = () => new ServiceError(404, 'not_found', '找不到可查看的記憶或來源。');
const invalid = () => new ServiceError(422, 'validation_error', '請確認內容、適用範圍與有效期限。');
const now = () => new Date().toISOString();
// Byte offsets are relative to the original source revision, without normalization.
// Reject ill-formed subranges before decoding: decoding alone inserts U+FFFD.
function readSpan(bytes: Buffer, start: number, length: number, hash: string): string | null {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(length) ||
    start < 0 ||
    length <= 0 ||
    start > bytes.length - length
  )
    return null;
  const span = bytes.subarray(start, start + length);
  if (!isUtf8(span)) return null;
  const text = span.toString('utf8');
  return digest(text) === hash ? text : null;
}
const sourceColumns = 's.id,s.source_revision revision,s.source_ref ref,s.event_at,s.text';
const evidence = (s: MemoryReviewEvidence, text = s.text): MemoryReviewEvidence => ({
  id: s.id,
  revision: s.revision,
  ref: s.ref,
  event_at: s.event_at,
  text,
});
function context(scope: Scope): Turn {
  const id = scope.scope_id ?? undefined;
  return {
    channel: 'manual',
    ref: '',
    text: '',
    project_id: scope.scope === 'project' ? id : undefined,
    work_id: scope.scope === 'work' ? id : undefined,
    session_id: scope.scope === 'session' ? id : undefined,
  };
}

export class MemoryReviews {
  constructor(
    private readonly db: Db,
    private readonly m: MemoryService,
  ) {}
  private config(key: string) {
    return this.db
      .prepare<[string], { value: string }>('SELECT value FROM memory_config WHERE key=?')
      .get(key)?.value;
  }
  private event(kind: string, id: string, revision: number) {
    this.db
      .prepare('INSERT INTO memory_review_events(event,target,revision) VALUES(?,?,?)')
      .run(kind, id, revision);
    this.db
      .prepare(
        "INSERT INTO change_log(entity,entity_id,action,data,created_at) VALUES('system','memory','memory.changed',?,?)",
      )
      .run(JSON.stringify({ kind, id, revision }), now());
  }
  settings(): MemoryReviewSettings {
    const row = this.db
      .prepare<
        [],
        {
          revision: number;
          project_id: string | null;
          semantic: number;
          summaries: number;
          paused: number;
        }
      >('SELECT * FROM memory_review_settings')
      .get();
    if (!row) throw hidden();
    return {
      revision: row.revision,
      project_id: row.project_id,
      semantic: !!row.semantic,
      summaries: !!row.summaries,
      paused: !!row.paused,
    };
  }
  configure(input: MemoryReviewSettings): void {
    this.db
      .transaction(() => {
        if (this.m.isolated) throw hidden();
        if ((input.semantic || input.summaries) && !input.project_id) throw invalid();
        if (input.project_id && !this.valid({ scope: 'project', scope_id: input.project_id }))
          throw invalid();
        const prev = this.settings();
        if (prev.revision !== input.revision) throw conflict();
        this.db
          .prepare(
            'UPDATE memory_review_settings SET revision=revision+1, project_id=?,semantic=?,summaries=?,paused=? WHERE revision=?',
          )
          .run(input.project_id, +input.semantic, +input.summaries, +input.paused, input.revision);
        this.db.exec('UPDATE memory_review_topics SET lease=NULL,attempts=0,run_at=0');
        if (prev.project_id !== input.project_id) {
          this.db
            .prepare(
              `UPDATE memory_candidates SET state='stale',payload=NULL WHERE state='pending'
           AND (operation='summary' OR topic IN (SELECT topic FROM memory_review_topics WHERE scope='project' AND scope_id=?))`,
            )
            .run(prev.project_id);
          this.db.exec('DELETE FROM memory_review_views');
        }
        this.event('settings', 'owner', input.revision + 1);
      })
      .immediate();
  }
  canOrganize(projectId: string) {
    const s = this.settings();
    return (
      !!projectId &&
      s.project_id === projectId &&
      s.semantic &&
      !s.paused &&
      this.config('background') === '1' &&
      this.valid({ scope: 'project', scope_id: projectId }) &&
      !this.m.isolated
    );
  }
  private valid(scope: Scope) {
    try {
      this.m.assertContext(context(scope));
      return true;
    } catch (error) {
      if (error instanceof ServiceError) return false;
      throw error;
    }
  }
  private topic(id: string) {
    const row = this.db
      .prepare<[string], Topic>('SELECT * FROM memory_review_topics WHERE topic=?')
      .get(id);
    if (!row) throw hidden();
    return row;
  }
  claimFor(id: string, revision: number): Claim | null {
    if (this.m.isolated) return null;
    const row = this.db
      .prepare<[string, number], { claim: string }>(
        `SELECT t.claim FROM memory_review_topics t JOIN memory_items i ON i.id=t.item_id
         WHERE t.item_id=? AND t.item_revision=? AND t.claim IS NOT NULL AND i.status='active' AND t.item_revision=i.revision`,
      )
      .get(id, revision);
    return row ? (JSON.parse(row.claim) as Claim) : null;
  }
  private source(ref: string) {
    return this.db
      .prepare<[string], Source>(
        `SELECT ${sourceColumns},s.scope,s.scope_id,s.actor,s.options,s.blocked,s.source_type FROM memory_sources s WHERE source_ref=?`,
      )
      .get(ref);
  }
  private signals(topic: Topic) {
    return this.db
      .prepare<[string], Signal>(
        `SELECT ${sourceColumns},g.origin_group,g.excerpt_hash,g.value_hash,g.stance,g.start,g.length
 FROM memory_review_signals g JOIN memory_sources s ON s.id=g.source_id AND s.source_revision=g.revision
 WHERE g.topic=? AND s.blocked=0 ORDER BY g.rowid`,
      )
      .all(topic.topic)
      .map((s) => {
        const text = readSpan(Buffer.from(s.text, 'utf8'), s.start, s.length, s.excerpt_hash);
        if (text === null) throw hidden();
        return { ...s, text };
      });
  }
  private item(topic: Topic, turn = context(topic)) {
    return this.m
      .eligible(turn)
      .find((i) => i.id === topic.item_id && i.revision === topic.item_revision);
  }
  // Read both the positive and negative set. The digest also detects absent rows,
  // newly introduced evidence, and a change to a work without a source edit.
  private snapshot(topic: Topic, includeView = true) {
    const sources = this.db
      .prepare<[string]>(
        `SELECT g.*,s.blocked,s.source_revision,s.origin_seq,s.options,s.text,s.actor,s.source_type,w.current_revision_id,w.deleted_at
 FROM memory_review_signals g LEFT JOIN memory_sources s ON s.id=g.source_id
 LEFT JOIN works w ON w.id=json_extract(s.options,'$.work_id') WHERE g.topic=? ORDER BY g.rowid`,
      )
      .all(topic.topic);
    const item = topic.item_id ? this.item(topic) : null;
    const scopeKey = hash(topic.scope, topic.scope_id);
    return JSON.stringify({
      store: this.config('identity'),
      epoch: this.config('epoch'),
      policy: this.config('project:' + String(topic.scope_id)),
      cutoff: this.db
        .prepare('SELECT cutoff_seq FROM memory_barriers WHERE scope_key=?')
        .get(scopeKey),
      version: topic.version,
      view: includeView ? topic.view_revision : undefined,
      sources: hash(sources),
      item: hash(item),
      item_id: topic.item_id,
      revision: topic.item_revision,
    });
  }
  private dependencies(child: string, topic: Topic, refs: MemoryReviewEvidence[]) {
    const add = this.db.prepare('INSERT OR IGNORE INTO memory_review_dependencies VALUES(?,?,?,?)');
    add.run('topic', topic.topic, topic.version, child);
    if (topic.item_id) add.run('item', topic.item_id, topic.item_revision, child);
    for (const s of refs) add.run('source', s.id, s.revision, child);
  }
  propose(turn: Turn, claim: Claim): void {
    const parsed = ClaimSchema.safeParse(claim);
    if (
      !parsed.success ||
      claim.disposition === 'discard' ||
      claim.stance === 'uncertain' ||
      (turn.memory_mode ?? 'normal') !== 'normal'
    )
      return;
    claim = parsed.data;
    this.db
      .transaction(() => {
        const s = this.source(turn.ref);
        if (
          !s ||
          s.text !== turn.text ||
          s.actor !== (turn.actor ?? 'owner') ||
          s.source_type === 'tool_result' ||
          s.scope !== claim.scope ||
          !this.m.canExtract(s.id, s.revision) ||
          (turn.source_id &&
            (!turn.project_id || !this.canOrganize(turn.project_id) || turn.source_id !== s.id)) ||
          (turn.source_revision !== undefined && turn.source_revision !== s.revision) ||
          (s.actor !== 'owner' &&
            !this.db
              .prepare('SELECT 1 FROM paired_devices WHERE id=? AND revoked_at IS NULL')
              .get(s.actor))
        )
          return;
        const opts = this.m.options(turn.ref);
        if (
          opts.project_id !== turn.project_id ||
          opts.work_id !== turn.work_id ||
          opts.session_id !== turn.session_id
        )
          return;
        const bytes = Buffer.from(s.text, 'utf8');
        const quote = Buffer.from(claim.evidence, 'utf8');
        const start = bytes.indexOf(quote);
        const excerpt = digest(claim.evidence);
        if (
          !claim.evidence.trim() ||
          readSpan(bytes, start, quote.length, excerpt) !== claim.evidence
        )
          return;
        const key = hash(s.scope, s.scope_id, claim.platform, claim.subject, claim.predicate);
        const value = hash(claim.value);
        const group = hash(opts.work_id ?? opts.session_id ?? s.id);
        const positive = claim.stance === 'affirmed' && claim.disposition === 'propose';
        const stance = positive ? 'support' : 'counter';
        this.db
          .prepare(
            'INSERT OR IGNORE INTO memory_review_topics(topic,scope,scope_id,platform) VALUES(?,?,?,?)',
          )
          .run(key, s.scope, s.scope_id, claim.platform);
        if (
          this.db
            .prepare(
              'SELECT 1 FROM memory_review_signals g JOIN memory_sources s ON s.id=g.source_id AND s.source_revision=g.revision WHERE s.blocked=0 AND topic=? AND value_hash=? AND stance=? AND (origin_group=? OR excerpt_hash=?)',
            )
            .get(key, value, stance, group, excerpt)
        )
          return;
        this.db
          .prepare('INSERT INTO memory_review_signals VALUES(?,?,?,?,?,?,?,?,?)')
          .run(key, s.id, s.revision, start, quote.length, excerpt, group, value, stance);
        this.db
          .prepare(
            'UPDATE memory_review_topics SET version=version+1,attempts=0,run_at=0,lease=NULL WHERE topic=?',
          )
          .run(key);
        this.db
          .prepare(
            "UPDATE memory_candidates SET state='stale',payload=NULL WHERE topic=? AND state='pending'",
          )
          .run(key);
        const topic = this.topic(key);
        this.event('evidence', key, topic.version);
        if (!positive) return;
        const item = this.item(topic);
        if (topic.item_id && !item) return;
        const signals = this.signals(topic).filter(
          (row) =>
            this.m.canExtract(row.id, row.revision) ||
            item?.sources.some((src) => src.id === row.id),
        );
        const support = signals.filter(
          (row) => row.value_hash === value && row.stance === 'support',
        );
        const counter = signals.filter(
          (row) => row.value_hash !== value || row.stance !== 'support',
        );
        const prior = item && this.claimFor(item.id, item.revision);
        const merge = prior?.value === claim.value;
        const review: MemoryReview = {
          ...this.base(topic, item),
          operation: !item ? 'add' : merge ? 'merge' : 'replace',
          after: merge && item ? item.content : claim.content,
          reason: counter.length
            ? '有不同的依據，請先核對適用條件。'
            : '請確認是否將這項偏好用於之後的對話。',
          support: support.map((r) => evidence(r)),
          counterevidence: counter.map((r) => evidence(r)),
        };
        this.save(topic, { review, claim }, 'semantic-v2');
      })
      .immediate();
  }
  private base(topic: Topic, item?: MemoryItem): MemoryReview {
    return {
      id: randomUUID(),
      revision: 1,
      topic_id: topic.topic,
      status: 'pending',
      scope: topic.scope,
      scope_id: topic.scope_id,
      platform: topic.platform,
      target_ids: item ? [item.id] : [],
      before: item ? [item.content] : [],
      after: '',
      valid_until: item?.valid_until ?? null,
      manual: false,
      expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      reason: '',
      operation: 'add',
      exceptions: [],
      support: [],
      counterevidence: [],
      sentences: [],
    };
  }
  private save(topic: Topic, payload: Payload, producer: string) {
    const r = payload.review;
    if (!r.support.length) throw invalid();
    const snapshot = this.snapshot(topic);
    const fingerprint = hash(
      topic.topic,
      r.operation,
      r.revision,
      r.after,
      r.valid_until,
      snapshot,
    );
    this.db
      .prepare(
        `INSERT INTO memory_candidates(id,revision,topic,state,operation,expires_at,dedupe_key,producer_version,read_set,payload)
 VALUES(?,?,?,'pending',?,?,?,?,?,?)`,
      )
      .run(
        r.id,
        r.revision,
        topic.topic,
        r.operation,
        r.expires_at,
        fingerprint,
        producer,
        snapshot,
        JSON.stringify(payload),
      );
    this.dependencies(r.id + '@' + String(r.revision), topic, [...r.support, ...r.counterevidence]);
    this.event('pending', r.id, r.revision);
  }
  private latest(id: string) {
    const row = this.db
      .prepare<[string], Candidate>(
        'SELECT * FROM memory_candidates WHERE id=? ORDER BY revision DESC LIMIT 1',
      )
      .get(id);
    if (!row) throw hidden();
    return row;
  }
  private close(row: Candidate, status: MemoryReview['status']) {
    const changed = this.db
      .prepare("UPDATE memory_candidates SET state=?,payload=NULL WHERE seq=? AND state='pending'")
      .run(status, row.seq);
    if (changed.changes !== 1) throw conflict();
    this.event(status, row.id, row.revision);
  }
  private inspect(row: Candidate): Payload | null {
    if (!row.payload || row.state !== 'pending') return null;
    const payload = JSON.parse(row.payload) as Payload;
    const r = payload.review;
    const topic = this.topic(row.topic);
    const expired = row.expires_at <= now() || !!(r.valid_until && r.valid_until <= now());
    const refs = [...r.support, ...r.counterevidence];
    if (
      expired ||
      !this.valid(topic) ||
      !r.support.length ||
      (topic.item_id && !this.item(topic)) ||
      row.read_set !== this.snapshot(topic) ||
      refs.some((s) => !this.m.sourceValid(s.id, s.revision)) ||
      (r.operation === 'summary' && this.settings().project_id !== r.scope_id)
    ) {
      this.close(row, expired ? 'expired' : 'stale');
      return null;
    }
    return payload;
  }
  private visible(row: Candidate): MemoryReview | null {
    const pending = this.inspect(row);
    if (pending) return pending.review;
    const topic = this.topic(row.topic);
    if (!this.valid(topic)) return null;
    const current = this.db
      .prepare<[number], Candidate>('SELECT * FROM memory_candidates WHERE seq=?')
      .get(row.seq);
    if (!current) return null;
    return {
      ...this.base(topic),
      id: row.id,
      revision: row.revision,
      status: current.state,
      operation: row.operation,
      expires_at: row.expires_at,
    };
  }
  get(id: string) {
    if (this.m.isolated) throw hidden();
    const r = this.visible(this.latest(id));
    if (!r) throw hidden();
    return r;
  }
  list(query: MemoryReviewQuery = {}): ReviewPage {
    if (this.m.isolated) throw hidden();
    return this.db.transaction(() => {
      const status = query.status ?? 'pending';
      const rows = this.db
        .prepare<[string, number, string | null, string | null], Candidate>(
          `SELECT c.* FROM memory_candidates c JOIN memory_review_topics t ON t.topic=c.topic
 WHERE c.state IN ('pending',?) AND c.seq<? AND t.scope=coalesce(?,t.scope) AND t.scope_id IS coalesce(?,t.scope_id)
 AND NOT EXISTS (SELECT 1 FROM memory_candidates n WHERE n.id=c.id AND n.revision>c.revision)
 ORDER BY c.seq DESC`,
        )
        .all(
          status,
          Number(query.cursor ?? Number.MAX_SAFE_INTEGER),
          query.scope ?? null,
          query.scope_id ?? null,
        );
      const items: MemoryReview[] = [];
      let last: string | null = null;
      for (const row of rows) {
        const review = this.visible(row);
        if (review?.status !== status) continue;
        if (items.length === (query.limit ?? 20)) return { items, next_cursor: last };
        items.push(review);
        last = String(row.seq);
      }
      return { items, next_cursor: null };
    })();
  }
  resolve(id: string, input: MemoryReviewAction, identity: string): MemoryReviewResult {
    if (this.m.isolated) throw hidden();
    const result = this.db
      .transaction(() => {
        const row = this.latest(id);
        const topic = this.topic(row.topic);
        const fingerprint = hash(
          id,
          input.revision,
          input.action,
          input.action === 'edit'
            ? [input.content, input.valid_until ?? null, input.valid_until !== undefined]
            : null,
        );
        const requestKey = digest(input.idempotency_key);
        const receipt = this.db
          .prepare<[string, string], { fingerprint: string; result: string }>(
            'SELECT * FROM memory_review_receipts WHERE identity=? AND request_key=?',
          )
          .get(identity, requestKey);
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) throw conflict();
          if (!this.valid(topic)) throw hidden();
          const saved = JSON.parse(receipt.result) as MemoryReviewResult;
          if (
            saved.item_id &&
            (this.item(topic)?.id !== saved.item_id || topic.item_revision !== saved.item_revision)
          )
            return { ...saved, item_id: null, item_revision: null };
          return saved;
        }
        const payload = this.inspect(row);
        // Return outside the transaction so an invalidation survives the 409.
        if (!payload || row.revision !== input.revision) return null;
        const review = payload.review;
        const status =
          input.action === 'edit' ? 'pending' : input.action === 'reject' ? 'rejected' : 'approved';
        this.close(row, status === 'pending' ? 'stale' : status);
        const response: MemoryReviewResult = {
          id,
          revision: row.revision,
          status,
          item_id: null,
          item_revision: null,
        };
        if (input.action === 'reject' && review.operation === 'summary') {
          this.db
            .prepare('UPDATE memory_review_topics SET rejected_evidence=? WHERE topic=?')
            .run(this.evidenceKey(review.support, review.counterevidence), topic.topic);
        }
        if (input.action === 'edit') {
          const until = input.valid_until === undefined ? review.valid_until : input.valid_until;
          if (until && Date.parse(until) <= Date.now()) throw invalid();
          response.revision++;
          this.save(
            topic,
            {
              ...payload,
              review: {
                ...review,
                revision: response.revision,
                manual: true,
                operation: topic.item_id ? 'replace' : 'add',
                after: input.content,
                valid_until: until,
                sentences: [],
                reason: '這是你的人工修正。核准後將以新輸入為來源，原引文僅供對照。',
              },
            },
            'owner',
          );
        } else if (input.action === 'approve') {
          const item =
            review.operation === 'summary'
              ? this.publishSummary(topic, review)
              : this.publishItem(topic, payload);
          response.item_id = item.id;
          response.item_revision = item.revision;
        }
        this.db
          .prepare('INSERT INTO memory_review_receipts VALUES(?,?,?,?)')
          .run(identity, requestKey, fingerprint, JSON.stringify(response));
        return response;
      })
      .immediate();
    if (!result) throw conflict();
    return result;
  }
  private publishItem(topic: Topic, { review: r, claim }: Payload) {
    const prior = this.item(topic);
    const scope = { scope: topic.scope, scope_id: topic.scope_id };
    const same = this.m
      .eligible(context(topic))
      .find(
        (i) =>
          i.scope === topic.scope &&
          i.scope_id === topic.scope_id &&
          i.content === r.after &&
          i.id !== topic.item_id,
      );
    if (same) throw conflict();
    let id: string;
    if (r.manual) {
      const state = prior
        ? this.m.apply({ op: 'correct', id: prior.id, revision: prior.revision, content: r.after })
        : this.m.apply({
            op: 'remember',
            ...scope,
            scope_id: scope.scope_id ?? undefined,
            content: r.after,
            valid_until: r.valid_until ?? undefined,
          });
      const saved = state.items.find(
        (i) =>
          i.content === r.after &&
          i.scope === scope.scope &&
          i.scope_id === scope.scope_id &&
          (!prior || prior.id === i.id),
      );
      if (!saved) throw conflict();
      id = saved.id;
      claim = { ...claim, value: r.after, content: r.after, evidence: r.after };
    } else {
      const fresh = r.support.filter((s) => !prior?.sources.some((old) => old.id === s.id));
      if (!fresh.length || fresh.some((s) => !this.m.canExtract(s.id, s.revision)))
        throw conflict();
      if (prior && r.operation === 'merge') {
        id = prior.id;
        for (const s of fresh) {
          this.db
            .prepare(
              "UPDATE memory_sources SET source_type='user_statement',history_allowed=0 WHERE id=?",
            )
            .run(s.id);
          this.db
            .prepare("INSERT INTO memory_evidence VALUES(?,?,?,'explicit')")
            .run(id, s.id, s.revision);
        }
        this.db
          .prepare('UPDATE memory_items SET revision=revision+1 WHERE id=? AND revision=?')
          .run(id, prior.revision);
      } else {
        id = this.m.approveSources(fresh, scope, r.after, 'preference', prior);
      }
    }
    this.db
      .prepare('UPDATE memory_items SET valid_until=? WHERE id=? AND valid_until IS NOT ?')
      .run(r.valid_until, id, r.valid_until);
    const item = this.m.eligible(context(topic)).find((i) => i.id === id);
    if (!item) throw conflict();
    this.db
      .prepare(
        'UPDATE memory_review_topics SET item_id=?,item_revision=?,claim=?,version=version+1,lease=NULL,attempts=0,run_at=0 WHERE topic=?',
      )
      .run(
        item.id,
        item.revision,
        JSON.stringify({ ...claim, content: item.content }),
        topic.topic,
      );
    this.dependencies(
      item.id + '@' + String(item.revision),
      this.topic(topic.topic),
      this.support(item, topic),
    );
    this.event('item', item.id, item.revision);
    return item;
  }
  private support(item: MemoryItem, topic?: Topic) {
    const signals = topic ? this.signals(topic) : [];
    return item.sources.map((s) => {
      const row = this.source(s.ref);
      if (!row || row.id !== s.id || !this.m.sourceValid(row.id, row.revision)) throw hidden();
      return evidence(
        row,
        signals.find((g) => g.id === s.id && g.stance === 'support')?.text ??
          row.text.slice(0, 2000),
      );
    });
  }

  private references(topic: Topic, item: MemoryItem) {
    const support = this.support(item, topic);
    const counter = this.signals(topic)
      .filter(
        (s) =>
          (s.stance === 'counter' || !support.some((ref) => ref.id === s.id)) &&
          this.m.sourceValid(s.id, s.revision),
      )
      .map((s) => evidence(s));
    return { support, counter };
  }
  private evidenceKey(support: MemoryReviewEvidence[], counter: MemoryReviewEvidence[]) {
    const ids = (refs: MemoryReviewEvidence[]) =>
      refs.map((r) => r.id + '@' + String(r.revision)).sort();
    return hash(ids(support), ids(counter));
  }
  retryFailed(): void {
    const project = this.settings().project_id;
    if (!project || !this.canOrganize(project)) return;
    this.db
      .prepare(
        `UPDATE memory_review_topics SET attempts=0,run_at=0,lease=NULL
      WHERE scope='project' AND scope_id=? AND attempts>=3 AND (lease IS NULL OR lease_until<=?)`,
      )
      .run(project, Date.now());
  }
  nextTopic(): OrganizerJob | null {
    return this.db
      .transaction(() => {
        const project = this.settings().project_id;
        if (!project || !this.canOrganize(project)) return null;
        const time = Date.now();
        if (
          this.db
            .prepare('SELECT 1 FROM memory_review_topics WHERE lease IS NOT NULL AND lease_until>?')
            .get(time)
        )
          return null;
        const topics = this.db
          .prepare<[string, number], Topic>(
            `SELECT * FROM memory_review_topics t
 WHERE scope='project' AND scope_id=? AND platform='wechat_mp' AND item_id IS NOT NULL AND claim IS NOT NULL
 AND attempts<3 AND run_at<=? AND NOT EXISTS(SELECT 1 FROM memory_candidates c WHERE c.topic=t.topic AND c.state='pending')
 ORDER BY t.rowid`,
          )
          .all(project, time);
        for (const topic of topics) {
          const item = this.item(topic);
          if (!item) continue;
          const readSet = this.snapshot(topic);
          if (topic.processed === readSet) {
            // A changed local producer may prepare a replacement for an approved
            // view. A rejection or a no-change verdict still suppresses retries.
            const model = this.m.pipeline.model?.version;
            if (
              !model ||
              topic.processed_model === model ||
              !this.db
                .prepare(
                  `SELECT 1 FROM memory_review_views v
              JOIN memory_candidates c ON c.id=v.approval_id AND c.revision=v.approval_revision
              WHERE v.topic=? AND v.active=1 AND c.producer_version<>?
              AND NOT EXISTS(SELECT 1 FROM memory_candidates later WHERE later.topic=v.topic AND later.seq>c.seq)`,
                )
                .get(topic.topic, 'organizer-v2:' + model)
            )
              continue;
          }
          let references;
          try {
            references = this.references(topic, item);
          } catch (error) {
            if (error instanceof ServiceError && error.statusCode === 404) continue;
            throw error;
          }
          const { support, counter } = references;
          if (
            !support.length ||
            support.length + counter.length > 16 ||
            topic.rejected_evidence === this.evidenceKey(support, counter)
          )
            continue;
          const lease = randomUUID();
          this.db
            .prepare(
              'UPDATE memory_review_topics SET lease=?,lease_until=?,attempts=attempts+1 WHERE topic=?',
            )
            .run(lease, time + 300000, topic.topic);
          return {
            topic: topic.topic,
            lease,
            readSet,
            input: {
              content: item.content,
              support: support.map((s) => s.text),
              counterevidence: counter.map((s) => s.text),
              valid_until: item.valid_until,
              platform: 'wechat_mp' as const,
            },
          };
        }
        return null;
      })
      .immediate();
  }
  failTopic(job: OrganizerJob): void {
    this.db
      .prepare(
        'UPDATE memory_review_topics SET lease=NULL,run_at=?+1000*(1<<attempts) WHERE topic=? AND lease=?',
      )
      .run(Date.now(), job.topic, job.lease);
  }
  finishTopic(job: OrganizerJob, result: OrganizerResult, modelVersion: string): boolean {
    const output = OrganizerResultSchema.parse(result);
    return this.db
      .transaction(() => {
        const topic = this.topic(job.topic);
        if (
          job.lease !== topic.lease ||
          !topic.lease_until ||
          topic.lease_until <= Date.now() ||
          !topic.scope_id ||
          !this.canOrganize(topic.scope_id) ||
          job.readSet !== this.snapshot(topic)
        )
          return false;
        const item = this.item(topic);
        if (!item || !topic.claim) return false;
        if (output.operation === 'no_change' && output.sentences.length) throw invalid();
        const { support, counter } = this.references(topic, item);
        if (output.operation === 'summary' && (!output.sentences.length || !support.length))
          throw invalid();
        if (output.operation === 'summary') {
          const sentences = [...new Set(output.sentences)];
          this.save(
            topic,
            {
              claim: JSON.parse(topic.claim) as Claim,
              review: {
                ...this.base(topic, item),
                operation: 'summary',
                sentences,
                after: sentences.join('\n'),
                reason: output.reason,
                support,
                counterevidence: counter,
              },
            },
            'organizer-v2:' + modelVersion,
          );
        }
        this.db
          .prepare(
            'UPDATE memory_review_topics SET processed=?,processed_model=?,lease=NULL,attempts=0 WHERE topic=?',
          )
          .run(job.readSet, modelVersion, job.topic);
        this.event(output.operation, topic.topic, topic.version);
        return true;
      })
      .immediate();
  }
  private publishSummary(topic: Topic, r: MemoryReview) {
    const item = this.item(topic);
    if (
      !item ||
      !r.sentences.length ||
      !r.support.length ||
      topic.scope_id !== this.settings().project_id
    )
      throw conflict();
    const view = randomUUID();
    const revision = topic.view_revision + 1;
    this.db.prepare('UPDATE memory_review_views SET active=0 WHERE topic=?').run(topic.topic);
    this.db
      .prepare('INSERT INTO memory_review_views VALUES(?,?,?,?,?,?,?,1)')
      .run(
        view,
        topic.topic,
        revision,
        topic.view_revision || null,
        r.id,
        r.revision,
        this.snapshot(topic, false),
      );
    const insert = this.db.prepare('INSERT INTO memory_review_sentences VALUES(?,?,?,?,?,?)');
    for (const [index, text] of r.sentences.entries()) {
      const sentence = randomUUID();
      insert.run(sentence, view, index, text, item.id, item.revision);
      this.dependencies(sentence, topic, [...r.support, ...r.counterevidence]);
    }
    this.db
      .prepare('UPDATE memory_review_topics SET view_revision=? WHERE topic=?')
      .run(revision, topic.topic);
    this.db
      .prepare('UPDATE memory_review_topics SET processed=? WHERE topic=?')
      .run(this.snapshot(this.topic(topic.topic)), topic.topic);
    this.event('published', view, revision);
    return item;
  }
  private current(topic: Topic) {
    return this.db
      .prepare<[string], View>('SELECT * FROM memory_review_views WHERE topic=? AND active=1')
      .get(topic.topic);
  }
  private readView(view: View, topic: Topic, turn = context(topic)) {
    if (
      topic.platform !== 'wechat_mp' ||
      topic.scope !== 'project' ||
      turn.project_id !== topic.scope_id ||
      !this.valid(topic)
    )
      return [];
    const item = this.item(topic, turn);
    if (!item || this.snapshot(topic, false) !== view.read_set) return [];
    if (
      !this.db
        .prepare(
          `SELECT 1 FROM memory_review_views v JOIN memory_candidates c
        ON c.id=v.approval_id AND c.revision=v.approval_revision AND c.topic=v.topic
        WHERE v.id=? AND c.state='approved' AND c.operation='summary'`,
        )
        .get(view.id)
    )
      return [];
    const sentences = this.db
      .prepare<[string], { id: string; content: string; item_id: string; item_revision: number }>(
        'SELECT * FROM memory_review_sentences WHERE view_id=? ORDER BY position',
      )
      .all(view.id);
    const { support, counter } = this.references(topic, item);
    const dep = this.db.prepare(
      'SELECT 1 FROM memory_review_dependencies WHERE child=? AND kind=? AND parent_id=? AND revision=?',
    );
    return sentences
      .filter(
        (s) =>
          s.item_id === item.id &&
          s.item_revision === item.revision &&
          dep.get(s.id, 'item', item.id, item.revision) &&
          [...support, ...counter].every((ref) => dep.get(s.id, 'source', ref.id, ref.revision)),
      )
      .map((s) => s.content);
  }
  private previous(topic: Topic) {
    return this.db
      .prepare<[string, number], View>(
        'SELECT * FROM memory_review_views WHERE topic=? AND revision=?',
      )
      .get(topic.topic, topic.view_revision - 1);
  }
  rollback(id: string, revision: number) {
    return this.db
      .transaction(() => {
        const view = this.db
          .prepare<[string], View>('SELECT * FROM memory_review_views WHERE id=? AND active=1')
          .get(id);
        if (!view) return false;
        const topic = this.topic(view.topic);
        const old = this.previous(topic);
        const item = this.item(topic);
        if (
          view.revision !== revision ||
          topic.scope_id !== this.settings().project_id ||
          !old ||
          !item ||
          !topic.claim ||
          this.db
            .prepare("SELECT 1 FROM memory_candidates WHERE topic=? AND state='pending'")
            .get(topic.topic)
        )
          throw conflict();
        const sentences = this.readView(old, topic);
        if (!sentences.length) throw conflict();
        const { support, counter } = this.references(topic, item);
        this.save(
          topic,
          {
            claim: JSON.parse(topic.claim) as Claim,
            review: {
              ...this.base(topic, item),
              operation: 'summary',
              sentences,
              after: sentences.join('\n'),
              reason: '重新核對前一版摘要及其依據。',
              support,
              counterevidence: counter,
            },
          },
          'rollback-v2',
        );
        return true;
      })
      .immediate();
  }
  state(state: MemoryState): MemoryState {
    if (state.quarantined)
      return { ...state, capabilities: { reviews: false, summaries: false }, review_count: 0 };
    const settings = this.settings();
    const views = [...state.views];
    const rows = this.db
      .prepare<[string | null], Topic>(
        "SELECT * FROM memory_review_topics WHERE scope='project' AND scope_id=? AND view_revision>0",
      )
      .all(settings.project_id);
    for (const topic of rows) {
      const view = this.current(topic);
      if (!view) continue;
      const text = this.readView(view, topic);
      if (!text.length) continue;
      const prev = this.previous(topic);
      views.push({
        id: view.id,
        revision: view.revision,
        scope: topic.scope,
        scope_id: topic.scope_id,
        topic: '公眾號寫作偏好',
        content: text.join('\n'),
        previous: prev ? this.readView(prev, topic).join('\n') || null : null,
      });
    }
    for (const row of this.db
      .prepare<[], Candidate>("SELECT * FROM memory_candidates WHERE state='pending'")
      .all())
      this.inspect(row);
    const count =
      this.db
        .prepare<[], { n: number }>(
          "SELECT count(*) n FROM memory_candidates WHERE state='pending'",
        )
        .get()?.n ?? 0;
    const revision =
      this.db.prepare<[], { n: number }>('SELECT max(seq) n FROM memory_review_events').get()?.n ??
      1;
    return {
      ...state,
      views,
      background_state: settings,
      capabilities: { reviews: true, summaries: true },
      review_count: count,
      state_revision: revision,
    };
  }
  summaries(turn: Turn, used: MemoryUse[], budget = 1200): string[] {
    const settings = this.settings();
    if (
      !settings.summaries ||
      !turn.project_id ||
      settings.project_id !== turn.project_id ||
      turn.memory_mode === 'off'
    )
      return [];
    for (const use of used) {
      if (use.kind !== 'memory') continue;
      const topic = this.db
        .prepare<[string, string], Topic>(
          'SELECT * FROM memory_review_topics WHERE item_id=? AND item_revision=?',
        )
        .get(use.id, use.revision);
      if (!topic || topic.scope_id !== turn.project_id) continue;
      const view = this.current(topic);
      if (!view) continue;
      const sentences = this.readView(view, topic, turn);
      if (!sentences.length) continue;
      const text = sentences.join('\n');
      if (text.length > budget) continue;
      this.db
        .prepare('INSERT OR IGNORE INTO memory_review_uses VALUES(?,?,?,?)')
        .run(turn.ref, view.id, view.revision, settings.revision);
      return [text];
    }
    return [];
  }
  validSummaryTrace(ref: string) {
    const rows = this.db
      .prepare<[string], { view_id: string; revision: number; settings_revision: number }>(
        'SELECT * FROM memory_review_uses WHERE ref=?',
      )
      .all(ref);
    if (!rows.length) return true;
    const settings = this.settings();
    const turn: Turn = { ...this.m.options(ref), text: '', ref, channel: 'bot' };
    return (
      settings.summaries &&
      !!settings.project_id &&
      settings.project_id === turn.project_id &&
      rows.every((row) => {
        const view = this.db
          .prepare<[string, number], View>(
            'SELECT * FROM memory_review_views WHERE id=? AND revision=? AND active=1',
          )
          .get(row.view_id, row.revision);
        return (
          row.settings_revision === settings.revision &&
          !!view &&
          this.readView(view, this.topic(view.topic), turn).length > 0
        );
      })
    );
  }
  recordUse(ref: string, phase: 'applied' | 'cited', used: MemoryUse[]): void {
    const supplied = this.m.used(ref);
    for (const u of used) {
      if (!supplied.some((s) => s.id === u.id && s.kind === u.kind && s.revision === u.revision))
        continue;
      this.db
        .prepare('INSERT OR IGNORE INTO memory_review_attribution VALUES(?,?,?,?)')
        .run(ref, phase, u.id, u.revision);
    }
  }
  uses(ref: string): MemoryUses {
    if (!this.m.canReuse(ref) || !this.validSummaryTrace(ref)) throw hidden();
    const turn: Turn = { ...this.m.options(ref), text: '', ref, channel: 'bot' };
    if (turn.memory_mode === 'off') throw hidden();
    const items = this.m.eligible(turn);
    const supplied: MemoryUses['supplied'] = [];
    for (const u of this.m.used(ref)) {
      if (u.kind !== 'memory') {
        supplied.push({ ...u, sources: [], sentences: [] });
        continue;
      }
      const item = items.find((i) => i.id === u.id && String(i.revision) === u.revision);
      if (!item) throw hidden();
      const topic = this.db
        .prepare<[string], Topic>('SELECT * FROM memory_review_topics WHERE item_id=?')
        .get(item.id);
      const view = topic && this.current(topic);
      const sentences =
        topic &&
        view &&
        this.db
          .prepare('SELECT 1 FROM memory_review_uses WHERE ref=? AND view_id=?')
          .get(ref, view.id)
          ? this.readView(view, topic, turn)
          : [];
      supplied.push({ ...u, sources: this.support(item, topic), sentences });
    }
    const phase = (name: string) =>
      supplied.filter((s) =>
        this.db
          .prepare(
            'SELECT 1 FROM memory_review_attribution WHERE ref=? AND phase=? AND item_id=? AND revision=?',
          )
          .get(ref, name, s.id, s.revision),
      );
    return { supplied, applied: phase('applied'), cited: phase('cited') };
  }
}
