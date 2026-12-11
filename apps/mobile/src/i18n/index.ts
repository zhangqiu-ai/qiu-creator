import type { LanguagePreference, Locale, MessageKey, MessageParams } from '@qiu-creator/i18n';
import { useSyncExternalStore } from 'react';
import { loadStoredLanguagePreference, saveStoredLanguagePreference } from '../lib/storage.ts';

declare const require: ((id: string) => unknown) | undefined;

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

interface NodePathBuiltin {
  join?: (...paths: string[]) => string;
}

interface NodeUrlBuiltin {
  fileURLToPath?: (url: string) => string;
}

let nodeTsHookRegistered = false;

function isI18nRuntimeModule(candidate: unknown): candidate is I18nRuntimeModule {
  if (candidate === null || typeof candidate !== 'object') return false;
  const mod = candidate as Partial<I18nRuntimeModule>;
  return (
    typeof mod.translate === 'function' &&
    typeof mod.formatWhen === 'function' &&
    typeof mod.formatRelative === 'function' &&
    typeof mod.formatBytes === 'function' &&
    typeof mod.formatNumber === 'function' &&
    typeof mod.formatShortDate === 'function' &&
    typeof mod.formatDateTime === 'function'
  );
}

function tryLoadI18nSynchronouslyInNode(): I18nRuntimeModule | null {
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') {
    return null;
  }
  try {
    const nodeMod = process.getBuiltinModule('node:module') as NodeModuleBuiltin | undefined;
    const nodeFs = process.getBuiltinModule('node:fs') as NodeFsBuiltin | undefined;
    const nodePath = process.getBuiltinModule('node:path') as NodePathBuiltin | undefined;
    const nodeUrl = process.getBuiltinModule('node:url') as NodeUrlBuiltin | undefined;
    if (
      nodeMod === undefined ||
      typeof nodeMod.createRequire !== 'function' ||
      nodeFs === undefined ||
      typeof nodeFs.existsSync !== 'function' ||
      nodePath === undefined ||
      typeof nodePath.join !== 'function' ||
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
    const cwd = typeof process.cwd === 'function' ? process.cwd() : '.';
    const workspaceMobilePkg = nodePath.join(cwd, 'apps', 'mobile', 'package.json');
    const directPkg = nodePath.join(cwd, 'package.json');
    const anchor = nodeFs.existsSync(workspaceMobilePkg) ? workspaceMobilePkg : directPkg;
    const req = nodeMod.createRequire(anchor);
    const loaded = req('@qiu-creator/i18n');
    return isI18nRuntimeModule(loaded) ? loaded : null;
  } catch {
    return null;
  }
}

function loadI18nRuntimeSynchronously(): I18nRuntimeModule | null {
  const nodeLoaded = tryLoadI18nSynchronouslyInNode();
  if (nodeLoaded !== null) {
    return nodeLoaded;
  }
  if (typeof require === 'function') {
    try {
      const metroLoaded = require('@qiu-creator/i18n');
      if (isI18nRuntimeModule(metroLoaded)) {
        return {
          translate: metroLoaded.translate,
          formatWhen: metroLoaded.formatWhen,
          formatRelative: metroLoaded.formatRelative,
          formatBytes: metroLoaded.formatBytes,
          formatNumber: metroLoaded.formatNumber,
          formatShortDate: metroLoaded.formatShortDate,
          formatDateTime: metroLoaded.formatDateTime,
        };
      }
    } catch {
      // Keep bootstrap fallback active if module resolution fails.
    }
  }
  return null;
}

const i18nRuntime: I18nRuntimeModule | null = loadI18nRuntimeSynchronously();

interface ExpoLocaleEntry {
  languageTag?: string;
  languageCode?: string | null;
  languageScriptCode?: string | null;
  regionCode?: string | null;
}

interface ExpoLocalizationNativeModule {
  getLocales?: () => ExpoLocaleEntry[];
}

interface GlobalWithExpoRegistry {
  expo?: {
    modules?: {
      ExpoLocalization?: ExpoLocalizationNativeModule;
    };
  };
}

interface ExpoCoreModule {
  requireOptionalNativeModule?: (name: string) => ExpoLocalizationNativeModule | null;
}

const NODE_FALLBACK_SYSTEM_TAGS: readonly string[] = ['zh-Hant'];
let customSystemTagsForTesting: readonly string[] | null = null;
let cachedExpoGetLocales: (() => ExpoLocaleEntry[]) | null | undefined;

function resolveExpoGetLocales(): (() => ExpoLocaleEntry[]) | null {
  if (cachedExpoGetLocales !== undefined) {
    return cachedExpoGetLocales;
  }
  try {
    const jsiMod = (globalThis as GlobalWithExpoRegistry).expo?.modules?.ExpoLocalization;
    if (jsiMod !== undefined && typeof jsiMod.getLocales === 'function') {
      const fn = jsiMod.getLocales.bind(jsiMod);
      cachedExpoGetLocales = fn;
      return fn;
    }
  } catch {
    // Ignore JSI registry lookup failure and try optional Expo bridge next.
  }
  if (typeof require === 'function') {
    try {
      const expoCore = require('expo') as ExpoCoreModule | null;
      if (expoCore !== null && typeof expoCore.requireOptionalNativeModule === 'function') {
        const optMod = expoCore.requireOptionalNativeModule('ExpoLocalization');
        if (optMod !== null && typeof optMod.getLocales === 'function') {
          const fn = optMod.getLocales.bind(optMod);
          cachedExpoGetLocales = fn;
          return fn;
        }
      }
    } catch {
      // Running without Expo native bridge; fall back to ['zh-Hant'].
    }
  }
  cachedExpoGetLocales = null;
  return null;
}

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
  const getLocales = resolveExpoGetLocales();
  if (getLocales !== null) {
    try {
      const entries = getLocales();
      if (Array.isArray(entries) && entries.length > 0) {
        const tags: string[] = [];
        for (const entry of entries) {
          const tag = buildTagFromEntry(entry);
          if (tag !== null) tags.push(tag);
        }
        if (tags.length > 0) return tags;
      }
    } catch {
      // Native bridge threw; fall back safely to ['zh-Hant'].
    }
  }
  return NODE_FALLBACK_SYSTEM_TAGS;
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

/** System locale resolved from optional `ExpoLocalization` (`getLocales()`), falling back to `'zh-Hant'`. */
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
  const stored = await loadStoredLanguagePreference();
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

/** React hook returning the active `Locale`; re-renders whenever language changes. */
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
  'common.retry': { 'zh-Hant': '重試', 'zh-Hans': '重试', en: 'Retry' },
  'common.unknownError': {
    'zh-Hant': '發生錯誤，請稍後再試',
    'zh-Hans': '出错了，请稍后再试',
    en: 'Something went wrong. Try again later.',
  },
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

const EN_SHORT_MONTHS: readonly string[] = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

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
  if (!Number.isFinite(value)) return String(value);
  const maxFrac = Math.max(0, Math.min(20, options?.maximumFractionDigits ?? 3));
  const fixed = Math.abs(value).toFixed(maxFrac);
  const [rawInt = '0', rawFrac = ''] = fixed.split('.');
  const frac = rawFrac.replace(/0+$/, '');
  const intPart = rawInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const signedInt = value < 0 ? `-${intPart}` : intPart;
  return frac.length > 0 ? `${signedInt}.${frac}` : signedInt;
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
  if (Number.isNaN(d.getTime())) return '';
  const m = d.getMonth();
  const day = d.getDate();
  return activeLocale === 'en'
    ? `${EN_SHORT_MONTHS[m] ?? String(m + 1)} ${String(day)}`
    : `${String(m + 1)}/${String(day)}`;
}

export function formatDateTime(d: Date): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatDateTime(activeLocale, d);
  }
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = d.getMonth();
  const day = d.getDate();
  const h = d.getHours();
  const min = pad2(d.getMinutes());
  if (activeLocale === 'en') {
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${EN_SHORT_MONTHS[m] ?? String(m + 1)} ${String(day)}, ${String(y)}, ${String(h12)}:${min} ${period}`;
  }
  return `${String(y)}/${pad2(m + 1)}/${pad2(day)} ${pad2(h)}:${min}`;
}

export function formatWhen(iso: string, now: Date = new Date()): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatWhen(activeLocale, iso, now);
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatShortDate(d);
}

export function formatRelative(seconds: number): string {
  if (i18nRuntime !== null) {
    return i18nRuntime.formatRelative(activeLocale, seconds);
  }
  const abs = Math.abs(Math.round(seconds));
  if (abs < 45 && seconds <= 0) {
    return activeLocale === 'en' ? 'Just now' : activeLocale === 'zh-Hans' ? '刚刚' : '剛剛';
  }
  if (abs < 3600) {
    const mins = Math.max(1, Math.round(abs / 60));
    return activeLocale === 'en'
      ? `${String(mins)}m ago`
      : activeLocale === 'zh-Hans'
        ? `${String(mins)} 分钟前`
        : `${String(mins)} 分鐘前`;
  }
  if (abs < 86_400) {
    const hrs = Math.max(1, Math.round(abs / 3600));
    return activeLocale === 'en'
      ? `${String(hrs)}h ago`
      : activeLocale === 'zh-Hans'
        ? `${String(hrs)} 小时前`
        : `${String(hrs)} 小時前`;
  }
  const days = Math.max(1, Math.round(abs / 86_400));
  if (days === 1 && seconds < 0) {
    return activeLocale === 'en' ? 'Yesterday' : '昨天';
  }
  return activeLocale === 'en' ? `${String(days)}d ago` : `${String(days)} 天前`;
}
