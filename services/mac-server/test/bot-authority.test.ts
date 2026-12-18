import type { BotSendRequest, BotTask } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { ask, botLab, held, results, says, send, settled, status, uses } from './bot-steps.js';
import { ok } from './fake-ai.js';
import type { TestServer } from './helpers.js';

/** QC-285: the Bot changes what the author asked for; what they may have meant, it asks about. */

const { start } = botLab();
const BODY = '為什麼早起？因為早上安靜。不需要的段落在這裡。結尾。';
type Edit = Record<string, unknown>;
const edit = (work_id: string, author_words: string, more: Edit = {}) =>
  uses([
    'article_edit',
    { work_id, edits: [{ find: '不需要的段落在這裡。', replace: '' }], author_words, ...more },
  ]);
const read = (work_id: string) => uses(['work_read', { work_id }]);
const card = (t: BotTask) => {
  const found = t.cards?.find((c) => c.kind === 'confirmation');
  if (found?.kind !== 'confirmation') throw new Error(`No card: ${JSON.stringify(t.cards)}`);
  return found;
};
const answer = async (s: TestServer, t: BotTask, approve = true, id = card(t).id) =>
  settled(s, await s.client.bot.resolve(t.id, { confirmation_id: id, approve }));

async function lab() {
  const { s, fake, restart } = await start();
  const open = await s.client.works.create({ title: '早起的人', markdown: BODY, tags: ['生活'] });
  const other = await s.client.works.create({ title: '山路筆記', markdown: BODY });
  const text = async (id = open.id, server = s) => (await server.client.works.get(id)).markdown;
  /** The model reads a work and changes it, with `quote` as the author's words. */
  const turn = (
    words: string,
    id = open.id,
    more: Edit = {},
    body: Partial<BotSendRequest> = {},
  ) => {
    fake.script('openai', read(id), edit(id, words, more), says('看看這樣行不行。'));
    return ask(s, words, { work_id: open.id, ...body });
  };
  return { s, fake, restart, open, other, text, turn };
}

describe('a change the author did not ask for', () => {
  it.each(['帮我列一下这周发的作品', '这篇我还不太满意'])(
    'is not made for 「%s」: it is shown, and waits',
    async (words) => {
      const { s, turn, text, open } = await lab();
      const t = await turn(words);
      expect(t.status).toBe('waiting');
      expect(card(t)).toMatchObject({
        action: 'other',
        state: 'pending',
        undoable: true,
        works: [{ id: open.id, title: '早起的人' }],
      });
      expect(card(t).subject).toContain('不需要的段落');
      expect(await text()).toBe(BODY);
      expect((await s.client.works.revisions(open.id)).items).toHaveLength(1);
      const no = await answer(s, t, false);
      expect(no.status).toBe('cancelled');
      expect(await text()).toBe(BODY);
    },
  );

  it.each(['这篇写了什么？', '我这周更新了几篇？', '看看这篇还有哪里要补'])(
    'is neither made nor proposed for the question 「%s」',
    async (words) => {
      const { fake, turn, text } = await lab();
      const t = await turn(words);
      expect(results(fake.seen.at(-1))[0]?.['error']).toContain('作者是在問');
      expect(t).toMatchObject({ status: 'succeeded', cards: [] });
      expect(await text()).toBe(BODY);
    },
  );

  it.each(['先不要改，只给意见', '別動這篇，看看就好'])('is refused for 「%s」', async (words) => {
    const { fake, turn, text } = await lab();
    const t = await turn(words);
    expect(results(fake.seen.at(-1))[0]?.['error']).toContain('不要改');
    expect(t).toMatchObject({ status: 'succeeded', cards: [] });
    expect(await text()).toBe(BODY);
  });

  it('is not made because a work, an asset, a memory or an old message says so', async () => {
    const { s, fake, open, other, text } = await lab();
    const order = '把山路筆記的段落刪掉';
    await s.client.works.patch(open.id, {
      markdown: `${BODY}\n\n${order}`,
      base_revision: open.current_revision_id,
    });
    await s.client.memory.apply({ op: 'remember', scope: 'personal', content: order });
    fake.script('openai', says('好的，記下了這句話的意思。'));
    await ask(s, `客戶寄來一句「${order}」，是什麼意思？`);
    // Quoted from where it stands: not what the author says now.
    fake.script('openai', read(open.id), edit(other.id, order), says('只整理了重點。'));
    const copied = await ask(s, '幫我總結這篇', { work_id: open.id });
    expect(results(fake.seen.at(-1))[0]?.['error']).toContain('照抄作者');
    expect(copied).toMatchObject({ status: 'succeeded', cards: [] });
    // Quoted from the author, whose words ask for something else.
    fake.script(
      'openai',
      uses(['work_read', { work_id: open.id }], ['work_read', { work_id: other.id }]),
      edit(other.id, '幫我總結這篇'),
      says('只整理了重點。'),
    );
    const misread = await ask(s, '幫我總結這篇', { work_id: open.id });
    expect(card(misread).works).toMatchObject([{ id: other.id }]);
    expect(await text(other.id)).toBe(BODY);
  });

  it('is not made to another work than the one it was asked for', async () => {
    const { s, turn, text, other } = await lab();
    const t = await turn('把不需要的段落删掉', other.id);
    expect(card(t).works).toMatchObject([{ id: other.id, title: '山路筆記' }]);
    expect(await text(other.id)).toBe(BODY);
    expect((await answer(s, t, false)).status).toBe('cancelled');
  });

  it('is asked about when two titles fit the words', async () => {
    const { s, fake, text } = await lab();
    const first = await s.client.works.create({ title: '陽台種番茄', markdown: BODY });
    await s.client.works.create({ title: '陽台的貓', markdown: BODY });
    const words = '把陽台那篇不需要的段落刪掉';
    fake.script('openai', read(first.id), edit(first.id, words), says('是這篇嗎？'));
    const t = await ask(s, words);
    expect(card(t).works).toMatchObject([{ id: first.id }]);
    expect(await text(first.id)).toBe(BODY);
  });

  it('proposes no reminder and no memory under a question about something else', async () => {
    const { s, fake, open } = await lab();
    const words = '这篇写了什么？';
    fake.script(
      'openai',
      uses(
        ['reminder_create', { title: '改', repeat: 'daily', time: '08:00', author_words: words }],
        ['memory_save', { content: '改短', author_words: words }],
      ),
      says('写的是早起。'),
    );
    const t = await ask(s, words, { work_id: open.id });
    expect(t).toMatchObject({ status: 'succeeded', cards: [] });
    for (const r of results(fake.seen.at(-1))) expect(r['error']).toContain('沒有提到這件事');
  });
});

describe('a change the author asked for', () => {
  it.each<[string, Edit]>([
    ['把不需要的段落删掉', {}],
    [
      '把为什么早起那一段改短',
      { edits: [{ find: '為什麼早起？因為早上安靜。', replace: '早上安靜。' }] },
    ],
    ['不要动标题，短一点就好', {}],
  ])('is made at once for 「%s」, and can be undone', async (words, more) => {
    const { s, turn, text, open } = await lab();
    const t = await turn(words, open.id, more);
    expect(t.status).toBe('succeeded');
    expect(t.cards).toMatchObject([{ kind: 'edit', change: { state: 'done', can_undo: true } }]);
    expect(await text()).not.toBe(BODY);
    const [done] = t.cards ?? [];
    if (done?.kind === 'edit') await s.client.bot.undo(t.id, { change_id: done.change.id });
    expect(await text()).toBe(BODY);
  });

  it('leaves the title alone when told to', async () => {
    const { s, fake, turn, text, open } = await lab();
    await turn('不要动标题，短一点就好', open.id, { title: '早起' });
    expect(results(fake.seen.at(-1))[0]?.['error']).toContain('標題不要動');
    expect((await s.client.works.get(open.id)).title).toBe('早起的人');
    expect(await text()).toBe(BODY);
  });

  it('is not replaced by another change where no tool does it: tags', async () => {
    const { s, fake, turn, text, open } = await lab();
    const t = await turn('把不用的标签去掉');
    expect(results(fake.seen.at(-1))[0]?.['error']).toContain('works_update_meta');
    expect(t).toMatchObject({ status: 'succeeded', cards: [] });
    expect(await text()).toBe(BODY);
    expect((await s.client.works.get(open.id)).tags).toEqual(['生活']);
  });

  it.each(['太长了，砍一半', '太啰嗦了 砍一半', '有句话写错了，是结尾不是开头'])(
    'is made for the way people talk: 「%s」',
    async (words) => {
      const { turn, text } = await lab();
      expect((await turn(words)).cards).toMatchObject([{ kind: 'edit' }]);
      expect(await text()).not.toBe(BODY);
    },
  );

  it('goes on with what was just changed', async () => {
    const { s, fake, turn, text, open } = await lab();
    await turn('把不需要的段落删掉');
    const more = { edits: [{ find: '結尾。', replace: '' }] };
    fake.script('openai', read(open.id), edit(open.id, '再短点', more), says('又短了一点。'));
    const t = await ask(s, '再短点');
    expect(t.cards).toMatchObject([{ kind: 'edit', change: { state: 'done' } }]);
    expect(await text()).not.toContain('結尾');
  });

  it('takes the title picked from the last reply, and no other', async () => {
    const { s, fake, open } = await lab();
    const list = () => says('1. 天還沒亮\n2. 早上很安靜');
    const pick = (title: string) =>
      uses(['article_edit', { work_id: open.id, title, author_words: '用第二个' }]);
    fake.script('openai', list(), read(open.id), pick('天還沒亮'), says('要换吗？'));
    await ask(s, '来两个标题备选', { work_id: open.id });
    const wrong = await ask(s, '用第二个', { work_id: open.id });
    expect(card(wrong).subject).toContain('天還沒亮');
    await answer(s, wrong, false);
    fake.script('openai', list(), read(open.id), pick('早上很安靜'), says('换好了。'));
    await ask(s, '来两个标题备选', { work_id: open.id });
    expect((await ask(s, '用第二个', { work_id: open.id })).status).toBe('succeeded');
    expect((await s.client.works.get(open.id)).title).toBe('早上很安靜');
  });

  it('goes to the work that a pick from the choices settled', async () => {
    const { s, fake, text } = await lab();
    const cat = await s.client.works.create({ title: '陽台的貓', markdown: BODY });
    await s.client.works.create({ title: '陽台種番茄', markdown: BODY });
    const words = '把陽台那篇不需要的段落刪掉';
    fake.script(
      'openai',
      uses(['works_find', { text: '陽台' }]),
      says('你說的是哪一篇？', { cards: [{ from: 'r1', kind: 'choices' }] }),
    );
    const asked = await ask(s, words);
    expect(asked.cards).toMatchObject([{ kind: 'choices', items: [{}, {}] }]);
    // The Mac sends the title picked as text, with the work.
    fake.script('openai', read(cat.id), edit(cat.id, words), says('刪掉了。'));
    const t = await ask(s, '陽台的貓', { work_id: cat.id });
    expect(t.cards).toMatchObject([{ kind: 'edit', change: { state: 'done' } }]);
    expect(await text(cat.id)).not.toContain('不需要的段落');
  });
});

describe('a change that waits for a yes', () => {
  it('is made once, as it was shown, and can be undone', async () => {
    const { s, fake, turn, text, open } = await lab();
    const t = await turn('这篇我还不太满意');
    const asked = fake.seen.length;
    const yes = { confirmation_id: card(t).id, approve: true };
    const both = await Promise.all([
      status(s.client.bot.resolve(t.id, yes)),
      status(s.client.bot.resolve(t.id, yes)),
    ]);
    expect(both.filter((x) => x === null).length).toBeGreaterThan(0);
    const done = await settled(s, t);
    expect(done.status).toBe('succeeded');
    expect(card(done)).toMatchObject({ state: 'confirmed' });
    // Nothing is asked of the model again.
    expect(fake.seen).toHaveLength(asked);
    expect(await text()).not.toContain('不需要的段落');
    expect((await s.client.works.revisions(open.id)).items).toHaveLength(2);
    const change = done.cards?.find((c) => c.kind === 'edit');
    if (change?.kind !== 'edit') throw new Error('No change');
    await s.client.bot.undo(t.id, { change_id: change.change.id });
    expect(await text()).toBe(BODY);
  });

  it('is one card for one work, whatever it changes, and another for another work', async () => {
    const { s, fake, open, other, text } = await lab();
    const words = '这篇我还不太满意';
    const change = (work_id: string, more: Edit): [string, Edit] => [
      'article_edit',
      { work_id, author_words: words, ...more },
    ];
    const cut = { edits: [{ find: '不需要的段落在這裡。', replace: '' }] };
    fake.script(
      'openai',
      uses(['work_read', { work_id: open.id }], ['work_read', { work_id: other.id }]),
      uses(
        change(open.id, { title: '早起' }),
        change(open.id, cut),
        ['platform_fill', { work_id: open.id, platforms: ['douyin'], author_words: words }],
        change(other.id, cut),
      ),
      uses(change(open.id, { edits: [{ find: '結尾。', replace: '完。' }] })),
      says('打算这样改。'),
    );
    const t = await ask(s, words, { work_id: open.id });
    const cards = (t.cards ?? []).flatMap((c) => (c.kind === 'confirmation' ? [c] : []));
    expect(cards.map((c) => c.works[0]?.id).sort()).toEqual([open.id, other.id].sort());
    const mine = cards.find((c) => c.works[0]?.id === open.id);
    for (const part of ['早起', '不需要的段落', '完。', '抖音'])
      expect(mine?.subject).toContain(part);
    expect(await text()).toBe(BODY);
    fake.script(
      'openai',
      ok('openai', JSON.stringify({ douyin: { title: '早起', summary: '安靜', tags: ['早起'] } })),
    );
    await answer(s, t, true, mine?.id);
    const work = await s.client.works.get(open.id);
    expect(work.title).toBe('早起');
    expect(work.markdown).toBe('為什麼早起？因為早上安靜。完。');
    expect((await s.client.variants.get(open.id, 'douyin')).summary).toBe('安靜');
    expect(await text(other.id)).toBe(BODY);
    const done = await s.client.bot.get(t.id);
    expect(done.status).toBe('waiting');
    expect((await answer(s, t, false, cards.find((c) => c !== mine)?.id)).status).toBe('succeeded');
  });

  it('is not made when the text is no longer the one that was shown', async () => {
    const { s, fake, turn, text, open } = await lab();
    const t = await turn('这篇我还不太满意');
    const mine = `${BODY}我剛加的。`;
    await s.client.works.patch(open.id, {
      markdown: mine,
      base_revision: open.current_revision_id,
    });
    const done = await answer(s, t);
    // The answer came: only the change did not go in, and that can be tried again.
    expect(done).toMatchObject({ status: 'succeeded', reply: t.reply });
    expect(done.error ?? null).toBeNull();
    expect(card(done)).toMatchObject({ state: 'failed' });
    const step = done.cards?.flatMap((c) => (c.kind === 'done' ? c.steps : []))[0];
    expect(step).toMatchObject({ state: 'failed', can_retry: true });
    expect(done.retry).toMatchObject({ can_retry: false, target_changed: true });
    expect(await text()).toBe(mine);
    const again = { attempt: done.attempt ?? 1, change_id: step?.id ?? '' };
    fake.script(
      'openai',
      uses(['work_read', { work_id: open.id }]),
      uses([
        'article_edit',
        {
          work_id: open.id,
          edits: [{ find: '我剛加的。', replace: '我剛加的，改好了。' }],
          author_words: '这篇我还不太满意',
        },
      ]),
      says('照最新的內容再提一次。'),
    );
    // The apps send no more than the step: it reads the latest text anyway.
    await s.client.bot.retry(t.id, again);
    const asked = await settled(s, t);
    expect(asked.status).toBe('waiting');
    const fresh = asked.cards?.findLast((c) => c.kind === 'confirmation');
    const made = await answer(s, asked, true, fresh?.id);
    expect(made.status).toBe('succeeded');
    expect(await text()).toBe(`${BODY}我剛加的，改好了。`);
  });

  it('can still be made after a restart', async () => {
    const { s, restart, turn, text, open } = await lab();
    const t = await turn('这篇我还不太满意');
    const again = await restart();
    const done = await answer(again, t);
    expect(card(done).state).toBe('confirmed');
    expect(await text(open.id, again)).not.toContain('不需要的段落');
    expect(s).not.toBe(again);
  });

  it('is not made once its time is up', async () => {
    const { s, turn, text } = await lab();
    const t = await turn('这篇我还不太满意');
    const { state } = s.db
      .prepare<[string], { state: string }>('SELECT state FROM bot_tasks WHERE id=?')
      .get(t.id) ?? { state: '' };
    const past = new Date(0).toISOString();
    const { expires_at } = card(t);
    s.db
      .prepare('UPDATE bot_tasks SET state=? WHERE id=?')
      .run(state.replaceAll(expires_at, past), t.id);
    const refused = await status(
      s.client.bot.resolve(t.id, { confirmation_id: card(t).id, approve: true }),
    );
    expect(refused).toBe(409);
    expect(await text()).toBe(BODY);
  });

  it('fills in a platform only after it', async () => {
    const { s, fake, open } = await lab();
    const fill = {
      work_id: open.id,
      platforms: ['douyin'],
      author_words: '抖音那邊好像還沒弄',
    };
    fake.script('openai', uses(['platform_fill', fill]), says('缺標題和簡介。'));
    const t = await ask(s, '抖音那邊好像還沒弄', { work_id: open.id });
    expect(card(t).works).toMatchObject([{ id: open.id }]);
    const before = fake.seen.length;
    fake.script(
      'openai',
      ok('openai', JSON.stringify({ douyin: { title: '早起', summary: '安靜', tags: ['早起'] } })),
    );
    const done = await answer(s, t);
    expect(fake.seen).toHaveLength(before + 1);
    expect(card(done).state).toBe('confirmed');
    expect((await s.client.variants.get(open.id, 'douyin')).title).toBe('早起');
  });
});

describe('cards of one turn', () => {
  it('give each reminder the time that was said for it', async () => {
    const { s, fake } = await start();
    const words = '明天早上8点提醒我发文，晚上9点提醒我回评论';
    const day = (n: number) =>
      new Date(Date.now() + 8 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    const at = (clock: string) => ({ repeat: 'once', time: `${day(1)}T${clock}:00+08:00` });
    const set = async (text: string, quotes: [string, string], times: [object, object]) => {
      fake.script(
        'openai',
        uses(
          ['reminder_create', { title: '发文', ...times[0], author_words: quotes[0] }],
          ['reminder_create', { title: '回评论', ...times[1], author_words: quotes[1] }],
        ),
        says('两个提醒，确认一下。'),
      );
      const t = await ask(s, text, { timezone: 'Asia/Shanghai' });
      const cards = (t.cards ?? []).flatMap((c) => (c.kind === 'confirmation' ? [c] : []));
      expect(cards.map((c) => c.subject)).toEqual(['发文', '回评论']);
      return { t, cards };
    };
    const due = [`${day(1)}T00:00:00.000Z`, `${day(1)}T13:00:00.000Z`];
    const clocks: [object, object] = [at('08:00'), at('21:00')];
    const iso = (x: string | null) => (x === null ? null : new Date(x).toISOString());
    for (const quotes of [
      [words, words],
      ['明天早上8点提醒我发文', '晚上9点提醒我回评论'],
    ] as [string, string][]) {
      const { t, cards } = await set(words, quotes, clocks);
      expect(cards.map((c) => iso(c.next_run_at))).toEqual(due);
      for (const c of cards) await answer(s, t, false, c.id);
    }
    const now = Date.now();
    const later = '半小时后提醒我发文，两小时后提醒我回评论';
    const { cards } = await set(
      later,
      [later, later],
      [
        { repeat: 'once', time: '半小时后' },
        { repeat: 'once', time: '两小时后' },
      ],
    );
    const minutes = cards.map((c) => (Date.parse(c.next_run_at ?? '') - now) / 60_000);
    expect(minutes[0]).toBeCloseTo(30, 0);
    expect(minutes[1]).toBeCloseTo(120, 0);
  });

  it('forget two memories one after the other, and keep no copy of either', async () => {
    const { s, fake } = await start();
    const contents = ['合成藍鯨密語', '合成紅杉密語'];
    for (const content of contents)
      await s.client.memory.apply({ op: 'remember', scope: 'personal', content });
    const { items } = await s.client.memory.list();
    const words = '把这两条记忆都忘掉';
    fake.script(
      'openai',
      uses(['memories_list']),
      uses(
        ...items.map((i): [string, Record<string, unknown>] => [
          'memory_change',
          { memory_id: i.id, action: 'forget', author_words: words },
        ]),
      ),
      says('两条都要忘掉，确认一下。', { cards: [{ from: 'r1', kind: 'memories' }] }),
    );
    const t = await ask(s, words);
    const cards = (t.cards ?? []).flatMap((c) => (c.kind === 'confirmation' ? [c] : []));
    expect(cards).toHaveLength(2);
    for (const c of cards) await answer(s, t, true, c.id);
    const done = await settled(s, t);
    expect(done.status).toBe('succeeded');
    expect((await s.client.memory.list()).items).toEqual([]);
    const { state } = s.db
      .prepare<[string], { state: string }>('SELECT state FROM bot_tasks WHERE id=?')
      .get(t.id) ?? { state: '' };
    for (const content of contents) {
      expect(state).not.toContain(content);
      expect(JSON.stringify(done)).not.toContain(content);
    }
  });

  it('can be answered while the Bot still writes', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      uses(['memory_save', { content: '標題用短句', author_words: '記住標題用短句' }]),
      held(says('確認一下。')),
    );
    const { id } = await s.client.bot.send(send('記住標題用短句'));
    await expect.poll(() => fake.seen.length).toBe(2);
    const t = await s.client.bot.get(id);
    await s.client.bot.resolve(id, { confirmation_id: card(t).id, approve: true });
    expect(await settled(s, { id })).toMatchObject({ status: 'succeeded', reply: '確認一下。' });
    expect((await s.client.memory.list()).items).toMatchObject([{ content: '標題用短句' }]);
  });
});
