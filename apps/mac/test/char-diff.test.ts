import { describe, expect, it } from 'vitest';
import { charDiff, graphemes } from '../src/renderer/char-diff.js';
import { mapRange } from '../src/renderer/conversation-session.js';

describe('charDiff (QC-209)', () => {
  it('marks deleted and inserted Chinese characters, merging neighbours', () => {
    expect(charDiff('今年的紅葉比往年早。', '今年紅葉來得早。')).toEqual([
      { kind: 'same', text: '今年' },
      { kind: 'del', text: '的' },
      { kind: 'same', text: '紅葉' },
      { kind: 'del', text: '比往年' },
      { kind: 'ins', text: '來得' },
      { kind: 'same', text: '早。' },
    ]);
  });

  it('never splits an emoji or a combined character', () => {
    expect(graphemes('👍🏽好')).toEqual(['👍🏽', '好']);
    const runs = charDiff('好👍🏽', '好👍');
    expect(runs).toEqual([
      { kind: 'same', text: '好' },
      { kind: 'del', text: '👍🏽' },
      { kind: 'ins', text: '👍' },
    ]);
  });

  it('handles empty sides', () => {
    expect(charDiff('', '新')).toEqual([{ kind: 'ins', text: '新' }]);
    expect(charDiff('舊', '')).toEqual([{ kind: 'del', text: '舊' }]);
    expect(charDiff('', '')).toEqual([]);
  });
});

describe('mapRange (套用到目前版本)', () => {
  const base = '第一段。\n\n開場那句。\n\n結尾。';
  const range = { start: base.indexOf('開場'), end: base.indexOf('開場') + 5 };

  it('keeps a range whose text did not move', () => {
    const current = base + '\n\n多一段。';
    const r = mapRange(base, current, range);
    expect(current.slice(r.start, r.end)).toBe('開場那句。');
  });

  it('moves a range after an edit before it', () => {
    const current = base.replace('第一段。', '第一段改長了。');
    const r = mapRange(base, current, range);
    expect(current.slice(r.start, r.end)).toBe('開場那句。');
  });

  it('widens to the edit inside the range', () => {
    const current = base.replace('開場那句。', '開場改過的那句。');
    const r = mapRange(base, current, range);
    expect(current.slice(r.start, r.end)).toBe('開場改過的那句。');
  });
});
