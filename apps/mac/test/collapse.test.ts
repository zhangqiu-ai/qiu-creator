import { describe, expect, it } from 'vitest';
import {
  collapseAt,
  collapseSteps,
  contentWidth,
  type FitGroup,
  type FitMetrics,
} from '../src/renderer/ui/collapse.js';

/*
 * QC-161 M2-2: the adaptive toolbar collapses only when its content does not
 * fit, in the order of DESIGN.md 「自適應收合」: spacing, icons only, 更多,
 * then whole groups wrap. Widths here are round numbers standing in for the
 * measured ones.
 */

const metrics: FitMetrics = { itemGap: 2, groupGap: 8, tightGroupGap: 2, separator: 1, more: 28 };

// undo redo | 段落 | B I U | • 1. | 🔗 ＋插入
const editor: FitGroup[] = [
  {
    id: 'history',
    items: [
      { id: 'undo', full: 28 },
      { id: 'redo', full: 28 },
    ],
  },
  { id: 'block', items: [{ id: 'paragraph', full: 64, icon: 28, iconRank: 1 }] },
  {
    id: 'marks',
    items: [
      { id: 'bold', full: 28, moreRank: 5 },
      { id: 'italic', full: 28, moreRank: 6 },
      { id: 'underline', full: 28, moreRank: 1 },
    ],
  },
  {
    id: 'lists',
    items: [
      { id: 'bullets', full: 28, moreRank: 3 },
      { id: 'numbers', full: 28, moreRank: 2 },
    ],
  },
  {
    id: 'insert',
    items: [
      { id: 'link', full: 28, moreRank: 4 },
      { id: 'insert', full: 56, icon: 28, iconRank: 2 },
    ],
  },
];

const none = { tight: false, iconOnly: new Set<string>(), inMore: new Set<string>() };
const natural = contentWidth(editor, metrics, none);

describe('contentWidth', () => {
  it('adds items, gaps inside groups and separators with their gaps', () => {
    // items 28*2 + 64 + 28*3 + 28*2 + 28 + 56 = 344; inside gaps 2*(1+0+2+1+1) = 10;
    // 4 separators of 1 + 2*8.
    expect(natural).toBe(344 + 10 + 4 * 17);
  });
});

describe('collapseAt', () => {
  it('collapses nothing while the content fits with a pixel to spare', () => {
    const s = collapseAt(natural + 1, editor, metrics);
    expect(s.step).toBe(0);
    expect(s.tight).toBe(false);
    expect(s.inMore).toEqual([]);
  });

  it('shrinks the spacing first, as soon as that pixel is missing', () => {
    const s = collapseAt(natural, editor, metrics);
    expect(s.step).toBe(1);
    expect(s.tight).toBe(true);
    expect([...s.iconOnly]).toEqual([]);
    expect(s.previousWidth).toBe(natural);
  });

  it('then drops labels, in rank order, before anything moves into 更多', () => {
    const tight = contentWidth(editor, metrics, { ...none, tight: true });
    const one = collapseAt(tight, editor, metrics);
    expect([...one.iconOnly]).toEqual(['paragraph']);
    expect(one.inMore).toEqual([]);
    const both = collapseAt(one.width, editor, metrics);
    expect([...both.iconOnly]).toEqual(['paragraph', 'insert']);
    expect(both.inMore).toEqual([]);
  });

  it('then moves items into 更多 by rank, listed in toolbar order', () => {
    const icons = collapseAt(
      contentWidth(editor, metrics, {
        tight: true,
        iconOnly: new Set(['paragraph', 'insert']),
        inMore: new Set(),
      }),
      editor,
      metrics,
    );
    // The first move also adds the 更多 button, so it saves nothing on its own here.
    expect(icons.inMore).toEqual(['underline', 'numbers']);
    expect(icons.iconOnly).toEqual(new Set(['paragraph', 'insert']));
    const rankOrder = ['underline', 'numbers', 'bullets', 'link', 'bold', 'italic'];
    const toolbarOrder = ['bold', 'italic', 'underline', 'bullets', 'numbers', 'link'];
    for (const width of [220, 200, 180, 160]) {
      const s = collapseAt(width, editor, metrics);
      const moved = rankOrder.slice(0, s.inMore.length);
      expect(s.inMore).toEqual(toolbarOrder.filter((id) => moved.includes(id)));
    }
  });

  it('chooses the least collapsed state that fits: the previous step did not', () => {
    for (let width = natural + 20; width > 60; width -= 3) {
      const s = collapseAt(width, editor, metrics);
      if (!s.wraps) expect(s.width).toBeLessThanOrEqual(width - 1);
      if (s.step > 0) expect(s.previousWidth ?? 0).toBeGreaterThan(width - 1);
    }
  });

  it('takes steps in order as the container narrows, and wraps only last', () => {
    let last = 0;
    for (let width = natural + 20; width > 40; width -= 1) {
      const s = collapseAt(width, editor, metrics);
      expect(s.step).toBeGreaterThanOrEqual(last);
      last = s.step;
    }
    const narrowest = collapseAt(40, editor, metrics);
    expect(narrowest.step).toBe(collapseSteps(editor).length);
    expect(narrowest.wraps).toBe(true);
  });

  it('never moves or shortens items without a rank', () => {
    const s = collapseAt(10, editor, metrics);
    for (const id of ['undo', 'redo', 'paragraph', 'insert']) expect(s.inMore).not.toContain(id);
  });
});

describe('collapseSteps', () => {
  it('orders spacing, then icon ranks, then 更多 ranks', () => {
    expect(collapseSteps(editor)).toEqual([
      { kind: 'tight' },
      { kind: 'icon', id: 'paragraph' },
      { kind: 'icon', id: 'insert' },
      { kind: 'more', id: 'underline' },
      { kind: 'more', id: 'numbers' },
      { kind: 'more', id: 'bullets' },
      { kind: 'more', id: 'link' },
      { kind: 'more', id: 'bold' },
      { kind: 'more', id: 'italic' },
    ]);
  });

  it('skips the icon step for an item with no icon to fall back to', () => {
    expect(collapseSteps([{ id: 'g', items: [{ id: 'a', full: 40, iconRank: 1 }] }])).toEqual([
      { kind: 'tight' },
    ]);
  });
});
