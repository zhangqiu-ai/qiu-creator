import { mkdirSync } from 'node:fs';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { test } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';

const V2 = process.env['QC_SHELL'] === 'v2';

/*
 * QC-075 Prompt 庫 (approved prototype PT-20261122-003): built-ins are
 * read-only and can be copied; a custom prompt is written, saved and deleted
 * here; search marks the hits; custom prompts export to JSON and import back,
 * a same name becoming a copy; with no custom prompts the page opens on the
 * first built-in one (QC-127).
 * QC-144: there is one 內容 box. Long content scrolls and the row under it
 * stays in sight; 「告訴 AI…」＋「生成」 writes straight into the box, 撤銷 takes
 * it back, and 歷史 restores what a rewrite replaced.
 * Set QC075_SHOTS=<dir> to also save screenshots for the acceptance record.
 */

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC075_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `qc075-${name}.png`) });
}

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const list = (page: Page): Locator => page.getByRole('region', { name: '指令清單' });
const editor = (page: Page): Locator => page.getByRole('region', { name: '指令編輯' });
const name = (page: Page): Locator => editor(page).getByRole('textbox', { name: '名稱' });
const content = (page: Page): Locator => editor(page).getByRole('textbox', { name: '內容' });

const askBox = (page: Page): Locator =>
  editor(page).getByRole('textbox', { name: '告訴 AI 要怎麼寫或怎麼改' });
const generate = (page: Page): Locator => editor(page).getByRole('button', { name: '生成' });
/** What happened to the box last (AI 已改寫 · 撤銷). */
const status = (page: Page): Locator => editor(page).locator('.pl__status');
const undo = (page: Page): Locator => status(page).getByRole('button', { name: '撤銷' });

/** A prompt draft the fake AI replies with (the service reads it as JSON). */
const draft = (prompt: { name: string; scene: string; content: string }) =>
  ok('anthropic', JSON.stringify(prompt));

/*
 * The export hands the file to the download the browser starts from an anchor
 * click; here the blob and the file name are kept instead, so no save dialog
 * opens while the specs run.
 */
const CATCH_DOWNLOAD = `(() => {
  window.__qcFiles = [];
  window.__qcBlobs = [];
  const create = URL.createObjectURL;
  URL.createObjectURL = function (object) {
    window.__qcBlobs.push(object);
    return create.call(URL, object);
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) {
      window.__qcFiles.push(this.download);
      return;
    }
    return click.call(this);
  };
})()`;

const LAST_DOWNLOAD = `(async () => {
  const blob = window.__qcBlobs[window.__qcBlobs.length - 1];
  return { name: window.__qcFiles[window.__qcFiles.length - 1], text: await blob.text() };
})()`;

async function openPrompts(page: Page): Promise<void> {
  await goTo(page, 'Prompt');
  await expect(page.getByRole('heading', { name: 'Prompt' })).toBeVisible();
  await expect(list(page).getByRole('button', { name: /潤色/ })).toBeVisible();
}

async function setUp(desktop: Parameters<Parameters<typeof test>[2]>[0]['desktop']) {
  const { page, backend, upstream } = desktop;
  await page.setViewportSize({ width: 1440, height: 900 });
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  await page.reload();
  await openPrompts(page);
  return { page, c, upstream };
}

test('內建唯讀可複製、自訂指令的建立與儲存、搜尋高亮、刪除確認', async ({ desktop }) => {
  test.setTimeout(90_000);
  const { page, c } = await setUp(desktop);

  await test.step('沒有自訂指令：打開就是第一條內建指令', async () => {
    await expect(page.getByText('6 個內建 · 0 個自訂')).toBeVisible();
    await expect(name(page)).toHaveValue('潤色');
    await shot(page, '1-first-builtin');
  });

  await test.step('內建指令唯讀，「複製成自訂」後才能改', async () => {
    await list(page).getByRole('button', { name: /潤色/ }).click();
    await expect(name(page)).toHaveValue('潤色');
    await expect(name(page)).toHaveJSProperty('readOnly', true);
    await expect(content(page)).toHaveJSProperty('readOnly', true);
    await expect(editor(page).getByText('內建', { exact: true })).toBeVisible();
    // Read-only: no AI suggestion box and no delete on a built-in.
    await expect(askBox(page)).toHaveCount(0);
    await expect(editor(page).getByRole('button', { name: '刪除' })).toHaveCount(0);
    await expect(editor(page).getByRole('button', { name: '插入 {選取}' })).toBeDisabled();
    await shot(page, '2-builtin');

    await editor(page).getByRole('button', { name: '複製成自訂' }).click();
    await expect(name(page)).toHaveValue('潤色（副本）');
    // The copy is open in front: no notice (QC-115).
    await expect(page.locator('[data-toast]').filter({ hasText: '已複製成' })).toHaveCount(0);
    await expect(name(page)).toHaveJSProperty('readOnly', false);
    await expect(page.getByText('6 個內建 · 1 個自訂')).toBeVisible();
    expect((await c.ai.prompts.list()).items.filter((p) => !p.builtin)).toHaveLength(1);
  });

  await test.step('新建指令：名稱、變數膠囊插入、自動儲存', async () => {
    await page
      .getByRole('main', { name: 'Prompt' })
      .getByRole('button', { name: '新建指令' })
      .click();
    await expect(name(page)).toHaveValue('');
    await name(page).fill('小紅書口吻');
    await content(page).click();
    await page.keyboard.type('把 ');
    await editor(page).getByRole('button', { name: '插入 {選取}' }).click();
    await page.keyboard.type(' 改寫成小紅書口吻。');
    await expect(content(page)).toHaveValue('把 {選取} 改寫成小紅書口吻。');
    await expect(editor(page).getByText('已儲存')).toBeVisible();
    await expect(list(page).getByRole('button', { name: /小紅書口吻/ })).toBeVisible();
    await expect(page.getByText('6 個內建 · 2 個自訂')).toBeVisible();
    const saved = (await c.ai.prompts.list()).items.find((p) => p.name === '小紅書口吻');
    expect(saved?.content).toBe('把 {選取} 改寫成小紅書口吻。');
    await shot(page, '3-custom');
  });

  await test.step('分組與用在：改了也自動儲存', async () => {
    // 分組 takes free text with the groups in use as suggestions (a combobox).
    await editor(page).getByLabel('分組').fill('小紅書');
    await editor(page)
      .getByRole('group', { name: '用在' })
      .getByRole('button', { name: '全文', exact: true })
      .click();
    await expect(editor(page).getByText('已儲存')).toBeVisible();
    await expect
      .poll(async () => {
        const saved = (await c.ai.prompts.list()).items.find((p) => p.name === '小紅書口吻');
        return [saved?.group, saved?.scene];
      })
      .toEqual(['小紅書', 'full']);
    await expect(list(page).getByText('小紅書', { exact: true })).toBeVisible();
  });

  await test.step('排序：⌥↑ 把指令往前移，順序存回服務', async () => {
    await list(page)
      .getByRole('button', { name: /小紅書口吻/ })
      .click();
    await page.keyboard.press('Alt+ArrowUp');
    await expect
      .poll(async () =>
        (await c.ai.prompts.list()).items.filter((p) => !p.builtin).map((p) => p.name),
      )
      .toEqual(['小紅書口吻', '潤色（副本）']);
  });

  await test.step('搜尋：命中的字標出來', async () => {
    await list(page).getByRole('searchbox', { name: '搜尋指令' }).fill('口吻');
    await expect(list(page).locator('mark.hit')).toHaveCount(2); // the name and the content line
    await expect(list(page).locator('mark.hit').first()).toHaveText('口吻');
    await expect(list(page).getByRole('button', { name: /潤色（副本）/ })).toHaveCount(0);
    await shot(page, '4-search');
    await list(page).getByRole('searchbox', { name: '搜尋指令' }).fill('');
    await expect(list(page).getByRole('button', { name: /潤色（副本）/ })).toBeVisible();
  });

  await test.step('刪除：先確認，之後清單不再有它', async () => {
    await list(page)
      .getByRole('button', { name: /潤色（副本）/ })
      .click();
    await editor(page).getByRole('button', { name: '刪除' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('刪除「潤色（副本）」？')).toBeVisible();
    await shot(page, '5-delete');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(list(page).getByRole('button', { name: /潤色（副本）/ })).toBeVisible();

    await editor(page).getByRole('button', { name: '刪除' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
    await expect(list(page).getByRole('button', { name: /潤色（副本）/ })).toHaveCount(0);
    await expect(page.getByText('6 個內建 · 1 個自訂')).toBeVisible();
    // It left the list: no notice (QC-115).
    await expect(page.locator('[data-toast]').filter({ hasText: '已刪除' })).toHaveCount(0);
  });
});

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Once the custom order is saved (PUT …/order), hold every GET /api/v1/ai/prompts until
 * released, in the order they came. Two come: the page's own reload right after the order is
 * saved, and the reload of the change event (prompts.changed, debounced 200 ms, QC-140), which
 * would otherwise show the new order early (QC-202). Held in the test server, not the app.
 */
function holdReloadsAfterReorder(server: Server) {
  const handlers = server.listeners('request') as Handler[];
  const held: [IncomingMessage, ServerResponse][] = [];
  const pass = (req: IncomingMessage, res: ServerResponse) => {
    for (const h of handlers) h.call(server, req, res);
  };
  let ordered = false;
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'PUT' && req.url === '/api/v1/ai/prompts/order') ordered = true;
    else if (ordered && req.method === 'GET' && req.url === '/api/v1/ai/prompts') {
      held.push([req, res]);
      return;
    }
    pass(req, res);
  });
  return {
    held: () => held.length,
    /** Let the oldest held one through; resolves once the service has answered it. */
    next: () => {
      const first = held.shift();
      if (first === undefined) return Promise.reject(new Error('nothing held'));
      const [req, res] = first;
      const done = new Promise<void>((resolve) => res.once('finish', resolve));
      pass(req, res);
      return done;
    },
    /** Stop holding; whatever is still held goes through. */
    stop: () => {
      server.removeAllListeners('request');
      for (const h of handlers) server.on('request', h);
      for (const [req, res] of held.splice(0)) pass(req, res);
    },
  };
}

/*
 * QC-199: ⌥↑ saves the order, reloads the list, then gives the row its focus back. Someone who
 * has moved on to the search box meanwhile keeps the focus there: what they type is not eaten by
 * the row (it was, and the search stayed on its hits — the gate's flake on the test above).
 */
test('⌥↑ 之後馬上搜尋：清單重新載入時焦點留在搜尋框（QC-199）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1440, height: 900 });
  await c.ai.prompts.create({ name: '週報', content: '用輕鬆的口吻把這週的事寫成週報。' });
  await c.ai.prompts.create({ name: '小紅書口吻', content: '把 {選取} 改寫成小紅書口吻。' });
  await page.reload();
  await openPrompts(page);
  const box = list(page).getByRole('searchbox', { name: '搜尋指令' });
  const rows = list(page).locator('[data-prompt-row]');
  const hold = holdReloadsAfterReorder(backend.app.server);
  try {
    await list(page)
      .getByRole('button', { name: /^小紅書口吻/ })
      .click();
    await page.keyboard.press('Alt+ArrowUp');
    // The order is saved; both reloads (the page's own, then the change event's) are held.
    await expect.poll(() => hold.held()).toBe(2);
    // Both match: the moved row is there to take the focus back, and the list still shows the
    // old order (nothing that reloads it has been answered).
    await box.fill('口吻');
    await expect(list(page).getByRole('button', { name: /潤色/ })).toHaveCount(0);
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('週報');
    // The page's own reload first (its answer is what gives the row its focus back), then the
    // change event's, which shows the new order: by then the first has been handled.
    await hold.next();
    await hold.next();
  } finally {
    hold.stop();
  }
  await expect(rows.first()).toContainText('小紅書口吻');
  await page.evaluate(
    'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))',
  );
  await expect(box).toBeFocused();
  expect((await c.ai.prompts.list()).items.filter((p) => !p.builtin).map((p) => p.name)).toEqual([
    '小紅書口吻',
    '週報',
  ]);
  // Typing goes on in the search box.
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(box).toHaveValue('');
  await expect(list(page).getByRole('button', { name: /潤色/ }).first()).toBeVisible();
});

test('AI 直接寫入內容框：空白時生成、有內容時修改、撤銷、歷史恢復', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, c, upstream } = await setUp(desktop);
  const first = '把 {選取} 改寫成小紅書口吻：短句、每 2–3 句分段。';
  const second = `${first}最後問讀者一句。`;
  const third = `${second}不要用驚嘆號。`;
  const reply = (text: string, delayMs?: number) => {
    upstream.script('anthropic', {
      ...draft({ name: '小紅書口吻', scene: 'selection', content: text }),
      ...(delayMs === undefined ? {} : { delayMs }),
    });
  };
  const custom = async () => (await c.ai.prompts.list()).items.filter((p) => !p.builtin);
  const ask = async (words: string) => {
    await askBox(page).fill(words);
    await generate(page).click();
  };

  await test.step('只有一個框：空白提示、框底一列', async () => {
    await page
      .getByRole('main', { name: 'Prompt' })
      .getByRole('button', { name: '新建指令' })
      .click();
    await expect(content(page)).toHaveAttribute(
      'placeholder',
      '直接寫指令，或描述你想要的，讓 AI 幫你寫',
    );
    await expect(askBox(page)).toHaveAttribute('placeholder', '告訴 AI 要怎麼寫或怎麼改…');
    await expect(generate(page)).toBeDisabled();
    await expect(editor(page).getByText('描述你要的指令')).toHaveCount(0);
    await shot(page, '6-empty');
  });

  await test.step('空白時生成：直接寫進框並存成指令，撤銷後連指令一起收回', async () => {
    reply(first, 1500);
    await ask('改成小紅書口吻');
    // While it writes, the box cannot be typed over.
    await expect(content(page)).toHaveJSProperty('readOnly', true);
    await expect(editor(page).getByRole('button', { name: '生成中…' })).toBeDisabled();
    await expect(content(page)).toHaveValue(first);
    await expect(content(page)).toHaveJSProperty('readOnly', false);
    await expect(name(page)).toHaveValue('小紅書口吻');
    await expect(status(page)).toContainText('AI 已寫好');
    await expect(askBox(page)).toHaveValue('');
    expect((await custom()).map((p) => p.content)).toEqual([first]);
    await expect(page.getByText('有候選未保留')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'AI 候選' })).toHaveCount(0);
    await shot(page, '7-written-new');

    await undo(page).click();
    await expect(content(page)).toHaveValue('');
    await expect(name(page)).toHaveValue('');
    await expect.poll(async () => (await custom()).length).toBe(0);
    await expect(status(page)).toHaveCount(0);
  });

  await test.step('有內容時依指示修改；撤銷回到改寫前', async () => {
    reply(first);
    await ask('改成小紅書口吻');
    await expect(content(page)).toHaveValue(first);
    reply(second);
    await ask('最後加一句互動提問');
    await expect(content(page)).toHaveValue(second);
    await expect(status(page)).toContainText('AI 已改寫');
    await expect
      .poll(async () => (await custom()).map((p) => [p.content, p.revision]))
      .toEqual([[second, 2]]);
    await shot(page, '8-rewritten');
    await undo(page).click();
    await expect(content(page)).toHaveValue(first);
    await expect.poll(async () => (await custom())[0]?.content).toBe(first);
    await expect(status(page)).toHaveCount(0);
  });

  await test.step('手動改過之後，用歷史恢復改寫前的內容', async () => {
    reply(third);
    await ask('不要驚嘆號');
    await expect(content(page)).toHaveValue(third);
    await content(page).click();
    await page.keyboard.press('Meta+ArrowDown');
    await page.keyboard.type('（手動）');
    await expect(status(page)).toHaveCount(0);
    await expect.poll(async () => (await custom())[0]?.content).toBe(`${third}（手動）`);

    await editor(page).getByRole('button', { name: '歷史' }).click();
    const history = page.getByRole('dialog', { name: 'AI 改寫紀錄' });
    // Newest first: before 「不要驚嘆號」 and before 「最後加一句」 both held the first text.
    await expect(history.getByRole('listitem')).toHaveCount(2);
    // Which model wrote it (the fake service's name for what it served).
    await expect(history.getByRole('listitem').first()).toContainText('served-model');
    await shot(page, '9-history');
    await history.getByRole('listitem').first().getByRole('button', { name: '恢復改寫前' }).click();
    await expect(history).toHaveCount(0);
    await expect(content(page)).toHaveValue(first);
    await expect(status(page)).toContainText('已恢復改寫前的內容');
    await expect.poll(async () => (await custom())[0]?.content).toBe(first);
    // The restore itself can be taken back.
    await undo(page).click();
    await expect(content(page)).toHaveValue(`${third}（手動）`);
  });

  await test.step('生成期間指令在別處改過：不覆蓋，說明原因', async () => {
    const before = (await custom())[0];
    if (before === undefined) throw new Error('no prompt');
    reply(second, 1500);
    await ask('再改一次');
    await expect(content(page)).toHaveJSProperty('readOnly', true);
    await c.ai.prompts.patch(before.id, { base_revision: before.revision, content: '別處的版本' });
    await expect(status(page)).toContainText('沒有寫入');
    await expect(content(page)).toHaveValue('別處的版本');
    expect((await custom())[0]?.content).toBe('別處的版本');
    // The words are kept for another try.
    await expect(askBox(page)).toHaveValue('再改一次');
  });

  await test.step('生成中離開頁面：照樣寫入，回來看得到', async () => {
    reply(third, 1500);
    await ask('離開頁面');
    await expect(content(page)).toHaveJSProperty('readOnly', true);
    await nav(page).getByRole('button', { name: '素材庫', exact: true }).click();
    await expect.poll(async () => (await custom())[0]?.content).toBe(third);
    await openPrompts(page);
    await list(page)
      .getByRole('button', { name: /小紅書口吻/ })
      .click();
    await expect(content(page)).toHaveValue(third);
    await expect(status(page)).toContainText('AI 已改寫');
  });

  await test.step('失敗：框裡的內容不動，說明原因', async () => {
    upstream.script('anthropic', ok('anthropic', '不是 JSON'));
    await ask('壞掉的回覆');
    await expect(status(page)).toContainText('生成失敗');
    await expect(content(page)).toHaveValue(third);
  });
});

/** Where the box, the caret's end and the row under the box lie in the window. */
async function expectBottomInSight(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate<boolean>(`(() => {
        const field = document.querySelector('.pl__textarea');
        const pane = document.querySelector('.pl__editor').getBoundingClientRect();
        const box = field.getBoundingClientRect();
        // The caret scrolls the last line's letters into view: all but the space under them.
        const style = getComputedStyle(field);
        const under = parseFloat(style.paddingBottom) + (parseFloat(style.lineHeight) - parseFloat(style.fontSize)) / 2;
        const atEnd = field.scrollTop + field.clientHeight >= field.scrollHeight - Math.ceil(under);
        const row = document.querySelector('.pl__ask');
        const rowIn = row === null || row.getBoundingClientRect().bottom <= window.innerHeight + 1;
        return atEnd && box.bottom <= pane.bottom + 1 && pane.bottom <= window.innerHeight + 1 && rowIn;
      })()`),
    )
    .toBe(true);
}

/** Wheel over the editor until its last field is in the window. */
async function wheelToFoot(page: Page): Promise<void> {
  const pane = editor(page);
  const box = await pane.boundingBox();
  if (box === null) throw new Error('no box');
  // Over the editor's right margin, so the content field does not take the wheel.
  await page.mouse.move(box.x + box.width - 8, Math.min(box.y + 40, box.y + box.height - 8));
  await page.mouse.wheel(0, 4000);
  await expect(pane.getByLabel('分組')).toBeInViewport({ ratio: 1 });
}

test('長內容：整頁捲得到底、游標所在行看得到、框底一列一直在', async ({ desktop }) => {
  test.setTimeout(90_000);
  const { page, c } = await setUp(desktop);
  const long = Array.from({ length: 120 }, (_, i) => `第 ${String(i + 1)} 行：{選取}`).join('\n');

  for (const size of [
    { width: 1440, height: 760 },
    { width: 860, height: 700 },
  ]) {
    await test.step(`新建指令貼上長內容（${String(size.width)} × ${String(size.height)}）`, async () => {
      await page.setViewportSize(size);
      await page
        .getByRole('main', { name: 'Prompt' })
        .getByRole('button', { name: '新建指令' })
        .click();
      await name(page).fill(`長指令 ${String(size.width)}`);
      await content(page).fill(long);
      await content(page).click();
      await page.keyboard.press('Meta+ArrowDown');
      await page.keyboard.press('Enter');
      await page.keyboard.type('最後一行');
      await expectBottomInSight(page);
      await shot(page, `10-long-${String(size.width)}`);
      await wheelToFoot(page);
    });
  }

  await test.step('開啟已有的長指令，以及唯讀的內建指令', async () => {
    await page.setViewportSize({ width: 1440, height: 760 });
    await c.ai.prompts.create({ name: '很長的指令', content: `${long}\n最後一行` });
    await list(page)
      .getByRole('button', { name: /很長的指令/ })
      .click();
    await content(page).click();
    await page.keyboard.press('Meta+ArrowDown');
    await expectBottomInSight(page);
    await wheelToFoot(page);
    await page.setViewportSize({ width: 900, height: 420 });
    await list(page).getByRole('button', { name: /潤色/ }).click();
    await expect(content(page)).toHaveJSProperty('readOnly', true);
    await expect(askBox(page)).toHaveCount(0);
    await wheelToFoot(page);
    await shot(page, '11-builtin-short-window');
  });
});

test('匯出與匯入：同名另存副本，不覆蓋', async ({ desktop }) => {
  test.setTimeout(90_000);
  const { page, c } = await setUp(desktop);
  await c.ai.prompts.create({
    name: '小紅書口吻',
    content: '把 {選取} 改寫成小紅書口吻。',
    group: '小紅書',
  });
  await page.reload();
  await openPrompts(page);
  await page.evaluate(CATCH_DOWNLOAD);

  await test.step('匯出全部自訂指令：一個 JSON 檔', async () => {
    await page.getByRole('button', { name: '更多操作' }).click();
    await shot(page, '8-io-menu');
    await page.getByRole('menuitem', { name: '匯出全部自訂指令' }).click();
    await expect.poll(() => page.evaluate<number>('window.__qcFiles.length')).toBe(1);
    const file = await page.evaluate<{ name: string; text: string }>(LAST_DOWNLOAD);
    expect(file.name).toMatch(/^prompts-\d{4}-\d{2}-\d{2}\.json$/);
    const parsed = JSON.parse(file.text) as {
      version: number;
      prompts: { name: string; content: string; group?: string }[];
    };
    expect(parsed.version).toBe(1);
    expect(parsed.prompts).toEqual([
      expect.objectContaining({
        name: '小紅書口吻',
        content: '把 {選取} 改寫成小紅書口吻。',
        group: '小紅書',
      }),
    ]);
    test.info().annotations.push({ type: 'export', description: file.name });
    // The system's save dialog is the answer to 匯出 (QC-115).
    await expect(page.locator('[data-toast]').filter({ hasText: '已匯出' })).toHaveCount(0);

    // Import the file back: the file picker is the system's, so the chosen file
    // is handed to the same hidden input the menu item opens.
    await page.locator('input[type=file]').setInputFiles({
      name: file.name,
      mimeType: 'application/json',
      buffer: Buffer.from(file.text, 'utf8'),
    });
    await expect(page.getByText('已匯入 1 條指令，1 條同名另存副本')).toBeVisible();
    await expect(list(page).getByRole('button', { name: /小紅書口吻（副本）/ })).toBeVisible();
    const items = (await c.ai.prompts.list()).items.filter((p) => !p.builtin);
    expect(items.map((p) => p.name)).toEqual(['小紅書口吻', '小紅書口吻（副本）']);
    // The prompt that was already there is untouched.
    expect(items[0]?.revision).toBe(1);
    await shot(page, '9-imported');
  });
});

test('Prompt 頁：淺色、深色與 English 都排得下', async ({ desktop }) => {
  test.setTimeout(90_000);
  const { page, c } = await setUp(desktop);
  await c.ai.prompts.create({
    name: '小紅書口吻',
    content: '把 {選取} 改寫成小紅書口吻：短句、每 2–3 句分段。使用 {語言}。',
    group: '小紅書',
  });
  await c.ai.prompts.create({
    name: '公眾號開頭鉤子',
    content: '依 {全文} 寫三個公眾號開頭段落。使用 {語言}。',
    group: '公眾號',
    scene: 'full',
  });
  await page.reload();
  await openPrompts(page);
  await expect(page.getByText('6 個內建 · 2 個自訂')).toBeVisible();
  await shot(page, '10-light');

  // Both times the interface is still 繁體中文 (English is chosen there).
  const openSettings = () => goTo(page, '設定');

  await test.step('深色', async () => {
    await openSettings();
    await page
      .getByRole('radiogroup', { name: '主題' })
      .getByRole('radio', { name: '深色' })
      .click();
    await expect
      .poll(() => page.evaluate<string | null>('document.documentElement.dataset.theme ?? null'))
      .toBe('dark');
    await openPrompts(page);
    await list(page)
      .getByRole('button', { name: /小紅書口吻/ })
      .click();
    await expect(content(page)).toHaveValue(/小紅書口吻/);
    await shot(page, '11-dark');
  });

  await test.step('English', async () => {
    await openSettings();
    await page
      .getByRole('radiogroup', { name: '語言' })
      .getByRole('radio', { name: 'English' })
      .click();
    const mainNav = page.getByRole('navigation', { name: 'Main navigation' });
    if (V2) {
      // Shell v2 (QC-180): Prompt is reached from AI Studio's header, both in English.
      await expect(mainNav.getByRole('button', { name: 'AI Studio', exact: true })).toBeVisible();
      await mainNav.getByRole('button', { name: 'AI Studio', exact: true }).click();
      await page.getByRole('button', { name: 'Prompt library', exact: true }).click();
    } else {
      await expect(mainNav.getByRole('button', { name: 'Prompts' })).toBeVisible();
      await mainNav.getByRole('button', { name: 'Prompts', exact: true }).click();
    }
    await expect(page.getByText('6 built-in · 2 custom')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Prompts' })).toBeVisible();
    await page
      .getByRole('region', { name: 'Prompts' })
      .getByRole('button', { name: /小紅書口吻/ })
      .click();
    await expect(page.getByRole('region', { name: 'Prompt editor' })).toBeVisible();
    await shot(page, '12-english-dark');
  });
});
