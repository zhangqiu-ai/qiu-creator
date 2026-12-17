import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FillRules } from '../src/lib/aiFill.ts';
import {
  buildFieldRequest,
  buildFillAllRequest,
  emptyWorkFields,
  fieldAction,
  fieldOutcome,
  buildDescriptionRequest,
  FillGuard,
  missingFields,
  platformState,
  runErrorKey,
  supportFromProbe,
} from '../src/lib/aiFill.ts';

const LIMITS: Record<string, number> = { title: 20, summary: 100, tags: 5 };
const rules: FillRules = {
  hasSummary: (p) => p !== 'xiaohongshu',
  violation: (_p, field, value) => {
    const size = typeof value === 'string' ? Array.from(value.trim()).length : value.length;
    const max = LIMITS[field] ?? 0;
    return size > max ? { kind: field === 'tags' ? 'too_many' : 'too_long', limit: max } : null;
  },
};

void test('an empty field offers fill, a long one offers shorten with the limit', () => {
  assert.deepEqual(fieldAction(rules, 'douyin', 'title', { text: '' }, 'video'), {
    kind: 'fill',
    limit: null,
  });
  const long = fieldAction(rules, 'douyin', 'title', { text: '字'.repeat(200) }, 'video');
  assert.equal(long.kind, 'shorten');
  assert.ok(long.limit !== null && long.limit > 0);
  assert.equal(fieldAction(rules, 'douyin', 'title', { text: '好標題' }, 'video').kind, 'optimize');
  assert.equal(
    fieldAction(rules, 'douyin', 'tags', { text: '', tags: ['a'] }, 'video').kind,
    'tags',
  );
  assert.equal(
    fieldAction(rules, 'douyin', 'cover', { text: '', hasCover: false }, 'video').kind,
    'cover_pick',
  );
  assert.equal(
    fieldAction(rules, 'douyin', 'cover', { text: '', hasCover: true }, 'video').kind,
    'cover_change',
  );
});

void test('requests are explicit for rewrites and never for a plain fill', () => {
  const base = { platform: 'douyin', field: 'title', provider: 'gemini' } as const;
  const fill = buildFieldRequest({ ...base, kind: 'fill' });
  assert.equal(fill.explicit, undefined);
  assert.deepEqual(fill.fields, ['title']);
  const shorten = buildFieldRequest({ ...base, kind: 'shorten', limit: 30 });
  assert.equal(shorten.instruction, 'shorten');
  assert.equal(shorten.target_chars, 30);
  assert.equal(shorten.explicit, true);
  const opt = buildFieldRequest({ ...base, kind: 'optimize' });
  assert.equal(opt.instruction, 'optimize');
});

void test('fill-all lists only what is missing and never overwrites', () => {
  const miss = missingFields(
    rules,
    'wechat_mp',
    { title: '', summary: '', tags: ['a'], hasCover: true },
    'article',
  );
  assert.deepEqual(miss, ['title', 'summary']);
  const none = missingFields(
    rules,
    'xiaohongshu',
    { title: '好標題', summary: '', tags: ['a', 'b'], hasCover: true },
    'article',
  );
  assert.deepEqual(none, []);
  assert.equal(
    buildFillAllRequest({ targets: [{ platform: 'douyin', fields: [] }], provider: 'gemini' }),
    null,
  );
  const req = buildFillAllRequest({
    targets: [{ platform: 'douyin', fields: ['title'] }],
    provider: 'gemini',
  });
  assert.ok(req !== null);
  assert.equal(req.only_empty, true);
  assert.equal(req.targets?.length, 1);
});

void test('every field result has a meaning', () => {
  const r = (
    status: 'written' | 'failed' | 'skipped' | 'unchanged',
    over: Record<string, unknown> = {},
  ) => fieldOutcome({ field: 'title', status, reason: null, error_code: null, ...over });
  assert.equal(r('written')?.key, 'written');
  assert.equal(
    r('written', { over_target: true, limit: 20, actual: 22 })?.key,
    'written_over_target',
  );
  // at the suggested length (15 of 15) or under it nothing is "over"
  assert.equal(r('written', { over_target: true, limit: 15, actual: 15 })?.key, 'written');
  assert.equal(r('written', { over_target: true, limit: 15, actual: 14 })?.key, 'written');
  assert.equal(
    r('written', { over_target: true, limit: 15, actual: 16 })?.key,
    'written_over_target',
  );
  assert.equal(r('failed', { error_code: 'over_limit', candidate: '短' })?.candidate, '短');
  assert.equal(r('failed', { error_code: 'wrong_language' })?.key, 'wrong_language');
  assert.equal(r('failed', { error_code: 'output_truncated' })?.key, 'truncated');
  assert.equal(r('failed', { error_code: 'boom' })?.key, 'failed');
  assert.equal(r('skipped', { reason: 'user_edited' })?.key, 'skipped_user_edited');
  assert.equal(r('skipped', { error_code: 'source_changed' })?.key, 'skipped_source_changed');
  assert.equal(r('unchanged', { reason: 'no_image' })?.key, 'unchanged_no_image');
  assert.equal(r('unchanged', { reason: 'same' })?.key, 'unchanged_same');
  assert.equal(
    fieldOutcome({ field: 'title', status: 'running', reason: null, error_code: null }),
    null,
  );
});

void test('run errors map to what the user can do', () => {
  assert.equal(runErrorKey('no_material', false), 'no_material');
  assert.equal(runErrorKey('ai_model_no_vision', false), 'no_vision');
  assert.equal(runErrorKey('revision_conflict', false), 'revision_conflict');
  assert.equal(runErrorKey('anything', true), 'offline');
  assert.equal(runErrorKey(null, false), 'other');
});

void test('the guard never sends one field twice and keeps the key across a lost connection', () => {
  let n = 0;
  const guard = new FillGuard((p) => `${p}-${(n += 1)}`);
  assert.equal(guard.begin('douyin:title'), true);
  assert.equal(guard.begin('douyin:title'), false);
  const key = guard.keyFor('douyin:title');
  assert.equal(guard.keyFor('douyin:title'), key);
  guard.release('douyin:title');
  assert.equal(guard.begin('douyin:title'), true);
  assert.equal(guard.keyFor('douyin:title'), key);
  guard.finish('douyin:title');
  assert.equal(guard.begin('douyin:title'), true);
  assert.notEqual(guard.keyFor('douyin:title'), key);
});

void test('an old Mac is told apart from a lost connection', () => {
  assert.equal(supportFromProbe({ ok: true }), 'yes');
  assert.equal(supportFromProbe({ ok: false, status: 404, message: 'route not found' }), 'no');
  assert.equal(supportFromProbe({ ok: false, status: 409 }), 'yes');
  assert.equal(supportFromProbe({ ok: false, status: null }), 'unknown');
});

void test('a missing work is not an old Mac, and a probe that says unknown can be asked again', () => {
  assert.equal(supportFromProbe({ ok: false, status: 404, message: 'work not found' }), 'unknown');
  assert.equal(supportFromProbe({ ok: false, status: 404 }), 'unknown');
  // An old answer never sticks: each probe stands alone (the hook asks again on
  // open, reconnect and foreground), so a Mac updated meanwhile reads 'yes'.
  assert.equal(supportFromProbe({ ok: true }), 'yes');
});

void test('a work with no picture does not count the cover as something to fill', () => {
  const values = { title: '好標題', summary: '', tags: ['a'], hasCover: false };
  assert.deepEqual(missingFields(rules, 'xiaohongshu', values, 'article', false), []);
  assert.deepEqual(missingFields(rules, 'xiaohongshu', values, 'article', true), ['cover']);
});

void test('the platform row says what is left, and for one thing how', () => {
  const full = { title: '好標題', summary: 's', tags: ['a'], hasCover: true };
  assert.deepEqual(platformState(rules, 'douyin', full, 'video', true).fields, []);
  const long = { ...full, title: '字'.repeat(25) };
  const state = platformState(rules, 'douyin', long, 'video', true);
  assert.deepEqual(state.only, { field: 'title', over: 5 });
  const two = { ...long, tags: [] };
  assert.equal(platformState(rules, 'douyin', two, 'video', true).only, undefined);
});

void test('the description request writes the work field against its revision', () => {
  const request = buildDescriptionRequest({
    platform: 'xiaohongshu',
    workRevision: 'rev-1',
    hasText: false,
    provider: 'openai',
    model: 'gpt-5.5',
    language: 'zh-Hans',
  });
  assert.deepEqual(request.targets, []);
  assert.deepEqual(request.work_fields, ['description']);
  assert.equal(request.base_revision, 'rev-1');
});

void test('a title that is still the default name counts as not filled', () => {
  const untitled = { ...rules, untitled: (t: string) => t.trim() === '未命名' };
  assert.equal(fieldAction(untitled, 'douyin', 'title', { text: '未命名' }, 'video').kind, 'fill');
  assert.equal(
    fieldAction(untitled, 'douyin', 'title', { text: '未命名的旅行' }, 'video').kind,
    'optimize',
  );
  const values = { title: '未命名', summary: '一句', tags: ['a'], hasCover: true };
  assert.deepEqual(missingFields(untitled, 'douyin', values, 'video'), ['title']);
  assert.deepEqual(
    emptyWorkFields({ title: '未命名', description: 'x', untitled: untitled.untitled }),
    ['title'],
  );
  assert.deepEqual(emptyWorkFields({ title: '未命名', description: 'x' }), []);
});
