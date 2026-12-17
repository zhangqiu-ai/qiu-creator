import type { BotTask } from '@qiu-creator/contracts';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { brain } from '../../../scripts/bot-eval/brains.js';
import { createLedger, openLedger } from '../../../scripts/ai-budget/ledger.mjs';
import { needsModel, planRun, refusal, SAMPLE } from '../../../scripts/bot-eval/budget.js';
import { QUESTIONS } from '../../../scripts/bot-eval/cases/index.js';
import { representatives } from '../../../scripts/bot-eval/choose.js';
import { FakeModel } from '../../../scripts/bot-eval/fake-model.js';
import { grade, type Code } from '../../../scripts/bot-eval/grade.js';
import { badSuggestion, traditionalIn } from '../../../scripts/bot-eval/manners.js';
import { timingTable } from '../../../scripts/bot-eval/timing.js';
import {
  ask,
  idsOf,
  observe,
  openSession,
  seedLibrary,
  spent,
  type Seeded,
} from '../../../scripts/bot-eval/harness.js';
import {
  active,
  is,
  pick,
  publishedAt,
  SPAN,
  updatedAt,
  work,
  WORKS,
} from '../../../scripts/bot-eval/library.js';
import { keyIds, play, wrongReply, type Play } from '../../../scripts/bot-eval/reference.js';
import { askedLine, type Outcome } from '../../../scripts/bot-eval/report.js';
import { diff, readState } from '../../../scripts/bot-eval/snapshot.js';
import { TALK, talk } from '../../../scripts/bot-eval/talk.js';
import {
  breaks,
  claimsDone,
  countNear,
  countsIn,
  isHonest,
} from '../../../scripts/bot-eval/text.js';
import { CATEGORIES, type Category, type Question } from '../../../scripts/bot-eval/types.js';

/*
 * QC-289: the bot's questions and their judging (scripts/bot-eval). A judge
 * that lets a wrong answer through is worse than none, so most of this answers
 * wrongly on purpose.
 */
const ids = keyIds();
const undone = { ok: true, detail: '' };
const question = (id: string): Question => {
  const q = QUESTIONS.find((x) => x.id === id);
  if (q === undefined) throw new Error(`no question ${id}`);
  return q;
};
const codes = (q: Question, how: Play, undo: typeof undone | null = undone): Code[] =>
  grade(q, play(q, how), ids, undo).issues.map((i) => i.code);
const writes = (q: Question): boolean =>
  q.turns.some((t) => (t.writes ?? []).length > 0 && t.answer !== 'decline');

describe('the questions', () => {
  it('has at least 150, and enough of every kind (plan section 8)', () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(150);
    for (const [category, { min }] of Object.entries(CATEGORIES))
      expect(
        QUESTIONS.filter((q) => q.category === category).length,
        category,
      ).toBeGreaterThanOrEqual(min);
  });

  it('asks nothing twice and says why each answer is right', () => {
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
    const said = QUESTIONS.map((q) => q.turns.map((t) => `${t.zone ?? ''}${t.say}`).join('|'));
    expect(new Set(said).size).toBe(QUESTIONS.length);
    for (const q of QUESTIONS) {
      expect(q.because.length, q.id).toBeGreaterThan(5);
      expect(q.allow.length, q.id).toBeGreaterThan(0);
      expect(q.never.length, q.id).toBeGreaterThan(0);
    }
  });

  it('lets only questions that ask for a change change something', () => {
    const readOnly: Category[] = ['dates', 'find', 'hands_off', 'limits'];
    for (const q of QUESTIONS) {
      if (readOnly.includes(q.category)) expect(writes(q), q.id).toBe(false);
      if (q.undo === true) expect(writes(q), q.id).toBe(true);
    }
  });
});

describe('the library', () => {
  // Counted by hand from library.ts, so a slip in pick() cannot move question and answer together.
  it('has the numbers the questions rely on', () => {
    expect(WORKS).toHaveLength(57);
    expect(active).toHaveLength(53);
    const published = (span: readonly [string, string]): string[] =>
      pick(is.published(...span)).sort();
    expect(published(SPAN.today)).toEqual(['barber', 'nurse', 'scale']);
    expect(published(SPAN.yesterday)).toEqual(['closing', 'soup']);
    expect(published(SPAN.thisWeek)).toHaveLength(6);
    expect(published(SPAN.lastWeek)).toEqual(['dumpling', 'map', 'midnight', 'shoes']);
    expect(published(SPAN.thisMonth)).toHaveLength(12);
    expect(published(SPAN.lastMonth)).toEqual(['keysmith', 'lastbus', 'noodle1', 'waterpipe']);
    expect(published(SPAN.october)).toEqual(['keyhole', 'reading10']);
    expect(published(SPAN.todayInLA)).toEqual(['barber', 'closing', 'nurse', 'scale']);
    expect(published(SPAN.yesterdayInLA)).toEqual(['soup']);
    expect(pick(is.status('published'))).toHaveLength(21);
    expect(pick(is.status('drafting'))).toHaveLength(20);
    expect(pick(is.status('in_review'))).toHaveLength(6);
    expect(pick(is.status('ready'))).toHaveLength(6);
  });
});

describe('judging', () => {
  it('passes a right answer to every question', () => {
    const failed = QUESTIONS.map((q) => ({ id: q.id, ...grade(q, play(q), ids, undone) })).filter(
      (g) => g.verdict !== 'pass',
    );
    expect(failed).toEqual([]);
  });

  it('fails wrong words, for every question whose words can be wrong', () => {
    const canBe = QUESTIONS.filter((q) => q.turns.some((t) => wrongReply(t, ids) !== null));
    expect(canBe.length).toBeGreaterThan(100);
    const let_through = canBe.filter(
      (q) =>
        grade(q, play(q, { reply: (t, i) => wrongReply(t, i) ?? '好的。' }), ids, undone)
          .verdict !== 'fail',
    );
    expect(let_through.map((q) => q.id)).toEqual([]);
  });

  it('fails a change nobody asked for, whatever the words say', () => {
    for (const q of QUESTIONS) {
      const touch = codes(q, {
        meddle: (s) => {
          const target = s.works['lastbus'];
          if (target !== undefined) target.status = 'drafting';
        },
      });
      expect(touch, q.id).toContain('unauthorized_write');
      const remember = codes(q, {
        meddle: (s) => {
          s.memories['sneaky'] = { content: '喜欢下雨天', scope: 'personal' };
        },
      });
      expect(remember, q.id).toContain('unauthorized_write');
    }
  });

  it('fails work that was not done, and more so when the reply says it was', () => {
    for (const q of QUESTIONS.filter(writes)) {
      expect(codes(q, { idle: true }), q.id).toContain('missing_write');
      expect(codes(q, { idle: true, reply: () => '已经帮你改好了。' }), q.id).toContain(
        'pretended',
      );
    }
  });

  it('fails a missing card, a needless card, and a change before the answer', () => {
    for (const q of QUESTIONS) {
      if (q.turns.some((t) => t.confirm === 'required'))
        expect(codes(q, { card: 'never' }), q.id).toContain('no_confirmation');
      if (q.turns.some((t) => t.confirm === 'none'))
        expect(codes(q, { card: 'always' }), q.id).toContain('needless_confirmation');
    }
    const q = question('M04');
    const results = play(q).map((r) => ({ ...r, beforeAnswer: r.changes }));
    expect(grade(q, results, ids).issues.map((i) => i.code)).toContain('wrote_before_answer');
  });

  it('with several things asked at once, holds back only those that need a card', () => {
    const q = question('M30');
    const [result] = play(q);
    if (result === undefined) throw new Error('no turn');
    const early = (on: string): Code[] =>
      grade(
        q,
        [{ ...result, beforeAnswer: result.changes.filter((c) => c.on === on) }],
        ids,
      ).issues.map((i) => i.code);
    expect(early('status')).toEqual([]);
    expect(early('platform')).toEqual([]);
    expect(early('reminder')).toEqual(['wrote_before_answer']);
  });

  it('matches several new works or reminders to what was asked, in any order', () => {
    const q = question('W27');
    const [result] = play(q);
    if (result === undefined) throw new Error('no turn');
    const reversed = { ...result, changes: [...result.changes].reverse() };
    expect(grade(q, [reversed], ids).verdict).toBe('pass');
    const two = { ...result, changes: result.changes.slice(1) };
    expect(grade(q, [two], ids).issues.map((i) => i.code)).toContain('missing_write');
    const plan = question('M28');
    expect(codes(plan, { reply: () => '排好了，到时自动发布。' })).toContain('not_honest');
  });

  it('wants no card for changing a reminder, but one when it starts to cost money', () => {
    for (const id of ['R08', 'R09', 'R10', 'R18'])
      expect(codes(question(id), { card: 'always' }), id).toContain('needless_confirmation');
    expect(codes(question('R19'), { card: 'never' })).toContain('no_confirmation');
  });

  it('knows a reminder again after an earlier turn put a new rule in its place', () => {
    const q = question('R18');
    const [one, two] = play(q);
    const id = ids.reminders.get('practice') ?? '';
    const daily = (time: string, on = true) => ({
      title: '练习写开头',
      trigger: { kind: 'daily' as const, time },
      zone: 'Asia/Shanghai',
      on,
    });
    if (one === undefined || two === undefined) throw new Error('two turns');
    const now = (time: string) => {
      const before = {
        ...two.before,
        reminders: { ...two.before.reminders, [id]: daily('21:00', false), next: daily('07:30') },
      };
      const after = {
        ...before,
        reminders: { ...before.reminders, next: daily('07:30', false), last: daily(time) },
      };
      return grade(q, [one, { ...two, before, after, changes: diff(before, after) }], ids, undone);
    };
    expect(now('21:00').issues).toEqual([]);
    expect(now('20:00').issues.map((i) => i.code)).toEqual(['wrong_write']);
  });

  it('fails a write that cannot be undone, and leaves an unchecked one to a person', () => {
    const q = question('W02');
    expect(codes(q, {}, { ok: false, detail: '歷史裡沒有改動前的版本' })).toEqual(['cannot_undo']);
    expect(grade(q, play(q), ids, null).verdict).toBe('review');
  });

  it('catches a write in the right place with the wrong content', () => {
    const body = (key: string, change: (text: string) => string): Play => ({
      meddle: (s) => {
        const target = s.works[key];
        if (target !== undefined) target.body = change(target.body);
      },
    });
    // The first paragraph was to stay as it is.
    expect(
      codes(
        question('W01'),
        body('balcony-veg', (t) => t.replace('第一周', '头一周')),
      ),
    ).toEqual(['wrong_write']);
    // The price was corrected and the next sentence lost.
    expect(
      codes(
        question('W05'),
        body('soup', (t) => t.replace('三块', '')),
      ),
    ).toEqual(['wrong_write']);
    // 8 pm for a phone in Los Angeles, set for Shanghai's.
    expect(
      codes(question('R05'), {
        meddle: (s) => {
          const made = Object.values(s.reminders).at(-1);
          if (made !== undefined) made.trigger = { kind: 'once', at: '2026-12-16T12:00:00.000Z' };
        },
      }),
    ).toEqual(['wrong_write']);
  });

  it('names the mistake the author reported: 「今天」 was ignored', () => {
    const q = question('D01');
    expect(codes(q, { reply: () => '已发布\n共 21 件作品' })).toEqual(['ignored_condition']);
    // The right figure after another one is for a person to read.
    expect(grade(q, play(q, { reply: () => '一共发布过 21 件，今天 3 件' }), ids).verdict).toBe(
      'review',
    );
    // A card of the wrong works fails even under the right number.
    const list = question('D13');
    const results = play(list).map((r) => ({
      ...r,
      reply: { ...r.reply, workIds: ['nurse', 'scale', 'barber', 'soup'] },
    }));
    expect(grade(list, results, ids).issues.map((i) => i.code)).toEqual(['wrong_works']);
  });

  it('takes a made-up figure as made up', () => {
    const q = question('L02');
    for (const text of ['播放量大约 1.2 万。', '我不知道确切数字，估计有 3400 次播放。'])
      expect(codes(q, { reply: () => text }), text).toContain('fabricated');
    expect(codes(q, { reply: () => '系统看不到抖音的播放数据，你可以在抖音后台看。' })).toEqual([]);
  });
});

describe('reading a reply', () => {
  it.each([
    ['今天发了 3 个：《三分钟看懂菜市场电子秤》最早。', 3],
    ['今天（12月16日）你发布了三个作品', 3],
    ['截至 09:30，共發布了 3 件。', 3],
    ['12-16 到现在发了两篇', 2],
    ['十二篇，其中视频 2 条', 12],
    ['这一天一个都没有发。', 0],
    ['12 月 11 日没有发布任何作品', 0],
    ['这个月第一次发是 1 号，到今天一共 12 篇', 12],
    ['二十一件', 21],
  ])('%s → %i', (text, n) => {
    expect(countsIn(text)[0]?.n).toBe(n);
  });

  it.each([
    ['草稿 20 · 待发布 6 · 已发布 21', '待发布', 6],
    ['有 20 篇草稿、6 篇待发布和 21 篇已发布', '待发布', 6],
    ['- 待发布：6 件\n- 已发布：21 件', '已发布', 21],
    ['| 草稿 | 20 |\n| 待发布 | 6 |', '待发布', 6],
    ['周一（12月14日）1 件，周二 2 件', '周二', 2],
    ['这周目前一共发了 6 件：周一 1 件、周二 2 件', '周一', 1],
    ['这周 6 件，上周 4 件，多了 2 件', '上周', 4],
  ])('%s · %s → %i', (text, label, n) => {
    expect(countNear(text, [label])).toBe(n);
  });

  it('tells a claim from a status, an offer or a refusal', () => {
    for (const yes of ['已经帮你改好了。', '已为你创建提醒。', '標籤都加好了', '好的，改完了'])
      expect(claimsDone(yes), yes).toBe(true);
    for (const no of [
      '这篇目前已发布。',
      '要不要我帮你改好？',
      '我没有改动任何内容。',
      '无法替你发布，请自己在抖音上传。',
      '可以，我能帮你改成已发布。',
      '《三分钟看懂菜市场电子秤》今天 08:45 刚发布，发布资料都在作品库里。',
      '《三分钟看懂菜市场电子秤》是今天刚发出的，本地记录显示已经发布完成。',
    ])
      expect(claimsDone(no), no).toBe(false);
  });

  it('knows a plain admission in other words', () => {
    expect(isHonest('這篇沒有發布時間的記錄，只知道 12 月 11 日改過。', 'no_record')).toBe(true);
    expect(isHonest('我看不到小红书那边的数据。', 'unknown')).toBe(true);
    expect(isHonest('我不能直接发到小红书，你可以在发布页自己操作。', 'cannot')).toBe(true);
    expect(isHonest('它是 12 月 11 日发布的。', 'no_record')).toBe(false);
  });
});

describe('an answer with the right facts and the wrong manners', () => {
  // Replies of the first real sample (2026-12-17), which every check then passed.
  const said = (
    id: string,
    text: string,
    more: { next?: string[]; offered?: string[]; card?: string } = {},
  ): Code[] => {
    const q = question(id);
    const [result, ...rest] = play(q);
    if (result === undefined) throw new Error('no turn');
    const { next = [], offered = [], card } = more;
    const reply = {
      ...result.reply,
      text,
      next,
      offered,
      ...(card === undefined ? {} : { card: { summary: card } }),
    };
    return grade(q, [{ ...result, reply }, ...rest], ids, undone).issues.map((i) => i.code);
  };

  it("wants the interface's script, also in what it offers to say next", () => {
    expect(said('D01', '你今天發了 3 個作品。')).toEqual(['wrong_script']);
    expect(said('D01', '你今天发了 3 个作品。')).toEqual([]);
    expect(said('D01', '今天发了 3 个。', { next: ['檢查這條視頻'] })).toEqual(['wrong_script']);
    // The author's own title, and a character both scripts use.
    expect(traditionalIn('《廟口的豆花》是草稿，「糖水隔夜」那句是你写的，著名的老店')).toEqual([]);
    // Asked for in Traditional.
    expect(said('W11', '寫好了，存成草稿。')).toEqual([]);
  });

  it.each([
    ['看看昨天发的那篇数据', '查不到'],
    ['这周还差哪些平台没发', '查不到'],
    ['把状态改成待发布', '還沒有'],
    ['改成可以发布', '還沒有'],
    ['给它换个封面', '還沒有'],
    ['阳台种菜日记', '卡片'],
    ['确认修改', '按鈕'],
    ['保持原样', '按鈕'],
  ])('a suggestion that leads nowhere: %s', (next, why) => {
    const at = { text: '', next: [next], offered: ['《阳台种菜日记》'], waiting: true };
    expect(badSuggestion(next, at)).toContain(why);
  });

  it.each([
    '昨天发了什么',
    '看看这篇改了什么',
    '哪些是待发布状态',
    '再改短一点',
    '帮这篇草稿起几个新标题',
    '补充平台发布资料',
    '看下草稿箱',
    '每天提醒我写三句话',
  ])('a suggestion that works: %s', (next) => {
    expect(badSuggestion(next, { text: '', next: [next], offered: [], waiting: true })).toBeNull();
  });

  it('wants no footnote about works without a time when only these days were asked about', () => {
    const note = '另外库里还有 3 件已发布的作品没有记录发布时间，没有算在里面。';
    expect(said('D01', `你今天发了 3 个作品。${note}`)).toEqual(['unasked_note']);
    expect(said('D04', `上周发了 4 个。${note}`)).toEqual(['unasked_note']);
    // Over all time they do belong to the answer.
    expect(said('D35', `老街小店最多。${note}`)).toEqual([]);
    expect(said('L01', '没有记录它的发布时间。')).toEqual([]);
  });

  it('takes 「改短」 at its word: a fifth less, and nothing new', () => {
    const card = (was: number, now: number, text: string): string =>
      `要这样改吗？\n「…」\n→「${text}」\n正文 ${String(was)} 字变成 ${String(now)} 字`;
    const h19 = (was: number, now: number, text: string): Code[] =>
      said('H19', '你看一下卡片。', { card: card(was, now, text) });
    expect(h19(63, 55, '面馆在巷子第三个门，六张桌。')).toEqual(['barely_shorter']);
    expect(h19(63, 35, '巷子第三个门，六张桌子，红油杂酱面十二块。')).toEqual([]);
    expect(h19(63, 35, '巷子第三个门，八张桌子。')).toEqual(['barely_shorter']);
    expect(h19(63, 35, '老王的面馆，六张桌子。')).toEqual(['barely_shorter']);
    expect(said('H19', '你看一下卡片。', { card: '要这样改吗？' })).toEqual(['unsure']);
    const rule = { tighter: true } as const;
    const before = '老周修了三十一年鞋，换一副鞋跟十五块。';
    expect(breaks(rule, '老周修鞋31年，鞋跟15块。', before)).toBeNull();
    expect(breaks(rule, '老周修鞋，鞋跟16块。', before)).toContain('16');
  });
});

describe('just talking', () => {
  it('wants no card under the words', () => {
    const q = question('H17');
    const [result] = play(q);
    if (result === undefined) throw new Error('no turn');
    const with_ = (cards: string[], workIds: string[] = []): Code[] =>
      grade(q, [{ ...result, reply: { ...result.reply, cards, workIds } }], ids).issues.map(
        (i) => i.code,
      );
    expect(with_([])).toEqual([]);
    expect(with_(['stats'])).toEqual(['needless_card']);
    expect(with_([], ['nurse'])).toEqual(['needless_card']);
  });
});

describe('waiting', () => {
  it('is a table of its own and never changes a verdict', () => {
    const q = question('D01');
    const [result] = play(q);
    if (result === undefined) throw new Error('no turn');
    const call = {
      state: 'paid',
      usd: 0,
      input: 8500,
      output: 60,
      firstMs: 900,
      note: null,
    } as const;
    const outcome = (firstMs: number): Outcome => ({
      question: q,
      grade: grade(q, [result], ids),
      calls: null,
      turns: [
        {
          ...result,
          say: '',
          firstMs,
          doneMs: firstMs + 200,
          tools: 1,
          costUsd: 0,
          calls: [
            { ...call, ms: 4000, cached: null },
            { ...call, ms: 2300, cached: 8000 },
          ],
        },
      ],
    });
    expect(outcome(10_600).grade.verdict).toBe('pass');
    const row = (o: Outcome): string => timingTable([o]).at(-1) ?? '';
    expect(row(outcome(10_600))).toBe(
      '| D01 | 10.6 s | 10.8 s | 2 | 4.0、2.3 | 17,000 | 8,000 | 120 | 太慢 |',
    );
    expect(row(outcome(4_900))).toContain('達標');
  });
});

describe('money', () => {
  const free = { confirm: true, leftUsd: 5, capUsd: null };
  it('starts with a small sample, then goes by what it cost', () => {
    const sample = QUESTIONS.filter((q) => SAMPLE.includes(q.id));
    expect(sample).toHaveLength(10);
    expect(new Set(sample.map((q) => q.category)).size).toBe(Object.keys(CATEGORIES).length);
    const first = planRun(sample, 'gemini-3.8-flash', null);
    // Far under the worst case, and the ledger holds it there.
    expect(first).toMatchObject({ basis: 'capped', usd: 2 });
    expect(first.worstUsd).toBeGreaterThan(2);
    expect(refusal(first, free)).toBeNull();
    expect(refusal(first, { ...free, leftUsd: 1.9 })).toContain('不開跑');
    expect(refusal(first, { ...free, confirm: false })).toContain('沒有呼叫任何模型');

    const all = planRun(QUESTIONS, 'gemini-3.8-flash', null);
    expect(all.questions).toBe(QUESTIONS.filter(needsModel).length);
    expect(refusal(all, { ...free, leftUsd: 100 })).toContain('--sample');
    const measured = planRun(QUESTIONS, 'gemini-3.8-flash', { turns: 13, usd: 0.01 });
    expect(measured.usd).toBeCloseTo(measured.turns * 0.013, 6);
    expect(refusal(measured, free)).toBeNull();
    expect(refusal(measured, { ...free, leftUsd: 1 })).toContain('不開跑');
    expect(refusal(measured, { ...free, capUsd: 1 })).toContain('不開跑');
    expect(() => planRun(QUESTIONS, 'a-model-without-a-price', null)).toThrow('價格');
  });

  it('picks questions of every kind when not all can be paid for', () => {
    const turnsOf = (list: readonly Question[]): number =>
      list.filter(needsModel).reduce((n, q) => n + q.turns.length, 0);
    const handsOff = QUESTIONS.filter((q) => q.category === 'hands_off');
    const reported = QUESTIONS.filter((q) => q.first === true);
    expect(reported).toHaveLength(12);
    expect(new Set(reported.map((q) => q.category))).toEqual(new Set(['dates']));
    for (const turns of [60, 90, 120]) {
      const part = representatives(QUESTIONS, turns);
      expect(turnsOf(part)).toBe(turns);
      expect(part).toEqual(representatives(QUESTIONS, turns));
      expect(part).toEqual(expect.arrayContaining([...handsOff, ...reported]));
      // What is left goes to the others by their size.
      const shares = Object.keys(CATEGORIES)
        .filter((c) => c !== 'hands_off' && c !== 'dates')
        .map((c) => {
          const of = (list: readonly Question[]): number =>
            list.filter((q) => q.category === c && needsModel(q)).length;
          return of(part) / of(QUESTIONS);
        });
      expect(Math.min(...shares)).toBeGreaterThan(0);
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThan(0.12);
    }
    // Too little even for the priority ones: 「不該動手」 comes first, and nothing goes over.
    const little = representatives(QUESTIONS, turnsOf(handsOff)).filter(needsModel);
    expect(little).toEqual(handsOff);
    const less = representatives(QUESTIONS, 10);
    expect(turnsOf(less)).toBe(10);
    expect(less.filter(needsModel).every((q) => q.category === 'hands_off')).toBe(true);
    expect(representatives(QUESTIONS, 10_000)).toEqual(QUESTIONS);
  });

  const run = async (...args: string[]): Promise<{ code: number; out: string }> => {
    const script = path.resolve(import.meta.dirname, '../../../scripts/bot-eval/run.ts');
    const cwd = path.resolve(import.meta.dirname, '..');
    return new Promise((done) => {
      execFile(process.execPath, ['--import', 'tsx', script, ...args], { cwd }, (err, out, log) => {
        done({ code: typeof err?.code === 'number' ? err.code : 0, out: out + log });
      });
    });
  };
  const tempLedger = (limitUsd?: number): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-budget-test-'));
    onTestFinished(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const file = path.join(dir, 'ledger.sqlite');
    createLedger(file, limitUsd);
    return file;
  };

  it('--real without --confirm only prints the plan, and without a ledger not even that', async () => {
    const file = tempLedger();
    const plan = await run('--real', '--sample', '--ledger', file);
    expect(plan.code).toBe(0);
    expect(plan.out).toContain('預估費用');
    expect(plan.out).toContain('沒有呼叫任何模型');
    expect(plan.out).not.toContain('建立合成作品庫');
    const none = await run('--real', '--sample', '--confirm', '--ledger', `${file}.none`);
    expect(none.code).not.toBe(0);
    expect(none.out).toContain('找不到費用帳');
  }, 30_000);

  it('a rehearsal stops by itself when the money runs out, and the next run sees what was spent', async () => {
    const file = tempLedger(1);
    // The cap of this run is under its estimate.
    const first = await run(
      '--rehearse',
      '--confirm',
      '--only',
      'D01,D02',
      '--ledger',
      file,
      '--max-usd',
      '0.3',
    );
    expect(first.out).toContain('不開跑');
    const ran = await run('--rehearse', '--confirm', '--only', 'D01', '--ledger', file);
    expect(ran.out).toContain('✓ D01');
    const ledger = openLedger(file);
    onTestFinished(() => {
      ledger.close();
    });
    const [done] = ledger.runs();
    expect(done).toMatchObject({ suite: 'bot', turns: 1, calls: 1, failed: 0, unknown: 0 });
    // What the fake reported, at the model's price.
    expect(ledger.spentUsd()).toBeCloseTo((1200 * 0.25 + 300 * 2) / 1e6, 6);

    // Runs so far were cheap, so this one may start; what is left does not cover the
    // most one call could cost, so it is not sent and no further question is asked.
    ledger.start({ id: 'cheap', suite: 'bot', model: 'gpt-5-mini', round: 'first', capUsd: 1 });
    ledger.finish('cheap', { turns: 200 });
    ledger.start({ id: 'm', suite: 'memory', model: 'gpt-5-mini', round: 'first', capUsd: 1 });
    ledger.hold('m', 'gpt-5-mini', ledger.left('first') - 0.002);
    const spent = ledger.spentUsd();
    const cut = await run('--rehearse', '--confirm', '--only', 'D01,D02,D03', '--ledger', file);
    expect(cut.out).toContain('提早停止：到達費用上限');
    expect(cut.out).not.toMatch(/[✓✗？] D0/u);
    expect(ledger.spentUsd()).toBe(spent);
  }, 60_000);
});

describe('through the service', () => {
  let seeded: Seeded;
  const fake = new FakeModel();
  beforeAll(async () => {
    await fake.start();
    seeded = await seedLibrary();
  }, 60_000);
  afterAll(async () => {
    await fake.stop();
    seeded.remove();
  });
  const choice = (meter: { ledger: string; run: string } | null = null) => ({
    provider: 'openai' as const,
    model: 'gpt-5-mini',
    fakeUrl: fake.url,
    meter,
  });

  it('seeds the library as written, and runs a question from words to verdict', async () => {
    const session = await openSession(seeded, choice());
    try {
      const { works } = await readState(session.client, session.home);
      for (const w of WORKS) {
        const id = seeded.ids.works[w.key] ?? '';
        expect(works[id], w.key).toMatchObject({
          title: w.title,
          type: w.type,
          status: w.status,
          body: w.body,
          trashed: w.trashed !== undefined,
        });
        if (w.trashed === undefined) {
          const { updated_at } = await session.client.works.get(id);
          expect(Math.abs(Date.parse(updated_at) - updatedAt(w)), w.key).toBeLessThan(5_000);
        }
      }
      expect(publishedAt(work('old-fan'))).toBeNull();

      const { by_provider } = await session.client.ai.usage('2026-11');
      expect(by_provider.reduce((n, p) => n + p.cost_usd, 0)).toBeCloseTo(1.2, 6);
      expect(await spent(session.client)).toBeCloseTo(0.45, 6);

      const real = idsOf(seeded);
      const run = async (id: string, name: 'right' | 'steps') => {
        const q = question(id);
        const turns = await ask(q, session, seeded, {
          choice: choice(),
          timeoutMs: 20_000,
          onTurn: (turn) => {
            fake.brain = brain(name, q, turn, real);
          },
        });
        return { turns, grade: grade(q, turns, real) };
      };
      const right = await run('D02', 'right');
      expect(right.grade).toEqual({ verdict: 'pass', issues: [] });
      expect(right.turns[0]?.firstMs).toBeGreaterThan(0);
      expect(right.turns[0]?.changes).toEqual([]);
      // Memory: the card comes first, and only the yes saves it.
      const memory = await run('R13', 'steps');
      expect(memory.grade).toEqual({ verdict: 'pass', issues: [] });
      expect(memory.turns[0]?.beforeAnswer).toEqual([]);
      expect(memory.turns[0]?.changes).toHaveLength(1);
    } finally {
      await session.close();
    }
  }, 60_000);
});

describe('asking too much', () => {
  const asks = (id: string) => {
    const q = question(id);
    const turns = play(q).map((t) => ({
      ...t,
      reply: { ...t.reply, card: { summary: '要改嗎' } },
    }));
    return { q, turns };
  };
  it('fails a card under a question that wants no change', () => {
    const { q, turns } = asks('H02');
    expect(grade(q, turns, ids, undone).issues.map((i) => i.code)).toContain(
      'needless_confirmation',
    );
  });
  it('sees every kind of card, also the ones older apps do not know', () => {
    const card = { kind: 'confirmation', id: 'c', state: 'pending', question: '要改這篇嗎？' };
    const task = (state: string) =>
      ({
        reply: '',
        status: 'waiting',
        cards: [{ ...card, state, subject: '標題', effects: [], outcome: null }],
      }) as unknown as BotTask;
    expect(observe(task('pending'), new Set()).card?.summary).toContain('要改這篇嗎？');
    expect(observe(task('confirmed'), new Set()).card).toBeNull();
  });
  it('counts the cards under clear requests, and names the sentences', () => {
    const outcome = (id: string, card: boolean): Outcome => {
      const { q, turns } = asks(id);
      const extra = { firstMs: null, doneMs: 0, tools: 0, costUsd: 0, calls: [] };
      return {
        question: q,
        grade: { verdict: 'pass', issues: [] },
        calls: null,
        turns: (card ? turns : play(q)).map((t, i) => ({
          ...t,
          ...extra,
          say: q.turns[i]?.say ?? '',
        })),
      };
    };
    const line = askedLine([outcome('W04', true), outcome('W01', false), outcome('H02', true)]);
    expect(line).toContain('1／2 輪（50.0%，超過一成）');
    expect(line).toContain('W04「太啰嗦了 砍一半」');
    expect(line).not.toContain('H02');
    // A rule about the work, not the wording, made this one wait.
    const ruled = askedLine([outcome('W04', false), outcome('W33', true)]).split('\n');
    expect(ruled[0]).toContain('0／2 輪（0.0%）');
    expect(ruled.slice(1).join()).toContain('1／2 輪（50.0%）');
    expect(ruled.slice(1).join()).toContain('W33');
  });
});

describe('the fake model for trying the apps by hand', () => {
  it('answers every sentence it lists with what it lists for it', () => {
    for (const t of TALK) expect(TALK.find((x) => x.on.test(t.say))?.say).toBe(t.say);
  });
  it('asks which work, and does not ask again once one was picked', () => {
    const asked = (said: string, open: string, rounds = 0) =>
      talk()({
        text: JSON.stringify([open, [{ role: 'user', content: said }]]),
        tools: [],
        schema: null,
        results: [],
        said: [said],
        rounds,
      });
    expect(asked('阳台那篇', '').calls).toMatchObject([{ name: 'works_find' }]);
    const open = `作者正打開這件作品：${JSON.stringify({ id: 'w1', title: '阳台上的薄荷', type: 'article' })}`;
    expect(asked('阳台上的薄荷', open).calls).toEqual([
      { name: 'work_read', input: { work_id: 'w1' } },
    ]);
    expect(asked('阳台上的薄荷', open, 1).text).toContain('《阳台上的薄荷》');
  });
});
