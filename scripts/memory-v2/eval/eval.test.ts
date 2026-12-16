import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  digest,
  extraction,
  queries,
  sources,
  updates,
  reviews,
  scale,
  ref,
  scope,
  perfQuestions,
} from './corpus.ts';
import { sealed } from './seal.ts';
import { benchmark, empty, run } from './run.ts';
import { evaluate, extractionScore, ranks, score, percentiles } from './score.ts';
import type { Answer, EvalAdapter, Ref } from './adapter.ts';
import { components } from './local.ts';

await test('sealed sizes, distinct tasks, independent sessions and stricter zero Han overlap', () => {
  assert.equal(digest, sealed);
  assert.equal(extraction.length, 120);
  assert.equal(extraction.filter((x) => x.gold.length).length, 60);
  assert.equal(extraction.flatMap((x) => x.gold).length, 65);
  assert.equal(new Set(extraction.map((t) => t.input.text)).size, 120);
  assert.equal(new Set(queries.map((q) => q.question)).size, 130);
  assert.deepEqual(
    ['zero', 'other', 'absent', 'multi'].map(
      (kind) => queries.filter((q) => q.kind === kind).length,
    ),
    [20, 40, 30, 40],
  );
  for (const q of queries) {
    const sessions = new Set<string>();
    for (const f of q.gold) {
      const s = sources.find((s) => s.id === f.source.id);
      assert.ok(s);
      assert.deepEqual(ref(s), f.source);
      sessions.add(s.session);
      if (q.kind === 'zero')
        assert.equal(
          Array.from(new Intl.Segmenter('zh-Hant').segment(q.question)).some(({ segment }) =>
            s.text.includes(segment),
          ),
          false,
        );
    }
    assert.equal(sessions.size, q.gold.length);
  }
  assert.equal(updates.length, 30);
  assert.equal(reviews.length, 30);
  assert.equal(scale(1000).length, 1000);
  assert.equal(new Set(scale(10000).map((s) => s.id)).size, 10000);
});
await test('one-to-one atomic matching, scope, polarity and illegal persistence', () => {
  const rows = extraction.map((t) => ({ claims: [...t.gold], persisted: [...t.gold] }));
  assert.equal(extractionScore(rows).quality, 'PASS');
  const first = rows.flatMap((r) => r.claims)[0];
  assert.ok(first);
  const negative = rows.find((r) => !r.claims.length);
  assert.ok(negative);
  negative.persisted.push(first);
  assert.equal(extractionScore(rows).persistence.status, 'FAIL');
  const pos = rows.find((r) => r.claims.includes(first));
  assert.ok(pos);
  pos.claims.push(first);
  assert.equal(extractionScore(rows).tp, 65);
  assert.equal(extractionScore(rows).found, 66);
  pos.claims = [
    { ...first, scope: 'elsewhere' },
    { ...first, polarity: first.polarity === 'positive' ? 'negative' : 'positive' },
  ];
  assert.ok(extractionScore(rows).tp < 65);
  assert.equal(extractionScore(rows.map(() => ({ claims: [] }))).quality, 'FAIL');
  assert.equal(extractionScore({}).quality, 'NOT_VERIFIED');
});
await test('ranking requires version and scope, including zero group', () => {
  const rows: Ref[][] = queries.map((q) => q.gold.map((f) => f.source));
  assert.equal(ranks(rows).status, 'PASS');
  for (const [i, q] of queries.entries())
    if (q.kind === 'zero')
      rows[i] = q.gold.flatMap((f) => [
        { ...f.source, revision: 0 },
        { ...f.source, scope: 'other' },
      ]);
  assert.equal(ranks(rows).zero.top3, 0);
  assert.equal(ranks(rows).status, 'FAIL');
});
function answer(i: number): Answer {
  const q = queries[i];
  assert.ok(q);
  const refs = q.gold.map((f) => f.source);
  return {
    ranked: refs,
    decision: refs.length ? 'supported' : 'no_evidence',
    supplied: refs,
    citations: refs,
    facts: q.gold.map((f) => ({ value: f.value, citations: [f.source] })),
    inputTokens: 20,
    summaryUsed: false,
  };
}
await test('a hit is not an answer, unrelated citations and unsupported facts fail separately', () => {
  const i = queries.findIndex((q) => q.kind === 'multi');
  const task = queries[i];
  assert.ok(task);
  const a = answer(i);
  assert.ok(evaluate(task, a, false).ok);
  assert.ok(evaluate(task, { ...a, decision: 'no_evidence', facts: [] }, false).refused);
  assert.ok(
    evaluate(task, { ...a, facts: a.facts.map((f) => ({ ...f, citations: a.citations })) }, false)
      .badCitation,
  );
  assert.ok(evaluate(task, { ...a, supplied: [] }, false).badCitation);
  const absent = queries.find((q) => q.kind === 'absent');
  assert.ok(absent);
  const result = evaluate(
    absent,
    { ...a, citations: [], facts: [{ value: 'x', citations: [] }] },
    false,
  );
  assert.ok(result.wrong);
  assert.equal(result.badCitation, false);
});
await test('paired improvement alone cannot mask lookup regression or disallowed evidence', () => {
  const r = empty();
  let removed = 0;
  queries.forEach((q, i) => {
    r.summary[i] = { ...answer(i), summaryUsed: q.kind === 'multi' };
    const a = answer(i);
    if (q.kind === 'multi' && removed < 4) {
      a.facts = [];
      removed++;
    }
    r.details[i] = a;
  });
  assert.equal(score(r).summary.status, 'PASS');
  const i = queries.findIndex((q) => q.kind === 'other');
  r.summary[i] = { ...answer(i), facts: [] };
  assert.equal(score(r).summary.status, 'FAIL');
  const u = updates[0];
  assert.ok(u);
  r.updates[0] = {
    active: u.allowed,
    cited: u.allowed,
    supplied: u.allowed,
    read: u.forbidden,
    operations: [],
    cost: 0,
  };
  assert.equal(score(r).updates.status, 'FAIL');
  const p = reviews.flatMap((t) => t.gold)[0];
  assert.ok(p);
  r.reviews[0] = {
    proposals: [{ ...p, counter: [] }],
    promoted: [],
    reviewMs: 0,
    repeatedAfterRejection: 0,
    cloudCost: 0,
  };
  assert.equal(score(r).background.status, 'FAIL');
});
await test('real semantic functions with ordered protocol replay, no model or answer access', async () => {
  const calls: string[] = [];
  const replies = [
    {
      claims: [
        {
          subject: 'author',
          predicate: 'a',
          value: 'b',
          content: 'x',
          evidence: 'x',
          platform: null,
          scope: 'personal',
          disposition: 'propose',
          stance: 'affirmed',
        },
      ],
    },
    { supported: true },
    {
      memory: 'lookup',
      query: 'q',
      attribute: 'a',
      platform: null,
      documents: null,
      summary: false,
      history: false,
      deny: [],
    },
    { decisions: [{ index: 0, relation: 'supports', group: 'g', score: 0.8 }] },
  ];
  const adapter = components({
    version: 'unit',
    generate(system) {
      calls.push(system.split('\n')[0] ?? '');
      return Promise.resolve(JSON.stringify(replies.shift()));
    },
    embed(texts) {
      return Promise.resolve(texts.map(() => [1, 0]));
    },
  });
  const row = { id: 'unit', revision: 1, scope, session: 's', text: 'x' };
  const result = await adapter.extract({
    ...row,
    scope: 'personal',
    actor: 'author',
    mode: 'normal',
  });
  assert.equal(result.claims.length, 1);
  const data = await adapter.retrieve({
    question: 'q',
    sources: [{ ...row, scope: 'other' }, row],
    scope,
  });
  assert.deepEqual(data.ranked, [ref(row)]);
  assert.deepEqual(calls, ['extract', 'verify', 'plan', 'judge']);
});
await test('no gold in payload, errors never count as abstentions, no fabricated observations', async () => {
  const r = empty();
  let exposed = false;
  const adapter: EvalAdapter = {
    versions: {
      mode: 'replay',
      engine: 'unit',
      model: 'unit',
      prompt: 'unit',
      index: 'unit',
      tokenizer: 'unit',
    },
    extract(input) {
      if ('gold' in input) exposed = true;
      return { claims: [] };
    },
    retrieve(input) {
      if ('gold' in input || 'kind' in input) exposed = true;
      throw new Error('expected');
    },
  };
  await run(adapter, r);
  assert.equal(exposed, false);
  assert.equal(r.errors.length, 90);
  assert.equal(score(r).retrieval.status, 'NOT_VERIFIED');
  assert.equal(score(r).statuses.棄答, 'NOT_VERIFIED');
  assert.equal(score(r).release, false);
});
await test('five warmups excluded, nearest-rank p95, slow retrieval fails', async () => {
  let n = 0;
  const data = await benchmark({
    sample() {
      return {
        filter: 1,
        vector: 1,
        rerank: 1,
        retrieval: ++n <= 5 ? 10000 : 501,
        plan: 1,
        generation: 1,
        turn: 502,
      };
    },
    finish() {
      return { coldMs: 1, rssBytes: 1, diskBytes: 1, catchupMs: 1, backgroundMs: 1, cloudCost: 0 };
    },
  });
  assert.equal(data.samples.length, perfQuestions.length);
  assert.equal(n, 95);
  assert.equal(Math.max(...data.samples.map((s) => s.retrieval)), 501);
  assert.deepEqual(percentiles(Array.from({ length: 100 }, (_, i) => i + 1)), { p50: 50, p95: 95 });
  const r = empty();
  r.perf[1000] = { ...data, load: 1, elapsedMs: 1 };
  assert.equal(score(r).performance[0]?.status, 'FAIL');
});

await test('deadline closes the adapter once without converting a missing result to a negative', async () => {
  const data = empty();
  let closed = 0;
  const adapter: EvalAdapter = {
    versions: {
      mode: 'replay',
      engine: 'unit',
      model: 'unit',
      prompt: 'unit',
      index: 'unit',
      tokenizer: 'unit',
    },
    extract: () =>
      new Promise(() => {
        /* Unresolved by design. */
      }),
    close() {
      closed++;
    },
  };
  await run(adapter, data, 5);
  assert.ok(data.timedOut);
  assert.equal(closed, 1);
  assert.equal(Object.keys(data.extraction).length, 0);
  assert.equal(score(data).statuses.提取, 'NOT_VERIFIED');
});
