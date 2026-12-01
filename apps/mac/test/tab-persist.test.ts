import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { persistTabs, TAB_SAVE_DELAY_MS } from '../src/renderer/tab-persist.js';
import { DEFAULT_VIEW, TabsModel } from '../src/renderer/tabs.js';
import type { PersistedTabs } from '../src/shared/tabs.js';

const work = (id: string) => ({ id, kind: 'article' as const, title: `作品 ${id}` });

function watched(ids: string[] = []) {
  const model = new TabsModel();
  for (const id of ids) model.open(work(id));
  const saves: PersistedTabs[] = [];
  const stop = persistTabs(model, (tabs) => saves.push(tabs));
  const last = () => {
    const tabs = saves.at(-1);
    return tabs && { ids: tabs.items.map((i) => i.id), active: tabs.active };
  };
  return { model, saves, last, stop };
}

describe('persistTabs (QC-164)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes nothing for the tabs it starts with', () => {
    const { saves } = watched(['a']);
    vi.advanceTimersByTime(TAB_SAVE_DELAY_MS * 2);
    expect(saves).toEqual([]);
  });

  it('writes opening, switching, reordering and closing at once', () => {
    const { model, last } = watched();
    model.open(work('a'));
    expect(last()).toEqual({ ids: ['a'], active: 'a' });
    model.open(work('b'));
    expect(last()).toEqual({ ids: ['a', 'b'], active: 'b' });
    model.openInBackground(work('c'));
    expect(last()).toEqual({ ids: ['a', 'b', 'c'], active: 'b' });
    model.activate('a');
    expect(last()).toEqual({ ids: ['a', 'b', 'c'], active: 'a' });
    model.move('c', 0);
    expect(last()).toEqual({ ids: ['c', 'a', 'b'], active: 'a' });
    model.close('a');
    expect(last()).toEqual({ ids: ['c', 'b'], active: 'b' });
    model.reopen();
    expect(last()).toEqual({ ids: ['c', 'a', 'b'], active: 'a' });
    model.closeOthers('a');
    expect(last()).toEqual({ ids: ['a'], active: 'a' });
    model.close('a');
    expect(last()).toEqual({ ids: [], active: null });
  });

  it('waits for titles to settle, then writes them once', () => {
    const { model, saves } = watched(['a']);
    for (const title of ['新', '新標', '新標題']) {
      model.update('a', { title });
      vi.advanceTimersByTime(TAB_SAVE_DELAY_MS - 1);
    }
    expect(saves).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(saves.map((s) => s.items[0]?.title)).toEqual(['新標題']);
  });

  it('writes a waiting title with the next change of tabs, and not again', () => {
    const { model, saves } = watched(['a']);
    model.saveView('a', { ...DEFAULT_VIEW, mode: 'source' });
    expect(saves).toEqual([]);
    model.open(work('b'));
    expect(saves[0]?.items[0]?.mode).toBe('source');
    const count = saves.length;
    vi.advanceTimersByTime(TAB_SAVE_DELAY_MS * 2);
    expect(saves).toHaveLength(count);
  });

  it('writes nothing for a change that is not saved', () => {
    const { model, saves } = watched(['a']);
    model.update('a', { unsaved: true });
    vi.advanceTimersByTime(TAB_SAVE_DELAY_MS * 2);
    expect(saves).toEqual([]);
  });

  it('stops', () => {
    const { model, saves, stop } = watched(['a']);
    model.update('a', { title: '改' });
    stop();
    model.open(work('b'));
    vi.advanceTimersByTime(TAB_SAVE_DELAY_MS * 2);
    expect(saves).toEqual([]);
  });
});
