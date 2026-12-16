import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldOutcome } from '../src/lib/aiFill.ts';
import {
  applyRoute,
  heldForReferences,
  referenceLines,
  referenceList,
  referencesFromError,
} from '../src/lib/referenceChanges.ts';

const refs = { missing: ['assets/a/photo.jpg'], added: ['https://example.com/x'] };

void test('a rewrite that lost pictures or links is held, not applied', () => {
  assert.deepEqual(heldForReferences({ references: refs }, 'rewrite'), refs);
  assert.equal(heldForReferences({}, 'rewrite'), null);
  // A draft that skipped for them (reason null) is held the same way.
  assert.deepEqual(
    heldForReferences({ references: refs, draft: { status: 'skipped' } }, 'draft'),
    refs,
  );
  // A draft the service already wrote needs no decision.
  assert.equal(
    heldForReferences({ references: refs, draft: { status: 'written' } }, 'draft'),
    null,
  );
});

void test('a 422 ai_job_not_acceptable with references is read, any other error is not', () => {
  const body = (code: string, details: unknown) => ({
    status: 422,
    body: { error: { code, message: 'x', details } },
  });
  assert.deepEqual(referencesFromError(body('ai_job_not_acceptable', { references: refs })), refs);
  assert.equal(referencesFromError(body('ai_job_not_acceptable', {})), null);
  assert.equal(referencesFromError(body('other', { references: refs })), null);
  assert.equal(referencesFromError({ status: 409, body: null }), null);
  assert.equal(referencesFromError(new Error('offline')), null);
});

void test('the lost and added names are short and capped', () => {
  assert.equal(referenceList([]), '');
  assert.equal(referenceList(['assets/a/photo.jpg']), 'photo.jpg');
  assert.equal(referenceList(['https://example.com/x']), 'https://example.com/x');
  assert.equal(
    referenceList(['a/1.jpg', 'a/2.jpg', 'a/3.jpg', 'a/4.jpg', 'a/5.jpg']),
    '1.jpg、2.jpg、3.jpg +2',
  );
});

void test('a field whose references changed says so and offers only another try', () => {
  const outcome = fieldOutcome({
    field: 'summary',
    status: 'failed',
    error_code: 'references_changed',
    candidate: '含新連結的版本',
  });
  assert.ok(outcome !== null);
  assert.equal(outcome.key, 'references_changed');
  assert.equal(outcome.candidate, undefined);
});

void test('「套用」 goes to accept, asks again, or patches, by where the work is', () => {
  // Nothing moved: an accept; a text with references says it was seen.
  assert.equal(applyRoute({ why: 'typed' }, 'r1', 'r1'), 'accept');
  assert.equal(applyRoute({ why: 'ready' }, 'r1', 'r1'), 'accept');
  assert.equal(applyRoute({ why: 'references' }, 'r1', 'r1'), 'accept_allow');
  // The work moved on: a held text is never forced over what they typed; the card asks again.
  assert.equal(applyRoute({ why: 'references' }, 'r2', 'r1'), 'ask_again');
  // Asked again (now 「你改過了」): the next press writes it on top, their text kept first.
  assert.equal(applyRoute({ why: 'typed' }, 'r2', 'r1'), 'patch');
  assert.equal(applyRoute({ why: 'ready' }, 'r2', 'r1'), 'patch');
});

void test('the card lists what was lost and added, nothing when nothing is held', () => {
  const words = { missing: (i: string) => `少了：${i}`, added: (i: string) => `多了：${i}` };
  assert.deepEqual(referenceLines(undefined, words), []);
  assert.deepEqual(referenceLines({ missing: [], added: [] }, words), []);
  assert.deepEqual(referenceLines({ missing: ['a/1.jpg'], added: ['https://x.y/z'] }, words), [
    '少了：1.jpg',
    '多了：https://x.y/z',
  ]);
});
