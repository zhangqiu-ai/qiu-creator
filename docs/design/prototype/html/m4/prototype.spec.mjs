import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const pageURL = new URL('index.html', import.meta.url).href;
const shot = (page, name) =>
  page.screenshot({ path: fileURLToPath(new URL('shots/' + name + '.png', import.meta.url)) });
const button = (page, name) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => {
    throw err;
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text());
  });
  await page.route(/^https?:/, (route) => {
    throw new Error(route.request().url());
  });
});
test('離線入口與視窗', async ({ page }) => {
  for (const [width, height, theme] of [
    [1440, 900, 'light'],
    [1280, 800, 'dark'],
    [800, 650, 'light'],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(pageURL + '?theme=' + theme);
    await expect(button(page, '小紅書')).toBeVisible();
    await expect(page.getByLabel('Markdown 編輯區')).toBeVisible();
    await page.evaluate(() => globalThis.document.fonts.ready);
    await shot(page, 'ready-' + width);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBe(width);
  }
});

// Let React commit each elapsed timer before advancing to the next.
async function advance(page, ms) {
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    await page.clock.runFor(Math.min(100, ms - elapsed));
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => {
            ch.port1.close();
            ch.port2.close();
            resolve();
          };
          ch.port2.postMessage(0);
        }),
    );
  }
}
const start = async (page, params = '') => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.install({ time: new Date('2026-12-18T08:00:00Z') });
  await page.goto(pageURL + '?' + params);
  await page.clock.pauseAt(new Date('2026-12-18T08:00:10Z'));
};
for (const [site, type] of [
  ['xhs', '圖文'],
  ['xhs', '影片'],
  ['dy', '影片'],
  ['dy', '圖文'],
  ['wx', '文章'],
  ['wx', '貼圖'],
]) {
  test(site + ' ' + type + ' 填入、接手與本人操作', async ({ page }) => {
    await start(page, 'site=' + site + '&type=' + type);
    const publish = site === 'wx' ? '發表' : '發布';
    await expect(button(page, publish)).toBeDisabled();
    await button(page, '填寫並上傳').click();
    await expect(button(page, '停止並接手')).toBeVisible();
    await advance(page, 1700);
    if (site === 'xhs' && type === '圖文') await shot(page, 'upload');
    await advance(page, 5000);
    await expect(page.getByText('已交還本人 · 尚未發布')).toBeVisible();
    await expect(page.getByLabel('網頁標題')).toHaveValue('陽台上的第一碗小番茄');
    await expect(page.getByLabel('網頁正文')).toHaveValue(/三月埋下/);
    await expect(button(page, publish)).toBeEnabled();
    if (
      (site === 'dy' && type === '影片') ||
      (site === 'wx' && type === '文章') ||
      (site === 'xhs' && type === '圖文')
    )
      await shot(page, 'handoff-' + site);
    await page.getByLabel('網頁標題').fill('接手後的標題');
    await advance(page, 8000);
    await expect(page.getByLabel('網頁標題')).toHaveValue('接手後的標題');
    await button(page, publish).click();
    await button(page, '確認模擬' + publish).click();
    await expect(page.getByText('模擬操作完成').first()).toBeVisible();
  });
}
test('中途停止後切站再返回不覆蓋手改', async ({ page }) => {
  await start(page, 'site=xhs');
  await button(page, '填寫並上傳').click();
  await advance(page, 1550);
  await button(page, '停止並接手').click();
  await page.getByLabel('網頁標題').fill('我的文字');
  for (const name of ['新分頁', '抖音', '新分頁', '小紅書']) await button(page, name).click();
  await advance(page, 8000);
  await expect(page.getByLabel('網頁標題')).toHaveValue('我的文字');
  await expect(page.getByAltText(/^圖片 [0-9]$/)).toHaveCount(2);
});
test('異常、核對與微信草稿', async ({ page }) => {
  await start(page, 'site=xhs');
  for (const [scene, act] of [
    ['login', '完成模擬登入'],
    ['wrong', '切換帳號'],
    ['existing', '另開新稿'],
    ['empty', '補回素材'],
    ['conflict', '重新核對新版'],
  ]) {
    await page.getByLabel('情境').selectOption(scene);
    await expect(button(page, '填寫並上傳')).toHaveCount(0);
    await button(page, act).click();
    await expect(button(page, '填寫並上傳')).toBeVisible();
  }
  await page.getByLabel('情境').selectOption('offline');
  await shot(page, 'offline');
  await button(page, '核對後繼續').click();
  await button(page, '確認缺少，繼續上傳').click();
  await advance(page, 5500);
  await expect(page.getByAltText(/^圖片 [0-9]$/)).toHaveCount(4);
  await button(page, '新分頁').click();
  await button(page, '公眾號').click();
  await button(page, '傳到草稿箱').click();
  await button(page, '建立草稿').click();
  await advance(page, 2000);
  await button(page, '開啟草稿').click();
  await expect(page.getByLabel('網頁標題')).toHaveValue('陽台上的第一碗小番茄');
});

test('窄視窗核對、手動限制與網頁失焦', async ({ page }) => {
  await start(page, 'site=xhs');
  await page.setViewportSize({ width: 760, height: 600 });
  await button(page, '查看本次上傳').click();
  await expect(page.getByRole('dialog')).toContainText('陽台上的第一碗小番茄');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await button(page, '填寫並上傳').click();
  await advance(page, 850);
  await page.evaluate(() => globalThis.window.dispatchEvent(new Event('blur')));
  await advance(page, 5200);
  await expect(page.getByLabel('網頁標題')).toHaveValue('');
  await expect(page.getByAltText(/^圖片 [0-9]$/)).toHaveCount(1);
  await page.getByLabel('情境').selectOption('manualOnly');
  await expect(button(page, '填寫並上傳')).toHaveCount(0);
  await button(page, '我來操作').click();
  await page.getByLabel('網頁標題').fill('手動準備');
  await button(page, '選取範例素材').click();
  await expect(page.getByAltText(/^圖片 [0-9]$/)).toHaveCount(4);
  await expect(button(page, '發布')).toBeDisabled();
});
test('原型庫入口、縮圖與深淺色', async ({ page }) => {
  await page.goto(new URL('../index.html', pageURL).href);
  await page.getByRole('link', { name: '從創作頁開始' }).click();
  await expect(button(page, '開啟瀏覽器')).toBeVisible();
  await page.goBack();
  await button(page, '深色').click();
  await page.getByRole('link', { name: /小紅書 · 圖文與影片/ }).click();
  await expect(button(page, '淺色')).toBeVisible();
  await button(page, '查看本次上傳').click();
  await button(page, '放大素材 2').click();
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
  await button(page, '關閉').click();
  await button(page, '淺色').click();
  await expect(button(page, '深色')).toBeVisible();
});
test('從創作打開右側瀏覽器，保留兩邊的編輯與歷史', async ({ page }) => {
  await start(page, 'closed=1');
  const editor = page.getByRole('textbox', { name: 'Markdown 編輯區' });
  const browser = page.getByRole('complementary', { name: '瀏覽器側欄' });
  const title = page.getByRole('textbox', { name: '標題', exact: true });
  await expect(browser).toHaveCount(0);
  await editor.fill('這次的收成有六顆。');
  await title.fill('週日清晨的陽台');
  await button(page, '開啟瀏覽器').click();
  await expect(browser).toBeVisible();
  const bounds = await browser.boundingBox();
  const left = await editor.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(left.x + left.width);
  await expect(page.getByRole('button', { name: '工作階段：創作' })).toBeVisible();
  await button(page, '小紅書').click();
  await button(page, '填寫並上傳').click();
  await advance(page, 6600);
  await expect(page.getByLabel('網頁正文')).toHaveValue('這次的收成有六顆。');
  await expect(page.getByLabel('網頁標題')).toHaveValue('週日清晨的陽台');
  await page.getByLabel('網頁標題').fill('平台單獨修改');
  await button(page, '關閉瀏覽器').click();
  await expect(title).toHaveValue('週日清晨的陽台');
  await button(page, '開啟瀏覽器').click();
  await button(page, '上一頁').click();
  await expect(button(page, '小紅書')).toBeVisible();
  await button(page, '下一頁').click();
  await expect(page.getByLabel('網頁標題')).toHaveValue('平台單獨修改');
  await button(page, '展寬瀏覽器').click();
  await expect(editor).toBeHidden();
  await button(page, '恢復大小').click();
  await expect(editor).toHaveText('這次的收成有六顆。');
  await button(page, 'AI 側邊欄').click();
  await expect(browser).toHaveCount(0);
  await button(page, '開啟瀏覽器').click();
  await expect(page.getByLabel('網頁標題')).toHaveValue('平台單獨修改');
});

test('右欄拖寬、輸入網址與回到新分頁', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(pageURL);
  const browser = page.getByRole('complementary', { name: '瀏覽器側欄' });
  const handle = await page.getByLabel('調整瀏覽器寬度').boundingBox();
  const width = (await browser.boundingBox()).width;
  await page.mouse.move(handle.x + handle.width / 2, 320);
  await page.mouse.down();
  await page.mouse.move(handle.x - 100, 320, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await browser.boundingBox()).width).toBeGreaterThan(width + 80);
  const bar = page.getByLabel('網址列');
  await bar.fill('https://mp.weixin.qq.com/');
  await bar.press('Enter');
  await expect(button(page, '傳到草稿箱')).toBeVisible();
  await button(page, '返回瀏覽器首頁').click();
  await page.getByLabel('搜尋平台').fill('抖音');
  await button(page, '前往').click();
  await expect(bar).toHaveValue('creator.douyin.com');
  await button(page, '重設').click();
  await expect(button(page, '小紅書')).toBeVisible();
  await expect(button(page, '上一頁')).toBeDisabled();
});
