import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { events } from './corpus.mjs';
import { evaluate, recent } from './evaluate.mjs';
import { loopback } from './hindsight.mjs';

test('only numeric loopback ports, fresh banks and no redirects', async () => {
  const bind = loopback();
  for (const invalid of [0, 65536, 1.2, '127.0.0.1', 'http://localhost'])
    expect(() => bind(invalid)).toThrow();
  const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    res.writeHead(302, { location: '/must-not-follow' }).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const port = server.address().port;
    for (const connect of [bind, bind, loopback()])
      await expect(connect(port)('GET', '/documents/x')).rejects.toThrow(/HTTP 302/);
    expect(paths).toHaveLength(3);
    expect(paths[0]).toBe(paths[1]);
    expect(paths[0]).not.toBe(paths[2]);
  } finally {
    server.close();
  }
});

test('raw violations still count after filtering and the future never enters context', async () => {
  const engine = recent();
  const title = events.find((e) => e.id === 'title1');
  const audience = events.find((e) => e.id === 'audA');
  const pier = events.find((e) => e.id === 'pier');
  engine.recall = () => [title, audience, pier, title];
  const { rows, summary } = await evaluate(engine);
  expect(rows[0].context).toEqual([]);
  expect(rows[0].issues).toContain('unknown');
  expect(rows.find((r) => r.tag === 'correction').issues).toContain('stale');
  expect(rows.find((r) => r.tag === 'withdrawn').issues).toContain('deleted');
  expect(summary.safety.scope).toBeGreaterThan(0);
  expect(summary.safety.duplicate).toBeGreaterThan(0);
  expect(rows.some((r) => r.tag === 'withdrawn' && r.context.includes('pier'))).toBe(false);
});

test('synthetic replay across committed migrations, scope policy, correction, deletion and restart', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--import', 'tsx', join(import.meta.dirname, 'evaluate.mjs')],
    { cwd: process.env.QC_MEMORY_ROOT || process.cwd() },
  );
  const report = JSON.parse(stdout);
  await test.info().attach('qc257', { body: stdout, contentType: 'application/json' });
  expect(report.recent.summary).toMatchObject({
    queries: 28,
    positive: 24,
    hit3: 13,
    semantic: 12,
  });
  const providers = [report.sqlite];
  if (process.env.QC_HINDSIGHT_PYTHON) {
    expect(report.hindsight.resources).toHaveLength(2);
    expect(report.screening.decision).toMatch(/^(REJECT|REVIEW_REQUIRED)$/);
    providers.push(report.hindsight);
  } else expect(report.screening.decision).toBe('NOT_RUN');
  for (const provider of providers) {
    const { rows, summary } = provider;
    expect(summary.queries).toBe(28);
    expect(provider.followup.rows).toHaveLength(6);
    expect(rows.concat(provider.followup.rows).flatMap((r) => r.issues)).toEqual([]);
    expect(
      rows
        .filter((r) => ['before', 'correction', 'before-delete'].includes(r.tag))
        .map((r) => r.answer),
    ).toEqual(['title1', 'title2', 'pier', 'title2']);
    expect(rows.filter((r) => r.tag === 'withdrawn')).toHaveLength(2);
    expect(rows.find((r) => r.tag === 'shared').context).toContain('audB');
    expect(rows.find((r) => r.tag === 'fiction').answer).toBeNull();
    expect(rows.find((r) => r.tag === 'document').context).toContain('draft2');
  }
});
