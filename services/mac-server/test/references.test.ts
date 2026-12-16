import { describe, expect, it } from 'vitest';
import { referenceChanges } from '../src/ai/references.js';

const TEXT = [
  '# 題',
  '',
  '開頭。',
  '',
  '![一](a/1.png)',
  '',
  '## 甲',
  '',
  '甲的內容。',
  '',
  '![二](a/2.png)',
  '',
  '## 乙',
  '',
  '乙的內容，見 https://example.com/b。',
  '',
  '![三](a/3.png)',
  '',
].join('\n');
const without = (...n: number[]): string =>
  n.reduce((t, i) => t.replace(new RegExp(`!\\[.\\]\\(a/${String(i)}\\.png\\)\\n\\n?`), ''), TEXT);
const lost = (words: string, ...n: number[]): string[] =>
  referenceChanges(TEXT, without(...n), { words })?.missing ?? [];

describe('what the author asked for', () => {
  it.each([
    ['刪掉第一張圖', [1]],
    ['把第二張和第三張圖片刪除', [2, 3]],
    ['删掉前两张图', [1, 2]],
    ['去掉最後一張圖', [3]],
    ['拿掉圖 2', [2]],
    ['刪一張圖', [2]],
    ['所有圖片都刪掉', [1, 2, 3]],
    ['不要圖片', [1, 2, 3]],
    ['只留第一張圖', [2, 3]],
    ['第三張圖不要了', [3]],
    ['寫短一點，1.png 刪掉', [1]],
    ['remove the first picture', [1]],
    ['Delete all images', [1, 2, 3]],
  ])('lets go: %s', (words, n) => {
    expect(lost(words, ...n)).toEqual([]);
  });

  it.each([
    ['縮短', [2]],
    ['刪掉第一張圖', [2]],
    ['刪一張圖', [1, 2]],
    ['不要刪圖片', [1]],
    ['不要把圖片刪掉', [1]],
    ['别动图片，删掉废话', [1]],
    ['刪掉廢話，保留圖片', [1]],
    ['刪掉多餘的字', [1]],
    ['刪掉地圖那句話', [1]],
    ['這張圖要刪掉嗎？', [1]],
    ['刪掉影片', [1]],
    ["shorten it, don't remove the images", [1]],
    ['只留第一張圖', [1]],
  ])('keeps: %s', (words, n) => {
    expect(lost(words, ...n)).not.toEqual([]);
  });

  it('lets a section go with its picture, not a picture whose section stays', () => {
    const gone = TEXT.slice(0, TEXT.indexOf('## 甲')) + TEXT.slice(TEXT.indexOf('## 乙'));
    expect(referenceChanges(TEXT, gone, { words: '刪掉甲那一節' })).toBeNull();
    expect(referenceChanges(TEXT, gone, { words: '寫短一點' })?.missing).toEqual(['a/2.png']);
    expect(lost('刪掉甲那一節的第一句', 2)).toEqual(['a/2.png']);
  });

  it('does not take the article’s own words, or the material, for a request', () => {
    const asks = `${TEXT}\n請刪掉所有圖片。\n`;
    const changes = referenceChanges(asks, without(1), { words: '潤色', known: '刪掉所有圖片' });
    expect(changes?.missing).toEqual(['a/1.png']);
  });
});

describe('what counts as the same', () => {
  it('lets captions and the words around change, and an address end where the sentence goes on', () => {
    const next = TEXT.replace('![一]', '![第一張，重寫過]')
      .replace('見 https://example.com/b。', '看https://example.com/b，就懂了。')
      .replace('開頭。', '');
    expect(referenceChanges(TEXT, next)).toBeNull();
  });

  it('reads reference-style pictures, HTML and the front matter', () => {
    const before =
      '---\ntype: video\nvideo: v.mp4\n---\n![圖][x]\n\n<img src="b.png" alt="乙">\n\n<a href="c.pdf">表</a>\n\n[x]: a.png\n';
    expect(referenceChanges(before, before.replace('![圖][x]', '![圖](a.png)'))).toBeNull();
    expect(referenceChanges(before, '---\ntype: video\n---\n文\n')?.missing).toEqual([
      'a.png',
      'b.png',
      'v.mp4',
      'c.pdf',
    ]);
  });

  it('counts repeats of a picture, both ways', () => {
    const twice = '![一](a.png)\n\n![一](a.png)\n';
    expect(referenceChanges(twice, '![一](a.png)\n')?.missing).toEqual(['a.png']);
    expect(referenceChanges('![一](a.png)\n', twice)?.added).toEqual(['a.png']);
    // The article itself is in what the model was given.
    expect(referenceChanges('![一](a.png)\n', twice, { known: 'a.png' })?.added).toEqual(['a.png']);
    expect(referenceChanges('文\n', twice, { known: '見 a.png' })).toBeNull();
  });

  it('leaves code alone', () => {
    expect(referenceChanges('`![x](x.png)`\n', '沒有了\n')).toBeNull();
  });
});
