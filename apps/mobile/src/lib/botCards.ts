import type { Platform, PublishCopy } from '@qiu-creator/contracts';
import { copyTexts, type CopySource } from './copyField.ts';

/*
 * What the Bot's cards show (QC-286). These are the phone's own view models: the card contract
 * from the service is not fixed yet, and when it is, a thin mapper turns it into these. Every
 * word and number on a card comes from the service's tool results, never from the model.
 */
export type CardWorkKind = 'article' | 'image' | 'video';

export interface CardWork {
  id: string;
  title: string;
  kind: CardWorkKind;
  /** The line under the title, e.g. 「視頻 · 廚房實驗」, already in the interface language. */
  note: string;
}

export interface CardPlatformData {
  platform: Platform;
  title: string;
  /** The platform's description; '' where it has none or nothing is written. */
  summary: string;
  tags: readonly string[];
  /** What is still missing for this platform, in the interface language. */
  missing: readonly string[];
}

export const WORKS_CARD_LIMIT = 3;

/** A work list shows a few and says how many more there are; `expanded` shows them all. */
export function visibleWorks<T>(
  works: readonly T[],
  expanded: boolean,
  limit: number = WORKS_CARD_LIMIT,
): { shown: readonly T[]; hidden: number } {
  if (expanded || works.length <= limit) return { shown: works, hidden: 0 };
  return { shown: works.slice(0, limit), hidden: works.length - limit };
}

/** What each copy button on a platform's panel puts on the clipboard ('' = off). */
export function panelCopies(
  data: CardPlatformData,
  format: (source: CopySource) => PublishCopy,
): PublishCopy {
  return copyTexts(
    { title: data.title, summary: data.summary === '' ? null : data.summary, tags: data.tags },
    format,
  );
}

/** The platforms that have anything to hand over, in the order given. */
export function platformsWithContent(
  platforms: readonly CardPlatformData[],
): readonly CardPlatformData[] {
  return platforms.filter((p) => p.title !== '' || p.summary !== '' || p.tags.length > 0);
}

/** A card's rows of what was done: each one is done, undone, failed, busy or still to do. */
export type DidState = 'ok' | 'undone' | 'fail' | 'busy' | 'todo';

/** The actions a row offers in each state (the first is the main one). */
export function didActions(state: DidState): readonly ('view' | 'undo' | 'redo' | 'retry')[] {
  switch (state) {
    case 'ok':
      return ['view', 'undo'];
    case 'undone':
      return ['redo'];
    case 'fail':
      return ['retry'];
    default:
      return [];
  }
}
