import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { buffer } from 'node:stream/consumers';
import { createClient } from '../../packages/api-client/src/index.js';
import { browserPlatform, startConfirmedDraft } from '../../apps/mobile/src/lib/browserDraft.js';
import { checklistRows } from '../../apps/mobile/src/lib/publishGaps.js';
import { expect } from '@playwright/test';
import { test, type Desktop } from '../fixtures/desktop.js';
import { switchToV2 } from '../fixtures/shell.js';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';

const scenarios = [
  'wechat',
  'red',
  'article',
  'existing',
  'redirect',
  'interrupt',
  'uncertain',
  'switch',
  'offline',
  'phone-wechat',
  'pad-red',
  'phone-stop',
  'rejected-image',
] as const;
type Scenario = (typeof scenarios)[number];
async function fixture(desktop: Desktop, scenario: Scenario) {
  const { page, app, backend } = desktop;
  const wx =
    scenario === 'phone-wechat' ||
    scenario === 'article' ||
    scenario === 'wechat' ||
    scenario === 'uncertain';
  const title = 'M4 色卡 ' + scenario;
  const body = scenario === 'red' ? '兩張色卡的故事\n兩種顏色\n\n留白' : '兩張色卡的故事';
  const rich = scenario === 'article';
  const draftTitle = scenario === 'red' ? '專屬小紅書標題' : title;
  const photos = [await pngBytes(650, 810, '#008844'), await pngBytes(680, 890, '#ff4488')];
  const uploaded: Buffer[] = [];
  const drafts: { title: string; body: string; summary?: string; cover?: string }[] = [];
  let publish = 0;
  let resume = () => {};
  const hold = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const editor = await readFile(
    new URL(wx ? '../fixtures/draft-wechat.html' : '../fixtures/draft-xhs.html', import.meta.url),
  );
  const path = wx ? '/cgi-bin/appmsg' : '/publish/publish';
  const query =
    scenario === 'existing' || scenario === 'redirect' || scenario === 'rejected-image'
      ? '?' + scenario
      : scenario === 'interrupt' || scenario === 'switch'
        ? '?buffered'
        : '';
  const html = wx
    ? '<div class="new-creation__menu-item"><button class="new-creation__menu-title" onclick="window.open(\'/cgi-bin/appmsg\')">文章</button></div>'
    : `<div class="publish-video"><button class="btn-text" onclick="location.assign('/publish/publish${query}')">发布笔记</button></div>`;
  const server = createServer((req, res) => {
    const url = req.url?.split('?')[0] ?? '';
    if (req.method === 'POST') {
      void buffer(req).then(async (b) => {
        if (url === '/upload') {
          uploaded.push(b);
          if (scenario === 'rejected-image' && uploaded.length === 2) {
            res.writeHead(503);
            res.end('upload rejected');
            return;
          }
          if (scenario === 'interrupt' || scenario === 'switch' || scenario === 'phone-stop')
            await hold;
        } else if (
          wx
            ? req.url === '/cgi-bin/operate_appmsg?t=ajax-response&sub=create&type=77'
            : url === '/draft'
        ) {
          drafts.push(JSON.parse(b.toString()) as (typeof drafts)[number]);
          if (scenario === 'uncertain') {
            res.writeHead(503);
            res.end('unknown');
            return;
          }
        } else publish++;
        res.end('ok');
      });
    } else if (url.startsWith('/received/')) {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(uploaded[Number(url.slice(10))]);
    } else {
      res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' });
      res.end(url === path ? editor : '<h1>新的创作</h1>' + html);
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('fixture');
  const origin = 'http://127.0.0.1:' + String(address.port);
  try {
    await app.evaluate((_, url) => {
      process.env['CREATORHUB_E2E_DRAFT_ORIGIN'] = url;
    }, origin);
    const c = backend.client;
    const ids: string[] = [];
    for (const [i, data] of photos.entries())
      ids.push((await c.assets.upload({ data, filename: `test${i}.png` })).asset.id);
    const work = await c.works.create({ title, type: wx ? 'article' : 'image', source: 'mac-app' });
    if (wx) {
      const first = ids[0];
      if (!first) throw Error('photo');
      const { src } = await c.works.attachMedia(work.id, first);
      let markdown = body + '\n\n![圖](' + src + ')\n';
      if (rich && ids[1]) {
        const second = await c.works.attachMedia(work.id, ids[1]);
        markdown += '\n第二段與**粗體**\n\n![圖二](' + second.src + ')\n\n收尾段落';
      }
      await c.works.patch(work.id, {
        base_revision: work.current_revision_id,
        markdown,
      });
      const view = await c.variants.get(work.id, 'wechat_mp');
      await c.variants.patch(work.id, 'wechat_mp', {
        base_revision: view.revision,
        summary: '摘要內容',
        cover: { asset_id: first },
      });
    } else {
      await c.works.patch(work.id, {
        base_revision: work.current_revision_id,
        images: ids,
        description: body,
      });
      if (scenario === 'red') {
        const variant = await c.variants.get(work.id, 'xiaohongshu');
        await c.variants.patch(work.id, 'xiaohongshu', {
          base_revision: variant.revision,
          title: draftTitle,
          tags: ['色卡', '創作'],
        });
      }
    }
    if (scenario === 'switch')
      await c.works.create({ title: '分頁乙', markdown: '另一份作品', source: 'mac-app' });
    await switchToV2(page);
    if (scenario === 'phone-wechat' || scenario === 'pad-red' || scenario === 'phone-stop') {
      const { baseUrl } = backend;
      const { code } = await c.devices.createPairCode();
      const { token } = await createClient({ baseUrl, token: '' }).devices.pair({
        code,
        device_name: scenario === 'pad-red' ? 'M4 iPad' : 'M4 iPhone',
        platform: 'ios',
      });
      const phone = createClient({ baseUrl, token });
      const platform = wx ? 'wechat_mp' : 'xiaohongshu';
      if (scenario === 'phone-wechat') {
        const { items } = await phone.variants.checklist(work.id, platform);
        expect(items).toContainEqual(
          expect.objectContaining({ id: 'account', code: 'no_account' }),
        );
        const rows = checklistRows(
          items,
          work.type,
          browserPlatform(work.type, platform) === 'wechat_mp',
        );
        expect(rows.map((item) => item.id)).toContain('body');
        expect(rows.map((item) => item.id)).not.toContain('account');
      }
      const status = () => phone.browserDrafts.latest(work.id, platform);
      await expect.poll(async () => (await status()).online).toBe(true);
      const version = {
        workId: work.id,
        workRevision: (await phone.works.get(work.id)).current_revision_id,
        platform,
        variantRevision: (await phone.variants.get(work.id, platform)).revision,
      } as const;
      const request = { ...version, requestId: 'mobile-draft-request-' + scenario };
      const receipt = await startConfirmedDraft(phone.browserDrafts, request, null, () => version);
      if (!receipt) throw Error('No draft started');
      const panel = page.getByRole('complementary', { name: '瀏覽器側欄' });
      await expect(panel).toBeVisible();
      if (scenario === 'phone-stop') {
        await expect.poll(() => uploaded.length).toBe(1);
        await phone.browserDrafts.cancel(receipt.id);
        await expect.poll(async () => (await status()).job?.phase).toBe('stopped');
        resume();
        expect(drafts).toHaveLength(0);
        await expect(panel).toContainText('已停止');
      } else {
        await expect
          .poll(async () => (await status()).job?.phase, { timeout: 16000 })
          .toBe('saved');
        await expect(panel).toContainText('草稿已儲存 · 尚未發布');
        await expect(panel).toContainText('來自移動裝置');
        expect(uploaded).toEqual(wx ? photos.slice(0, 1) : photos);
        expect(drafts).toHaveLength(1);
        expect(drafts[0]).toMatchObject({ title });
        expect(drafts[0]?.body).toContain(body);
        if (wx) expect(drafts[0]?.cover).toContain('/received/0');
        const replay = await phone.browserDrafts.start(request);
        expect(replay).toMatchObject({ id: receipt.id, phase: 'saved' });
        expect(
          await startConfirmedDraft(phone.browserDrafts, request, receipt.id, () => version),
        ).toBeNull();
      }
      expect(publish).toBe(0);
      return;
    }
    if (scenario === 'switch') {
      await page
        .getByRole('navigation', { name: '主導航' })
        .getByRole('button', { name: /^全部作品/ })
        .first()
        .click();
      await page.locator('.card-grid .wcard').filter({ hasText: '分頁乙' }).first().click();
      await expect(page.getByRole('tab', { name: /分頁乙/ })).toBeVisible();
    }
    await page
      .getByRole('navigation', { name: '主導航' })
      .getByRole('button', { name: /^全部作品/ })
      .first()
      .click();
    await page.locator('.card-grid .wcard').filter({ hasText: title }).first().click();
    await expect(page.locator('.tab-pane:not([hidden])')).toHaveAttribute('data-mode', 'create');
    const launch = page.getByRole('button', { name: '開啟瀏覽器', exact: true });
    await launch.click();
    const panel = page.getByRole('complementary', { name: '瀏覽器側欄' });
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    await expect(panel).toBeVisible();
    await expect(button('抖音')).toHaveCount(0);
    if (scenario === 'wechat') {
      const controls = page.getByRole('group', { name: '視窗控制' });
      await controls.getByRole('button', { name: '展開側欄' }).click();
      await expect(panel).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
      await launch.click();
      await button('展寬瀏覽器').click();
      await page.keyboard.press('Control+Meta+s');
      await expect(panel).toHaveCount(0);
      await expect(controls.getByRole('button', { name: '收起側欄' })).toBeVisible();
      await launch.click();
      await panel.getByLabel('搜尋平台').fill('https://mp.weixin.qq.com.invalid');
      await panel.getByLabel('搜尋平台').press('Enter');
      await expect(panel.getByRole('alert')).toContainText('僅可開啟');
    }
    if (scenario === 'offline') {
      await new Promise<void>((done) =>
        server.close(() => {
          done();
        }),
      );
      await button('小紅書').click();
      await expect(panel.getByRole('alert')).toContainText('無法直連');
      await expect(button('填寫並存草稿')).toBeDisabled();
      await expect(panel.getByText('直連', { exact: true })).toHaveCount(0);
      // Recovery must restore the same visible platform without implicitly submitting work.
      await new Promise<void>((done) => server.listen(address.port, '127.0.0.1', done));
      await button('重新載入').click();
      await expect(panel.getByText('直連', { exact: true })).toBeVisible();
      await expect(button('填寫並存草稿')).toBeEnabled();
      const recovered = app
        .context()
        .pages()
        .find((p) => p.url() === origin + '/xiaohongshu');
      if (!recovered) throw Error('Missing recovered page');
      await expect(recovered.getByRole('heading', { name: '新的创作' })).toBeVisible();
      expect(uploaded).toHaveLength(0);
      expect(drafts).toHaveLength(0);
      expect(publish).toBe(0);
      return;
    }
    await button(wx ? '公眾號' : '小紅書').click();
    await expect(panel.getByText('直連', { exact: true })).toBeVisible();
    const action = button('填寫並存草稿');
    await expect(action).toBeEnabled();
    await expect
      .poll(() =>
        app
          .context()
          .pages()
          .some((p) => p.url().startsWith(origin)),
      )
      .toBe(true);
    const guest = app
      .context()
      .pages()
      .find((p) => p.url().startsWith(origin));
    if (!guest) throw Error('Missing embedded guest');
    await expect(guest.getByRole('heading', { name: '新的创作' })).toBeVisible();
    expect(
      await guest.evaluate(() => ['creatorhub', 'require', 'process'].some((k) => k in globalThis)),
    ).toBe(false);
    if (scenario === 'wechat') {
      // Exercise Electron's native before-input-event path instead of renderer CDP keystrokes.
      await app.evaluate(({ webContents }, url) => {
        const target = webContents.getAllWebContents().find((w) => w.getURL().startsWith(url));
        if (!target) throw Error('guest');
        target.focus();
        target.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control', 'meta'] });
        target.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control', 'meta'] });
      }, origin);
      await expect(panel).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: '主導航' })).toBeVisible();
      await launch.click();
      await expect(action).toBeEnabled();
    }
    await button('查看本次上傳').click();
    await expect(page.getByRole('dialog', { name: '上傳清單' })).toContainText(draftTitle);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '上傳清單' })).toHaveCount(0);
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.contentView.children.at(-1)?.getVisible(),
        ),
      )
      .toBe(true);
    await action.click();
    if (scenario === 'rejected-image') {
      await expect(panel.getByRole('alert')).toContainText('圖片上傳未完成');
      await expect(button('已核對')).toBeVisible();
      await expect(action).toHaveCount(0);
      expect(uploaded).toEqual(photos);
      expect(drafts).toHaveLength(0);
    } else if (scenario === 'redirect') {
      await expect(panel.getByRole('alert')).toContainText('網頁已切換');
      await expect(guest).toHaveURL(/note_id=123/);
      expect(uploaded).toHaveLength(0);
      expect(drafts).toHaveLength(0);
    } else if (scenario === 'existing') {
      await expect(panel.getByRole('alert')).toContainText('網頁已有內容');
      await expect(guest.getByPlaceholder('填写标题会有更多赞哦')).toHaveValue('已有草稿');
      expect(uploaded).toHaveLength(0);
      expect(drafts).toHaveLength(0);
    } else if (scenario === 'interrupt' || scenario === 'switch') {
      await expect.poll(() => uploaded.length).toBe(1);
      if (scenario === 'switch') {
        await page.getByRole('tab', { name: /分頁乙/ }).click();
        await expect(panel).toContainText('上次操作屬於另一篇作品');
      } else await button('停止並接手').click();
      resume();
      await expect(panel).toContainText('已停止');
      await expect(guest.getByPlaceholder('填写标题会有更多赞哦')).toHaveValue('');
      expect(drafts).toHaveLength(0);
    } else {
      await expect(panel).toContainText(
        scenario === 'uncertain' ? '未確認草稿已儲存' : '草稿已儲存 · 尚未發布',
        { timeout: 16000 },
      );
      expect(drafts).toHaveLength(1);
      expect(drafts[0]?.title).toBe(draftTitle);
      if (rich) expect(drafts[0]?.body).toMatch(/第二段與粗體[\s\S]+收尾段落/);
      if (scenario === 'red') expect(drafts[0]?.body).toBe(body + '\n#色卡 #創作');
      expect(drafts[0]?.body).toContain(body);
      if (wx) {
        expect(drafts[0]?.summary).toBe('摘要內容');
        expect(drafts[0]?.cover).toContain('/received/0');
      }
      expect(uploaded).toEqual(wx && !rich ? photos.slice(0, 1) : photos);
      await button('關閉瀏覽器').click();
      await expect(panel).toHaveCount(0);
      await launch.click();
      await expect(panel).toContainText(
        scenario === 'uncertain' ? '未確認草稿已儲存' : '草稿已儲存 · 尚未發布',
      );
      await expect(action).toHaveCount(0);
      const before = guest.url();
      await button('已核對').click();
      await expect(action).toBeEnabled();
      expect(guest.url()).toBe(before);
      expect(uploaded).toHaveLength(wx && !rich ? 1 : 2);
      expect(drafts).toHaveLength(1);
    }
    await expect(page.locator('.tab-pane:not([hidden])')).toHaveAttribute('data-mode', 'create');
    expect(publish).toBe(0);
  } finally {
    resume();
    server.closeAllConnections();
    if (server.listening) server.close();
  }
}
for (const scenario of scenarios) {
  test('內嵌瀏覽器只存草稿 · ' + scenario, async ({ desktop }) => {
    await fixture(desktop, scenario);
  });
}
