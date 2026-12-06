import { describe, expect, it } from 'vitest';
import { paragraphRange, parseParagraphRefs } from '../src/renderer/paragraph-ref.js';

describe('parseParagraphRefs', () => {
  it('splits 第 N 段 references with or without spaces', () => {
    expect(parseParagraphRefs('開場第 1 段太長，第2段可以提前。')).toEqual([
      { kind: 'text', text: '開場' },
      { kind: 'ref', label: '第 1 段', index: 1 },
      { kind: 'text', text: '太長，' },
      { kind: 'ref', label: '第2段', index: 2 },
      { kind: 'text', text: '可以提前。' },
    ]);
  });

  it('ignores zero or non-numeric mentions', () => {
    expect(parseParagraphRefs('第 0 段和這一段不算。')).toEqual([
      { kind: 'text', text: '第 0 段和這一段不算。' },
    ]);
  });
});

describe('paragraphRange', () => {
  it('returns exact UTF-16 ranges for non-empty paragraphs separated by blank lines', () => {
    const md = '\n\n第一段內容。\n\n第二段第一行\n第二段第二行\n\n\n第三段。';
    const r1 = paragraphRange(md, 1);
    const r2 = paragraphRange(md, 2);
    const r3 = paragraphRange(md, 3);
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    expect(r3).not.toBeNull();
    if (r1 !== null) expect(md.slice(r1.start, r1.end)).toBe('第一段內容。');
    if (r2 !== null) expect(md.slice(r2.start, r2.end)).toBe('第二段第一行\n第二段第二行');
    if (r3 !== null) expect(md.slice(r3.start, r3.end)).toBe('第三段。');
    expect(paragraphRange(md, 4)).toBeNull();
    expect(paragraphRange(md, 0)).toBeNull();
  });
});
