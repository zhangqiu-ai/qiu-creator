import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countWords } from '../src/lib/wordCount.ts';
import {
  adoptFailure,
  buildPlanBatches,
  candidateFits,
  defaultUnpicked,
  summarizeUndo,
  undoAllChanges,
} from '../src/lib/aiFill.ts';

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

void test('a suggested description is written only while it is still the text it was made from', () => {
  assert.equal(candidateFits('原文', '原文', false), true);
  assert.equal(candidateFits('原文', '原文再加一句', false), false);
  assert.equal(candidateFits('原文', '原文', true), false);
  assert.equal(candidateFits(null, '原文', false), false);
});

void test('a 409 on writing a suggestion is the text having changed, not a plain failure', () => {
  assert.equal(adoptFailure(409), 'conflict');
  assert.equal(adoptFailure(500), 'failed');
  assert.equal(adoptFailure(null), 'failed');
});

void test('an undo reports what it kept and what it could not do, per field', () => {
  const sum = summarizeUndo(
    [
      {
        platform: 'xiaohongshu',
        error: null,
        fields: [
          { field: 'title', result: 'reverted' },
          { field: 'tags', result: 'kept_changed' },
        ],
      },
      { platform: 'douyin', error: 'revision_conflict', fields: [] },
    ],
    [
      { platform: 'xiaohongshu', fields: ['title', 'tags'] },
      { platform: 'douyin', fields: ['summary'] },
      { platform: 'wechat_mp', fields: ['title'] },
    ],
  );
  assert.deepEqual(sum, {
    undone: ['xiaohongshu:title'],
    kept: ['xiaohongshu:tags'],
    conflicted: ['douyin:summary', 'wechat_mp:title'],
  });
});

void test('the shared description starts unticked only when it is over its limit', () => {
  assert.deepEqual(defaultUnpicked(150), ['xiaohongshu:description']);
  assert.deepEqual(defaultUnpicked(0), []);
});
