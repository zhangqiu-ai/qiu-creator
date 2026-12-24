/**
 * Contract between the preload script and the renderer. The renderer has no
 * Node or Electron access; everything it needs from the main process goes
 * through `window.creatorhub`.
 */
import type {
  AgentActivityEvent,
  BotStreamEvent,
  ChangeEvent,
  ConversationStreamEvent,
  UploadAssetResponse,
} from '@qiu-creator/contracts';
import type { LanguagePreference, Locale } from '@qiu-creator/i18n';
import type { DraftCommand, DraftState } from './draft-browser.js';
import type { PersistedTabs } from './tabs.js';

export type ConnectionInfo =
  | { ok: true; baseUrl: string; token: string }
  | { ok: false; reason: 'home_missing' | 'token_missing'; detail: string; baseUrl: string };

export interface ProxyRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface ProxyResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

/** State of the main process's single SSE subscription to the service. */
export type EventStreamStatus = 'connecting' | 'open' | 'reconnecting';

export type UploadState = 'queued' | 'uploading' | 'succeeded' | 'failed' | 'cancelled';

/**
 * A file upload run by the main process. Uploads read straight from disk, so
 * large videos never pass through the renderer.
 */
export interface UploadItem {
  id: string;
  filename: string;
  bytes: number;
  sentBytes: number;
  state: UploadState;
  /** `direct` for files up to the single-request limit, otherwise tus. */
  transport: 'direct' | 'tus';
  error: string | null;
  /** Service error code when the service rejected the file. */
  errorCode: string | null;
  result: UploadAssetResponse | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppInfo {
  /** CREATORHUB_HOME as shown to the user (home directory abbreviated to `~`), or null. */
  home: string | null;
  /** The user's home directory, to show other paths (mount folders) as `~/…`. */
  userHome: string;
  /**
   * An e2e run (CREATORHUB_E2E_BACKGROUND). QC-097: until the service reports
   * agent activity (QC-096), e2e sets the live records by hand.
   */
  e2e?: boolean;
}

export type RevealTarget =
  | { kind: 'home' }
  /** `<CREATORHUB_HOME>/backups` (QC-031). */
  | { kind: 'backups' }
  | { kind: 'asset'; id: string }
  | { kind: 'mount'; id: string }
  /** An external work's file (QC-052); managed works have none to show. */
  | { kind: 'work'; id: string };

/** 外觀: follow macOS, or pin light or dark (QC-038). */
export type ThemeSource = 'system' | 'light' | 'dark';

/** The released interface (v1) or the UI/UX overhaul being built behind a switch (v2, QC-161). */
export type ShellVersion = 'v1' | 'v2';

export interface ShellChoice {
  shell: ShellVersion;
  /** A development run (not the packaged app): 關於 also shows v2's design sample. */
  development: boolean;
}

export interface CreatorHubBridge {
  draftBrowser: (command: DraftCommand) => Promise<DraftState>;
  onDraftSidebarToggle: (listener: () => void) => () => void;
  onDraftBrowser: (listener: (state: DraftState) => void) => () => void;
  /** Re-reads the token each call, so a service started after the app is picked up. */
  getConnection: () => Promise<ConnectionInfo>;
  /** HTTP request to the Mac service, sent by the main process (no CORS needed on the service). */
  request: (req: ProxyRequest) => Promise<ProxyResponse>;
  appInfo: () => Promise<AppInfo>;
  /**
   * 'off' while e2e runs or with CREATORHUB_MOTION=off (DESIGN.md 動效 · 測試模式):
   * no transitions, animations, drop animations or toast timers.
   */
  motionMode: () => Promise<MotionPreference>;
  /** The Mac got hot or cooled down (`lite` ↔ `auto`). */
  onMotionMode: (listener: (mode: MotionPreference) => void) => () => void;

  /** Change events from the service's SSE feed. Returns an unsubscribe function. */
  onEvent: (listener: (event: ChangeEvent) => void) => () => void;
  /** QC-097: live agent status from the event stream (QC-096 `agent.activity`). */
  onAgentActivity: (listener: (event: AgentActivityEvent) => void) => () => void;
  /** QC-209: 頁間 reply deltas and ends (QC-208 `conversation.stream`). */
  onConversationStream: (listener: (event: ConversationStreamEvent) => void) => () => void;
  /** QC-286: a Bot reply as it is written (QC-285 `bot.stream`). */
  onBotStream: (listener: (event: BotStreamEvent) => void) => () => void;
  onEventStatus: (listener: (status: EventStreamStatus) => void) => () => void;
  eventStatus: () => Promise<EventStreamStatus>;

  /** Opens the system file picker; chosen files are queued for upload. */
  pickAndUpload: () => Promise<number>;
  /** Queue files dropped onto the window. */
  uploadFiles: (files: readonly File[]) => Promise<number>;
  uploads: () => Promise<UploadItem[]>;
  onUploads: (listener: (items: UploadItem[]) => void) => () => void;
  cancelUpload: (id: string) => Promise<void>;
  retryUpload: (id: string) => Promise<void>;
  dismissUpload: (id: string) => Promise<void>;
  /** Queue dropped files for insertion into a work (QC-039); resolves with their upload ids. */
  insertFiles: (files: readonly File[]) => Promise<string[]>;
  /**
   * Queue bytes without a file on disk (a pasted clipboard image, QC-039): the
   * main process keeps them in a temporary file until the upload settles.
   */
  insertBytes: (name: string, data: Uint8Array) => Promise<string>;
  /**
   * Upload the JPEG frame the App grabbed for a video card with `needs_frame`
   * (QC-061); the main process adds the token and checks every argument.
   */
  putCardFrame: (
    workId: string,
    data: Uint8Array,
    frame: { version: string; source: string; timeSeconds: number },
  ) => Promise<{ ok: boolean; status: number; code: string | null }>;

  /** Opens the system folder picker; resolves with the absolute path or null when cancelled. */
  pickFolder: () => Promise<string | null>;
  reveal: (target: RevealTarget) => Promise<boolean>;
  copyText: (text: string) => Promise<void>;
  /** 複製到公眾號 (QC-136): the article as HTML and plain text, both in the clipboard. */
  wechatCopy: (content: { html: string; text: string }) => Promise<void>;
  /** 複製圖 n: one picture into the clipboard. */
  wechatCopyImage: (picture: WechatPicture) => Promise<void>;
  /** 複製圖片 (QC-145): any picture the App shows into the clipboard, or why not. */
  copyImage: (picture: CopyPicture) => Promise<CopyImageResult>;
  /** 全部匯出…: asks for a folder and writes each picture; null when cancelled. */
  wechatExportImages: (
    items: readonly { picture: WechatPicture; fileName: string }[],
  ) => Promise<{ folder: string; written: number } | null>;
  /** 方案 B (experimental): a picture as a data URL to put inside the clipboard HTML. */
  wechatPictureDataUrl: (picture: WechatPicture) => Promise<string>;
  /** 另存成 HTML 檔…: asks where; resolves with the path, or null when cancelled. */
  wechatSaveHtml: (title: string, html: string) => Promise<string | null>;
  /**
   * The text of a Markdown or text asset for the 素材庫 reader (QC-108): the
   * main process reads at most `ASSET_TEXT_MAX_BYTES` with the token; null when
   * it cannot be read.
   */
  assetText: (assetId: string) => Promise<AssetText | null>;
  /** The saved theme choice (applied by the main process before the window paints). */
  getTheme: () => Promise<ThemeSource>;
  /** Which app shell this window uses: v2 unless 「使用舊版介面」 saved v1 (QC-161 M7). */
  getShell: () => Promise<ShellChoice>;
  /** Save the shell (設定 › 關於 「使用舊版介面」) and reload every window. */
  setShell: (shell: ShellVersion) => Promise<void>;
  /** Save and apply a theme choice to every window. */
  setTheme: (theme: ThemeSource) => Promise<void>;
  /** The language choice and the language in use (QC-042). */
  getLanguage: () => Promise<LanguageState>;
  /** Save a language choice; every window, the menu and dialogs switch at once. */
  setLanguage: (preference: LanguagePreference) => Promise<LanguageState>;
  /** The language in use changed (a new choice, or macOS changed while following the system). */
  onLanguage: (listener: (state: LanguageState) => void) => () => void;
  /** Editor tabs saved at the last launch (QC-047), or null. */
  getTabs: () => Promise<PersistedTabs | null>;
  /** Save the open tabs to the app preferences. */
  setTabs: (tabs: PersistedTabs) => Promise<void>;
  /** A tab command from the native menu (⌘W, ⌘⇧[ ], ⌘1–9). */
  onTabCommand: (listener: (command: TabCommand) => void) => () => void;
  /** Whether this window is in full screen (QC-141: the top row's buttons move left). */
  getWindowState: () => Promise<WindowState>;
  /** The window entered or left full screen. */
  onWindowState: (listener: (state: WindowState) => void) => () => void;
  /** QC-161 M3: the status bar's full-screen button, the same as 顯示方式 › 進入全螢幕. */
  toggleFullScreen: () => void;
  /** 前往 › 後退／前進 in the menu bar follow the window's history (QC-141). */
  setNavState: (state: NavState) => void;
}

/** QC-141: the window frame the renderer lays its top row out for. */
export interface WindowState {
  fullscreen: boolean;
}

/** QC-141: whether the window's history has a step back and a step forward. */
export interface NavState {
  back: boolean;
  forward: boolean;
}

/**
 * Editor tab commands sent by the menu bar (QC-047). `close` is ⌘W: the
 * renderer closes the visible tab, or the window when no tab is showing.
 */
export type TabCommand =
  | 'close'
  | 'next'
  | 'previous'
  | `jump-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  /** 設定… (⌘,) in the app menu (QC-057): opens 設定 on the page shown last. */
  | 'settings'
  /** The editor's right sidebar (QC-085): ⌥⌘0 shows or hides it, ⌘⇧P 預覽, ⌘⇧I 素材. */
  | 'side-toggle'
  | 'side-preview'
  | 'side-assets'
  /** 前往 › 後退 (⌘[) and 前進 (⌘]) in the menu bar (QC-141). */
  | 'back'
  | 'forward';

export const TAB_COMMANDS: readonly TabCommand[] = [
  'settings',
  'close',
  'next',
  'previous',
  'jump-1',
  'jump-2',
  'jump-3',
  'jump-4',
  'jump-5',
  'jump-6',
  'jump-7',
  'jump-8',
  'jump-9',
  'side-toggle',
  'side-preview',
  'side-assets',
  'back',
  'forward',
];

/** Most of a text asset the reader shows (QC-108); a longer file shows its start with a note. */
export const ASSET_TEXT_MAX_BYTES = 1024 * 1024;

export interface AssetText {
  text: string;
  /** The file is longer than `ASSET_TEXT_MAX_BYTES`; `text` is its start. */
  truncated: boolean;
}

/** 設定 → 外觀 → 語言 (QC-042): the choice, and what it resolves to right now. */
export interface LanguageState {
  preference: LanguagePreference;
  locale: Locale;
  /** The language macOS prefers, shown on the 跟隨系統 card. */
  systemLocale: Locale;
}

/**
 * A picture for the 公眾號 clipboard or export (QC-136): bytes the renderer drew
 * (a formula or diagram as PNG), or a media URL of the local service, which
 * only the main process fetches (it checks the URL is the service's).
 */
export type WechatPicture = { data: Uint8Array } | { url: string };

/** What 複製圖片 copies (QC-145): a library asset's original, a service URL or bytes. */
export type CopyPicture = WechatPicture | { assetId: string };

/**
 * `thumbnail`: only a small version could be copied; `still`: a moving picture
 * lost its motion; `scaled`: the picture was made smaller.
 */
export type CopyImageNote = 'thumbnail' | 'still' | 'scaled';

export type CopyImageResult =
  | { ok: true; notes: CopyImageNote[] }
  | { ok: false; reason: 'too_large' | 'unreadable' | 'unavailable' | 'clipboard' };

/** What the main process allows (DESIGN.md 動效); Reduce Motion is the renderer's to read. */
export type MotionPreference = 'auto' | 'lite' | 'off';

export const IPC = {
  draftBrowser: 'draft-browser:command',
  draftBrowserState: 'draft-browser:state',
  draftSidebarToggle: 'draft-browser:sidebar-toggle',
  getConnection: 'creatorhub:get-connection',
  request: 'creatorhub:request',
  appInfo: 'creatorhub:app-info',
  motionMode: 'creatorhub:motion-mode',
  motionModeChanged: 'creatorhub:motion-mode-changed',
  event: 'creatorhub:event',
  agentActivity: 'creatorhub:agent-activity',
  conversationStream: 'creatorhub:conversation-stream',
  botStream: 'creatorhub:bot-stream',
  eventStatus: 'creatorhub:event-status',
  getEventStatus: 'creatorhub:get-event-status',
  pickAndUpload: 'creatorhub:pick-and-upload',
  uploadPaths: 'creatorhub:upload-paths',
  uploads: 'creatorhub:uploads',
  uploadsChanged: 'creatorhub:uploads-changed',
  cancelUpload: 'creatorhub:cancel-upload',
  retryUpload: 'creatorhub:retry-upload',
  dismissUpload: 'creatorhub:dismiss-upload',
  insertPaths: 'creatorhub:insert-paths',
  insertBytes: 'creatorhub:insert-bytes',
  putCardFrame: 'creatorhub:put-card-frame',
  pickFolder: 'creatorhub:pick-folder',
  reveal: 'creatorhub:reveal',
  copyText: 'creatorhub:copy-text',
  wechatCopy: 'creatorhub:wechat-copy',
  wechatCopyImage: 'creatorhub:wechat-copy-image',
  copyImage: 'creatorhub:copy-image',
  wechatExportImages: 'creatorhub:wechat-export-images',
  wechatPictureDataUrl: 'creatorhub:wechat-picture-data-url',
  wechatSaveHtml: 'creatorhub:wechat-save-html',
  assetText: 'creatorhub:asset-text',
  getTheme: 'creatorhub:get-theme',
  getShell: 'creatorhub:get-shell',
  setShell: 'creatorhub:set-shell',
  setTheme: 'creatorhub:set-theme',
  getLanguage: 'creatorhub:get-language',
  setLanguage: 'creatorhub:set-language',
  languageChanged: 'creatorhub:language-changed',
  getTabs: 'creatorhub:get-tabs',
  setTabs: 'creatorhub:set-tabs',
  tabCommand: 'creatorhub:tab-command',
  getWindowState: 'creatorhub:get-window-state',
  windowState: 'creatorhub:window-state',
  toggleFullScreen: 'creatorhub:toggle-full-screen',
  navState: 'creatorhub:nav-state',
} as const;

/**
 * Custom scheme the main process serves with the token added:
 * `qc-asset://thumbnail/<id>` and `qc-asset://stream/<id>` (Range supported).
 */
export const ASSET_SCHEME = 'qc-asset';

export function thumbnailUrl(assetId: string): string {
  return `${ASSET_SCHEME}://thumbnail/${encodeURIComponent(assetId)}`;
}

/** A work's card image (QC-061); `version` changes with the picture, so it can be cached. */
export function workThumbnailUrl(workId: string, version: string): string {
  return `${ASSET_SCHEME}://work-thumbnail/${encodeURIComponent(workId)}/${encodeURIComponent(version)}`;
}

/**
 * URL for the original file, for <img>, <video> and <audio>. The only place
 * that decides how media URLs are made: today a main-process proxy that adds
 * the token; QC-010 may replace it with signed URLs without touching callers.
 */
export function assetMediaUrl(assetId: string): string {
  return `${ASSET_SCHEME}://stream/${encodeURIComponent(assetId)}`;
}
