import type { BotCard, BotCardOf, BotChange, BotWork } from '@qiu-creator/contracts';
import { fold } from '../../memory/retrieval.js';
import { passages } from './passages.js';
import { countChars } from './read-tools.js';
import type { Wish } from './reply.js';

/** The card with only what was picked; null when nothing of it is left. */
function only(card: BotCard, pick: readonly string[] | undefined): BotCard | null {
  if (pick === undefined || pick.length === 0) return card;
  const works = (items: readonly BotWork[]): BotWork[] =>
    // In the order the answer has them.
    pick.flatMap((p) => items.find((w) => w.id === p || w.title === p) ?? []);
  switch (card.kind) {
    case 'works': {
      const items = works(card.items);
      return items.length === 0 ? null : { ...card, items, total: items.length };
    }
    case 'choices': {
      const items = works(card.items);
      return items.length === 0 ? null : { ...card, items };
    }
    case 'groups': {
      const rows = card.rows.filter((r) => pick.includes(r.name));
      return rows.length === 0
        ? null
        : { ...card, rows, total: rows.reduce((n, r) => n + r.count, 0) };
    }
    case 'dates': {
      const rows = card.rows.filter((r) => pick.includes(r.name));
      return rows.length === 0 ? null : { ...card, rows };
    }
    default:
      return card;
  }
}

/** The most cards of results one reply has. */
const SHOWN = 3;

/** The cards the model asked for, from what the tools really gave. */
export function picked(
  wanted: NonNullable<Wish['cards']>,
  results: ReadonlyMap<string, readonly BotCard[]>,
): BotCard[] {
  const out: BotCard[] = [];
  for (const { from, kind, pick } of wanted) {
    const found = results.get(from) ?? [];
    const card = kind === undefined ? found[0] : found.find((c) => c.kind === kind);
    const shown = card === undefined ? null : only(card, pick);
    if (shown === null) continue;
    const before = out.find((c) => c.kind === 'stats');
    if (shown.kind === 'stats' && before?.kind === 'stats') {
      before.rows = [...before.rows, ...shown.rows].slice(0, 3);
      continue;
    }
    // Choices and the list of the same works would say it twice.
    if (!out.some((c) => JSON.stringify(c) === JSON.stringify(shown)))
      out.push(structuredClone(shown));
  }
  return out.slice(0, SHOWN);
}

const NUMERALS = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
/** Whether the reply gives this number as a count. */
function counts(text: string, n: number): boolean {
  const word = NUMERALS[n];
  return (
    new RegExp(`(?<![\\d.:])${String(n)}(?![\\d.:%])`, 'u').test(text) ||
    (word !== undefined && new RegExp(`${word}(?:个|件|篇|条|支|部|组|项)`, 'u').test(text))
  );
}
/** 「你說的是哪一篇？」 */
const WHICH =
  /哪(?:一|几)?(?:篇|个|件|条|支|部)[^。！!\n]*[?？]\s*$|\bwhich (?:one|of)\b[^.!\n]*\?\s*$/u;
/** Nothing was found, or it cannot be done: what else was looked at is not the answer. */
const NOTHING =
  /没有?(?:找到|符合|查到|这)|(?:找|查)不到|\b(?:no|nothing|couldn't|could not) (?:\w+ )?f(?:ou|i)nd\b/u;

/** What one look-up has to show under this reply; `sure` when the reply speaks of it. */
function fit(
  text: string,
  cards: readonly BotCard[],
  open: string | undefined,
): { card: BotCard; sure: boolean } | null {
  // A sum beside the reply that gives it says nothing more.
  const card = cards.find((c) => c.kind !== 'choices' && c.kind !== 'stats');
  if (card === undefined) return null;
  const read = fold(text);
  const named = (name: string): boolean => name !== '' && read.includes(fold(name));
  switch (card.kind) {
    case 'works': {
      const titles = card.items.filter((w) => named(w.title));
      // 「發了 6 件，最近的是《甲》」 speaks of all six.
      if (titles.length > 0 && !(card.total > 1 && counts(read, card.total))) {
        const shown = only(
          card,
          titles.map((w) => w.id),
        );
        return shown === null ? null : { card: shown, sure: true };
      }
      if (titles.length === 0 && card.items.length === 1 && card.items[0]?.id === open) return null;
      return { card, sure: titles.length > 0 || counts(read, card.total) };
    }
    case 'groups':
    case 'dates':
      return card.rows.length === 0
        ? null
        : {
            card,
            sure:
              card.rows.some((r) => named(r.name)) ||
              ('total' in card && card.total > 0 && counts(read, card.total)),
          };
    default:
      return { card, sure: false };
  }
}

/**
 * The card a reply gets when the model said nothing about it: from the last
 * look-up the reply speaks of, else from the last one that gave something.
 * `open`: the work the author has in front of them, which needs no card.
 */
export function fitting(
  text: string,
  results: ReadonlyMap<string, readonly BotCard[]>,
  open?: string,
  /** Cards known before anything was looked up: only when the reply speaks of what they are about. */
  about: Readonly<Record<string, RegExp>> = {},
): BotCard[] {
  const read = fold(text);
  const asked = [...results].reverse();
  const found = asked.map(([, cards]) => cards);
  if (WHICH.test(read)) {
    const choices = found
      .flatMap((cards) => cards.filter((c) => c.kind === 'choices'))
      .find((c) => c.items.length > 1);
    if (choices) return [structuredClone(choices)];
  }
  const fits = asked.flatMap(([ref, cards]) => {
    const fits = fit(text, cards, open);
    const topic = about[ref];
    return fits === null || (topic !== undefined && !(fits.sure && topic.test(read))) ? [] : [fits];
  });
  const best = fits.find((f) => f.sure) ?? (NOTHING.test(read) ? undefined : fits[0]);
  return best === undefined ? [] : [structuredClone(best.card)];
}

export function editCard(
  work: BotWork,
  change: BotChange,
  { before, after }: { before: string; after: string },
): BotCardOf<'edit'> {
  return {
    kind: 'edit',
    work,
    change,
    ...passages(before, after),
    chars_before: countChars(before),
    chars_after: countChars(after),
  };
}
