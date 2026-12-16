import type { MemoryItem, MemoryScope, MemoryUse } from '@qiu-creator/contracts';
import type { Db } from '../db/database.js';
import type { MemoryService, Turn } from './service.js';
import { z } from 'zod';
import { MemoryReviews, OrganizerResultSchema } from './reviews.js';
import {
  infer,
  cosine,
  extractClaims,
  interpret,
  judge,
  type Claim,
  type QueryPlan,
  type SemanticModel,
} from './semantic.js';

type Decision = 'supported' | 'no_evidence' | 'conflict' | 'unavailable' | 'ambiguous';
type Recall = { decision: Decision; items: MemoryItem[] };
type Context = { plan: QueryPlan | null; notes: string[]; used: MemoryUse[]; decision: Decision };
const empty = (decision: Decision): Recall => ({ decision, items: [] });
function citation(i: MemoryItem): MemoryUse {
  return { kind: 'memory', id: i.id, revision: String(i.revision), title: i.content.slice(0, 64) };
}
function priority(i: MemoryItem) {
  return (
    (i.basis === 'inferred' ? 0 : 10) + { session: 4, work: 3, project: 2, personal: 1 }[i.scope]
  );
}
export class MemoryPipeline {
  readonly reviews: MemoryReviews;
  model?: SemanticModel;
  private stopped = false;
  private busy = false;
  constructor(
    private readonly db: Db,
    private readonly memory: MemoryService,
  ) {
    this.reviews = new MemoryReviews(db, memory);
  }
  start() {
    this.stopped = false;
  }
  close() {
    this.stopped = true;
    this.model?.close?.();
  }
  wake() {
    if (!this.model || this.stopped || this.busy) return;
    this.busy = true;
    queueMicrotask(() => {
      void this.drain()
        .catch(() => undefined)
        .finally(() => {
          this.busy = false;
        });
    });
  }
  private closing() {
    return this.stopped || !this.db.open;
  }
  private async drain() {
    const model = this.model;
    if (!model) return;
    for (let i = 0; i < 16 && !this.closing(); i++) {
      const settings = this.reviews.settings();
      if (!settings.semantic || settings.paused || !settings.project_id) return;
      const turn = this.memory.nextExtraction();
      if (!turn) {
        const job = this.reviews.nextTopic();
        if (!job) return;
        try {
          const output = await infer(
            model,
            'organize',
            '根據有效條目和全部支持及反面原句提出簡短的公眾號寫作摘要。保留例外、時效及平台。若證據不足、矛盾未解或沒有實質差異，operation 選 no_change，sentences 留空。只做建議。',
            job.input,
            OrganizerResultSchema,
            900,
          );
          for (const sentence of output.sentences) {
            const verdict = await infer(
              model,
              'verify',
              '核對摘要句每個斷言。必須由原句支持且不遺漏例外、反面證據或期限。',
              { ...job.input, sentence },
              z.strictObject({ supported: z.boolean() }),
              64,
            );
            if (!verdict.supported) throw new Error('Unsupported summary');
          }
          if (!this.stopped) this.reviews.finishTopic(job, output, model.version);
        } catch {
          if (!this.stopped) this.reviews.failTopic(job);
        }
        return;
      }
      try {
        if (turn.project_id === settings.project_id && turn.channel !== 'result') {
          const claims = await extractClaims(model, turn, true);
          if (this.stopped) return;
          this.db.transaction(() => {
            const now = this.reviews.settings();
            if (settings.revision !== now.revision) throw new Error('Policy changed');
            for (const claim of claims) {
              if (
                (claim.platform === null || claim.platform === 'wechat_mp') &&
                claim.scope === 'project'
              )
                this.reviews.propose(turn, claim);
            }
            this.memory.finishExtraction(turn.ref, true);
          })();
        } else this.memory.finishExtraction(turn.ref, true);
      } catch {
        if (!this.stopped) this.memory.finishExtraction(turn.ref, false);
        return;
      }
    }
  }
  private async candidates(
    t: Turn,
    model: SemanticModel,
    items: MemoryItem[],
    q: string,
    attribute: string,
    claims: Map<string, Claim>,
  ) {
    const embedding = model.embed([q]);
    const related = items
      .filter((item) => attribute && claims.get(item.id)?.predicate === attribute)
      .sort((a, b) => priority(b) - priority(a));
    const query = (await embedding)[0];
    if (!query) throw new Error('No query vector');
    const read = this.db.prepare<[string, number, string], { vector: string }>(
      'SELECT vector FROM memory_vectors WHERE item_id=? AND revision=? AND model=?',
    );
    const write = this.db.prepare(
      "INSERT OR REPLACE INTO memory_vectors(item_id,revision,model,vector) SELECT id,revision,?,? FROM memory_items WHERE id=? AND revision=? AND status='active'",
    );
    const ranked: Array<{ item: MemoryItem; score: number }> = [];
    const missing: MemoryItem[] = [];
    for (const item of items) {
      const row = read.get(item.id, item.revision, model.version);
      if (row) ranked.push({ item, score: cosine(query, JSON.parse(row.vector) as number[]) });
      else missing.push(item);
    }
    for (let i = 0; i < missing.length; i += 32) {
      const batch = missing.slice(i, i + 32);
      const vectors = await model.embed(batch.map((item) => item.content));
      if (vectors.length !== batch.length || this.stopped)
        throw new Error('Incomplete memory index');
      this.db.transaction(() => {
        for (const [index, item] of batch.entries()) {
          const vector = vectors[index];
          if (!vector) throw new Error('Missing vector');
          ranked.push({ item, score: cosine(query, vector) });
          write.run(model.version, JSON.stringify(vector), item.id, item.revision);
        }
      })();
    }
    const fused = new Map<string, number>();
    for (const lane of [ranked.sort((a, b) => b.score - a.score).map((x) => x.item), related]) {
      lane
        .slice(0, 24)
        .forEach((item, index) => fused.set(item.id, (fused.get(item.id) ?? 0) + 1 / (61 + index)));
    }
    const visible = new Map(this.memory.eligible(t).map((row) => [row.id, row.revision]));
    const live = items.filter((item) => visible.get(item.id) === item.revision);
    const top = live
      .filter((item) => fused.has(item.id))
      .sort((a, b) => (fused.get(b.id) ?? 0) - (fused.get(a.id) ?? 0))
      .slice(0, 12);
    const keys = new Set(top.map((item) => claims.get(item.id)?.predicate).filter(Boolean));
    const extra = live.filter(
      (item) => !top.includes(item) && keys.has(claims.get(item.id)?.predicate),
    );
    if (top.length + extra.length > 24) throw new Error('Too many competing claims');
    return [...top, ...extra];
  }
  async search(t: Turn, plan: QueryPlan, scope?: MemoryScope): Promise<Recall> {
    if (plan.deny.includes('memory') || t.memory_mode === 'off' || plan.memory === 'none')
      return empty('no_evidence');
    if (plan.memory === 'clarify') return empty('ambiguous');
    const visible = this.memory.eligible(t).filter((item) => !scope || item.scope === scope);
    const claims = new Map<string, Claim>();
    for (const row of this.db
      .prepare<[string], { item_id: string; claim: string }>(
        `SELECT t.item_id,t.claim FROM memory_review_topics t JOIN memory_items i ON i.id=t.item_id AND t.item_revision=i.revision
        WHERE t.claim IS NOT NULL AND t.item_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(visible.map((item) => item.id))))
      claims.set(row.item_id, JSON.parse(row.claim) as Claim);
    const items = visible.filter((item) => {
      const claim = claims.get(item.id);
      return !claim?.platform || claim.platform === plan.platform;
    });
    if (!items.length) return empty('no_evidence');
    if (plan.memory === 'list') return { decision: 'supported', items };
    const model = this.model;
    if (!model) return empty('unavailable');
    try {
      const question = [t.text, plan.query, plan.attribute, plan.platform]
        .filter(Boolean)
        .join('\n');
      const candidates = await this.candidates(t, model, items, question, plan.attribute, claims);
      if (!candidates.length) return empty('no_evidence');
      const decisions = await judge(
        model,
        question,
        candidates.map((item) =>
          JSON.stringify({
            content: item.content,
            scope: item.scope,
            from: item.valid_from,
            until: item.valid_until,
            evidence: item.sources.slice(0, 2).map((s) => s.text.slice(0, 400)),
          }),
        ),
      );
      const live = new Map(this.memory.eligible(t).map((item) => [item.id, item.revision]));
      const groups = new Map<
        string,
        Array<{ item: MemoryItem; score: number; against: boolean }>
      >();
      for (const d of decisions) {
        if (d.relation !== 'supports' && d.relation !== 'contradicts') continue;
        const item = candidates[d.index];
        if (!item || live.get(item.id) !== item.revision) return empty('unavailable');
        const group = groups.get(d.group) ?? [];
        group.push({ item, score: d.score, against: d.relation === 'contradicts' });
        groups.set(d.group, group);
      }
      const selected: Array<{ item: MemoryItem; score: number }> = [];
      for (const g of groups.values()) {
        const max = Math.max(...g.map((x) => priority(x.item)));
        const top = g.filter((x) => priority(x.item) === max);
        if (top.some((x) => x.against)) return empty('conflict');
        selected.push(...top.filter((x) => x.score >= 0.75));
      }
      return selected.length
        ? {
            decision: 'supported',
            items: selected.sort((a, b) => b.score - a.score).map((x) => x.item),
          }
        : empty('no_evidence');
    } catch {
      return empty('unavailable');
    }
  }
  async attribute(ref: string, answer: string) {
    if (!this.model || this.stopped || !answer.trim()) return;
    const supplied = this.memory.used(ref).filter((item) => item.kind === 'memory');
    if (!supplied.length) return;
    try {
      const ids = z.array(z.string()).max(5);
      const attribution = await infer(
        this.model,
        'attribute',
        '核對答案實際使用的依據。applied 僅列確實套用了內容的記憶 ID，cited 僅列答案明示引述的記憶 ID。無法證明時留空。',
        { answer: answer.slice(0, 5000), supplied },
        z.strictObject({ applied: ids, cited: ids }),
        400,
      );
      if (this.closing() || !this.memory.canReuse(ref)) return;
      for (const phase of ['applied', 'cited'] as const)
        this.reviews.recordUse(
          ref,
          phase,
          supplied.filter((item) => attribution[phase].includes(item.id)),
        );
    } catch {
      // Unverified use stays in the supplied category.
    }
  }
  async context(t: Turn, prepared?: QueryPlan | null): Promise<Context> {
    this.memory.assertContext(t);
    const result: Context = { plan: null, notes: [], used: [], decision: 'unavailable' };
    if (!this.model || this.stopped) return result;
    try {
      const plan = prepared === undefined ? await interpret(this.model, t) : prepared;
      if (!plan) return result;
      result.plan = plan;
      if (plan.memory === 'list' || plan.memory === 'forget' || plan.memory === 'correct') {
        result.decision = 'no_evidence';
        return result;
      }
      const recall = await this.search(t, plan);
      result.decision = recall.decision;
      let budget = 1200;
      for (const item of recall.items) {
        const note = JSON.stringify({
          ref: item.id,
          revision: item.revision,
          scope: item.scope,
          basis: item.basis,
          content: item.content,
        });
        if (note.length > budget || result.used.length >= 5) continue;
        result.used.push(citation(item));
        result.notes.push(note);
        budget -= note.length;
      }
      if (plan.summary && plan.platform === 'wechat_mp' && result.used.length) {
        const summary = this.reviews.summaries(t, result.used, budget)[0];
        if (summary && summary.length <= budget) result.notes.push(summary);
      }
      if (result.decision === 'conflict' || result.decision === 'ambiguous')
        result.notes.push('有互斥或不確定的條件，勿套用偏好。若影響本次工作請詢問作者。');
      return result;
    } catch {
      return { plan: null, notes: [], used: [], decision: 'unavailable' };
    }
  }
}
