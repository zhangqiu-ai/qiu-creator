import type { BotCard, BotCardOf, BotChange, BotWork } from '@qiu-creator/contracts';
import { lineChanges, splitLines } from '@qiu-creator/domain';
import { z } from 'zod';
import type { AiChatTool } from '../../ai/provider.js';
import { USED_MEMORY_PROPERTY } from '../../memory/prompt.js';
import { countChars } from './read-tools.js';

/** Ends a turn: says which results go under the words as cards. */
export const REPLY_TOOL = 'reply_cards';
const KINDS = [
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
const ReplySchema = z.object({
  cards: z
    .array(
      z.object({
        from: z.string(),
        kind: z.enum(KINDS).optional().catch(undefined),
        pick: z.array(z.string()).optional().catch(undefined),
      }),
    )
    .catch([]),
  next: z.array(z.string()).catch([]),
  used_memory: z.array(z.string()).catch([]),
});
export type ReplyInput = z.output<typeof ReplySchema>;
export const replyInput = (input: unknown): ReplyInput =>
  ReplySchema.catch({ cards: [], next: [], used_memory: [] }).parse(input);

export function replyTool(memories: boolean): AiChatTool {
  return {
    name: REPLY_TOOL,
    description: [
      '和最後的回覆文字一起呼叫，只呼叫一次：指定回覆下面放哪些卡片。標題和數字由 Mac 填。只是聊天就不用呼叫。',
      'works 作品清單，groups 各組數量，dates 各項目上次更新，platforms 平台資料，choices 請作者選一件，stats 數字，assets 素材，reminders 提醒，memories 記憶。',
      '放對回答有用的，通常一張。只回答其中幾件時用 pick 挑出來。改了什麼和確認卡會自動顯示，不用放。',
    ].join('\n'),
    schema: {
      type: 'object',
      properties: {
        cards: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from: { type: 'string', description: '工具結果的 ref，例如 r2' },
              kind: { type: 'string', enum: [...KINDS] },
              pick: {
                type: 'array',
                items: { type: 'string' },
                description: '只放這幾件：作品 id，或分組、項目的名稱。省略就是全部',
              },
            },
            required: ['from'],
            additionalProperties: false,
          },
        },
        next: {
          type: 'array',
          items: { type: 'string' },
          description: '最多三句作者可能接著說的話，用作者的口吻，例如「這週發了什麼」。沒有就省略',
        },
        ...(memories ? { used_memory: USED_MEMORY_PROPERTY } : {}),
      },
      required: memories ? ['used_memory'] : [],
      additionalProperties: false,
    },
  };
}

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
  wanted: ReplyInput['cards'],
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

/** Without a word from the model: the works the reply names, from the last result that has them. */
export function fitting(text: string, results: ReadonlyMap<string, readonly BotCard[]>): BotCard[] {
  for (const cards of [...results.values()].reverse())
    for (const card of cards) {
      if (card.kind !== 'works') continue;
      const named = card.items.filter((w) => w.title !== '' && text.includes(w.title));
      const shown = only(
        card,
        named.map((w) => w.id),
      );
      if (named.length > 0 && shown !== null) return [shown];
    }
  return [];
}

/** Passages of a diff one card carries. */
const PASSAGES = 24;
const PASSAGE = 400;

export function editCard(
  work: BotWork,
  change: BotChange,
  { before, after }: { before: string; after: string },
): BotCardOf<'edit'> {
  const [from, to] = [splitLines(before), splitLines(after)];
  const diff: BotCardOf<'edit'>['diff'] = [];
  let truncated = false;
  const add = (op: 'same' | 'removed' | 'added', lines: readonly string[]): void => {
    const text = lines.join('\n').trim();
    if (text === '') return;
    if (diff.length >= PASSAGES || text.length > PASSAGE) truncated = true;
    if (diff.length < PASSAGES) diff.push({ op, text: text.slice(0, PASSAGE) });
  };
  let shown = 0;
  for (const c of lineChanges(from, to)) {
    // The line before, to see where it is. One the last change took away did not stay.
    const context = from.slice(shown, c.base_start).findLast((l) => l.trim() !== '');
    if (context !== undefined) add('same', [context]);
    shown = c.base_end;
    add('removed', c.removed);
    add('added', c.added);
  }
  return {
    kind: 'edit',
    work,
    change,
    diff,
    truncated,
    chars_before: countChars(before),
    chars_after: countChars(after),
  };
}
