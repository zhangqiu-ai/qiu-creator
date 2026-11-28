import type { WorkMediaItem } from '@qiu-creator/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../src/renderer/i18n.js';
import {
  bodyImageItems,
  boxOf,
  opensQuickLook,
  postImageItems,
  QUICK_LOOK_SKIP,
  type QuickLookKey,
} from '../src/renderer/image-lightbox.js';

/* QC-117: the large preview opened from the image-post grid and from the article body. */

beforeEach(() => {
  setLocale('zh-Hant');
});

const space: QuickLookKey = {
  key: ' ',
  isComposing: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  defaultPrevented: false,
};

/** A target that matches the skip list only when `inField`. */
const target = (inField: boolean) => ({
  closest: (selector: string) => {
    expect(selector).toBe(QUICK_LOOK_SKIP);
    return inField ? {} : null;
  },
});

describe('opensQuickLook', () => {
  it('opens on a plain Space outside fields', () => {
    expect(opensQuickLook(space, target(false))).toBe(true);
    expect(opensQuickLook(space, null)).toBe(true);
  });

  it('leaves Space to fields, buttons and dialogs', () => {
    expect(opensQuickLook(space, target(true))).toBe(false);
    for (const sel of [
      'input',
      'textarea',
      '[contenteditable="true"]',
      'button',
      '[role="dialog"]',
    ]) {
      expect(QUICK_LOOK_SKIP).toContain(sel);
    }
  });

  it('ignores other keys, modifiers, composition and handled events', () => {
    expect(opensQuickLook({ ...space, key: 'Enter' }, null)).toBe(false);
    expect(opensQuickLook({ ...space, isComposing: true }, null)).toBe(false);
    expect(opensQuickLook({ ...space, defaultPrevented: true }, null)).toBe(false);
    for (const mod of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey'] as const) {
      expect(opensQuickLook({ ...space, [mod]: true }, null)).toBe(false);
    }
  });
});

describe('boxOf', () => {
  it('copies the box, or null without an element', () => {
    const el = {
      getBoundingClientRect: () => ({ left: 1, top: 2, width: 30, height: 40, right: 31 }),
    };
    expect(boxOf(el)).toEqual({ left: 1, top: 2, width: 30, height: 40 });
    expect(boxOf(null)).toBeNull();
    expect(boxOf(undefined)).toBeNull();
  });
});

const media = (assetId: string, extra: Partial<WorkMediaItem> = {}): WorkMediaItem => ({
  path: `assets/${assetId}.png`,
  asset_id: assetId,
  kind: 'image',
  status: 'present',
  width: 600,
  height: 800,
  duration_seconds: null,
  ...extra,
});

describe('postImageItems', () => {
  it('lists the images in grid order with their number, size and library URLs', () => {
    const map = new Map([
      ['a', media('a')],
      ['b', media('b', { width: null, height: null })],
    ]);
    const items = postImageItems(['b', 'a'], (id) => map.get(id));
    expect(items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(items[0]).toMatchObject({
      kind: 'image',
      name: '第 1 張',
      width: null,
      info: null,
      thumbSrc: 'qc-asset://thumbnail/b',
      src: 'qc-asset://stream/b',
    });
    expect(items[1]).toMatchObject({ name: '第 2 張', info: '600 × 800', width: 600, height: 800 });
  });

  it('skips missing files but keeps the grid numbers', () => {
    const map = new Map([
      ['a', media('a')],
      ['b', media('b', { status: 'missing' })],
      ['c', media('c')],
    ]);
    const items = postImageItems(['a', 'b', 'c'], (id) => map.get(id));
    expect(items.map((i) => [i.id, i.name])).toEqual([
      ['a', '第 1 張'],
      ['c', '第 3 張'],
    ]);
  });

  it('still shows an image whose media has not loaded yet', () => {
    expect(postImageItems(['x'], () => undefined)).toMatchObject([
      { id: 'x', width: null, height: null },
    ]);
  });
});

describe('bodyImageItems', () => {
  const img = (src: string, extra: Partial<Parameters<typeof bodyImageItems>[0][number]> = {}) => ({
    currentSrc: src,
    src,
    alt: '',
    naturalWidth: 640,
    naturalHeight: 400,
    ...extra,
  });

  it('uses the loaded URL, the alt text as the name, and the natural size', () => {
    const items = bodyImageItems([
      img('qc-media://one', { alt: ' 書桌 ' }),
      img('', { src: 'qc-media://two', naturalWidth: 0, naturalHeight: 0 }),
    ]);
    expect(items).toMatchObject([
      {
        id: 'body-0',
        name: '書桌',
        src: 'qc-media://one',
        thumbSrc: 'qc-media://one',
        info: '640 × 400',
      },
      { id: 'body-1', name: '第 2 張', src: 'qc-media://two', width: null, info: null },
    ]);
  });

  it('leaves out a picture with no URL yet, keeping ids by position', () => {
    const items = bodyImageItems([img('', { src: '' }), img('qc-media://b')]);
    expect(items.map((i) => i.id)).toEqual(['body-1']);
  });
});
