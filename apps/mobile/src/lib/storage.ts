import type { LanguagePreference } from '@qiu-creator/i18n';
import {
  DEFAULT_FALLBACK_URL,
  isLanUrl,
  isLoopbackUrl,
  migrateLegacyConnection,
  normalizeOptionalServerUrl,
  type ConnectionMode,
} from './endpointRouter.ts';

export const DEFAULT_SERVER_URL = DEFAULT_FALLBACK_URL;

const KEY_SERVER_URL = 'qc.mobile.server_url';
const KEY_LAN_URL = 'qc.mobile.lan_url';
const KEY_REMOTE_URL = 'qc.mobile.remote_url';
const KEY_CONNECTION_MODE = 'qc.mobile.connection_mode';
const KEY_TOKEN = 'qc.mobile.token';
const KEY_RELAY = 'qc.mobile.relay';
const KEY_THEME = 'qc.mobile.theme_pref';
export const KEY_LANGUAGE = 'qc.mobile.language_pref';

export type ThemePreference = 'system' | 'light' | 'dark';
export type { ConnectionMode, LanguagePreference };

interface SecureStoreLike {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}

const memoryFallback = new Map<string, string>();
let cachedSecureStore: SecureStoreLike | null | undefined;

async function resolveSecureStore(): Promise<SecureStoreLike | null> {
  if (cachedSecureStore !== undefined) {
    return cachedSecureStore;
  }
  try {
    const mod = (await import('expo-secure-store')) as Partial<SecureStoreLike>;
    if (
      typeof mod.getItemAsync === 'function' &&
      typeof mod.setItemAsync === 'function' &&
      typeof mod.deleteItemAsync === 'function'
    ) {
      cachedSecureStore = {
        getItemAsync: mod.getItemAsync,
        setItemAsync: mod.setItemAsync,
        deleteItemAsync: mod.deleteItemAsync,
      };
      return cachedSecureStore;
    }
  } catch {
    // Running outside React Native / Expo (e.g. Node unit tests)
  }
  cachedSecureStore = null;
  return null;
}

async function readItem(key: string): Promise<string | null> {
  const store = await resolveSecureStore();
  if (store !== null) {
    try {
      const value = await store.getItemAsync(key);
      if (value !== null) {
        memoryFallback.set(key, value);
        return value;
      }
    } catch {
      // Unsigned Simulator Keychain (-34018) or restricted environment; fall back to memory.
    }
  }
  return memoryFallback.get(key) ?? null;
}

async function writeItem(key: string, value: string): Promise<void> {
  memoryFallback.set(key, value);
  const store = await resolveSecureStore();
  if (store !== null) {
    try {
      await store.setItemAsync(key, value);
    } catch {
      // Keep in-memory value active for the current session.
    }
  }
}

async function removeItem(key: string): Promise<void> {
  memoryFallback.delete(key);
  const store = await resolveSecureStore();
  if (store !== null) {
    try {
      await store.deleteItemAsync(key);
    } catch {
      // Ignore Keychain deletion errors in restricted environments.
    }
  }
}

/** Clear in-memory storage fallback between unit tests. */
export function resetMemoryStorageForTesting(): void {
  memoryFallback.clear();
}

export interface StoredConnection {
  serverUrl: string;
  lanUrl: string;
  remoteUrl: string;
  connectionMode: ConnectionMode;
  token: string;
}

export async function loadStoredConnection(): Promise<StoredConnection> {
  try {
    const [legacyServerUrl, lanUrl, remoteUrl, connectionMode, token] = await Promise.all([
      readItem(KEY_SERVER_URL),
      readItem(KEY_LAN_URL),
      readItem(KEY_REMOTE_URL),
      readItem(KEY_CONNECTION_MODE),
      readItem(KEY_TOKEN),
    ]);
    const cleanToken = (token ?? '').trim();
    const migrated = migrateLegacyConnection({
      legacyServerUrl,
      lanUrl,
      remoteUrl,
      connectionMode,
      hasToken: cleanToken !== '',
    });
    const fallbackActive =
      migrated.connectionMode === 'remote'
        ? migrated.remoteUrl
        : migrated.connectionMode === 'lan'
          ? migrated.lanUrl
          : migrated.lanUrl !== '' && !isLoopbackUrl(migrated.lanUrl)
            ? migrated.lanUrl
            : migrated.remoteUrl || migrated.lanUrl;
    return {
      serverUrl: fallbackActive,
      lanUrl: migrated.lanUrl,
      remoteUrl: migrated.remoteUrl,
      connectionMode: migrated.connectionMode,
      token: cleanToken,
    };
  } catch {
    return {
      serverUrl: '',
      lanUrl: '',
      remoteUrl: '',
      connectionMode: 'auto',
      token: '',
    };
  }
}

export interface SaveStoredConnectionInput {
  serverUrl?: string;
  lanUrl?: string;
  remoteUrl?: string;
  connectionMode?: ConnectionMode;
  token: string;
}

export async function saveStoredConnection(conn: SaveStoredConnectionInput): Promise<void> {
  let cleanLan = normalizeOptionalServerUrl(conn.lanUrl ?? '');
  let cleanRemote = normalizeOptionalServerUrl(conn.remoteUrl ?? '');
  const cleanMode: ConnectionMode = conn.connectionMode ?? 'auto';

  // Preserve backward compatibility for single-URL callers.
  if (cleanLan === '' && cleanRemote === '' && conn.serverUrl !== undefined) {
    const normalized = normalizeOptionalServerUrl(conn.serverUrl);
    if (normalized !== '') {
      if (isLanUrl(normalized)) {
        cleanLan = normalized;
      } else {
        cleanRemote = normalized;
      }
    }
  }

  // Never persist a stale loopback LAN default (`127.0.0.1` / `localhost`)
  // alongside a real remote URL in auto mode so physical devices stay clean.
  if (cleanMode === 'auto' && cleanRemote !== '' && isLoopbackUrl(cleanLan)) {
    cleanLan = '';
  }

  const preferredLegacy =
    cleanMode === 'remote'
      ? cleanRemote || cleanLan
      : cleanLan !== '' && !isLoopbackUrl(cleanLan)
        ? cleanLan
        : cleanRemote || cleanLan;
  const legacyUrl =
    conn.serverUrl !== undefined && conn.serverUrl.trim() !== ''
      ? normalizeOptionalServerUrl(conn.serverUrl)
      : preferredLegacy;
  const cleanToken = conn.token.trim();
  if (!cleanToken || cleanToken !== (await readItem(KEY_TOKEN))) await saveRecentWorkId(null);

  await Promise.all([
    legacyUrl === '' ? removeItem(KEY_SERVER_URL) : writeItem(KEY_SERVER_URL, legacyUrl),
    cleanLan === '' ? removeItem(KEY_LAN_URL) : writeItem(KEY_LAN_URL, cleanLan),
    cleanRemote === '' ? removeItem(KEY_REMOTE_URL) : writeItem(KEY_REMOTE_URL, cleanRemote),
    writeItem(KEY_CONNECTION_MODE, cleanMode),
    cleanToken === '' ? removeItem(KEY_TOKEN) : writeItem(KEY_TOKEN, cleanToken),
  ]);
}

/** What the app remembers about its relay certificate. None of it is secret. */
export interface StoredRelay {
  expiresAt: string | null;
  /** The relay's real address, for the direct rule; seen on a connection without a fake one. */
  relayAddress: string | null;
  /** The network and day of the last "slower than usual" notice. */
  slowNotice: string | null;
}

export async function loadStoredRelay(): Promise<StoredRelay> {
  let raw: unknown = null;
  try {
    raw = JSON.parse((await readItem(KEY_RELAY)) ?? 'null');
  } catch {
    // Unreadable is the same as nothing remembered.
  }
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const text = (name: keyof StoredRelay): string | null => {
    const value = stored[name];
    return typeof value === 'string' ? value : null;
  };
  return {
    expiresAt: text('expiresAt'),
    relayAddress: text('relayAddress'),
    slowNotice: text('slowNotice'),
  };
}

export async function saveStoredRelay(relay: StoredRelay | null): Promise<void> {
  if (relay === null) await removeItem(KEY_RELAY);
  else await writeItem(KEY_RELAY, JSON.stringify(relay));
}

export async function loadThemePreference(): Promise<ThemePreference> {
  try {
    const raw = await readItem(KEY_THEME);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
    return 'system';
  } catch {
    return 'system';
  }
}

export async function saveThemePreference(pref: ThemePreference): Promise<void> {
  await writeItem(KEY_THEME, pref);
}

function isValidLanguagePreference(raw: string | null): raw is LanguagePreference {
  return raw === 'system' || raw === 'zh-Hans' || raw === 'zh-Hant' || raw === 'en';
}

export async function loadStoredLanguagePreference(): Promise<LanguagePreference> {
  try {
    const raw = await readItem(KEY_LANGUAGE);
    return isValidLanguagePreference(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export async function saveStoredLanguagePreference(pref: LanguagePreference): Promise<void> {
  const safePref: LanguagePreference = isValidLanguagePreference(pref) ? pref : 'system';
  await writeItem(KEY_LANGUAGE, safePref);
}

export function normalizeServerUrl(raw: string): string {
  const normalized = normalizeOptionalServerUrl(raw);
  return normalized === '' ? DEFAULT_SERVER_URL : normalized;
}

export { isLanUrl, isLoopbackUrl, normalizeOptionalServerUrl };

// A navigation bookmark only. Never put credentials or text into preferences.
const KEY_LAST_WORK = 'qcAssistantRecentWorkId';

async function workPreferences() {
  try {
    // Import the named binding only, without enumerating optional native modules.
    const { Settings } = await import('./nativePreferences.ts');
    return Settings;
  } catch {
    // The Node test runtime has no native preferences.
    return null;
  }
}

export async function loadRecentWorkId(): Promise<string | null> {
  const preferences = await workPreferences();
  const value: unknown = preferences
    ? preferences.get(KEY_LAST_WORK)
    : memoryFallback.get(KEY_LAST_WORK);
  return typeof value === 'string' && value !== '' ? value : null;
}

export async function saveRecentWorkId(id: string | null): Promise<void> {
  const preferences = await workPreferences();
  if (preferences) preferences.set({ [KEY_LAST_WORK]: id ?? '' });
  else if (id === null) memoryFallback.delete(KEY_LAST_WORK);
  else memoryFallback.set(KEY_LAST_WORK, id);
}

const KEY_DISMISSED_REWRITES = 'qc.mobile.dismissed_rewrites.';

/** AI rewrites the user skipped for one work: they are never offered again. */
export async function loadDismissedRewrites(workId: string): Promise<string[]> {
  const raw = await readItem(KEY_DISMISSED_REWRITES + workId);
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function saveDismissedRewrite(workId: string, jobId: string): Promise<void> {
  const known = await loadDismissedRewrites(workId);
  const next = [...known.filter((id) => id !== jobId), jobId].slice(-20);
  await writeItem(KEY_DISMISSED_REWRITES + workId, JSON.stringify(next));
}
