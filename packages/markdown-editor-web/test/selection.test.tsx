import { act, createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MarkdownEditor, type MarkdownEditorHandle } from '../src/MarkdownEditor.js';
import {
  blockNumbers,
  expandToBlocks,
  markdownBlocks,
  rangeForBlockTexts,
} from '../src/selection.js';
import { mount } from './helpers.js';

const MD =
  '# 標題\n\n第一段，**粗體**和[連結](https://example.com)。\n\n第二段。\n\n- 清單一\n- 清單二\n';

describe('Markdown blocks (QC-024 selection)', () => {
  it('lists top-level blocks with offsets and visible text', () => {
    const blocks = markdownBlocks(MD);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'paragraph', 'list']);
    expect(blocks.map((b) => MD.slice(b.start, b.end))).toEqual([
      '# 標題',
      '第一段，**粗體**和[連結](https://example.com)。',
      '第二段。',
      '- 清單一\n- 清單二',
    ]);
    expect(blocks[1]?.text).toBe('第一段，粗體和連結。');
  });

  it('widens a range to whole blocks and a caret to its block', () => {
    const second = MD.indexOf('第二段');
    expect(expandToBlocks(MD, { start: second + 1, end: second + 2 })).toEqual({
      start: second,
      end: second + '第二段。'.length,
    });
    const first = MD.indexOf('第一段');
    const r = expandToBlocks(MD, { start: first + 2, end: second + 1 });
    expect(r && MD.slice(r.start, r.end)).toBe(MD.slice(first, second + '第二段。'.length));
    // A caret on the blank line between blocks picks the next block.
    expect(expandToBlocks(MD, { start: second - 1, end: second - 1 })?.start).toBe(second);
    expect(expandToBlocks('', { start: 0, end: 0 })).toBeNull();
  });

  it('matches rendered blocks by text and prefers the hinted duplicate', () => {
    const md = '同一句。\n\n中間。\n\n同一句。\n';
    const second = md.lastIndexOf('同一句');
    expect(rangeForBlockTexts(md, '同一句。', '同一句。', { start: 2, end: 2 })).toEqual({
      start: second,
      end: second + '同一句。'.length,
    });
    expect(rangeForBlockTexts(md, '同一句。', '中間。')).toEqual({
      start: 0,
      end: md.indexOf('中間。') + 3,
    });
    expect(rangeForBlockTexts(md, '不存在', '不存在')).toBeNull();
  });

  it('numbers the blocks a range covers', () => {
    const first = MD.indexOf('第一段');
    const second = MD.indexOf('第二段');
    expect(blockNumbers(MD, { start: first, end: second + 2 })).toEqual({ first: 2, last: 3 });
  });
});

describe('MarkdownEditor selection range', () => {
  it('reports source-mode selections and widens a caret to its block', async () => {
    const ref = createRef<MarkdownEditorHandle>();
    const onSelectionChange = vi.fn();
    const m = await mount(
      <MarkdownEditor
        ref={ref}
        markdown={MD}
        initialMode="source"
        onChange={() => undefined}
        onSelectionChange={onSelectionChange}
      />,
    );
    const ta = m.container.querySelector('textarea') as HTMLTextAreaElement;
    const second = MD.indexOf('第二段');
    act(() => {
      ta.setSelectionRange(second, second + 2);
      ta.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    expect(ref.current?.getSelectionRange()).toEqual({ start: second, end: second + 2 });
    expect(onSelectionChange).toHaveBeenLastCalledWith({ start: second, end: second + 2 });
    ta.setSelectionRange(second + 1, second + 1);
    expect(ref.current?.getSelectionRange()).toEqual({ start: second, end: second + 4 });
    m.unmount();
  });

  it('maps a visual-mode selection to whole source blocks', async () => {
    const ref = createRef<MarkdownEditorHandle>();
    const m = await mount(<MarkdownEditor ref={ref} markdown={MD} onChange={() => undefined} />);
    const content = m.container.querySelector('.qc-md-editor__content');
    const paragraphs = content?.querySelectorAll(':scope > p') ?? [];
    const p2 = paragraphs[1];
    const target = p2 ? document.createTreeWalker(p2, NodeFilter.SHOW_TEXT).nextNode() : null;
    expect(target).toBeTruthy();
    const range = document.createRange();
    range.setStart(target as Node, 1);
    range.setEnd(target as Node, 2);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    const second = MD.indexOf('第二段');
    expect(ref.current?.getSelectionRange()).toEqual({ start: second, end: second + 4 });
    // A selection outside the editor is not the editor's.
    const outside = document.createElement('p');
    outside.textContent = '外面';
    document.body.appendChild(outside);
    const r2 = document.createRange();
    r2.selectNodeContents(outside);
    sel?.removeAllRanges();
    sel?.addRange(r2);
    expect(ref.current?.getSelectionRange()).toBeNull();
    outside.remove();
    m.unmount();
  });

  it('finds the rendered elements of a source range, and where a selection is (QC-070)', async () => {
    const ref = createRef<MarkdownEditorHandle>();
    const m = await mount(<MarkdownEditor ref={ref} markdown={MD} onChange={() => undefined} />);
    const second = MD.indexOf('第二段');
    const els = ref.current?.blockElements({ start: second, end: second + 4 });
    expect(els?.map((e) => e.textContent)).toEqual(['第二段。']);
    const all = ref.current?.blockElements({ start: 0, end: MD.length });
    expect(all).toHaveLength(4);
    // No selection, or only a caret: nowhere to stand.
    window.getSelection()?.removeAllRanges();
    expect(ref.current?.selectionRect()).toBeNull();
    const text = els?.[0]?.firstChild?.firstChild ?? els?.[0]?.firstChild ?? null;
    const range = document.createRange();
    range.setStart(text as Node, 0);
    range.setEnd(text as Node, 2);
    window.getSelection()?.addRange(range);
    expect(ref.current?.selectionRect()).not.toBeNull();
    m.unmount();
  });

  describe('counts only the blocks with something selected (QC-268)', () => {
    const setup = async (md: string) => {
      const ref = createRef<MarkdownEditorHandle>();
      const m = await mount(<MarkdownEditor ref={ref} markdown={md} onChange={() => undefined} />);
      const root = m.container.querySelector('.qc-md-editor__content') as Element;
      const text = (block: number, last = false): Text => {
        const walk = document.createTreeWalker(
          root.children[block] as Element,
          NodeFilter.SHOW_TEXT,
        );
        let found = walk.nextNode();
        for (let n = found; last && n !== null; n = walk.nextNode()) found = n;
        return found as Text;
      };
      const pick = (from: [Node, number], to: [Node, number]): string | null => {
        const range = document.createRange();
        range.setStart(...from);
        range.setEnd(...to);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        const r = ref.current?.getSelectionRange() ?? null;
        return r === null ? null : md.slice(r.start, r.end);
      };
      return { m, root, text, pick };
    };
    const FIRST = '第一段，**粗體**和[連結](https://example.com)。';
    const LIST = '- 清單一\n- 清單二';

    it('a triple click, ending at the start of the next block', async () => {
      const { m, root, text, pick } = await setup(MD);
      // As Chromium leaves it, and as Lexical puts it a moment later.
      expect(pick([text(1), 0], [root.children[2] as Element, 0])).toBe(FIRST);
      expect(pick([text(1), 0], [text(2), 0])).toBe(FIRST);
      expect(pick([text(0), 0], [text(1), 0])).toBe('# 標題');
      // The next block is a list, then the block itself is one.
      expect(pick([text(2), 0], [text(3), 0])).toBe('第二段。');
      expect(pick([text(3), 0], [text(3, true), 0])).toBe(LIST);
      m.unmount();
    });

    it('a drag from the very end of the block before', async () => {
      const { m, text, pick } = await setup(MD);
      const end = text(1, true);
      expect(pick([end, end.length], [text(2), 3])).toBe('第二段。');
      m.unmount();
    });

    it('two blocks really selected, and a list item with the paragraph before it', async () => {
      const { m, root, text, pick } = await setup(MD);
      expect(pick([text(1), 2], [text(2), 1])).toBe(`${FIRST}\n\n第二段。`);
      expect(pick([text(2), 1], [text(3), 1])).toBe(`第二段。\n\n${LIST}`);
      expect(pick([root, 0], [root, 2])).toBe(`# 標題\n\n${FIRST}`);
      m.unmount();
    });

    it('only the break between two blocks is a caret in the first', async () => {
      const { m, text, pick } = await setup(MD);
      const end = text(1, true);
      expect(pick([end, end.length], [text(2), 0])).toBe(FIRST);
      m.unmount();
    });

    it('a picture is something selected, though it has no text', async () => {
      const md = '第一段。\n\n![圖](https://example.com/a.png)\n\n第二段。\n';
      const { m, root, text, pick } = await setup(md);
      const image = '![圖](https://example.com/a.png)';
      expect(pick([text(0), 0], [root.children[1] as Element, 0])).toBe('第一段。');
      expect(pick([text(0), 0], [text(2), 0])).toBe(`第一段。\n\n${image}`);
      m.unmount();
    });
  });
});
