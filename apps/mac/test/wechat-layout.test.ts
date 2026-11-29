import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  exportPictures,
  freeName,
  htmlDocument,
  htmlFileName,
  isExportList,
  isPicture,
  isRichContent,
  pictureBytes,
  serviceUrl,
  type FetchLike,
} from '../src/main/wechat-copy.js';
import { sizedSvg, svgSize } from '../src/renderer/preview/wechat-figures.js';
import {
  embedImages,
  introSeen,
  rememberTheme,
  setEmbedImages,
  setIntroSeen,
  themeFor,
  type KeyValue,
} from '../src/renderer/preview/wechat-theme-store.js';

/** QC-136: 複製到公眾號 in the main process, the theme memory and figure sizes. */

const BASE = 'http://127.0.0.1:7420';

function kv(): KeyValue & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

const okFetch =
  (bytes: Uint8Array, seen: string[] = []): FetchLike =>
  (url) => {
    seen.push(url);
    return Promise.resolve(new Response(new Blob([Uint8Array.from(bytes)]), { status: 200 }));
  };

let tmp: string | null = null;
afterEach(() => {
  if (tmp !== null) rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

describe('main process: what it accepts (QC-136)', () => {
  it('fetches only URLs of the service itself', () => {
    expect(serviceUrl(`${BASE}/media/x?sig=1`, BASE)?.pathname).toBe('/media/x');
    expect(serviceUrl('http://127.0.0.1:9999/x', BASE)).toBeNull();
    expect(serviceUrl('https://example.com/x', BASE)).toBeNull();
    expect(serviceUrl('http://user:pw@127.0.0.1:7420/x', BASE)).toBeNull();
    expect(serviceUrl('file:///etc/passwd', BASE)).toBeNull();
    expect(serviceUrl('not a url', BASE)).toBeNull();
  });

  it('checks the shapes the renderer sends', () => {
    expect(isPicture({ url: `${BASE}/m` })).toBe(true);
    expect(isPicture({ data: new Uint8Array(3) })).toBe(true);
    expect(isPicture({ data: [1, 2] })).toBe(false);
    expect(isPicture({ path: '/etc/passwd' })).toBe(false);
    expect(isRichContent({ html: '<p>a</p>', text: 'a' })).toBe(true);
    expect(isRichContent({ html: 1, text: 'a' })).toBe(false);
    expect(isExportList([{ fileName: '01-a.jpg', picture: { url: `${BASE}/m` } }])).toBe(true);
    expect(isExportList([{ fileName: 3, picture: { url: '' } }])).toBe(false);
  });

  it('a picture is bytes as given, or fetched from the service; anything else is refused', async () => {
    const seen: string[] = [];
    const png = new Uint8Array([137, 80, 78, 71]);
    expect(await pictureBytes({ data: png }, BASE, okFetch(png, seen))).toBe(png);
    expect(await pictureBytes({ url: `${BASE}/media/a?sig=1` }, BASE, okFetch(png, seen))).toEqual(
      png,
    );
    expect(seen).toEqual([`${BASE}/media/a?sig=1`]);
    await expect(pictureBytes({ url: 'https://evil.test/a' }, BASE, okFetch(png))).rejects.toThrow(
      'not a service URL',
    );
    await expect(pictureBytes({ url: `${BASE}/a` }, null, okFetch(png))).rejects.toThrow();
    const notFound: FetchLike = () => Promise.resolve(new Response(null, { status: 404 }));
    await expect(pictureBytes({ url: `${BASE}/a` }, BASE, notFound)).rejects.toThrow('HTTP 404');
  });

  it('全部匯出 writes every picture into the folder and never overwrites a file', async () => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'qc136-unit-'));
    writeFileSync(path.join(tmp, '01-a.jpg'), 'old');
    const written = await exportPictures(
      tmp,
      [
        { fileName: '01-a.jpg', picture: { data: new Uint8Array([1]) } },
        { fileName: '../02-b.png', picture: { url: `${BASE}/media/b` } },
      ],
      BASE,
      okFetch(new Uint8Array([2])),
    );
    expect(written).toBe(2);
    expect(readdirSync(tmp).sort()).toEqual(['01-a (2).jpg', '01-a.jpg', '02-b.png']);
    expect(readFileSync(path.join(tmp, '01-a.jpg'), 'utf8')).toBe('old');
    expect(freeName(tmp, '01-a.jpg')).toBe('01-a (3).jpg');
  });

  it('另存成 HTML 檔: a whole page, named after the title', () => {
    expect(htmlDocument('a<b', '<p>x</p>')).toContain(
      '<meta charset="utf-8"><title>a&lt;b</title>',
    );
    expect(htmlDocument('t', '<p>x</p>')).toContain('<body>\n<p>x</p>\n</body>');
    expect(htmlFileName('週末/流程: 1')).toBe('週末-流程- 1.html');
    expect(htmlFileName('  ')).toBe('article.html');
  });
});

describe('theme memory (each work its own; new works the last pick)', () => {
  it('falls back to 素箋, then follows the last pick, while a work keeps its own', () => {
    const store = kv();
    expect(themeFor('a', null, store)).toBe('sujian');
    rememberTheme('a', 'qingdan', store);
    expect(themeFor('a', null, store)).toBe('qingdan');
    expect(themeFor('b', null, store)).toBe('qingdan');
    rememberTheme('b', 'moxian', store);
    expect(themeFor('a', null, store)).toBe('qingdan');
    expect(themeFor('c', null, store)).toBe('moxian');
    // The service's answer wins once it stores one; junk is ignored.
    expect(themeFor('a', 'liubai', store)).toBe('liubai');
    expect(themeFor('a', 'nope', store)).toBe('qingdan');
  });

  it('the first-use note and the 方案 B experiment are remembered; B is off by default', () => {
    const store = kv();
    expect(introSeen(store)).toBe(false);
    setIntroSeen(store);
    expect(introSeen(store)).toBe(true);
    expect(embedImages(store)).toBe(false);
    setEmbedImages(true, store);
    expect(embedImages(store)).toBe(true);
  });

  it('storage that throws does not break anything', () => {
    const broken: KeyValue = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(themeFor('a', null, broken)).toBe('sujian');
    expect(() => {
      rememberTheme('a', 'liubai', broken);
    }).not.toThrow();
  });
});

describe('figure sizes', () => {
  it('MathJax ex sizes and Mermaid viewBoxes become pixels', () => {
    expect(svgSize('<svg width="5.5ex" height="2ex" viewBox="0 0 1 1">')).toEqual({
      width: 44,
      height: 16,
    });
    expect(svgSize('<svg width="100%" style="max-width: 431px;" viewBox="0 0 431 174">')).toEqual({
      width: 431,
      height: 174,
    });
    expect(svgSize('<svg>')).toBeNull();
  });

  it('a sized SVG has pixel width and height and the theme ink for currentColor', () => {
    const out = sizedSvg(
      '<svg width="100%" style="max-width: 1px" viewBox="0 0 2 1"><g fill="currentColor"/></svg>',
      200,
      100,
      '#1c1b19',
    );
    expect(out).toBe('<svg viewBox="0 0 2 1" width="200" height="100"><g fill="#1c1b19"/></svg>');
  });
});
