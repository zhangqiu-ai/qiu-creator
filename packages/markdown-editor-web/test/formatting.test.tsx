import { act, createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { MarkdownEditor, type MarkdownEditorHandle } from '../src/MarkdownEditor.js';
import { mount } from './helpers.js';

/*
 * QC-161 M3: the formatting a host toolbar drives (v2 draws its own toolbar,
 * which collapses into 「更多」 by width). The commands are MDXEditor's own, so
 * the Markdown they produce is what its toolbar produced. Marks on a range
 * of text (粗體, 斜體, 底線, 行內程式碼, 連結) need a browser's selection and
 * are checked in e2e (editor-v2.spec).
 */

const settle = () => new Promise((r) => setTimeout(r, 0));

async function editor(markdown: string) {
  const ref = createRef<MarkdownEditorHandle>();
  const changes: string[] = [];
  const m = await mount(
    <MarkdownEditor
      ref={ref}
      markdown={markdown}
      toolbar={false}
      onChange={(md) => changes.push(md)}
    />,
  );
  // The handle is rebuilt as the editor changes (its mode, its selection): read it fresh each time.
  const now = (): MarkdownEditorHandle => {
    const h = ref.current;
    if (h === null) throw new Error('editor did not mount');
    return h;
  };
  const handle = {
    get formatting() {
      return now().formatting;
    },
    getMarkdown: () => now().getMarkdown(),
    requestMode: (mode: 'visual' | 'source') => {
      now().requestMode(mode);
    },
  };
  const run = async (command: Parameters<MarkdownEditorHandle['formatting']['run']>[0]) => {
    await act(async () => {
      now().formatting.run(command);
      await settle();
    });
  };
  const select = async (start: number, end: number) => {
    await act(async () => {
      now().restoreSelection({ start, end });
      await settle();
    });
  };
  return { m, handle, run, select, changes };
}

describe('host formatting (QC-161 M3)', () => {
  it('leaves MDXEditor’s own toolbar out when the host draws one', async () => {
    const { m } = await editor('段落\n');
    expect(m.container.querySelector('.mdxeditor-toolbar')).toBeNull();
    m.unmount();
  });

  it('still draws MDXEditor’s toolbar by default (v1)', async () => {
    const m = await mount(<MarkdownEditor markdown={'段落\n'} onChange={() => undefined} />);
    expect(m.container.querySelector('.mdxeditor-toolbar')).not.toBeNull();
    m.unmount();
  });

  it('is available in the visual editor and not in source mode', async () => {
    const { m, handle } = await editor('第一段\n');
    expect(handle.formatting.getState().available).toBe(true);
    let told = 0;
    const off = handle.formatting.subscribe(() => {
      told += 1;
    });
    act(() => {
      handle.requestMode('source');
    });
    expect(handle.formatting.getState().available).toBe(false);
    expect(told).toBeGreaterThan(0);
    await act(async () => {
      handle.requestMode('visual');
      await settle();
    });
    expect(handle.formatting.getState().available).toBe(true);
    off();
    m.unmount();
  });

  it('turns a block into a heading, a quote and back, like the block menu', async () => {
    const { m, handle, run, select } = await editor('第一段\n\n第二段\n');
    await select(0, 3);
    await run({ block: 'h2' });
    expect(handle.getMarkdown()).toBe('## 第一段\n\n第二段\n');
    expect(handle.formatting.getState().block).toBe('h2');
    await run({ block: 'quote' });
    expect(handle.getMarkdown()).toBe('> 第一段\n\n第二段\n');
    await run({ block: 'paragraph' });
    expect(handle.getMarkdown()).toBe('第一段\n\n第二段\n');
    m.unmount();
  });

  it('makes a list and takes it out again with the same command', async () => {
    const { m, handle, run, select } = await editor('買番茄\n');
    await select(0, 3);
    await run('bullet');
    expect(handle.getMarkdown()).toBe('- 買番茄\n');
    expect(handle.formatting.getState().list).toBe('bullet');
    await run('bullet');
    expect(handle.getMarkdown()).toBe('買番茄\n');
    m.unmount();
  });

  it('inserts a divider and a table, and reports undo', async () => {
    const { m, handle, run, select } = await editor('上面\n');
    await select(0, 2);
    await run('divider');
    expect(handle.getMarkdown()).toContain('---');
    expect(handle.formatting.getState().canUndo).toBe(true);
    await run('undo');
    expect(handle.getMarkdown()).not.toContain('---');
    await run('table');
    // A 3 × 3 table: a header row, the separator row and two more.
    const rows = handle
      .getMarkdown()
      .split('\n')
      .filter((line) => line.startsWith('|'));
    expect(rows).toHaveLength(4);
    expect(rows[1]).toMatch(/^\|\s*-+\s*\|\s*-+\s*\|\s*-+\s*\|$/);
    m.unmount();
  });

  it('leaves ⌥⌘ and a digit to the app, the text unchanged; ⌃⌥ and a digit makes headings', async () => {
    const { m, handle, run, select } = await editor('第一段\n\n第二段\n');
    const root = m.container.querySelector<HTMLElement>('[contenteditable="true"]');
    if (root === null) throw new Error('no editing surface');
    let reached = 0;
    const onWindow = (e: KeyboardEvent) => {
      if (!e.defaultPrevented) reached += 1;
    };
    window.addEventListener('keydown', onWindow);
    const press = async (digit: number, keys: KeyboardEventInit) => {
      await act(async () => {
        root.dispatchEvent(
          new KeyboardEvent('keydown', {
            code: `Digit${String(digit)}`,
            key: String(digit),
            bubbles: true,
            cancelable: true,
            ...keys,
          }),
        );
        await settle();
      });
    };
    await select(0, 3);
    for (const n of [1, 2, 3, 4, 5, 6, 0]) await press(n, { altKey: true, metaKey: true });
    expect(handle.getMarkdown()).toBe('第一段\n\n第二段\n');
    await run({ block: 'h2' });
    await press(0, { altKey: true, metaKey: true });
    expect(handle.getMarkdown()).toBe('## 第一段\n\n第二段\n');
    // Every one of those presses still reached the window, where the app's own keys are read.
    expect(reached).toBe(8);

    await press(1, { altKey: true, ctrlKey: true });
    expect(handle.getMarkdown()).toBe('# 第一段\n\n第二段\n');
    await press(3, { altKey: true, ctrlKey: true, isComposing: true });
    expect(handle.getMarkdown()).toBe('# 第一段\n\n第二段\n');
    await press(0, { altKey: true, ctrlKey: true });
    expect(handle.getMarkdown()).toBe('第一段\n\n第二段\n');
    expect(reached).toBe(9);
    window.removeEventListener('keydown', onWindow);
    m.unmount();
  });

  it('does nothing while read-only', async () => {
    const ref = createRef<MarkdownEditorHandle>();
    const m = await mount(
      <MarkdownEditor
        ref={ref}
        markdown={'固定\n'}
        toolbar={false}
        readOnly
        onChange={() => undefined}
      />,
    );
    const handle = ref.current;
    if (handle === null) throw new Error('editor did not mount');
    expect(handle.formatting.getState().available).toBe(false);
    await act(async () => {
      handle.formatting.run({ block: 'h1' });
      await settle();
    });
    expect(handle.getMarkdown()).toBe('固定\n');
    m.unmount();
  });
});
