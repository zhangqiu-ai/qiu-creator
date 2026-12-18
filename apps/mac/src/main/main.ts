import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AssetRecordSchema,
  MountSchema,
  WorkSchema,
  type ChangeEvent,
} from '@qiu-creator/contracts';
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  powerMonitor,
  protocol,
  session,
  shell,
  systemPreferences,
  type IpcMainInvokeEvent,
} from 'electron';
import { isLanguagePreference } from '@qiu-creator/i18n';
import {
  ASSET_SCHEME,
  ASSET_TEXT_MAX_BYTES,
  IPC,
  type AppInfo,
  type MotionPreference,
  type NavState,
  type ProxyRequest,
  type RevealTarget,
  type CopyPicture,
} from '../shared/bridge.js';
import { DraftBrowser } from './draft-browser.js';
import { motionPreference } from './motion.js';
import { parsePersistedTabs } from '../shared/tabs.js';
import {
  APP_INDEX_URL,
  APP_SCHEME,
  appFilePath,
  appResponseHeaders,
  isAppUrl,
  rendererOrigin,
} from './app-protocol.js';
import {
  abbreviateHome,
  assetServicePath,
  forwardableRange,
  readAssetText,
  resolveInsideHome,
} from './assets.js';
import { readConnection, resolveConfig } from './config.js';
import { canSaveShell, resolveShell } from './shell.js';
import { cardFrameRequest } from './card-frame.js';
import { copyPicture, isCopyPicture, sipsToPng } from './copy-image.js';
import { contentSecurityPolicy } from './csp.js';
import { LanguageController } from './language.js';
import { menuTemplate } from './menu.js';
import {
  isThemeSource,
  migrateLanguage,
  readPreferences,
  writePreferences,
} from './preferences.js';
import { EventRelay } from './event-relay.js';
import { PasteFiles } from './paste-files.js';
import { permissionAllowed } from './permissions.js';
import { performProxyRequest } from './proxy.js';
import { readEventStream } from './sse.js';
import { UploadManager, type UploadConnection } from './uploads.js';
import { endedPublication, publicationNote, readPublication } from './publication-notify.js';
import {
  exportPictures,
  freeName,
  htmlDocument,
  htmlFileName,
  isExportList,
  isPicture,
  isRichContent,
  pictureBytes,
} from './wechat-copy.js';

/**
 * The Mac service (mac-server) is owned by launchd, not by this app. The app
 * never starts or stops it: when it is not reachable the renderer shows
 * "服務未運行" with a retry, and closing windows leaves the service alone.
 */

// e2e against a packaged build (QC-061): the e2e entry script, which sets the test
// profile in development, cannot run inside a packaged app, so the profile is set here.
// The real app never sets this variable.
const e2eProfile = process.env['CREATORHUB_E2E_PROFILE'];
if (e2eProfile !== undefined && e2eProfile !== '') {
  app.setPath('userData', e2eProfile);
  app.setPath('sessionData', e2eProfile);
}
const devServerUrl = process.env['VITE_DEV_SERVER_URL'] ?? null;
/**
 * e2e sets this so a run never takes the user's screen: no Dock icon or ⌘Tab entry (QC-060),
 * windows are never shown on any screen (QC-064; Playwright drives and captures them over
 * CDP), no native dialogs, Finder is not opened. The real app never sets it.
 */
const backgroundRun = process.env['CREATORHUB_E2E_BACKGROUND'] === '1';
const config = resolveConfig(process.env, app.isPackaged);

protocol.registerSchemesAsPrivileged([
  // corsEnabled (QC-046): the video editor draws a frame of a `crossorigin` video onto a canvas.
  {
    scheme: ASSET_SCHEME,
    privileges: { standard: true, secure: true, stream: true, corsEnabled: true },
  },
  // The built renderer (QC-031): a secure origin of its own, so 'self' and module scripts work.
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function connection(): UploadConnection | null {
  const info = readConnection(config, process.env);
  return info.ok ? { baseUrl: info.baseUrl, token: info.token } : null;
}

function currentMotion(): MotionPreference {
  return motionPreference(process.env, backgroundRun, powerMonitor.getCurrentThermalState());
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

const relay = new EventRelay({
  connect: () => {
    const conn = connection();
    if (conn === null) return null;
    return (handlers, options) => readEventStream({ ...conn, ...options }, handlers);
  },
  onEvent: (event) => {
    broadcast(IPC.event, event);
    notifyPublication(event);
  },
  onStatus: (status) => {
    broadcast(IPC.eventStatus, status);
  },
  onAgentActivity: (event) => {
    broadcast(IPC.agentActivity, event);
  },
  onConversationStream: (event) => {
    broadcast(IPC.conversationStream, event);
  },
  onBotStream: (event) => {
    broadcast(IPC.botStream, event);
  },
});

/** Pasted images are queued from temporary files (QC-039); see PasteFiles. */
// Under this profile's userData, not the shared temp folder: a second instance (dev, tests)
// clearing it at start must not touch another instance's pastes.
const pasteFiles = new PasteFiles(path.join(app.getPath('userData'), 'qiu-creator-paste'));
// Anything left by a crash or a forced quit goes now.
pasteFiles.clearAll();

const uploads = new UploadManager({
  connection,
  t: (key, params) => language().t(key, params),
  onChange: (items) => {
    broadcast(IPC.uploadsChanged, items);
    pasteFiles.settle(items);
  },
});

function isProxyRequest(value: unknown): value is ProxyRequest {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['url'] === 'string' &&
    typeof v['method'] === 'string' &&
    typeof v['headers'] === 'object' &&
    v['headers'] !== null &&
    Object.values(v['headers']).every((h) => typeof h === 'string') &&
    (v['body'] === null || typeof v['body'] === 'string')
  );
}

function isRevealTarget(value: unknown): value is RevealTarget {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v['kind'] === 'home' || v['kind'] === 'backups') return true;
  return (
    (v['kind'] === 'asset' || v['kind'] === 'mount' || v['kind'] === 'work') &&
    typeof v['id'] === 'string'
  );
}

/** Only our own renderer may use the bridge. */
function isTrustedSender(event: Pick<IpcMainInvokeEvent, 'senderFrame'>): boolean {
  return isAppUrl(event.senderFrame?.url ?? '', devServerUrl);
}

/** GET a JSON resource from the service with the owner token (main-process lookups only). */
async function serviceGet(pathname: string): Promise<unknown> {
  const conn = connection();
  if (conn === null) return null;
  const res = await fetch(`${conn.baseUrl}${pathname}`, {
    headers: { authorization: `Bearer ${conn.token}`, accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok ? ((await res.json()) as unknown) : null;
}

/**
 * Reveal paths the service knows about. The renderer only names an asset or
 * mount id; the main process looks the path up, so a compromised renderer
 * cannot point Finder at arbitrary locations.
 */
/** Opens Finder; a background run does not (QC-060), the answers stay what a real open gives. */
const finder = {
  openPath: (p: string): Promise<string> =>
    backgroundRun ? Promise.resolve('') : shell.openPath(p),
  showItemInFolder: (p: string): void => {
    if (!backgroundRun) shell.showItemInFolder(p);
  },
};

async function reveal(target: RevealTarget): Promise<boolean> {
  if (config.home === null) return false;
  if (target.kind === 'home') {
    await finder.openPath(config.home);
    return true;
  }
  if (target.kind === 'backups') {
    // shell.openPath answers with an error message (not a throw) when the folder is missing.
    return (await finder.openPath(path.join(config.home, 'backups'))) === '';
  }
  if (target.kind === 'asset') {
    const asset = AssetRecordSchema.safeParse(
      await serviceGet(`/api/v1/assets/${encodeURIComponent(target.id)}`),
    );
    if (!asset.success) return false;
    const mountId = asset.data.mount_id ?? null;
    let root = config.home;
    if (mountId !== null) {
      // Mounted files are indexed in place; their path is relative to the mount root.
      const mount = MountSchema.safeParse(
        await serviceGet(`/api/v1/mounts/${encodeURIComponent(mountId)}`),
      );
      if (!mount.success || !path.isAbsolute(mount.data.root_path)) return false;
      root = mount.data.root_path;
    }
    const full = resolveInsideHome(root, asset.data.path);
    if (full === null) return false;
    finder.showItemInFolder(full);
    return true;
  }
  if (target.kind === 'work') {
    // Only an external work has a file of its own to show (QC-052): its mount root plus its path.
    const work = WorkSchema.safeParse(
      await serviceGet(`/api/v1/works/${encodeURIComponent(target.id)}`),
    );
    if (!work.success) return false;
    const { mount_id: mountId, external_path: rel } = work.data;
    if (work.data.storage_mode !== 'external' || mountId == null || rel == null) return false;
    const mount = MountSchema.safeParse(
      await serviceGet(`/api/v1/mounts/${encodeURIComponent(mountId)}`),
    );
    if (!mount.success || !path.isAbsolute(mount.data.root_path)) return false;
    const full = resolveInsideHome(mount.data.root_path, rel);
    if (full === null) return false;
    finder.showItemInFolder(full);
    return true;
  }
  const mount = MountSchema.safeParse(
    await serviceGet(`/api/v1/mounts/${encodeURIComponent(target.id)}`),
  );
  if (!mount.success || !path.isAbsolute(mount.data.root_path)) return false;
  await finder.openPath(mount.data.root_path);
  return true;
}

const draftBrowsers = new WeakMap<BrowserWindow, DraftBrowser>();
function registerIpc(): void {
  ipcMain.handle(IPC.draftBrowser, (event, command: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (
      !win ||
      win.webContents !== event.sender ||
      event.senderFrame !== win.webContents.mainFrame ||
      !isTrustedSender(event)
    )
      throw Error('untrusted sender');
    let browser = draftBrowsers.get(win);
    if (!browser) {
      browser = new DraftBrowser(win, config, backgroundRun || Boolean(e2eProfile));
      draftBrowsers.set(win, browser);
    }
    return browser.command(command);
  });
  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedSender(event)) throw new Error('untrusted sender');
      return fn(...args);
    });
  };

  handle(IPC.getConnection, () => readConnection(config, process.env));
  handle(IPC.motionMode, () => currentMotion());
  handle(IPC.request, (req) => {
    if (!isProxyRequest(req)) throw new Error('invalid request');
    return performProxyRequest(config.baseUrl, req);
  });
  handle(IPC.appInfo, (): AppInfo => ({
    home: config.home === null ? null : abbreviateHome(config.home, os.homedir()),
    userHome: os.homedir(),
    e2e: backgroundRun,
  }));
  handle(IPC.getEventStatus, () => {
    // A renderer asking for status after the user pressed 重試 should not wait out the backoff.
    if (relay.currentStatus === 'reconnecting') relay.restart();
    return relay.currentStatus;
  });

  handle(IPC.pickAndUpload, async () => {
    const win = BrowserWindow.getFocusedWindow();
    const options = {
      title: language().t('main.pickUploadTitle'),
      buttonLabel: language().t('main.pickUploadButton'),
      properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[],
    };
    // No native dialog in a background run: it would take focus (QC-060).
    if (backgroundRun) return 0;
    const result =
      win === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    return result.canceled ? 0 : uploads.add(result.filePaths);
  });
  // Paths come from the preload script (webUtils.getPathForFile on dropped File objects).
  handle(IPC.uploadPaths, (paths) => {
    if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string' && path.isAbsolute(p))) {
      throw new Error('invalid paths');
    }
    return uploads.add(paths as string[]);
  });
  handle(IPC.insertPaths, (paths) => {
    if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string' && path.isAbsolute(p))) {
      throw new Error('invalid paths');
    }
    return uploads.addWithIds(paths as string[]);
  });
  handle(IPC.putCardFrame, async (workId, data, frame) => {
    const req = cardFrameRequest(workId, data, frame);
    const conn = connection();
    if (req === null) throw new Error('invalid card frame');
    if (conn === null) return { ok: false, status: 0, code: null };
    const res = await fetch(`${conn.baseUrl}${req.path}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${conn.token}`,
        'content-type': 'image/jpeg',
        accept: 'application/json',
      },
      body: Buffer.from(req.body),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    let code: string | null = null;
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
      code = typeof body?.error?.code === 'string' ? body.error.code : null;
    }
    return { ok: res.ok, status: res.status, code };
  });
  handle(IPC.insertBytes, async (name, data) => {
    if (typeof name !== 'string' || !(data instanceof Uint8Array)) throw new Error('invalid paste');
    const file = await pasteFiles.write(name, data);
    const [id] = await uploads.addWithIds([file]);
    if (id === undefined) throw new Error('could not queue the pasted file');
    pasteFiles.track(id, file);
    return id;
  });
  handle(IPC.uploads, () => uploads.list());
  handle(IPC.cancelUpload, (id) => {
    if (typeof id === 'string') uploads.cancel(id);
  });
  handle(IPC.retryUpload, (id) => {
    if (typeof id === 'string') uploads.retry(id);
  });
  handle(IPC.dismissUpload, (id) => {
    if (typeof id !== 'string') return;
    uploads.dismiss(id);
    // 移除 on a failed pasted image: its temporary file is no longer needed.
    pasteFiles.release(id);
  });

  handle(IPC.pickFolder, async () => {
    const win = BrowserWindow.getFocusedWindow();
    const options = {
      title: language().t('main.pickFolderTitle'),
      buttonLabel: language().t('main.pickFolderButton'),
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
    };
    if (backgroundRun) return null;
    const result =
      win === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  handle(IPC.reveal, (target) => {
    if (!isRevealTarget(target)) throw new Error('invalid target');
    return reveal(target);
  });
  handle(IPC.getTheme, () => readPreferences(preferencesFile()).theme);
  // QC-161 M7: v2 by default; 「使用舊版介面」 saves v1 for this release.
  handle(IPC.getShell, () =>
    resolveShell(app.isPackaged, process.env, readPreferences(preferencesFile()).shell ?? null),
  );
  handle(IPC.setShell, (shell) => {
    if (!canSaveShell(shell)) throw new Error('invalid shell');
    writePreferences(preferencesFile(), { ...readPreferences(preferencesFile()), shell });
    for (const win of BrowserWindow.getAllWindows()) win.webContents.reload();
  });
  handle(IPC.setTheme, (theme) => {
    if (!isThemeSource(theme)) throw new Error('invalid theme');
    writePreferences(preferencesFile(), { ...readPreferences(preferencesFile()), theme });
    // Drives prefers-color-scheme in every window and the native controls.
    nativeTheme.themeSource = theme;
  });
  handle(IPC.getLanguage, () => language().current);
  handle(IPC.setLanguage, (preference) => {
    if (!isLanguagePreference(preference)) throw new Error('invalid language');
    writePreferences(preferencesFile(), {
      ...readPreferences(preferencesFile()),
      language: preference,
    });
    return language().setPreference(preference);
  });
  handle(IPC.getTabs, () => readPreferences(preferencesFile()).tabs);
  handle(IPC.setTabs, (tabs) => {
    const parsed = parsePersistedTabs(tabs);
    if (parsed === null) throw new Error('invalid tabs');
    writePreferences(preferencesFile(), { ...readPreferences(preferencesFile()), tabs: parsed });
  });
  // QC-141: the top row's buttons sit where the traffic lights are not, in full screen too.
  ipcMain.handle(IPC.getWindowState, (event) => {
    if (!isTrustedSender(event)) throw new Error('untrusted sender');
    const win = BrowserWindow.fromWebContents(event.sender);
    return { fullscreen: win?.isFullScreen() ?? false };
  });
  ipcMain.on(IPC.toggleFullScreen, (event) => {
    if (!isTrustedSender(event)) return;
    // e2e windows are never on screen (QC-064): full screen would put one there.
    if (backgroundRun) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    win?.setFullScreen(!win.isFullScreen());
  });
  ipcMain.on(IPC.navState, (event, state: unknown) => {
    if (!isTrustedSender(event) || !isNavState(state)) return;
    const id = event.sender.id;
    if (!navStates.has(id)) {
      event.sender.once('destroyed', () => {
        navStates.delete(id);
      });
    }
    navStates.set(id, state);
    applyNavState();
  });
  handle(IPC.assetText, (assetId) => {
    const conn = connection();
    return conn === null ? null : readAssetText(fetch, conn, assetId);
  });
  handle(IPC.copyText, async (text) => {
    // Up to a whole Markdown asset the reader shows (QC-108).
    if (typeof text !== 'string' || text.length > ASSET_TEXT_MAX_BYTES) {
      throw new Error('invalid text');
    }
    // e2e never touches the person's clipboard (QC-151, as QC-136 for pictures).
    const e2e = wechatE2e();
    if (e2e !== null) {
      if (e2e.clipboardFails) throw new Error('clipboard refused');
      e2e.clipboard = { text };
      return;
    }
    await clipboard.writeText(text);
  });
  registerWechatCopy(handle);
}

/**
 * A send to Drafts ended (QC-137): a system notification when no App window is
 * in front (the result is already on screen otherwise). In e2e it is recorded.
 */
function notifyPublication(event: ChangeEvent): void {
  const id = endedPublication(event);
  const conn = connection();
  if (id === null || conn === null) return;
  const e2e = wechatE2e();
  if (e2e === null && (BrowserWindow.getFocusedWindow() !== null || !Notification.isSupported()))
    return;
  void readPublication(conn, id)
    .then((p) => {
      const note = p === null ? null : publicationNote(p);
      if (note === null) return;
      const title = language().t(note.key);
      const body = language().t('draft.notifyBody', { title: note.title, account: note.account });
      if (e2e !== null) {
        e2e.notifications.push({ title, body });
        return;
      }
      new Notification({ title: title.slice(0, 200), body: body.slice(0, 500) }).show();
    })
    .catch(() => undefined);
}

/**
 * e2e runs in the background (QC-060/QC-064) and must not touch the person's
 * clipboard or open native dialogs: copying (QC-136, QC-145, text QC-151) then writes to
 * `qcE2e.clipboard`, fails when a spec sets `qcE2e.clipboardFails`, and saving
 * goes into `qcE2e.folder` instead of asking. Specs reach it with `app.evaluate`.
 */
interface WechatE2e {
  clipboard: { html?: string; text?: string; image?: { width: number; height: number } } | null;
  clipboardFails: boolean;
  folder: string | null;
  /** System notifications the App would have shown (QC-137). */
  notifications: { title: string; body: string }[];
  /** Links the App opened in the browser (QC-137). */
  opened: string[];
}
function wechatE2e(): WechatE2e | null {
  if (!backgroundRun) return null;
  const g = globalThis as { qcE2e?: WechatE2e };
  g.qcE2e ??= {
    clipboard: null,
    clipboardFails: false,
    folder: null,
    notifications: [],
    opened: [],
  };
  return g.qcE2e;
}

function registerWechatCopy(
  handle: (channel: string, fn: (...args: unknown[]) => unknown) => void,
): void {
  const refuse = () => {
    // A clipboard another app holds: the renderer explains it in place.
    if (wechatE2e()?.clipboardFails === true) throw new Error('clipboard refused');
  };
  wechatE2e();
  handle(IPC.wechatCopy, async (content) => {
    if (!isRichContent(content)) throw new Error('invalid content');
    refuse();
    const e2e = wechatE2e();
    if (e2e !== null) {
      e2e.clipboard = { html: content.html, text: content.text };
      return;
    }
    await clipboard.write([
      new ClipboardItem({ 'text/html': content.html, 'text/plain': content.text }),
    ]);
  });
  const copy = (picture: CopyPicture) =>
    copyPicture(picture, {
      service: connection(),
      fetcher: fetch,
      decode: (bytes) => nativeImage.createFromBuffer(Buffer.from(bytes)),
      convert: sipsToPng,
      write: async (image) => {
        refuse();
        const e2e = wechatE2e();
        if (e2e !== null) {
          e2e.clipboard = { image: image.getSize() };
          return;
        }
        // Whatever the source format, PNG goes in, which every editor takes.
        const png = new Blob([Uint8Array.from(image.toPNG())], { type: 'image/png' });
        await clipboard.write([new ClipboardItem({ 'image/png': png })]);
      },
    });
  handle(IPC.copyImage, (picture) => {
    if (!isCopyPicture(picture)) throw new Error('invalid picture');
    return copy(picture);
  });
  handle(IPC.wechatCopyImage, async (picture) => {
    if (!isPicture(picture)) throw new Error('invalid picture');
    const result = await copy(picture);
    if (!result.ok) throw new Error(`not copied: ${result.reason}`);
  });
  handle(IPC.wechatPictureDataUrl, async (picture) => {
    if (!isPicture(picture)) throw new Error('invalid picture');
    const bytes = await pictureBytes(picture, connection()?.baseUrl ?? null, fetch);
    const image = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (image.isEmpty()) throw new Error('not a picture this Mac can read');
    // JPEG keeps photos small; the editor may refuse a large clipboard (NOT_VERIFIED).
    return `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}`;
  });
  handle(IPC.wechatExportImages, async (items) => {
    if (!isExportList(items)) throw new Error('invalid pictures');
    const e2e = wechatE2e();
    let folder: string | null;
    if (e2e !== null) folder = e2e.folder;
    else {
      const win = BrowserWindow.getFocusedWindow();
      const options = {
        title: language().t('main.wechatExportTitle'),
        buttonLabel: language().t('main.wechatExportButton'),
        properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
      };
      const result =
        win === null
          ? await dialog.showOpenDialog(options)
          : await dialog.showOpenDialog(win, options);
      folder = result.canceled ? null : (result.filePaths[0] ?? null);
    }
    if (folder === null) return null;
    const written = await exportPictures(folder, items, connection()?.baseUrl ?? null, fetch);
    return { folder, written };
  });
  handle(IPC.wechatSaveHtml, async (title, html) => {
    const content = { html, text: '' };
    if (typeof title !== 'string' || !isRichContent(content)) throw new Error('invalid html');
    const name = htmlFileName(title);
    const e2e = wechatE2e();
    let target: string | null;
    if (e2e !== null)
      target = e2e.folder === null ? null : path.join(e2e.folder, freeName(e2e.folder, name));
    else {
      const win = BrowserWindow.getFocusedWindow();
      const options = {
        title: language().t('main.wechatSaveTitle'),
        defaultPath: path.join(app.getPath('downloads'), name),
        filters: [{ name: 'HTML', extensions: ['html'] }],
      };
      const result =
        win === null
          ? await dialog.showSaveDialog(options)
          : await dialog.showSaveDialog(win, options);
      target = result.canceled ? null : result.filePath;
    }
    if (target === null) return null;
    await fs.writeFile(target, htmlDocument(title, content.html), 'utf8');
    return target;
  });
}

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges'];

/**
 * `qc-asset://thumbnail/<id>` and `qc-asset://stream/<id>`: the main process
 * adds the token so <img>, <video> and <audio> work without it. Streams pass
 * through a single Range header and are not buffered, so seeking in a large
 * video only reads the bytes it needs.
 */
function registerAssetProtocol(): void {
  protocol.handle(ASSET_SCHEME, async (request) => {
    const target = assetServicePath(request.url);
    const conn = connection();
    if (target === null || conn === null || request.method !== 'GET') {
      return new Response(null, { status: 404 });
    }
    const headers: Record<string, string> = { authorization: `Bearer ${conn.token}` };
    const range =
      target.resource === 'stream' ? forwardableRange(request.headers.get('range')) : null;
    if (range !== null) headers['range'] = range;
    // Time out waiting for headers only; a long video may take minutes to play through.
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, 15_000);
    try {
      const res = await fetch(`${conn.baseUrl}${target.path}`, {
        headers,
        redirect: 'error',
        signal: controller.signal,
      });
      clearTimeout(timer);
      const out = new Headers();
      for (const name of PASS_HEADERS) {
        const value = res.headers.get(name);
        if (value !== null) out.set(name, value);
      }
      // Only this app's own renderer may read the bytes (a cover frame grabbed from the player).
      const origin = rendererOrigin(request.headers.get('origin'), devServerUrl);
      if (origin !== null) {
        out.set('access-control-allow-origin', origin);
        out.set('vary', 'origin');
      }
      if (!res.ok) return new Response(null, { status: res.status, headers: out });
      return new Response(res.body, { status: res.status, headers: out });
    } catch {
      clearTimeout(timer);
      return new Response(null, { status: 502 });
    }
  });
}

/** Serve the built renderer with the CSP for the actual service address (no file:// pages). */
function registerAppProtocol(csp: string): void {
  const root = path.join(__dirname, '..', 'dist');
  protocol.handle(APP_SCHEME, async (request) => {
    const file = request.method === 'GET' ? appFilePath(request.url, root) : null;
    if (file === null) return new Response(null, { status: 404 });
    try {
      const body = await fs.readFile(file);
      return new Response(body, { status: 200, headers: appResponseHeaders(file, csp) });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function hardenSession(): void {
  const csp = contentSecurityPolicy(devServerUrl, config.baseUrl);
  if (devServerUrl === null) registerAppProtocol(csp);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] },
    });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(permissionAllowed(permission, details.requestingUrl, devServerUrl));
  });
}

/**
 * Where the traffic lights sit (QC-141, PT-20261129-004): inside the sidebar's
 * 44 px top row, 16 px in from the left, centred on the row's middle line.
 */
const TRAFFIC_LIGHTS = { x: 16, y: 16 } as const;

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 480,
    title: 'qiu-creator',
    show: false,
    // No title bar of its own (QC-141): the app's top row is the title bar, the
    // traffic lights sit in the sidebar and empty parts of the row drag the window.
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: TRAFFIC_LIGHTS,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      // e2e (QC-064): the window stays hidden, so keep it rendering and its timers and
      // animation frames running as if it were in front.
      // QC-104: HTML fullscreen (a video's fullscreen button) then fills the hidden window
      // instead of turning it into a macOS fullscreen window on the user's screen.
      ...(backgroundRun
        ? {
            backgroundThrottling: false,
            paintWhenInitiallyHidden: true,
            disableHtmlFullscreenWindowResize: true,
          }
        : {}),
    },
  });

  // e2e (QC-064): never shown, not even inactive, so it cannot cover the user's windows
  // or take their clicks.
  if (!backgroundRun) {
    win.once('ready-to-show', () => {
      win.show();
    });
  }

  // Full screen has no traffic lights: the top row's buttons move left (QC-141).
  // enter/leave-full-screen come when macOS's animation ends; leaving, the traffic
  // lights are back before that, so the window's resizes during the animation also
  // report the change (isFullScreen() is already false when it starts).
  let sentFullscreen = false;
  const sendWindowState = (): void => {
    if (win.isDestroyed()) return;
    const fullscreen = win.isFullScreen();
    if (fullscreen === sentFullscreen) return;
    sentFullscreen = fullscreen;
    win.webContents.send(IPC.windowState, { fullscreen });
  };
  win.on('enter-full-screen', sendWindowState);
  win.on('leave-full-screen', sendWindowState);
  win.on('resize', sendWindowState);

  // No in-app navigation away from the renderer; external links open in the browser.
  win.webContents.on('will-navigate', (event, url) => {
    if (devServerUrl !== null && url.startsWith(devServerUrl)) return;
    event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      const e2e = wechatE2e();
      if (e2e !== null) e2e.opened.push(url);
      else void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (devServerUrl !== null) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadURL(APP_INDEX_URL);
  }
}

function preferencesFile(): string {
  return path.join(app.getPath('userData'), 'preferences.json');
}

/**
 * 語言 (QC-042). Read from the preferences before the first window opens;
 * every change rebuilds the menu and tells each window, which re-renders in
 * place (no reload, nothing unsaved is lost).
 */
let languageController: LanguageController | null = null;
function language(): LanguageController {
  if (languageController === null) {
    // An upgrade from before 語言 keeps 繁體中文; a new install follows the system.
    migrateLanguage(preferencesFile());
    languageController = new LanguageController(readPreferences(preferencesFile()).language, () =>
      app.getPreferredSystemLanguages(),
    );
    languageController.onChange((state) => {
      applyMenu();
      broadcast(IPC.languageChanged, state);
    });
  }
  return languageController;
}

/** Each window's history (QC-141): whether 前往 › 後退／前進 have a step. */
const navStates = new Map<number, NavState>();

function isNavState(value: unknown): value is NavState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.back === 'boolean' && typeof v.forward === 'boolean';
}

function frontNavState(): NavState {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  return (
    (win === undefined ? undefined : navStates.get(win.webContents.id)) ?? {
      back: false,
      forward: false,
    }
  );
}

/** The menu follows the window in front without being rebuilt. */
function applyNavState(): void {
  const menu = Menu.getApplicationMenu();
  const nav = frontNavState();
  const back = menu?.getMenuItemById('tab-back');
  const forward = menu?.getMenuItemById('tab-forward');
  if (back) back.enabled = nav.back;
  if (forward) forward.enabled = nav.forward;
}

function applyMenu(): void {
  const t = language().t;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate(t, 'qiu-creator', {
        devTools: !app.isPackaged,
        nav: frontNavState(),
        // ⌘W and the other tab items go to the window in front (QC-047).
        onTabCommand: (command) => {
          const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
          win?.webContents.send(IPC.tabCommand, command);
        },
      }),
    ),
  );
}

void app.whenReady().then(() => {
  // A hot Mac switches the renderer to the lite motion set, and back when it cools (QC-065).
  let lastMotion = currentMotion();
  powerMonitor.on('thermal-state-change', () => {
    const next = currentMotion();
    if (next === lastMotion) return;
    lastMotion = next;
    broadcast(IPC.motionModeChanged, next);
  });
  if (backgroundRun) {
    // An accessory app has no Dock icon and no ⌘Tab entry, and showing its windows does
    // not activate it.
    app.setActivationPolicy('accessory');
    app.dock?.hide();
  }
  // The packaged app gets its icon from the bundle; a dev run shows the same one in the Dock.
  if (!app.isPackaged) {
    const icon = path.join(__dirname, '..', 'build', 'icon.png');
    if (existsSync(icon)) app.dock?.setIcon(icon);
  }
  // The saved 外觀 applies before the first window paints (QC-038).
  nativeTheme.themeSource = readPreferences(preferencesFile()).theme;
  // …and the saved 語言, so the menu and the first frame are already in it (QC-042).
  applyMenu();
  // Following the system: macOS posts this when the preferred languages change;
  // focusing the app re-checks too, in case the notification was missed.
  systemPreferences.subscribeNotification('AppleLanguagePreferencesChangedNotification', () => {
    language().refresh();
  });
  app.on('browser-window-focus', () => {
    language().refresh();
    applyNavState();
  });
  hardenSession();
  registerAssetProtocol();
  registerIpc();
  relay.start();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  relay.stop();
  pasteFiles.clearAll();
});

app.on('window-all-closed', () => {
  // macOS convention: the app stays in the Dock. The service is independent either way.
  if (process.platform !== 'darwin') app.quit();
});
