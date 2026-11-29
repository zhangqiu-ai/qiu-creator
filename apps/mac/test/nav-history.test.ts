import { translator } from '@qiu-creator/i18n';
import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';
import { menuTemplate } from '../src/main/menu.js';
import type { TabCommand } from '../src/shared/bridge.js';
import { HISTORY_MAX, HISTORY_MENU_MAX, NavHistory } from '../src/renderer/nav-history.js';
import { placeKey, type Place } from '../src/renderer/app-places.js';
import { TabsModel } from '../src/renderer/tabs.js';

/* QC-141 前進／後退 (PT-20261129-004): the history's rules, the places' keys and the 前往 menu. */

const page = (name: Exclude<Place, { kind: 'work' | 'asset' }>['page']): Place => ({
  kind: 'page',
  page: name,
});
const work = (id: string, tabIndex = 0): Place => ({
  kind: 'work',
  id,
  workKind: 'article',
  title: `作品 ${id}`,
  tabIndex,
});
const keys = (h: NavHistory<Place>) => h.getSnapshot().entries.map((e) => placeKey(e.place));

function historyOf(...places: Place[]): NavHistory<Place> {
  const h = new NavHistory<Place>(placeKey);
  for (const p of places) h.visit(p);
  return h;
}

describe('NavHistory', () => {
  it('starts with nothing to go back or forward to', () => {
    const h = historyOf(page('library'));
    expect(h.getSnapshot().back).toBe(-1);
    expect(h.getSnapshot().forward).toBe(-1);
  });

  it('records each new place, and the same place twice in a row only once', () => {
    const h = historyOf(page('library'), work('a'), work('b'), work('b'), work('a'));
    expect(keys(h)).toEqual(['library:all', 'work:a', 'work:b', 'work:a']);
    expect(h.getSnapshot().back).toBe(2);
  });

  it('refreshes the current entry when the same place changes (a new title)', () => {
    const h = historyOf(work('a'));
    h.visit({ ...work('a'), title: '新標題' } as Place);
    const current = h.current?.place;
    expect(current?.kind === 'work' ? current.title : null).toBe('新標題');
    expect(h.getSnapshot().entries).toHaveLength(1);
  });

  it('goes back and forward; a new place drops the steps ahead', () => {
    const h = historyOf(page('library'), page('assets'), page('imports'));
    h.go(h.target('back'));
    h.go(h.target('back'));
    expect(h.getSnapshot().index).toBe(0);
    expect(h.getSnapshot().forward).toBe(1);
    // Showing the place the history went to is not a new step.
    h.visit(page('library'));
    expect(keys(h)).toEqual(['library:all', 'assets:', 'imports']);
    h.visit(page('settings'));
    expect(keys(h)).toEqual(['library:all', 'settings']);
    expect(h.getSnapshot().forward).toBe(-1);
  });

  it(`keeps at most ${String(HISTORY_MAX)} entries, dropping the oldest`, () => {
    const h = new NavHistory<Place>(placeKey);
    for (let i = 0; i < HISTORY_MAX + 7; i++) h.visit(work(String(i)));
    const snap = h.getSnapshot();
    expect(snap.entries).toHaveLength(HISTORY_MAX);
    expect(placeKey(snap.entries[0]?.place ?? page('ai'))).toBe('work:7');
    expect(snap.index).toBe(HISTORY_MAX - 1);
  });

  it('skips works deleted for good, and lists them greyed', () => {
    const h = historyOf(page('library'), work('gone'), page('assets'));
    h.markGone((p) => p.kind === 'work' && p.id === 'gone');
    expect(h.getSnapshot().back).toBe(0);
    const listed = h.list('back');
    expect(listed.map((r) => [placeKey(r.entry.place), r.entry.gone])).toEqual([
      ['work:gone', true],
      ['library:all', false],
    ]);
    // Visiting it again (restored elsewhere) is a normal step once more.
    h.visit(work('gone'));
    expect(h.current?.gone).toBe(false);
  });

  it(`lists at most ${String(HISTORY_MENU_MAX)} entries, nearest first`, () => {
    const h = new NavHistory<Place>(placeKey);
    for (let i = 0; i < 15; i++) h.visit(work(String(i)));
    const back = h.list('back');
    expect(back).toHaveLength(HISTORY_MENU_MAX);
    expect(back[0]?.index).toBe(13);
    expect(h.list('forward')).toEqual([]);
  });

  it('remembers where a page was scrolled with its entry, not as a step', () => {
    const h = historyOf(page('library'));
    let emitted = 0;
    h.subscribe(() => {
      emitted += 1;
    });
    h.setScroll({ box: 'page__scroll', top: 420 });
    h.visit(page('assets'));
    expect(h.at(0)?.scroll).toEqual({ box: 'page__scroll', top: 420 });
    expect(h.at(1)?.scroll).toBeNull();
    expect(emitted).toBe(1);
  });
});

describe('places', () => {
  it('a library scope, a project and 素材庫 of a project are different places', () => {
    expect(placeKey({ kind: 'page', page: 'library', scope: { kind: 'trash' } })).toBe(
      'library:trash',
    );
    expect(placeKey({ kind: 'page', page: 'library', scope: { kind: 'project', id: 'p1' } })).toBe(
      'library:project:p1',
    );
    expect(placeKey({ kind: 'page', page: 'assets', projectId: 'p1' })).toBe('assets:p1');
  });

  it('paging through the viewer and 設定 sections are one step each', () => {
    expect(placeKey({ kind: 'asset', id: 'a1', name: 'a.png' })).toBe(
      placeKey({ kind: 'asset', id: 'a2', name: 'b.png' }),
    );
    expect(placeKey({ kind: 'page', page: 'settings', section: 'ai' })).toBe(
      placeKey({ kind: 'page', page: 'settings' }),
    );
  });
});

describe('a closed tab reopened where it was', () => {
  it('goes back to its old index and flashes', () => {
    const m = new TabsModel();
    for (const id of ['a', 'b', 'c']) m.open({ id, kind: 'article', title: id });
    m.close('b');
    m.openAt({ id: 'b', kind: 'article', title: 'b' }, 1);
    expect(m.tabs.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(m.active?.id).toBe('b');
    expect(m.getSnapshot().flashId).toBe('b');
    // An index past the end puts it last; an open work is only focused.
    m.close('c');
    m.openAt({ id: 'c', kind: 'article', title: 'c' }, 9);
    m.openAt({ id: 'a', kind: 'article', title: 'a' }, 2);
    expect(m.tabs.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(m.active?.id).toBe('a');
  });
});

describe('前往 in the menu bar', () => {
  const items = (
    locale: 'zh-Hant' | 'zh-Hans' | 'en',
    nav?: { back: boolean; forward: boolean },
    sent: TabCommand[] = [],
  ) => {
    const all: MenuItemConstructorOptions[] = [];
    const top = menuTemplate(translator(locale), 'qiu-creator', {
      devTools: false,
      onTabCommand: (c) => sent.push(c),
      nav,
    });
    const walk = (list: MenuItemConstructorOptions[]) => {
      for (const item of list) {
        all.push(item);
        if (Array.isArray(item.submenu)) walk(item.submenu);
      }
    };
    walk(top);
    return { top, all };
  };
  const byId = (list: MenuItemConstructorOptions[], id: string) => list.find((i) => i.id === id);

  it('has 後退 ⌘[ and 前進 ⌘] under 前往, after 顯示, in three languages', () => {
    const labels = {
      'zh-Hant': ['前往', '後退', '前進'],
      'zh-Hans': ['前往', '后退', '前进'],
      en: ['Go', 'Back', 'Forward'],
    };
    for (const locale of ['zh-Hant', 'zh-Hans', 'en'] as const) {
      const { top, all } = items(locale);
      const go = top.findIndex((m) => m.label === labels[locale][0]);
      expect(go).toBeGreaterThan(0);
      expect(top[go - 1]?.label).toBe(translator(locale)('main.menuView'));
      expect(byId(all, 'tab-back')).toMatchObject({
        label: labels[locale][1],
        accelerator: 'CommandOrControl+[',
      });
      expect(byId(all, 'tab-forward')).toMatchObject({
        label: labels[locale][2],
        accelerator: 'CommandOrControl+]',
      });
    }
  });

  it('is disabled without a step, follows the window, and sends back and forward', () => {
    expect(byId(items('en').all, 'tab-back')?.enabled).toBe(false);
    expect(byId(items('en').all, 'tab-forward')?.enabled).toBe(false);
    const sent: TabCommand[] = [];
    const { all } = items('en', { back: true, forward: false }, sent);
    expect(byId(all, 'tab-back')?.enabled).toBe(true);
    expect(byId(all, 'tab-forward')?.enabled).toBe(false);
    (byId(all, 'tab-back')?.click as () => void)();
    (byId(all, 'tab-forward')?.click as () => void)();
    expect(sent).toEqual(['back', 'forward']);
  });
});
