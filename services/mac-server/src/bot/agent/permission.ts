import type { BotTask } from '@qiu-creator/contracts';
import { fold } from '../../memory/retrieval.js';
import {
  asked,
  bare,
  chosen,
  declined,
  keepsTitle,
  otherPart,
  requireQuote,
  wanted,
  type Kind,
} from './authorize.js';
import { meant, only, refers, type Known, type Named } from './target.js';
import { ToolError, type Tool, type ToolContext } from './tool.js';

/** Words that come with wanting to be reminded, or with something to remember. */
const ABOUT = {
  remind: /提醒|通知|叫我|喊我|闹钟|别忘|不要忘|remind|alarm/u,
  memory: /记|忘|偏好|习惯|喜欢|以后|一律|总是|每次|remember|forget|prefer|always/u,
} as const;

/**
 * Whether a change is made at once (`do`) or shown to the author first (`ask`);
 * throws when they said not to, or never said what the model claims they did.
 * Level `confirm` always asks by itself.
 */
export function permission(tool: Tool, input: unknown, ctx: ToolContext): 'do' | 'ask' {
  const words = ctx.asked;
  const { author_words, author_wants, title } = input as {
    author_words: string;
    author_wants?: 'do_now' | 'see_first' | 'unsure';
    title?: string;
  };
  requireQuote(author_words, words);
  const kind: Kind = tool.kind?.(input) ?? 'edit';
  if (kind === 'remind' || kind === 'memory') {
    if (declined(words, kind === 'remind' ? /提醒|通知|叫我|喊我|remind/u : /记|remember/u))
      throw new ToolError('作者說了不要，沒有執行。照作者的意思回答。');
    // A question about something else is no reason for such a card.
    const { asked: said } = asked(words, 'edit');
    if ((said === 'asks' || said === 'no') && !ABOUT[kind].test(fold(words)))
      throw new ToolError('作者沒有提到這件事，沒有執行，也沒有提出確認卡。直接回答作者問的。');
    return 'do';
  }
  if (tool.level === 'confirm') return 'do';
  const target = tool.target?.(input) ?? null;
  const [id, known] =
    target === null
      ? [null, null]
      : 'work' in target
        ? [target.work, works(ctx)]
        : [target.reminder, reminders(ctx)];
  // Both have to hold before anything is written without a card: the model
  // understood an order to do it now, and nothing but this one can be meant.
  // What follows only takes away from that.
  const now = author_wants === 'do_now' && (id === null || only(ctx.words, known, title) === id);
  if (now && kind === 'edit' && picksTitle(input, ctx)) return 'do';
  const { asked: said, clauses } = asked(words, kind, ctx.history.at(-1)?.text);
  if (said === 'no')
    throw new ToolError('作者說了不要改，沒有執行。只回答，需要時把建議寫在回覆裡。');
  if (said === 'asks')
    throw new ToolError(
      '作者是在問，沒有要求改，所以沒有執行，也沒有提出確認卡。直接回答；有建議就寫在回覆裡。',
    );
  if (kind === 'edit' && title !== undefined && keepsTitle(words))
    throw new ToolError('作者說了標題不要動，沒有執行。不要給 title，只改其他部分。');
  const part = said === 'unsure' && (kind === 'edit' || kind === 'fill') ? otherPart(words) : null;
  if (part !== null && (kind === 'edit' || !/描述|摘要|简介|description|summary/u.test(part)))
    throw new ToolError(
      `作者要改的是${part}，不是正文或標題，這個工具改不了，沒有執行，也不要用別的改動代替。描述和摘要可以用 platform_fill；標籤、狀態、封面、項目和分組現在還不能在這裡改：直接告訴作者，並說明要打開作品自己改。`,
    );
  if (!now || said === 'unsure') return 'ask';
  // What an order leaves out is in the one it goes on from, or in what is no order.
  const rest = clauses.reduce((text, c) => text.replace(c, ''), wanted(words));
  const around = (c: string, i: number): string[] =>
    known !== null && refers(c, words, known)
      ? [rest]
      : [...clauses.slice(0, i).reverse(), rest, ctx.history.at(-1)?.text ?? ''];
  // 「把《甲》改短，《乙》標題改成…」: each change needs an order for it, about that work.
  const ordered = (part: unknown): boolean =>
    clauses.some(
      (c, i) =>
        tool.within?.(part, c, around(c, i)) !== false &&
        (id === null || meant(id, words, c, clauses.slice(0, i), known)),
    );
  return (tool.parts?.(input) ?? [input]).every(ordered) ? 'do' : 'ask';
}

/** 「用第二個」 after a list of titles: exactly that title, for the work it was about. */
function picksTitle(input: unknown, ctx: ToolContext): boolean {
  const { work_id, title, edits, markdown } = input as {
    work_id: string;
    title?: string;
    edits?: unknown;
    markdown?: string;
  };
  const last = ctx.history.at(-1);
  const line = last === undefined ? null : chosen(ctx.words, last.reply);
  return (
    title !== undefined &&
    edits === undefined &&
    markdown === undefined &&
    line !== null &&
    bare(title) !== '' &&
    line.includes(bare(title)) &&
    work_id === (ctx.openWork ?? last?.work_id)
  );
}

/** The only work a turn changed, or else the only one it was about. */
function talkedOf(turn: BotTask): string | undefined {
  const cards = turn.cards ?? [];
  const of = (found: (string | null | undefined)[]): string[] => [
    ...new Set(found.filter((x) => x != null)),
  ];
  const changed = of(
    cards.flatMap((c) => (c.kind === 'edit' || c.kind === 'done' ? [c.work?.id] : [])),
  );
  const all = of([
    turn.work_id,
    ...cards.flatMap((c) => {
      if (c.kind === 'works' || c.kind === 'choices') return c.items.map((x) => x.id);
      if (c.kind === 'confirmation') return c.works.map((x) => x.id);
      return c.kind === 'platforms' ? [c.work.id] : [];
    }),
    ...changed,
  ]);
  const ids = changed.length > 0 ? changed : all;
  return ids.length === 1 ? ids[0] : undefined;
}

function works(ctx: ToolContext): Known {
  const last = ctx.history.at(-1);
  return {
    all: ctx.works.dated({}).map(({ id, title }) => ({ id, title })),
    open: ctx.openWork,
    last: last === undefined ? undefined : talkedOf(last),
    shown: (last?.cards ?? []).flatMap((c): Named[] =>
      c.kind === 'works' || c.kind === 'choices' ? c.items : [],
    ),
  };
}

function reminders(ctx: ToolContext): Known {
  const { goals, rules } = ctx.reminders.list(ctx.actor);
  const all = goals.filter((g) => g.status === 'active' && rules.some((r) => r.goal_id === g.id));
  const [only] = all;
  // 「改成七點」: the one the last turns were about.
  const last = ctx.history
    .flatMap((t) => {
      const text = JSON.stringify([t.text, t.reply, t.cards]);
      const about = all.filter((g) => text.includes(g.title));
      return about.length === 0 ? [] : [about.length === 1 ? about[0]?.id : undefined];
    })
    .at(-1);
  return {
    all,
    open: undefined,
    last: all.length === 1 ? only?.id : last,
    shown:
      ctx.history.at(-1)?.cards?.flatMap((c): Named[] => (c.kind === 'reminders' ? c.items : [])) ??
      [],
  };
}
