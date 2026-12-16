import { describe, expect, it } from 'vitest';
import { droppedParts, droppedSections, withLayout } from '../src/ai/content.js';

const POST = [
  '週末在陽台種番茄，把這一季的心得整理給你。',
  '很多人第一年都會遇到同樣的問題。',
  '',
  '🌱 選苗的三個重點：',
  '- 葉子要厚，顏色深綠，莖稈短而粗，這種苗移盆以後恢復得快',
  '- 根部要白，從盆底看得到一點點就好，繞成一團的不要買',
  '',
  '---',
  '',
  '最後把盆土曬兩天，明年春天可以再種一輪。',
].join('\n');

describe('what shortening took away', () => {
  it('lets sentences get shorter, lines move together and the script change', () => {
    const next = [
      '週末陽台種番茄的心得。',
      '',
      '🌱 選苗重點：',
      '- 葉子厚、深綠，莖稈短而粗，恢復得快',
      '- 根部要白，繞成一團的不要買',
      '',
      '盆土晒两天，明年春天可以再种一轮。',
    ].join('\n');
    expect(droppedParts(POST, next)).toEqual([]);
  });

  it('finds an item, a heading and the end', () => {
    expect(droppedParts(POST, POST.replace(/- 根部.*\n/, ''))).toEqual([
      '- 根部要白，從盆底看得到一點點就好，繞成一團的不要買',
    ]);
    expect(droppedParts(POST, POST.replace(/🌱.*\n/u, ''))).toEqual(['🌱 選苗的三個重點：']);
    expect(droppedParts(POST, POST.slice(0, POST.indexOf('最後')))).toEqual([
      '最後把盆土曬兩天，明年春天可以再種一輪。',
    ]);
  });

  it('takes a line broken off with dots as gone, not one the author ended so', () => {
    const line = '- 根部要白，從盆底看得到一點點就好，繞成一團的不要買';
    expect(droppedParts(POST, POST.replace(line, '- 根部要白，從盆底看...'))).toEqual([line]);
    expect(droppedParts(POST, POST.replace(line, '- 根部要白，從盆'))).toEqual([line]);
    expect(droppedParts(POST, POST.replace(line, '- 根部要白'))).toEqual([]);
    const dots = POST.replace(line, '- 根部要白，從盆底看得到一點點就好……');
    expect(droppedParts(dots, dots)).toEqual([]);
  });

  it('puts back blank lines, dividers and emoji where the lines are still there', () => {
    const short = POST.replace('，把這一季的心得整理給你', '');
    const bare = short.replace(/\n+(?:---\n+)?/g, '\n').replace('🌱 ', '');
    expect(bare).not.toContain('---');
    expect(withLayout(POST, bare)).toBe(short);
    expect(withLayout(POST, short)).toBe(short);
    expect(withLayout(POST, '一行就寫完了。')).toBe('一行就寫完了。');
  });

  it('does not judge a translation', () => {
    expect(
      droppedParts(POST, 'Growing tomatoes on the balcony, what one season taught me.'),
    ).toEqual([]);
  });

  const ARTICLE = [
    '# 陽台番茄',
    '',
    '四月開始種，一共四棵小苗。',
    '',
    '## 選苗',
    '',
    '葉子要厚，顏色深綠的比較好。',
    '',
    '根部要白，不要繞成一團。',
    '',
    '## 澆水',
    '',
    '每天早上澆一次，下雨天就不澆。',
    '',
    '## 收成',
    '',
    '七月開始採收，紅透再摘。',
    '',
    '最後把盆土曬兩天，明年再種一輪。',
  ].join('\n');

  it('lets an article lose a paragraph, not a section or its end', () => {
    expect(droppedSections(ARTICLE, ARTICLE.replace('根部要白，不要繞成一團。\n\n', ''))).toEqual(
      [],
    );
    const gone = ARTICLE.replace('## 澆水\n\n每天早上澆一次，下雨天就不澆。\n\n', '');
    expect(droppedSections(ARTICLE, gone)).toEqual(['## 澆水']);
    expect(droppedSections(ARTICLE, ARTICLE.slice(0, ARTICLE.indexOf('## 收成')))).toHaveLength(1);
    const plain = ARTICLE.replace(/^#+ .*\n\n/gm, '');
    expect(droppedSections(plain, plain.slice(0, plain.indexOf('七月')))).toHaveLength(1);
  });
});
