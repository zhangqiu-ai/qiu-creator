import { expect, type Locator, type Page } from '@playwright/test';
import { ok } from '../../services/mac-server/test/fake-ai.js';
import { test, type Desktop } from '../fixtures/desktop.js';
import { goTo } from '../fixtures/nav.js';
import { showSideTab, showStage } from '../fixtures/side.js';

/*
 * QC-273: keys act on the work in front, and on what it shows. Works in background tabs stay
 * mounted: none of them may run AI, open a dialog or take the keys. AI is a local fake.
 */

const V2 = process.env['QC_SHELL'] === 'v2';
const FRONT = '周末写作流程';
const BACK = '阳台番茄收成';
/** 「之後不再說明」 of the first-use note was ticked. */
const INTRO_KEY = 'qc.publish.extractIntroSeen';

const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const tab = (page: Page, title: string): Locator =>
  page.getByRole('tablist', { name: '已開啟的作品' }).getByRole('tab', { name: new RegExp(title) });
const intro = (page: Page): Locator =>
  V2
    ? page.getByRole('dialog', { name: 'AI 補齊' })
    : page.locator('[role="dialog"]').filter({ hasText: /第一次用 AI/ });

/** v1: 發布資料 in the preview beside the text; v2: 適配. Both have ⌥⌘E's button or keys. */
async function showPublishData(page: Page): Promise<void> {
  if (V2) {
    await showStage(page, 'adapt');
    return;
  }
  await showSideTab(page, '預覽');
  await pane(page).locator('#preview-panel').getByRole('tab', { name: '發布資料' }).click();
}

async function openBoth(desktop: Desktop) {
  const { page, backend } = desktop;
  const c = backend.client;
  await page.setViewportSize({ width: 1600, height: 1000 });
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  const ids: Record<string, string> = {};
  for (const title of [BACK, FRONT])
    ids[title] = (
      await c.works.create({ title, markdown: `${title}的第一段正文。\n`, source: 'mac-app' })
    ).id;
  await page.reload();
  // BACK first, so FRONT ends up in front.
  for (const title of [BACK, FRONT]) {
    await goTo(page, '全部作品');
    await page
      .getByRole('region', { name: '作品', exact: true })
      .getByRole('button', { name: new RegExp(title) })
      .click();
    await expect(tab(page, title)).toHaveAttribute('aria-selected', 'true');
    await showPublishData(page);
  }
  return { c, front: ids[FRONT] ?? '', back: ids[BACK] ?? '' };
}

/** What a work's own text and its four platforms say, to compare before and after. */
async function contentOf(c: Desktop['backend']['client'], id: string) {
  const work = await c.works.get(id);
  return {
    title: work.title,
    markdown: work.markdown,
    revision: work.current_revision_id,
    variants: (await c.variants.list(id)).items.map((v) => ({
      platform: v.platform,
      revision: v.revision,
      title: v.title,
      summary: v.summary,
      tags: v.tags,
    })),
  };
}

test('⌥⌘E 只填看得到的那篇：背景那篇的內容、revision 不變，也不多送請求（QC-273 R2）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, upstream } = desktop;
  const { c, front, back } = await openBoth(desktop);
  await page.evaluate((key) => {
    localStorage.setItem(key, '1');
  }, INTRO_KEY);
  const before = await contentOf(c, back);
  const sent = upstream.seen.length;
  // Enough for both works: a background run would find a reply and write it.
  for (let i = 0; i < 8; i += 1)
    upstream.script(
      'anthropic',
      ok(
        'anthropic',
        JSON.stringify({ xiaohongshu: { title: '周末写作六小时', tags: ['写作', '流程'] } }),
      ),
    );
  await page.keyboard.press('Alt+Meta+KeyE');
  if (V2)
    await intro(page)
      .getByRole('button', { name: /^開始填/ })
      .click();
  await expect
    .poll(async () => (await c.variants.get(front, 'xiaohongshu')).tags)
    .toEqual(['写作', '流程']);
  await expect
    .poll(async () => (await c.ai.jobs({ work_id: front })).items.map((j) => j.status))
    .toEqual(['succeeded']);
  expect((await c.ai.jobs({ work_id: back })).items).toEqual([]);
  expect(await contentOf(c, back)).toEqual(before);
  const requests = upstream.seen.slice(sent).map((r) => JSON.stringify(r.body));
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.filter((r) => r.includes(BACK))).toEqual([]);
});

test('⌥⌘E 的說明視窗只開在看得到的那篇，關掉後快捷鍵照常（QC-273 R3）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page, upstream } = desktop;
  await openBoth(desktop);
  const sent = upstream.seen.length;
  await page.keyboard.press('Alt+Meta+KeyE');
  await expect(intro(page)).toHaveCount(1);
  await expect(intro(page)).toBeVisible();
  if (V2) await page.keyboard.press('Escape');
  else await intro(page).getByRole('button', { name: '取消' }).click();
  await expect(intro(page)).toHaveCount(0);
  if (V2) {
    await page.keyboard.press('Alt+Meta+Digit3');
    await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  }
  await page.keyboard.press('Meta+Digit1');
  await expect(tab(page, BACK)).toHaveAttribute('aria-selected', 'true');
  await expect(intro(page)).toHaveCount(0);
  expect(upstream.seen.length).toBe(sent);
});

test('看不到發布資料時（創作、收起的預覽、其他頁面）⌥⌘E 什麼都不做（QC-273）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, upstream } = desktop;
  await openBoth(desktop);
  const sent = upstream.seen.length;
  if (V2) {
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  } else await showSideTab(page, '歷史');
  await page.keyboard.press('Alt+Meta+KeyE');
  await expect(intro(page)).toHaveCount(0);
  await goTo(page, '素材庫');
  await page.keyboard.press('Alt+Meta+KeyE');
  await expect(intro(page)).toHaveCount(0);
  expect(upstream.seen.length).toBe(sent);
});

test('背景那篇發生版本衝突：視窗等切回去才開，不鎖住前面這篇的快捷鍵（QC-273）', async ({
  desktop,
}) => {
  test.setTimeout(120_000);
  const { page, backend } = desktop;
  const { back } = await openBoth(desktop);
  const conflict = page.locator('[aria-modal="true"]').filter({ hasText: '版本衝突' });
  await page.keyboard.press('Meta+Digit1');
  await expect(tab(page, BACK)).toHaveAttribute('aria-selected', 'true');
  if (V2) await showStage(page, 'create');
  const text = pane(page).locator('.qc-md-editor__content');
  await text.click();
  // The tab's autosave meets another writer's edit and gets a 409, once FRONT is in front.
  const service = backend.works;
  const patch = service.patch.bind(service);
  let raced = false;
  service.patch = (id, input) => {
    if (id === back && !raced && input.markdown?.includes('先写') === true) {
      raced = true;
      const now = service.get(id);
      patch(id, { baseRevision: now.current_revision_id, markdown: '另一处改的\n' });
    }
    return patch(id, input);
  };
  await page.keyboard.type('先写');
  await page.keyboard.press('Meta+Digit2');
  await expect(tab(page, FRONT)).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, BACK)).toHaveAttribute('title', /衝突/);
  await expect(conflict).toHaveCount(0);
  if (V2) {
    await page.keyboard.press('Alt+Meta+Digit1');
    await expect(pane(page)).toHaveAttribute('data-mode', 'create');
  }
  await page.keyboard.press('Meta+Digit1');
  await expect(tab(page, BACK)).toHaveAttribute('aria-selected', 'true');
  await expect(conflict).toBeVisible();
});
