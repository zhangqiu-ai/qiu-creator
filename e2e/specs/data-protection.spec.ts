import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { createClient } from '../../packages/api-client/src/index.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { showSideTab } from '../fixtures/side.js';
import { toLineEnd } from '../fixtures/editor.js';
import { switchToV2 } from '../fixtures/shell.js';
import { rewriteReply, yejianRewrite, yejianWritten } from '../fixtures/yejian.js';

/*
 * QC-161: the data protections v1 has, in shell v2 (AGENTS.md「原稿保護」,
 * 「AI 直接寫入正文，但永遠可以救回」,「衝突不靜默覆蓋」). A work in a mounted
 * folder whose file is gone, or whose folder is unmounted, turns read-only and
 * keeps this window's edits, and nothing is written into the folder; a failed
 * save keeps the text and 重試 saves it; a 409 opens the conflict dialog and
 * neither side is lost; a file dragged in from Finder is copied in, the
 * original left alone; an AI or Agent write is named in 歷史 and the version
 * before it comes back from there. The read-only cases run in shell v1 too
 * (v1 had no e2e for them), in the v1 fallback lane (e2e/v1-lane.json); the
 * v2 tests switch with switchToV2.
 */

type Shell = 'v1' | 'v2';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const status = (page: Page): Locator => pane(page).getByRole('contentinfo', { name: '狀態列' });
const bar = (page: Page): Locator => pane(page).getByRole('group', { name: '作品列' });
const side = (page: Page): Locator => pane(page).locator('section.side');
const history = (page: Page): Locator =>
  side(page).getByRole('complementary', { name: '版本歷史' });

async function toV2(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(nav(page)).toBeVisible();
  await switchToV2(page);
}

async function open(page: Page, title: string): Promise<void> {
  await nav(page)
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page
    .locator('.card-grid .wcard')
    .filter({ has: page.getByText(title, { exact: true }) })
    .first()
    .click();
  await expect(bar(page)).toContainText(title);
}

async function openV1(page: Page, title: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav(page).getByRole('button', { name: '全部作品', exact: true }).click();
  await page
    .getByRole('region', { name: '作品', exact: true })
    .getByRole('button', { name: new RegExp(title) })
    .click();
}

/** Where the window says how saving went: v2's status bar, v1's save chip. */
const saveState = (page: Page, shell: Shell): Locator =>
  shell === 'v2' ? status(page) : pane(page).locator('.save-status');

/** Try the failed save again: v2's 重試 in the status bar, v1's failure chip. */
async function retrySave(page: Page, shell: Shell): Promise<void> {
  await (
    shell === 'v2'
      ? status(page).getByRole('button', { name: '重試', exact: true })
      : saveState(page, shell).getByRole('button', { name: /儲存失敗/ })
  ).click();
}

const insertButton = (page: Page, shell: Shell): Locator =>
  (shell === 'v2' ? pane(page).getByRole('toolbar', { name: '格式' }) : pane(page)).getByRole(
    'button',
    { name: '插入', exact: true },
  );

/** Type at the end of the paragraph that holds `text`. */
async function typeAfter(page: Page, text: string, typed: string): Promise<void> {
  await content(page).locator('p').filter({ hasText: text }).first().click();
  await toLineEnd(page);
  await page.keyboard.type(typed);
}

async function showInspector(page: Page, name: string): Promise<void> {
  await showSideTab(page, name);
}

/** Paste a PNG into the focused editor, as ⌘V from the clipboard would. */
const PASTE_PNG = `(() => {
  const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
  const target = document.querySelector('.tab-pane:not([hidden]) .qc-md-editor__content');
  target.focus();
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
})()`;

for (const shell of ['v1', 'v2'] as const) {
  test(`唯讀：原檔不見、資料夾卸載，修改留在視窗、外部資料夾不被寫入（資料保護，${shell}）`, async ({
    desktop,
  }) => {
    const { page, backend } = desktop;
    const c = backend.client;
    const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'qc161-ro-')));
    const file = path.join(folder, '外部筆記.md');
    const original = '# 外部筆記\n\n外部的第一段。\n';
    try {
      writeFileSync(file, original);
      const mount = await c.mounts.create({ path: folder, name: '寫作' });
      await expect.poll(async () => (await c.works.list({ limit: 20 })).items.length).toBe(1);
      if (shell === 'v2') {
        await toV2(page);
        await open(page, '外部筆記');
      } else await openV1(page, '外部筆記');
      await expect(content(page)).toContainText('外部的第一段');

      await test.step('外部掛載：插入停用並說明，貼上的圖片不寫進外部資料夾', async () => {
        await content(page).locator('p').first().click();
        const insert = insertButton(page, shell);
        await expect(insert).toBeDisabled();
        await expect(insert).toHaveAttribute('title', '外部掛載的作品請把圖片放進作品所在的資料夾');
        // A pasted image is refused too; the next steps look in the folder again.
        await page.evaluate(PASTE_PNG);
      });

      await test.step('原檔不見：唯讀，說明放回原處，這個視窗的修改保留', async () => {
        // An edit that is not saved yet (saves fail for now), then the file goes.
        const service = backend.works;
        const patch = service.patch.bind(service);
        let failedWithAll = false;
        service.patch = (_id, input) => {
          if (input.markdown?.includes('原檔不見後打的字') === true) failedWithAll = true;
          throw new Error('disk full');
        };
        await typeAfter(page, '外部的第一段', '原檔不見後打的字');
        // A save that fails while typing goes on is followed by another autosave;
        // after one that failed with the whole text, only the retry below saves.
        await expect.poll(() => failedWithAll).toBe(true);
        await expect(saveState(page, shell)).toContainText('儲存失敗');
        // The file goes as the retry reaches the service: removed before the click,
        // the file watcher could turn the work read-only first and take 重試 away.
        service.patch = (id, input) => {
          service.patch = patch;
          rmSync(file);
          return patch(id, input);
        };
        await retrySave(page, shell);
        await expect(pane(page).getByText('找不到原檔，唯讀')).toBeVisible();
        await expect(
          pane(page).getByText('放回原處後自動恢復；這個視窗的修改會保留，恢復後再儲存'),
        ).toBeVisible();
        await expect(saveState(page, shell)).toContainText('唯讀');
        await expect(content(page)).toContainText('原檔不見後打的字');
        // Nothing was put back into the folder behind the user's back.
        expect(readdirSync(folder)).toEqual([]);
      });

      await test.step('放回原處：恢復可編輯，留著的修改存回原檔', async () => {
        writeFileSync(file, original);
        await expect(pane(page).getByText('找不到原檔，唯讀')).toHaveCount(0);
        await expect(content(page)).toContainText('原檔不見後打的字');
        await expect.poll(() => readFileSync(file, 'utf8')).toContain('原檔不見後打的字');
      });

      await test.step('資料夾卸載：唯讀，說明重新掛載，外部檔案原樣不動', async () => {
        const before = readFileSync(file, 'utf8');
        await c.mounts.remove(mount.id);
        // The window hears of it at once and stops taking input; what it had stays.
        await expect(pane(page).getByText('資料夾已卸載，唯讀')).toBeVisible();
        await expect(pane(page).getByText(/在設定重新掛載這個資料夾後恢復/)).toBeVisible();
        await expect(saveState(page, shell)).toContainText('唯讀');
        await expect(content(page)).toHaveAttribute('contenteditable', 'false');
        await expect(content(page)).toContainText('原檔不見後打的字');
        expect(readdirSync(folder)).toEqual(['外部筆記.md']);
        expect(readFileSync(file, 'utf8')).toBe(before);
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

test('v2 儲存失敗：狀態列說儲存失敗，輸入不遺失，按重試存進去（資料保護）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  const work = await c.works.create({
    title: '儲存失敗測試',
    markdown: '第一段。\n\n第二段。\n',
    source: 'mac-app',
  });
  const md = async () => (await c.works.get(work.id)).markdown;
  await toV2(page);
  await open(page, '儲存失敗測試');

  // The service fails every save of this work until it is put back. The app
  // reaches the service from its main process, so this is done in the service
  // (it runs in this test's process), not with page.route.
  const service = backend.works;
  const patch = service.patch.bind(service);
  let failing = true;
  service.patch = (id, input) => {
    if (failing && id === work.id) throw new Error('disk full');
    return patch(id, input);
  };
  await typeAfter(page, '第二段', '存不進去的句子');
  await expect(status(page)).toContainText('儲存失敗');
  const retry = status(page).getByRole('button', { name: '重試', exact: true });
  await expect(retry).toBeVisible();
  await expect(content(page)).toContainText('存不進去的句子');
  expect(await md()).not.toContain('存不進去的句子');

  // Still failing: 重試 does not lose the text either.
  await retry.click();
  await expect(status(page)).toContainText('儲存失敗');
  await expect(content(page)).toContainText('存不進去的句子');

  failing = false;
  await status(page).getByRole('button', { name: '重試', exact: true }).click();
  await expect.poll(md).toContain('存不進去的句子');
  await expect(status(page)).not.toContainText('儲存失敗');
});

test('v2 版本衝突：對照雙方、不靜默覆蓋，保留雙方後兩邊都在（資料保護）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  const work = await c.works.create({
    title: '衝突測試',
    markdown: '共同的第一段。\n',
    source: 'mac-app',
  });
  await toV2(page);
  await open(page, '衝突測試');

  // Another writer gets in just before this window's save: the service applies
  // that edit first, so this window's save is on a stale base and gets a 409.
  const service = backend.works;
  const patch = service.patch.bind(service);
  let raced = false;
  service.patch = (id, input) => {
    if (!raced && id === work.id && input.markdown?.includes('我在這個視窗寫的') === true) {
      raced = true;
      const now = service.get(id);
      patch(id, {
        baseRevision: now.current_revision_id,
        markdown: `${now.markdown}\n別處寫的段落。\n`,
      });
    }
    return patch(id, input);
  };
  await typeAfter(page, '共同的第一段', '我在這個視窗寫的');

  const dialog = page.getByRole('dialog', { name: '版本衝突' });
  await expect(dialog).toBeVisible();
  await expect(status(page)).toContainText('衝突');
  // Not overwritten: the service still has the other side's text, not this window's.
  const server = await c.works.get(work.id);
  expect(server.markdown).toContain('別處寫的段落');
  expect(server.markdown).not.toContain('我在這個視窗寫的');
  await expect(dialog).toContainText('我在這個視窗寫的');
  await expect(dialog).toContainText('別處寫的段落');

  await dialog.getByRole('button', { name: '保留雙方' }).click();
  const resolved = page.getByRole('dialog', { name: '已解決' });
  await expect(resolved).toContainText('衝突測試（我的修改）');
  await expect(resolved).toContainText('新副本');
  const titles = (await c.works.list({ limit: 20 })).items.map((w) => w.title);
  expect(titles).toContain('衝突測試（我的修改）');
  const copy = (await c.works.list({ limit: 20 })).items.find(
    (w) => w.title === '衝突測試（我的修改）',
  );
  if (copy === undefined) throw new Error('the copy was not created');
  expect((await c.works.get(copy.id)).markdown).toContain('我在這個視窗寫的');
  expect((await c.works.get(work.id)).markdown).toContain('別處寫的段落');
  await resolved.getByRole('button', { name: '返回編輯' }).click();
  await expect(resolved).toBeHidden();
  await expect(content(page)).toContainText('別處寫的段落');
});

test('v2 從 Finder 拖檔案進正文：插在指的位置，複製進作品，原檔不動（資料保護）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const c = backend.client;
  const work = await c.works.create({
    title: '拖入測試',
    markdown: '剛搬進來時。\n\n主機搬出房間。\n',
    source: 'mac-app',
  });
  const assetsDir = path.join(backend.home, 'library', 'works', work.id, 'assets');
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'qc161-finder-')));
  const finderFile = path.join(tmp, 'desk-after.png');
  const bytes = await pngBytes(640, 360, '#3E4A57');
  writeFileSync(finderFile, bytes);
  try {
    await toV2(page);
    await open(page, '拖入測試');
    await expect(content(page)).toContainText('主機搬出房間');
    await page.evaluate(`(() => {
      const i = document.createElement('input');
      i.type = 'file'; i.id = 'qc161-picker'; i.style.display = 'none';
      document.body.appendChild(i);
    })()`);
    await page.locator('#qc161-picker').setInputFiles(finderFile);
    const drag = (release: boolean) => `(() => {
      const dt = new DataTransfer();
      for (const f of document.getElementById('qc161-picker').files) dt.items.add(f);
      const root = document.querySelector('.tab-pane:not([hidden]) .qc-md-editor__content');
      const el = [...root.children].find((e) => e.textContent.includes('主機搬出房間'));
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      const at = { clientX: r.left + 20, clientY: r.top + 2, bubbles: true, cancelable: true, dataTransfer: dt };
      el.dispatchEvent(new DragEvent('dragenter', at));
      el.dispatchEvent(new DragEvent('dragover', at));
      if (${String(release)}) el.dispatchEvent(new DragEvent('drop', at));
    })()`;
    await page.evaluate(drag(false));
    await expect(pane(page).locator('.drop__badge')).toContainText('放開以插入 1 個檔案');
    await expect(pane(page).locator('.drop__line')).toBeVisible();
    await page.evaluate(drag(true));
    const md = async () => (await c.works.get(work.id)).markdown;
    await expect.poll(md).toContain('![](assets/desk-after.png)');
    const text = await md();
    expect(text.indexOf('![](assets/desk-after.png)')).toBeLessThan(text.indexOf('主機搬出房間'));
    expect(text).toContain('剛搬進來時');
    expect(readFileSync(path.join(assetsDir, 'desk-after.png')).equals(bytes)).toBe(true);
    // The original stays where it was, unchanged.
    expect(existsSync(finderFile)).toBe(true);
    expect(readFileSync(finderFile).equals(bytes)).toBe(true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('v2 AI 與 Agent 直接寫入：歷史標明是誰，寫入前的版本能從歷史恢復（資料保護）', async ({
  desktop,
}) => {
  const { page, backend, upstream } = desktop;
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const before = '第一段寫紅葉。\n\n第二段寫竹林小徑。\n';
  const work = await c.works.create({ title: '寫入測試', markdown: before, source: 'mac-app' });
  const md = async () => (await c.works.get(work.id)).markdown;
  await toV2(page);
  await open(page, '寫入測試');
  await expect(content(page)).toContainText('竹林小徑');

  await test.step('AI 寫入：留快照、歷史標「AI 採用」，從歷史恢復寫入前的版本', async () => {
    await showInspector(page, 'AI');
    await content(page).click({ position: { x: 4, y: 4 } });
    upstream.script('anthropic', rewriteReply('anthropic', '紅葉。\n\n竹林。'));
    // 頁間 (QC-209): with the caret in the first paragraph, /縮寫 rewrites that paragraph.
    await yejianRewrite(page, '縮寫');
    await expect.poll(md).toContain('紅葉。\n\n竹林。');
    expect(await md()).not.toContain('第一段寫紅葉');
    // Its card can restore it (the snapshot taken before the write).
    await expect(yejianWritten(page).getByRole('button', { name: '復原' })).toBeVisible();
    const revs = (await c.works.revisions(work.id)).items;
    expect(revs[0]?.source).toBe('ai_accepted');
    const snapshot = revs[1];
    if (snapshot === undefined) throw new Error('no revision before the AI write');

    await showInspector(page, '歷史');
    await expect(history(page)).toContainText('AI 採用');
    await history(page)
      .getByRole('button', { name: `恢復 r${String(revs.length - 1)}`, exact: true })
      .click();
    const confirm = history(page).getByRole('alertdialog', { name: '確認恢復' });
    await confirm.getByRole('button', { name: '確認恢復' }).click();
    await expect.poll(md).toBe(before);
    await expect(content(page)).toContainText('第二段寫竹林小徑');
    expect((await c.works.revisions(work.id)).items[0]?.source).toBe('restore');
  });

  await test.step('Agent 直接寫入：視窗跟著更新，歷史標明哪個 Agent，可恢復上一版', async () => {
    const token = backend.tokens.create({ name: 'Obsidian 同步', scopes: ['read', 'write'] });
    const agent = createClient({ baseUrl: backend.baseUrl, token: token.secret });
    const current = await c.works.get(work.id);
    await agent.works.patch(work.id, {
      base_revision: current.current_revision_id,
      markdown: '整篇被 Agent 改掉了。\n',
    });
    await expect(content(page)).toContainText('整篇被 Agent 改掉了');
    await expect(history(page)).toContainText('Obsidian 同步 直接修改');
    const count = (await c.works.revisions(work.id)).items.length;
    await history(page)
      .getByRole('button', { name: `恢復 r${String(count - 1)}`, exact: true })
      .click();
    await history(page)
      .getByRole('alertdialog', { name: '確認恢復' })
      .getByRole('button', { name: '確認恢復' })
      .click();
    await expect.poll(md).toBe(before);
    await expect(content(page)).toContainText('第一段寫紅葉');
  });
});
