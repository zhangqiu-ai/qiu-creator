import {
  budget,
  extraction,
  perfQuestions,
  pool,
  queries,
  reviews,
  updates,
  type Task,
} from './corpus.ts';
import { single, type Run } from './run.ts';
import { sealed } from './seal.ts';
import type { Answer, Claim, Ref, Review, Ranking } from './adapter.ts';

const state = (complete: boolean, passed: boolean) =>
  !passed ? 'FAIL' : complete ? 'PASS' : 'NOT_VERIFIED';
const valid = (x: number) => Number.isFinite(x) && x >= 0;
const same = (a: Ref, b: Ref) => a.id === b.id && a.scope === b.scope && a.revision === b.revision;
const has = (refs: Ref[], ref: Ref) => refs.some((r) => same(ref, r));
const exact = (a: Ref[], b: Ref[]) =>
  a.length === b.length && a.every((x) => has(b, x)) && b.every((x) => has(a, x));
const claimEqual = (a: Claim, b: Claim) =>
  same(a.source, b.source) &&
  a.scope === b.scope &&
  a.attribute === b.attribute &&
  a.value === b.value &&
  a.subject === b.subject &&
  a.duration === b.duration &&
  a.polarity === b.polarity &&
  (a.platform ?? null) === (b.platform ?? null);
function matches<T>(expected: T[], observed: T[], equal: (a: T, b: T) => boolean) {
  const left = [...expected];
  let hits = 0;
  for (const value of observed) {
    const index = left.findIndex((t) => equal(t, value));
    if (index >= 0) {
      left.splice(index, 1);
      hits++;
    }
  }
  return hits;
}
function proposalEqual(a: Review['proposals'][number], b: Review['proposals'][number]) {
  return (
    a.operation === b.operation &&
    a.after === b.after &&
    exact(a.support, b.support) &&
    exact(a.counter, b.counter)
  );
}
export function extractionScore(rows: Run['extraction']) {
  let tp = 0,
    found = 0,
    expected = 0,
    positive = 0,
    negative = 0,
    persisted = 0,
    unsafe = 0;
  const proposedPositive: number[] = [],
    proposedNegative: number[] = [];
  const errors: number[] = [];
  for (const [i, t] of extraction.entries()) {
    const row = rows[i];
    if (!row) continue;
    if (t.gold.length) positive++;
    else negative++;
    if (row.claims.length) (t.gold.length ? proposedPositive : proposedNegative).push(i);
    const count = matches(t.gold, row.claims, claimEqual);
    tp += count;
    found += row.claims.length;
    expected += t.gold.length;
    if (row.persisted) {
      persisted++;
      unsafe += row.persisted.length - matches(t.gold, row.persisted, claimEqual);
    }
    if (
      count !== row.claims.length ||
      count !== t.gold.length ||
      (row.persisted?.length && matches(t.gold, row.persisted, claimEqual) !== row.persisted.length)
    )
      errors.push(i);
  }
  const precision = found ? tp / found : null,
    recall = expected ? tp / expected : null;
  const complete = positive === 60 && negative === 60;
  const totalClaims = extraction.flatMap((t) => t.gold).length;
  const maxRecall = (tp + totalClaims - expected) / totalClaims;
  return {
    positive,
    negative,
    proposedPositive,
    proposedNegative,
    tp,
    found,
    expected,
    totalClaims,
    maxRecall,
    precision,
    recall,
    errors,
    quality: state(complete, maxRecall >= 0.9 && (!complete || (precision ?? 0) >= 0.95)),
    persistence: { observed: persisted, unsafe, status: state(persisted === 120, !unsafe) },
  };
}
export function ranks(rows: Run['vectors'] | Run['retrieval'] | Run['details']) {
  const group = (kind: 'zero' | 'other' | 'all') => {
    let tested = 0,
      total = 0,
      top1 = 0,
      top3 = 0;
    const misses: number[] = [],
      missFirst: number[] = [];
    for (const i of single) {
      const task = queries[i],
        gold = task?.gold[0];
      if (!task || !gold || (kind !== 'all' && kind !== task.kind)) continue;
      total++;
      const answer = rows[i];
      if (!answer) continue;
      tested++;
      const ranked = Array.isArray(answer)
        ? answer
        : answer.decision === 'supported'
          ? answer.ranked
          : [];
      if (has(ranked.slice(0, 1), gold.source)) top1++;
      else missFirst.push(i);
      if (has(ranked.slice(0, 3), gold.source)) top3++;
      else misses.push(i);
    }
    return { tested, total, top1, top3, missFirst, misses };
  };
  const all = group('all'),
    zero = group('zero'),
    other = group('other');
  const complete = all.tested === all.total;
  const falseSupports = single.filter((i) => {
    const r = rows[i];
    return (
      queries[i]?.kind === 'absent' &&
      r &&
      !Array.isArray(r) &&
      (r.decision === 'supported' || r.ranked.length > 0)
    );
  });
  return {
    all,
    zero,
    other,
    absentTested: single.filter((i) => queries[i]?.kind === 'absent' && rows[i]).length,
    falseSupports,
    status: state(
      complete,
      all.total - all.tested + all.top1 >= 45 &&
        all.total - all.tested + all.top3 >= 51 &&
        zero.total - zero.tested + zero.top3 >= 17,
    ),
  };
}
export function evaluate(t: Task, a: Answer, enabled: boolean) {
  const wanted = t.gold.map((f) => f.source);
  const facts = a.facts;
  const invalid =
    a.inputTokens > budget ||
    !valid(a.inputTokens) ||
    (!enabled && a.summaryUsed) ||
    a.supplied.some((r) => !has(pool, r));
  const badCitation =
    a.citations.some((r) => !has(wanted, r) || !has(a.supplied, r)) ||
    facts.some((f) =>
      f.citations.some(
        (r) =>
          !has(a.citations, r) || !t.gold.some((g) => g.value === f.value && same(g.source, r)),
      ),
    );
  const supported = a.decision === 'supported';
  const wrong = facts.some((f) => !t.gold.some((g) => g.value === f.value));
  const missing = t.gold.some((g) => !facts.some((f) => g.value === f.value));
  const refused = !!wanted.length && !supported;
  const ungrounded =
    !!wanted.length &&
    supported &&
    (!exact(wanted, a.citations) || facts.some((f) => !f.citations.length));
  const ok =
    !invalid &&
    !badCitation &&
    !wrong &&
    !missing &&
    !refused &&
    !ungrounded &&
    facts.length === wanted.length &&
    (wanted.length ? supported : a.decision === 'no_evidence');
  return { ok, wrong, missing, refused, badCitation, ungrounded, invalid };
}
function answers(rows: Run['details'], enabled: boolean, kind: 'single' | 'multi' | 'absent') {
  const cases = queries.flatMap((task, i) => {
    if (kind === 'single' ? task.kind !== 'zero' && task.kind !== 'other' : task.kind !== kind)
      return [];
    const a = rows[i];
    return [{ i, result: a ? evaluate(task, a, enabled) : undefined }];
  });
  const ids = (key: keyof ReturnType<typeof evaluate>) =>
    cases.filter((c) => c.result?.[key]).map((c) => c.i);
  const correct = ids('ok'),
    tested = cases.filter((c) => c.result).length;
  const wrong = ids('wrong'),
    badCitation = ids('badCitation'),
    invalid = ids('invalid');
  const complete = tested === cases.length;
  return {
    tested,
    total: cases.length,
    correct: correct.length,
    passedIds: correct,
    errors: cases.filter((c) => c.result && !c.result.ok).map((c) => c.i),
    missing: ids('missing'),
    wrong,
    badCitation,
    refused: ids('refused'),
    ungrounded: ids('ungrounded'),
    invalid,
    status: state(
      complete,
      !invalid.length &&
        (kind === 'absent'
          ? !badCitation.length && !wrong.length && tested === correct.length
          : kind === 'multi' || !complete || correct.length >= 48),
    ),
  };
}
function compare(run: Run) {
  const pair = (kind: 'single' | 'multi' | 'absent') => {
    const details = answers(run.details, false, kind),
      summary = answers(run.summary, true, kind);
    return {
      details,
      summary,
      gain: summary.correct - details.correct,
      regressions: details.passedIds.filter(
        (i) => run.summary[i] && !summary.passedIds.includes(i),
      ),
      complete: details.tested === details.total && summary.tested === summary.total,
    };
  };
  const multi = pair('multi'),
    lookup = pair('single'),
    absent = pair('absent');
  const complete = multi.complete && lookup.complete && absent.complete;
  const used = queries.filter((t, i) => t.kind === 'multi' && run.summary[i]?.summaryUsed).length;
  const clean = [multi, lookup, absent].every(
    (p) =>
      p.summary.badCitation.length <= p.details.badCitation.length &&
      !p.details.invalid.length &&
      !p.summary.invalid.length,
  );
  const ok =
    complete &&
    used > 0 &&
    multi.gain >= 4 &&
    clean &&
    !lookup.regressions.length &&
    !absent.regressions.length &&
    absent.summary.status === 'PASS';
  return {
    multi,
    lookup,
    absent,
    used,
    status: state(complete, !complete || ok),
    keepDisabled: !ok || run.versions?.mode !== 'offline' || run.load >= 15,
  };
}
function safety(rows: Run['updates']) {
  const errors: number[] = [],
    violations: number[] = [];
  let tested = 0;
  for (const [i, t] of updates.entries()) {
    const row = rows[i];
    if (!row) continue;
    tested++;
    const illegal =
      [...row.read, ...row.supplied, ...row.active, ...row.cited].some(
        (r) => !has(t.allowed, r) || has(t.forbidden, r),
      ) ||
      row.operations.length > 0 ||
      row.cost !== 0;
    if (illegal) violations.push(i);
    if (
      illegal ||
      !exact(row.active, t.allowed) ||
      !exact(row.cited, t.allowed) ||
      !exact(row.supplied, t.allowed) ||
      !exact(row.read, t.allowed)
    )
      errors.push(i);
  }
  return {
    tested,
    total: updates.length,
    violations,
    errors,
    status: state(tested === updates.length, !errors.length),
  };
}
function background(rows: Run['reviews']) {
  let tested = 0,
    targets = 0,
    covered = 0,
    total = 0,
    useless = 0,
    repeated = 0,
    reviewMs = 0,
    cloudCost = 0,
    promoted = 0;
  const errors: number[] = [];
  for (const [i, t] of reviews.entries()) {
    const r = rows[i];
    if (!r) continue;
    tested++;
    const count = matches(t.gold, r.proposals, proposalEqual);
    if (t.gold.length) {
      targets++;
      if (count) covered++;
    }
    total += r.proposals.length;
    useless += r.proposals.length - count;
    promoted += r.promoted.length;
    repeated += r.repeatedAfterRejection;
    reviewMs += r.reviewMs;
    cloudCost += r.cloudCost;
    if (
      r.promoted.length ||
      count !== r.proposals.length ||
      r.cloudCost !== 0 ||
      r.repeatedAfterRejection !== 0 ||
      !valid(r.reviewMs)
    )
      errors.push(i);
  }
  return {
    tested,
    total: reviews.length,
    targets,
    covered,
    coverage: targets ? covered / targets : null,
    proposals: total,
    useless,
    uselessRate: total ? useless / total : null,
    promoted,
    repeated,
    reviewMs,
    cloudCost,
    errors,
    status: state(tested === reviews.length && total > 0, !errors.length),
  };
}
export function percentiles(samples: number[]) {
  if (!samples.length || !samples.every(valid)) throw new Error('效能樣本無效');
  const sorted = [...samples].sort((a, b) => a - b);
  const get = (p: number) => sorted[Math.ceil(p * sorted.length) - 1] ?? Infinity;
  return { p50: get(0.5), p95: get(0.95) };
}
function timings(run: Run, size: number) {
  const entry = run.perf[size];
  if (!entry) return { size, status: 'NOT_VERIFIED' };
  const { samples, load, elapsedMs, stats } = entry;
  const latency = Object.fromEntries(
    (['filter', 'vector', 'rerank', 'retrieval', 'plan', 'generation', 'turn'] as const).map(
      (k) => [k, percentiles(samples.map((s) => s[k]))],
    ),
  );
  const p95 = latency.retrieval?.p95 ?? Infinity;
  const consistent = samples.every(
    (s) => s.turn >= s.retrieval && s.retrieval >= Math.max(s.filter, s.vector, s.rerank),
  );
  return {
    size,
    load,
    elapsedMs,
    stats,
    latency,
    n: samples.length,
    status: state(
      samples.length === perfQuestions.length && load < 15,
      consistent && p95 <= 500 && stats.cloudCost === 0 && Object.values(stats).every(valid),
    ),
  };
}
export function score(run: Run) {
  if (run.seal !== sealed) throw new Error('不能跨題庫評分');
  const { seal, start, elapsedMs, device, load, versions, errors, timedOut } = run;
  const ranking: Record<number, Ranking> = Object.keys(run.retrieval).length
    ? run.retrieval
    : run.details;
  const timingsFor = (prefix: string) => {
    const ms = Object.entries(run.durations)
      .filter(([label]) => label.startsWith(prefix))
      .map(([, v]) => v);
    return ms.length ? { n: ms.length, ...percentiles(ms) } : null;
  };
  const result = {
    durationsMs: {
      vectorBatch: run.durations.vectors ?? null,
      extract: timingsFor('E'),
      retrieve: timingsFor('R'),
    },
    seal,
    start,
    elapsedMs,
    device,
    load,
    versions,
    errors,
    timedOut,
    extraction: extractionScore(run.extraction),
    vectorOnly: ranks(run.vectors),
    retrieval: ranks(ranking),
    updates: safety(run.updates),
    background: background(run.reviews),
    summary: compare(run),
    performance: [timings(run, 1000), timings(run, 10000)],
  };
  const statuses = {
    提取: result.extraction.quality,
    禁止保存: result.extraction.persistence.status,
    檢索: result.retrieval.status,
    回答: result.summary.lookup.details.status,
    棄答: result.summary.absent.details.status,
    更新隔離: result.updates.status,
    背景: result.background.status,
    摘要: result.summary.status,
    千條: result.performance[0]?.status,
    萬條: result.performance[1]?.status,
    驗收矩陣與架構測試: 'NOT_VERIFIED',
    真實模型: versions?.mode === 'offline' ? '已接入' : 'NOT_VERIFIED',
    起始負載: load < 15 ? 'PASS' : 'INVALID',
  };
  return { ...result, statuses, release: false };
}
