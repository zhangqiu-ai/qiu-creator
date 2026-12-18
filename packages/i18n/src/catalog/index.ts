import type { CatalogArea } from '../define.js';
import { agents } from './agents.js';
import { ai } from './ai.js';
import { aiServices } from './aiServices.js';
import { assets } from './assets.js';
import { bot } from './bot.js';
import { botReply } from './bot-reply.js';
import { common } from './common.js';
import { create } from './create.js';
import { draftBrowser } from './draftBrowser.js';
import { draft } from './draft.js';
import { editor } from './editor.js';
import { editorSide } from './editorSide.js';
import { errors } from './errors.js';
import { format } from './format.js';
import { groups } from './groups.js';
import { imagePost } from './imagePost.js';
import { library } from './library.js';
import { live } from './live.js';
import { main } from './main.js';
import { memory } from './memory.js';
import { mobile } from './mobile.js';
import { mobilePairing } from './mobilePairing.js';
import { modelPicker } from './modelPicker.js';
import { phone } from './phone.js';
import { previewPanel } from './previewPanel.js';
import { projects } from './projects.js';
import { prompts } from './prompts.js';
import { publish } from './publish.js';
import { remoteAccess } from './remoteAccess.js';
import { serviceSettings } from './serviceSettings.js';
import { settings } from './settings.js';
import { settingsPages } from './settingsPages.js';
import { shell } from './shell.js';
import { shellV2 } from './shellV2.js';
import { fill } from './fill.js';
import { workV2 } from './workV2.js';
import { tabs } from './tabs.js';
import { ui } from './ui.js';
import { videoWork } from './videoWork.js';
import { wechatLayout } from './wechatLayout.js';
import { workActions } from './workActions.js';
import { yejian } from './yejian.js';

/**
 * All messages by area. Each area is its own file so pages can be translated
 * independently; keys are `area.key` (e.g. `common.cancel`).
 */
export const catalog = {
  common,
  create,
  errors,
  shell,
  settings,
  main,
  memory,
  mobile,
  format,
  assets,
  ai,
  bot,
  botReply,
  serviceSettings,
  editor,
  library,
  tabs,
  imagePost,
  videoWork,
  workActions,
  modelPicker,
  mobilePairing,
  remoteAccess,
  aiServices,
  settingsPages,
  projects,
  groups,
  prompts,
  phone,
  previewPanel,
  editorSide,
  agents,
  live,
  wechatLayout,
  draft,
  draftBrowser,
  publish,
  ui,
  shellV2,
  fill,
  workV2,
  yejian,
} as const;

type Areas = typeof catalog;
type AreaKey<A> = A extends CatalogArea<infer K> ? K : never;

/** Every message key, e.g. `'common.cancel' | 'shell.library' | …`. */
export type MessageKey = {
  [A in keyof Areas]: `${A}.${AreaKey<Areas[A]>}`;
}[keyof Areas];
