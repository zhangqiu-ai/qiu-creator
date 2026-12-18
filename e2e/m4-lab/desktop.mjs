// Disposable Electron harness. There is deliberately no preload or generic action bridge.
import { app, BrowserWindow, WebContentsView } from 'electron';
import path from 'node:path';

const { CREATORHUB_HOME: home, M4_ORIGIN: origin, M4_CONTENT: json } = process.env;
if (!home || !json || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Lab only');
const { kind, title, body, account, summary } = JSON.parse(json);
const profile = path.join(home, 'profile');
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('no-proxy-server');
app
  .whenReady()
  .then(async () => {
    app.dock?.hide();

    const prefs = {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    };
    const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: prefs });
    const view = new WebContentsView({ webPreferences: { ...prefs, partition: 'm4-lab' } });
    win.contentView.addChildView(view);
    function layout() {
      const [width, height] = win.getContentSize();
      const x = Math.floor(width * 0.56);
      view.setBounds({ x, y: 90, width: width - x, height: height - 90 });
    }
    win.on('resize', layout);
    layout();
    const guest = view.webContents;
    const attempts = { fileSelections: 0, uploadEvents: 0 };
    for (const page of [win.webContents, guest]) {
      page.session.webRequest.onBeforeRequest(({ url }, cb) => {
        if (url.startsWith(origin + '/upload/')) attempts.uploadEvents++;
        cb({ cancel: new URL(url).origin !== origin });
      });
      page.session.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
      page.setWindowOpenHandler(() => ({ action: 'deny' }));
    }
    guest.on('will-navigate', (e) => e.preventDefault());
    win.on('closed', () => guest.close());

    let active = false;
    let started = false;
    const status = (label) =>
      win.webContents.executeJavaScript(
        'document.querySelector("pre").textContent=' +
          JSON.stringify(JSON.stringify(attempts)) +
          ';document.querySelector("output").textContent=' +
          JSON.stringify(label),
      );
    function finish(label) {
      active = false;
      if (guest.debugger.isAttached()) guest.debugger.detach();
      return status(label);
    }
    function guard() {
      if (!active || guest.getURL() !== origin + '/editor') throw Error('已中斷');
    }
    async function inspect(code) {
      guard();
      return guest.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
    }
    async function check() {
      if ((await inspect('document.querySelector("output").textContent')) !== account)
        throw Error('帳號已變更');
      guard();
    }
    async function fill() {
      const cdp = guest.debugger;
      cdp.attach();
      await check();
      if (
        await inspect(
          `Boolean(document.querySelector('[name=title]').value || document.querySelector('[name=summary]')?.value || document.querySelector('[aria-label="正文"]').innerText || document.querySelector('[name=body]')?.value)`,
        )
      )
        throw Error('已有草稿');
      // This disposable page has no requests in flight. With a reused HTTP/1.1
      // socket Chromium can resend the first POST after a pre-header disconnect.
      // Do not close connections on a real platform with active requests.
      if (process.env.M4_NEW_SOCKET === '1') await guest.session.closeAllConnections();
      const { root } = await cdp.sendCommand('DOM.getDocument');
      const media =
        kind === 'video' ? ['clip.webm'] : kind === 'article' ? ['a.png'] : ['b.png', 'a.png'];
      for (const [slot, files] of [
        ['media', media],
        ['cover', ['cover.png']],
      ]) {
        await check();
        const { nodeId } = await cdp.sendCommand('DOM.querySelector', {
          nodeId: root.nodeId,
          selector: 'input[type=file][name=' + slot + ']',
        });
        guard();
        attempts.fileSelections++;
        await cdp.sendCommand('DOM.setFileInputFiles', {
          nodeId,
          files: files.map((name) => path.join(home, name)),
        });
        const received = await inspect(
          'document.querySelector("[name=' + slot + ']").dataset.ready',
        );
        if (received !== 'ok') {
          const result = await inspect(`new Promise(resolve => {
        const el = document.querySelector('[name=${slot}]');
        const observer = new MutationObserver(() => {
          observer.disconnect();
          resolve(el.dataset.ready);
        });
        if (el.dataset.ready) resolve(el.dataset.ready);
        else observer.observe(el,{attributes: true, attributeFilter:['data-ready']});
      })`);
          if (result !== 'ok') throw Error('上傳結果不明');
        }
      }
      await check();
      const verified = await inspect(`(() => {
    const title = ${JSON.stringify(title)};
    const body = ${JSON.stringify(body)};
    const field = document.querySelector('input[name=title]');
    const editor = document.querySelector('[aria-label="正文"]');
    const abstract = document.querySelector('[name=summary]');
    const plain = editor instanceof HTMLTextAreaElement;
    const read = () => plain ? editor.value : editor.innerText;
    if (field.value || read() || abstract?.value) return false;
    if (abstract) {
      abstract.value = ${JSON.stringify(summary)};
      abstract.dispatchEvent(new Event('input',{bubbles:true}));
    }
    field.value = title;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    if (${kind === 'article'}) {
      const heading = document.createElement('strong');
      heading.textContent = body.split('\\n')[0];
      const image = document.createElement('img');
      image.src = '/received/0';
      const line = document.createElement('div');
      line.textContent = body.split('\\n')[1];
      editor.append(heading, image, line);
    } else if (plain) editor.value = body;
    else editor.innerText = body;
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    return field.value === title && read() === body;
  })()`);
      if (!verified) throw Error('請核對文字');
      await check();
      await finish('已交還本人');
    }

    win.webContents.on('did-navigate-in-page', (_event, url) => {
      if (url === origin + '/#stop' && active) void finish('已停止');
      if (url !== origin + '/#start' || started) return;
      started = active = true;
      void fill().catch((error) => {
        if (active) void finish(error.message);
      });
    });
    await guest.loadURL(origin + '/editor');
    await win.loadURL(origin + '/');
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
