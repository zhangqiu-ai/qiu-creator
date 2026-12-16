import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

/* Shared by the capture specs: the app's DOM as a script, its images as files, its runtime CSS. */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = path.resolve(here, '..');
const snapDir = path.join(html, 'app-snapshots');

/** What snapshot() needs of the test service's client: the bytes behind the app's qc-asset:// URLs. */
export interface AssetBytes {
  assets: {
    thumbnail(id: string): Promise<Uint8Array>;
    get(id: string): Promise<{ original_name: string | null }>;
  };
}

/**
 * The bytes behind one image URL: qc-asset://thumbnail/<id> from the service, qc-asset://stream/<id> from the
 * seed file it was uploaded from; http and data URLs as they are.
 */
async function imageBytes(
  c: AssetBytes,
  src: string,
): Promise<{ data: Buffer; type: string } | null> {
  const asset = /^qc-asset:\/\/(thumbnail|stream)\/([0-9a-f-]{36})$/i.exec(src);
  if (asset) {
    const [, kind, id] = asset;
    if (kind === 'thumbnail')
      return { data: Buffer.from(await c.assets.thumbnail(id ?? '')), type: 'image/webp' };
    const file = (await c.assets.get(id ?? '')).original_name ?? '';
    return {
      data: readFileSync(path.join(here, 'seed-media', path.basename(file))),
      type: 'image/jpeg',
    };
  }
  const res = await fetch(src);
  return res.ok
    ? { data: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? '' }
    : null;
}

export async function snapshot(page: Page, name: string, c: AssetBytes): Promise<void> {
  // Images from the service become files next to the snapshot; nothing points back at the service.
  // Fetched from Node: the page's signed URLs point at the local test service, which a renderer
  // fetch cannot read back (CORS); the request carries nothing beyond the signed URL itself.
  // blob: URLs are read in the page, where they live
  const srcs = await page.evaluate(() =>
    Promise.all(
      [...document.querySelectorAll('img')].map(async (img, i) => {
        img.setAttribute('data-proto-i', String(i));
        const src = img.currentSrc || img.src;
        if (!src.startsWith('blob:')) return src;
        let blob: Blob;
        try {
          blob = await (await fetch(src)).blob();
        } catch {
          return '';
        }
        return await new Promise<string>((res) => {
          const r = new FileReader();
          r.onload = () => {
            res(typeof r.result === 'string' ? r.result : '');
          };
          r.readAsDataURL(blob);
        });
      }),
    ),
  );
  const media: { file: string; data: Buffer }[] = [];
  const files: string[] = [];
  for (const src of srcs) {
    let file = '';
    if (src) {
      try {
        const got = await imageBytes(c, src);
        if (got) {
          const ext = got.type.includes('png') ? 'png' : got.type.includes('webp') ? 'webp' : 'jpg';
          // named by content: the same picture on several screens is one file
          file = `${createHash('sha1').update(got.data).digest('hex').slice(0, 12)}.${ext}`;
          media.push({ file, data: got.data });
        }
      } catch {
        file = '';
      }
    }
    files.push(file);
  }
  await page.evaluate((list) => {
    document.querySelectorAll('img[data-proto-i]').forEach((img) => {
      img.setAttribute('data-proto-src', list[Number(img.getAttribute('data-proto-i'))] ?? '');
      img.removeAttribute('data-proto-i');
    });
  }, files);
  const { dom, portals } = await page.evaluate(() => {
    const clean = (el: Element): HTMLElement => {
      const clone = el.cloneNode(true) as HTMLElement;
      for (const s of clone.querySelectorAll('script')) s.remove();
      clone.querySelectorAll('img').forEach((img) => {
        const f = img.getAttribute('data-proto-src');
        img.removeAttribute('srcset');
        if (f) img.setAttribute('src', `../app-snapshots/media/${f}`);
        else img.removeAttribute('src');
        img.removeAttribute('data-proto-src');
      });
      // a video is the app's own stream (qc-asset://), which no browser page can open
      for (const v of clone.querySelectorAll('video')) v.removeAttribute('src');
      // contenteditable stays off in the prototype: it is a picture of the editor, not the editor
      for (const e of clone.querySelectorAll('[contenteditable]'))
        e.setAttribute('contenteditable', 'false');
      return clone;
    };
    const root = document.querySelector('#root');
    // dialogs and popovers the app puts next to #root (⌘K, menus)
    const others = [...document.body.children].filter(
      (e) => e !== root && e.tagName !== 'SCRIPT' && e.tagName !== 'STYLE',
    );
    return {
      dom: root ? clean(root).innerHTML : '',
      portals: others.map((e) => clean(e).outerHTML).join(''),
    };
  });
  const htmlAttrs = await page.evaluate(() =>
    Object.fromEntries([...document.documentElement.attributes].map((a) => [a.name, a.value])),
  );
  expect(dom + portals).not.toMatch(/127\.0\.0\.1|localhost|token=/);
  await mkdir(path.join(snapDir, 'media'), { recursive: true });
  for (const m of media) await writeFile(path.join(snapDir, 'media', m.file), m.data);
  // a script, not an .html to fetch: file:// pages cannot fetch files next to them
  const body = dom;
  await writeFile(
    path.join(snapDir, `${name}.js`),
    `// Generated by tools/app-capture.spec.ts from the v2 app (synthetic work). Do not edit.\n` +
      `(window.QC_SNAP = window.QC_SNAP || {})[${JSON.stringify(name)}] = ${JSON.stringify({ html: htmlAttrs, root: body, portals })};\n`,
  );
}

/** The app's own <style> elements (UI SDK and component styles), less the token sheet (tokens.css has it). */
export async function runtimeCss(page: Page): Promise<void> {
  const css = await page.evaluate(() =>
    [...document.querySelectorAll('style')]
      .map((s) => s.textContent)
      .filter((t) => !t.includes('--ui-bg-app:'))
      .join('\n'),
  );
  await mkdir(path.join(html, 'assets'), { recursive: true });
  await writeFile(
    path.join(html, 'assets/app-runtime.css'),
    `/* Generated by tools/app-capture.spec.ts: the app's runtime <style> elements. Do not edit. */\n${css}\n`,
  );
}
