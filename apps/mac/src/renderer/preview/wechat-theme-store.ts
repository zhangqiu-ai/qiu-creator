/**
 * What the 公眾號 copy remembers in this browser profile (QC-136): whether the
 * first-use note was seen, and the 方案 B experiment switch. The theme itself
 * is the service's (`layout_theme` on the 公眾號 version, the last pick as the
 * default for new works).
 */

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
