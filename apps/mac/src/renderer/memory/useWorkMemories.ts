import type { CreatorHubClient } from '@qiu-creator/api-client';
import {
  charCount,
  type MemoryItem,
  type MemoryRule,
  type MemoryScope,
  type MemoryState,
  type MemoryUnmet,
  type Platform,
} from '@qiu-creator/contracts';
import { useEffect, useMemo, useState } from 'react';
import { useChangeEvents } from '../events.js';
import { useProjects } from './Controls.js';
import { m } from './messages.js';

const SCOPE_ORDER: Readonly<Record<MemoryScope, number>> = {
  session: 0,
  work: 1,
  project: 2,
  personal: 3,
};

export interface WorkMemories {
  items: readonly MemoryItem[];
  rules: readonly MemoryRule[];
  failed: boolean;
  loading: boolean;
  scopeLabel: (item: Pick<MemoryItem, 'scope' | 'scope_id'>) => string;
}

export function formatMemoryRule(rule: MemoryRule): string {
  if (rule.kind === 'max') {
    if (rule.field === 'title') return m('ruleMaxTitle', { limit: rule.value });
    if (rule.field === 'summary') return m('ruleMaxSummary', { limit: rule.value });
    if (rule.field === 'body') return m('ruleMaxBody', { limit: rule.value });
    if (rule.field === 'tags') return m('ruleMaxTags', { limit: rule.value });
    return m('ruleMaxGeneric', { limit: rule.value });
  }
  if (rule.kind === 'ending') return m('ruleEnding', { text: rule.text });
  const parts: string[] = [];
  if (rule.terms.length > 0) parts.push(m('ruleForbidTerms', { terms: rule.terms.join(' / ') }));
  for (const cls of rule.classes) {
    if (cls === 'emoji') parts.push(m('ruleForbidEmoji'));
    else if (cls === 'exclamation') parts.push(m('ruleForbidExclamation'));
    else if (cls === 'dash') parts.push(m('ruleForbidDash'));
    else parts.push(m('ruleForbidHashtag'));
  }
  return parts.join(' · ');
}

export function formatMemoryRules(rules: readonly MemoryRule[] | undefined): string | null {
  if (!rules || rules.length === 0) return null;
  const text = rules.map(formatMemoryRule).filter(Boolean).join(' · ');
  return text === '' ? null : m('ruleAuto', { rule: text });
}

export function memoryLimitFor(
  rules: readonly MemoryRule[],
  field: 'title' | 'summary' | 'tags' | 'body',
  platform: Platform | null = null,
): number | null {
  const candidates = rules.filter(
    (r): r is Extract<MemoryRule, { kind: 'max' }> =>
      r.kind === 'max' &&
      (r.field === field || r.field === null) &&
      (r.platform === null || r.platform === platform),
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const platA = a.platform === null ? 1 : 0;
    const platB = b.platform === null ? 1 : 0;
    if (platA !== platB) return platA - platB;
    const scopeDiff = SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope];
    if (scopeDiff !== 0) return scopeDiff;
    return b.date.localeCompare(a.date);
  });
  return candidates[0]?.value ?? null;
}

export function findRuleConflicts(
  items: readonly MemoryItem[],
  scopeName: (scope: MemoryScope, id: string | null) => string,
): Map<string, string> {
  const notes = new Map<string, string>();
  const active = items.filter(
    (i) => i.status === 'active' && (!i.valid_until || Date.parse(i.valid_until) > Date.now()),
  );
  type Entry = { item: MemoryItem; rule: Extract<MemoryRule, { kind: 'max' }> };
  const groups = new Map<string, Entry[]>();
  for (const item of active) {
    for (const rule of item.rules ?? []) {
      if (rule.kind !== 'max') continue;
      const key = `${rule.platform ?? '*'}|${rule.field ?? '*'}`;
      const list = groups.get(key) ?? [];
      list.push({ item, rule });
      groups.set(key, list);
    }
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const byScope = new Map<string, Entry[]>();
    for (const entry of list) {
      const sk = `${entry.item.scope}|${entry.item.scope_id ?? ''}`;
      const bucket = byScope.get(sk) ?? [];
      bucket.push(entry);
      byScope.set(sk, bucket);
    }
    // Within the same scope, the newest wins; older ones get a "newerWins" note.
    for (const bucket of byScope.values()) {
      if (bucket.length < 2) continue;
      bucket.sort((a, b) => b.rule.date.localeCompare(a.rule.date));
      const winner = bucket[0];
      if (!winner) continue;
      for (let i = 1; i < bucket.length; i += 1) {
        const loser = bucket[i];
        if (loser && !notes.has(loser.item.id))
          notes.set(loser.item.id, m('ruleNewerWins', { other: winner.item.content }));
      }
    }
    // Narrower scope (project/work) overrides personal for works in that scope.
    const personal = byScope.get('personal|');
    const narrower = list.find((e) => e.item.scope === 'project' || e.item.scope === 'work');
    if (personal?.[0] && narrower && !notes.has(personal[0].item.id)) {
      notes.set(
        personal[0].item.id,
        m('ruleScopeWins', {
          scope: scopeName(narrower.item.scope, narrower.item.scope_id),
          other: narrower.item.content,
        }),
      );
    }
  }
  return notes;
}

const EXCLAMATION_RE = /\u611f\u5606\u865f|\u611f\u53f9\u53f7|exclamation/iu;
const FIELD_RE = {
  title: /\u6a19\u984c|\u6807\u9898|title/iu,
  summary: /\u7c21\u4ecb|\u7b80\u4ecb|\u6458\u8981|\u63cf\u8ff0|summary/iu,
  tags: /\u6a19\u7c64|\u6807\u7b7e|tag/iu,
} as const;

export function unmetMatchesField(
  content: string,
  field: 'title' | 'summary' | 'tags' | 'body',
): boolean {
  if (field === 'body') return true;
  return FIELD_RE[field].test(content);
}

export function isUnmetResolved(
  unmet: MemoryUnmet,
  field: 'title' | 'summary' | 'tags' | 'body',
  value: string | readonly string[] | number,
): boolean {
  if (typeof value === 'number') {
    return unmet.limit !== undefined && value <= unmet.limit;
  }
  if (unmet.limit !== undefined) {
    if (field === 'tags') {
      const count =
        typeof value === 'string'
          ? value
              .split(/[\n,]/u)
              .map((s) => s.trim())
              .filter(Boolean).length
          : value.length;
      return count <= unmet.limit;
    }
    const text = typeof value === 'string' ? value : value.join('\n');
    return charCount(text) <= unmet.limit;
  }
  const text = typeof value === 'string' ? value : value.join('\n');
  if (EXCLAMATION_RE.test(unmet.content)) return !/[!\uff01]/u.test(text);
  if (/emoji/iu.test(unmet.content)) return !/\p{Extended_Pictographic}/u.test(text);
  return false;
}

export function useWorkMemories(
  client: CreatorHubClient,
  workId: string,
  projectIds: readonly string[] | undefined,
  offline: boolean,
): WorkMemories {
  const projects = useProjects();
  const [state, setState] = useState<MemoryState | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(!offline);
  const [workProjects, setWorkProjects] = useState<readonly string[] | null>(null);
  const [revision, setRevision] = useState(0);

  useChangeEvents((event) => {
    if (
      event.entity === 'project' ||
      event.action.startsWith('memory.') ||
      (event.entity_id === workId && event.action === 'work.projects_changed')
    )
      setRevision((n) => n + 1);
  });

  useEffect(() => {
    if (offline) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    void client.memory
      .list()
      .then((next) => {
        if (!live) return;
        setState(next);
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
  }, [client, offline, revision]);

  useEffect(() => {
    if (offline || projectIds !== undefined) return;
    let live = true;
    void client.works
      .list({ ids: [workId] })
      .then((page) => {
        if (live) setWorkProjects(page.items[0]?.project_ids ?? []);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, workId, projectIds, offline, revision]);

  const ids = projectIds ?? workProjects ?? [];

  const items = useMemo(() => {
    if (offline || !state || state.quarantined) return [];
    const now = Date.now();
    const inheritPersonal = !ids.some(
      (pid) => state.policies.find((p) => p.project_id === pid)?.inherit === false,
    );
    return state.items
      .filter((item) => {
        if (item.status !== 'active') return false;
        if (item.valid_until && Date.parse(item.valid_until) <= now) return false;
        if (item.kind === 'experience') return false;
        if (item.basis === 'inferred') return false;
        if (item.scope === 'work') return item.scope_id === workId;
        if (item.scope === 'project') return item.scope_id !== null && ids.includes(item.scope_id);
        if (item.scope === 'personal') return inheritPersonal;
        return false;
      })
      .sort((a, b) => {
        const diff = SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope];
        if (diff !== 0) return diff;
        return b.valid_from.localeCompare(a.valid_from);
      });
  }, [offline, state, ids, workId]);

  const rules = useMemo(() => items.flatMap((i) => i.rules ?? []), [items]);

  const scopeLabel = (item: Pick<MemoryItem, 'scope' | 'scope_id'>): string => {
    if (item.scope === 'personal') return m('personal');
    if (item.scope === 'project' && item.scope_id)
      return projects.find((p) => p.id === item.scope_id)?.name ?? m('project');
    return m(item.scope);
  };

  return { items, rules, failed: !offline && failed, loading, scopeLabel };
}
