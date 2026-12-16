import { ScriptedMemory } from '../../services/mac-server/test/semantic-fixture.js';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type ElectronApplication, type Page } from '@playwright/test';
import { FakeAiServer } from '../../services/mac-server/test/fake-ai.js';
import { FakeGeminiVideo } from '../../services/mac-server/test/fake-gemini-video.js';
import {
  createPublishingFakes,
  type PublishingFakes,
} from '../../services/mac-server/test/fake-publishing.js';
import {
  startFakeModelServer,
  FakeEmbedder,
  type FakeModelServer,
} from '../../services/mac-server/test/fake-semantic.js';
import type { ProxyStatus } from '../../services/mac-server/src/assets/semantic/model-network.js';
import { fixedPower } from '../../services/mac-server/src/power/power-source.js';
import {
  makeTempHome,
  startTestServer,
  TEST_TOKEN,
  type TestServer,
} from '../../services/mac-server/test/helpers.js';

/**
 * A render loop (QC-161): React's development build warns "Maximum update
 * depth exceeded", but its production build (what e2e runs) says nothing for
 * a loop through effects; it only spins. So before the app's scripts run, a
 * stand-in for the React DevTools hook counts commits: a loop commits
 * thousands of times a second, while typing, drags and animations stay near
 * one a frame. Past COMMIT_STORM in one second it logs the same words.
 */
const COMMIT_STORM = 600;
const RENDER_LOOP = /Maximum update depth exceeded/;
/**
 * A UI SDK contract warning (QC-161 M4), e.g. a controlled value left
 * standing after its change callback: `[ui-sdk] resizable#…: asked for …`.
 * Development builds print these; any one fails the spec.
 */
const UI_SDK_WARNING = /^\[ui-sdk\]/;
const COMMIT_COUNTER = `(() => {
  if (window.__REACT_DEVTOOLS_GLOBAL_HOOK__ !== undefined) return;
  let start = 0;
  let count = 0;
  let told = false;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject(renderer) { this.renderers.set(1, renderer); return 1; },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot() {
      const now = performance.now();
      if (now - start > 1000) { start = now; count = 0; told = false; }
      count += 1;
      if (count > ${String(COMMIT_STORM)} && !told) {
        told = true;
        console.error('Maximum update depth exceeded: ' + count + ' React commits within one second (e2e commit counter)');
      }
    },
  };
})()`;

/**
 * The app's first window, with the commit counter in place before React ran
 * (the init script may come too late for a window already loading: then it
 * is reloaded once, before the spec does anything).
 */
async function counted(app: ElectronApplication): Promise<Page> {
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const ready = () =>
    page.evaluate<boolean>('(window.__REACT_DEVTOOLS_GLOBAL_HOOK__?.renderers?.size ?? 0) > 0');
  if (!(await ready())) {
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
  }
  await expect.poll(ready, { message: 'e2e commit counter in place' }).toBe(true);
  return page;
}

/**
 * Every window of the app, now and later: collect render-loop messages into
 * `out`, and UI SDK warnings into `sdk`.
 */
function watchRenderLoops(app: ElectronApplication, out: string[], sdk: string[] = []): void {
  void app.context().addInitScript(COMMIT_COUNTER);
  const watch = (page: Page) => {
    page.on('console', (m) => {
      if (RENDER_LOOP.test(m.text())) out.push(m.text().slice(0, 500));
      else if (UI_SDK_WARNING.test(m.text())) sdk.push(m.text().slice(0, 500));
    });
    page.on('pageerror', (e) => {
      if (RENDER_LOOP.test(e.message)) out.push(e.message.slice(0, 500));
    });
  };
  for (const page of app.windows()) watch(page);
  app.on('window', watch);
}

const requireMacDependency = createRequire(new URL('../../apps/mac/package.json', import.meta.url));
const entry = fileURLToPath(new URL('./electron-entry.mjs', import.meta.url));

/** Stands in for macOS's /usr/bin/trash: e2e never touches the user's real Trash (QC-037). */
export interface FakeSystemTrash {
  /** Absolute paths "moved to the Trash", in order. */
  moved: string[];
  moveToTrash(absPath: string): Promise<void>;
}

export interface Desktop {
  page: Page;
  /** The Electron app, for main-process checks such as the menu bar (QC-042). */
  app: ElectronApplication;
  /** userData of this run (holds preferences.json). */
  profile: string;
  backend: TestServer;
  memoryModel: ScriptedMemory;
  upstream: FakeAiServer;
  /** Local stand-in for Gemini video understanding (QC-046). */
  geminiVideo: FakeGeminiVideo;
  systemTrash: FakeSystemTrash;
  /**
   * QC-137: fake Cloudflare and 公眾號 APIs behind the real relay Worker code;
   * specs set the case (40164, a failing picture, a Worker of the same name…).
   */
  publishing: PublishingFakes;
  /**
   * QC-142: text the fake on-device recognizer (Vision OCR) finds, by the end of
   * a file's path (an upload keeps its name); other images have none.
   */
  ocrText: Map<string, string[]>;
  /**
   * QC-143: the local semantic model is a fake colour model, downloaded from a
   * local server (`server.mode` sets how it serves); `power` is the Mac's power
   * source as the indexer sees it. QC-150: `proxy` is what the service reports
   * about the proxy (set it to show 系統代理 or an unsupported PAC); the fake
   * sources are on loopback, so nothing goes through a proxy either way, and
   * the real macOS setting is never read.
   */
  semantic: {
    server: FakeModelServer;
    power: ReturnType<typeof fixedPower>;
    proxy: ProxyStatus;
  };
  /**
   * Quit the app and start it again on the same profile and service (QC-047:
   * tabs restored on the next launch). `page` and `app` above stay the first
   * launch's; use the returned ones.
   */
  relaunch: () => Promise<{ page: Page; app: ElectronApplication }>;
}

export const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const resources = new AsyncDisposableStack();
    try {
      const home = makeTempHome();
      resources.defer(() => rm(home, { recursive: true, force: true }));

      const ocrText = new Map<string, string[]>();
      const upstream = new FakeAiServer();
      resources.defer(() => upstream.stop());
      await upstream.start();
      const trashDir = path.join(home, 'fake-system-trash');
      await mkdir(trashDir);
      const systemTrash: FakeSystemTrash = {
        moved: [],
        async moveToTrash(absPath) {
          await rename(
            absPath,
            path.join(trashDir, `${String(this.moved.length)}-${path.basename(absPath)}`),
          );
          this.moved.push(absPath);
        },
      };
      // QC-046: Gemini video understanding goes to a local fake (Files API and
      // generateContent); no spec uses Gemini text, so all Gemini traffic goes there.
      const geminiVideo = new FakeGeminiVideo();
      resources.defer(() => geminiVideo.stop());
      await geminiVideo.start();
      // QC-137: never Cloudflare or WeChat; the router answers for both (other URLs pass through).
      const publishing = createPublishingFakes();
      publishing.install();
      resources.defer(() => {
        publishing.uninstall();
      });
      // QC-143: no real model and no network; a fake model from a local server.
      const modelServer = await startFakeModelServer();
      resources.defer(() => modelServer.close());
      const power = fixedPower('ac');
      const proxy: ProxyStatus = { mode: 'direct', unsupported: null };
      // Reuse the service test harness for MemorySecretStore and loopback ports.
      const memoryModel = new ScriptedMemory();
      const backend = await startTestServer({
        memoryModel,
        publishing: publishing.options,
        home,
        ai: {
          baseUrls: { ...upstream.baseUrls(), gemini: geminiVideo.baseUrl() },
          retryBaseMs: 10,
          video: { chunkBytes: 256 * 1024, pollMs: 20, processingTimeoutMs: 5000 },
        },
        assetLibrary: { trash: systemTrash },
        semantic: {
          manifest: modelServer.manifest,
          factory: (_dir, m) => Promise.resolve(new FakeEmbedder(m.id)),
          power,
          pollMs: 20,
          // Long enough that a few pictures on battery keep the index busy for a while.
          batteryPauseMs: 1500,
          retryDelaysMs: [20],
          proxy: () => Promise.resolve({ ...proxy, url: null }),
        },
        assetSearch: {
          ocr: {
            recognize: (file: string) =>
              Promise.resolve([...ocrText].find(([end]) => file.endsWith(end))?.[1] ?? []),
          },
        },
      });
      resources.defer(() => backend.close());

      // CREATORHUB_E2E_APP=<…/qiu-creator.app/Contents/MacOS/qiu-creator> runs the specs against
      // a packaged build made by qc-release (QC-061); it runs its own bundled main, so no entry.
      const packaged = process.env['CREATORHUB_E2E_APP'] ?? '';
      const executablePath: unknown = packaged !== '' ? packaged : requireMacDependency('electron');
      if (typeof executablePath !== 'string') throw new Error('Missing workspace Electron binary');
      const profile = path.join(home, 'electron-profile');
      await mkdir(profile);
      // Specs find elements by the 繁體中文 source text (QC-042): pin the language,
      // since a fresh profile follows macOS, which may prefer English.
      await writeFile(
        path.join(profile, 'preferences.json'),
        `${JSON.stringify({ language: 'zh-Hant' })}\n`,
      );
      const motionOn = process.env['QC_E2E_MOTION'] === 'on';
      const address = new URL(backend.baseUrl);
      const launch = () =>
        playwright._electron.launch({
          executablePath,
          args: packaged !== '' ? [] : [entry],
          env: {
            PATH: process.env['PATH'] ?? '',
            HOME: home,
            CREATORHUB_HOME: home,
            CREATORHUB_HOST: address.hostname,
            CREATORHUB_PORT: address.port,
            CREATORHUB_TOKEN: TEST_TOKEN,
            CREATORHUB_E2E_PROFILE: profile,
            // QC-060/QC-064: no Dock icon, no window on screen, no native dialogs, no Finder.
            CREATORHUB_E2E_BACKGROUND: '1',
            // QC-065: e2e runs with motion off; QC_E2E_MOTION=on keeps it, to record it
            // (see fixtures/screencast.ts; Playwright's recordVideo hangs the hidden window).
            ...(motionOn ? { CREATORHUB_MOTION: 'on' } : {}),
            // QC-161: the shell the app starts in. e2e/run.mjs says it for each lane (v2 for
            // normal and motion, v1 for the fallback lane); a plain Playwright run starts in v1
            // unless QC_SHELL=v2, as the specs read QC_SHELL the same way.
            QC_SHELL: process.env['QC_SHELL'] === 'v2' ? 'v2' : 'v1',
          },
        });
      const loops: string[] = [];
      const sdkWarnings: string[] = [];
      const app = await launch();
      watchRenderLoops(app, loops, sdkWarnings);
      let current: ElectronApplication = app;
      resources.defer(() => current.close());
      // Playwright Test records the spec steps but leaves Electron context tracing to the fixture.
      const tracing = app.context().tracing;
      await tracing.start({ screenshots: true, snapshots: true });
      resources.defer(async () => {
        // After relaunch() the traced launch is already closed and its trace gone.
        if (current !== app) return;
        if (testInfo.status === testInfo.expectedStatus) {
          await tracing.stop();
          return;
        }
        const trace = testInfo.outputPath('electron-trace.zip');
        await tracing.stop({ path: trace });
        await testInfo.attach('Electron trace', { path: trace, contentType: 'application/zip' });
      });
      const relaunch = async () => {
        await current.close();
        current = await launch();
        watchRenderLoops(current, loops, sdkWarnings);
        return { page: await counted(current), app: current };
      };
      await use({
        page: await counted(app),
        app,
        profile,
        backend,
        memoryModel,
        upstream,
        geminiVideo,
        systemTrash,
        publishing,
        ocrText,
        semantic: { server: modelServer, power, proxy },
        relaunch,
      });
      // Both shells: a render loop fails the spec even when every step passed.
      if (loops.length > 0)
        throw new Error(
          `React render loop (${String(loops.length)} messages):\n${[...new Set(loops)].slice(0, 5).join('\n')}`,
        );
      // And a UI SDK contract warning (development builds print them).
      if (sdkWarnings.length > 0)
        throw new Error(
          `UI SDK warnings (${String(sdkWarnings.length)}):\n${[...new Set(sdkWarnings)].slice(0, 5).join('\n')}`,
        );
    } finally {
      await resources.disposeAsync();
    }
  },
});
