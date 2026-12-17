import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cardsOf,
  confirmationPhase,
  didState,
  editActions,
  stepActions,
  usesLegacyBlocks,
  panelCopies,
  panelFromViews,
  visibleWorks,
  type PanelPlatform,
} from '../src/lib/botCards.ts';
import type { CopySource } from '../src/lib/copyField.ts';

// A stand-in for the shared publishCopy: the real one lives in contracts, which node cannot load.
const format = (source: CopySource) => ({
  title: source.title,
  summary: source.summary ?? '',
  tags: source.tags.map((tag) => `#${tag}`).join(' '),
  all: 'all',
});

const data = (patch: Partial<PanelPlatform> = {}): PanelPlatform => ({
  platform: 'douyin',
  title: '標題',
  summary: '描述',
  tags: ['番茄'],
  missing: [],
  ...patch,
});

void test('a list starts with five works and can show the rest', () => {
  const works = [1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(visibleWorks(works, false), { shown: [1, 2, 3, 4, 5], canExpand: true });
  assert.deepEqual(visibleWorks(works, true), { shown: works, canExpand: true });
  assert.deepEqual(visibleWorks([1, 2, 3, 4, 5], false), {
    shown: [1, 2, 3, 4, 5],
    canExpand: false,
  });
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

const view = (
  platform: 'douyin' | 'xiaohongshu' | 'wechat_mp' | 'wechat_channels',
  patch = {},
) => ({
  platform,
  title: '',
  summary: null,
  summary_max_chars: 200,
  tags: [] as string[],
  ...patch,
});

void test('every platform of the work type is listed, empty ones with what they lack', () => {
  const list = panelFromViews({
    workType: 'video',
    description: '',
    views: [
      view('douyin', { title: '標題', summary: '描述', tags: ['番茄'] }),
      view('wechat_channels', { title: '標題' }),
      view('wechat_mp'),
    ],
  });
  assert.deepEqual(
    list.map((p) => p.platform),
    ['douyin', 'wechat_channels'],
  );
  assert.deepEqual(list.at(0)?.missing, []);
  assert.deepEqual(list.at(1)?.missing, ['summary', 'tags']);
});

void test('an image post on 小紅書 uses the work description, and says when there is none', () => {
  const views = [view('xiaohongshu', { title: 'T', summary_max_chars: null, tags: ['a'] })];
  const full = panelFromViews({ workType: 'image', description: '說明', views });
  assert.equal(full.at(0)?.summary, '說明');
  assert.deepEqual(full.at(0)?.missing, []);
  const bare = panelFromViews({ workType: 'image', description: '', views });
  assert.deepEqual(bare.at(0)?.missing, ['summary']);
});

void test('a cover the platform lacks is named', () => {
  const list = panelFromViews({
    workType: 'video',
    description: '',
    views: [
      view('douyin', {
        title: 'T',
        summary: 'S',
        tags: ['a'],
        completion: { missing: ['cover'] },
      }),
    ],
  });
  assert.deepEqual(list.at(0)?.missing, ['cover']);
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

void test('an edit card offers undo, then redo, or the history once it cannot be undone', () => {
  const edit = { from_revision: 'a', to_revision: 'b' };
  assert.deepEqual(editActions(step(edit)), ['undo']);
  assert.deepEqual(editActions(step({ ...edit, state: 'undone' })), ['redo']);
  assert.deepEqual(editActions(step({ ...edit, can_undo: false })), ['history']);
});
