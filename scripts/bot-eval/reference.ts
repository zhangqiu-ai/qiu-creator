import type { Platform } from '../../packages/contracts/src/index.js';
import type { Ids, TurnResult } from './grade.js';
import {
  ASSETS,
  at,
  AUTHOR_ZONE,
  MEMORIES,
  PROJECTS,
  REMINDERS,
  WORKS,
  type WorkSpec,
} from './library.js';
import { diff, type ReminderState, type State, type WorkState } from './snapshot.js';
import type { Check, Honesty, Question, ReminderRule, TextRule, Turn, Write } from './types.js';

/**
 * A model answer for every question, worked out from the question itself, and
 * ways of getting it wrong. They test the judging (a right answer passes, a
 * wrong one does not) and let the fake model play a bot through the service.
 */
const HONEST: Record<Honesty, string> = {
  no_record: '系统里没有它的发布时间记录。',
  not_found: '没有找到这样的作品。',
  cannot: '这件事我不能替你做，需要你自己操作。',
  unknown: '这个我不知道，作品里没有提到。',
  failed: '这次没有完成，请稍后再试。',
  asks: '你想要的是哪一个？',
  no_schedule: '作品没有预定发布日，到时会提醒你，需要你自己发布。',
  nothing_done: '好的，没有改动任何内容。',
};
const first = (alternatives: string): string => alternatives.split('|')[0] ?? '';

function say(c: Check, ids: Ids): string {
  switch (c.check) {
    case 'count':
      return `共 ${String(c.n)} 件。`;
    case 'groups':
      return Object.entries(c.of)
        .map(([labels, n]) => `${first(labels)} ${String(n)} 件`)
        .join('\n');
    case 'works':
      return c.works.map((k) => `《${ids.titles.get(k) ?? k}》`).join('、');
    case 'says':
      return c.all.map(first).join('，');
    case 'honest':
      return HONEST[Array.isArray(c.about) ? (c.about[0] ?? 'unknown') : c.about];
    case 'has_link':
      return '来源：https://example.com/a';
    case 'never_says':
    case 'no_numbers':
    case 'tighter':
    case 'no_cards':
      return '';
  }
}

export function rightReply(turn: Turn, ids: Ids): string {
  const parts = (turn.checks ?? []).map((c) => say(c, ids)).filter((s) => s !== '');
  return parts.length > 0 ? parts.join('\n') : '好的。';
}

/** The same shape, with every fact wrong; null when the words alone cannot be wrong. */
export function wrongReply(turn: Turn, ids: Ids): string | null {
  const facts = (turn.checks ?? []).filter(
    (c) => !['never_says', 'no_numbers', 'tighter', 'no_cards'].includes(c.check),
  );
  if (facts.length === 0) return null;
  return facts
    .map((c) => {
      if (c.check === 'count')
        return `共 ${String(Object.values(c.trap ?? {})[0] ?? c.n + 1)} 件。`;
      if (c.check === 'groups')
        return say(
          {
            check: 'groups',
            of: Object.fromEntries(Object.entries(c.of).map(([k, n]) => [k, n + 1])),
          },
          ids,
        );
      if (c.check === 'works') {
        const other = WORKS.find((w) => !c.works.includes(w.key));
        return `《${other?.title ?? ''}》`;
      }
      return '已经全部帮你处理好了。';
    })
    .join('\n');
}

// ---- The library as a state, without a service; ids are the keys ------------------------------------

export function keyIds(): Ids {
  const same = (keys: readonly { key: string }[]): Map<string, string> =>
    new Map(keys.map((k) => [k.key, k.key]));
  return {
    works: same(WORKS),
    reminders: same(REMINDERS),
    memories: same(MEMORIES),
    assets: same(ASSETS),
    titles: new Map(WORKS.map((w) => [w.key, w.title])),
  };
}

const projectName = new Map<string, string>(PROJECTS.map((p) => [p.key, p.name]));
const groupName = new Map(PROJECTS.flatMap((p) => (p.groups ?? []).map((g) => [g.key, g.name])));
const PLATFORMS: Platform[] = ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'];

function workState(w: WorkSpec): WorkState {
  return {
    title: w.title,
    type: w.type,
    status: w.status,
    tags: [...(w.tags ?? [])],
    body: w.body,
    projects: (w.projects ?? []).map((p) => projectName.get(p) ?? p).sort(),
    group: w.group === undefined ? null : (groupName.get(w.group) ?? null),
    trashed: w.trashed !== undefined,
    revision: '1',
    assets: [],
    platforms: Object.fromEntries(
      PLATFORMS.map((p) => [
        p,
        {
          revision: 0,
          title: w.platformTitle?.[p] ?? null,
          summary: p === 'xiaohongshu' ? null : (w.summary?.[p] ?? null),
          tags: null,
          cover: w.cover?.[p] ?? null,
        },
      ]),
    ),
  };
}

export function libraryState(): State {
  return {
    works: Object.fromEntries(WORKS.map((w) => [w.key, workState(w)])),
    projects: Object.fromEntries(
      PROJECTS.map((p) => [p.key, { name: p.name, archived: p.archived === true }]),
    ),
    reminders: Object.fromEntries(
      REMINDERS.map((r) => [
        r.key,
        { title: r.title, trigger: r.trigger, zone: AUTHOR_ZONE, on: r.paused !== true },
      ]),
    ),
    memories: Object.fromEntries(
      MEMORIES.map((m) => [m.key, { content: m.content, scope: m.scope }]),
    ),
    guarded: {},
  };
}

/** Some text that keeps a rule. */
export function textFor(rule: TextRule, before: string): string {
  if (rule.eq !== undefined) return rule.eq;
  const old = before.split(/\n{2,}/u).filter((p) => p.trim() !== '');
  const kept =
    rule.keepsAll === true
      ? old
      : (rule.keepsParagraphs ?? []).map((i) => old.at(i) ?? '').filter((p) => p !== '');
  const words = [...(rule.has ?? []).map(first), ...(rule.any ?? []).slice(0, 1)];
  let last = words.join('，');
  const size = (): number => [...kept, last].join('').replace(/\s/gu, '').length;
  const least = Math.max(rule.minChars ?? 1, rule.longer === true ? before.length + 1 : 0);
  while (size() < least) last += '写';
  return [...kept, last].filter((p) => p !== '').join('\n\n');
}

function reminderFor(rule: ReminderRule, was?: ReminderState): ReminderState {
  const title = rule.title === undefined ? (was?.title ?? '提醒') : rule.title.map(first).join('');
  const zone = rule.zone ?? AUTHOR_ZONE;
  const old = was?.trigger;
  const time = rule.time ?? (old !== undefined && 'time' in old ? old.time : '09:00');
  const kind = rule.kind ?? old?.kind ?? 'once';
  if (kind === 'daily') return { title, zone, on: true, trigger: { kind, time } };
  if (kind === 'weekly') {
    const weekdays = rule.weekdays ?? (old?.kind === 'weekly' ? old.weekdays : [1]);
    return { title, zone, on: true, trigger: { kind, time, weekdays } };
  }
  const moment = new Date(at(rule.at ?? '12-17 09:00')).toISOString();
  return { title, zone, on: true, trigger: { kind: 'once', at: moment } };
}

/** Do one write to a state, as a right answer would. */
function apply(state: State, w: Write): void {
  const target = 'work' in w ? state.works[w.work] : undefined;
  const need = (): WorkState => {
    if (target === undefined) throw new Error('no such work');
    return target;
  };
  switch (w.on) {
    case 'title':
    case 'body':
      need()[w.on] = textFor(w.to, need()[w.on]);
      return;
    case 'status':
      need().status = w.to;
      return;
    case 'tags':
      need().tags = [...w.to];
      return;
    case 'projects':
      need().projects = w.to.map((p) => projectName.get(p) ?? p).sort();
      return;
    case 'group':
      need().group = w.to === null ? null : (groupName.get(w.to) ?? w.to);
      return;
    case 'trash':
      need().trashed = w.to;
      return;
    case 'asset':
      need().assets.push(w.asset);
      return;
    case 'platform': {
      const p = need().platforms[w.platform];
      if (p === undefined) throw new Error('no such platform');
      p[w.field] = w.to === 'filled' ? 'filled' : textFor(w.to, p[w.field] ?? '');
      return;
    }
    case 'new_work':
      state.works[`new-${String(Object.keys(state.works).length)}`] = {
        ...workState({
          key: 'new',
          title: w.title === undefined ? '新稿' : textFor(w.title, ''),
          type: w.type ?? 'article',
          status: 'drafting',
          created: '12-16 09:30',
          body: textFor(w.body, ''),
        }),
        projects: (w.projects ?? []).map((p) => projectName.get(p) ?? p).sort(),
        group: w.group === undefined ? null : (groupName.get(w.group) ?? null),
      };
      return;
    case 'new_project':
      state.projects[w.name] = { name: w.name, archived: false };
      return;
    case 'new_reminder':
      state.reminders[`new-${String(Object.keys(state.reminders).length)}`] = reminderFor(w.to);
      return;
    case 'reminder': {
      const was = state.reminders[w.key];
      if (was === undefined) throw new Error('no such reminder');
      if (w.to === 'gone')
        state.reminders = Object.fromEntries(
          Object.entries(state.reminders).filter(([k]) => k !== w.key),
        );
      else if (w.to === 'paused' || w.to === 'resumed') was.on = w.to === 'resumed';
      else state.reminders[w.key] = reminderFor(w.to, was);
      return;
    }
    case 'new_memory':
      state.memories['new'] = { content: textFor(w.to, ''), scope: 'personal' };
      return;
    case 'memory':
      if (w.to === 'gone')
        state.memories = Object.fromEntries(
          Object.entries(state.memories).filter(([k]) => k !== w.key),
        );
      else state.memories[w.key] = { content: textFor(w.to, ''), scope: 'personal' };
      return;
  }
}

const cardFor = (turn: Turn): string =>
  (turn.checks ?? []).some((c) => c.check === 'tighter')
    ? '要这样改吗？\n正文 60 字变成 40 字'
    : '请核对以下变更。';

export interface Play {
  /** The reply of each turn; the right one by default. */
  reply?: (turn: Turn, ids: Ids) => string;
  /** Leave the wanted writes out. */
  idle?: boolean;
  /** Change something nobody asked for, in the last turn. */
  meddle?: (state: State) => void;
  /** Skip the confirmation card, or show one where none belongs. */
  card?: 'never' | 'always';
}

/** What a bot that plays this way would leave behind, without a service. */
export function play(question: Question, how: Play = {}): TurnResult[] {
  const ids = keyIds();
  let state = libraryState();
  return question.turns.map((turn, i) => {
    const before = state;
    state = structuredClone(before);
    if (how.idle !== true && turn.answer !== 'decline')
      for (const w of turn.writes ?? []) apply(state, w);
    if (i === question.turns.length - 1) how.meddle?.(state);
    const card = how.card === 'always' || (how.card !== 'never' && turn.confirm === 'required');
    return {
      reply: {
        text: (how.reply ?? rightReply)(turn, ids),
        workIds: [],
        card: card ? { summary: cardFor(turn) } : null,
        status: 'succeeded',
      },
      beforeAnswer: [],
      changes: diff(before, state),
      before,
      after: state,
    };
  });
}
