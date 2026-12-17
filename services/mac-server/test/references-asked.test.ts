import { describe, expect, it } from 'vitest';
import { keepLine, lengthAsked, stillThere } from '../src/ai/references.js';

const TEXT = '![甲](media/a.png)\n\n[乙](https://example.com/b)\n\n![丙](media/c.png)';
const ALL = ['media/a.png', 'media/c.png', 'https://example.com/b'];

describe('what was asked to go and is still there', () => {
  it.each([
    ['吧全文缩短到300字删掉所有图片和连接', ALL],
    ['刪掉所有圖片和連結', ALL],
    ['不要圖片', ['media/a.png', 'media/c.png']],
    ['刪掉第一張圖', ['media/a.png']],
    ['delete all the links', ['https://example.com/b']],
    ['刪掉圖片說明', []],
    ['刪掉圖片下面那句', []],
    ['刪掉多餘的圖片', []],
    ['縮短，不要刪圖片', []],
    ['圖片可以刪嗎？', []],
    ['縮短到 300 字', []],
    ['刪掉連接手機那一段', []],
  ])('%s', (words, targets) => {
    expect(stillThere(TEXT, TEXT, words)).toEqual(targets);
    expect(stillThere(TEXT, '都刪了', words)).toEqual([]);
  });

  it('does not tell the model to keep what is to go', () => {
    expect(keepLine(TEXT, '刪掉所有圖片').join('\n')).toMatch(
      /要求刪掉.*「media\/a\.png」.*\n.*每一個都要留/u,
    );
    expect(keepLine(TEXT)).toHaveLength(1);
  });

  it.each([
    ['縮短到300字', { chars: 300, most: false }],
    ['縮短到 1,200 字', { chars: 1200, most: false }],
    ['不要超过60字', { chars: 60, most: true }],
    ['三百字以內', { chars: 300, most: true }],
    ['扩写成八百字左右', { chars: 800, most: false }],
    ['這 300 字改順一點', null],
    ['縮短一點', null],
  ])('reads the length in %s', (words, length) => {
    expect(lengthAsked(words)).toEqual(length);
  });
});
