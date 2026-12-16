import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldOutcome } from '../src/lib/aiFill.ts';
import {
  heldForReferences,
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
