import type { WorkListItem } from '@qiu-creator/contracts';

/*
 * What a library card says, kept apart from how it looks so it can be tested without React
 * Native.
 */

const plain = (name: string) => name.trim().replace(/^#/u, '').toLocaleLowerCase();

/** The work's tags without the ones that only repeat the name of a project it is in. */
export function cardTags(tags: readonly string[], projectNames: readonly string[]): string[] {
  const known = new Set(projectNames.map(plain));
  return tags.filter((tag) => plain(tag) !== '' && !known.has(plain(tag)));
}

/**
 * The card's one line of text under the title. While searching it is the passage that matched.
 * Otherwise only a work without a cover gets one: a cover already says what the work is.
 */
export function cardSnippet(
  item: Pick<WorkListItem, 'title' | 'excerpt' | 'match_excerpt'>,
  { hasCover, searching }: { hasCover: boolean; searching: boolean },
): string | null {
  if (hasCover && !searching) return null;
  const text = (item.match_excerpt ?? item.excerpt)?.trim() ?? '';
  return text === '' || text === item.title.trim() ? null : text;
}
