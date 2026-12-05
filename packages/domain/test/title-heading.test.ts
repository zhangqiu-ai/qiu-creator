import { describe, expect, it } from 'vitest';
import { renameLeadingHeading } from '../src/title-heading.js';

describe('renameLeadingHeading (QC-205)', () => {
  it('renames a first # heading that reads exactly the old title', () => {
    expect(renameLeadingHeading('# 老标题\n\n正文\n', '老标题', '新标题')).toBe(
      '# 新标题\n\n正文\n',
    );
  });

  it('skips front matter and blank lines, keeps CRLF and a closing # run', () => {
    expect(renameLeadingHeading('---\na: 1\n---\n\n\n# 老标题 ##\r\n正文', '老标题', '新')).toBe(
      '---\na: 1\n---\n\n\n# 新 ##\r\n正文',
    );
  });

  it('compares trimmed text, keeps the indent', () => {
    expect(renameLeadingHeading('  #   老标题  \n', ' 老标题 ', '新')).toBe('  #   新\n');
  });

  it('handles a document that is only the heading', () => {
    expect(renameLeadingHeading('# 老标题', '老标题', '新')).toBe('# 新');
  });

  it('leaves a different heading, a lower level or a later heading alone', () => {
    expect(renameLeadingHeading('# 老标题！\n', '老标题', '新')).toBeNull();
    expect(renameLeadingHeading('## 老标题\n', '老标题', '新')).toBeNull();
    expect(renameLeadingHeading('前言\n\n# 老标题\n', '老标题', '新')).toBeNull();
    expect(renameLeadingHeading('#老标题\n', '老标题', '新')).toBeNull();
    expect(renameLeadingHeading('老标题\n===\n', '老标题', '新')).toBeNull();
    expect(renameLeadingHeading('# **老标题**\n', '老标题', '新')).toBeNull();
  });

  it('changes nothing for a blank or unchanged title', () => {
    expect(renameLeadingHeading('# 老标题\n', '老标题', '  ')).toBeNull();
    expect(renameLeadingHeading('# 老标题\n', '老标题', '老标题')).toBeNull();
    expect(renameLeadingHeading('# \n', '', '新')).toBeNull();
  });

  it('does not write a title that would not read back as the heading', () => {
    expect(renameLeadingHeading('# 老标题\n', '老标题', '新 #')).toBeNull();
  });
});
