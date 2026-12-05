import { describe, expect, it } from 'vitest';
import { MAX_PEN_GRAPHEMES, graphemes, planReveal } from '../src/renderer/reveal-plan.js';

const at = (md: string, part: string) => {
  const start = md.indexOf(part);
  return { start, end: start + part.length };
};

describe('planReveal (QC-210)', () => {
  it('narrows a short change to the words that differ and locates them in the written text', () => {
    const before = '三月中旬播种，第七天出芽，第二十天移进大盆。';
    const after = '三月中旬播种，第七天冒出两片子叶，第二十天移进大盆。';
    const md = `# 番茄\n\n${after}\n`;
    const plan = planReveal(before, md, at(md, after));
    expect(plan).toMatchObject({ kind: 'pen', from: '出芽', to: '冒出两片子叶' });
    if (plan.kind !== 'pen') throw new Error('pen');
    expect(md.slice(plan.start, plan.end)).toBe('冒出两片子叶');
    // Up to ten graphemes of context on each side.
    expect(plan.before).toBe('三月中旬播种，第七天');
    expect(plan.after).toBe('，第二十天移进大盆。');
    // Context stops at a line break or Markdown syntax.
    const near = planReveal('早安', '# 题\n\n**早**晚安', { start: 10, end: 12 });
    expect(near).toMatchObject({ kind: 'pen', to: '晚', before: '', after: '安' });
  });

  it('keeps emoji and other multi-unit graphemes whole', () => {
    expect(graphemes('🍅番茄👍🏽')).toEqual(['🍅', '番', '茄', '👍🏽']);
    const md = '我种了🍅，很好。';
    const plan = planReveal('我种了番茄，很好。', md, { start: 0, end: md.length });
    expect(plan).toMatchObject({ kind: 'pen', from: '番茄', to: '🍅' });
  });

  it('falls back to the block mark for paragraphs, Markdown syntax, deletions and long rewrites', () => {
    const one = '今年春天，我在六平米的阳台上种了四棵番茄。';
    const two = '今年春天，阳台只有六平米。\n\n我还是种下了四棵番茄。';
    expect(planReveal(one, two, { start: 0, end: two.length })).toEqual({ kind: 'block' });
    const bold = '今年春天，我在**六平米**的阳台上种了四棵番茄。';
    expect(planReveal(one, bold, { start: 0, end: bold.length })).toEqual({ kind: 'block' });
    const cut = '今年春天，我种了四棵番茄。';
    expect(planReveal(one, cut, { start: 0, end: cut.length })).toEqual({ kind: 'block' });
    const long = `今年春天，${'很长'.repeat(MAX_PEN_GRAPHEMES)}。`;
    expect(planReveal(one, long, { start: 0, end: long.length })).toEqual({ kind: 'block' });
    // 插入 has no original: all of it is new.
    expect(planReveal('', '全新的一段。', { start: 0, end: 6 })).toMatchObject({
      kind: 'pen',
      to: '全新的一段。',
    });
  });
});
