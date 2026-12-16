import { describe, expect, it } from 'vitest';
import { withoutMarks } from '../src/renderer/diff-marks.js';
import { diffSentences } from '../src/renderer/rewrite-diff.js';

const shown = (before: string, after: string) => withoutMarks(diffSentences(before, after));

describe('the comparison without Markdown marks (QC-268)', () => {
  it('leaves out the marks that only style text, on both sides', () => {
    expect(
      shown('# 标题\n\n先装 `pnpm`。**很快**就好。\n', '# 标题\n\n先装好 `pnpm`。**很快**就好。\n'),
    ).toEqual([
      { kind: 'same', text: '标题\n\n' },
      { kind: 'change', before: '先装 pnpm。', after: '先装好 pnpm。', index: 0 },
      { kind: 'same', text: '很快就好。\n' },
    ]);
  });

  it('keeps them where they are the whole change', () => {
    expect(shown('很快就好。', '**很快**就好。')).toEqual([
      { kind: 'change', before: '很快就好。', after: '**很快**就好。', index: 0 },
    ]);
    expect(shown('# 标题\n', '## 标题\n')).toEqual([
      { kind: 'change', before: '# 标题\n', after: '## 标题\n', index: 0 },
    ]);
  });

  it('keeps links, pictures, code blocks, and characters that are not marks', () => {
    const text =
      '见[说明](https://example.com)。\n\n![图](a.png)\n\n3 * 4 # 5\n\n```sh\n# 注释\n```\n';
    expect(withoutMarks([{ kind: 'same', text }])).toEqual([{ kind: 'same', text }]);
  });
});
