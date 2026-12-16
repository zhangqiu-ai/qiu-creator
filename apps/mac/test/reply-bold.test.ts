import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReplyMarkdown } from '../src/renderer/ReplyMarkdown.js';

const html = (text: string): string =>
  renderToStaticMarkup(createElement(ReplyMarkdown, { text, renderText: (v: string) => v }))
    .replace('<div class="yj-md">', '')
    .replace(/<\/div>$/, '');

describe('bold in a reply, beside Chinese punctuation (QC-268)', () => {
  it('is bold with no space around it, as often as it is written', () => {
    expect(html('标题用**“六平米”**开头，再接**“四棵番茄”**就好。')).toBe(
      '<p>标题用<strong>“六平米”</strong>开头，再接<strong>“四棵番茄”</strong>就好。</p>',
    );
    expect(html('先说**结论：**再说原因。')).toBe('<p>先说<strong>结论：</strong>再说原因。</p>');
    expect(html('- 用**《番茄》**作标题')).toContain('用<strong>《番茄》</strong>作标题');
  });

  it('leaves code, escaped marks, sums and an unfinished pair as written', () => {
    expect(html('写成`**“好”**`就行')).toBe('<p>写成<code>**“好”**</code>就行</p>');
    expect(html('```\n他说**“好”**就走\n```')).toContain('他说**“好”**就走');
    expect(html('他说\\*\\*“好”\\*\\*就走')).toBe('<p>他说**“好”**就走</p>');
    expect(html('2 ** 3 ** 4')).toBe('<p>2 ** 3 ** 4</p>');
    expect(html('他说**“好')).toBe('<p>他说**“好</p>');
  });

  it('keeps ordinary bold, and adds nothing to the words', () => {
    expect(html('**光照**比肥料重要')).toBe('<p><strong>光照</strong>比肥料重要</p>');
    expect(html('说**“`搭架`”**要早')).toBe('<p>说<strong>“<code>搭架</code>”</strong>要早</p>');
    expect(html('用**“好”**字')).not.toContain('​');
  });
});
