import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';

const mac = createRequire(new URL('../../apps/mac/package.json', import.meta.url));
const entry = fileURLToPath(new URL('./desktop.mjs', import.meta.url));
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const cases = [
  ['公眾號文章', 'article', 'ok'],
  ['公眾號貼圖', 'gallery', 'ok'],
  ['小紅書圖文', 'gallery', 'ok'],
  ['小紅書影片', 'video', 'ok'],
  ['抖音圖文', 'gallery', 'ok'],
  ['抖音影片', 'video', 'ok'],
  ['中途停止', 'video', 'stop'],
  ['上傳中切帳號', 'article', 'switch'],
  ['上傳後斷線', 'gallery', 'drop'],
  ['拒絕覆蓋既有草稿', 'gallery', 'draft'],
] as const;

for (const [label, kind, scenario] of cases) {
  test(label, async ({ playwright }, info) => {
    const executablePath: unknown = mac('electron');
    if (typeof executablePath !== 'string') throw Error('Missing Electron');
    const content = {
      kind,
      title: label + ' · 春日小記',
      body: '清晨的光\n走進巷子裡 🌱 #散步',
      account: '作者甲',
      summary: label.startsWith('公眾號') ? '早上和朋友散步的記錄' : '',
    };
    const assets = {
      'a.png': await pngBytes(80, 60, '#eb9500'),
      'b.png': await pngBytes(64, 80, '#9900ab'),
      'cover.png': await pngBytes(72, 96, '#12dcee'),
      'clip.webm': await readFile(new URL('../fixtures/media/portrait-8s.webm', import.meta.url)),
    };
    const editor = await readFile(new URL('./editor.html', import.meta.url), 'utf8');
    const page = editor
      .replace('<!--site-->', content.summary ? '<label>摘要<input name="summary"></label>' : '')
      .replace(
        '<!--body-->',
        label.startsWith('抖音')
          ? '<textarea name="body" aria-label="正文"></textarea>'
          : '<div role="textbox" aria-label="正文" contenteditable="true"></div>',
      );
    const uploads: { slot: string; digest: string }[] = [];
    const drafts: Record<string, string> = {};
    let published = 0;
    let receivedImage: Buffer | undefined;
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const server = createServer((req, res) => {
      const url = req.url ?? '';
      if (req.method === 'GET' && url === '/received/0' && receivedImage) {
        res.setHeader('Content-Type', 'image/png');
        res.end(receivedImage);
      } else if (req.method === 'GET' && (url === '/' || url === '/editor')) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(
          url === '/'
            ? '<a href="#start">填寫並上傳</a> <a href="#stop">停止並接手</a> <output>待核對</output><pre data-testid="attempts"></pre><textarea aria-label="本機原稿" style="width:50%">本機內容</textarea>'
            : page,
        );
      } else if (req.method === 'POST') {
        void buffer(req).then(async (data) => {
          if (url.startsWith('/upload/')) {
            if (!uploads.length && kind === 'article') receivedImage = data;
            uploads.push({ slot: url.slice('/upload/'.length), digest: hash(data) });
            if (scenario === 'drop') {
              console.log(
                'Received before disconnect',
                req.headers['x-lab-selection'],
                req.socket.remotePort,
                hash(data),
              );
              return res.destroy();
            }
            if (scenario !== 'ok') await gate;
          } else if (url.startsWith('/draft/'))
            drafts[url.slice('/draft/'.length)] = data.toString();
          else if (url === '/publish') published++;
          else res.statusCode = 400;
          res.end();
        });
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    const home = await mkdtemp(path.join(tmpdir(), 'm4-lab-'));
    try {
      await mkdir(path.join(home, 'profile'));
      for (const [name, bytes] of Object.entries(assets))
        await writeFile(path.join(home, name), bytes);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw Error('No listener');
      const origin = 'http://127.0.0.1:' + String(address.port);
      const app = await playwright._electron.launch({
        executablePath,
        args: [entry],
        env: {
          PATH: process.env['PATH'] ?? '',
          HOME: home,
          CREATORHUB_HOME: home,
          M4_ORIGIN: origin,
          M4_NEW_SOCKET: scenario === 'drop' && process.env['M4_REUSE_SOCKET'] !== '1' ? '1' : '0',
          M4_CONTENT: JSON.stringify(content),
        },
      });
      let passed = false;
      try {
        await app.context().tracing.start({ screenshots: true, snapshots: true });
        const findPage = (suffix: string) =>
          app
            .context()
            .pages()
            .find((p) => p.url() === origin + suffix);
        await expect.poll(() => Boolean(findPage('/') && findPage('/editor'))).toBe(true);
        const host = findPage('/');
        const guest = findPage('/editor');
        if (!host || !guest) throw Error('Missing test pages');
        await expect(host.getByRole('status')).toHaveText('待核對');
        await expect(guest.getByRole('status')).toHaveText('作者甲');
        const manuscript = host.getByRole('textbox', { name: '本機原稿' });
        await manuscript.fill('左邊的編輯不受影響');
        const { width, height, bounds } = await app.evaluate(({ BrowserWindow }) => {
          const [window] = BrowserWindow.getAllWindows();
          if (!window) throw Error('Missing host window');
          const [width, height] = window.getContentSize();
          const view = window.contentView.children.at(-1);
          if (!view) throw Error('Missing browser sidebar');
          const bounds = view.getBounds();
          return { width, height, bounds };
        });
        const left = await manuscript.boundingBox();
        if (!left) throw Error('Missing manuscript bounds');
        expect(bounds.x).toBeGreaterThanOrEqual(left.x + left.width);
        expect(bounds.width).toBeGreaterThan(400);
        expect(bounds.x + bounds.width).toBe(width);
        expect(bounds.y + bounds.height).toBe(height);
        const title = guest.getByRole('textbox', { name: '標題' });
        const body = guest.getByRole('textbox', { name: '正文' });
        if (scenario === 'draft') {
          await title.fill('既有標題');
          await expect.poll(() => drafts['title']).toBe('既有標題');
        }
        expect(uploads).toEqual([]);
        await host.getByRole('link', { name: '填寫並上傳' }).click();
        if (scenario !== 'draft') await expect.poll(() => uploads.length).toBeGreaterThan(0);
        if (scenario === 'stop') await host.getByRole('link', { name: '停止並接手' }).click();
        if (scenario === 'switch') await guest.getByRole('button', { name: '切換帳號' }).click();
        resume();
        await expect(host.getByRole('status')).toHaveText(
          {
            ok: '已交還本人',
            stop: '已停止',
            switch: '帳號已變更',
            drop: '上傳結果不明',
            draft: '已有草稿',
          }[scenario],
        );
        const attempts = await host.getByTestId('attempts').innerText();
        const selections = scenario === 'ok' ? 2 : scenario === 'draft' ? 0 : 1;
        const expectedEvents = selections + (scenario === 'ok' && kind === 'gallery' ? 1 : 0);
        if (scenario === 'drop')
          console.log('Main process', attempts, 'HTTP receipts', uploads.length);
        expect(attempts).toBe(
          JSON.stringify({ fileSelections: selections, uploadEvents: expectedEvents }),
        );
        expect(published).toBe(0);
        if (scenario === 'ok') {
          const files =
            kind === 'article'
              ? [assets['a.png']]
              : kind === 'gallery'
                ? [assets['b.png'], assets['a.png']]
                : [assets['clip.webm']];
          expect(uploads).toEqual([
            ...files.map((bytes) => ({ slot: 'media', digest: hash(bytes) })),
            { slot: 'cover', digest: hash(assets['cover.png']) },
          ]);
          await expect(title).toHaveValue(content.title);
          if (label.startsWith('抖音')) await expect(body).toHaveValue(content.body);
          else await expect(body).toHaveText(content.body, { useInnerText: true });
          await expect
            .poll(() => drafts)
            .toEqual({
              title: content.title,
              body: content.body,
              ...(content.summary ? { summary: content.summary } : {}),
            });
          if (kind === 'article') {
            await expect(body.getByRole('strong')).toHaveText('清晨的光');
            await expect(body.getByRole('img')).toHaveJSProperty('naturalWidth', 80);
          }
        } else if (scenario === 'draft') {
          await expect(title).toHaveValue('既有標題');
          expect(uploads).toEqual([]);
          expect(drafts).toEqual({ title: '既有標題' });
        } else {
          await expect(title).toHaveValue('');
          expect(uploads).toHaveLength(1);
          expect(drafts).toEqual({});
        }
        expect(published).toBe(0);
        await title.fill('本人修改');
        await expect.poll(() => drafts['title']).toBe('本人修改');
        await host.getByRole('link', { name: '填寫並上傳' }).click();
        await expect(title).toHaveValue('本人修改');
        expect(published).toBe(0);
        if (scenario === 'draft') expect(uploads).toHaveLength(0);
        else if (scenario !== 'ok') expect(uploads).toHaveLength(1);
        await expect(manuscript).toHaveValue('左邊的編輯不受影響');
        passed = true;
      } finally {
        try {
          await app.context().tracing.stop(passed ? {} : { path: info.outputPath('electron.zip') });
        } finally {
          await app.close();
        }
        expect(published).toBe(0);
      }
    } finally {
      resume();
      server.closeAllConnections();
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
      await rm(home, { recursive: true, force: true });
    }
  });
}
