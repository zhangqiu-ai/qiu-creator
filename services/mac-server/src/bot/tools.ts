import type { BotSendRequest, MemoryScope } from '@qiu-creator/contracts';
import type { MemoryService, Turn } from '../memory/service.js';
import type { ReminderPending } from './reminder-tools.js';
import type { SchedulePending } from './agent/schedule-tools.js';
import { ServiceError } from '../errors.js';

export type Pending =
  | { kind: 'reminder'; data: ReminderPending }
  | { kind: 'memory'; data: MemoryChange }
  | { kind: 'schedule'; data: SchedulePending }
  /** Changes nobody clearly asked for (QC-285): the calls as the model made them. */
  | { kind: 'call'; data: PendingCall };
export interface PendingCall {
  /** All of them for one work: several changes to it are one card. */
  calls: {
    name: string;
    input: unknown;
    /** The AI job it came from. */
    from: string;
    /** What the tool worked out for the card (`Preview.fixed`). */
    fixed?: unknown;
  }[];
  work: string | null;
  /** The revision it was written for. */
  base?: string | undefined;
}
type MemoryChange =
  | { op: 'remember'; scope: MemoryScope; content: string }
  | { op: 'correct'; id: string; revision: number; content: string }
  | { op: 'forget'; id: string; revision: number };
export function language(input: Pick<BotSendRequest, 'language' | 'interface_language'>) {
  return input.language && input.language !== 'follow'
    ? input.language
    : (input.interface_language ?? 'zh-Hant');
}
export function translate(input: Pick<BotSendRequest, 'language' | 'interface_language'>) {
  const lang = language(input);
  return (traditional: string, simplified: string, en: string) =>
    lang === 'en' ? en : lang === 'zh-Hans' ? simplified : traditional;
}
/** The author said yes: does it and gives the memory's id. */
export function confirmMemory(m: MemoryService, turn: Turn, change: MemoryChange): string {
  const stale = () => new ServiceError(409, 'revision_conflict', 'Memory or scope changed');
  if (turn.memory_mode === 'read_only' || turn.memory_mode === 'off') throw stale();
  let id: string;
  if (change.op === 'remember') id = m.rememberBot(turn, change.scope, change.content);
  else {
    id = change.id;
    if (!m.eligible(turn).some((i) => i.id === id && i.revision === change.revision)) throw stale();
    m.apply(change);
  }
  const current = m.eligible(turn).find((i) => i.id === id);
  if (change.op === 'forget' ? current : current?.content !== change.content) throw stale();
  return id;
}
