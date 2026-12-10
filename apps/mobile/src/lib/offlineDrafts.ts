import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkDetail } from '@qiu-creator/contracts';
import { t } from '../i18n/index.ts';

const INDEX_KEY = 'qc.mobile.offline_draft_ids';
const DRAFT_KEY_PREFIX = 'qc.mobile.offline_draft.';

export interface OfflineDraft {
  workId: string;
  title: string;
  body: string;
  baseRevision: string;
  updatedAt: string;
}

export interface SaveOfflineDraftInput {
  workId: string;
  title: string;
  body: string;
  baseRevision: string;
  updatedAt?: string;
}

export interface DraftStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  deleteItem: (key: string) => Promise<void>;
}

export type FlushDraftStatus = 'synced' | 'conflict' | 'failed';

export interface FlushDraftResult {
  workId: string;
  status: FlushDraftStatus;
  updatedWork?: WorkDetail;
  currentRevision?: string;
  errorMessage?: string;
}

export interface OfflineDraftSyncClient {
  works: {
    patch: CreatorHubClient['works']['patch'];
  };
}

interface SecureStoreLike {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}

const memoryFallback = new Map<string, string>();
let customStorageAdapter: DraftStorageAdapter | null = null;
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

const defaultStorageAdapter: DraftStorageAdapter = {
  async getItem(key: string): Promise<string | null> {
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
  },

  async setItem(key: string, value: string): Promise<void> {
    memoryFallback.set(key, value);
    const store = await resolveSecureStore();
    if (store !== null) {
      try {
        await store.setItemAsync(key, value);
      } catch {
        // Keep in-memory copy active for the current session.
      }
    }
  },

  async deleteItem(key: string): Promise<void> {
    memoryFallback.delete(key);
    const store = await resolveSecureStore();
    if (store !== null) {
      try {
        await store.deleteItemAsync(key);
      } catch {
        // Ignore Keychain deletion failures in restricted environments.
      }
    }
  },
};

function activeStorage(): DraftStorageAdapter {
  return customStorageAdapter ?? defaultStorageAdapter;
}

/** Override storage backend in unit tests; pass `null` to restore default adapter. */
export function setOfflineDraftStorageForTesting(adapter: DraftStorageAdapter | null): void {
  customStorageAdapter = adapter;
  if (adapter === null) {
    memoryFallback.clear();
  }
}

/** Create an isolated in-memory storage adapter (useful for tests). */
export function createMemoryDraftStorage(): DraftStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (key) => Promise.resolve(map.get(key) ?? null),
    setItem: (key, value) => {
      map.set(key, value);
      return Promise.resolve();
    },
    deleteItem: (key) => {
      map.delete(key);
      return Promise.resolve();
    },
  };
}

function draftStorageKey(workId: string): string {
  const safeId = workId.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${DRAFT_KEY_PREFIX}${safeId}`;
}

function isOfflineDraft(value: unknown): value is OfflineDraft {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['workId'] === 'string' &&
    typeof record['title'] === 'string' &&
    typeof record['body'] === 'string' &&
    typeof record['baseRevision'] === 'string' &&
    typeof record['updatedAt'] === 'string'
  );
}

async function readDraftIds(storage: DraftStorageAdapter): Promise<string[]> {
  try {
    const raw = await storage.getItem(INDEX_KEY);
    if (raw === null || raw.trim() === '') return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  } catch {
    return [];
  }
}

async function writeDraftIds(storage: DraftStorageAdapter, ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    await storage.deleteItem(INDEX_KEY);
    return;
  }
  await storage.setItem(INDEX_KEY, JSON.stringify(unique));
}

export async function saveOfflineDraft(input: SaveOfflineDraftInput): Promise<OfflineDraft> {
  const storage = activeStorage();
  const draft: OfflineDraft = {
    workId: input.workId,
    title: input.title,
    body: input.body,
    baseRevision: input.baseRevision,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };

  await storage.setItem(draftStorageKey(draft.workId), JSON.stringify(draft));
  const ids = await readDraftIds(storage);
  if (!ids.includes(draft.workId)) {
    await writeDraftIds(storage, [...ids, draft.workId]);
  }
  return draft;
}

export async function getOfflineDraft(workId: string): Promise<OfflineDraft | null> {
  const storage = activeStorage();
  try {
    const raw = await storage.getItem(draftStorageKey(workId));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return isOfflineDraft(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function clearOfflineDraft(workId: string): Promise<void> {
  const storage = activeStorage();
  await storage.deleteItem(draftStorageKey(workId));
  const ids = await readDraftIds(storage);
  const nextIds = ids.filter((id) => id !== workId);
  if (nextIds.length !== ids.length) {
    await writeDraftIds(storage, nextIds);
  }
}

export async function listOfflineDrafts(): Promise<OfflineDraft[]> {
  const storage = activeStorage();
  const ids = await readDraftIds(storage);
  if (ids.length === 0) return [];

  const drafts: OfflineDraft[] = [];
  const staleIds: string[] = [];

  for (const id of ids) {
    const draft = await getOfflineDraft(id);
    if (draft !== null) {
      drafts.push(draft);
    } else {
      staleIds.push(id);
    }
  }

  if (staleIds.length > 0) {
    const validIds = ids.filter((id) => !staleIds.includes(id));
    await writeDraftIds(storage, validIds);
  }

  drafts.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return drafts;
}

function extractConflictError(err: unknown): { currentRevision?: string; message: string } | null {
  if (typeof err !== 'object' || err === null) return null;
  const record = err as Record<string, unknown>;
  if (record['status'] !== 409) return null;
  let currentRevision: string | undefined;
  if (typeof record['currentRevision'] === 'string') {
    currentRevision = record['currentRevision'];
  } else if (typeof record['body'] === 'object' && record['body'] !== null) {
    const body = record['body'] as Record<string, unknown>;
    if (typeof body['error'] === 'object' && body['error'] !== null) {
      const errorObj = body['error'] as Record<string, unknown>;
      if (typeof errorObj['details'] === 'object' && errorObj['details'] !== null) {
        const details = errorObj['details'] as Record<string, unknown>;
        if (typeof details['current_revision'] === 'string') {
          currentRevision = details['current_revision'];
        }
      }
    }
  }
  const message =
    typeof record['message'] === 'string' && record['message'].trim() !== ''
      ? record['message']
      : t('mobile.errConflict409Short');
  return { currentRevision, message };
}

/**
 * Attempt to sync all queued offline drafts to Mac using optimistic locking (`base_revision` + `If-Match`).
 * - `'synced'`: server accepted the write and the local offline draft is cleared.
 * - `'conflict'`: server returned 409; the local draft is preserved intact so nothing is silently overwritten.
 * - `'failed'`: network or other error; the local draft is preserved for a future retry.
 */
export async function flushOfflineDrafts(
  client: OfflineDraftSyncClient,
): Promise<FlushDraftResult[]> {
  const drafts = await listOfflineDrafts();
  const results: FlushDraftResult[] = [];

  for (const draft of drafts) {
    try {
      const updatedWork = await client.works.patch(
        draft.workId,
        {
          base_revision: draft.baseRevision,
          title: draft.title,
          markdown: draft.body,
        },
        { ifMatch: draft.baseRevision },
      );
      await clearOfflineDraft(draft.workId);
      results.push({
        workId: draft.workId,
        status: 'synced',
        updatedWork,
      });
    } catch (err) {
      const conflict = extractConflictError(err);
      if (conflict !== null) {
        results.push({
          workId: draft.workId,
          status: 'conflict',
          currentRevision: conflict.currentRevision,
          errorMessage: conflict.message,
        });
      } else {
        results.push({
          workId: draft.workId,
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : t('mobile.errOfflineDraftSyncFailed'),
        });
      }
    }
  }

  return results;
}
