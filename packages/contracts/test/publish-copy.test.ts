import { describe, expect, it } from 'vitest';
import { publishCopy } from '../src/publish-copy.js';

const tagsOf = (...tags: string[]) => publishCopy({ title: '', tags }).tags;
const allOf = (title: string, summary: string | null, ...tags: string[]) =>
  publishCopy({ title, summary, tags }).all;

describe('copying publish fields (QC-283)', () => {
  it('writes tags as topics with one # each, a space between', () => {
    expect(tagsOf('露營', '新手')).toBe('#露營 #新手');
    expect(tagsOf('#露營', '＃新手', '##裝備')).toBe('#露營 #新手 #裝備');
  });

  it('takes spaces out of a tag, and skips empty and repeated ones', () => {
    expect(tagsOf(' 露營 裝備 ', 'city\u3000walk\u200b')).toBe('#露營裝備 #citywalk');
    expect(tagsOf('', ' ', '#', '露營', '#露營', '露 營', 'Vlog', 'vlog')).toBe('#露營 #Vlog');
    expect(tagsOf('C#', '👨‍👩‍👧')).toBe('#C# #👨‍👩‍👧');
    expect(tagsOf()).toBe('');
  });

  it('copies the title and the description as written, however long', () => {
    const summary = `  第一行 \n\n\n第二行 #露營\n${'長'.repeat(3000)}\n`;
    expect(publishCopy({ title: ' 週末露營 ', summary, tags: [] })).toMatchObject({
      title: ' 週末露營 ',
      summary,
    });
    expect(publishCopy({ title: ' \n', summary: ' \n ', tags: [' '] })).toEqual({
      title: '',
      summary: '',
      tags: '',
      all: '',
    });
  });

  it('does not copy the name of a work that has no title yet', () => {
    expect(publishCopy({ title: '未命名', summary: '描述', tags: [] })).toMatchObject({
      title: '',
      all: '描述',
    });
    expect(allOf('未命名的湖', null)).toBe('未命名的湖');
  });

  it('puts all three together, one blank line between, without the empty ones', () => {
    expect(allOf('標題', '描述', '露營', '新手')).toBe('標題\n\n描述\n\n#露營 #新手');
    expect(allOf('標題', null, '露營')).toBe('標題\n\n#露營');
    expect(allOf('標題', '  ', '露營')).toBe('標題\n\n#露營');
    expect(allOf('', '描述')).toBe('描述');
    expect(publishCopy({ title: '標題', tags: [] }).all).toBe('標題');
    expect(allOf('標題\n', '\n\n  一\n\n\n二\r\n\n', '露營')).toBe('標題\n\n  一\n\n\n二\n\n#露營');
  });

  it('leaves out of all the tags the description already has, and only those', () => {
    expect(allOf('標題', '出發！#露營 ＃新手，走', '露營', '新手', '裝備')).toBe(
      '標題\n\n出發！#露營 ＃新手，走\n\n#裝備',
    );
    expect(allOf('標題', '好玩#露營', '露營')).toBe('標題\n\n好玩#露營');
    expect(allOf('標題', '#VLOG', 'vlog')).toBe('標題\n\n#VLOG');
    // A longer topic, the bare word and a link's # are not the tag.
    for (const summary of [
      '#露營新手',
      '露營',
      'https://a.example/#露營',
      'https://a.example/#camp',
    ])
      expect(allOf('', summary, '露營', 'camp')).toBe(`${summary}\n\n#露營 #camp`);
    expect(allOf('', '#C++ 入門', 'C++', 'C')).toBe('#C++ 入門\n\n#C');
    expect(allOf('', '去 #city-walk 吧', 'city-walk', '(a/b)')).toBe('去 #city-walk 吧\n\n#(a/b)');
    // Copying the tags alone still gives every one.
    expect(publishCopy({ title: '', summary: '#露營', tags: ['露營'] }).tags).toBe('#露營');
  });
  it('what the phone hands over for a video on 小紅書: its own description, a placeholder name left out', () => {
    // A video's text on 小紅書 is the work's description, which the phone passes as the summary.
    expect(
      publishCopy({ title: '薄荷修剪教程', summary: '三步剪出分枝 #薄荷', tags: ['薄荷', '阳台'] }),
    ).toEqual({
      title: '薄荷修剪教程',
      summary: '三步剪出分枝 #薄荷',
      tags: '#薄荷 #阳台',
      all: '薄荷修剪教程\n\n三步剪出分枝 #薄荷\n\n#阳台',
    });
    // No description yet: the title and tags still copy, the description has nothing.
    expect(publishCopy({ title: '薄荷修剪教程', summary: '', tags: ['薄荷'] })).toEqual({
      title: '薄荷修剪教程',
      summary: '',
      tags: '#薄荷',
      all: '薄荷修剪教程\n\n#薄荷',
    });
    // A work still named 「未命名」 copies no title; the description and tags remain.
    expect(publishCopy({ title: '未命名', summary: '三步剪出分枝', tags: ['薄荷'] })).toEqual({
      title: '',
      summary: '三步剪出分枝',
      tags: '#薄荷',
      all: '三步剪出分枝\n\n#薄荷',
    });
  });
});
