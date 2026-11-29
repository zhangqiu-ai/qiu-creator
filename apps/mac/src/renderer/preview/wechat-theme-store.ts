import {
  DEFAULT_WECHAT_THEME,
  isWechatThemeId,
  type WechatThemeId,
} from '@qiu-creator/platform-preview/wechat';

/**
 * Which 公眾號 theme a work uses (QC-136): each work keeps its own; a work with
 * none takes the one picked last. Until the service stores it on the 公眾號
 * version (`layout_theme`), the choice lives in this browser profile; the
 * service then becomes the source and this only remembers the last pick.
 */

const LAST = 'qc.wechatTheme.last';
const workKey = (workId: string) => `qc.wechatTheme.work.${workId}`;
const INTRO = 'qc.wechatCopy.introSeen';
const EMBED = 'qc.wechatCopy.embedImages';

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function store(): KeyValue | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function read(kv: KeyValue | null, key: string): string | null {
  try {
    return kv?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(kv: KeyValue | null, key: string, value: string): void {
  try {
    kv?.setItem(key, value);
  } catch {
    // Private storage off: the choice holds until the App closes.
  }
}

/** The theme the service says a work uses, when it knows (null until it stores one). */
export function themeFor(
  workId: string,
  fromService: unknown,
  kv: KeyValue | null = store(),
): WechatThemeId {
  if (isWechatThemeId(fromService)) return fromService;
  const own = read(kv, workKey(workId));
  if (isWechatThemeId(own)) return own;
  const last = read(kv, LAST);
  return isWechatThemeId(last) ? last : DEFAULT_WECHAT_THEME;
}

/** Remember a pick for this work and as the one new works start with. */
export function rememberTheme(
  workId: string,
  theme: WechatThemeId,
  kv: KeyValue | null = store(),
): void {
  write(kv, workKey(workId), theme);
  write(kv, LAST, theme);
}

export function introSeen(kv: KeyValue | null = store()): boolean {
  return read(kv, INTRO) === '1';
}

export function setIntroSeen(kv: KeyValue | null = store()): void {
  write(kv, INTRO, '1');
}

/** 方案 B, the experiment (off unless turned on): pictures inside the clipboard HTML. */
export function embedImages(kv: KeyValue | null = store()): boolean {
  return read(kv, EMBED) === '1';
}

export function setEmbedImages(on: boolean, kv: KeyValue | null = store()): void {
  write(kv, EMBED, on ? '1' : '0');
}
