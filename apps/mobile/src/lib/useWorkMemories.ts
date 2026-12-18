import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { MemoryItem, MemoryRule, MemoryState } from '@qiu-creator/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { mt } from '../i18n/memory';
import { selectApplicableWorkMemories } from './memoryUi';

export interface WorkMemories {
  items: readonly MemoryItem[];
  rules: readonly MemoryRule[];
  failed: boolean;
  loading: boolean;
  scopeLabel: (item: Pick<MemoryItem, 'scope' | 'scope_id'>) => string;
  reload: () => void;
}

export function useWorkMemories(
  client: CreatorHubClient,
  workId: string,
  projectIds: readonly string[] | undefined,
  online: boolean,
  enabled = true,
): WorkMemories {
  const [state, setState] = useState<MemoryState | null>(null);
  const [projects, setProjects] = useState<readonly { id: string; name: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(online && enabled);
  const [revision, setRevision] = useState(0);

  const reload = useCallback(() => {
    setRevision((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!online || !enabled) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    void Promise.all([client.memory.list(), client.projects.list().catch(() => ({ items: [] }))])
      .then(([next, projRes]) => {
        if (!live) return;
        setState(next);
        setProjects(projRes.items.map((p) => ({ id: p.id, name: p.name })));
        setFailed(next.quarantined);
        setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setFailed(true);
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [client, online, enabled, revision]);

  const ids = projectIds ?? [];

  const items = useMemo(
    () => (online ? selectApplicableWorkMemories(state, workId, ids) : []),
    [online, state, workId, ids],
  );

  const rules = useMemo(() => items.flatMap((i) => i.rules ?? []), [items]);

  const scopeLabel = useCallback(
    (item: Pick<MemoryItem, 'scope' | 'scope_id'>): string => {
      if (item.scope === 'personal') return mt('personal');
      if (item.scope === 'project' && item.scope_id) {
        return projects.find((p) => p.id === item.scope_id)?.name ?? mt('project');
      }
      return mt(item.scope);
    },
    [projects],
  );

  return { items, rules, failed: online && failed, loading, scopeLabel, reload };
}
