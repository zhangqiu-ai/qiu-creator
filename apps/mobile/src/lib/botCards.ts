import type { Platform, PublishCopy } from '@qiu-creator/contracts';
import { copyTexts, type CopySource } from './copyField.ts';

/*
 * What the Bot's cards show (QC-286). These are the phone's own view models: the card contract
 * from the service is not fixed yet, and when it is, a thin mapper turns it into these. Every
 * word and number on a card comes from the service's tool results, never from the model.
 */
export type CardWorkKind = 'article' | 'image' | 'video';

/** What a work's thumbnail needs: its version, or null for the kind's icon. */
export type CardCover = { version: string } | null;

export interface CardWork {
  id: string;
  title: string;
  kind: CardWorkKind;
  /** The line under the title, e.g. 「視頻 · 廚房實驗」, already in the interface language. */
  note: string;
  cover?: CardCover;
  /** A second line (when it was published, or its status and last edit); '' for none. */
  sub: string;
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

/** A card's rows of what was done: each one is done, undone, failed or still to do. */
export type DidState = 'ok' | 'undone' | 'fail' | 'todo';
export type DidAction = 'view' | 'undo' | 'redo' | 'retry' | 'history';

/** The shape of a step of a 做了什麼 card that decides its buttons. */
export interface StepFacts {
  state: 'done' | 'failed' | 'undone' | 'todo';
  can_undo: boolean;
  can_retry: boolean;
  from_revision: string | null;
  to_revision: string | null;
}

export function didState(step: Pick<StepFacts, 'state'>): DidState {
  switch (step.state) {
    case 'done':
      return 'ok';
    case 'failed':
      return 'fail';
    default:
      return step.state;
  }
}

/**
 * What a step offers: 看改動 when it wrote text, 撤銷 or 重做 while the same thing was not
 * changed later (else the work's history), 重試 for a failed step that can be tried alone.
 */
export function stepActions(step: StepFacts): readonly DidAction[] {
  switch (step.state) {
    case 'done':
      return [
        ...(step.from_revision !== null && step.to_revision !== null ? (['view'] as const) : []),
        step.can_undo ? 'undo' : 'history',
      ];
    case 'undone':
      return [step.can_undo ? 'redo' : 'history'];
    case 'failed':
      return step.can_retry ? ['retry'] : [];
    default:
      return [];
  }
}

/**
 * What a confirmation card is now: a pending one past its time is `expired` even before the
 * service says so; the other states are as the service gave them.
 */
export function confirmationPhase(
  card: {
    state: 'pending' | 'confirmed' | 'cancelled' | 'expired' | 'replaced' | 'failed';
    expires_at: string;
  },
  nowMs: number,
): 'pending' | 'confirmed' | 'cancelled' | 'expired' | 'replaced' | 'failed' {
  if (card.state === 'pending' && Date.parse(card.expires_at) <= nowMs) return 'expired';
  return card.state;
}

/** The cards a reply shows. A reply without `cards` (older service) shows none of its own. */
export function cardsOf<T>(task: { cards?: readonly T[] | undefined }): readonly T[] {
  return task.cards ?? [];
}

/** Whether to draw the old confirmation and results blocks: only without cards. */
export function usesLegacyBlocks(task: { cards?: readonly unknown[] | undefined }): boolean {
  return task.cards === undefined;
}

/** What picking a choice does: the next message carries the picked work's id. */
export function pickedWorkId(work: { id: string }): string {
  return work.id;
}

/** `missing` of a platform, as words for the interface language. */
export function missingWords(
  missing: readonly string[],
  word: (key: string) => string,
): readonly string[] {
  return missing.map(word);
}
