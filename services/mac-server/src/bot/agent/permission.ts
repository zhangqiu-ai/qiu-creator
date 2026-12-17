import { asked, declined, keepsTitle, requireQuote, type Kind } from './authorize.js';
import { meant, type Known, type Named } from './target.js';
import { ToolError, type Tool, type ToolContext } from './tool.js';

/**
 * Whether a change is made at once (`do`) or shown to the author first (`ask`);
 * throws when they said not to, or never said what the model claims they did.
 * Level `confirm` always asks by itself.
 */
export function permission(tool: Tool, input: unknown, ctx: ToolContext): 'do' | 'ask' {
  const words = ctx.asked;
  const { author_words, title } = input as { author_words: string; title?: string };
  requireQuote(author_words, words);
  const kind: Kind = tool.kind?.(input) ?? 'edit';
  if (kind === 'remind' || kind === 'memory') {
    if (declined(words, kind === 'remind' ? /提醒|通知|叫我|喊我|remind/u : /记|remember/u))
      throw new ToolError('作者說了不要，沒有執行。照作者的意思回答。');
    return 'do';
  }
  if (tool.level === 'confirm') return 'do';
  const { asked: said, clauses } = asked(words, kind);
  if (said === 'no')
    throw new ToolError('作者說了不要改，沒有執行。只回答，需要時把建議寫在回覆裡。');
  if (kind === 'edit' && title !== undefined && keepsTitle(words))
    throw new ToolError('作者說了標題不要動，沒有執行。不要給 title，只改其他部分。');
  if (said === 'unsure' || tool.within?.(input, clauses.join('')) === false) return 'ask';
  const target = tool.target?.(input) ?? null;
  if (target === null) return 'do';
  const [id, known] =
    'work' in target ? [target.work, works(ctx)] : [target.reminder, reminders(ctx)];
  return meant(id, words, clauses, known) ? 'do' : 'ask';
}

function works(ctx: ToolContext): Known {
  const last = ctx.history.at(-1);
  return {
    all: ctx.works.dated({}).map(({ id, title }) => ({ id, title })),
    open: ctx.openWork,
    found: ctx.found,
    last: last?.work_id ?? undefined,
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
    found: [],
    last: all.length === 1 ? only?.id : last,
    shown:
      ctx.history.at(-1)?.cards?.flatMap((c): Named[] => (c.kind === 'reminders' ? c.items : [])) ??
      [],
  };
}
