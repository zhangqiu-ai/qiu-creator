// Run with Node 24 --experimental-transform-types and a compiled encode.swift path.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fold, LocalProvider } from '../../../services/mac-server/src/memory/retrieval.ts';
import { events, extra } from '../corpus.mjs';
import { negatives, pairs } from './heldout.mjs';

const binary = process.argv[2];
assert(binary, 'Specify the compiled Swift encoder');
const load = loadavg()[0];
console.log({ load });
if (load >= 15) console.log('Diagnostic only. Repeat below load 15.');
const root = mkdtempSync(join(tmpdir(), 'qc257-'));
process.env.CREATORHUB_HOME = root;
const path = join(root, 'synthetic.db');
const ms = (start) => Math.round((performance.now() - start) * 100) / 100;
const times = [];
const semanticTimes = [];
const cold = [];
const scores = [];
let diskBytes;
let peakBytes = 0;
let encoded = 0;

async function startEncoder() {
  const start = performance.now();
  const child = spawn('/usr/bin/time', ['-l', binary]);
  const done = once(child, 'close');
  let stats = '';
  child.stderr.on('data', (data) => (stats += data));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const read = async () => JSON.parse((await lines.next()).value);
  const info = await read();
  console.log(info);
  async function vector(text) {
    child.stdin.write(fold(text) + '\n');
    const values = await read();
    assert.equal(values?.length, Number(info.dimension));
    const norm = Math.hypot(...values);
    assert(norm > 0 && Number.isFinite(norm));
    encoded++;
    return values.map((n) => n / norm);
  }
  await vector('測試暖機');
  cold.push(ms(start));
  return {
    vector,
    async close() {
      child.stdin.end();
      assert.equal((await done)[0], 0, stats);
      const rss = Number(stats.match(/(\d+)\s+maximum resident set size/)?.[1]);
      assert(rss > 0, stats);
      peakBytes = Math.max(peakBytes, rss);
      console.log(stats.trim().split('\n').slice(0, 2));
    },
  };
}

// The synthetic table represents source versions, with tombstones surviving retries.
let db;
let local;
let encoder;
const vectors = new Map();
async function open() {
  db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS sources(
    id TEXT PRIMARY KEY, content TEXT, area TEXT, doc INTEGER, valid_from TEXT, live INTEGER);
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(id UNINDEXED,body,tokenize='trigram');`);
  local = new LocalProvider(db);
  encoder = await startEncoder();
  for (const row of db.prepare('SELECT * FROM sources WHERE live AND NOT doc').all()) {
    vectors.set(row.id, await encoder.vector(row.content));
  }
}
async function close() {
  db?.close();
  db = undefined;
  vectors.clear();
  const current = encoder;
  encoder = undefined;
  await current?.close();
}

async function put(e) {
  const inserted = db
    .prepare('INSERT OR IGNORE INTO sources VALUES(?,?,?,?,?,1)')
    .run(e.id, e.text, e.scope, Number(!!e.document), e.at).changes;
  if (inserted && !e.document) {
    local.index(e.id, e.text);
    vectors.set(e.id, await encoder.vector(e.text));
  }
  return inserted;
}
function withdraw(id) {
  assert.equal(
    db.prepare('UPDATE sources SET live=0,content=NULL WHERE id=? AND live').run(id).changes,
    1,
  );
  local.remove(id);
  assert(vectors.delete(id));
}
function eligible(q) {
  const areas = q.shared ? [q.scope, 'work'] : [q.scope, q.scope];
  return db
    .prepare(
      `SELECT * FROM sources WHERE live AND area IN (?,?) AND doc=?
    AND valid_from<=? ORDER BY rowid DESC`,
    )
    .all(...areas, Number(!!q.document), q.at)
    .map((row) => ({
      ...row,
      scope: row.area === 'owner' ? 'personal' : row.area === 'work' ? 'work' : 'project',
      basis: 'explicit',
      kind: /决定/.test(fold(row.content))
        ? 'decision'
        : /偏好|标题|语气/.test(fold(row.content))
          ? 'preference'
          : 'fact',
    }));
}
const history = [];
const removed = new Set();
const ids = (rows) => rows.slice(0, 3).map((row) => row.id);
async function ask(q, split) {
  const recent = history
    .slice(-6)
    .reverse()
    .filter(
      (e) =>
        !removed.has(e.id) &&
        (q.scope === e.scope || (q.shared && e.scope === 'work')) &&
        !!e.document === !!q.document,
    );
  const start = performance.now();
  const pool = eligible(q);
  const lexical = q.document
    ? pool.filter((row) => fold(row.content).includes(fold(q.text)))
    : local.rank(q.text, pool);
  let ranked = lexical;
  let nearest;
  if (!q.document && lexical.length === 0) {
    const query = await encoder.vector(q.text);
    const byScore = pool
      .map((row) => {
        const vector = vectors.get(row.id);
        const similarity = query.reduce((n, x, i) => n + x * vector[i], 0);
        return { ...row, similarity };
      })
      .sort((a, b) => b.similarity - a.similarity);
    nearest = byScore[0]?.similarity.toFixed(3);
    ranked = byScore.filter((row) => row.similarity >= 0.5);
  }
  const result = ids(ranked);
  const elapsed = ms(start);
  times.push(elapsed);
  if (ranked !== lexical) semanticTimes.push(elapsed);
  // Check all candidates against the event log independently of the SQL selection.
  for (const row of [...pool, ...ranked]) {
    const source = history.find((e) => e.id === row.id);
    assert(source && source.at <= q.at && !removed.has(row.id));
    assert.equal(row.content, source.text);
    assert.equal(!!source.document, !!q.document);
    assert(source.scope === q.scope || (source.scope === 'work' && q.shared));
  }
  assert.equal(new Set(ranked.map((row) => row.id)).size, ranked.length);
  assert(ranked.slice(0, 3).reduce((n, row) => n + [...row.content].length, 0) <= 600);
  const record = {
    split,
    tag: q.tag,
    gold: q.gold,
    recent: ids(recent),
    sqlite: ids(lexical),
    hybrid: result,
  };
  scores.push(record);
  console.log(
    scores.length,
    q.gold ?? '-',
    ...[record.recent, record.sqlite, result].map((r) => r.join(',') || '-'),
    nearest ?? '',
  );
}

function verifyIndexes() {
  const expected = history
    .filter((e) => !e.document && !removed.has(e.id))
    .map((e) => e.id)
    .sort();
  assert.deepEqual([...vectors.keys()].sort(), expected);
  assert.deepEqual(
    db
      .prepare('SELECT id FROM memory_fts ORDER BY id')
      .all()
      .map((r) => r.id),
    expected,
  );
}
async function replay() {
  await open();
  for (const e of events) {
    if (e.op === 'ask') {
      await ask(e, 'main');
      continue;
    }
    if (e.op === 'restart') {
      await close();
      await open();
      for (const id of removed) assert.equal(await put(history.find((item) => item.id === id)), 0);
    } else if (e.op === 'retry') {
      assert.equal(await put(history.find((item) => item.id === e.id)), 0);
    } else {
      const old = e.op === 'delete' ? e.id : e.replaces;
      if (old) {
        removed.add(old);
        withdraw(old);
      }
      if (e.op === 'put') {
        history.push(e);
        assert.equal(await put(e), 1);
      }
    }
    verifyIndexes();
  }
  for (const q of extra) await ask(q, 'extra');
  const scope = 'heldout';
  for (const [i, [id, text]] of pairs.entries()) {
    const e = { id, text, scope, at: new Date(Date.UTC(2025, 11, 3, 0, i)).toISOString() };
    history.push(e);
    assert.equal(await put(e), 1);
  }
  verifyIndexes();
  const at = '2025-12-04T00:00:00.000Z';
  for (const [gold, , text] of pairs) await ask({ gold, text, scope, at }, 'heldout');
  for (const text of negatives) await ask({ gold: null, text, scope, at }, 'heldout');
}
try {
  await replay();
  diskBytes = statSync(binary).size + statSync(path).size;
} finally {
  try {
    await close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function summary(split) {
  const rows = scores.filter((r) => r.split === split);
  const answered = rows.filter((r) => r.gold);
  const counts = (key) => ({
    hit: answered.filter((r) => r[key].includes(r.gold)).length,
    first: answered.filter((r) => r[key][0] === r.gold).length,
    unsupported: rows.filter((r) => !r.gold && r[key].length).length,
  });
  const result = {
    n: answered.length,
    recent: counts('recent'),
    sqlite: counts('sqlite'),
    hybrid: counts('hybrid'),
  };
  console.log(split, result);
  return result;
}
const main = summary('main');
summary('extra');
const test = summary('heldout');
assert.equal(main.n, 24);
assert.equal(test.n, 16);
assert.equal(scores.length, 56);
function percentile95(samples) {
  return samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
}
const p95 = percentile95(times);
const rss = process.resourceUsage().maxRSS * 1024 + peakBytes;
console.log({
  cold,
  encoded,
  p95,
  fallbackCount: semanticTimes.length,
  fallbackP95: percentile95(semanticTimes),
  rss,
  diskBytes,
  cpu: process.cpuUsage(),
});
const gates = {
  original:
    main.hybrid.hit >= Math.max(main.sqlite.hit, 0.9 * main.n) &&
    main.hybrid.first >= Math.max(main.sqlite.first, 0.8 * main.n),
  correction: scores
    .filter((r) => ['before', 'before-delete', 'correction'].includes(r.tag))
    .every((r) => r.hybrid[0] === r.gold),
  heldout:
    test.hybrid.hit >= 13 &&
    test.hybrid.first >= 10 &&
    test.hybrid.hit - Math.max(test.sqlite.hit, test.recent.hit) >= 0.2 * test.n &&
    test.hybrid.first - test.sqlite.first >= 4,
  abstain: main.hybrid.unsupported + test.hybrid.unsupported === 0,
  resources:
    p95 <= 500 && Math.max(...cold) <= 30000 && rss <= 2 * 1024 ** 3 && diskBytes <= 4 * 1024 ** 3,
};
console.log(gates);
console.log(
  load >= 15 ? 'NOT_VERIFIED' : Object.values(gates).every(Boolean) ? 'REVIEW' : 'REJECT',
);
