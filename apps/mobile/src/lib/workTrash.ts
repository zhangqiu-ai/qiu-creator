import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkListItem } from '@qiu-creator/contracts';

export function pickCopy(
  locale: string,
  copy: { zhHant: string; zhHans: string; en: string },
): string {
  if (locale.startsWith('en')) return copy.en;
  if (locale.toLowerCase().includes('hans') || locale === 'zh-CN') return copy.zhHans;
  return copy.zhHant;
}

export function trashLabel(locale: string): string {
  return pickCopy(locale, {
    zhHant: '移至最近刪除',
    zhHans: '移至最近删除',
    en: 'Move to Recently Deleted',
  });
}

export function trashDescription(
  locale: string,
  work: Pick<WorkListItem, 'id' | 'title'>,
  labels: string[],
): string {
  const restore = pickCopy(locale, {
    zhHant: '移動後可在 Mac 的回收站還原。',
    zhHans: '移动后可在 Mac 的回收站恢复。',
    en: 'You can restore this work from Trash on your Mac.',
  });
  return [work.title, [...labels, '#' + work.id.slice(-8)].join(' · '), restore].join('\n');
}

export function trashConflict(locale: string): string {
  return pickCopy(locale, {
    zhHant: '作品已變更，未移至最近刪除。請重新整理並查看最新內容，再自行確認是否移動。',
    zhHans: '作品已变更，未移至最近删除。请刷新并查看最新内容，再自行确认是否移动。',
    en: 'This work changed and was not moved. Refresh and review the latest version before confirming again.',
  });
}

export function trashFailed(locale: string): string {
  return pickCopy(locale, {
    zhHant: '無法移至最近刪除',
    zhHans: '无法移至最近删除',
    en: 'Could not move to Recently Deleted',
  });
}

type TrashApi = Pick<CreatorHubClient['works'], 'trash'>;
const rejected = new WeakMap<TrashApi, Map<string, string>>();
const inFlight = new WeakMap<TrashApi, Set<string>>();

/** Both entry points must use the exact revision the user confirmed, even after a conflict. */
export async function trashConfirmed(
  api: TrashApi,
  id: string,
  revision: string,
): Promise<'moved' | 'conflict' | 'busy'> {
  const pending = inFlight.get(api) ?? new Set<string>();
  if (pending.has(id)) return 'busy';
  if (rejected.get(api)?.get(id) === revision) return 'conflict';
  pending.add(id);
  inFlight.set(api, pending);
  try {
    await api.trash(id, { base_revision: revision }, { ifMatch: revision });
    rejected.get(api)?.delete(id);
    return 'moved';
  } catch (error) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('status' in error) ||
      error.status !== 409
    ) {
      throw error;
    }
    const conflicts = rejected.get(api) ?? new Map<string, string>();
    conflicts.set(id, revision);
    rejected.set(api, conflicts);
    return 'conflict';
  } finally {
    pending.delete(id);
  }
}
