import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import { test } from '../fixtures/desktop.js';
import { checkLayout, settle } from '../fixtures/layout.js';
import { switchToV2 } from '../fixtures/shell.js';

/*
 * QC-283: 標題, 描述 and 標籤 are copied one by one or all at once, from 適配 and from 發布's
 * check, for publishing by hand. What is copied is what the platform shows now: following the
 * original, and words not saved yet. The e2e clipboard is the main process's `qcE2e`, never the
 * person's. QC283_SHOTS=<dir> saves the pictures for the side-by-side.
 */

const TITLE = '周末露营清单';
const pane = (page: Page): Locator => page.locator('.tab-pane:not([hidden])');
const stage = (page: Page): Locator => pane(page).locator('.v2-stage');
const check = (page: Page): Locator =>
  pane(page).locator('.side').getByRole('region', { name: '發布檢查' });
const copy = (root: Locator, name: string): Locator =>
  root.getByRole('button', { name: `複製${name}`, exact: true });

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['QC283_SHOTS'];
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png` });
}

async function e2eSet(app: ElectronApplication, patch: Record<string, unknown>): Promise<void> {
  await app.evaluate((_electron, p) => {
    const g = globalThis as { qcE2e?: Record<string, unknown> };
    g.qcE2e = { ...(g.qcE2e ?? {}), ...p };
  }, patch);
}

const clipboard = (app: ElectronApplication): Promise<string | null> =>
  app.evaluate(() => {
    const g = globalThis as { qcE2e?: { clipboard: { text?: string } | null } };
    return g.qcE2e?.clipboard?.text ?? null;
  });

const toPlatform = (page: Page, name: RegExp): Promise<void> =>
  pane(page)
    .locator('.v2-platbar')
    .getByRole('tablist', { name: '平台' })
    .getByRole('tab', { name })
    .click();

/** Presses it, reads the clipboard, and waits for the answer on the button. */
async function copied(app: ElectronApplication, button: Locator): Promise<string | null> {
  await e2eSet(app, { clipboard: null });
  await button.click();
  await expect(button).toHaveText('已複製');
  return clipboard(app);
}

async function openWork(page: Page, title: string): Promise<void> {
  await page
    .getByRole('navigation', { name: '主導航' })
    .getByRole('button', { name: /^全部作品/ })
    .first()
    .click();
  await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
  await expect(pane(page)).toHaveAttribute('data-mode', /create|adapt|publish/);
}

test('v2 適配與發布：標題、描述、標籤各自複製或一次複製（QC-283）', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { app, page, backend } = desktop;
  const work = await backend.client.works.create({
    title: TITLE,
    markdown: '先列清单，再装车。\n',
    tags: ['露营', '新手 装备'],
    source: 'mac-app',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);
  await openWork(page, TITLE);
  await expect(pane(page).locator('.qc-md-editor__content')).toBeVisible();
  await page.keyboard.press('Alt+Meta+Digit2');
  const form = stage(page);

  await test.step('小紅書：跟隨原稿的標題和標籤；沒有描述這一欄', async () => {
    await toPlatform(page, /小紅書/);
    expect(await copied(app, copy(form, '標題'))).toBe(TITLE);
    expect(await copied(app, copy(form, '標籤'))).toBe('#露营 #新手装备');
    await expect(copy(form, '描述')).toHaveCount(0);
    expect(await copied(app, copy(form, '全部'))).toBe(`${TITLE}\n\n#露营 #新手装备`);
  });

  await test.step('抖音：空的描述不能按；按鈕的「已複製」不跟到別的平台', async () => {
    await toPlatform(page, /抖音/);
    await expect(copy(form, '標題')).toHaveText('複製');
    await expect(copy(form, '描述')).toBeDisabled();
    expect(await copied(app, copy(form, '全部'))).toBe(`${TITLE}\n\n#露营 #新手装备`);
  });

  const desc = '第一次露营带什么？#露营 看这篇。\n\n帐篷、灯、水。';
  await test.step('還沒存的字也複製得到；描述寫過的標籤不在全部裡重複', async () => {
    // Nothing is saved while the service refuses: only the screen has these words.
    // The app reaches the service from its main process (bridgeFetch), so refuse
    // writes on the in-process service rather than page.route.
    const variants = backend.variants;
    const realPatch = variants.patch.bind(variants);
    variants.patch = () => Promise.reject(new Error('save blocked by test'));
    try {
      await form.getByRole('textbox', { name: '描述' }).fill(desc);
      expect(await copied(app, copy(form, '描述'))).toBe(desc);
      await form.getByRole('textbox', { name: '標題' }).fill('新手露营带什么');
      expect(await copied(app, copy(form, '標題'))).toBe('新手露营带什么');
      expect(await copied(app, copy(form, '全部'))).toBe(`新手露营带什么\n\n${desc}\n\n#新手装备`);
      const tag = form.getByRole('textbox', { name: '輸入標籤' });
      await tag.fill('秋天');
      expect(await copied(app, copy(form, '標籤'))).toBe('#露营 #新手装备 #秋天');
      await expect(tag).toBeFocused();
      await expect(tag).toHaveValue('秋天');
      const saved = await backend.client.variants.get(work.id, 'douyin');
      expect([saved.title, saved.summary]).toEqual([TITLE, null]);
    } finally {
      variants.patch = realPatch;
    }
  });

  await test.step('鍵盤：焦點在按鈕上按空白鍵', async () => {
    await e2eSet(app, { clipboard: null });
    await copy(form, '描述').focus();
    await page.keyboard.press('Space');
    await expect(copy(form, '描述')).toHaveText('已複製');
    expect(await clipboard(app)).toBe(desc);
    await expect(copy(form, '描述')).toBeFocused();
  });

  await test.step('複製失敗：按鈕上說，剪貼簿不動，可以再按', async () => {
    await e2eSet(app, { clipboardFails: true, clipboard: null });
    await copy(form, '標題').click();
    await expect(copy(form, '標題')).toHaveText('複製失敗');
    expect(await clipboard(app)).toBeNull();
    await settle(page);
    expect(await checkLayout(page)).toEqual([]);
    await shot(page, 'failed');
    await e2eSet(app, { clipboardFails: false });
    expect(await copied(app, copy(form, '標題'))).toBe('新手露营带什么');
  });

  await test.step('超過上限照樣複製，警示還在', async () => {
    const long = '长'.repeat(80);
    await form.getByRole('textbox', { name: '標題' }).fill(long);
    expect(await copied(app, copy(form, '標題'))).toBe(long);
    await expect(
      form.getByRole('region', { name: '標題', exact: true }).locator('.pd-count--over'),
    ).toBeVisible();
    await form.getByRole('textbox', { name: '標題' }).fill('新手露营带什么');
  });

  await test.step('發布：檢查清單上逐項複製與複製全部', async () => {
    await page.keyboard.press('Alt+Meta+Digit3');
    await stage(page).getByRole('button', { name: '打開發布檢查' }).click();
    await expect(check(page)).toBeVisible();
    expect(await copied(app, copy(check(page), '標題'))).toBe('新手露营带什么');
    expect(await copied(app, copy(check(page), '描述'))).toBe(desc);
    expect(await copied(app, copy(check(page), '標籤'))).toBe('#露营 #新手装备 #秋天');
    expect(await copied(app, copy(check(page), '全部'))).toBe(
      `新手露营带什么\n\n${desc}\n\n#新手装备 #秋天`,
    );
    await toPlatform(page, /公眾號/);
    await expect(copy(check(page), '摘要')).toHaveCount(0);
    expect(await copied(app, copy(check(page), '全部'))).toBe(`${TITLE}\n\n#露营 #新手装备`);
    await toPlatform(page, /視頻號/);
    expect(await copied(app, copy(check(page), '標題'))).toBe(TITLE);
  });

  for (const scheme of ['light', 'dark'] as const) {
    await test.step(`版面：${scheme}`, async () => {
      await page.emulateMedia({ colorScheme: scheme });
      await toPlatform(page, /抖音/);
      for (const [key, name] of [
        ['Digit2', 'adapt'],
        ['Digit3', 'publish'],
      ] as const) {
        await page.keyboard.press(`Alt+Meta+${key}`);
        await expect(pane(page)).toHaveAttribute('data-mode', name);
        for (const width of [1440, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await settle(page);
          expect(await checkLayout(page)).toEqual([]);
          await shot(page, `${name}-${String(width)}-${scheme}`);
        }
      }
    });
  }
});

const PLATFORMS = [
  ['xiaohongshu', /小紅書/],
  ['wechat_mp', /公眾號/],
  ['douyin', /抖音/],
  ['wechat_channels', /視頻號/],
] as const;

test('v2 一次複製：視頻、貼圖、長文在各自的平台複製到什麼（QC-283）', async ({ desktop }) => {
  test.setTimeout(180_000);
  const { app, page, backend } = desktop;
  const c = backend.client;
  const own = '作品自己的描述 #湖边\n第二行';
  const picture = (
    await c.assets.upload({ data: await pngBytes(600, 800, '#B5442E'), filename: 'lake.png' })
  ).asset.id;
  const works = [
    { type: 'video', title: '湖边视频' },
    { type: 'image', title: '湖边贴图' },
    { type: 'article', title: '湖边长文' },
  ] as const;
  for (const { type, title } of works) {
    const work = await c.works.create({
      type,
      title,
      tags: ['湖边', '日落'],
      source: 'mac-app',
      ...(type === 'article' ? { markdown: '长文的正文。\n' } : {}),
    });
    if (type !== 'article')
      await c.works.patch(work.id, {
        base_revision: work.current_revision_id,
        description: own,
        ...(type === 'image' ? { images: [picture] } : {}),
      });
    for (const [platform] of PLATFORMS) {
      if (platform === 'xiaohongshu') continue;
      const v = await c.variants.get(work.id, platform);
      await c.variants.patch(work.id, platform, {
        base_revision: v.revision,
        summary: `${platform} 的描述`,
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToV2(page);

  for (const { type, title } of works) {
    const expected = (platform: string): string => {
      if (platform !== 'xiaohongshu') return `${title}\n\n${platform} 的描述\n\n#湖边 #日落`;
      // The work's description is the post there, and has one of the tags in it already.
      return type === 'article' ? `${title}\n\n#湖边 #日落` : `${title}\n\n${own}\n\n#日落`;
    };
    // A video is published to 抖音 and 視頻號 only; 小紅書 is where an article has no description.
    const tabs = PLATFORMS.filter(([p]) =>
      type === 'video'
        ? p === 'douyin' || p === 'wechat_channels'
        : type === 'image' || p === 'xiaohongshu',
    );
    await test.step(title, async () => {
      await openWork(page, title);
      await page.keyboard.press('Alt+Meta+Digit2');
      await expect(pane(page)).toHaveAttribute('data-mode', 'adapt');
      for (const [platform, name] of tabs) {
        await toPlatform(page, name);
        expect(await copied(app, copy(stage(page), '全部')), platform).toBe(expected(platform));
        if (platform === 'xiaohongshu') {
          if (type === 'article') await expect(copy(stage(page), '描述')).toHaveCount(0);
          else expect(await copied(app, copy(stage(page), '描述'))).toBe(own);
        }
      }
      await page.keyboard.press('Alt+Meta+Digit3');
      await expect(pane(page)).toHaveAttribute('data-mode', 'publish');
      await stage(page).getByRole('button', { name: '打開發布檢查' }).click();
      for (const [platform, name] of tabs) {
        await toPlatform(page, name);
        expect(await copied(app, copy(check(page), '全部')), platform).toBe(expected(platform));
      }
    });
  }
});
