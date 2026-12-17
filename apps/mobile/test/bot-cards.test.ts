import assert from 'node:assert/strict';
import test from 'node:test';
import {
  didActions,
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

void test('each state of a done row offers its own moves', () => {
  assert.deepEqual(didActions('ok'), ['view', 'undo']);
  assert.deepEqual(didActions('undone'), ['redo']);
  assert.deepEqual(didActions('fail'), ['retry']);
  assert.deepEqual(didActions('busy'), []);
  assert.deepEqual(didActions('todo'), []);
});
