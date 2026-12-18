import type {
  MemoryItem,
  MemoryRule,
  MemoryScope,
  MemoryState,
  MemoryUnmet,
  MemoryUse,
  Platform,
} from '@qiu-creator/contracts';
import { mt } from '../i18n/memory.ts';

const SCOPE_ORDER: Readonly<Record<MemoryScope, number>> = {
  session: 0,
  work: 1,
  project: 2,
  personal: 3,
};

/** Character count matching Mac's `charCount` (Unicode code points). */
export function unicodeLength(text: string): number {
  return Array.from(text).length;
}

export function itemCountLabel(count: number): string {
  return count === 1 ? mt('itemCountOne') : mt('itemCount', { count });
}

export function formatMemoryRule(rule: MemoryRule): string {
  if (rule.kind === 'max') {
    if (rule.field === 'title') return mt('ruleMaxTitle', { limit: rule.value });
    if (rule.field === 'summary') return mt('ruleMaxSummary', { limit: rule.value });
    if (rule.field === 'body') return mt('ruleMaxBody', { limit: rule.value });
    if (rule.field === 'tags') return mt('ruleMaxTags', { limit: rule.value });
    return mt('ruleMaxGeneric', { limit: rule.value });
  }
  if (rule.kind === 'ending') return mt('ruleEnding', { text: rule.text });
  const parts: string[] = [];
  if (rule.terms.length > 0) parts.push(mt('ruleForbidTerms', { terms: rule.terms.join(' / ') }));
  for (const cls of rule.classes) {
    if (cls === 'emoji') parts.push(mt('ruleForbidEmoji'));
    else if (cls === 'exclamation') parts.push(mt('ruleForbidExclamation'));
    else if (cls === 'dash') parts.push(mt('ruleForbidDash'));
    else parts.push(mt('ruleForbidHashtag'));
  }
  return parts.join(' · ');
}

export function formatMemoryRules(rules: readonly MemoryRule[] | undefined): string | null {
  if (!rules || rules.length === 0) return null;
  const text = rules.map(formatMemoryRule).filter(Boolean).join(' · ');
  return text === '' ? null : mt('ruleAuto', { rule: text });
}

/** Filter and sort memories applicable to a writing entry for `workId` and its `projectIds`. */
export function selectApplicableWorkMemories(
  state: MemoryState | null,
  workId: string,
  projectIds: readonly string[],
  now = Date.now(),
): MemoryItem[] {
  if (!state || state.quarantined) return [];
  const inheritPersonal = !projectIds.some(
    (pid) => state.policies.find((p) => p.project_id === pid)?.inherit === false,
  );
  return state.items
    .filter((item) => {
      if (item.status !== 'active') return false;
      if (item.valid_until && Date.parse(item.valid_until) <= now) return false;
      if (item.kind === 'experience') return false;
      if (item.basis === 'inferred') return false;
      if (item.scope === 'work') return item.scope_id === workId;
      if (item.scope === 'project')
        return item.scope_id !== null && projectIds.includes(item.scope_id);
      if (item.scope === 'personal') return inheritPersonal;
      return false;
    })
    .sort((a, b) => {
      const diff = SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope];
      if (diff !== 0) return diff;
      return b.valid_from.localeCompare(a.valid_from);
    });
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
  now = Date.now(),
): Map<string, string> {
  const notes = new Map<string, string>();
  const active = items.filter(
    (i) => i.status === 'active' && (!i.valid_until || Date.parse(i.valid_until) > now),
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
    for (const bucket of byScope.values()) {
      if (bucket.length < 2) continue;
      bucket.sort((a, b) => b.rule.date.localeCompare(a.rule.date));
      const winner = bucket[0];
      if (!winner) continue;
      for (let i = 1; i < bucket.length; i += 1) {
        const loser = bucket[i];
        if (loser && !notes.has(loser.item.id)) {
          notes.set(loser.item.id, mt('ruleNewerWins', { other: winner.item.content }));
        }
      }
    }
    const personal = byScope.get('personal|');
    const narrower = list.find((e) => e.item.scope === 'project' || e.item.scope === 'work');
    if (personal?.[0] && narrower && !notes.has(personal[0].item.id)) {
      notes.set(
        personal[0].item.id,
        mt('ruleScopeWins', {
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
              .split(/[\n,，、#\s]+/u)
              .map((s) => s.trim())
              .filter(Boolean).length
          : value.length;
      return count <= unmet.limit;
    }
    const text = typeof value === 'string' ? value : value.join('\n');
    return unicodeLength(text) <= unmet.limit;
  }
  const text = typeof value === 'string' ? value : value.join('\n');
  if (EXCLAMATION_RE.test(unmet.content)) return !/[!\uff01]/u.test(text);
  if (/emoji/iu.test(unmet.content)) return !/\p{Extended_Pictographic}/u.test(text);
  return false;
}

export function unmetMessage(
  unmet: MemoryUnmet,
  field: 'title' | 'summary' | 'tags' | 'body',
): string {
  if (unmet.actual !== undefined && unmet.limit !== undefined) {
    if (field === 'title')
      return mt('unmetLongTitle', { actual: unmet.actual, limit: unmet.limit });
    if (field === 'summary')
      return mt('unmetLongSummary', { actual: unmet.actual, limit: unmet.limit });
    if (field === 'body') return mt('unmetLongBody', { actual: unmet.actual, limit: unmet.limit });
    return mt('unmetTooManyTags', { actual: unmet.actual, limit: unmet.limit });
  }
  return mt('unmetGeneric', { content: unmet.content });
}

export function unmetActionLabel(
  unmet: MemoryUnmet,
  field: 'title' | 'summary' | 'tags' | 'body',
  targetLimit?: number,
): string {
  const limit = targetLimit ?? unmet.limit;
  if (limit !== undefined) {
    return field === 'tags' ? mt('unmetTrimTags', { limit }) : mt('unmetShorten', { limit });
  }
  return mt('unmetFix');
}

/**
 * Compute the effective shorten target when both a memory length limit and a
 * platform hard limit apply: `Math.min(memoryLimit, platformLimit)`.
 */
export function effectiveShortenTarget(
  memoryLimit: number | undefined,
  platformLimit: number | null | undefined,
): number | undefined {
  if (memoryLimit !== undefined && platformLimit !== null && platformLimit !== undefined) {
    return Math.min(memoryLimit, platformLimit);
  }
  return memoryLimit ?? platformLimit ?? undefined;
}

/**
 * Format the collapsed summary label for `Sources` in Bot/Conversation replies.
 * Handles `memory_sent` whether it is a `number` or `MemoryUse[]`.
 */
export function formatSourcesSummary(input: {
  uses?: readonly MemoryUse[] | undefined;
  sent?: number | readonly MemoryUse[] | undefined;
}): {
  usedMemories: MemoryUse[];
  usedFiles: MemoryUse[];
  sentItems: MemoryUse[];
  sentCount: number;
  label: string;
} | null {
  const uses = input.uses ?? [];
  const usedMemories = uses.filter((u) => u.kind === 'memory');
  const usedFiles = uses.filter((u) => u.kind !== 'memory');
  const usedIds = new Set(usedMemories.map((u) => u.id));
  const sentList: readonly MemoryUse[] =
    input.sent === undefined || typeof input.sent === 'number' ? [] : input.sent;
  const sentItems = sentList.filter((u) => u.kind === 'memory' && !usedIds.has(u.id));
  const sentCount =
    typeof input.sent === 'number'
      ? Math.max(0, input.sent - usedMemories.length)
      : sentItems.length;

  if (usedMemories.length === 0 && usedFiles.length === 0 && sentCount === 0) return null;

  const parts: string[] = [];
  if (usedMemories.length > 0) {
    parts.push(
      usedMemories.length === 1
        ? mt('sourcesUsedOne')
        : mt('sourcesUsedMany', { count: usedMemories.length }),
    );
    if (sentCount > 0) parts.push(mt('sourcesAlso', { count: sentCount }));
  } else if (sentCount > 0) {
    parts.push(
      sentCount === 1 ? mt('sourcesOnlyOne') : mt('sourcesOnlyMany', { count: sentCount }),
    );
  }
  if (usedFiles.length > 0) {
    parts.push(
      usedFiles.length === 1 ? mt('oneSource') : mt('manySources', { count: usedFiles.length }),
    );
  }

  return {
    usedMemories,
    usedFiles,
    sentItems,
    sentCount,
    label: parts.join(' · '),
  };
}
