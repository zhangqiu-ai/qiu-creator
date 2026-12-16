import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generatedNote, placeholderTotal } from '../src/lib/createNote.ts';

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

void test('placeholders are counted in either script, once each', () => {
  assert.equal(placeholderTotal('沒有'), 0);
  assert.equal(placeholderTotal('一【待補充：數字】二【待补充】三'), 2);
  assert.equal(placeholderTotal('【 待補充：A】\n【待補充：B】'), 2);
});
