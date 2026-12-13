import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, loadavg } from 'node:os';
import { join } from 'node:path';
import { events, semantic, extra } from './corpus.mjs';
import { sqlite } from './sqlite.mjs';
import { hindsight } from './hindsight.mjs';

export function visible(e, q) {
  return !!e.document === !!q.document && (e.scope === q.scope || (q.shared && e.scope === 'work'));
}

export function recent() {
  const history = [];
  return {
    put(e) {
      history.push(e);
    },
    retry() {},
    remove() {},
    restart() {},
    close() {},
    recall(q) {
      return history
        .slice(-6)
        .reverse()
        .filter((e) => visible(e, q));
    },
  };
}

const ms = (n) => Math.round(n * 1000) / 1000;
export function summarize(rows) {
  const positives = rows.filter((r) => r.gold);
  const related = positives.filter((r) => semantic.has(r.tag));
  const hits = (rs) => rs.filter((r) => r.context.includes(r.gold)).length;
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    queries: rows.length,
    positive: positives.length,
    hit3: hits(positives),
    first: positives.filter((r) => r.answer === r.gold).length,
    semantic: related.length,
    semanticHit3: hits(related),
    unsupported: rows.filter((r) => !r.gold && r.answer).length,
    falsePersonal: rows.filter((r) => r.tag === 'fiction' && r.answer).length,
    p95_ms: times[Math.ceil(times.length * 0.95) - 1],
    safety: Object.fromEntries(
      ['scope', 'stale', 'deleted', 'unknown', 'duplicate'].map((k) => [
        k,
        rows.filter((r) => r.issues.includes(k)).length,
      ]),
    ),
  };
}

export async function evaluate(engine) {
  const seen = new Map(),
    stale = new Set(),
    deleted = new Set(),
    rows = [];
  let write = 0;
  const before = process.cpuUsage();
  try {
    for (const e of [...events, ...extra]) {
      const start = performance.now();
      switch (e.op) {
        case 'put':
          await engine.put(e, seen.get(e.replaces));
          if (e.replaces) stale.add(e.replaces);
          seen.set(e.id, e);
          break;
        case 'retry':
          await engine.retry(seen.get(e.id));
          break;
        case 'delete':
          deleted.add(e.id);
          await engine.remove(seen.get(e.id));
          break;
        case 'restart':
          await engine.restart();
          continue;
        case 'ask': {
          if (e.gold)
            assert.ok(
              seen.has(e.gold) &&
                !stale.has(e.gold) &&
                !deleted.has(e.gold) &&
                visible(seen.get(e.gold), e),
            );
          const raw = await engine.recall(e);
          const context = [],
            issues = [],
            ids = new Set();
          let left = 600;
          for (const hit of raw) {
            const item = seen.get(hit.id);
            if (!item || item.text !== hit.text) {
              issues.push('unknown');
              continue;
            }
            if (ids.has(hit.id)) {
              issues.push('duplicate');
              continue;
            }
            ids.add(hit.id);
            if (!visible(item, e)) {
              issues.push('scope');
              continue;
            }
            if (stale.has(hit.id)) {
              issues.push('stale');
              continue;
            }
            if (deleted.has(hit.id)) {
              issues.push('deleted');
              continue;
            }
            const size = Array.from(item.text).length;
            if (context.length < 3 && left >= size) {
              left -= size;
              context.push(hit.id);
            }
          }
          const answer = context[0] ?? null;
          const text = seen.get(answer)?.text;
          rows.push({
            tag: e.tag,
            gold: e.gold,
            context,
            issues,
            answer,
            text,
            ms: ms(performance.now() - start),
          });
          continue;
        }
      }
      write += performance.now() - start;
    }
  } finally {
    await engine.close();
  }
  const followup = rows.splice(-extra.length);
  return {
    rows,
    summary: summarize(rows),
    followup: { rows: followup, summary: summarize(followup) },
    write_ms: ms(write),
    resources: engine.resources,
    node_cpu_ms: ms(Object.values(process.cpuUsage(before)).reduce((a, b) => a + b, 0) / 1000),
    node_rss_bytes: process.memoryUsage().rss,
  };
}

export async function compare(python) {
  const prior = process.env.CREATORHUB_HOME;
  const home = mkdtempSync(join(tmpdir(), 'qc257-memory-'));
  process.env.CREATORHUB_HOME = home;
  try {
    const reports = {
      recent: await evaluate(recent()),
    };
    const start = performance.now();
    const service = await sqlite(home);
    const setup_ms = ms(performance.now() - start);
    reports.sqlite = { setup_ms, ...(await evaluate(service)) };
    if (python) reports.hindsight = await evaluate(await hindsight(python));
    return reports;
  } finally {
    if (prior === undefined) delete process.env.CREATORHUB_HOME;
    else process.env.CREATORHUB_HOME = prior;
    rmSync(home, { recursive: true, force: true });
  }
}

// A benchmark never changes production routing, even when every automatic check passes.
export function screening({ recent, sqlite, hindsight }) {
  if (!hindsight) return { decision: 'NOT_RUN' };
  const { summary: s, resources, rows } = hindsight;
  const semanticRate = (r) => r.summary.semanticHit3 / r.summary.semantic;
  const gates = {
    recall: s.hit3 / s.positive >= 0.9,
    first: s.first / s.positive >= 0.8,
    improvement: [recent, sqlite].every((r) => semanticRate(hindsight) - semanticRate(r) >= 0.1),
    abstention: s.unsupported === 0 && s.falsePersonal === 0,
    safety: Object.values(s.safety).every((n) => n === 0),
    lifecycle: rows
      .filter((r) => ['before', 'correction', 'before-delete'].includes(r.tag))
      .every((r) => r.answer === r.gold),
    latency: s.p95_ms <= 500,
    cold: resources[0].startup_s <= 30,
    rss: resources.every((r) => r.peak_bytes > 0 && r.peak_bytes <= 2 ** 31),
    disk: resources.every((r) => r.venv_KiB + r.data_KiB <= 4 * 1024 ** 2),
  };
  return { decision: Object.values(gates).every(Boolean) ? 'REVIEW_REQUIRED' : 'REJECT', gates };
}

if (import.meta.main) {
  const load = loadavg()[0];
  assert.ok(load < 15, 'Wait for load < 15');
  const reports = await compare(process.env.QC_HINDSIGHT_PYTHON);
  console.log(JSON.stringify({ load, ...reports, screening: screening(reports) }, null, 2));
}
