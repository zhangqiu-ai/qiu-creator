import { describe, expect, it } from 'vitest';
import { SIDE_KEY, SideStore, V2_SIDE } from '../src/renderer/editor-side.js';
import { MODES_KEPT, MODES_KEY, summary, WorkFrameStore } from '../src/renderer/work-v2.js';

/*
 * QC-161 M2-4: the v2 work frame's store (each work's mode, remembered; what
 * the editor and the preview report) and the v2 inspector (380, 320–480, a
 * drawer in 適配 and 發布, kept apart from v1's sidebar).
 */

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('WorkFrameStore', () => {
  it('opens every work in 創作 and remembers each one’s mode', () => {
    const store = memory();
    const a = new WorkFrameStore(store);
    expect(a.mode('w1')).toBe('create');
    a.setMode('w1', 'adapt');
    a.setMode('w2', 'publish');
    const b = new WorkFrameStore(store);
    expect(b.mode('w1')).toBe('adapt');
    expect(b.mode('w2')).toBe('publish');
    expect(b.mode('w3')).toBe('create');
  });

  it('keeps the newest works only', () => {
    const store = memory();
    const a = new WorkFrameStore(store);
    for (let i = 0; i <= MODES_KEPT; i += 1) a.setMode(`w${String(i)}`, 'adapt');
    const saved = JSON.parse(store.map.get(MODES_KEY) ?? '[]') as unknown[];
    expect(saved).toHaveLength(MODES_KEPT);
    expect(new WorkFrameStore(store).mode('w0')).toBe('create');
    expect(new WorkFrameStore(store).mode(`w${String(MODES_KEPT)}`)).toBe('adapt');
  });

  it('survives a broken saved value', () => {
    const store = memory();
    store.setItem(MODES_KEY, '{not json');
    expect(new WorkFrameStore(store).mode('w1')).toBe('create');
    store.setItem(
      MODES_KEY,
      JSON.stringify([
        ['w1', 'sideways'],
        ['w2', 'publish'],
      ]),
    );
    const s = new WorkFrameStore(store);
    expect(s.mode('w1')).toBe('create');
    expect(s.mode('w2')).toBe('publish');
  });

  it('tells its listeners only about real changes', () => {
    const s = new WorkFrameStore(null);
    let n = 0;
    s.subscribe(() => {
      n += 1;
    });
    const report = {
      words: 10,
      revision: 2,
      save: 'saved',
      status: 'drafting',
      readOnly: false,
    } as const;
    s.setReport('w1', report);
    s.setReport('w1', { ...report });
    s.setMode('w1', 'create');
    expect(n).toBe(1);
    s.setPlatforms('w1', [
      { platform: 'wechat_mp', filled: 4, total: 4, over: false, conflict: false },
    ]);
    s.setPlatforms('w1', [
      { platform: 'wechat_mp', filled: 4, total: 4, over: false, conflict: false },
    ]);
    expect(n).toBe(2);
  });

  it('hands each platform request to the preview once, by its number', () => {
    const s = new WorkFrameStore(null);
    expect(s.ask('w1')).toBeNull();
    s.askPlatform('w1', 'douyin');
    const first = s.ask('w1');
    s.askPlatform('w1', 'douyin');
    expect(s.ask('w1')?.seq).toBeGreaterThan(first?.seq ?? 0);
  });

  it('counts what is ready for 發布 (full, not over, no conflict)', () => {
    expect(
      summary([
        { platform: 'wechat_mp', filled: 4, total: 4, over: false, conflict: false },
        { platform: 'xiaohongshu', filled: 3, total: 3, over: true, conflict: false },
        { platform: 'douyin', filled: 1, total: 4, over: false, conflict: false },
        { platform: 'wechat_channels', filled: 4, total: 4, over: false, conflict: true },
      ]),
    ).toEqual({ done: 1, todo: 3, over: 1 });
  });
});

describe('the v2 inspector (SideStore)', () => {
  it('starts closed on AI, 380 wide, under its own key', () => {
    const store = memory();
    store.setItem(SIDE_KEY, JSON.stringify({ open: true, tab: 'preview', width: 600 }));
    const side = new SideStore(store, true);
    const s = side.getSnapshot();
    expect(s.prefs).toEqual({ open: false, tab: 'ai', width: 380 });
    side.show('props');
    expect(JSON.parse(store.map.get(V2_SIDE.key) ?? '{}')).toEqual({
      open: true,
      tab: 'props',
      width: 380,
    });
    // v1's sidebar is left as it was.
    expect(JSON.parse(store.map.get(SIDE_KEY) ?? '{}')).toEqual({
      open: true,
      tab: 'preview',
      width: 600,
    });
  });

  it('keeps the width between 320 and 480', () => {
    const side = new SideStore(null, true);
    side.measure(1400);
    side.resize(600);
    expect(side.getSnapshot().prefs.width).toBe(480);
    side.resize(330);
    expect(side.getSnapshot().prefs.width).toBe(330);
    side.resize(300);
    expect(side.getSnapshot().prefs.width).toBe(320);
  });

  it('is a drawer in 適配 and 發布, docked again in 創作', () => {
    const side = new SideStore(null, true);
    side.measure(1400);
    expect(side.getSnapshot().drawer).toBe(false);
    // QC-215: in 適配 and 發布 it docks from 960 wide (no field covered), a drawer below that.
    side.setForcedDrawer(true);
    expect(side.getSnapshot().drawer).toBe(false);
    side.measure(959);
    expect(side.getSnapshot().drawer).toBe(true);
    side.measure(960);
    expect(side.getSnapshot().drawer).toBe(false);
    side.measure(900);
    expect(side.getSnapshot().drawer).toBe(true);
    side.setForcedDrawer(false);
    side.measure(1400);
    expect(side.getSnapshot().drawer).toBe(false);
  });

  it('turns into a drawer when the work area is too narrow for it and 480 of text', () => {
    const side = new SideStore(null, true);
    side.measure(320 + 480);
    expect(side.getSnapshot().drawer).toBe(false);
    side.measure(320 + 479);
    expect(side.getSnapshot().drawer).toBe(true);
  });

  it('leaves v1’s sidebar as it was', () => {
    const side = new SideStore(null);
    expect(side.getSnapshot().prefs).toEqual({ open: true, tab: 'preview', width: 520 });
    side.setForcedDrawer(true);
    side.measure(1400);
    expect(side.getSnapshot().drawer).toBe(false);
  });
});
