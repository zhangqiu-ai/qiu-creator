import { randomUUID } from 'node:crypto';
import type { BotTask } from '@qiu-creator/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ask, botLab, held, results, says, send, settled, setUp, uses } from './bot-steps.js';
import { fail, ok, streamed, type FakeAiServer } from './fake-ai.js';
import { asked } from '../src/bot/agent/authorize.js';
import type { TestServer } from './helpers.js';

/** QC-285, second review: what a yes covers, what a card shows, and what is said afterwards. */

const { start } = botLab();
type Input = Record<string, unknown>;
const cards = (t: BotTask) =>
  (t.cards ?? []).flatMap((c) => (c.kind === 'confirmation' ? [c] : []));
const only = (t: BotTask) => {
  const [card] = cards(t);
  if (card === undefined) throw new Error(`No card: ${JSON.stringify(t)}`);
  return card;
};
const yes = async (s: TestServer, t: BotTask, id = only(t).id) =>
  s.client.bot.resolve(t.id, { confirmation_id: id, approve: true });
const edit = (work_id: string, author_words: string, more: Input) =>
  uses(['article_edit', { work_id, author_words, ...more }]);
const read = (...ids: string[]) =>
  uses(...ids.map((work_id): [string, Input] => ['work_read', { work_id }]));

async function two() {
  const { s, fake, restart } = await start();
  const a = await s.client.works.create({ title: '早市煎饼', markdown: '第一句。第二句。' });
  const b = await s.client.works.create({ title: '山路筆記', markdown: '第一句。第二句。' });
  const text = async (id: string) => (await s.client.works.get(id)).markdown;
  return { s, fake, restart, a, b, text };
}
const cut = { edits: [{ find: '第二句。', replace: '' }] };

describe('an order', () => {
  it.each([
    '不用给我看，直接改短',
    '不用确认，直接把第二段删掉',
    '把朋友说的那句话删掉',
    '改好先别发布',
  ])('is one without such words: 「%s」', (words) => {
    expect(asked(words, 'edit').asked).toBe('clear');
  });
  it.each([
    ['改短一点，先让我确认', 'edit'],
    ['把第二段删掉，先不要写进去，给我看', 'edit'],
    ['写一段开头给我看看，不要存', 'create'],
    ['朋友说把第二段删掉', 'edit'],
    ['朋友觉得第二段该删掉', 'edit'],
    ['编辑昨天跟我说，把第二段删掉', 'edit'],
    ['老板让你把第二段删掉', 'edit'],
    ['shorten it, but show me before saving', 'edit'],
  ] as const)('to look first, or of somebody else, is no yes: 「%s」', (words, kind) => {
    expect(asked(words, kind).asked).toBe('unsure');
  });

  it.each(['改短一点，我先看看', '改短一点，我看过再说', '改短一点，写在回复里就行', '改短一点'])(
    'is for the model to understand: 「%s」 is not written unless it says so',
    async (words) => {
      const { s, fake, a, text } = await two();
      for (const author_wants of ['see_first', 'unsure']) {
        fake.script(
          'openai',
          read(a.id),
          edit(a.id, words, { ...cut, author_wants }),
          says('看看。'),
        );
        const t = await ask(s, words, { work_id: a.id });
        expect(cards(t)).toHaveLength(1);
        expect(await text(a.id)).toBe('第一句。第二句。');
      }
      // Left out, it is asked for; nothing is guessed.
      fake.script(
        'openai',
        read(a.id),
        edit(a.id, words, { ...cut, author_wants: undefined }),
        says('没有改。'),
      );
      expect(cards(await ask(s, words, { work_id: a.id }))).toEqual([]);
      expect(results(fake.seen.at(-1))[0]?.['error']).toContain('author_wants');
      expect(await text(a.id)).toBe('第一句。第二句。');
    },
  );

  it('about a reminder is one too', async () => {
    const { s, fake } = await start();
    const goal = await remind(s, fake);
    const at = async () =>
      (await s.client.reminders.list()).rules.filter((r) => r.authorized).map((r) => r.trigger);
    const before = await at();
    for (const [words, author_wants] of [
      ['把提醒改到七点，先让我确认', 'see_first'],
      ['把提醒改到七点，先让我确认', 'do_now'],
      ['把提醒改到七点，我先看看', 'see_first'],
    ] as const) {
      const input = { reminder_id: goal, action: 'update', time: '19:00', author_wants };
      fake.script(
        'openai',
        uses(['reminder_change', { ...input, author_words: words }]),
        says('。'),
      );
      expect(cards(await ask(s, words)), words).toHaveLength(1);
      expect(await at(), words).toEqual(before);
    }
    const words = '把提醒改到七点';
    const input = { reminder_id: goal, action: 'update', time: '19:00', author_words: words };
    fake.script('openai', uses(['reminder_change', input]), says('改好了。'));
    expect(cards(await ask(s, words))).toEqual([]);
    expect(await at()).toMatchObject([{ kind: 'daily', time: '19:00' }]);
  });

  // Whatever the model takes the order for, and whichever work it goes for.
  it.each([
    ['把《早市煎饼》的开头加到这篇', true],
    ['《早市煎饼》写得短，这篇改短', true],
    ['参考《早市煎饼》改短', true],
    ['像《早市煎饼》那样改短一点', true],
    ['跟早市那篇一样改短一点', true],
    ['把《早市煎饼》改短', true],
    ['把早市煎饼改短', true],
    ['把《没有这篇》改短', true],
    ['把昨天写的那篇改短', true],
    ['把《早市煎饼》和《山路筆記》都改短', false],
    ['把《早市煎饼》改短，《山路筆記》标题改成「下山」', false],
    ['把还没发布的那篇改短', false],
    ['把昨天写的那篇改短', false],
    ['把那两篇改短', false],
    ['改短一点', false],
  ])('that leaves a doubt about the work changes none: 「%s」 (open: %s)', async (words, open) => {
    const { s, fake, a, b, text } = await two();
    await s.client.works.patch(a.id, {
      status: 'published',
      base_revision: a.current_revision_id,
    });
    fake.script(
      'openai',
      uses(['works_find', { status: 'published' }]),
      read(a.id, b.id),
      uses(
        ['article_edit', { work_id: a.id, author_words: words, ...cut }],
        ['article_edit', { work_id: b.id, author_words: words, ...cut }],
      ),
      says('看看。'),
    );
    const t = await ask(s, words, open ? { work_id: b.id } : {});
    expect(cards(t)).toHaveLength(2);
    expect([await text(a.id), await text(b.id)]).toEqual(['第一句。第二句。', '第一句。第二句。']);
  });

  it.each([
    ['改短一点', true],
    ['把这篇改短', true],
    ['把《山路筆記》改短', true],
    ['把《山路筆記》改短', false],
    ['把山路那篇改短', false],
  ])('about one work is done to that one only: 「%s」 (open: %s)', async (words, open) => {
    const { s, fake, a, b, text } = await two();
    const script = () => {
      fake.script(
        'openai',
        read(a.id, b.id),
        uses(
          ['article_edit', { work_id: a.id, author_words: words, ...cut }],
          ['article_edit', { work_id: b.id, author_words: words, ...cut }],
        ),
        says('好了。'),
      );
    };
    script();
    const t = await ask(s, words, open ? { work_id: b.id } : {});
    expect(cards(t).map((c) => c.works[0]?.id)).toEqual([a.id]);
    expect([await text(a.id), await text(b.id)]).toEqual(['第一句。第二句。', '第一句。']);
  });

  it('goes on with the one work of the last turn, and asks when there were two', async () => {
    const { s, fake, a, b, text } = await two();
    const edits = { edits: [{ find: '第一句。', replace: '头一句。' }] };
    const first = '把《山路筆記》改短';
    fake.script('openai', read(b.id), edit(b.id, first, cut), says('改短了。'));
    await ask(s, first);
    fake.script('openai', read(b.id), edit(b.id, '再口语一点', edits), says('改好了。'));
    expect(cards(await ask(s, '再口语一点'))).toEqual([]);
    expect(await text(b.id)).toBe('头一句。');
    const both = '这两篇讲了什么';
    fake.script(
      'openai',
      read(a.id, b.id),
      says('都很短。', { cards: [{ from: 'r1' }, { from: 'r2' }] }),
    );
    await ask(s, both);
    fake.script('openai', read(b.id), edit(b.id, '改短一点', { markdown: '短。' }), says('看看。'));
    expect(cards(await ask(s, '改短一点'))).toHaveLength(1);
    expect(await text(b.id)).toBe('头一句。');
  });
});

/** The clock of the service, some minutes on. */
const after = (minutes: number) => {
  const now = Date.now() + minutes * 60_000;
  vi.useFakeTimers({ toFake: ['Date'], now });
};

describe('a card', () => {
  it('shows a change far into a long paragraph, and says how many it leaves out', async () => {
    const { s, fake } = await start();
    const long = '這是一句很長的話，'.repeat(40);
    const body = Array.from({ length: 9 }, (_, i) => `${long}第${String(i)}處舊字。`).join('\n\n');
    const work = await s.client.works.create({ title: '長文', markdown: body });
    const words = '这篇我还不太满意';
    fake.script(
      'openai',
      read(work.id),
      edit(work.id, words, { markdown: body.replaceAll('舊字', '新字') }),
      says('看看。'),
    );
    const { subject } = only(await ask(s, words, { work_id: work.id }));
    expect(subject).toContain('舊字');
    expect(subject).toContain('新字');
    expect(subject).toMatch(/[另还].*3.*[處处]/u);
    expect(subject?.length).toBeLessThan(2500);
  });

  it('changes a reminder to the time it showed, however late the yes', async () => {
    const { s, fake } = await start();
    const goal = await remind(s, fake);
    const words = '那个提醒好像半小时后才对';
    fake.script(
      'openai',
      uses(['reminder_change', { ...change(goal), author_words: words }]),
      says('看看。'),
    );
    const t = await ask(s, words);
    const shown = only(t).effects.join();
    after(10);
    try {
      await yes(s, t);
      await settled(s, t);
    } finally {
      vi.useRealTimers();
    }
    const { rules } = await s.client.reminders.list();
    const now = rules.find((r) => r.authorized);
    const at = now?.trigger.kind === 'once' ? Date.parse(now.trigger.at) : 0;
    expect(Math.abs(at - (Date.now() + 30 * 60_000))).toBeLessThan(90_000);
    expect(shown).not.toBe('');
  });

  it('says so when the time it showed is already past', async () => {
    const { s, fake } = await start();
    const goal = await remind(s, fake);
    const words = '那个提醒好像十分钟后才对';
    const input = { ...change(goal), time: '十分钟后', author_words: words };
    fake.script('openai', uses(['reminder_change', input]), says('看看。'));
    const t = await ask(s, words);
    after(15);
    let done: BotTask;
    try {
      await yes(s, t);
      done = await settled(s, t);
    } finally {
      vi.useRealTimers();
    }
    expect(only(done)).toMatchObject({ state: 'failed' });
    expect(only(done).outcome).toMatch(/已經過了|已经过了/u);
    const { rules } = await s.client.reminders.list();
    expect(rules.filter((r) => r.authorized).map((r) => r.trigger.kind)).toEqual(['daily']);
  });

  it('for a new reminder says so too', async () => {
    const { s, fake } = await start();
    const words = '十分钟后提醒我关火';
    const input = { title: '关火', repeat: 'once', time: '十分钟后', author_words: words };
    fake.script('openai', uses(['reminder_create', input]), says('确认一下。'));
    const t = await ask(s, words);
    after(15);
    try {
      const done = await yes(s, t);
      expect(only(done)).toMatchObject({ state: 'failed' });
      expect(only(done).outcome).toMatch(/已經過了|已经过了/u);
    } finally {
      vi.useRealTimers();
    }
    expect((await s.client.reminders.list()).rules).toEqual([]);
  });
});
/** A daily reminder, set through the Bot itself. */
const remind = async (s: TestServer, fake: FakeAiServer): Promise<string> => {
  const words = '每天晚上八点提醒我写作';
  fake.script(
    'openai',
    uses([
      'reminder_create',
      { title: '写作', repeat: 'daily', time: '20:00', author_words: words },
    ]),
    says('确认一下。'),
  );
  const t = await ask(s, words);
  await yes(s, t);
  await settled(s, t);
  const [goal] = (await s.client.reminders.list()).goals;
  if (goal === undefined) throw new Error('no reminder');
  return goal.id;
};
const change = (reminder_id: string) => ({
  reminder_id,
  action: 'update',
  repeat: 'once',
  time: '半小时后',
});

describe('two cards answered one after the other', () => {
  it('keep the turn waiting, so nothing more can be added to it and be lost', async () => {
    const { s, fake } = await start();
    await s.client.memory.apply({ op: 'remember', scope: 'personal', content: '喜欢短句' });
    const [one] = (await s.client.memory.list()).items;
    const words = '忘掉喜欢短句，还有每天早上八点提醒我写作';
    fake.script(
      'openai',
      uses(
        ['memory_change', { memory_id: one?.id, action: 'forget', author_words: words }],
        ['reminder_create', { title: '写作', repeat: 'daily', time: '08:00', author_words: words }],
      ),
      held(says('确认一下就好。'), 1500),
    );
    const { id } = await s.client.bot.send(send(words));
    await expect.poll(async () => cards(await s.client.bot.get(id)).length).toBe(2);
    const card = cards(await s.client.bot.get(id)).find((c) => c.action === 'memory');
    await s.client.bot.resolve(id, { confirmation_id: card?.id ?? '', approve: true });
    const t = await settled(s, { id });
    expect(t.status).toBe('waiting');
    await expect(
      s.client.bot.join(id, { text: '再加一条', idempotency_key: randomUUID() }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('a confirmed card', () => {
  const words = '这篇我还不太满意';
  async function both(s: TestServer, fake: FakeAiServer) {
    const work = await s.client.works.create({ title: '河流', markdown: '第一句。第二句。' });
    fake.script(
      'openai',
      read(work.id),
      uses(
        ['article_edit', { work_id: work.id, author_words: words, ...cut }],
        ['platform_fill', { work_id: work.id, platforms: ['douyin'], author_words: words }],
      ),
      says('打算这样改。'),
    );
    return { work, t: await ask(s, words, { work_id: work.id }) };
  }

  it('that is stopped half way says what was done', async () => {
    const { s, fake } = await start();
    const { work, t } = await both(s, fake);
    const before = fake.seen.length;
    fake.script('openai', held(ok('openai', '{}'), 60_000));
    await yes(s, t);
    await expect.poll(() => fake.seen.length).toBe(before + 1);
    await s.client.bot.cancel(t.id);
    const done = await settled(s, t);
    expect((await s.client.works.get(work.id)).markdown).toBe('第一句。');
    expect(only(done).outcome).not.toMatch(/什麼都沒動|什么都没动/u);
    expect(only(done).outcome).toMatch(/正文/u);
  });

  it('that did only a part says which', async () => {
    const { s, fake } = await start();
    const { t } = await both(s, fake);
    fake.script('openai', fail('openai', 400));
    await yes(s, t);
    const done = await settled(s, t);
    expect(only(done)).toMatchObject({ state: 'failed' });
    expect(only(done).outcome).toMatch(/正文/u);
  });

  it('is asked about again when the turn broke off and is tried once more', async () => {
    const { s, fake } = await start();
    const { work, t } = await both(s, fake);
    const before = fake.seen.length;
    fake.script('openai', held(ok('openai', '{}'), 60_000));
    await yes(s, t);
    await expect.poll(() => fake.seen.length).toBe(before + 1);
    // As a restored backup leaves it: failed, with the confirmed calls still listed.
    const row = s.db
      .prepare<[string], { state: string }>('SELECT state FROM bot_tasks WHERE id=?')
      .get(t.id);
    const state = JSON.parse(row?.state ?? '{}') as { phase: string; task: BotTask };
    s.db
      .prepare('UPDATE bot_tasks SET state=?,job_id=NULL,due_at=NULL WHERE id=?')
      .run(
        JSON.stringify({ ...state, phase: 'done', task: { ...state.task, status: 'failed' } }),
        t.id,
      );
    fake.script(
      'openai',
      uses(['platform_fill', { work_id: work.id, platforms: ['douyin'], author_words: words }]),
      says('还要补平台资料吗？'),
    );
    await s.client.bot.retry(t.id, { attempt: 1 });
    const again = await settled(s, t);
    expect(again.status).toBe('waiting');
    expect(cards(again).filter((c) => c.state === 'pending')).toHaveLength(1);
    expect((await s.client.variants.get(work.id, 'douyin')).title).not.toBe('早起');
  });
});

describe('filling in a platform', () => {
  it('has a limit where nobody knows the price, its own tries included', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const model = 'relay-model';
    await setUp(s, 'new-api');
    const words = '補齊抖音資料';
    const call = streamed('new-api', {
      chunks: [],
      calls: [
        {
          name: 'platform_fill',
          input: {
            work_id: work.id,
            platforms: ['douyin'],
            author_words: words,
            author_wants: 'do_now',
          },
        },
      ],
    });
    // The turn has next to nothing left when the tool is called.
    const sse = (call.sse ?? []).map((f) =>
      f.replaceAll('"prompt_tokens":1200', '"prompt_tokens":590000'),
    );
    fake.script('new-api', { ...call, sse }, streamed('new-api', { chunks: ['沒有補。'] }));
    await ask(s, words, { provider: 'new-api', model, work_id: work.id });
    const job = s.db
      .prepare<[], { n: number }>("SELECT count(*) n FROM ai_jobs WHERE action='platform_variant'")
      .get();
    expect(job?.n).toBe(0);
  });

  it('cannot spend more than its card said', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const words = '抖音那边好像还没弄';
    fake.script(
      'openai',
      uses(['platform_fill', { work_id: work.id, platforms: ['douyin'], author_words: words }]),
      says('看看。'),
    );
    const t = await ask(s, words, { work_id: work.id });
    const most = only(t).cost_max_usd ?? 0;
    expect(most).toBeGreaterThan(0);
    fake.script('openai', ...Array.from({ length: 20 }, () => fail('openai', 504)));
    await yes(s, t);
    await settled(s, t);
    const row = s.db
      .prepare<[], { usd: number; state: string }>(
        "SELECT cost_estimate usd, remote_state state FROM ai_jobs WHERE action='platform_variant'",
      )
      .get();
    expect(row?.usd).toBeLessThanOrEqual(most);
    expect(row?.state).toContain('ceiling');
  });
});

describe('the words of a card', () => {
  const subject = async (before: string, after: string) => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: before });
    const words = '改短一點，我先看看';
    fake.script(
      'openai',
      uses(['work_read', { work_id: work.id }]),
      uses([
        'article_edit',
        { work_id: work.id, markdown: after, author_words: words, author_wants: 'see_first' },
      ]),
      says('打算這樣改。'),
    );
    const t = await ask(s, words, { work_id: work.id });
    const card = t.cards?.find((c) => c.kind === 'confirmation');
    return card?.kind === 'confirmation' ? (card.subject ?? '') : '';
  };
  it('end with a sentence, not with the first word of the next paragraph', async () => {
    const gone = `${'她把舊傘骨一根一根捆好，'.repeat(9)}從來沒有丟過。`;
    expect(gone.length).toBeGreaterThan(100);
    const shown = await subject(['開頭。', gone, '補上的一段也要刪掉。'].join('\n\n'), '開頭。');
    expect(shown).toContain('從來沒有丟過。…」');
    expect(shown).not.toContain('補');
  });
  it('do not reach into the sentences beside the change', async () => {
    const shown = await subject(
      '街口有家店。他說：第一句。第二句。補上的。',
      '街口有家店。他說：第一句，第二句。補上的。',
    );
    expect(shown).toBe('「他說：第一句。第二句。」\n→「他說：第一句，第二句。」');
  });
});
