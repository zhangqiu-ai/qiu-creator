import type { BotCardOf, Platform, PublishCopy, PublishField } from '@qiu-creator/contracts';
import { copySourceOf, copyTexts, type CopySource } from './copyField.ts';
import { platformsForWorkType } from './format.ts';

/*
 * What the Bot's cards show (QC-286). Every word and number on a card comes from the service's
 * tool results, never from the model; the types are the contract's (`BotCard`).
 */

/** A list of works starts with this many; `total` of the card says how many there are in all. */
export const WORKS_FIRST = 5;

/** A work list shows the first few; `canExpand` when there are more of them in the card. */
export function visibleWorks<T>(
  items: readonly T[],
  expanded: boolean,
  first: number = WORKS_FIRST,
): { shown: readonly T[]; canExpand: boolean } {
  const canExpand = items.length > first;
  return { shown: expanded || !canExpand ? items : items.slice(0, first), canExpand };
}

/** One platform's data as the panel shows it: what there is, and what is still missing. */
export interface PanelPlatform {
  platform: Platform;
  title: string;
  /** The platform's description; '' where it has none or nothing is written. */
  summary: string;
  tags: readonly string[];
  missing: readonly PanelMissing[];
}
export type PanelMissing = 'title' | 'summary' | 'tags' | 'cover' | 'body' | 'images';

/** What each copy button on a platform's panel puts on the clipboard ('' = off). */
export function panelCopies(
  data: PanelPlatform,
  format: (source: CopySource) => PublishCopy,
): PublishCopy {
  return copyTexts(
    { title: data.title, summary: data.summary === '' ? null : data.summary, tags: data.tags },
    format,
  );
}

/** The panel's platforms from a `platforms` card of a reply. */
export function panelFromCard(card: BotCardOf<'platforms'>): PanelPlatform[] {
  return card.platforms.map((p) => ({
    platform: p.platform,
    title: p.title,
    summary: p.summary ?? '',
    tags: p.tags,
    missing: p.missing,
  }));
}

/** The pieces of a platform as the work gives them (`VariantView` fields that matter here). */
export interface PanelView {
  platform: Platform;
  title: string;
  summary: string | null;
  summary_max_chars: number | null;
  tags: readonly string[];
  completion?: { missing: readonly PublishField[] } | undefined;
}

/**
 * The panel's platforms for a work read from the platform views: every platform the work type
 * publishes on is listed, those with nothing written too, each with what it still lacks.
 */
export function panelFromViews(input: {
  workType: 'article' | 'image' | 'video' | 'mixed';
  /** The work's own description (an image or video work's text). */
  description: string;
  views: readonly PanelView[];
}): PanelPlatform[] {
  const out: PanelPlatform[] = [];
  for (const platform of platformsForWorkType(input.workType)) {
    const view = input.views.find((v) => v.platform === platform);
    if (view === undefined) continue;
    const source = copySourceOf({
      workType: input.workType,
      platform,
      platformHasSummary: view.summary_max_chars !== null,
      title: view.title,
      variantSummary: view.summary ?? '',
      workDescription: input.description,
      tags: view.tags,
    });
    const summary = source.summary ?? '';
    const missing: PanelMissing[] = [];
    if (source.title.trim() === '') missing.push('title');
    if (source.summary !== null && summary.trim() === '') missing.push('summary');
    if (source.tags.length === 0) missing.push('tags');
    if (view.completion?.missing.includes('cover') === true) missing.push('cover');
    out.push({ platform, title: source.title, summary, tags: source.tags, missing });
  }
  return out;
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

/** An edit card already shows what changed, so it offers 撤銷, 重做 or the history, not 看改動. */
export function editActions(step: StepFacts): readonly DidAction[] {
  return stepActions(step).filter((action) => action !== 'view');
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

/**
 * The text of a change confirmation: 「old」 / →「new」 pairs, single 「刪掉…」 / 「加上…」 lines and
 * plain notes (「另外還有 4 處沒有列出」). Null when it is not that shape.
 */
export function parseChanges(text: string): { places: string[]; notes: string[] } | null {
  const lines = text.split('\n');
  const places: string[] = [];
  const notes: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const next = lines[i + 1];
    if (line.startsWith('「') && next?.startsWith('→「') === true) {
      places.push(line + '\n' + next);
      i += 1;
    } else if (/^(刪掉|删掉|加上|Remove|Add)\b/u.test(line) || /^(刪掉|删掉|加上)「/u.test(line)) {
      places.push(line);
    } else if (line.includes('→') && !line.startsWith('→')) {
      places.push(line);
    } else if (line.trim() !== '') {
      notes.push(line);
    }
  }
  return places.length === 0 ? null : { places, notes };
}
