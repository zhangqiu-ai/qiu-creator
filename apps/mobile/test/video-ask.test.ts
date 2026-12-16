import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtractEstimateResponse, ExtractPublishDataRequest } from '@qiu-creator/contracts';
import { checklistRows, summaryIsDescription } from '../src/lib/publishGaps.ts';
import { precheckMaterial, withVideoConfirmed } from '../src/lib/videoAsk.ts';

const request = {
  platform: 'douyin',
  targets: [],
  fields: ['summary'],
  provider: 'openai',
} as unknown as ExtractPublishDataRequest;

const noText = {
  no_material: { next: 'analyze_video', asset_id: 'a1', title_only: true },
  analysis: {
    asset_id: 'a1',
    size_bytes: 2_000_000,
    duration_seconds: 11.6,
    estimate: { provider: 'gemini', max_cost_usd: 0.14 },
  },
} as unknown as ExtractEstimateResponse;

void test('a video with no text asks before anything is sent, every time', async () => {
  const pre = await precheckMaterial(() => Promise.resolve(noText), request);
  assert.deepEqual(pre, {
    kind: 'ask',
    ask: { sizeBytes: 2_000_000, seconds: 12, costUsd: 0.14, provider: 'gemini' },
  });
  // The same answer a second time: nothing is remembered.
  assert.equal((await precheckMaterial(() => Promise.resolve(noText), request)).kind, 'ask');
});

void test('text to work from goes straight through, a failed pre-check leaves it to the run', async () => {
  const ready = { no_material: null, analysis: null } as unknown as ExtractEstimateResponse;
  assert.equal((await precheckMaterial(() => Promise.resolve(ready), request)).kind, 'go');
  assert.equal((await precheckMaterial(() => Promise.reject(new Error('x')), request)).kind, 'go');
  const nothing = {
    no_material: { next: 'write_text', asset_id: null, title_only: true },
    analysis: null,
  } as unknown as ExtractEstimateResponse;
  assert.equal((await precheckMaterial(() => Promise.resolve(nothing), request)).kind, 'none');
});

void test('a yes puts the confirmation on every batch and the cancel sends nothing', () => {
  const out = withVideoConfirmed([
    { request, slots: ['a'] },
    { request, slots: ['b'] },
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0]?.request.analyze_video, { upload_confirmed: true });
  assert.deepEqual(out[1]?.request.analyze_video, { upload_confirmed: true });
  assert.equal(request.analyze_video, undefined);
});

void test('a video publish check has no 正文 row, and 抖音 calls the summary 描述', () => {
  const items = [{ id: 'summary' }, { id: 'body' }, { id: 'tags' }];
  assert.deepEqual(
    checklistRows(items, 'video').map((i) => i.id),
    ['summary', 'tags'],
  );
  assert.equal(checklistRows(items, 'article').length, 3);
  assert.equal(summaryIsDescription('douyin'), true);
  assert.equal(summaryIsDescription('wechat_channels'), true);
  assert.equal(summaryIsDescription('xiaohongshu'), false);
});
