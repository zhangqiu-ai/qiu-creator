import assert from 'node:assert/strict';
import test from 'node:test';
import type { AiJobRecord } from '@qiu-creator/contracts';
import { FillGuard, requestFingerprint, runErrorKey } from '../src/lib/aiFill.ts';
import {
  applyPlan,
  docErrorKey,
  pendingRewrites,
  reloadPlan,
  rewriteMayWrite,
  stillClean,
  type DocText,
} from '../src/lib/docSync.ts';

const base: DocText = { title: 'T', frontMatter: '', body: '# T\n\nhello\n' };

void test('nothing typed: the service text replaces everything', () => {
  const server = { ...base, body: '# T\n\nhello world\n' };
  const plan = reloadPlan(base, base, server);
  assert.deepEqual(plan, { title: 'server', text: 'server', adopt: true });
  assert.deepEqual(applyPlan(plan, base, server), server);
});

void test('typing while the AI wrote the text keeps the typing and the old revision', () => {
  const local = { ...base, body: '# T\n\nhello, and I kept typing\n' };
  const server = { ...base, body: '# T\n\nthe AI wrote this\n' };
  const plan = reloadPlan(local, base, server);
  assert.equal(plan.text, 'keep');
  assert.equal(plan.adopt, false);
  assert.equal(applyPlan(plan, local, server).body, local.body);
});

void test('a title the AI wrote does not remove a body typed meanwhile', () => {
  const local = { ...base, body: '# T\n\nhello, typing\n' };
  const server: DocText = { title: 'New title', frontMatter: '', body: '# New title\n\nhello\n' };
  const plan = reloadPlan(local, base, server);
  assert.equal(plan.title, 'server');
  assert.equal(plan.text, 'keep-renamed');
  assert.equal(plan.adopt, true);
  const next = applyPlan(plan, local, server);
  assert.equal(next.title, 'New title');
  assert.equal(next.body, '# New title\n\nhello, typing\n');
});

void test('a title typed meanwhile stays while the service changed the text only', () => {
  const local = { ...base, title: 'Mine' };
  const server = { ...base, body: '# T\n\nmore\n' };
  const plan = reloadPlan(local, base, server);
  assert.equal(plan.title, 'keep');
  assert.equal(plan.text, 'server');
  assert.equal(plan.adopt, true);
});

void test('after a save, only an untouched editor is clean', () => {
  const sent = { ...base, body: 'a' };
  assert.equal(stillClean(sent, sent), true);
  assert.equal(stillClean({ ...sent, body: 'ab' }, sent), false);
  assert.equal(stillClean({ ...sent, title: ' T ' }, { ...sent, title: 'T' }), true);
});

void test('a rewrite is written only when nothing was typed since it was asked for', () => {
  assert.equal(rewriteMayWrite(base, base), true);
  assert.equal(rewriteMayWrite(base, { ...base, body: base.body + 'x' }), false);
});

const job = (over: Record<string, unknown>): AiJobRecord =>
  ({
    id: 'j',
    status: 'succeeded',
    created_at: '2026-12-16T10:00:00.000Z',
    accepted_revision_id: null,
    task: { type: 'rewrite', mode: 'polish' },
    ...over,
  }) as unknown as AiJobRecord;

void test('a finished unaccepted rewrite from the current revision is offered once', () => {
  const sourceOf = (j: AiJobRecord): string | null => (j.id === 'old' ? 'r0' : 'r1');
  const jobs = [
    job({ id: 'a' }),
    job({ id: 'old' }),
    job({ id: 'acc', accepted_revision_id: 'r9' }),
    job({ id: 'draft', task: { type: 'rewrite', mode: 'draft' } }),
    job({ id: 'other', task: { type: 'platform_extract' } }),
  ];
  const found = pendingRewrites(jobs, 'r1', new Set(), sourceOf);
  assert.equal(found.ready?.job.id, 'a');
  assert.equal(found.running, null);
  assert.equal(pendingRewrites(jobs, 'r1', new Set(['a']), sourceOf).ready, null);
});

void test('a running rewrite is picked up again', () => {
  const found = pendingRewrites(
    [job({ id: 'run', status: 'running' })],
    'r1',
    new Set(),
    () => null,
  );
  assert.equal(found.running?.id, 'run');
});

void test('errors of a rewrite keep their reason', () => {
  assert.equal(docErrorKey('ai_budget_exceeded', false), 'budget');
  assert.equal(docErrorKey('rate_limited', false), 'busy');
  assert.equal(docErrorKey('provider_unavailable', false), 'busy');
  assert.equal(docErrorKey('invalid_key', false), 'bad_key');
  assert.equal(docErrorKey('consent_required', false), 'consent');
  assert.equal(docErrorKey('missing_key', false), 'no_key');
  assert.equal(docErrorKey('output_truncated', false), 'truncated');
  assert.equal(docErrorKey('content_blocked', false), 'blocked');
  assert.equal(docErrorKey('x', true), 'offline');
  assert.equal(runErrorKey('invalid_output', false), 'other');
});

void test('a retried rewrite keeps its key, a changed one gets a new key', () => {
  let n = 0;
  const guard = new FillGuard((p) => `${p}-${String(++n)}`);
  const req = { mode: 'polish', provider: 'openai' };
  const a = guard.keyFor('doc', requestFingerprint({ request: req, revision: 'r1' }));
  guard.release('doc');
  assert.equal(guard.keyFor('doc', requestFingerprint({ request: req, revision: 'r1' })), a);
  assert.notEqual(guard.keyFor('doc', requestFingerprint({ request: req, revision: 'r2' })), a);
  guard.finish('doc');
});

void test('a work an older build created holds only its title heading', async () => {
  const { onlyTitleHeading } = await import('../src/lib/docSync.ts');
  const doc = (body: string) => ({ title: '薄荷', frontMatter: '', body });
  assert.equal(onlyTitleHeading(doc('# 薄荷\n\n')), true);
  assert.equal(onlyTitleHeading(doc('')), false); // truly blank: nothing to clear
  assert.equal(onlyTitleHeading(doc('# 薄荷\n\n第一段')), false);
  assert.equal(onlyTitleHeading(doc('# 别的标题\n\n')), false);
});

void test('after the title heading is cleared a draft sees a clean editor, and typing still counts', async () => {
  const { rewriteMayWrite } = await import('../src/lib/docSync.ts');
  const sent = { title: '老文章', frontMatter: '', body: '' };
  // the editor follows the cleared text: the draft may write
  assert.equal(rewriteMayWrite(sent, { ...sent }), true);
  // typed while it ran: kept for the author's word
  assert.equal(rewriteMayWrite(sent, { ...sent, body: '我又写了' }), false);
  // the stale editor (heading still there) is what wrongly read as typed
  assert.equal(rewriteMayWrite(sent, { ...sent, body: '# 老文章\n\n' }), false);
});

void test('only an unsaved edit counts as the author typing during a rewrite or draft', async () => {
  const { authorTyped } = await import('../src/lib/docSync.ts');
  const blank = { title: '新稿', frontMatter: '', body: '' };
  const draft = { ...blank, body: 'AI 写的草稿' };
  // result handled first: the screen is still what was sent
  assert.equal(authorTyped(blank, blank, blank), false);
  // the change event first: the page reloaded the service's draft (screen and base are the draft)
  assert.equal(authorTyped(blank, draft, draft), false);
  // either order, the author typed during the run
  assert.equal(authorTyped(blank, { ...blank, body: '我写的' }, blank), true);
  assert.equal(authorTyped(blank, { ...blank, body: '我写的' }, draft), true);
  // typed on top of the reloaded draft
  assert.equal(authorTyped(blank, { ...draft, body: '草稿加我写的' }, draft), true);
});
