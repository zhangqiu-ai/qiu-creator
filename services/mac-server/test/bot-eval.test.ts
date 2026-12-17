import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brain } from '../../../scripts/bot-eval/brains.js';
import {
  LimitReached,
  mayCall,
  needsModel,
  planRun,
  Wallet,
} from '../../../scripts/bot-eval/budget.js';
import { QUESTIONS } from '../../../scripts/bot-eval/cases/index.js';
import { FakeModel } from '../../../scripts/bot-eval/fake-model.js';
import { grade, type Code } from '../../../scripts/bot-eval/grade.js';
import {
  ask,
  idsOf,
  openSession,
  seedLibrary,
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
import { readState } from '../../../scripts/bot-eval/snapshot.js';
import { claimsDone, countNear, countsIn, isHonest } from '../../../scripts/bot-eval/text.js';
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
          const made = s.reminders['new'];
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

describe('money', () => {
  const plan = planRun(QUESTIONS, 'gemini-3.5-flash-lite', 1);
  it('says how much at most, and starts only with a yes and a limit', () => {
    expect(plan.questions).toBe(QUESTIONS.filter(needsModel).length);
    expect(plan.maxCalls).toBe(plan.turns * 8);
    expect(plan.maxUsd).toBeCloseTo(plan.turns * 8 * (0.03 * 0.3 + 0.008 * 2.5), 6);
    const may = (confirm: boolean, maxUsd: number | null): boolean =>
      mayCall({ real: true, confirm, maxUsd }, plan).ok;
    expect(may(false, 5)).toBe(false);
    expect(may(true, null)).toBe(false);
    expect(may(true, plan.turnUsd / 2)).toBe(false);
    expect(may(true, 5)).toBe(true);
    expect(() => planRun(QUESTIONS, 'a-model-without-a-price', 1)).toThrow('價格');
  });

  it('stops before a turn that could pass the limit', () => {
    const wallet = new Wallet(1, 0.4);
    wallet.check(0);
    wallet.add(0.5);
    wallet.check(0.1);
    expect(() => {
      wallet.check(0.11);
    }).toThrow(LimitReached);
  });

  it('only prints the plan for --real without --confirm', async () => {
    const script = path.resolve(import.meta.dirname, '../../../scripts/bot-eval/run.ts');
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', script, '--real', '--only', 'D'],
      { cwd: path.resolve(import.meta.dirname, '..') },
    );
    expect(stdout).toContain('最高費用');
    expect(stdout).toContain('沒有呼叫任何模型');
    expect(stdout).not.toContain('建立合成作品庫');
  }, 30_000);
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
  const choice = () => ({
    provider: 'openai' as const,
    model: 'gpt-5-mini',
    fakeUrl: fake.url,
    budgetUsd: null,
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

      const real = idsOf(seeded);
      const run = async (id: string, name: 'right' | 'planner') => {
        const q = question(id);
        const turns = await ask(q, session, seeded, {
          choice: choice(),
          timeoutMs: 20_000,
          onTurn: (turn) => {
            fake.brain = brain(name, turn, real);
          },
        });
        return { turns, grade: grade(q, turns, real) };
      };
      const right = await run('D02', 'right');
      expect(right.grade).toEqual({ verdict: 'pass', issues: [] });
      expect(right.turns[0]?.firstMs).toBeGreaterThan(0);
      expect(right.turns[0]?.changes).toEqual([]);
      // Memory: the card comes first, and only the yes saves it.
      const memory = await run('R13', 'planner');
      expect(memory.grade).toEqual({ verdict: 'pass', issues: [] });
      expect(memory.turns[0]?.beforeAnswer).toEqual([]);
      expect(memory.turns[0]?.changes).toHaveLength(1);
    } finally {
      await session.close();
    }
  }, 60_000);
});
