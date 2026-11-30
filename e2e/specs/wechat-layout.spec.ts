import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-136 公眾號排版 (PT-20261129-001): on the 公眾號 正文 screen the 排版 row
 * picks one of four themes (each work keeps its own; new works start with the
 * last pick) and the phone shows the converter's own output. 複製到公眾號
 * writes HTML and plain text (a first-use note once, 「已複製」 on the button
 * for 2 s, no toast), lists the pictures to add (複製圖 n, 全部匯出…), and on a
 * refused clipboard explains in place with 再試一次 and 另存成 HTML 檔…. States:
 * empty, too long, only pictures, a mounted work with a missing file (never
 * touched), the service not answering. The e2e window runs in the background,
 * so the main process keeps the clipboard in `qcE2e` instead of the system's.
 * QC136_SHOTS=<dir> saves screenshots for the acceptance record.
 */

const TITLE = '一人写作的周末流程';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC136_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc136-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const split = (page: Page): Locator => page.locator('.tab-pane:not([hidden]) #preview-panel');
const row = (page: Page): Locator => split(page).getByRole('group', { name: '排版' });
const phoneBody = (page: Page): Locator =>
  split(page).locator('.pv-page:not([inert]) [data-screen="body"] .ph-wxart');
const copyButton = (page: Page): Locator =>
  row(page).getByRole('button', { name: /複製到公眾號|已複製/ });
const themeButton = (page: Page): Locator => row(page).getByRole('button', { name: /^排版主題：/ });

interface E2eClipboard {
  html?: string;
  text?: string;
  image?: { width: number; height: number };
}

async function clipboard(app: ElectronApplication): Promise<E2eClipboard | null> {
  return app.evaluate(() => {
    const g = globalThis as { qcE2e?: { clipboard: E2eClipboard | null } };
    return g.qcE2e?.clipboard ?? null;
  });
}

async function e2eSet(
  app: ElectronApplication,
  patch: { clipboardFails?: boolean; folder?: string | null; clipboard?: null },
): Promise<void> {
  await app.evaluate((_electron, p) => {
    const g = globalThis as { qcE2e?: Record<string, unknown> };
    g.qcE2e = { ...(g.qcE2e ?? {}), ...p };
  }, patch);
}

function article(src: string): string {
  return [
    `# ${TITLE}`,
    '',
    '写了两年公众号,我最大的体会是:**流程比灵感可靠**。这篇把周末的写作步骤整理出来。',
    '',
    '## 选题:先从收藏夹里挑',
    '',
    '> 先写给一个具体的人看,再写给所有人看。',
    '',
    '- 能用一句话说清楚',
    '- 我有亲身经历或数据',
    '',
    '| 环节 | 工具 | 用时 |',
    '| - | - | -: |',
    '| 选题 | 收藏夹 | 30 分钟 |',
    '| 排版 | 一键复制 | 5 分钟 |',
    '',
    `![周六早上的书桌](${src})`,
    '',
    '## 自动化:让字数自己算',
    '',
    '命令是 `python count.py`,粉水比 $W = m/R$。',
    '',
    '```python',
    'def count(text):',
    '    # 中文按字',
    '    return len(text)',
    '```',
    '',
    '$$',
    'W = \\frac{m}{1-\\rho}',
    '$$',
    '',
    '```mermaid',
    'graph LR',
    '  A[称豆] --> B[研磨] --> C[注水]',
    '```',
    '',
  ].join('\n');
}

async function makeArticle(
  desktop: Parameters<Parameters<typeof test>[2]>[0]['desktop'],
  title = TITLE,
) {
  const c = desktop.backend.client;
  const work = await c.works.create({ title, markdown: `# ${title}\n\n草稿\n`, source: 'mac-app' });
  const asset = await c.assets.upload({
    data: await pngBytes(600, 400, '#7A6A58'),
    filename: 'desk-saturday.png',
  });
  const src = (await c.works.attachMedia(work.id, asset.asset.id)).src;
  const fresh = await c.works.get(work.id);
  const markdown = article(src).replace(`# ${TITLE}`, `# ${title}`);
  await c.works.patch(work.id, { base_revision: fresh.current_revision_id, markdown });
  return { id: work.id, markdown };
}

async function openBody(page: Page, title: RegExp): Promise<void> {
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: title })
    .click();
  await showSideTab(page, '預覽');
  await split(page)
    .getByRole('tab', { name: /公眾號/ })
    .click();
  await split(page).locator('.pv-stage__screens').getByRole('tab', { name: '正文' }).click();
  await expect(row(page)).toBeVisible();
}

async function pickTheme(page: Page, name: string): Promise<void> {
  await themeButton(page).click();
  const menu = page.getByRole('menu', { name: '排版主題' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click();
  await expect(menu).toHaveCount(0);
  await expect(themeButton(page)).toHaveAccessibleName(`排版主題：${name}`);
}

test('公眾號排版：四套主題、預覽就是貼上的樣子、每件作品記住主題、新作品沿用上次選的', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  const first = await makeArticle(desktop);
  await page.reload();
  await openBody(page, /一人写作/);

  await test.step('預覽：轉換器的內聯 HTML，標「預覽＝貼進後台的樣子」', async () => {
    await expect(split(page).locator('.pv-stage__sim')).toHaveText('預覽＝貼進後台的樣子');
    await expect(themeButton(page)).toHaveAccessibleName('排版主題：素箋');
    await expect(phoneBody(page).locator('h2').first()).toHaveText('01选题：先从收藏夹里挑');
    // Full-width punctuation in the body, code untouched.
    await expect(phoneBody(page)).toContainText('写了两年公众号，我最大的体会是：');
    await expect(phoneBody(page)).toContainText('python count.py');
    const html = await phoneBody(page).innerHTML();
    expect(html).not.toMatch(/<div|\sclass=|\sid=|<style/);
    expect(html).toContain('<span leaf="">');
    // The formula and the diagram are drawn (MathJax, Mermaid).
    await expect(phoneBody(page).locator('img[alt="公式 2"]')).toBeVisible({ timeout: 20_000 });
    await expect(phoneBody(page).locator('img[alt="圖表 1"]')).toBeVisible({ timeout: 20_000 });
  });

  await test.step('主題選單：分組、說明、預設；鍵盤 ↓ ↩ 套用，esc 關閉', async () => {
    await themeButton(page).click();
    const menu = page.getByRole('menu', { name: '排版主題' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitemradio')).toHaveCount(4);
    for (const group of ['日常', '教程', '隨筆']) await expect(menu).toContainText(group);
    await expect(menu.getByRole('menuitemradio', { name: /^素箋/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(menu).toContainText('適合：教程、清單、評測');
    await expect(menu).toContainText('主題只改變排版產物，不改原稿');
    await shot(page, '01-theme-menu');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(themeButton(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitemradio', { name: /^素箋/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(themeButton(page)).toHaveAccessibleName('排版主題：清單');
  });

  await test.step('四套主題各自一整套元件', async () => {
    const h2Style = () => phoneBody(page).locator('h2').first().getAttribute('style');
    // 清單: the section heading is a solid green band.
    expect(await h2Style()).toContain('background-color:#1e7046');
    await shot(page, '02-theme-qingdan');
    await pickTheme(page, '留白');
    expect(await h2Style()).toContain('text-align:center');
    await expect(phoneBody(page).locator('h2').first()).toHaveText('· 01 ·选题：先从收藏夹里挑');
    await shot(page, '03-theme-liubai');
    await pickTheme(page, '墨線');
    expect(await h2Style()).toContain('Songti SC');
    await shot(page, '04-theme-moxian');
    await pickTheme(page, '素箋');
    expect(await h2Style()).toContain('border-bottom:1px solid #e4e1d9');
    await shot(page, '05-theme-sujian');
    await pickTheme(page, '清單');
  });

  await test.step('每件作品記住自己的；新作品沿用上次選的', async () => {
    // Stored by the service on the 公眾號 version, and as the last pick.
    const c = desktop.backend.client;
    await expect
      .poll(async () => (await c.variants.get(first.id, 'wechat_mp')).layout_theme)
      .toBe('qingdan');
    expect((await c.settings.wechatLayoutTheme()).theme).toBe('qingdan');
    await page.reload();
    await openBody(page, /一人写作/);
    await expect(themeButton(page)).toHaveAccessibleName('排版主題：清單');
    await makeArticle(desktop, '第二篇');
    await page.reload();
    await openBody(page, /第二篇/);
    await expect(themeButton(page)).toHaveAccessibleName('排版主題：清單');
    await pickTheme(page, '墨線');
    await openBody(page, /一人写作/);
    await expect(themeButton(page)).toHaveAccessibleName('排版主題：清單');
    // The original is never touched by a theme.
    expect((await c.works.get(first.id)).markdown).toBe(first.markdown);
  });
});

test('複製到公眾號：首次說明、已複製 2 秒、待上傳清單、複製圖 n、全部匯出、⌘⇧C、失敗時再試與另存 HTML', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, app, backend } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'qc136-out-')));
  try {
    const work = await makeArticle(desktop);
    await page.reload();
    await e2eSet(app, { folder, clipboard: null, clipboardFails: false });
    await openBody(page, /一人写作/);
    await expect(phoneBody(page).locator('img[alt="圖表 1"]')).toBeVisible({ timeout: 20_000 });

    await test.step('第一次：說明框（三步、只寫本機剪貼簿），複製', async () => {
      await copyButton(page).click();
      const intro = page.getByRole('dialog', { name: '第一次複製到公眾號' });
      await expect(intro).toBeVisible();
      await expect(intro.getByRole('listitem')).toHaveCount(3);
      await expect(intro).toContainText('只寫入這台 Mac 的剪貼簿');
      await expect(intro.getByRole('checkbox', { name: '下次不再顯示' })).toBeChecked();
      await shot(page, '06-copy-intro');
      await intro.getByRole('button', { name: '複製', exact: true }).click();
      await expect(copyButton(page)).toHaveText('已複製');
      // No toast: the feedback is the button.
      await expect(page.locator('[data-toast]')).toHaveCount(0);
      await shot(page, '07-copied-uploads');
      await expect(copyButton(page)).toHaveText('複製到公眾號', { timeout: 4000 });
    });

    await test.step('剪貼簿：HTML 加純文字，圖片、公式、圖表成編號佔位', async () => {
      const clip = await clipboard(app);
      const html = clip?.html ?? '';
      expect(html).toContain('<span leaf="">');
      expect(html).not.toMatch(/<div|\sclass=|\sid=|<style|<img/);
      expect(html).toContain('【圖 1】在這裡插入 desk-saturday.png');
      expect(html).toContain('【圖 4】在這裡插入 圖表 1');
      expect(clip?.text).toContain('写了两年公众号，我最大的体会是：流程比灵感可靠。');
      expect(clip?.text).toContain('def count(text):');
    });

    const list = split(page).getByRole('region', { name: '4 張圖片要在後台補上' });
    await test.step('待上傳清單：逐張複製（打勾），全部匯出成 01-檔名', async () => {
      await expect(list.getByRole('listitem')).toHaveCount(4);
      await expect(list.getByRole('listitem')).toHaveText([
        /圖 1 desk-saturday\.png/,
        /圖 2 公式 1/,
        /圖 3 公式 2/,
        /圖 4 圖表 1/,
      ]);
      await list.getByRole('button', { name: '複製圖 1' }).click();
      await expect(list.getByRole('button', { name: '複製圖 1' })).toHaveText('已複製');
      expect((await clipboard(app))?.image).toEqual({ width: 600, height: 400 });
      await list.getByRole('button', { name: '複製圖 3' }).click();
      await expect(list.getByRole('button', { name: '複製圖 3' })).toHaveText('已複製');
      const formula = (await clipboard(app))?.image;
      expect(formula?.width ?? 0).toBeGreaterThan(40);
      await list.getByRole('button', { name: '全部匯出…' }).click();
      await expect(split(page).getByText('已匯出 4 個檔案')).toBeVisible();
      expect(readdirSync(folder).sort()).toEqual([
        '01-desk-saturday.png',
        '02-formula-1.png',
        '03-formula-2.png',
        '04-diagram-1.png',
      ]);
      // PNG files.
      expect(readFileSync(path.join(folder, '04-diagram-1.png')).subarray(1, 4).toString()).toBe(
        'PNG',
      );
      await shot(page, '08-uploads-copied');
    });

    await test.step('第二次不再說明；⌘⇧C 在預覽聚焦時複製', async () => {
      await e2eSet(app, { clipboard: null });
      await themeButton(page).focus();
      await page.keyboard.press('Meta+Shift+C');
      await expect(copyButton(page)).toHaveText('已複製');
      await expect(page.getByRole('dialog', { name: '第一次複製到公眾號' })).toHaveCount(0);
      expect((await clipboard(app))?.html).toContain('<span leaf="">');
      // A new copy starts a fresh list.
      await expect(list.getByRole('button', { name: '複製圖 1' })).toHaveText('複製圖 1');
    });

    await test.step('失敗：原位說原因，再試一次、另存成 HTML 檔…', async () => {
      await e2eSet(app, { clipboardFails: true });
      await expect(copyButton(page)).toHaveText('複製到公眾號', { timeout: 4000 });
      await copyButton(page).click();
      const alert = split(page).getByRole('alert').filter({ hasText: '沒有寫入剪貼簿' });
      await expect(alert).toBeVisible();
      await expect(alert).toContainText('排版內容沒有遺失');
      await shot(page, '09-copy-failed');
      await alert.getByRole('button', { name: '另存成 HTML 檔…' }).click();
      await expect(split(page).getByText('已存成 HTML 檔')).toBeVisible();
      const saved = readFileSync(path.join(folder, `${TITLE}.html`), 'utf8');
      expect(saved).toContain('<meta charset="utf-8">');
      expect(saved).toContain('【圖 1】在這裡插入 desk-saturday.png');
      await e2eSet(app, { clipboardFails: false });
      await alert.getByRole('button', { name: '再試一次' }).click();
      await expect(copyButton(page)).toHaveText('已複製');
      await expect(alert).toHaveCount(0);
    });

    // Nothing here wrote the original.
    expect((await backend.client.works.get(work.id)).markdown).toBe(work.markdown);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('狀態：空正文、超長正文、只有圖片、外部掛載圖片遺失（原檔不動）、本機服務未回應', async ({
  desktop,
}) => {
  test.setTimeout(150_000);
  const { page, app, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  const out = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'qc136-st-')));
  const mount = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'qc136-ext-')));
  try {
    await c.works.create({ title: '空的', markdown: '# 空的\n', source: 'mac-app' });
    await c.works.create({
      title: '很長的一篇',
      markdown: `# 很長的一篇\n\n${'字'.repeat(20_010)}\n`,
      source: 'mac-app',
    });
    const pics = await c.works.create({
      title: '只有圖片',
      markdown: '# 只有圖片\n\n草稿\n',
      source: 'mac-app',
    });
    const srcs: string[] = [];
    for (const [i, color] of ['#9E4428', '#3E4A57'].entries()) {
      const a = await c.assets.upload({
        data: await pngBytes(300, 200, color),
        filename: `kyoto-0${String(i + 1)}.png`,
      });
      srcs.push((await c.works.attachMedia(pics.id, a.asset.id)).src);
    }
    const fresh = await c.works.get(pics.id);
    await c.works.patch(pics.id, {
      base_revision: fresh.current_revision_id,
      markdown: `# 只有圖片\n\n${srcs.map((s) => `![](${s})`).join('\n\n')}\n`,
    });
    mkdirSync(path.join(mount, 'img'));
    writeFileSync(path.join(mount, 'img', 'here.png'), await pngBytes(200, 120, '#5E7A8A'));
    const md = '# 外部筆記\n\n这里有两张图。\n\n![](img/here.png)\n\n![](img/old-desk.jpg)\n';
    writeFileSync(path.join(mount, '外部筆記.md'), md);
    await c.mounts.create({ path: mount, name: '寫作' });
    await expect.poll(async () => (await c.works.list({ limit: 20 })).items.length).toBe(4);
    await page.reload();
    await e2eSet(app, { folder: out, clipboard: null, clipboardFails: false });

    await test.step('空正文：複製停用並說明', async () => {
      await openBody(page, /^空的/);
      await expect(copyButton(page)).toBeDisabled();
      await expect(split(page)).toContainText('正文是空的，沒有可複製的內容。');
      await expect(split(page).locator('[data-screen="body"]')).toContainText(
        '寫點內容，這裡會照主題排好',
      );
      await shot(page, '10-state-empty');
    });

    await test.step('超長：只提示不截斷，照樣可複製', async () => {
      await openBody(page, /很長的一篇/);
      await expect(
        split(page).getByRole('status').filter({ hasText: '超過公眾號正文上限 20,000 字' }),
      ).toBeVisible();
      await expect(row(page)).toContainText('20,010 字');
      await expect(copyButton(page)).toBeEnabled();
      await shot(page, '11-state-long');
    });

    await test.step('只有圖片：提示改用全部匯出', async () => {
      await openBody(page, /只有圖片/);
      const info = split(page).getByRole('status').filter({ hasText: '2 張圖片都要另外上傳' });
      await expect(info).toBeVisible();
      await shot(page, '12-state-only-images');
      await info.getByRole('button', { name: '全部匯出…' }).click();
      await expect(split(page).getByText('已匯出 2 個檔案')).toBeVisible();
      expect(readdirSync(out).sort()).toEqual(['01-kyoto-01.png', '02-kyoto-02.png']);
    });

    await test.step('外部掛載：圖片檔遺失時標示，原檔與 .md 都不動', async () => {
      await openBody(page, /外部筆記/);
      await expect(row(page)).toContainText('外部');
      const warn = split(page).getByRole('status').filter({ hasText: '1 張圖片找不到檔案' });
      await expect(warn).toBeVisible();
      await expect(warn).toContainText('img/old-desk.jpg');
      await expect(phoneBody(page)).toContainText('檔案遺失：old-desk.jpg');
      await copyButton(page).click();
      await page
        .getByRole('dialog', { name: '第一次複製到公眾號' })
        .getByRole('button', { name: '複製', exact: true })
        .click();
      const list = split(page).getByRole('region', { name: '2 張圖片要在後台補上' });
      await expect(list.getByRole('listitem').nth(1)).toContainText('檔案遺失');
      await expect(list.getByRole('button', { name: '複製圖 2' })).toHaveCount(0);
      await shot(page, '13-state-external-missing');
      expect(readdirSync(mount).sort()).toEqual(['img', '外部筆記.md']);
      expect(readdirSync(path.join(mount, 'img'))).toEqual(['here.png']);
      expect(readFileSync(path.join(mount, '外部筆記.md'), 'utf8')).toBe(md);
    });

    await test.step('本機服務未回應：停用複製並說明', async () => {
      await app.evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows())
          w.webContents.send('creatorhub:event-status', 'reconnecting');
      });
      const down = split(page).getByRole('alert').filter({ hasText: '本機服務未回應' });
      await expect(down).toBeVisible();
      await expect(copyButton(page)).toBeDisabled();
      await shot(page, '14-state-service-down');
      await app.evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows())
          w.webContents.send('creatorhub:event-status', 'open');
      });
      await expect(down).toHaveCount(0);
      await expect(copyButton(page)).toBeEnabled();
    });
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(mount, { recursive: true, force: true });
  }
});

/**
 * Open a menu from the keyboard and press ↓ at once, before the next frame, as
 * quick fingers or a busy window do; then say what has the focus two frames later.
 */
const OPEN_THEN_DOWN = (trigger: string) => `(async () => {
  const button = document.querySelector('.tab-pane:not([hidden]) ${trigger}');
  button.focus();
  const press = (el, key) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const landed = new Promise((done) => {
    const watch = (e) => {
      if (!e.target.matches('[role="menuitemradio"]')) return;
      document.removeEventListener('focusin', watch, true);
      done();
    };
    document.addEventListener('focusin', watch, true);
  });
  // ↓ opens it, as ↩ does (a synthetic ↩ would make no click on a button).
  press(button, 'ArrowDown');
  await landed;
  // What the App queued for this turn runs first: no key can arrive in between.
  for (let i = 0; i < 20; i += 1) await null;
  press(document.activeElement, 'ArrowDown');
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return document.activeElement.textContent;
})()`;

test('選單一打開就按 ↓：不會被搶回原本的選項；打開時停在目前的選項（QC-154）', async ({
  desktop,
}) => {
  const { page } = desktop;
  await page.setViewportSize({ width: 1600, height: 960 });
  await makeArticle(desktop);
  await page.reload();
  await openBody(page, /一人写作/);
  await expect(themeButton(page)).toHaveAccessibleName('排版主題：素箋');
  const themes = page.getByRole('menu', { name: '排版主題' });
  const theme = (name: string) =>
    themes.getByRole('menuitemradio', { name: new RegExp(`^${name}`) });

  await test.step('排版主題：打開、↓、↩ 套用下一套', async () => {
    expect(await page.evaluate<string>(OPEN_THEN_DOWN('.wx-theme'))).toMatch(/^清單/);
    await expect(theme('清單')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(themes).toHaveCount(0);
    await expect(themeButton(page)).toHaveAccessibleName('排版主題：清單');
  });

  await test.step('再打開（鍵盤與滑鼠）停在目前這一套', async () => {
    await themeButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(theme('清單')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(themes).toHaveCount(0);
    await themeButton(page).click();
    await expect(theme('清單')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(themes).toHaveCount(0);
  });

  await test.step('縮放選單同樣', async () => {
    // Only one menu is ever open (this one is named by its button).
    const zooms = page.getByRole('menu');
    const button = split(page).locator('.pv-zoom__val');
    expect(await page.evaluate<string>(OPEN_THEN_DOWN('.pv-zoom__val'))).toMatch(/^適應寬度/);
    await page.keyboard.press('Enter');
    await expect(zooms).toHaveCount(0);
    await expect(button).toContainText('適應寬度');
    await button.click();
    await expect(zooms.getByRole('menuitemradio', { name: /^適應寬度/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(zooms).toHaveCount(0);
  });
});
