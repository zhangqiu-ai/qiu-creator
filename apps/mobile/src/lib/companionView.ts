import type { ConversationMessage } from '@qiu-creator/contracts';

/** What a quick action's own message says, when it was sent with no words of its own. */
export type CommandWords =
  | { kind: 'chip'; command: 'polish' | 'shorten' | 'expand' | 'check_publish' }
  | { kind: 'tone'; tone: string }
  | { kind: 'prompt' }
  | { kind: 'extract'; fields: readonly string[]; optimize: boolean; summaryIsMp: boolean };

/**
 * The words for an author message with no text (a button sent it): the command's name,
 * with the field names the platform uses (摘要 on 公眾號, 描述 elsewhere). Null when the
 * message has words of its own or no command.
 */
export function commandWordsOf(message: ConversationMessage): CommandWords | null {
  if (message.role !== 'author' || message.text.trim() !== '') return null;
  const command = message.command;
  if (command === null) return null;
  switch (command.name) {
    case 'polish':
    case 'shorten':
    case 'expand':
    case 'check_publish':
      return { kind: 'chip', command: command.name };
    case 'tone':
      return { kind: 'tone', tone: command.tone ?? '' };
    case 'prompt':
      return { kind: 'prompt' };
    case 'extract':
      return {
        kind: 'extract',
        fields: command.fields ?? [],
        optimize: command.instruction === 'optimize',
        summaryIsMp: message.target.kind === 'variant' && message.target.platform === 'wechat_mp',
      };
  }
}

/** Where the list sits: near the end, a new reply keeps it there; scrolled up, it is left alone. */
export function isNearEnd(
  offset: number,
  viewHeight: number,
  contentHeight: number,
  slack = 80,
): boolean {
  return contentHeight - offset - viewHeight <= slack;
}

/**
 * Whether the list keeps following its end after a scroll event. Only the author's own
 * finger moves the answer: the list scrolling itself while its content grows (items
 * measured late) reports a position that is not "near the end" yet, and must not read
 * as the author scrolling up.
 */
export function followsEnd(previous: boolean, byAuthor: boolean, nearEnd: boolean): boolean {
  return byAuthor ? nearEnd : previous;
}

/**
 * What a reply's result card may say. `restorable` turning false does not say why (undone here, or
 * the work moved on since), so without our own undo the card only says it is not current.
 */
export function resultCardState(
  result: { restorable: boolean },
  undoneHere: boolean,
): 'live' | 'undone' | 'stale' {
  if (undoneHere) return 'undone';
  return result.restorable ? 'live' : 'stale';
}
