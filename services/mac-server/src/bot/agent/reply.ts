import type { BotCard } from '@qiu-creator/contracts';
import { z } from 'zod';
import { fold } from '../../memory/retrieval.js';
import { bare } from './authorize.js';

/**
 * An answer is what the author reads and, if the model wants other cards or has
 * something to suggest, one last line for the Mac: `§§` and JSON. Both come in
 * the same output, so the words stream at once and nothing is asked a second
 * time (QC-289: picking cards apart took 29% of the time). Without the line,
 * or with one that cannot be read, the Mac picks the cards itself (cards.ts).
 */
export const MARK = '§§';
/** Where the last line begins, with what a model may put around it. */
const LAST_LINE = /\s*(?:```[a-z]*\s*)?§§\s*\{/u;
/** A last line without its mark, only looked for once the answer is complete. */
const UNMARKED = /\s*\n(?:```[a-z]*\s*)?\{\s*"(?:cards|next|used_memory)"\s*:/u;
/** May still turn out to be the start of the last line. */
const PENDING = /\s*(?:```[a-z]*\s*)?§{0,2}\s*$/u;

/** What can be shown of an answer that is still being written. Never gets shorter. */
export function visible(written: string): string {
  const at = written.search(LAST_LINE);
  return at >= 0 ? written.slice(0, at) : written.replace(PENDING, '');
}

export const KINDS = [
  'works',
  'groups',
  'dates',
  'platforms',
  'choices',
  'stats',
  'assets',
  'reminders',
  'memories',
] as const;
const WishSchema = z.object({
  /** Missing: the Mac picks. Empty: no card. */
  cards: z
    .array(
      z.object({
        from: z.string(),
        kind: z.enum(KINDS).optional().catch(undefined),
        pick: z.array(z.string()).optional().catch(undefined),
      }),
    )
    .optional()
    .catch(undefined),
  next: z.array(z.string()).catch([]),
  used_memory: z.array(z.string()).catch([]),
});
export type Wish = z.output<typeof WishSchema>;

export interface Answer {
  text: string;
  wish: Wish | null;
  /** The words are complete even when the answer was cut off: the last line had begun. */
  whole: boolean;
}

/** The finished answer, apart: words for the author, and the wish if it can be read. */
export function parted(written: string): Answer {
  const marked = written.search(LAST_LINE);
  const at = marked >= 0 ? marked : written.search(UNMARKED);
  if (at < 0)
    return { text: written.replace(/\s*§{1,2}\s*$/u, '').trim(), wish: null, whole: false };
  const rest = written.slice(at);
  const json = rest.slice(rest.indexOf('{'), rest.lastIndexOf('}') + 1);
  let wish: Wish | null = null;
  try {
    wish = WishSchema.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    // Cut off or badly written: as if it were not there.
  }
  return { text: written.slice(0, at).trim(), wish, whole: true };
}

/**
 * What no tool does, so a button for it would lead nowhere: what happens on the
 * platforms, the web, deleting, and what a work is filed under. QC-287 brings
 * tools for the last group; take it out here then.
 */
/** What no tool does. A suggestion with any of it is left out, even when the rest could be done. */
const CANNOT = [
  // platform_fill fills titles, descriptions and tags; a cover is chosen by the author.
  /封面|配图|cover/u,
  /播放|点赞|阅读量|浏览量|评论|粉丝|涨粉|流量|数据|views|likes|comments|analytics/u,
  /发布到|发到|发出去|(?:帮我|现在|直接|立即)发布|上架|上网|联网|网上|publish (?:it|this|now|to)|search the web/u,
  /(?:改|标|设|换|更新)[^，,]{0,6}(?:状态|草稿|审阅|待发布|已发布)|状态(?:改|标|设|换)|(?:删|移|归|放|分)[^，,]{0,10}(?:[这那]篇|作品|文章|回收站|项目|分组|系列)|新建项目/u,
];
/** What the buttons of a card that shows a change already do. */
const ON_CARD =
  /^(?:确认|取消|撤销|撤回|还原|恢复原|保持原|不用改|就这样|重做|confirm|cancel|undo|revert|keep)/u;

/** The suggestions worth a button. `said`: what the author just wrote. */
export function suggestions(
  wanted: readonly string[],
  cards: readonly BotCard[],
  said: string,
): string[] {
  // The card asks; its buttons are the next step.
  if (
    cards.some((c) => c.kind === 'choices' || (c.kind === 'confirmation' && c.state === 'pending'))
  )
    return [];
  const changed = cards.some((c) => c.kind === 'edit' || c.kind === 'done');
  const shown = new Set(
    cards.flatMap((c) =>
      c.kind === 'works'
        ? c.items.map((w) => bare(w.title))
        : c.kind === 'groups' || c.kind === 'dates'
          ? c.rows.map((r) => bare(r.name))
          : [],
    ),
  );
  const out = new Map<string, string>();
  for (const one of wanted) {
    const text = one.trim().slice(0, 60);
    const key = bare(text);
    const read = fold(text);
    if (key === '' || key === bare(said) || shown.has(key)) continue;
    if (CANNOT.some((c) => c.test(read)) || (changed && ON_CARD.test(read))) continue;
    if (!out.has(key)) out.set(key, text);
  }
  return [...out.values()].slice(0, 3);
}
