import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countWords } from '../src/lib/wordCount.ts';
import { buildPlanBatches, undoAllChanges } from '../src/lib/aiFill.ts';

void test('字 are counted the way Mac counts them', () => {
  assert.equal(countWords('你好，世界！ hello world 2026'), 4 + 3);
  assert.equal(countWords('# 标题\n\n- 一\n- 二'), 4);
});

void test('an over-long description is shortened in a request of its own', () => {
  const batches = buildPlanBatches({
    picks: [],
    workDescription: { workRevision: 'r1', shorten: 1000 },
    provider: 'openai',
  });
  assert.equal(batches.length, 1);
  const one = batches[0];
  assert.ok(one !== undefined);
  assert.deepEqual(one.slots, ['work:description']);
  assert.equal(one.request.instruction, 'shorten');
  assert.equal(one.request.target_chars, 1000);
});

void test('an empty description is written in the fill-all request', () => {
  const batches = buildPlanBatches({
    picks: [{ platform: 'xiaohongshu', field: 'tags', shorten: null }],
    workDescription: { workRevision: 'r1', shorten: null },
    provider: 'openai',
  });
  assert.equal(batches.length, 1);
  assert.ok(batches[0]?.slots.includes('work:description'));
});

void test('全部撤銷 takes back what the runs wrote, per platform and job, and nothing else', () => {
  const slots = {
    'xiaohongshu:title': { status: 'done', jobId: 'j1', written: true },
    'xiaohongshu:tags': { status: 'done', jobId: 'j1', written: true },
    'douyin:title': { status: 'done', jobId: 'j1', written: true },
    'douyin:summary': { status: 'done', jobId: 'j2', written: true },
    'wechat_mp:title': { status: 'done', jobId: 'j1', written: false },
    'work:description': { status: 'done', jobId: 'j3', written: true },
    'wechat_channels:title': { status: 'running', jobId: 'j1', written: true },
  };
  const changes = undoAllChanges(slots, { 'douyin:title': true });
  assert.deepEqual(changes, [
    { platform: 'xiaohongshu', jobId: 'j1', fields: ['title', 'tags'] },
    { platform: 'douyin', jobId: 'j2', fields: ['summary'] },
  ]);
});
