import * as SecureStore from 'expo-secure-store';
import {
  DEFAULT_FALLBACK_URL,
  isLanUrl,
  isLoopbackUrl,
  migrateLegacyConnection,
  normalizeOptionalServerUrl,
  type ConnectionMode,
} from './endpointRouter';

export const DEFAULT_SERVER_URL = DEFAULT_FALLBACK_URL;

const KEY_SERVER_URL = 'qc.mobile.server_url';
const KEY_LAN_URL = 'qc.mobile.lan_url';
const KEY_REMOTE_URL = 'qc.mobile.remote_url';
const KEY_CONNECTION_MODE = 'qc.mobile.connection_mode';
const KEY_TOKEN = 'qc.mobile.token';
const KEY_THEME = 'qc.mobile.theme_pref';

export type ThemePreference = 'system' | 'light' | 'dark';
export type { ConnectionMode };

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
      SecureStore.getItemAsync(KEY_SERVER_URL),
      SecureStore.getItemAsync(KEY_LAN_URL),
      SecureStore.getItemAsync(KEY_REMOTE_URL),
      SecureStore.getItemAsync(KEY_CONNECTION_MODE),
      SecureStore.getItemAsync(KEY_TOKEN),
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

  try {
    await Promise.all([
      legacyUrl === ''
        ? SecureStore.deleteItemAsync(KEY_SERVER_URL)
        : SecureStore.setItemAsync(KEY_SERVER_URL, legacyUrl),
      cleanLan === ''
        ? SecureStore.deleteItemAsync(KEY_LAN_URL)
        : SecureStore.setItemAsync(KEY_LAN_URL, cleanLan),
      cleanRemote === ''
        ? SecureStore.deleteItemAsync(KEY_REMOTE_URL)
        : SecureStore.setItemAsync(KEY_REMOTE_URL, cleanRemote),
      SecureStore.setItemAsync(KEY_CONNECTION_MODE, cleanMode),
      cleanToken === ''
        ? SecureStore.deleteItemAsync(KEY_TOKEN)
        : SecureStore.setItemAsync(KEY_TOKEN, cleanToken),
    ]);
  } catch {
    // Unsigned iOS Simulator builds lack Keychain entitlements (-34018);
    // keep the connection active in memory for the current session.
  }
}

export async function loadThemePreference(): Promise<ThemePreference> {
  try {
    const raw = await SecureStore.getItemAsync(KEY_THEME);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
    return 'system';
  } catch {
    return 'system';
  }
}

export async function saveThemePreference(pref: ThemePreference): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY_THEME, pref);
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export function normalizeServerUrl(raw: string): string {
  const normalized = normalizeOptionalServerUrl(raw);
  return normalized === '' ? DEFAULT_SERVER_URL : normalized;
}

export { isLanUrl, isLoopbackUrl, normalizeOptionalServerUrl };
