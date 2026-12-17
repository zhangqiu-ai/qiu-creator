import assert from 'node:assert/strict';
import { test } from 'node:test';
import { t } from '../src/i18n/index.ts';
import { generatedNote, noteText, placeholderTotal } from '../src/lib/createNote.ts';

const words = {
  written: 'AI 起草了 800 字',
  checkFacts: '發布前請核對事實',
  gaps: (n: number) => `還有 ${n} 處【待補充】要你補`,
};

void test('the draft note says how much, to check the facts, and how many gaps are left', () => {
  assert.equal(generatedNote(words, 0), 'AI 起草了 800 字 · 發布前請核對事實');
  assert.equal(
    generatedNote(words, 2),
    'AI 起草了 800 字 · 發布前請核對事實 · 還有 2 處【待補充】要你補',
  );
});

void test('a short draft says why after how much was written; without it the line is as before', () => {
  const short = t('create.draftShortRedo');
  assert.doesNotMatch(short, /換一版/);
  assert.equal(
    generatedNote({ ...words, short }, 1),
    `AI 起草了 800 字 · ${short} · 發布前請核對事實 · 還有 1 處【待補充】要你補`,
  );
  assert.equal(generatedNote(words, 0), 'AI 起草了 800 字 · 發布前請核對事實');
});

void test('once it cannot be undone, the note no longer speaks of undoing', () => {
  const note = { text: t('create.draftShortRedo'), keptText: t('create.draftShort') };
  assert.equal(noteText(note, true), '資料較少，所以比所選長度短；撤銷後補充資料，可以重新起草');
  assert.equal(noteText(note, false), '資料較少，所以比所選長度短');
  assert.equal(noteText({ text: 'AI 起草了 800 字' }, false), 'AI 起草了 800 字');
});

void test('placeholders are counted in either script, once each', () => {
  assert.equal(placeholderTotal('沒有'), 0);
  assert.equal(placeholderTotal('一【待補充：數字】二【待补充】三'), 2);
  assert.equal(placeholderTotal('【 待補充：A】\n【待補充：B】'), 2);
});
