import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cardsOf,
  confirmationPhase,
  didState,
  stepActions,
  usesLegacyBlocks,
  panelCopies,
  platformsWithContent,
  visibleWorks,
  type CardPlatformData,
} from '../src/lib/botCards.ts';
import type { CopySource } from '../src/lib/copyField.ts';

// A stand-in for the shared publishCopy: the real one lives in contracts, which node cannot load.
const format = (source: CopySource) => ({
  title: source.title,
  summary: source.summary ?? '',
  tags: source.tags.map((tag) => `#${tag}`).join(' '),
  all: 'all',
});

const data = (patch: Partial<CardPlatformData> = {}): CardPlatformData => ({
  platform: 'douyin',
  title: '標題',
  summary: '描述',
  tags: ['番茄'],
  missing: [],
  ...patch,
});

void test('a list shows a few works and counts the rest', () => {
  const works = [1, 2, 3, 4, 5];
  assert.deepEqual(visibleWorks(works, false), { shown: [1, 2, 3], hidden: 2 });
  assert.deepEqual(visibleWorks(works, true), { shown: works, hidden: 0 });
  assert.deepEqual(visibleWorks([1, 2], false), { shown: [1, 2], hidden: 0 });
});

void test('the panel copies what the platform holds and turns off what is empty', () => {
  const full = panelCopies(data(), format);
  assert.equal(full.title, '標題');
  assert.equal(full.summary, '描述');
  assert.equal(full.tags, '#番茄');
  const bare = panelCopies(data({ summary: '', tags: [] }), format);
  assert.equal(bare.summary, '');
  assert.equal(bare.tags, '');
});

void test('platforms with nothing written are left out of the panel', () => {
  const none = data({ platform: 'wechat_mp', title: '', summary: '', tags: [] });
  assert.deepEqual(
    platformsWithContent([data(), none]).map((p) => p.platform),
    ['douyin'],
  );
});

const step = (patch: Partial<Parameters<typeof stepActions>[0]> = {}) => ({
  state: 'done' as const,
  can_undo: true,
  can_retry: false,
  from_revision: null,
  to_revision: null,
  ...patch,
});

void test('a done step offers undo, and the history once the same thing changed later', () => {
  assert.deepEqual(stepActions(step()), ['undo']);
  assert.deepEqual(stepActions(step({ can_undo: false })), ['history']);
  assert.deepEqual(stepActions(step({ from_revision: 'a', to_revision: 'b' })), ['view', 'undo']);
});

void test('an undone step offers redo or the history, a failed one a retry only when it can', () => {
  assert.deepEqual(stepActions(step({ state: 'undone' })), ['redo']);
  assert.deepEqual(stepActions(step({ state: 'undone', can_undo: false })), ['history']);
  assert.deepEqual(stepActions(step({ state: 'failed', can_retry: true })), ['retry']);
  assert.deepEqual(stepActions(step({ state: 'failed' })), []);
  assert.deepEqual(stepActions(step({ state: 'todo' })), []);
});

void test('the service state of a step maps to the row state', () => {
  assert.equal(didState({ state: 'done' }), 'ok');
  assert.equal(didState({ state: 'failed' }), 'fail');
  assert.equal(didState({ state: 'undone' }), 'undone');
  assert.equal(didState({ state: 'todo' }), 'todo');
});

void test('a pending confirmation past its time is expired; the other states stand', () => {
  const card = (state: 'pending' | 'confirmed', expires_at: string) => ({ state, expires_at });
  const now = Date.parse('2026-12-17T12:00:00Z');
  assert.equal(confirmationPhase(card('pending', '2026-12-17T12:00:01Z'), now), 'pending');
  assert.equal(confirmationPhase(card('pending', '2026-12-17T12:00:00Z'), now), 'expired');
  assert.equal(confirmationPhase(card('confirmed', '2026-12-17T11:00:00Z'), now), 'confirmed');
});

void test('only a reply without cards draws the old blocks', () => {
  assert.equal(usesLegacyBlocks({}), true);
  assert.equal(usesLegacyBlocks({ cards: [] }), false);
  assert.deepEqual(cardsOf({}), []);
  assert.deepEqual(cardsOf({ cards: [1, 2] }), [1, 2]);
});
