import * as SecureStore from 'expo-secure-store';

export const DEFAULT_SERVER_URL = 'http://127.0.0.1:7420';

const KEY_SERVER_URL = 'qc.mobile.server_url';
const KEY_TOKEN = 'qc.mobile.token';
const KEY_THEME = 'qc.mobile.theme_pref';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface StoredConnection {
  serverUrl: string;
  token: string;
}

export async function loadStoredConnection(): Promise<StoredConnection> {
  try {
    const [serverUrl, token] = await Promise.all([
      SecureStore.getItemAsync(KEY_SERVER_URL),
      SecureStore.getItemAsync(KEY_TOKEN),
    ]);
    return {
      serverUrl: normalizeServerUrl(serverUrl ?? DEFAULT_SERVER_URL),
      token: token ?? '',
    };
  } catch {
    return { serverUrl: DEFAULT_SERVER_URL, token: '' };
  }
}

export async function saveStoredConnection(conn: StoredConnection): Promise<void> {
  const cleanUrl = normalizeServerUrl(conn.serverUrl);
  try {
    await Promise.all([
      SecureStore.setItemAsync(KEY_SERVER_URL, cleanUrl),
      conn.token.trim() === ''
        ? SecureStore.deleteItemAsync(KEY_TOKEN)
        : SecureStore.setItemAsync(KEY_TOKEN, conn.token.trim()),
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
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed === '') return DEFAULT_SERVER_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}
