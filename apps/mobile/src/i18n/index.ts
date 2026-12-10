import type { LanguagePreference, Locale, MessageKey, MessageParams } from '@qiu-creator/i18n';
import { useSyncExternalStore } from 'react';
import { loadStoredLanguagePreference, saveStoredLanguagePreference } from '../lib/storage.ts';

export type { LanguagePreference, Locale, MessageKey, MessageParams };

export const LOCALES: readonly Locale[] = ['zh-Hans', 'zh-Hant', 'en'];
export const LANGUAGE_PREFERENCES: readonly LanguagePreference[] = ['system', ...LOCALES];
export const SOURCE_LOCALE: Locale = 'zh-Hant';

export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  en: 'English',
};

export const LOCALE_SAMPLES: Readonly<Record<Locale, string>> = {
  'zh-Hans': '简',
  'zh-Hant': '繁',
  en: 'Aa',
};

export function isLocale(value: unknown): value is Locale {
  return value === 'zh-Hans' || value === 'zh-Hant' || value === 'en';
}

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === 'system' || isLocale(value);
}

export function intlLocale(target: Locale): string {
  switch (target) {
    case 'zh-Hans':
      return 'zh-CN';
    case 'zh-Hant':
      return 'zh-TW';
    case 'en':
      return 'en-US';
  }
}

export function localeForTag(tag: string): Locale | null {
  const parts = tag.replace(/_/g, '-').toLowerCase().split('-');
  const [lang, ...rest] = parts;
  if (lang === 'en') return 'en';
  if (lang !== 'zh') return null;
  if (rest.includes('hant')) return 'zh-Hant';
  if (rest.includes('hans')) return 'zh-Hans';
  if (rest.some((p) => p === 'tw' || p === 'hk' || p === 'mo')) return 'zh-Hant';
  return 'zh-Hans';
}

export function resolveSystemLocale(preferred: readonly string[]): Locale {
  const first = preferred[0];
  if (first === undefined) return 'en';
  return localeForTag(first) ?? 'en';
}

export function resolveLocale(pref: LanguagePreference, preferred: readonly string[]): Locale {
  return pref === 'system' ? resolveSystemLocale(preferred) : pref;
}

interface I18nRuntimeModule {
  translate: (locale: Locale, key: MessageKey, params?: MessageParams) => string;
  formatWhen: (locale: Locale, iso: string, now?: Date) => string;
  formatRelative: (locale: Locale, seconds: number) => string;
  formatBytes: (locale: Locale, bytes: number) => string;
  formatNumber: (locale: Locale, value: number, options?: Intl.NumberFormatOptions) => string;
  formatShortDate: (locale: Locale, d: Date) => string;
  formatDateTime: (locale: Locale, d: Date) => string;
}

interface NodeResolveContext {
  parentURL?: string;
}

type NodeNextResolve = (
  specifier: string,
  context: NodeResolveContext,
) => { url: string; shortCircuit?: boolean };

interface NodeModuleBuiltin {
  registerHooks?: (hooks: {
    resolve?: (
      specifier: string,
      context: NodeResolveContext,
      nextResolve: NodeNextResolve,
    ) => { url: string; shortCircuit?: boolean };
  }) => void;
  createRequire?: (filename: string) => (id: string) => unknown;
}

interface NodeFsBuiltin {
  existsSync?: (path: string) => boolean;
}

interface NodeUrlBuiltin {
  fileURLToPath?: (url: string) => string;
}

let nodeTsHookRegistered = false;

function tryLoadI18nSynchronouslyInNode(): I18nRuntimeModule | null {
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') {
    return null;
  }
  try {
    const nodeMod = process.getBuiltinModule('node:module') as NodeModuleBuiltin | undefined;
    const nodeFs = process.getBuiltinModule('node:fs') as NodeFsBuiltin | undefined;
    const nodeUrl = process.getBuiltinModule('node:url') as NodeUrlBuiltin | undefined;
    if (
      nodeMod === undefined ||
      typeof nodeMod.createRequire !== 'function' ||
      nodeFs === undefined ||
      typeof nodeFs.existsSync !== 'function' ||
      nodeUrl === undefined ||
      typeof nodeUrl.fileURLToPath !== 'function'
    ) {
      return null;
    }
    if (!nodeTsHookRegistered && typeof nodeMod.registerHooks === 'function') {
      nodeTsHookRegistered = true;
      const existsSync = nodeFs.existsSync;
      const fileURLToPath = nodeUrl.fileURLToPath;
      nodeMod.registerHooks({
        resolve(specifier, context, nextResolve) {
          try {
            return nextResolve(specifier, context);
          } catch (err) {
            if (
              specifier.endsWith('.js') &&
              (specifier.startsWith('./') || specifier.startsWith('../')) &&
              context.parentURL !== undefined
            ) {
              const tsUrl = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
              if (existsSync(fileURLToPath(tsUrl.href))) {
                return nextResolve(tsUrl.href, context);
              }
            }
            throw err;
          }
        },
      });
    }
    const req = nodeMod.createRequire(import.meta.url);
    return req('@qiu-creator/i18n') as I18nRuntimeModule;
  } catch {
    return null;
  }
}

let i18nRuntime: I18nRuntimeModule | null = tryLoadI18nSynchronouslyInNode();
let i18nLoadPromise: Promise<I18nRuntimeModule | null> | null = null;

function ensureI18nRuntimeLoaded(): Promise<I18nRuntimeModule | null> {
  if (i18nRuntime !== null) {
    return Promise.resolve(i18nRuntime);
  }
  if (i18nLoadPromise !== null) {
    return i18nLoadPromise;
  }
  i18nLoadPromise = import('@qiu-creator/i18n')
    .then((mod) => {
      const resolved: I18nRuntimeModule = {
        translate: mod.translate,
        formatWhen: mod.formatWhen,
        formatRelative: mod.formatRelative,
        formatBytes: mod.formatBytes,
        formatNumber: mod.formatNumber,
        formatShortDate: mod.formatShortDate,
        formatDateTime: mod.formatDateTime,
      };
      i18nRuntime = resolved;
      notifyListeners();
      return resolved;
    })
    .catch(() => null);
  return i18nLoadPromise;
}

interface ExpoLocaleEntry {
  languageTag?: string;
  languageCode?: string | null;
  languageScriptCode?: string | null;
  regionCode?: string | null;
}

interface ExpoLocalizationModule {
  getLocales?: () => ExpoLocaleEntry[];
}

const NODE_FALLBACK_SYSTEM_TAGS: readonly string[] = ['zh-Hant'];
let customSystemTagsForTesting: readonly string[] | null = null;
let expoGetLocales: (() => ExpoLocaleEntry[]) | null = null;
let expoLoadPromise: Promise<void> | null = null;

function buildTagFromEntry(entry: ExpoLocaleEntry): string | null {
  if (typeof entry.languageTag === 'string' && entry.languageTag.trim() !== '') {
    return entry.languageTag.trim();
  }
  if (typeof entry.languageCode === 'string' && entry.languageCode.trim() !== '') {
    const parts = [entry.languageCode.trim()];
    if (typeof entry.languageScriptCode === 'string' && entry.languageScriptCode.trim() !== '') {
      parts.push(entry.languageScriptCode.trim());
    }
    if (typeof entry.regionCode === 'string' && entry.regionCode.trim() !== '') {
      parts.push(entry.regionCode.trim());
    }
    return parts.join('-');
  }
  return null;
}

function readSystemLocaleTags(): readonly string[] {
  if (customSystemTagsForTesting !== null) {
    return customSystemTagsForTesting;
  }
  if (expoGetLocales !== null) {
    try {
      const entries = expoGetLocales();
      if (Array.isArray(entries) && entries.length > 0) {
        const tags: string[] = [];
        for (const entry of entries) {
          const tag = buildTagFromEntry(entry);
          if (tag !== null) tags.push(tag);
        }
        if (tags.length > 0) return tags;
      }
    } catch {
      // Native bridge unavailable; fall back to ['zh-Hant']
    }
  }
  return NODE_FALLBACK_SYSTEM_TAGS;
}

function ensureExpoLocalizationLoaded(): Promise<void> {
  if (expoLoadPromise !== null) return expoLoadPromise;
  expoLoadPromise = import('expo-localization')
    .then((mod) => {
      const candidate = mod as ExpoLocalizationModule;
      if (typeof candidate.getLocales === 'function') {
        expoGetLocales = candidate.getLocales;
        recomputeActiveLocale();
      }
    })
    .catch(() => {
      // Running in Node unit tests without native Expo bridge; keep ['zh-Hant'] fallback.
    });
  return expoLoadPromise;
}

let currentPreference: LanguagePreference = 'system';
let activeLocale: Locale = resolveLocale(currentPreference, readSystemLocaleTags());
let storeRevision = 0;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  storeRevision += 1;
  for (const listener of listeners) {
    listener();
  }
}

/** Monotonic primitive revision counter for `useSyncExternalStore` snapshot stability. */
export function getStoreRevision(): number {
  return storeRevision;
}

function recomputeActiveLocale(): boolean {
  const nextLocale = resolveLocale(currentPreference, readSystemLocaleTags());
  if (nextLocale !== activeLocale) {
    activeLocale = nextLocale;
    notifyListeners();
    return true;
  }
  return false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Kick off runtime loading eagerly on module evaluation.
void ensureI18nRuntimeLoaded();
void ensureExpoLocalizationLoaded();

/** Override device locale tags in Node unit tests; pass `null` to restore default fallback. */
export function setSystemLocaleTagsForTesting(tags: readonly string[] | null): void {
  customSystemTagsForTesting = tags;
  recomputeActiveLocale();
}

/** Currently active resolved UI locale (`'zh-Hans' | 'zh-Hant' | 'en'`). */
export function getLocale(): Locale {
  return activeLocale;
}

/** User's selected language preference (`'system' | 'zh-Hans' | 'zh-Hant' | 'en'`). */
export function getLanguagePreference(): LanguagePreference {
  return currentPreference;
}

/** System locale resolved from `expo-localization` (`getLocales()`), falling back to `'zh-Hant'` in Node tests. */
export function getSystemLocale(): Locale {
  return resolveSystemLocale(readSystemLocaleTags());
}

/** Update language preference in memory immediately and persist via `saveStoredLanguagePreference`. */
export async function setLanguagePreference(pref: LanguagePreference): Promise<void> {
  const safePref: LanguagePreference = isLanguagePreference(pref) ? pref : 'system';
  const prefChanged = safePref !== currentPreference;
  currentPreference = safePref;
  const nextLocale = resolveLocale(currentPreference, readSystemLocaleTags());
  const localeChanged = nextLocale !== activeLocale;
  activeLocale = nextLocale;
  if (prefChanged || localeChanged) {
    notifyListeners();
  }
  await saveStoredLanguagePreference(safePref);
}

/** Hydrate language preference from storage and native system locale on app startup. */
export async function hydrateLanguagePreference(): Promise<Locale> {
  const [, , stored] = await Promise.all([
    ensureI18nRuntimeLoaded(),
    ensureExpoLocalizationLoaded(),
    loadStoredLanguagePreference(),
  ]);
  const prefChanged = stored !== currentPreference;
  currentPreference = stored;
  const nextLocale = resolveLocale(currentPreference, readSystemLocaleTags());
  const localeChanged = nextLocale !== activeLocale;
  activeLocale = nextLocale;
  if (prefChanged || localeChanged) {
    notifyListeners();
  }
  return activeLocale;
}

/** React hook returning the active `Locale`; re-renders whenever language or i18n runtime changes. */
export function useLocale(): Locale {
  useSyncExternalStore(subscribe, getStoreRevision, getStoreRevision);
  return activeLocale;
}

/** React hook returning the current `LanguagePreference` (`'system' | Locale`). */
export function useLanguagePreference(): LanguagePreference {
  return useSyncExternalStore(subscribe, getLanguagePreference, getLanguagePreference);
}

const T0_BOOTSTRAP_FALLBACK: Readonly<
  Partial<Record<MessageKey, Readonly<Record<Locale, string>>>>
> = {
  'mobile.statusAll': { 'zh-Hant': '全部狀態', 'zh-Hans': '全部状态', en: 'All Statuses' },
  'mobile.statusDrafting': { 'zh-Hant': '創作中', 'zh-Hans': '创作中', en: 'Drafting' },
  'mobile.statusInReview': { 'zh-Hant': '待審核', 'zh-Hans': '待审核', en: 'In Review' },
  'mobile.statusReady': { 'zh-Hant': '待發布', 'zh-Hans': '待发布', en: 'Ready' },
  'mobile.statusPublished': { 'zh-Hant': '已發布', 'zh-Hans': '已发布', en: 'Published' },
  'mobile.typeArticle': { 'zh-Hant': '長文', 'zh-Hans': '长文', en: 'Article' },
  'mobile.typeImage': { 'zh-Hant': '圖文', 'zh-Hans': '图文', en: 'Image Post' },
  'mobile.typeVideo': { 'zh-Hant': '視頻腳本', 'zh-Hans': '视频脚本', en: 'Video Script' },
  'mobile.typeMixed': { 'zh-Hant': '混合', 'zh-Hans': '混合', en: 'Mixed' },
  'mobile.platformXiaohongshu': {
    'zh-Hant': '小紅書',
    'zh-Hans': '小红书',
    en: 'Xiaohongshu',
  },
  'mobile.platformWechatMp': {
    'zh-Hant': '微信公眾號',
    'zh-Hans': '微信公众号',
    en: 'WeChat Official Account',
  },
  'mobile.platformWechatMpShort': {
    'zh-Hant': '公眾號',
    'zh-Hans': '公众号',
    en: 'WeChat MP',
  },
  'mobile.platformDouyin': { 'zh-Hant': '抖音', 'zh-Hans': '抖音', en: 'Douyin' },
  'mobile.platformWechatChannels': {
    'zh-Hant': '微信視頻號',
    'zh-Hans': '微信视频号',
    en: 'WeChat Channels',
  },
  'mobile.platformWechatChannelsShort': {
    'zh-Hant': '視頻號',
    'zh-Hans': '视频号',
    en: 'Channels',
  },
};

/** Translate `key` into a specific `locale`, filling `{name}` placeholders. */
export function translate(target: Locale, key: MessageKey, params?: MessageParams): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.translate(target, key, params);
  }
  return T0_BOOTSTRAP_FALLBACK[key]?.[target] ?? key;
}

/** Translate `key` into the active mobile UI locale. */
export function t(key: MessageKey, params?: MessageParams): string {
  return translate(activeLocale, key, params);
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatNumber(activeLocale, value, options);
  }
  return new Intl.NumberFormat(intlLocale(activeLocale), options).format(value);
}

export function formatBytes(bytes: number): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatBytes(activeLocale, bytes);
  }
  if (bytes < 1000) return `${String(bytes)} B`;
  const kb = bytes / 1000;
  if (kb < 1000) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1000).toFixed(1)} MB`;
}

export function formatShortDate(d: Date): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatShortDate(activeLocale, d);
  }
  return new Intl.DateTimeFormat(intlLocale(activeLocale), {
    month: activeLocale === 'en' ? 'short' : 'numeric',
    day: 'numeric',
  }).format(d);
}

export function formatDateTime(d: Date): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatDateTime(activeLocale, d);
  }
  return new Intl.DateTimeFormat(intlLocale(activeLocale), {
    year: 'numeric',
    month: activeLocale === 'en' ? 'short' : '2-digit',
    day: activeLocale === 'en' ? 'numeric' : '2-digit',
    hour: activeLocale === 'en' ? 'numeric' : '2-digit',
    minute: '2-digit',
    hour12: activeLocale === 'en' ? undefined : false,
  }).format(d);
}

export function formatWhen(iso: string, now: Date = new Date()): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatWhen(activeLocale, iso, now);
  }
  return formatShortDate(new Date(iso));
}

export function formatRelative(seconds: number): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatRelative(activeLocale, seconds);
  }
  const rtf = new Intl.RelativeTimeFormat(intlLocale(activeLocale), { numeric: 'auto' });
  const abs = Math.abs(seconds);
  if (abs < 60) return rtf.format(Math.round(seconds), 'second');
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), 'hour');
  return rtf.format(Math.round(seconds / 86_400), 'day');
}
