import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractFrontMatterMediaPaths,
  extractMarkdownImageSrcs,
  fileNameOfPath,
  joinFrontMatter,
  parseInlineSpans,
  parseMarkdownBlocks,
  splitFrontMatter,
} from '../src/lib/markdown.ts';

void describe('splitFrontMatter & joinFrontMatter', async () => {
  await it('round-trips YAML front-matter losslessly', () => {
    const raw = [
      '---',
      'type: image',
      'title: 微信介面改版觀察',
      'images:',
      '  - assets/realistic-wechat-feed.jpg',
      '  - assets/cover.png',
      '---',
      '',
      '這是正文第一段。',
      '',
      '![示意圖](assets/realistic-wechat-feed.jpg)',
      '',
    ].join('\n');

    const { frontMatter, bodyContent } = splitFrontMatter(raw);
    assert.ok(frontMatter.startsWith('---\ntype: image'));
    assert.ok(frontMatter.endsWith('---\n'));
    assert.equal(bodyContent.startsWith('\n這是正文第一段。'), true);
    assert.equal(joinFrontMatter(frontMatter, bodyContent), raw);
  });

  await it('preserves CRLF front-matter verbatim', () => {
    const raw = '---\r\ntype: image\r\n---\r\nHello world';
    const { frontMatter, bodyContent } = splitFrontMatter(raw);
    assert.equal(frontMatter, '---\r\ntype: image\r\n---\r\n');
    assert.equal(bodyContent, 'Hello world');
    assert.equal(joinFrontMatter(frontMatter, bodyContent), raw);
  });

  await it('returns empty frontMatter when document has none (even with horizontal rules)', () => {
    const raw = '# 標題\n\n---\n\n段落內容';
    const { frontMatter, bodyContent } = splitFrontMatter(raw);
    assert.equal(frontMatter, '');
    assert.equal(bodyContent, raw);
    assert.equal(joinFrontMatter(frontMatter, bodyContent), raw);
  });

  await it('extracts media paths from front-matter images and cover', () => {
    const fm = [
      '---',
      'type: image',
      'cover: assets/cover.jpg',
      'images:',
      '  - assets/realistic-wechat-feed.jpg',
      '  - "assets/detail 2.png"',
      '---',
      '',
    ].join('\n');
    assert.deepEqual(extractFrontMatterMediaPaths(fm), [
      'assets/cover.jpg',
      'assets/realistic-wechat-feed.jpg',
      'assets/detail 2.png',
    ]);
  });
});

void describe('parseMarkdownBlocks', async () => {
  await it('parses headings, paragraphs, inline images, blockquotes, lists, code, and rules', () => {
    const md = [
      '# 一級標題',
      '',
      '前言文字 ![封面圖](assets/realistic-wechat-feed.jpg) 後續說明。',
      '',
      '## 二級標題',
      '',
      '> 這是一段引用',
      '',
      '- 項目一',
      '- 項目二',
      '',
      '1. 步驟一',
      '2. 步驟二',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '---',
      '',
      '<img src="assets/inline.png" alt="HTML圖" />',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    assert.deepEqual(blocks, [
      { type: 'heading', level: 1, text: '一級標題' },
      { type: 'paragraph', text: '前言文字' },
      { type: 'image', alt: '封面圖', src: 'assets/realistic-wechat-feed.jpg' },
      { type: 'paragraph', text: '後續說明。' },
      { type: 'heading', level: 2, text: '二級標題' },
      { type: 'blockquote', text: '這是一段引用' },
      { type: 'list', ordered: false, items: ['項目一', '項目二'] },
      { type: 'list', ordered: true, items: ['步驟一', '步驟二'] },
      { type: 'code', language: 'ts', code: 'const x = 1;' },
      { type: 'rule' },
      { type: 'image', alt: 'HTML圖', src: 'assets/inline.png' },
    ]);
  });

  await it('extracts unique image targets from Markdown and HTML', () => {
    const srcs = extractMarkdownImageSrcs(
      '![a](assets/one.jpg) ![b](<assets/two 2.png>) <img src="assets/one.jpg" />',
    );
    assert.deepEqual(srcs, ['assets/one.jpg', 'assets/two 2.png']);
  });
});

void describe('parseInlineSpans & fileNameOfPath', async () => {
  await it('parses bold, italic, code, and links', () => {
    assert.deepEqual(parseInlineSpans('這是 **粗體** 與 `code` 及 [連結](https://example.com)'), [
      { type: 'text', text: '這是 ' },
      { type: 'bold', text: '粗體' },
      { type: 'text', text: ' 與 ' },
      { type: 'code', text: 'code' },
      { type: 'text', text: ' 及 ' },
      { type: 'link', text: '連結', url: 'https://example.com' },
    ]);
  });

  await it('decodes filename cleanly', () => {
    assert.equal(fileNameOfPath('assets/%E6%B8%AC%E8%A9%A6.png?v=1'), '測試.png');
  });
});
