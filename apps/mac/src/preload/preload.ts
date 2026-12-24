import type {
  AgentActivityEvent,
  BotStreamEvent,
  ChangeEvent,
  ConversationStreamEvent,
} from '@qiu-creator/contracts';
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type AppInfo,
  type AssetText,
  type ConnectionInfo,
  type CreatorHubBridge,
  type EventStreamStatus,
  type ProxyRequest,
  type ProxyResponse,
  type RevealTarget,
  type UploadItem,
  type LanguageState,
  type MotionPreference,
  type TabCommand,
  type WindowState,
  type ShellChoice,
  type ThemeSource,
} from '../shared/bridge.js';
import type { DraftState } from '../shared/draft-browser.js';
import type { PersistedTabs } from '../shared/tabs.js';

/*
 * One ipcRenderer listener per channel, fanned out here (QC-161 M6): every
 * open editor, page and panel subscribes to change events, which in shell v2
 * passed Node's 11-listener warning although each one unsubscribes.
 */
const subscribers = new Map<string, Set<(payload: unknown) => void>>();
const relays = new Map<string, (event: IpcRendererEvent, payload: unknown) => void>();

function listen(channel: string, listener: (payload: unknown) => void): () => void {
  let set = subscribers.get(channel);
  if (set === undefined) {
    const mine = new Set<(payload: unknown) => void>();
    set = mine;
    subscribers.set(channel, mine);
    const relay = (_event: IpcRendererEvent, payload: unknown): void => {
      for (const l of [...mine]) l(payload);
    };
    relays.set(channel, relay);
    ipcRenderer.on(channel, relay);
  }
  // Each subscription is its own entry, even for the same function.
  const entry = (payload: unknown): void => {
    listener(payload);
  };
  set.add(entry);
  return () => {
    const current = subscribers.get(channel);
    if (current === undefined) return;
    current.delete(entry);
    if (current.size > 0) return;
    subscribers.delete(channel);
    const relay = relays.get(channel);
    relays.delete(channel);
    if (relay !== undefined) ipcRenderer.removeListener(channel, relay);
  };
}

const bridge: CreatorHubBridge = {
  draftBrowser: (command) => ipcRenderer.invoke(IPC.draftBrowser, command) as Promise<DraftState>,
  onDraftSidebarToggle: (listener) => listen(IPC.draftSidebarToggle, listener),
  onDraftBrowser: (listener) =>
    listen(IPC.draftBrowserState, (state) => {
      listener(state as DraftState);
    }),
  getConnection: () => ipcRenderer.invoke(IPC.getConnection) as Promise<ConnectionInfo>,
  request: (req: ProxyRequest) => ipcRenderer.invoke(IPC.request, req) as Promise<ProxyResponse>,
  appInfo: () => ipcRenderer.invoke(IPC.appInfo) as Promise<AppInfo>,
  motionMode: () => ipcRenderer.invoke(IPC.motionMode) as Promise<MotionPreference>,
  onMotionMode: (listener) =>
    listen(IPC.motionModeChanged, (p) => {
      listener(p as MotionPreference);
    }),

  onEvent: (listener) =>
    listen(IPC.event, (p) => {
      listener(p as ChangeEvent);
    }),
  onAgentActivity: (listener) =>
    listen(IPC.agentActivity, (p) => {
      listener(p as AgentActivityEvent);
    }),
  onConversationStream: (listener) =>
    listen(IPC.conversationStream, (p) => {
      listener(p as ConversationStreamEvent);
    }),
  onBotStream: (listener) =>
    listen(IPC.botStream, (p) => {
      listener(p as BotStreamEvent);
    }),
  onEventStatus: (listener) =>
    listen(IPC.eventStatus, (p) => {
      listener(p as EventStreamStatus);
    }),
  eventStatus: () => ipcRenderer.invoke(IPC.getEventStatus) as Promise<EventStreamStatus>,

  pickAndUpload: () => ipcRenderer.invoke(IPC.pickAndUpload) as Promise<number>,
  // Only real File objects from a drop or file input have a path; the renderer cannot invent one.
  uploadFiles: (files) => {
    const paths = files.map((file) => webUtils.getPathForFile(file)).filter((p) => p !== '');
    return ipcRenderer.invoke(IPC.uploadPaths, paths) as Promise<number>;
  },
  insertFiles: (files) => {
    const paths = files.map((file) => webUtils.getPathForFile(file)).filter((p) => p !== '');
    return ipcRenderer.invoke(IPC.insertPaths, paths) as Promise<string[]>;
  },
  insertBytes: (name, data) => ipcRenderer.invoke(IPC.insertBytes, name, data) as Promise<string>,
  putCardFrame: (workId, data, frame) =>
    ipcRenderer.invoke(IPC.putCardFrame, workId, data, frame) as Promise<{
      ok: boolean;
      status: number;
      code: string | null;
    }>,
  uploads: () => ipcRenderer.invoke(IPC.uploads) as Promise<UploadItem[]>,
  onUploads: (listener) =>
    listen(IPC.uploadsChanged, (p) => {
      listener(p as UploadItem[]);
    }),
  cancelUpload: (id) => ipcRenderer.invoke(IPC.cancelUpload, id) as Promise<void>,
  retryUpload: (id) => ipcRenderer.invoke(IPC.retryUpload, id) as Promise<void>,
  dismissUpload: (id) => ipcRenderer.invoke(IPC.dismissUpload, id) as Promise<void>,

  pickFolder: () => ipcRenderer.invoke(IPC.pickFolder) as Promise<string | null>,
  reveal: (target: RevealTarget) => ipcRenderer.invoke(IPC.reveal, target) as Promise<boolean>,
  copyText: (text) => ipcRenderer.invoke(IPC.copyText, text) as Promise<void>,
  wechatCopy: (content) => ipcRenderer.invoke(IPC.wechatCopy, content) as Promise<void>,
  wechatCopyImage: (picture) => ipcRenderer.invoke(IPC.wechatCopyImage, picture) as Promise<void>,
  copyImage: (picture) =>
    ipcRenderer.invoke(IPC.copyImage, picture) as ReturnType<CreatorHubBridge['copyImage']>,
  wechatExportImages: (items) =>
    ipcRenderer.invoke(IPC.wechatExportImages, items) as Promise<{
      folder: string;
      written: number;
    } | null>,
  wechatPictureDataUrl: (picture) =>
    ipcRenderer.invoke(IPC.wechatPictureDataUrl, picture) as Promise<string>,
  wechatSaveHtml: (title, html) =>
    ipcRenderer.invoke(IPC.wechatSaveHtml, title, html) as Promise<string | null>,
  assetText: (assetId) => ipcRenderer.invoke(IPC.assetText, assetId) as Promise<AssetText | null>,
  getTheme: () => ipcRenderer.invoke(IPC.getTheme) as Promise<ThemeSource>,
  getShell: () => ipcRenderer.invoke(IPC.getShell) as Promise<ShellChoice>,
  setShell: (shell) => ipcRenderer.invoke(IPC.setShell, shell) as Promise<void>,
  setTheme: (theme) => ipcRenderer.invoke(IPC.setTheme, theme) as Promise<void>,
  getLanguage: () => ipcRenderer.invoke(IPC.getLanguage) as Promise<LanguageState>,
  setLanguage: (preference) =>
    ipcRenderer.invoke(IPC.setLanguage, preference) as Promise<LanguageState>,
  onLanguage: (listener) =>
    listen(IPC.languageChanged, (p) => {
      listener(p as LanguageState);
    }),
  getTabs: () => ipcRenderer.invoke(IPC.getTabs) as Promise<PersistedTabs | null>,
  setTabs: (tabs) => ipcRenderer.invoke(IPC.setTabs, tabs) as Promise<void>,
  onTabCommand: (listener) =>
    listen(IPC.tabCommand, (p) => {
      listener(p as TabCommand);
    }),
  getWindowState: () => ipcRenderer.invoke(IPC.getWindowState) as Promise<WindowState>,
  onWindowState: (listener) =>
    listen(IPC.windowState, (p) => {
      listener(p as WindowState);
    }),
  setNavState: (state) => {
    ipcRenderer.send(IPC.navState, state);
  },
  toggleFullScreen: () => {
    ipcRenderer.send(IPC.toggleFullScreen);
  },
};

contextBridge.exposeInMainWorld('creatorhub', bridge);
