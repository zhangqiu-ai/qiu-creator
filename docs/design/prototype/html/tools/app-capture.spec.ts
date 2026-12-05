import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import type { Platform } from '../../../../../packages/contracts/src/index.js';
import { test } from '../../../../../e2e/fixtures/desktop.js';
import { switchToV2 } from '../../../../../e2e/fixtures/shell.js';
import { goTo } from '../../../../../e2e/fixtures/nav.js';
import { showSideTab, showStage, sideToggle } from '../../../../../e2e/fixtures/side.js';

/*
 * QC-212: capture the real v2 app (built apps/mac, the e2e desktop fixture: hidden window, temp
 * CREATORHUB_HOME, fake AI; ~/CreatorHub is never touched) on the prototype's synthetic work, so
 * the local HTML prototype can be built from what the app actually renders and compared with it.
 *
 * Writes, per state and theme:
 * - html/app-snapshots/<state>.js: the app's DOM (#root) as a script (file:// pages cannot fetch), images as
 *   files in html/app-snapshots/media/, no scripts, no service URLs; and html/assets/app-runtime.css;
 * - docs/evidence/qc212/app/<state>-<theme>.png: the app window, for the side-by-side boards.
 *
 * Run: npx playwright test -c docs/design/prototype/html/tools/playwright.config.ts
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = path.resolve(here, '..');
const repo = path.resolve(html, '../../../..');
const snapDir = path.join(html, 'app-snapshots');
const shotDir = path.join(repo, 'docs/evidence/qc212/app');

/** The prototype's synthetic work (kept in step with yejian/page.js DOC). */
const TITLE = '阳台种番茄的第一个夏天';
const BODY = [
  '本文将完整介绍阳台种植番茄的全部流程。内容涵盖选种、育苗、移栽、施肥与授粉五个步骤，适用于朝南且日照充足的阳台环境。',
  '按照以下步骤操作，即可收获第一批番茄。',
  '## 一、选种与育苗',
  '三月中旬播种，第七天出芽，第二十天移进大盆。土用的是园艺店的营养土，混了三分之一的珍珠岩。',
  '五月第一次开花，我用棉签给每朵花授粉；第一批果子在六月底转红，那天早上我在阳台站了很久。',
  '## 二、浇水与日照',
  '阳台朝南，每天能晒到六个小时，浇水放在早上七点前，盛夏时傍晚再补一次。',
].join('\n\n');

/** What snapshot() needs of the test service's client: the bytes behind the app's qc-asset:// URLs. */
interface AssetBytes {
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

async function snapshot(page: Page, name: string, c: AssetBytes): Promise<void> {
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
async function runtimeCss(page: Page): Promise<void> {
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

async function shoot(page: Page, name: string): Promise<void> {
  await mkdir(shotDir, { recursive: true });
  // pointer off the stage fan and the toolbars, so nothing is caught open or hovered
  await page.mouse.move(560, 860);
  await page.waitForTimeout(900);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shotDir, `${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.waitForTimeout(300);
}

test('QC-212 capture the v2 app for the local prototype', async ({ desktop }) => {
  test.setTimeout(420_000);
  await rm(path.join(snapDir, 'media'), { recursive: true, force: true });
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  // a fake key and consent, so the AI surfaces show their normal state (no request leaves the machine)
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);

  const nav = page.getByRole('navigation', { name: '主導航' });
  await expect(nav).toBeVisible();
  await switchToV2(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const capture = async (name: string) => {
    await shoot(page, name);
    await snapshot(page, name, c);
  };

  // 1. empty states, before anything is made
  await goTo(page, '全部作品');
  await page.waitForTimeout(500);
  await capture('empty-library');
  await goTo(page, '素材庫');
  await page.waitForTimeout(500);
  await capture('empty-assets');
  // (Prompt 庫 is never empty: its built-in prompts are always there)

  // 2. the synthetic workspace: original illustrations from seed-media/, made by the prototype
  const img = async (file: string) =>
    (
      await c.assets.upload({
        data: readFileSync(path.join(here, 'seed-media', `${file}.jpg`)),
        filename: `${file}.jpg`,
      })
    ).asset;
  const tomato = await img('tomato');
  const jar = await img('jar');
  const bamboo = await img('bamboo');
  const maple = await img('maple');
  const coffee = await img('coffee');
  const lake = await img('lake');
  const balcony = await c.projects.create({ name: '阳台种菜', color: 2 });
  const kyoto = await c.projects.create({ name: '京都旅行', color: 5 });
  const kitchen = await c.projects.create({ name: '厨房实验', color: 7 });
  type Status = 'drafting' | 'in_review' | 'ready' | 'published';
  const finish = async (id: string, status: Status, projects: string[]) => {
    if (status !== 'drafting') {
      const w = await c.works.get(id);
      await c.works.patch(id, { base_revision: w.current_revision_id, status });
    }
    if (projects.length > 0) await c.projects.batchWorks({ work_ids: [id], add: projects });
  };
  const article = async (
    title: string,
    text: string,
    tags: string[],
    image: { id: string } | null,
    status: Status,
    projects: string[],
  ) => {
    const w = await c.works.create({ title, markdown: text, source: 'mac-app', tags });
    if (image) {
      const { src } = await c.works.attachMedia(w.id, image.id);
      const fresh = await c.works.get(w.id);
      await c.works.patch(w.id, {
        base_revision: fresh.current_revision_id,
        markdown: `${text}\n\n![](${src})\n`,
      });
    }
    await finish(w.id, status, projects);
    return w;
  };
  const post = async (
    title: string,
    images: { id: string }[],
    tags: string[],
    status: Status,
    projects: string[],
  ) => {
    const w = await c.works.create({ title, type: 'image', source: 'mac-app', tags });
    await c.works.patch(w.id, {
      base_revision: w.current_revision_id,
      images: images.map((i) => i.id),
    });
    await finish(w.id, status, projects);
    return w;
  };
  await post('岚山竹林清晨拍摄笔记', [bamboo], ['京都', '摄影'], 'published', [kyoto.id]);
  await post('京都红叶季七日慢游路线', [maple, lake], ['京都', '红叶'], 'in_review', [kyoto.id]);
  await article(
    '湖边散步的四十分钟',
    '傍晚六点出门，沿着湖走一圈刚好四十分钟。风从水面吹过来，比市区凉两三度。',
    ['散步'],
    lake,
    'ready',
    [],
  );
  await article(
    '早晨写作习惯',
    '每天早上七点起床，先写三百字再看手机。不求写好，只求写下。写完之后泡一杯咖啡，把昨天的段落读一遍，删掉多余的形容词。',
    ['写作'],
    coffee,
    'drafting',
    [],
  );
  await article(
    '周末腌一坛泡菜',
    '泡菜坛要先用开水烫一遍，晾干后再放菜。盐水的比例是一升水五十克盐，花椒和姜片各放一小把。',
    ['发酵'],
    jar,
    'ready',
    [kitchen.id],
  );
  const created = await c.works.create({
    title: TITLE,
    markdown: BODY,
    source: 'mac-app',
    tags: ['阳台种菜', '番茄'],
  });
  const work = created.id;
  await c.projects.batchWorks({ work_ids: [work], add: [balcony.id] });
  await c.works.attachMedia(work, tomato.id);
  const patch = async (platform: Platform, input: object) => {
    const v = await c.variants.get(work, platform);
    return c.variants.patch(work, platform, { base_revision: v.revision, ...input });
  };
  await patch('xiaohongshu', {
    title: '阳台种番茄的第一个夏天，从播种到第一批红果子',
    tags: ['阳台种菜', '番茄'],
  });
  await patch('wechat_mp', { title: TITLE, tags: ['阳台种菜', '番茄', '城市园艺'] });
  await c.ai.prompts.create({
    name: '小红书标题',
    content: '把下面这段改写成小红书标题，二十字以内，保留关键词：{选中文字}',
    scene: 'selection',
  });
  await c.ai.prompts.create({
    name: '段落精简',
    content: '在不改变意思的前提下，把这段精简到原来的一半：{选中文字}',
    scene: 'selection',
  });
  await c.ai.prompts.create({
    name: '暖色扁平插画',
    content: '暖色调扁平插画，干净的背景，柔和的光线',
    scene: 'image',
  });

  // 3. 作品庫 and the other pages
  await goTo(page, '全部作品');
  await expect(page.locator('.card-grid .wcard')).toHaveCount(6);
  await page.waitForTimeout(800);
  await capture('library');
  await nav
    .getByRole('button', { name: /^京都旅行/ })
    .first()
    .click();
  await expect(page.locator('.card-grid .wcard')).toHaveCount(2);
  await page.waitForTimeout(500);
  await capture('library-project');
  await goTo(page, '素材庫');
  await page.waitForTimeout(800);
  await capture('assets');
  await goTo(page, 'AI 工作台');
  await page.waitForTimeout(500);
  await capture('ai');
  await goTo(page, 'Prompt');
  await page.waitForTimeout(500);
  await capture('prompts');
  // 設定 opens on 外觀; two more of its categories
  await goTo(page, '設定');
  await page.waitForTimeout(500);
  await capture('settings');
  for (const [category, name] of [
    ['AI 服務', 'settings-ai'],
    ['發布帳號', 'settings-accounts'],
  ] as const) {
    await page
      .getByRole('navigation', { name: '設定分類' })
      .getByRole('button', { name: category })
      .click();
    await page.waitForTimeout(500);
    await capture(name);
  }

  // ⌘K from the library, empty and with a query
  await goTo(page, '全部作品');
  await page.waitForTimeout(400);
  await page.keyboard.press('Meta+k');
  const palette = page.getByRole('dialog', { name: '搜尋' });
  await expect(palette).toBeVisible();
  await page.waitForTimeout(500);
  await capture('palette');
  await page.keyboard.type('番茄');
  await page.waitForTimeout(900);
  await capture('palette-query');
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  // 4. the work: 創作, 適配, 發布 (side panel closed, then its tabs)
  await page.locator('.card-grid .wcard').filter({ hasText: '周末腌一坛泡菜' }).first().click();
  await expect(page.locator('.tab-pane:not([hidden]) .qc-md-editor__content')).toBeVisible();
  await goTo(page, '全部作品');
  await page.locator('.card-grid .wcard').filter({ hasText: '阳台种番茄' }).first().click();
  await expect(page.locator('.tab-pane:not([hidden]) .qc-md-editor__content')).toBeVisible();
  if ((await sideToggle(page).getAttribute('aria-expanded')) === 'true')
    await sideToggle(page).click();
  await page.waitForTimeout(500);
  await capture('edit-create');
  await showStage(page, 'adapt');
  if ((await sideToggle(page).getAttribute('aria-expanded')) === 'true')
    await sideToggle(page).click();
  await page.waitForTimeout(500);
  await capture('edit-adapt');
  await showStage(page, 'publish');
  if ((await sideToggle(page).getAttribute('aria-expanded')) === 'true')
    await sideToggle(page).click();
  await page.waitForTimeout(500);
  await capture('edit-publish');
  await showStage(page, 'create');
  for (const [tab, name] of [
    ['歷史', 'edit-history'],
    ['素材', 'edit-media'],
  ] as const) {
    await showSideTab(page, tab);
    await page.waitForTimeout(600);
    await capture(name);
  }

  // the 頁間 states (part 1) on the same work
  await showSideTab(page, 'AI');
  await page.waitForTimeout(600);
  await runtimeCss(page);
  await capture('create');
  await showStage(page, 'adapt');
  await showSideTab(page, 'AI');
  await page.waitForTimeout(600);
  await capture('adapt');
  // 公眾號 in front, for the prototype's "switch platform while waiting" case
  await page
    .locator('.tab-pane:not([hidden]) .v2-platbar')
    .getByRole('tab', { name: /公眾號/ })
    .click();
  await page.waitForTimeout(500);
  await snapshot(page, 'adapt-wx', c);
  await page
    .locator('.tab-pane:not([hidden]) .v2-platbar')
    .getByRole('tab', { name: /小紅書/ })
    .click();

  await showStage(page, 'publish');
  await showSideTab(page, 'AI');
  await page.waitForTimeout(600);
  await capture('publish');
  // 公眾號 in front: the one platform with a delivery (傳到草稿箱) and blocking checks
  await page
    .locator('.tab-pane:not([hidden]) .v2-platbar')
    .getByRole('tab', { name: /公眾號/ })
    .click();
  await page.waitForTimeout(600);
  await capture('publish-wx');
});
