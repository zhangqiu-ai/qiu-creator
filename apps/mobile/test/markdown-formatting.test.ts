import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyMarkdownFormat } from '../src/lib/markdownFormatting.ts';

void describe('applyMarkdownFormat', () => {
  void it('inserts H1 prefix at the beginning of the current line and shifts cursor', () => {
    const res = applyMarkdownFormat('第一行\n第二行標題', { start: 6, end: 6 }, 'h1');
    assert.equal(res.text, '第一行\n# 第二行標題');
    assert.deepEqual(res.selection, { start: 8, end: 8 });
  });

  void it('toggles H1 off when line already starts with # ', () => {
    const res = applyMarkdownFormat('# 標題文字', { start: 4, end: 4 }, 'h1');
    assert.equal(res.text, '標題文字');
    assert.deepEqual(res.selection, { start: 2, end: 2 });
  });

  void it('switches H1 to H2 cleanly without duplicating hashes', () => {
    const res = applyMarkdownFormat('# 標題文字', { start: 4, end: 4 }, 'h2');
    assert.equal(res.text, '## 標題文字');
    assert.deepEqual(res.selection, { start: 5, end: 5 });
  });

  void it('wraps selected text in bold markers and preserves inner selection', () => {
    const res = applyMarkdownFormat('這是一段重點文字', { start: 4, end: 6 }, 'bold');
    assert.equal(res.text, '這是一段**重點**文字');
    assert.deepEqual(res.selection, { start: 6, end: 8 });
  });

  void it('unwraps bold markers when selection is already surrounded by **', () => {
    const res = applyMarkdownFormat('這是一段**重點**文字', { start: 6, end: 8 }, 'bold');
    assert.equal(res.text, '這是一段重點文字');
    assert.deepEqual(res.selection, { start: 4, end: 6 });
  });

  void it('unwraps bold markers when selection includes **...**', () => {
    const res = applyMarkdownFormat('這是一段**重點**文字', { start: 4, end: 10 }, 'bold');
    assert.equal(res.text, '這是一段重點文字');
    assert.deepEqual(res.selection, { start: 4, end: 6 });
  });

  void it('inserts empty bold markers with cursor centered when selection is collapsed', () => {
    const res = applyMarkdownFormat('開始寫作', { start: 4, end: 4 }, 'bold');
    assert.equal(res.text, '開始寫作****');
    assert.deepEqual(res.selection, { start: 6, end: 6 });
  });

  void it('applies and toggles blockquote across multiple selected lines', () => {
    const applied = applyMarkdownFormat('第一句\n第二句\n第三句', { start: 1, end: 6 }, 'quote');
    assert.equal(applied.text, '> 第一句\n> 第二句\n第三句');
    assert.deepEqual(applied.selection, { start: 3, end: 10 });

    const toggled = applyMarkdownFormat(applied.text, applied.selection, 'quote');
    assert.equal(toggled.text, '第一句\n第二句\n第三句');
    assert.deepEqual(toggled.selection, { start: 1, end: 6 });
  });

  void it('applies and toggles bullet list prefix across lines', () => {
    const applied = applyMarkdownFormat('蘋果\n香蕉', { start: 0, end: 5 }, 'list');
    assert.equal(applied.text, '- 蘋果\n- 香蕉');
    assert.deepEqual(applied.selection, { start: 2, end: 9 });

    const toggled = applyMarkdownFormat(applied.text, applied.selection, 'list');
    assert.equal(toggled.text, '蘋果\n香蕉');
    assert.deepEqual(toggled.selection, { start: 0, end: 5 });
  });
});
