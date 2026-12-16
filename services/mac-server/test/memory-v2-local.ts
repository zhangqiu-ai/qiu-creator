// Run explicitly with the local runtime manifest. Never part of unattended CI.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { openDatabase } from '../src/db/database.js';
import { Layout } from '../src/layout.js';
import { MemoryService, type Turn } from '../src/memory/service.js';
import { configuredModel } from '../src/memory/local-worker.js';
import { extractClaims } from '../src/memory/semantic.js';
import { makeTempHome } from './helpers.js';

const model = configuredModel();
if (!model) throw new Error('Missing local MLX configuration');
const home = makeTempHome();
process.env.CREATORHUB_HOME = home;
const layout = new Layout(home);
layout.ensureBase();
const db = openDatabase(layout.databaseFile);
const memory = new MemoryService(db, home);
memory.pipeline.model = model;
const turn = (text: string): Turn => ({ text, ref: randomUUID(), channel: 'bot' });
const began = performance.now();
const report = (step: string, value: unknown) => {
  console.log(JSON.stringify({ step, value, elapsedMs: Math.round(performance.now() - began) }));
};
const generate = model.generate.bind(model);
model.generate = async (system, prompt, tokens) => {
  const out = await generate(system, prompt, tokens);
  report(system.split('\n')[0] ?? 'step', out);
  return out;
};
try {
  report('start', { model: model.version, load: os.loadavg()[0] });
  const t = turn('請記住我的長期個人偏好，我每次採訪都要用粵語。');
  const claims = await extractClaims(model, t);
  report('extraction', claims);
  const claim = claims.find((c) => c.scope === 'personal' && c.content.includes('粵語'));
  const content = claim?.content ?? '我每次採訪都要用粵語。';
  const item = memory.apply({ op: 'remember', scope: 'personal', content }).items[0];
  assert.ok(item);
  memory.apply({ op: 'remember', scope: 'personal', content: '我錄製課程使用普通話。' });
  const q = turn('我訪問嘉賓通常講哪一種方言？');
  memory.recordSource(q);
  const recall = await memory.pipeline.context(q);
  report('recall', {
    plan: recall.plan,
    decision: recall.decision,
    matched: recall.used.map((u) => u.id === item.id),
  });
  memory.track(q.ref, recall.used, 'synthetic');
  memory.apply({ op: 'forget', id: item.id, revision: item.revision });
  report('withdrawal', { usable: memory.canSend('synthetic') });
  assert.ok(claim);
  assert.deepEqual(
    recall.used.map((u) => u.id),
    [item.id],
  );
  assert.equal(memory.canSend('synthetic'), false);
} finally {
  memory.close();
  db.close();
  fs.rmSync(home, { recursive: true, force: true });
}
