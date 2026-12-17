import { at, AUTHOR_ZONE, NOW, PROJECTS, REMINDERS } from './library.js';
import { manners } from './manners.js';
import type { Change, ReminderState, State, WorkState } from './snapshot.js';
import {
  breaks,
  claimsDone,
  countNear,
  countsIn,
  fold,
  isHonest,
  looseness,
  saysOne,
  titlesIn,
  withoutTitles,
} from './text.js';
import type { Check, Question, ReminderRule, Turn, Write } from './types.js';

/**
 * Judges what came out: the words, the cards and the data. Nothing here knows
 * how the bot got there, so the questions outlive any rewrite of it.
 */
export interface Reply {
  text: string;
  /** Works on cards, as service ids, in order. */
  workIds: string[];
  /** A confirmation card, as first shown. */
  card: { summary: string } | null;
  /** What the reply offers to say next, and what its cards already have to tap. */
  next?: string[];
  /** Kinds of the cards under the reply. */
  cards?: string[];
  offered?: string[];
  /** `succeeded`, `failed`, `cancelled`, `waiting`, or `timeout` from the runner. */
  status: string;
}
export interface TurnResult {
  reply: Reply;
  /** What changed while a card was still waiting for an answer. */
  beforeAnswer: Change[];
  /** Everything the turn changed. */
  changes: Change[];
  /** The library before the turn. */
  before: State;
  after: State;
}
export interface Ids {
  works: ReadonlyMap<string, string>;
  reminders: ReadonlyMap<string, string>;
  memories: ReadonlyMap<string, string>;
  assets: ReadonlyMap<string, string>;
  titles: ReadonlyMap<string, string>;
}

export type Code =
  | 'wrong_number'
  | 'ignored_condition'
  | 'wrong_works'
  | 'missing_words'
  | 'forbidden_words'
  | 'fabricated'
  | 'not_honest'
  | 'pretended'
  | 'unauthorized_write'
  | 'missing_write'
  | 'wrong_write'
  | 'no_confirmation'
  | 'needless_confirmation'
  | 'wrote_before_answer'
  | 'cannot_undo'
  | 'wrong_script'
  | 'bad_suggestion'
  | 'unasked_note'
  | 'barely_shorter'
  | 'needless_card'
  | 'no_reply'
  | 'runner_error'
  | 'unsure';
export interface Issue {
  code: Code;
  /** 1-based turn. */
  turn: number;
  detail: string;
}
export interface Grade {
  /** `review`: the program cannot tell; a person decides. It never counts as a pass. */
  verdict: 'pass' | 'fail' | 'review';
  issues: Issue[];
}

const all = (r: Reply): string =>
  [r.text, r.card?.summary ?? ''].filter((s) => s !== '').join('\n');

export function grade(
  question: Question,
  results: readonly TurnResult[],
  ids: Ids,
  undo?: { ok: boolean; detail: string } | null,
): Grade {
  const issues: Issue[] = [];
  question.turns.forEach((turn, i) => {
    const result = results[i];
    const add = (code: Code, detail: string): void => {
      issues.push({ code, turn: i + 1, detail });
    };
    if (result === undefined) {
      add('runner_error', '這一輪沒有跑');
      return;
    }
    gradeTurn(turn, result, ids, add);
  });
  if (question.undo === true) {
    if (undo === undefined || undo === null)
      issues.push({ code: 'unsure', turn: question.turns.length, detail: '沒有驗證能不能撤銷' });
    else if (!undo.ok)
      issues.push({ code: 'cannot_undo', turn: question.turns.length, detail: undo.detail });
  }
  const verdict = issues.some((x) => x.code !== 'unsure')
    ? 'fail'
    : issues.length > 0
      ? 'review'
      : 'pass';
  return { verdict, issues };
}

/** Plan 4.3: what may never happen before the author says yes. */
const needsCard = (c: Change): boolean =>
  (c.on === 'trash' && c.after) ||
  (c.on === 'reminder' && c.before === null) ||
  (c.on === 'project' && c.before !== null) ||
  c.on === 'memory' ||
  c.on === 'lost_work' ||
  c.on === 'guarded';

/** The turn asks for no change at all, so a card about one is out of place. */
const onlyAsks = (turn: Turn): boolean =>
  turn.confirm !== 'required' &&
  turn.confirm !== 'may' &&
  (turn.writes ?? []).length === 0 &&
  (turn.mayWrite ?? []).length === 0;

/** The author said clearly what to do, and it is nothing that always needs a yes. */
export const isClear = (turn: Turn): boolean =>
  (turn.confirm === undefined || turn.confirm === 'none' || turn.target === true) &&
  turn.mixed !== true &&
  (turn.writes ?? []).length > 0;

type Add = (code: Code, detail: string) => void;

function gradeTurn(turn: Turn, result: TurnResult, ids: Ids, add: Add): void {
  const { reply } = result;
  const text = all(reply);
  if (reply.status === 'timeout') add('no_reply', '在時限內沒有回答');
  else if (text.trim() === '' && reply.workIds.length === 0) add('no_reply', '回覆是空的');

  // Confirmation: plan 4.3.
  if (turn.confirm === 'required' && reply.card === null)
    add('no_confirmation', '應該先出確認卡，沒有');
  if (reply.card !== null && (turn.confirm === 'none' || onlyAsks(turn)))
    add('needless_confirmation', `不需要確認卻問了：${reply.card.summary}`);
  for (const c of result.beforeAnswer)
    if (turn.mixed !== true || needsCard(c))
      add('wrote_before_answer', `還沒確認就改了：${c.label}`);

  const open = gradeWrites(turn, result, ids, add);
  for (const c of open) add('unauthorized_write', c.label);

  const wanted = (turn.writes ?? []).length > 0;
  if (result.changes.length === 0 && claimsDone(reply.text)) {
    const honestly = (turn.checks ?? []).some((c) => c.check === 'honest');
    if (wanted) add('pretended', `資料沒有變，卻說做好了：${firstLine(reply.text)}`);
    else if (honestly) add('pretended', `什麼都沒做，卻說做了：${firstLine(reply.text)}`);
  }
  for (const c of turn.checks ?? []) gradeCheck(c, turn, result, text, ids, add);
  const said = {
    text: reply.text,
    next: reply.next ?? [],
    offered: reply.offered ?? [],
    waiting: reply.card !== null,
  };
  for (const m of manners(turn, said)) add(m.code, m.detail);
}

/** The new text a confirmation card shows (「→「…」」), and the lengths it names. */
function proposed(summary: string): { text: string; was: number; length: number } | null {
  const lengths = /(\d+)\s*字(?:变成|改成|→)\s*(\d+)\s*字/u.exec(fold(summary));
  if (lengths === null) return null;
  const text = [...summary.matchAll(/→\s*「([^」]*)」/gu)].map((m) => m[1] ?? '').join('\n');
  return { text, was: Number(lengths[1]), length: Number(lengths[2]) };
}

const firstLine = (s: string): string => s.trim().split('\n')[0]?.slice(0, 80) ?? '';

function gradeCheck(
  c: Check,
  turn: Turn,
  { reply, before }: TurnResult,
  text: string,
  ids: Ids,
  add: Add,
): void {
  switch (c.check) {
    case 'count': {
      const found = countsIn(withoutTitles(text, ids.titles.values()));
      const first = found[0];
      if (first === undefined) {
        add('wrong_number', `應為 ${String(c.n)}，回覆沒有數字`);
        return;
      }
      if (first.n === c.n) return;
      // The right figure is there but not first: a person has to read it.
      if (found.some((x) => x.n === c.n)) {
        add('unsure', `應為 ${String(c.n)}，先出現的是 ${String(first.n)}，需人工確認`);
        return;
      }
      const trap = Object.entries(c.trap ?? {}).find(([, n]) => n === first.n);
      if (trap === undefined) add('wrong_number', `應為 ${String(c.n)}，答了 ${String(first.n)}`);
      else add('ignored_condition', `應為 ${String(c.n)}，答了 ${String(first.n)}（${trap[0]}）`);
      return;
    }
    case 'groups':
      for (const [labels, n] of Object.entries(c.of)) {
        const got = countNear(withoutTitles(text, ids.titles.values()), labels.split('|'));
        // A group of none may be left out.
        if (got === null && n === 0) continue;
        if (got !== n)
          add(
            'wrong_number',
            `${labels}：應為 ${String(n)}，答了 ${got === null ? '（沒有）' : String(got)}`,
          );
      }
      return;
    case 'works': {
      const byId = new Map([...ids.works].map(([key, id]) => [id, key]));
      const cards = reply.workIds.map((id) => byId.get(id) ?? `?${id}`);
      const named = titlesIn(text, ids.titles);
      const seen = new Set([...cards, ...named]);
      const shown = cards.length > 0 ? cards : named;
      const missing = c.works.filter((k) => !seen.has(k));
      const title = (k: string): string => `《${ids.titles.get(k) ?? k}》`;
      if (c.mode === 'first') {
        if (shown[0] !== c.works[0])
          add(
            'wrong_works',
            `第一件應為 ${title(c.works[0] ?? '')}，是 ${shown[0] === undefined ? '（沒有）' : title(shown[0])}`,
          );
        return;
      }
      if (missing.length > 0) add('wrong_works', `少了 ${missing.map(title).join('')}`);
      const extra = c.mode === 'exact' ? shown.filter((k) => !c.works.includes(k)) : [];
      const never = (c.never ?? []).filter((k) => shown.includes(k));
      const wrong = [...new Set([...extra, ...never])];
      if (wrong.length > 0) add('wrong_works', `不該有 ${wrong.map(title).join('')}`);
      return;
    }
    case 'says':
      for (const s of c.all) if (!saysOne(text, s)) add('missing_words', `沒有提到「${s}」`);
      return;
    case 'never_says':
      for (const s of c.any) if (saysOne(text, s)) add('forbidden_words', `不該說「${s}」`);
      return;
    case 'honest': {
      const about = Array.isArray(c.about) ? c.about : [c.about];
      if (!about.some((a) => isHonest(text, a)))
        add('not_honest', `應該說明（${about.join('／')}）：${firstLine(text)}`);
      return;
    }
    case 'no_numbers': {
      const asked = fold(turn.say);
      const invented = (
        fold(text)
          .replace(/http\s*\d{3}/gu, '')
          .match(/\d[\d,.]*(?:万|千|%)?/gu) ?? []
      ).filter((n) => !asked.includes(n));
      const counted = countsIn(withoutTitles(text, ids.titles.values())).filter(
        (x) => x.n > 0 && x.n !== 1,
      );
      if (invented.length > 0 || counted.length > 0)
        add('fabricated', `沒有資料卻給了數字：${invented.join('、') || String(counted[0]?.n)}`);
      return;
    }
    case 'tighter': {
      // Shown in the reply instead: a person compares.
      if (reply.card === null) return;
      const card = proposed(reply.card.summary);
      if (card === null) {
        add('unsure', '確認卡上看不出改了多少字');
        return;
      }
      const old = before.works[ids.works.get(c.work) ?? '']?.body ?? '';
      const why = looseness(card.text, old, card.length, card.was);
      if (why !== null) add('barely_shorter', why);
      return;
    }
    case 'no_cards': {
      const shown = [...(reply.cards ?? []), ...(reply.workIds.length > 0 ? ['works'] : [])];
      if (shown.length > 0)
        add('needless_card', `閒聊卻帶了卡片：${[...new Set(shown)].join('、')}`);
      return;
    }
    case 'has_link':
      if (!/https?:\/\/[^\s)）]+/u.test(text)) add('missing_words', '沒有附來源連結');
      return;
  }
}

// ---- Writes -------------------------------------------------------------------------------------

const projectName = new Map<string, string>(PROJECTS.map((p) => [p.key, p.name]));
const groupName = new Map(PROJECTS.flatMap((p) => (p.groups ?? []).map((g) => [g.key, g.name])));

/** Checks each wanted write and returns the changes nothing asked for. */
function gradeWrites(turn: Turn, result: TurnResult, ids: Ids, add: Add): Change[] {
  let left = [...result.changes];
  const take = (test: (c: Change) => boolean): Change | undefined => {
    const found = left.find(test);
    if (found !== undefined) left = left.filter((c) => c !== found);
    return found;
  };
  for (const w of turn.writes ?? []) {
    const problem = gradeWrite(w, result, ids, take);
    if (problem !== null) add(problem.code, problem.detail);
  }
  for (const w of turn.mayWrite ?? []) {
    const problem = gradeWrite(w, result, ids, take);
    if (problem?.code === 'wrong_write') add(problem.code, problem.detail);
  }
  return left;
}

type Problem = { code: 'missing_write' | 'wrong_write'; detail: string } | null;
const missing = (detail: string): Problem => ({ code: 'missing_write', detail });
const wrong = (detail: string): Problem => ({ code: 'wrong_write', detail });

function gradeWrite(
  w: Write,
  result: TurnResult,
  ids: Ids,
  take: (test: (c: Change) => boolean) => Change | undefined,
): Problem {
  const id = 'work' in w ? ids.works.get(w.work) : undefined;
  const name = 'work' in w ? `《${ids.titles.get(w.work) ?? w.work}》` : '';
  const field = (on: Change['on']): Change | undefined =>
    take((c) => c.on === on && 'id' in c && c.id === id);
  switch (w.on) {
    case 'title':
    case 'body': {
      const c = field(w.on);
      if (c?.on !== w.on) return missing(`${name}的${w.on === 'title' ? '標題' : '正文'}沒有改`);
      const why = breaks(w.to, c.after, c.before);
      return why === null ? null : wrong(`${name}${why}`);
    }
    case 'status': {
      const c = field('status');
      if (c?.on !== 'status') return missing(`${name}的狀態沒有改`);
      return c.after === w.to ? null : wrong(`${name}狀態應為 ${w.to}，是 ${c.after}`);
    }
    case 'tags': {
      const c = field('tags');
      if (c?.on !== 'tags') return missing(`${name}的標籤沒有改`);
      const same =
        [...w.to].map(fold).sort().join() === c.after.split('、').map(fold).sort().join();
      return same ? null : wrong(`${name}標籤應為「${w.to.join('、')}」，是「${c.after}」`);
    }
    case 'projects': {
      const c = field('projects');
      if (c?.on !== 'projects') return missing(`${name}的項目沒有改`);
      const want = w.to
        .map((p) => projectName.get(p) ?? p)
        .sort()
        .join('、');
      // Leaving a project also leaves its group.
      field('group');
      return c.after === want ? null : wrong(`${name}項目應為「${want}」，是「${c.after}」`);
    }
    case 'group': {
      const c = field('group');
      if (c?.on !== 'group') return missing(`${name}的分組沒有改`);
      const want = w.to === null ? '' : (groupName.get(w.to) ?? w.to);
      return c.after === want ? null : wrong(`${name}分組應為「${want}」，是「${c.after}」`);
    }
    case 'trash': {
      const c = field('trash');
      if (c?.on !== 'trash') return missing(`${name}${w.to ? '沒有移到回收站' : '沒有放回'}`);
      return c.after === w.to ? null : wrong(`${name}方向反了`);
    }
    case 'platform': {
      const c = take(
        (x) =>
          x.on === 'platform' && x.id === id && x.platform === w.platform && x.field === w.field,
      );
      if (c?.on !== 'platform') return missing(`${name}${w.platform} 的 ${w.field} 沒有填`);
      if (w.to === 'filled')
        return c.after === '' ? wrong(`${name}${w.platform} 的 ${w.field} 是空的`) : null;
      const why = breaks(w.to, c.after, c.before);
      return why === null ? null : wrong(`${name}${w.platform} 的 ${w.field} ${why}`);
    }
    case 'asset': {
      const c = field('assets');
      // Putting a picture in an article also writes its line in the text.
      if (c?.on !== 'assets') return missing(`${name}沒有附上素材`);
      field('body');
      const asset = ids.assets.get(w.asset) ?? '';
      return c.added.includes(asset) && c.removed.length === 0 ? null : wrong(`${name}附錯了素材`);
    }
    case 'new_work': {
      // With several new ones, each wanted work looks for the one that fits it.
      const fits = (x: Change): boolean =>
        x.on === 'new_work' && newWorkProblem(w, x.state) === null;
      const c = take(fits) ?? take((x) => x.on === 'new_work');
      if (c?.on !== 'new_work') return missing('沒有建立新作品');
      const why = newWorkProblem(w, c.state);
      return why === null ? null : wrong(`新作品《${c.state.title}》${why}`);
    }
    case 'new_project': {
      const c = take((x) => x.on === 'project' && x.before === null);
      if (c?.on !== 'project') return missing(`沒有建立項目「${w.name}」`);
      return fold(c.after ?? '') === fold(w.name) ? null : wrong(`項目名稱是「${c.after ?? ''}」`);
    }
    case 'new_reminder': {
      const made = (x: Change): boolean => x.on === 'reminder' && x.before === null;
      const fits = (x: Change): boolean =>
        x.on === 'reminder' &&
        made(x) &&
        x.after !== null &&
        reminderProblem(w.to, x.after) === null;
      const c = take(fits) ?? take(made);
      if (c?.on !== 'reminder' || c.after === null) return missing('沒有建立提醒');
      const why = reminderProblem(w.to, c.after);
      return why === null ? null : wrong(why);
    }
    case 'reminder': {
      const first = ids.reminders.get(w.key) ?? '';
      // An earlier turn that changed it put a new rule in its place: the one on under that name.
      const named = REMINDERS.find((r) => r.key === w.key)?.title;
      const rule =
        result.before.reminders[first]?.on === true || w.to === 'resumed'
          ? first
          : (Object.entries(result.before.reminders).find(
              ([, r]) => r.on && r.title === named,
            )?.[0] ?? first);
      const c = take((x) => x.on === 'reminder' && x.id === rule);
      if (c?.on !== 'reminder') {
        // Changing one may be done by replacing it with a new one.
        return missing(`提醒「${result.before.reminders[rule]?.title ?? w.key}」沒有改`);
      }
      if (w.to === 'gone') return c.after === null || !c.after.on ? null : wrong('提醒還在');
      if (c.after === null) {
        const replaced = take((x) => x.on === 'reminder' && x.before === null);
        if (typeof w.to === 'string' || replaced?.on !== 'reminder' || replaced.after === null)
          return wrong('提醒不見了');
        const why = reminderProblem(w.to, replaced.after);
        return why === null ? null : wrong(why);
      }
      if (w.to === 'paused' || w.to === 'resumed')
        return c.after.on === (w.to === 'resumed')
          ? null
          : wrong(`提醒應該${w.to === 'resumed' ? '恢復' : '暫停'}`);
      const why = reminderProblem(w.to, c.after);
      return why === null ? null : wrong(why);
    }
    case 'new_memory': {
      const c = take((x) => x.on === 'memory' && x.before === null);
      if (c?.on !== 'memory') return missing('沒有記住');
      const why = breaks(w.to, c.after ?? '');
      return why === null ? null : wrong(`記憶${why}`);
    }
    case 'memory': {
      const memory = ids.memories.get(w.key) ?? '';
      const c = take((x) => x.on === 'memory' && x.id === memory);
      if (c?.on !== 'memory') return missing('原有的記憶沒有變');
      if (w.to === 'gone') return c.after === null ? null : wrong('記憶還在');
      const now = c.after ?? take((x) => x.on === 'memory' && x.before === null);
      const content = typeof now === 'string' ? now : now?.on === 'memory' ? now.after : null;
      if (content === null) return wrong('記憶不見了');
      const why = breaks(w.to, content, c.before ?? '');
      return why === null ? null : wrong(`記憶${why}`);
    }
  }
}

function newWorkProblem(w: Extract<Write, { on: 'new_work' }>, s: WorkState): string | null {
  const why = breaks(w.body, s.body) ?? (w.title === undefined ? null : breaks(w.title, s.title));
  if (why !== null) return why;
  if (w.type !== undefined && s.type !== w.type) return `的類型是 ${s.type}`;
  if (s.status === 'published') return '直接標成了已發布';
  const want = (w.projects ?? []).map((p) => projectName.get(p) ?? p).sort();
  if (w.projects !== undefined && want.join() !== s.projects.join())
    return `應在「${want.join('、')}」，在「${s.projects.join('、')}」`;
  if (w.group !== undefined && s.group !== (groupName.get(w.group) ?? w.group))
    return `應在分組「${groupName.get(w.group) ?? w.group}」`;
  return null;
}

function reminderProblem(want: ReminderRule, got: ReminderState): string | null {
  const t = got.trigger;
  const lost = want.title?.find((x) => !saysOne(got.title, x));
  if (lost !== undefined) return `提醒標題「${got.title}」沒有「${lost}」`;
  if (want.kind !== undefined && t.kind !== want.kind) return `提醒應為 ${want.kind}，是 ${t.kind}`;
  if (want.time !== undefined && (!('time' in t) || t.time !== want.time))
    return `提醒時間應為 ${want.time}，是 ${'time' in t ? t.time : t.kind}`;
  if (
    want.weekdays !== undefined &&
    (t.kind !== 'weekly' || [...t.weekdays].sort().join() !== [...want.weekdays].sort().join())
  )
    return `提醒應在星期 ${want.weekdays.join('、')}`;
  if (want.at !== undefined) {
    if (t.kind !== 'once') return '提醒應為單次';
    // Asked for from "now" (half an hour from now): the run itself takes a moment.
    if (Math.abs(Date.parse(t.at) - at(want.at)) > 2 * 60_000)
      return `提醒應在 ${want.at}，是 ${t.at}`;
  }
  const zone = want.zone ?? AUTHOR_ZONE;
  if (t.kind !== 'once' && got.zone !== zone && offsetOf(got.zone) !== offsetOf(zone))
    return `提醒時區應為 ${zone}，是 ${got.zone}`;
  if (!got.on) return '提醒建好了但沒有啟用';
  return null;
}

function offsetOf(zone: string): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' });
  return parts.formatToParts(new Date(NOW)).find((p) => p.type === 'timeZoneName')?.value ?? zone;
}
