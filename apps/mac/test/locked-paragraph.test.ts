import { describe, expect, it } from 'vitest';
import { followRange } from '../src/renderer/locked-paragraph.js';

const P = ['第一步。先澆水。', '第二步。再鬆土。', '第三步。最後施肥。'];
const MD = `${P.join('\n\n')}\n`;
const at = (md: string, text: string) => {
  const start = md.indexOf(text);
  return { start, end: start + text.length };
};
const second = at(MD, '第二步。再鬆土。');
const follow = (after: string) => {
  const r = followRange(MD, after, second);
  return r === null ? null : after.slice(r.start, r.end);
};

describe('the paragraph picked as the target (QC-268)', () => {
  it('stays on it while the text around it changes', () => {
    expect(follow(MD)).toBe('第二步。再鬆土。');
    expect(follow(`新的開頭。\n\n${MD}`)).toBe('第二步。再鬆土。');
    expect(follow(MD.replace('先澆水', '先把土澆透'))).toBe('第二步。再鬆土。');
    expect(follow(MD.replace('最後施肥', '施肥'))).toBe('第二步。再鬆土。');
    expect(follow(`${MD}\n第四步。\n`)).toBe('第二步。再鬆土。');
  });

  it('takes in what is typed or rewritten inside it', () => {
    expect(follow(MD.replace('再鬆土。', '再鬆土。動作要輕。'))).toBe('第二步。再鬆土。動作要輕。');
    expect(follow(MD.replace('第二步。再鬆土。', '接著鬆土。'))).toBe('接著鬆土。');
  });

  it('never moves to a neighbour: gone, split or rewritten across, it lets go', () => {
    expect(follow(`${[P[0], P[2]].join('\n\n')}\n`)).toBeNull();
    expect(follow(MD.replace('第二步。再鬆土。', '第二步。\n\n再鬆土。'))).toBeNull();
    expect(follow('全部重寫。\n')).toBeNull();
    expect(follow('')).toBeNull();
  });
});
