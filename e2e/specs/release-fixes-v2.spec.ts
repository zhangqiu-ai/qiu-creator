import { expect, type Locator, type Page } from '@playwright/test';
import { ok, streamed } from '../../services/mac-server/test/fake-ai.js';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { switchToV2 } from '../fixtures/shell.js';
import { showSideTab } from '../fixtures/side.js';

/*
 * QC-268, before the release (real models found these; here local fakes and a temporary
 * CREATORHUB_HOME): words to the conversation never act on the paragraph the caret happens to be
 * in, ⌥⌘1–3 and ⌥⌘0 never change the text, and an undo does not ask to generate again.
 */

const P = [
  '第一步，先把土浇透。',
  '第二步，把番茄苗放进盆里。记得戴手套。',
  '第三步，压实土，再浇一次水。',
] as const;
const BODY = `${P.join('\n\n')}\n`;
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const panel = (page: Page): Locator =>
  pane(page).getByRole('complementary', { name: 'AI，作品 AI 助手' });
const content = (page: Page): Locator => pane(page).locator('.qc-md-editor__content');
const chip = (page: Page): Locator => panel(page).getByRole('button', { name: /^本輪目標/ });
const input = (page: Page): Locator => panel(page).getByRole('textbox', { name: '交代這篇作品' });
const lock = (page: Page): Locator => panel(page).locator('.yj-lock');

type Desktop = Parameters<Parameters<typeof test>[2]>[0]['desktop'];

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC268_SHOTS'];
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function openWork(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: '种番茄' }).first().click();
  await expect(content(page)).toContainText(P[2]);
}

async function open({ page, backend }: Desktop) {
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const work = await c.works.create({ title: '种番茄', markdown: BODY, source: 'mac-app' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await openWork(page);
  const markdown = async () => (await c.works.get(work.id)).markdown;
  /** The target of the newest message the author sent, as the service kept it. */
  const target = async () =>
    (await c.conversation.list(work.id)).items.filter((m) => m.role === 'author').at(-1)?.target;
  return { markdown, target };
}

async function say(desktop: Desktop, words: string, reply: string): Promise<void> {
  const { page, upstream } = desktop;
  upstream.script('anthropic', streamed('anthropic', { chunks: [reply] }));
  await input(page).fill(words);
  await input(page).press('Enter');
  await expect(panel(page).locator('.yj-a').last()).toHaveText(reply);
  // Ended: the next message is not taken while a reply is still on its way.
  await expect(panel(page).locator('.yj-caret, .yj-a[data-streaming]')).toHaveCount(0);
}

test('v2 對話：游標停在第三段、沒有選取時，送出的目標是全文；鎖定段落看得見、一鍵回全文（QC-268）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, upstream } = desktop;
  const { markdown, target } = await open(desktop);
  await showSideTab(page, 'AI');

  await test.step('游標在第三段：對話是全文，快捷指令寫明只改第三段', async () => {
    await content(page).getByText(P[2]).click();
    await expect(panel(page).locator('.yj-qa__scope')).toHaveText('指令只改第 3 段');
    await expect(chip(page)).toContainText('原稿 · 全文');
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'caret');
    await say(desktop, '第二步的「记得戴手套」刪掉會比較好嗎？', '可以刪。');
    expect(await target()).toEqual({ kind: 'body', scope: 'full' });
  });

  await test.step('打了指令：目標標籤改成指令的範圍', async () => {
    await input(page).fill('/潤色 再口語一點');
    await expect(chip(page)).toContainText('原稿 · 第 3 段');
    await input(page).fill('');
    await expect(chip(page)).toContainText('原稿 · 全文');
  });

  await test.step('關掉再打開：還是全文', async () => {
    await page.keyboard.press('Meta+w');
    await openWork(page);
    await showSideTab(page, 'AI');
    await expect(chip(page)).toContainText('原稿 · 全文');
    await say(desktop, '哪一步最清楚？', '第一步。');
    expect(await target()).toEqual({ kind: 'body', scope: 'full' });
  });

  await test.step('自己鎖定第三段：看得見，游標移走也不變，送出照鎖定的', async () => {
    await content(page).getByText(P[2]).click();
    await chip(page).click();
    const item = page.getByRole('menuitemradio', { name: /第 3 段/ });
    await expect(item).toContainText('鎖定這段');
    await settle(page);
    await shot(page, 'menu');
    await item.click();
    await expect(lock(page)).toContainText('已鎖定第 3 段');
    await expect(lock(page)).toContainText('压实土');
    await content(page).getByText(P[0]).click();
    await expect(chip(page)).toContainText('原稿 · 第 3 段');
    await expect(panel(page).locator('.yj-qa__scope')).toHaveCount(0);
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'locked');
    await say(desktop, '這步夠清楚嗎？', '夠清楚。');
    expect(await target()).toMatchObject({
      kind: 'body',
      scope: 'paragraph',
      range: { start: BODY.indexOf(P[2]), end: BODY.indexOf(P[2]) + P[2].length },
    });
  });

  await test.step('前面多寫幾個字，鎖定的還是同一段', async () => {
    await content(page).getByText(P[0]).click();
    await page.keyboard.press('End');
    await page.keyboard.type('慢慢浇。');
    await expect(lock(page)).toContainText('已鎖定第 3 段');
    await expect.poll(markdown).toContain('慢慢浇。');
    await say(desktop, '這步還清楚嗎？', '好。');
    const start = (await markdown()).indexOf(P[2]);
    expect(await target()).toMatchObject({ range: { start, end: start + P[2].length } });
  });

  await test.step('改回全文：一鍵解除', async () => {
    await lock(page).getByRole('button', { name: '改回全文' }).click();
    await expect(lock(page)).toHaveCount(0);
    await expect(chip(page)).toContainText('原稿 · 全文');
    await say(desktop, '整篇清楚嗎？', '很順。');
    expect(await target()).toEqual({ kind: 'body', scope: 'full' });
  });

  await test.step('對話沒有動過正文', async () => {
    expect(await markdown()).toBe(BODY.replace(P[0], `${P[0]}慢慢浇。`));
    expect(upstream.for('anthropic')).toHaveLength(5);
  });
});

test('v2 在正文按 ⌥⌘1–3、⌥⌘0：只切階段或側欄，原稿一字不變；⌃⌥ 加數字才是標題（QC-268）', async ({
  desktop,
}) => {
  const { page, backend } = desktop;
  const { markdown } = await open(desktop);
  const work = (await backend.client.works.list({})).items[0];
  if (work === undefined) throw new Error('no work');
  const caret = async () => {
    await content(page).getByText(P[2]).click();
    await expect(content(page)).toBeFocused();
  };
  for (const [digit, mode] of [
    [2, 'adapt'],
    [3, 'publish'],
    [1, 'create'],
  ] as const) {
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
    await caret();
    await page.keyboard.press(`Alt+Meta+Digit${String(digit)}`);
    await expect(pane(page)).toHaveAttribute('data-mode', mode);
  }
  await caret();
  for (const digit of [0, 0, 4, 5, 6]) await page.keyboard.press(`Alt+Meta+Digit${String(digit)}`);
  await expect(content(page).locator('h1, h2, h3, h4, h5, h6')).toHaveCount(0);
  await page.keyboard.press('Meta+s');
  await expect
    .poll(async () => (await backend.client.works.get(work.id)).current_revision_id)
    .toBe(work.current_revision_id);
  expect(await markdown()).toBe(BODY);

  await caret();
  await page.keyboard.press('Control+Alt+Digit2');
  await expect(content(page).locator('h2')).toHaveText(P[2]);
  await expect.poll(markdown).toBe(BODY.replace(P[2], `## ${P[2]}`));
  await page.keyboard.press('Control+Alt+Digit0');
  await expect.poll(markdown).toBe(BODY);
  await pane(page).locator('[data-tb="block"]').click();
  await expect(page.getByRole('option', { name: '標題 2' })).toContainText('⌃⌥2');
  await settle(page);
  await shot(page, 'headings');
});

test('v2 在正文的程式碼區塊按 ⌥⌘1、⇧⌘K、⌘/：程式碼一字不變（QC-268）', async ({ desktop }) => {
  const { page, backend } = desktop;
  const c = backend.client;
  const code = `${P[0]}\n\n\`\`\`js\nconst a = 1;\nconst b = 2;\n\`\`\`\n`;
  await open(desktop);
  const work = (await c.works.list({})).items[0];
  if (work === undefined) throw new Error('no work');
  await c.works.patch(work.id, { base_revision: work.current_revision_id, markdown: code });
  const line = content(page).locator('.cm-line').filter({ hasText: 'const b' });
  for (const key of ['Alt+Meta+Digit1', 'Shift+Meta+K', 'Meta+/']) {
    await line.click();
    await page.keyboard.press(key);
    await expect(line).toHaveText('const b = 2;');
    await page.keyboard.press('Escape');
  }
  await settle(page);
  expect((await c.works.get(work.id)).markdown).toBe(code);
});

test('v2 撤銷「接著往下寫」後，對話裡沒有「原稿已變更，請重新生成」（QC-268）', async ({
  desktop,
}) => {
  const { page, upstream } = desktop;
  const { markdown } = await open(desktop);
  await showSideTab(page, 'AI');
  upstream.script('anthropic', ok('anthropic', '第四步，放到阳台上晒太阳。'));
  await pane(page).locator('.cr-more').getByRole('button', { name: '接著往下寫' }).click();
  const note = pane(page).locator('.cr-note').filter({ hasText: 'AI 接著寫了' });
  await expect(note).toBeVisible();
  await note.getByRole('button', { name: '撤銷' }).click();
  await expect.poll(markdown).toBe(BODY);
  await expect(content(page)).not.toContainText('第四步');
  await settle(page);
  await expect(page.getByText(/原稿已變更|請重新生成/)).toHaveCount(0);
  await shot(page, 'undone');
});
