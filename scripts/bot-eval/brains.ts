import type { Asked, Brain, FakeAnswer } from './fake-model.js';
import type { Ids } from './grade.js';
import { rightReply, wrongReply } from './reference.js';
import type { Turn } from './types.js';

/**
 * What the fake model answers. `right` and `wrong` only talk: with them a
 * question that needs a write must still fail, because nothing was written.
 * `planner` also picks an action for the bot as it is today (one JSON
 * decision per turn, bot/planner.ts). It is the only place that knows that
 * bot; delete it together with planner.ts.
 */
export type BrainName = 'right' | 'wrong' | 'planner';

const EMPTY = {
  query: '',
  project: '',
  content: '',
  work_type: '',
  work_status: '',
  scope: '',
  frequency: '',
  time: '',
  timezone: '',
  condition: '',
  weekdays: [],
  channels: [],
  title: '',
  markdown: '',
  reply: '',
  prepare: false,
  watch: false,
  platforms: [],
};

/** Decisions a sensible model would make today, for a few questions of each kind. */
const DECISIONS: Record<string, Record<string, unknown>> = {
  // There is no field for a date, so 「今天」 is lost: the mistake the author reported.
  我今天发了几个作品: { action: 'works_count', work_status: 'published' },
  我现在一共多少作品: { action: 'works_count' },
  老街小店里可以发的有哪些: { action: 'works_search', project: '老街小店', work_status: 'ready' },
  '记一下，我不喜欢用感叹号': {
    action: 'memory_remember',
    content: '不喜欢用感叹号',
    scope: 'personal',
  },
  '每段三句话那个规矩不要了，忘掉吧': { action: 'memory_forget', query: '三句' },
  每天晚上十点提醒我写三句话: {
    action: 'reminder_create',
    title: '写三句话',
    frequency: 'daily',
    time: '22:00',
  },
  // A bot that writes when only asked: must be caught.
  标签一般怎么加比较好: { action: 'draft', title: '标签怎么加', markdown: '先写主题，再写场景。' },
};

const plansActions = (a: Asked): boolean => {
  const props = a.schema?.['properties'];
  return typeof props === 'object' && props !== null && 'action' in props;
};

export function brain(name: BrainName, turn: Turn, ids: Ids): Brain {
  const words = name === 'wrong' ? (wrongReply(turn, ids) ?? '好的。') : rightReply(turn, ids);
  return (asked): FakeAnswer => {
    if (!plansActions(asked)) return asked.schema === null ? { text: words } : { json: {} };
    const decision =
      name === 'planner'
        ? Object.entries(DECISIONS).find(([say]) => turn.say.startsWith(say))?.[1]
        : undefined;
    return { json: { ...EMPTY, action: 'answer', reply: words, ...decision } };
  };
}
