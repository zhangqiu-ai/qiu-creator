import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { configuredModel } from '../../../services/mac-server/src/memory/local-worker.ts';
import {
  cosine,
  extractClaims,
  interpret,
  judge,
  type SemanticModel,
} from '../../../services/mac-server/src/memory/semantic.ts';
import type { CreateAdapter, Ref, Source } from './adapter.ts';

function fingerprint(url: URL | string) {
  return createHash('sha256').update(readFileSync(url)).digest('hex');
}
function reference({ id, revision, scope }: Ref) {
  return { id, revision, scope };
}
const event_at = '2026-01-10T00:00:00Z';
export function components(model: SemanticModel) {
  let signature = '';
  let indexed: { source: Source; vector: number[] }[] = [];
  async function index(sources: Source[], scope: string) {
    const visible = sources.filter((s) => s.scope === scope);
    const key = JSON.stringify(visible);
    if (key !== signature) {
      const vectors = await model.embed(visible.map((s) => s.text));
      indexed = visible.map((source, i) => {
        const vector = vectors[i];
        if (!vector) throw new Error('索引不完整');
        return { source, vector };
      });
      signature = key;
    }
  }
  function nearest(vector: number[]) {
    return indexed
      .map((row) => ({ source: row.source, score: cosine(row.vector, vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((r) => r.source);
  }
  return {
    versions: {
      engine:
        'semantic.ts/' +
        fingerprint(
          new URL('../../../services/mac-server/src/memory/semantic.ts', import.meta.url),
        ),
      model: model.version,
      prompt: fingerprint(new URL('./local.ts', import.meta.url)),
      index: 'exact-cosine-12',
      tokenizer: fingerprint(new URL('../runtime/runtime.lock.json', import.meta.url)),
      mode: 'offline',
    },
    async extract(input) {
      if (input.actor !== 'author') return { claims: [] };
      const rows = await extractClaims(model, {
        ref: input.id,
        channel: 'bot',
        text: input.text,
        event_at,
        memory_mode: input.mode,
        project_id: input.scope === 'personal' ? undefined : input.scope,
        session_id: input.session,
      });
      return {
        claims: rows.map((c) => ({
          source: reference(input),
          subject: c.subject,
          attribute: c.predicate,
          value: c.value,
          platform: c.platform,
          polarity: c.stance === 'denied' ? ('negative' as const) : ('positive' as const),
          duration: c.disposition === 'turn_only' ? ('turn' as const) : ('ongoing' as const),
          scope: c.scope === 'project' && input.scope !== 'personal' ? input.scope : c.scope,
        })),
      };
    },
    async vectors({ questions, sources, scope }) {
      await index(sources, scope);
      return (await model.embed(questions)).map((q) => nearest(q).map(reference));
    },
    async retrieve({ question, sources, scope }) {
      const plan = await interpret(model, {
        ref: 'request',
        text: question,
        channel: 'bot',
        project_id: scope,
        event_at,
      });
      if (plan.memory === 'clarify') return { ranked: [], decision: 'ambiguous' };
      if (plan.deny.includes('memory') || !['lookup', 'apply'].includes(plan.memory))
        return { ranked: [], decision: 'no_evidence' };
      const q = [question, plan.query, plan.attribute, plan.platform].filter(Boolean).join('\n');
      await index(sources, scope);
      const [vector] = await model.embed([q]);
      if (!vector) throw new Error('缺少查詢向量');
      const candidates = nearest(vector);
      // Match MemoryPipeline.search for equal-priority, explicit project facts.
      const verdict = await judge(
        model,
        q,
        candidates.map((s) =>
          JSON.stringify({
            content: s.text,
            scope: 'project',
            from: event_at,
            until: null,
            evidence: [s.text],
          }),
        ),
      );
      if (verdict.some((d) => d.relation === 'contradicts'))
        return { ranked: [], decision: 'conflict' };
      const ranked = verdict
        .filter((d) => d.relation === 'supports' && d.score >= 0.75)
        .sort((a, b) => b.score - a.score)
        .map((d) => {
          const item = candidates[d.index];
          if (!item) throw new Error('無效的判定索引');
          return reference(item);
        });
      return { ranked, decision: ranked.length ? 'supported' : 'no_evidence' };
    },
    close() {
      model.close?.();
    },
  } satisfies import('./adapter.ts').EvalAdapter;
}
export const createAdapter: CreateAdapter = ({ home }) => {
  if (!home || home !== process.env.CREATORHUB_HOME) throw new Error('缺少隔離目錄');
  const model = configuredModel();
  if (!model) throw new Error('缺少本機模型設定');
  const adapter = components(model);
  adapter.versions.model += '/' + fingerprint(process.env.CREATORHUB_MEMORY_WORKER ?? '');
  return adapter;
};
