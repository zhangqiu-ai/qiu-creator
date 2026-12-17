import type { MemoryItem, MemoryScope } from '@qiu-creator/contracts';

/** What one request may carry (memory architecture v3, 7.2). */
export const MEMORY_MAX_ITEMS = 60;
export const MEMORY_MAX_CHARS = 6000;

const NARROW_FIRST: readonly MemoryScope[] = ['session', 'work', 'project', 'personal'];
const BASIS: readonly MemoryItem['basis'][] = ['explicit', 'verified_result', 'inferred'];
const HARD = /\d+\s*(?:字|個|个|條|条|句)|不要|不得|禁止|必須|必须|一律|只能/u;

export interface MemorySelection {
  /** In the order they are written: narrow to wide, newest first. */
  items: MemoryItem[];
  /** How many were left out for want of room. */
  omitted: number;
}

/**
 * Every memory the caller may see, up to the room there is. Nothing is left
 * out for not matching the words: 「寫得口語一點」 matters to a request that
 * says neither. Only when they do not all fit does the order decide.
 */
export function selectMemories(
  eligible: readonly MemoryItem[],
  options: {
    /** Guesses are for talking, not for tasks that write by themselves. */
    inferred: boolean;
    /** Ids by how well they match the request, best first. */
    ranked: readonly string[];
  },
): MemorySelection {
  // What was done is history, not something to keep to.
  const fit = eligible.filter(
    (i) => i.kind !== 'experience' && (options.inferred || i.basis !== 'inferred'),
  );
  const place = new Map(options.ranked.map((id, i) => [id, i]));
  const rank = (i: MemoryItem): number[] => [
    i.kind === 'constraint' || HARD.test(i.content) ? 0 : 1,
    NARROW_FIRST.indexOf(i.scope),
    BASIS.indexOf(i.basis),
    place.get(i.id) ?? place.size,
  ];
  const newer = (a: MemoryItem, b: MemoryItem): number =>
    b.valid_from.localeCompare(a.valid_from) || a.id.localeCompare(b.id);
  const byRank = [...fit].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    const at = x.findIndex((n, i) => n !== y[i]);
    return at < 0 ? newer(a, b) : (x[at] ?? 0) - (y[at] ?? 0);
  });
  const items: MemoryItem[] = [];
  let room = MEMORY_MAX_CHARS;
  for (const item of byRank) {
    if (items.length === MEMORY_MAX_ITEMS) break;
    if (item.content.length > room) continue;
    room -= item.content.length;
    items.push(item);
  }
  return {
    items: items.sort(
      (a, b) => NARROW_FIRST.indexOf(a.scope) - NARROW_FIRST.indexOf(b.scope) || newer(a, b),
    ),
    omitted: fit.length - items.length,
  };
}
