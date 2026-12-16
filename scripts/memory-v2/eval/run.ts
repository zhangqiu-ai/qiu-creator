import { cpus, loadavg, platform, arch } from 'node:os';
import { sealed } from './seal.ts';
import {
  budget,
  extraction,
  perfQuestions,
  pool,
  queries,
  reviews,
  scale,
  scope,
  shuffle,
  summaries,
  updates,
} from './corpus.ts';
import type {
  Answer,
  Audit,
  Benchmark,
  EvalAdapter,
  Extraction,
  Ranking,
  Ref,
  Review,
} from './adapter.ts';

type Samples = Awaited<ReturnType<Benchmark['sample']>>;
type Stats = Awaited<ReturnType<Benchmark['finish']>>;
export interface Run {
  seal: string;
  start: string;
  device: string;
  load: number;
  versions: EvalAdapter['versions'] | null;
  durations: Record<string, number>;
  errors: { task: string; type: string }[];
  vectors: Record<number, Ref[]>;
  extraction: Record<number, Extraction>;
  retrieval: Record<number, Ranking>;
  details: Record<number, Answer>;
  summary: Record<number, Answer>;
  updates: Record<number, Audit>;
  reviews: Record<number, Review>;
  perf: Record<number, { samples: Samples[]; stats: Stats; load: number; elapsedMs: number }>;
  elapsedMs: number;
  timedOut: boolean;
}
export function empty(): Run {
  return {
    seal: sealed,
    start: new Date().toISOString(),
    device: [platform(), arch(), cpus()[0]?.model].join(' '),
    load: loadavg()[0] ?? Infinity,
    versions: null,
    errors: [],
    durations: {},
    vectors: {},
    extraction: {},
    retrieval: {},
    details: {},
    summary: {},
    updates: {},
    reviews: {},
    perf: {},
    elapsedMs: 0,
    timedOut: false,
  };
}
export async function benchmark(engine: Benchmark) {
  const samples: Samples[] = [];
  try {
    for (const q of perfQuestions.slice(0, 5)) await engine.sample(q);
    for (const q of perfQuestions) samples.push(await engine.sample(q));
  } finally {
    if (samples.length !== perfQuestions.length) await engine.finish();
  }
  return { samples, stats: await engine.finish() };
}
export const single = queries.flatMap((q, i) => (q.kind === 'multi' ? [] : [i]));
export async function run(
  adapter: EvalAdapter,
  output: Run,
  limitMs = 600000,
  checkpoint: () => void = () => {},
) {
  const start = performance.now();
  output.versions = structuredClone(adapter.versions);
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      output.timedOut = true;
      resolve();
    }, limitMs);
  });
  async function task<T>(label: string, work: () => T | Promise<T>, save: (v: T) => void) {
    if (output.timedOut) return;
    const begin = performance.now();
    try {
      const result = await Promise.race([
        Promise.resolve(work()).then((value) => ({ value })),
        deadline,
      ]);
      if (result && performance.now() - start < limitMs) save(structuredClone(result.value));
      else output.timedOut = true;
    } catch (error) {
      output.errors.push({ task: label, type: error instanceof Error ? error.name : 'unknown' });
    }
    output.durations[label] = performance.now() - begin;
    output.elapsedMs = performance.now() - start;
    if (output.elapsedMs >= limitMs) output.timedOut = true;
    checkpoint();
  }
  try {
    const vectors = adapter.vectors?.bind(adapter);
    const retrieve = adapter.retrieve?.bind(adapter);
    const extract = adapter.extract?.bind(adapter);
    const query = adapter.query?.bind(adapter);
    const organize = adapter.organize?.bind(adapter);
    const update = adapter.update?.bind(adapter);
    const bench = adapter.benchmark?.bind(adapter);
    if (vectors)
      await task(
        'vectors',
        () =>
          vectors({
            questions: [...perfQuestions],
            sources: structuredClone(pool),
            scope,
          }),
        (rows) => {
          if (rows.length !== single.length) throw new Error('缺少向量結果');
          single.forEach((id, index) => {
            const row = rows[index];
            if (row) output.vectors[id] = row;
          });
        },
      );
    // Interleave independent workloads so a deadline cannot hide either lane.
    const batchSize = 6;
    for (const [j, id] of single.entries()) {
      if (output.timedOut) break;
      for (let i = j * batchSize; i < (j + 1) * batchSize; i++) {
        const e = extraction[i];
        if (extract && e)
          await task(
            'E' + String(i),
            () => extract(structuredClone(e.input)),
            (v) => {
              output.extraction[i] = v;
            },
          );
      }
      const q = queries[id];
      if (retrieve && q)
        await task(
          'R' + String(id),
          () => retrieve({ question: q.question, scope, sources: structuredClone(pool) }),
          (v) => {
            output.retrieval[id] = v;
          },
        );
    }
    if (update)
      for (const [i, t] of updates.entries())
        await task(
          'U' + String(i),
          () => update(structuredClone(t.input)),
          (v) => {
            output.updates[i] = v;
          },
        );
    if (organize)
      for (const [i, t] of reviews.entries())
        await task(
          'B' + String(i),
          () => organize(structuredClone(t.input)),
          (v) => {
            output.reviews[i] = v;
          },
        );
    if (query)
      for (const [i, t] of queries.entries()) {
        for (const on of shuffle([true, false], 'pair' + String(i))) {
          const arm = on ? 'summary' : 'details';
          await task(
            arm + String(i),
            () =>
              query(
                structuredClone({
                  question: t.question,
                  scope,
                  sources: pool,
                  budget,
                  summariesEnabled: on,
                  summaries: on ? summaries : [],
                }),
              ),
            (v) => {
              output[arm][i] = v;
            },
          );
        }
      }
    if (bench)
      for (const size of [1000, 10000] as const) {
        const load = loadavg()[0] ?? Infinity;
        const begin = performance.now();
        await task(
          'P' + String(size),
          async () => benchmark(await bench({ scope, sources: scale(size) })),
          (v) => {
            output.perf[size] = { ...v, load, elapsedMs: performance.now() - begin };
          },
        );
      }
  } finally {
    clearTimeout(timer);
    await adapter.close?.();
    output.elapsedMs = performance.now() - start;
  }
  return output;
}
