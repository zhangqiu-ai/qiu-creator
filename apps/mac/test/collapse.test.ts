import { describe, expect, it } from 'vitest';
import {
  collapseAt,
  collapseOrderProblems,
  type CollapseSpec,
} from '../src/renderer/ui/collapse.js';

/*
 * QC-161 M2-2: the adaptive toolbar collapses by its container's width in
 * the order of DESIGN.md 「自適應收合」: spacing, icons only, 更多, wrap.
 * The editor toolbar's steps are board 04 ③ (<700, <560, <440).
 */

const editor: CollapseSpec = {
  tightBelow: 760,
  items: [
    { id: 'undo', hasIcon: true },
    { id: 'redo', hasIcon: true },
    { id: 'paragraph', hasIcon: true },
    { id: 'bold', hasIcon: true, moreBelow: 440 },
    { id: 'italic', hasIcon: true, moreBelow: 440 },
    { id: 'underline', hasIcon: true, moreBelow: 700 },
    { id: 'bullets', hasIcon: true, moreBelow: 560 },
    { id: 'numbers', hasIcon: true, moreBelow: 700 },
    { id: 'link', hasIcon: true, moreBelow: 560 },
    { id: 'insert', hasIcon: true },
  ],
};

const actions: CollapseSpec = {
  tightBelow: 640,
  items: [
    { id: 'improve', hasIcon: true, iconOnlyBelow: 560 },
    { id: 'sync', hasIcon: true, iconOnlyBelow: 560, moreBelow: 360 },
    { id: 'history', hasIcon: true, moreBelow: 420 },
  ],
};

describe('collapseAt', () => {
  it('keeps everything with full spacing when there is room', () => {
    const s = collapseAt(800, editor);
    expect(s.tight).toBe(false);
    expect(s.inMore).toEqual([]);
    expect([...s.iconOnly]).toEqual([]);
  });

  it('shrinks the spacing first, before anything moves', () => {
    const s = collapseAt(720, editor);
    expect(s.tight).toBe(true);
    expect(s.inMore).toEqual([]);
  });

  it('moves items into 更多 in the board order, listed in toolbar order', () => {
    expect(collapseAt(699, editor).inMore).toEqual(['underline', 'numbers']);
    expect(collapseAt(559, editor).inMore).toEqual(['underline', 'bullets', 'numbers', 'link']);
    expect(collapseAt(439, editor).inMore).toEqual([
      'bold',
      'italic',
      'underline',
      'bullets',
      'numbers',
      'link',
    ]);
  });

  it('never moves undo, redo, paragraph or insert', () => {
    const kept = ['undo', 'redo', 'paragraph', 'insert'];
    for (const width of [160, 300, 439])
      expect(collapseAt(width, editor).inMore.filter((id) => kept.includes(id))).toEqual([]);
  });

  it('shows labelled items as icons before they move into 更多', () => {
    expect([...collapseAt(600, actions).iconOnly]).toEqual([]);
    expect([...collapseAt(559, actions).iconOnly]).toEqual(['improve', 'sync']);
    const narrow = collapseAt(359, actions);
    expect(narrow.inMore).toEqual(['sync', 'history']);
    expect([...narrow.iconOnly]).toEqual(['improve']);
  });

  it('never makes an item without an icon icon-only', () => {
    const s = collapseAt(100, { items: [{ id: 'x', hasIcon: false, iconOnlyBelow: 500 }] });
    expect([...s.iconOnly]).toEqual([]);
  });
});

describe('collapseOrderProblems', () => {
  it('accepts the gallery toolbars', () => {
    expect(collapseOrderProblems(editor)).toEqual([]);
    expect(collapseOrderProblems(actions)).toEqual([]);
  });

  it('flags a step that comes before the spacing', () => {
    expect(
      collapseOrderProblems({
        tightBelow: 500,
        items: [{ id: 'a', hasIcon: true, moreBelow: 600 }],
      }),
    ).toHaveLength(1);
  });

  it('flags an item that moves into 更多 before it shows as an icon', () => {
    expect(
      collapseOrderProblems({
        tightBelow: 900,
        items: [{ id: 'a', hasIcon: true, iconOnlyBelow: 400, moreBelow: 600 }],
      }),
    ).toEqual(['a: moves into More before it shows as an icon']);
  });
});
