import type { SemanticModel, QueryPlan, Claim, DocumentQuery } from '../src/memory/semantic.js';
export function documents(
  literal: string | null,
  kind: 'work' | 'asset' | 'both' = 'work',
  range?: { from: string; to: string },
): DocumentQuery {
  return {
    works: kind !== 'asset',
    assets: kind !== 'work',
    query: '',
    literal,
    from: range?.from ?? null,
    to: range?.to ?? null,
  };
}
export function plan(overrides: Partial<QueryPlan> = {}): QueryPlan {
  return {
    memory: 'lookup',
    attribute: '',
    platform: null,
    documents: null,
    summary: false,
    history: true,
    query: '',
    deny: [],
    ...overrides,
  };
}
// A deterministic transport double. The test controls the plan by sequence, never by prompt text.
export class ScriptedMemory implements SemanticModel {
  readonly version = 'synthetic-v2';
  readonly requests: string[] = [];
  readonly plans: QueryPlan[] = [];
  readonly claims: Claim[][] = [];
  readonly verdicts: unknown[] = [];
  readonly outputs: unknown[] = [];
  embed(texts: string[]) {
    return Promise.resolve(texts.map(() => [1, 0]));
  }
  async generate(system: string, prompt: string) {
    await Promise.resolve();
    const phase = system.split('\n')[0] ?? '';
    this.requests.push(phase);
    switch (phase) {
      case 'plan':
        return JSON.stringify(this.plans.shift() ?? plan());
      case 'extract':
        return JSON.stringify({ claims: this.claims.shift() ?? [] });
      case 'attribute':
        return JSON.stringify({ applied: [], cited: [] });
      case 'verify':
        return JSON.stringify({ supported: true });
      case 'judge': {
        const rows = JSON.parse(prompt) as { candidates: { index: number }[] };
        return JSON.stringify(
          this.verdicts.shift() ?? {
            decisions: rows.candidates.map(({ index }) => ({
              index,
              relation: 'supports',
              group: String(index),
              score: 1,
            })),
          },
        );
      }
      default:
        if (this.outputs.length) return JSON.stringify(this.outputs.shift());
        throw new Error('Unexpected semantic step ' + phase);
    }
  }
}
