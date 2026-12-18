import { session, WebContentsView, type BrowserWindow, type Rectangle } from 'electron';
import { IdSchema } from '@qiu-creator/contracts';
import { IPC } from '../shared/bridge.js';
import type {
  DraftFailure,
  DraftPhase,
  DraftPlatform,
  DraftRequest,
  DraftState,
} from '../shared/draft-browser.js';
import type { AppConfig } from './config.js';
import { DraftDirect } from './draft-direct.js';
import {
  allowedPage,
  editorTransition,
  existingEditor,
  allowedResource,
  isEditor,
  isPlatform,
  openEditor,
  origins,
} from './draft-sites.js';
import { makeDriver } from './draft-driver.js';
import { prepareDraftMaterial, type DraftMaterial } from './draft-material.js';
import { saveWechat } from './draft-wechat.js';
import { saveXhs } from './draft-xhs.js';

interface Tab {
  platform: DraftPlatform;
  view: WebContentsView;
  direct: DraftDirect | null;
  ready: boolean;
  phase: DraftPhase;
  error?: DraftFailure;
  workId?: string;
  remoteId?: string;
  review?: 'unverified' | 'saved' | 'stopped';
  loading?: Promise<void>;
}
interface Job {
  tab: Tab;
  controller: AbortController;
  committing: boolean;
  editing: boolean;
  touched: boolean;
  receipts: Set<number>;
  uploadFailed: boolean;
}

function validRequest(value: unknown): value is DraftRequest {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    isPlatform(v['platform']) &&
    (v['remoteId'] === undefined || IdSchema.safeParse(v['remoteId']).success) &&
    IdSchema.safeParse(v['workId']).success &&
    IdSchema.safeParse(v['workRevision']).success &&
    typeof v['variantRevision'] === 'number' &&
    Number.isSafeInteger(v['variantRevision']) &&
    v['variantRevision'] >= 0
  );
}
function area(value: unknown): Rectangle | null {
  if (!value || typeof value !== 'object') return null;
  const { x, y, width, height } = value as Rectangle;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width < 1 || height < 1)
    return null;
  return { x, y, width, height };
}
const knownFailures: DraftFailure[] = [
  'network',
  'login',
  'revision',
  'unsupported',
  'material',
  'missing-image',
  'limits',
  'existing',
  'editor',
  'upload',
  'verify',
  'cover',
  'save-unknown',
  'navigation',
];
const homeState: DraftState = {
  platform: null,
  host: '',
  phase: 'home',
  direct: false,
  busy: false,
  canBack: false,
  canForward: false,
};
const publishingPaths =
  /^\/(?:cgi-bin\/(?:masssend|masssendpage|operate_appmsg|freepublish)|api\/sns\/web\/v\d+\/note\/publish)(?:\/|$)/i;

export class DraftBrowser {
  private readonly tabs = new Map<DraftPlatform, Tab>();
  private current: Tab | null = null;
  private bounds: Rectangle | null = null;
  private job: Job | null = null;
  private disposed = false;
  private readonly testOrigin: string | undefined;
  private returnTo: DraftPlatform | null = null;

  constructor(
    private readonly win: BrowserWindow,
    private readonly config: AppConfig,
    private readonly testing: boolean,
  ) {
    // A test profile cannot send traffic to a real site, even if a fixture is missing.
    const local = process.env['CREATORHUB_E2E_DRAFT_ORIGIN'];
    if (testing && local && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(local)) this.testOrigin = local;
    win.on('resize', () => {
      this.layout();
    });
    win.on('blur', () => {
      this.stop();
    });
    win.on('hide', () => {
      this.stop();
    });
    // A quiet login tab can have a live socket but no new HTTP request.
    const monitor = setInterval(() => {
      for (const t of this.tabs.values()) {
        if (t.ready && t.direct && !t.direct.active()) this.offline(t);
      }
    }, 1000);
    monitor.unref();
    win.on('closed', () => {
      clearInterval(monitor);
      this.dispose();
    });
    win.webContents.on('did-start-navigation', (_event, _url, inPlace, main) => {
      if (main && !inPlace) this.hide();
    });
    win.webContents.on('render-process-gone', () => {
      this.hide();
    });
  }
  private state(): DraftState {
    const t = this.current;
    if (!t) return { ...homeState, canForward: !!this.returnTo };
    const wc = t.view.webContents;
    const url = wc.getURL();
    const host = allowedPage(t.platform, url, this.testOrigin)
      ? new URL(url).hostname
      : new URL(origins[t.platform]).hostname;
    return {
      platform: t.platform,
      phase: t.phase,
      error: t.error,
      host,
      workId: t.workId,
      remoteId: t.remoteId,
      visible: t.view.getVisible() && !t.loading,
      direct: t.ready,
      busy: !!this.job,
      canBack: true,
      canForward: wc.navigationHistory.canGoForward(),
    };
  }
  private notify() {
    if (!this.disposed && !this.win.isDestroyed() && !this.win.webContents.isDestroyed())
      this.win.webContents.send(IPC.draftBrowserState, this.state());
  }
  private phase(tab: Tab, phase: DraftPhase, error?: DraftFailure) {
    if (phase === 'saved' || phase === 'unverified' || phase === 'stopped') tab.review = phase;
    tab.phase = phase;
    tab.error = error;
    if (this.current === tab) this.notify();
  }
  private layout() {
    if (this.disposed || this.win.isDestroyed()) return;
    const [W = 0, H = 0] = this.win.getContentSize();
    const scale = this.win.webContents.getZoomFactor();
    for (const t of this.tabs.values()) {
      const v = t.view,
        b = this.bounds;
      if (t !== this.current || !b || !t.ready) {
        v.setVisible(false);
        continue;
      }
      const x = Math.round(b.x * scale),
        y = Math.round(b.y * scale);
      const width = Math.min(W - x, Math.round(b.width * scale)),
        height = Math.min(H - y, Math.round(b.height * scale));
      if (width < 80 || height < 80 || y < 40) {
        v.setVisible(false);
        this.stop();
        continue;
      }
      v.setBounds({ x, y, width, height });
      const zoom = Math.max(0.45, Math.min(1, width / 1060));
      if (Math.abs(v.webContents.getZoomFactor() - zoom) > 0.005) v.webContents.setZoomFactor(zoom);
      v.setVisible(true);
    }
  }
  private create(platform: DraftPlatform): Tab {
    const view = new WebContentsView({
      webPreferences: {
        partition: this.testing ? 'qc-test-' + platform : 'persist:qc-drafts-' + platform,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
        backgroundThrottling: !this.testing,
        disableHtmlFullscreenWindowResize: true,
      },
    });
    const w = view.webContents,
      s = w.session;
    const t: Tab = {
      platform,
      view,
      direct: this.testing
        ? null
        : new DraftDirect(s, session.fromPartition('qc-draft-probe-' + platform, { cache: false })),
      ready: false,
      phase: 'connecting',
    };
    this.tabs.set(platform, t);
    view.setVisible(false);
    this.win.contentView.addChildView(view);
    s.setPermissionCheckHandler(() => false);
    s.setPermissionRequestHandler((_wc, _p, cb) => {
      cb(false);
    });
    s.setDevicePermissionHandler(() => false);
    s.on('will-download', preventDownload);
    s.webRequest.onBeforeRequest((details, cb) => {
      const { url, resourceType } = details;
      if (
        this.disposed ||
        !t.ready ||
        !allowedResource(platform, url, this.testOrigin) ||
        (resourceType === 'mainFrame' && !allowedPage(platform, url, this.testOrigin)) ||
        (this.job?.tab === t && publishingPaths.test(new URL(url).pathname))
      ) {
        cb({ cancel: true });
        return;
      }
      if (!t.direct) {
        cb({ cancel: !this.testOrigin });
        return;
      }
      void t.direct.permits(url).then(
        (ok) => {
          cb({ cancel: !ok || !t.ready || this.disposed });
          if (
            !ok &&
            (new URL(url).origin === origins[platform] || !t.direct?.active()) &&
            t.ready &&
            !this.disposed
          )
            this.offline(t);
        },
        () => {
          cb({ cancel: true });
        },
      );
    });
    // Blob previews appear before the site has actually accepted the files.
    // Count only successful writes to the image upload service for this job.
    if (platform === 'xiaohongshu') {
      s.webRequest.onCompleted(({ id, method, url, statusCode, webContentsId }) => {
        const job = this.job;
        if (
          !job ||
          job.tab !== t ||
          !job.touched ||
          job.committing ||
          (webContentsId !== undefined && webContentsId !== w.id) ||
          (method !== 'POST' && method !== 'PUT')
        )
          return;
        const destination = new URL(url);
        const upload = this.testOrigin
          ? destination.origin === this.testOrigin && destination.pathname === '/upload'
          : /^ros-upload(?:-[a-z0-9]+)*\.xhscdn\.com$/i.test(destination.hostname);
        if (!upload) return;
        if (statusCode >= 200 && statusCode < 300) job.receipts.add(id);
        else job.uploadFailed = true;
      });
    }
    w.setWindowOpenHandler(({ url }) => {
      if (
        this.current === t &&
        t.ready &&
        this.bounds &&
        isEditor(platform, url, this.testOrigin) &&
        (!this.job || t.phase === 'opening') &&
        !isEditor(platform, w.getURL(), this.testOrigin)
      ) {
        setImmediate(() => {
          if (!this.disposed && this.current === t && this.bounds && t.ready)
            void w.loadURL(url).catch(() => {
              this.phase(t, 'error', 'navigation');
            });
        });
      }
      return { action: 'deny' };
    });
    const navigate = (e: Electron.Event, url: string) => {
      if (!allowedPage(platform, url, this.testOrigin)) e.preventDefault();
    };
    w.on('will-navigate', navigate);
    w.on('will-redirect', navigate);
    w.on('did-start-navigation', (_e, _url, inPlace, main) => {
      if (!main || inPlace) return;
      if (this.job?.tab === t && this.job.editing && !this.job.committing) this.stop();
    });
    const change = () => {
      if (this.disposed) return;
      if (!this.job && t.ready && t.phase !== 'connecting' && !t.review) {
        t.workId = undefined;
        t.remoteId = undefined;
        this.phase(t, 'ready');
      }
      this.layout();
      this.notify();
    };
    w.on('did-navigate', change);
    w.on('did-navigate-in-page', (_e, _url, main) => {
      if (main) change();
    });
    w.on('before-input-event', (event, input) => {
      if (this.job?.tab === t) this.stop();
      if (
        this.current === t &&
        view.getVisible() &&
        input.type === 'keyDown' &&
        input.control &&
        input.meta &&
        !input.shift &&
        !input.alt &&
        !input.isComposing &&
        input.key.toLowerCase() === 's'
      ) {
        event.preventDefault();
        if (!input.isAutoRepeat) this.win.webContents.send(IPC.draftSidebarToggle);
      }
    });
    w.on('before-mouse-event', (_e, input) => {
      if (this.job?.tab === t && input.type === 'mouseDown') this.stop();
    });
    w.on('render-process-gone', () => {
      this.offline(t);
    });
    return t;
  }
  private offline(t: Tab) {
    if (this.disposed) return;
    if (this.job?.tab === t) this.stop();
    t.ready = false;
    t.view.setVisible(false);
    void t.view.webContents.session.closeAllConnections().catch(() => undefined);
    this.phase(t, 'error', 'network');
  }
  private async connect(t: Tab) {
    const origin = origins[t.platform];
    try {
      if (this.testing) {
        if (!this.testOrigin) throw Error('test origin');
        await t.view.webContents.session.setProxy({ mode: 'direct' });
      } else await t.direct?.prepare(origin);
      if (this.disposed) return;
      t.ready = true;
      this.layout();
      const page = this.testOrigin ? this.testOrigin + '/' + t.platform : origin + '/';
      await t.view.webContents.loadURL(page);
      if (this.tabs.has(t.platform) && t.phase === 'connecting') this.phase(t, t.review ?? 'ready');
    } catch {
      this.offline(t);
    }
  }
  private open(platform: DraftPlatform) {
    this.stop();
    const tab = this.tabs.get(platform) ?? this.create(platform);
    this.current = tab;
    this.returnTo = null;
    if (!tab.ready && !tab.loading) {
      this.phase(tab, 'connecting');
      tab.loading = this.connect(tab).finally(() => {
        tab.loading = undefined;
      });
    }
    this.layout();
    this.notify();
  }
  private hide() {
    this.stop();
    this.bounds = null;
    this.layout();
  }
  private stop() {
    const j = this.job;
    if (!j) return;
    j.controller.abort();
    this.job = null;
    this.phase(
      j.tab,
      j.committing ? 'unverified' : 'stopped',
      j.committing ? 'save-unknown' : undefined,
    );
  }
  private async save(t: Tab, request: DraftRequest) {
    if (
      this.job ||
      !t.ready ||
      !this.bounds ||
      !t.view.getVisible() ||
      request.platform !== t.platform ||
      t.phase === 'connecting' ||
      (!this.testing &&
        (request.remoteId
          ? !this.win.isVisible() || this.win.isMinimized()
          : !this.win.isFocused()))
    )
      return;
    if (t.review) return;
    const job: Job = {
      tab: t,
      controller: new AbortController(),
      committing: false,
      editing: false,
      touched: false,
      receipts: new Set(),
      uploadFailed: false,
    };
    this.job = job;
    t.workId = request.workId;
    t.remoteId = request.remoteId;
    this.phase(t, 'preparing');
    const web = t.view.webContents;
    let material: DraftMaterial | undefined;
    let attached = false;
    let lockedUrl = '';
    const guard = () => {
      if (
        this.disposed ||
        this.job !== job ||
        !t.ready ||
        !this.bounds ||
        !t.view.getVisible() ||
        this.current !== t ||
        web.isDestroyed()
      )
        throw Error('navigation');
      if (!job.editing) return;
      const current = web.getURL();
      if (!allowedPage(t.platform, current, this.testOrigin)) throw Error('navigation');
      if (!job.committing && current !== lockedUrl) {
        if (!editorTransition(t.platform, t.phase, lockedUrl, current, this.testOrigin))
          throw Error('navigation');
        lockedUrl = current;
      }
    };
    const checkDirect = async () => {
      guard();
      if (t.direct && !(await t.direct.permits(origins[t.platform]))) {
        this.offline(t);
        throw Error('network');
      }
      guard();
    };
    try {
      await checkDirect();
      material = await prepareDraftMaterial(this.config, request, job.controller.signal);
      guard();
      this.phase(t, 'opening');
      await openEditor(web, t.platform, guard, this.testOrigin);
      guard();
      lockedUrl = web.getURL();
      if (!isEditor(t.platform, lockedUrl, this.testOrigin) || existingEditor(lockedUrl))
        throw Error('existing');
      job.editing = true;
      await checkDirect();
      await material.verify();
      guard();
      web.debugger.attach();
      attached = true;
      const expectedUploads = t.platform === 'xiaohongshu' ? material.images.length : 0;
      const driver = makeDriver(
        web,
        material,
        guard,
        (p) => {
          if (p === 'uploading' || p === 'filling') job.touched = true;
          this.phase(t, p);
        },
        async () => {
          if (
            expectedUploads &&
            !(await driver.wait(() => {
              if (job.uploadFailed) throw Error('upload');
              return Promise.resolve(job.receipts.size === expectedUploads);
            }))
          )
            throw Error('upload');
          await checkDirect();
          if (expectedUploads) await material?.verify();
          guard();
          job.committing = true;
        },
        this.testOrigin,
      );
      const saved = await (t.platform === 'wechat_mp' ? saveWechat : saveXhs)(driver, material);
      guard();
      this.job = null;
      this.phase(t, saved ? 'saved' : 'unverified', saved ? undefined : 'save-unknown');
    } catch (e) {
      if (this.job !== job) return;
      this.job = null;
      const code = knownFailures.find((k) => e instanceof Error && e.message === k) ?? 'editor';
      if (job.committing || code === 'save-unknown') this.phase(t, 'unverified', 'save-unknown');
      else if (job.touched) this.phase(t, 'unverified', code);
      else this.phase(t, 'error', code);
    } finally {
      if (attached && !web.isDestroyed() && web.debugger.isAttached()) web.debugger.detach();
      await material?.dispose().catch(() => undefined);
    }
  }
  command(raw: unknown): DraftState {
    if (this.disposed || !raw || typeof raw !== 'object') return homeState;
    const c = raw as Record<string, unknown>;
    const t = this.current;
    switch (c['type']) {
      case 'open':
        if (isPlatform(c['platform'])) this.open(c['platform']);
        break;
      case 'close':
        this.hide();
        break;
      case 'bounds':
        this.bounds = area(c['bounds']);
        if (!this.bounds) this.stop();
        this.layout();
        break;
      case 'home':
      case 'back':
        if (c['type'] === 'back' && t?.ready && t.view.webContents.navigationHistory.canGoBack()) {
          this.stop();
          t.view.webContents.navigationHistory.goBack();
          break;
        }
        // A new tab's first history item is the browser home.
        {
          this.stop();
          this.returnTo = t?.platform ?? null;
          this.bounds = null;
          this.current = null;
          this.layout();
          this.notify();
          break;
        }
      case 'forward':
        if (!t && this.returnTo) this.open(this.returnTo);
        else if (t?.ready && t.view.webContents.navigationHistory.canGoForward()) {
          this.stop();
          t.view.webContents.navigationHistory.goForward();
        }
        break;
      case 'reload':
        if (t && !this.job) {
          if (!t.ready) this.open(t.platform);
          else t.view.webContents.reload();
        }
        break;
      case 'stop':
        if (c['remoteId'] === undefined || this.job?.tab.remoteId === c['remoteId']) this.stop();
        break;
      case 'acknowledge':
        // Explicit review only unlocks the toolbar. Never navigate away or start another upload.
        if (t?.ready && !this.job && t.phase !== 'connecting') {
          t.review = undefined;
          t.workId = undefined;
          t.remoteId = undefined;
          this.phase(t, 'ready');
        }
        break;
      case 'save':
        if (t && validRequest(c['request'])) void this.save(t, c['request']);
        break;
    }
    return this.state();
  }
  private dispose() {
    this.disposed = true;
    this.stop();
    for (const t of this.tabs.values()) {
      t.direct?.dispose();
      const w = t.view.webContents;
      if (w.isDestroyed()) continue;
      if (t.platform === 'xiaohongshu') w.session.webRequest.onCompleted(null);
      w.session.removeListener('will-download', preventDownload);
      w.session.webRequest.onBeforeRequest((_d, cb) => {
        cb({ cancel: true });
      });
      w.close();
    }
    this.tabs.clear();
  }
}

function preventDownload(event: Electron.Event) {
  event.preventDefault();
}
