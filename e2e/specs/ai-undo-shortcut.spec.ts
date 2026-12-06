import { expect, type Locator, type Page } from '@playwright/test';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { aiAction, editMode, toLineEnd } from '../fixtures/editor.js';
import { shellOf } from '../fixtures/nav.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';
import { rewriteReply, yejianRewrite } from '../fixtures/yejian.js';

/*
 * QC-176: ⌘Z in the text, right after an AI write, takes the whole write back
 * as the 復原 on its card does (a new `restore` revision: the server's text goes
 * back too, not only the screen); ⌘⇧Z puts it back. What the person typed after
 * the write is undone first, as in any editor.
 */

const BODY = [
  '今年春天，我在六平米的阳台上种了四棵番茄。',
  '',
  '这篇把选种、育苗、搭架和授粉的过程整理出来。',
  '',
  '三月中旬播种，第七天出芽，第二十天移进大盆。',
  '',
].join('\n');
const REWRITTEN = '第七天冒出两片子叶';

const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主導航' });
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');

/** Select `text` in the visual editor as a person would (then the mouse comes up). */
async function select(page: Page, text: string): Promise<void> {
  const done = await page.evaluate<boolean>(`(() => {
    const root = document.querySelector('.tab-pane:not([hidden]) .qc-md-editor__content');
    root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    root.focus({ preventScroll: true });
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.textContent.indexOf(${JSON.stringify(text)});
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + ${String(text.length)});
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      window.dispatchEvent(new MouseEvent('mouseup'));
      return true;
    }
    return false;
  })()`);
  expect(done).toBe(true);
}

for (const shell of ['v1', 'v2'] as const) {
  test(`AI 寫入後在正文按 ⌘Z 整批撤回，⇧⌘Z 放回；之後自己打的字先撤（QC-176，${shell}）`, async ({
    desktop,
  }) => {
    const { page, backend, upstream } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    await c.ai.setKey('anthropic', 'fake-anthropic-key');
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
    const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
    if (shell === 'v2') await switchToV2(page);
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
    await expect(content(page)).toContainText('第七天出芽');
    const server = async () => (await c.works.get(work.id)).markdown;
    const sources = async () =>
      (await c.works.revisions(work.id)).items.map((r) => r.source).slice(0, 3);

    // 潤色 writes at once (決策 2026-11-28).
    await select(page, '第七天出芽');
    upstream.script('anthropic', ok('anthropic', REWRITTEN));
    await (await aiAction(page, '潤色')).click();
    await expect.poll(server).toContain(REWRITTEN);
    await expect(content(page)).toContainText(REWRITTEN);
    expect((await sources())[0]).toBe('ai_accepted');
    await content(page).focus();

    await test.step('⌘Z：正文和伺服器版本都回到寫入前', async () => {
      await page.keyboard.press('Meta+z');
      await expect.poll(server).toBe(BODY);
      await expect(content(page)).not.toContainText(REWRITTEN);
      await expect(content(page)).toContainText('第七天出芽');
      expect((await sources())[0]).toBe('restore');
    });

    await test.step('⇧⌘Z：把這次 AI 寫入放回來', async () => {
      await page.keyboard.press('Meta+Shift+z');
      await expect.poll(server).toContain(REWRITTEN);
      await expect(content(page)).toContainText(REWRITTEN);
      expect((await sources())[0]).toBe('restore');
    });
  });
}

for (const shell of ['v1', 'v2'] as const) {
  test(`從 AI 面板改寫之後，焦點回到正文按 ⌘Z 也整批撤回（QC-176，${shell}）`, async ({
    desktop,
  }) => {
    const { page, backend, upstream } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    await c.ai.setKey('anthropic', 'fake-anthropic-key');
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
    const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
    if (shell === 'v2') await switchToV2(page);
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
    await expect(content(page)).toContainText('第七天出芽');
    const server = async () => (await c.works.get(work.id)).markdown;

    await showSideTab(page, 'AI');
    const ai = page.getByRole('complementary', { name: 'AI' });
    if ((await shellOf(page)) === 'v1') {
      upstream.script('anthropic', ok('anthropic', REWRITTEN));
      // The 改寫 tab: put the caret in the paragraph, then 改寫選取段落.
      // 潤色 is the way already chosen when the panel opens.
      await content(page).getByText('第七天出芽').click();
      await ai.getByRole('button', { name: /^改寫(選取段落|全文)$/ }).click();
      const ask = ai.getByRole('group', { name: /^改寫全文（\d+ 字）？$/ });
      if (await ask.isVisible()) await ask.getByRole('button', { name: '改寫全文' }).click();
    } else {
      // 頁間 (QC-209): the selection's paragraph is the round's target; /潤色 writes it.
      upstream.script('anthropic', rewriteReply('anthropic', REWRITTEN));
      await select(page, '第七天出芽');
      await yejianRewrite(page, '潤色');
    }
    await expect.poll(server).toContain(REWRITTEN);
    await expect(content(page)).toContainText(REWRITTEN);
    // Back into the text (the caret in it), as a person who goes on writing does.
    await content(page).click();
    await page.keyboard.press('Meta+z');
    await expect.poll(server).toBe(BODY);
    await expect(content(page)).not.toContainText(REWRITTEN);
    await expect(content(page)).toContainText('第七天出芽');
  });
}

for (const shell of ['v1', 'v2'] as const) {
  test(`寫入後自己打了字：⌘Z 先撤打的字，再撤 AI 寫入；撤回後再打字，⇧⌘Z 不放回（QC-176，${shell}）`, async ({
    desktop,
  }) => {
    const { page, backend, upstream } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    await c.ai.setKey('anthropic', 'fake-anthropic-key');
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
    const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
    if (shell === 'v2') await switchToV2(page);
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
    await expect(content(page)).toContainText('第七天出芽');
    const server = async () => (await c.works.get(work.id)).markdown;

    await select(page, '第七天出芽');
    upstream.script('anthropic', ok('anthropic', REWRITTEN));
    await (await aiAction(page, '潤色')).click();
    await expect.poll(server).toContain(REWRITTEN);

    await test.step('在第一段尾打一個字；⌘Z 撤掉它，AI 寫入還在', async () => {
      await content(page).getByText('今年春天').click();
      await toLineEnd(page);
      await page.keyboard.type('Z');
      await expect.poll(server).toContain('番茄。Z');
      await page.keyboard.press('Meta+z');
      await expect(content(page)).not.toContainText('番茄。Z');
      await expect.poll(server).not.toContain('番茄。Z');
      await expect(content(page)).toContainText(REWRITTEN);
      expect(await server()).toContain(REWRITTEN);
    });

    await test.step('再按 ⌘Z：這次 AI 寫入整批撤回，伺服器版本也回到寫入前', async () => {
      await page.keyboard.press('Meta+z');
      await expect.poll(server).toBe(BODY);
      await expect(content(page)).not.toContainText(REWRITTEN);
    });

    await test.step('撤回後又打了字：⇧⌘Z 不再把 AI 寫入放回來', async () => {
      await page.keyboard.type('Y');
      await expect.poll(server).toContain('Y');
      await page.keyboard.press('Meta+Shift+z');
      // Nothing to put back for the editor's own redo either (what was typed is undone, not redone).
      await page.waitForTimeout(600);
      expect(await server()).not.toContain(REWRITTEN);
      await expect(content(page)).not.toContainText(REWRITTEN);
    });
  });
}

for (const shell of ['v1', 'v2'] as const) {
  test(`原始碼模式：AI 寫入後 ⌘Z 整批撤回，⇧⌘Z 放回（QC-176，${shell}）`, async ({ desktop }) => {
    const { page, backend, upstream } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    await c.ai.setKey('anthropic', 'fake-anthropic-key');
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
    const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
    if (shell === 'v2') await switchToV2(page);
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
    await expect(content(page)).toContainText('第七天出芽');
    await editMode(page, 'source');
    const source = pane(page).locator('textarea.qc-md-editor__source');
    const server = async () => (await c.works.get(work.id)).markdown;

    await source.evaluate((el, text) => {
      const area = el as unknown as {
        value: string;
        focus: () => void;
        setSelectionRange: (a: number, b: number) => void;
      };
      const at = area.value.indexOf(text);
      area.focus();
      area.setSelectionRange(at, at + text.length);
      const w = globalThis as unknown as {
        dispatchEvent: (e: unknown) => void;
        MouseEvent: new (type: string) => unknown;
      };
      w.dispatchEvent(new w.MouseEvent('mouseup'));
    }, '第七天出芽');
    upstream.script('anthropic', ok('anthropic', REWRITTEN));
    await (await aiAction(page, '潤色')).click();
    await expect.poll(server).toContain(REWRITTEN);
    await expect(source).toHaveValue(new RegExp(REWRITTEN));
    await source.focus();

    await page.keyboard.press('Meta+z');
    await expect.poll(server).toBe(BODY);
    await expect(source).toHaveValue(BODY);

    await page.keyboard.press('Meta+Shift+z');
    await expect.poll(server).toContain(REWRITTEN);
    await expect(source).toHaveValue(new RegExp(REWRITTEN));
  });
}

/*
 * QC-183: an AI image put in the text is taken back by ⌘Z as a rewrite is (QC-176), the latest of the
 * AI writes first; ⇧⌘Z puts it back. A cover is not in the text: 復原 is its way, not the keys.
 */
const IMAGE_MODEL = 'gpt-image-1';
const IMAGE_ALT = '清晨的竹林';

for (const shell of ['v1', 'v2'] as const) {
  test(`AI 配圖插入正文後：⌘Z 整批撤回，⇧⌘Z 放回；寫入後打字先撤打的字；最近的 AI 寫入先撤（QC-183，${shell}）`, async ({
    desktop,
  }) => {
    const { page, backend, upstream } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    await c.ai.setKey('anthropic', 'fake-anthropic-key');
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
    const relay = await c.ai.setKey(
      'new-api',
      'sk-relay-fake-0123456789',
      'https://relay.invalid/v1',
    );
    await c.ai.consent('new-api', relay.notice.version, relay.notice.credential_id ?? '');
    upstream.modelsReply = { body: { data: [{ id: IMAGE_MODEL }] } };
    const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
    if (shell === 'v2') await switchToV2(page);
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
    await expect(content(page)).toContainText('第七天出芽');
    const server = async () => (await c.works.get(work.id)).markdown;
    const hasImage = async () => new RegExp(`!\\[${IMAGE_ALT}\\]\\(assets/`).test(await server());

    let costAsked = false;
    /** 配圖 on the paragraph, the first image, 插入正文 with a caption. */
    const putImageIn = async (text: string) => {
      upstream.imageReplies.push({
        body: {
          created: 1,
          data: [{ b64_json: (await pngBytes(320, 180, '#9E4428')).toString('base64') }],
        },
      });
      await select(page, text);
      await (await aiAction(page, '配圖')).click();
      if (!costAsked) {
        // The relay has no price for the model: the first time asks (and is told not to again).
        const ask = page.getByRole('dialog', { name: '這次生成的費用無法預估' });
        await expect(ask).toBeVisible();
        await ask.getByLabel('這個模型不再提示').check();
        await ask.getByRole('button', { name: '仍要生成' }).click();
        costAsked = true;
      }
      const slot = page.locator('.imgslot-wrap');
      await expect(slot.locator('img')).toBeVisible();
      await page.getByRole('textbox', { name: '圖說' }).fill(IMAGE_ALT);
      await slot.getByRole('button', { name: '插入正文' }).click();
      await expect.poll(hasImage).toBe(true);
      await expect(content(page).locator('img')).toBeVisible();
    };

    await putImageIn('第七天出芽');
    const written = await server();
    await content(page).click();

    await test.step('⌘Z：圖從正文和伺服器版本一起拿掉', async () => {
      await page.keyboard.press('Meta+z');
      await expect.poll(server).toBe(BODY);
      await expect(content(page).locator('img')).toHaveCount(0);
    });

    await test.step('⇧⌘Z：圖放回來', async () => {
      await page.keyboard.press('Meta+Shift+z');
      await expect.poll(server).toBe(written);
      await expect(content(page).locator('img')).toBeVisible();
    });

    await test.step('寫入後在第一段尾打一個字：⌘Z 先撤那個字，圖還在；再按 ⌘Z 才撤圖', async () => {
      await content(page).getByText('今年春天').click();
      await toLineEnd(page);
      await page.keyboard.type('Z');
      await expect.poll(server).toContain('番茄。Z');
      await page.keyboard.press('Meta+z');
      await expect.poll(server).not.toContain('番茄。Z');
      expect(await hasImage()).toBe(true);
      await page.keyboard.press('Meta+z');
      await expect.poll(server).toBe(BODY);
      await expect(content(page).locator('img')).toHaveCount(0);
    });

    await test.step('先配圖、再潤色另一段：⌘Z 先撤最近的潤色，再按一次撤配圖', async () => {
      await putImageIn('第七天出芽');
      const withImage = await server();
      upstream.script('anthropic', ok('anthropic', '今年春天，阳台上种了四棵番茄。'));
      await select(page, '今年春天，我在六平米的阳台上种了四棵番茄。');
      await (await aiAction(page, '潤色')).click();
      await expect.poll(server).toContain('今年春天，阳台上种了四棵番茄。');
      // The caret back in the text (a click would land on what the write put over it).
      await content(page).focus();
      await page.keyboard.press('Meta+z');
      await expect.poll(server).toBe(withImage);
      await page.keyboard.press('Meta+z');
      await expect.poll(server).toBe(BODY);
    });
  });
}

/*
 * QC-188: ⌘Z pressed again before the first one is done (a restore is a round trip to the service)
 * takes the next write back, not the same one twice.
 */
for (const shell of ['v1', 'v2'] as const) {
  test(`⌘Z 連按兩下：先撤最近的潤色，再撤配圖，不重複撤同一次（QC-188，${shell}）`, async ({
    desktop,
  }) => {
    const { page, backend, upstream } = desktop;
    const c = backend.client;
    await page.setViewportSize({ width: 1440, height: 900 });
    await c.ai.setKey('anthropic', 'fake-anthropic-key');
    await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
    const relay = await c.ai.setKey(
      'new-api',
      'sk-relay-fake-0123456789',
      'https://relay.invalid/v1',
    );
    await c.ai.consent('new-api', relay.notice.version, relay.notice.credential_id ?? '');
    upstream.modelsReply = { body: { data: [{ id: IMAGE_MODEL }] } };
    const work = await c.works.create({ title: '番茄', markdown: BODY, source: 'mac-app' });
    if (shell === 'v2') await switchToV2(page);
    await nav(page)
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: '番茄' }).first().click();
    await expect(content(page)).toContainText('第七天出芽');
    const server = async () => (await c.works.get(work.id)).markdown;

    upstream.imageReplies.push({
      body: {
        created: 1,
        data: [{ b64_json: (await pngBytes(320, 180, '#9E4428')).toString('base64') }],
      },
    });
    await select(page, '第七天出芽');
    await (await aiAction(page, '配圖')).click();
    const ask = page.getByRole('dialog', { name: '這次生成的費用無法預估' });
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: '仍要生成' }).click();
    const slot = page.locator('.imgslot-wrap');
    await expect(slot.locator('img')).toBeVisible();
    await page.getByRole('textbox', { name: '圖說' }).fill(IMAGE_ALT);
    await slot.getByRole('button', { name: '插入正文' }).click();
    await expect.poll(async () => (await server()).includes('assets/')).toBe(true);
    await expect(content(page).locator('img')).toBeVisible();
    const withImage = await server();

    upstream.script('anthropic', ok('anthropic', '今年春天，阳台上种了四棵番茄。'));
    await select(page, '今年春天，我在六平米的阳台上种了四棵番茄。');
    await (await aiAction(page, '潤色')).click();
    await expect.poll(server).toContain('今年春天，阳台上种了四棵番茄。');
    await content(page).focus();

    // Both keys at once: the second comes before the first restore is read back.
    await page.keyboard.press('Meta+z');
    await page.keyboard.press('Meta+z');
    await expect.poll(server).toBe(BODY);
    await expect(content(page).locator('img')).toHaveCount(0);
    expect(withImage).not.toBe(BODY);
  });
}
