import { AI_PRICE_TABLE, type BotCard } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { chatTools } from '../src/bot/agent/instructions.js';
import { MAX_STEPS, turnLimit } from '../src/bot/agent/limit.js';
import { parted, suggestions, visible } from '../src/bot/agent/reply.js';
import { aroundQuotes, explained, phrase, wording } from '../src/bot/agent/script.js';
import { thinkingFrom, writes } from '../src/bot/agent/thinking.js';
import { TOOLS } from '../src/bot/agent/tools.js';
import { ask, botLab, says, sent, setUp, uses } from './bot-steps.js';
import { streamed } from './fake-ai.js';
import { TEST_TOKEN } from './helpers.js';

/** QC-289: words and cards come in one answer, quickly, in the author's script. */

const PROVIDERS = ['openai', 'anthropic', 'gemini', 'new-api'] as const;
const { start } = botLab();
const modelOf = (p: string) => (p === 'new-api' ? { model: 'relay-model' } : {});

describe('an answer with a last line for the Mac', () => {
  const LAST = '§§{"cards":[{"from":"r1","kind":"works"}],"next":["看看草稿"]}';

  it('never shows any of that line, wherever the stream is cut', () => {
    const written = `這週發了 6 件。\n\n${LAST}`;
    let before = '';
    for (let n = 0; n <= written.length; n += 1) {
      const now = visible(written.slice(0, n));
      expect(now.startsWith(before)).toBe(true);
      expect('這週發了 6 件。'.startsWith(now)).toBe(true);
      before = now;
    }
    expect(before).toBe('這週發了 6 件。');
    expect(visible('見 §§ 12 和 13')).toBe('見 §§ 12 和 13');
  });

  it('is read apart, also in a code block, without its mark, cut off or badly written', () => {
    const wish = { cards: [{ from: 'r1', kind: 'works' }], next: ['看看草稿'], used_memory: [] };
    expect(parted(`好。\n${LAST}`)).toEqual({ text: '好。', wish, whole: true });
    expect(parted(`好。\n\`\`\`json\n${LAST}\n\`\`\``)).toEqual({
      text: '好。',
      wish,
      whole: true,
    });
    expect(parted(`好。\n${LAST.slice(2)}`)).toEqual({ text: '好。', wish, whole: true });
    expect(parted(`好。\n${LAST.slice(0, 30)}`)).toEqual({ text: '好。', wish: null, whole: true });
    expect(parted('好。\n§§')).toEqual({ text: '好。', wish: null, whole: false });
    expect(parted('用 {"a":1} 表示。').text).toBe('用 {"a":1} 表示。');
    expect(parted('好。\n§§{"cards":"all","next":"x"}').wish).toEqual({
      next: [],
      used_memory: [],
    });
  });

  it.each(PROVIDERS)('takes no question of its own with %s, and streams only words', async (p) => {
    const { s, fake } = await start();
    await setUp(s, p);
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    const stop = new AbortController();
    let heard = '';
    const stream = await fetch(`${s.baseUrl}/api/v1/events?bot_stream=1`, {
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      signal: stop.signal,
    });
    const reading = (async () => {
      for await (const piece of stream.body as ReadableStream<Uint8Array>)
        heard += new TextDecoder().decode(piece);
    })().catch(() => undefined);
    fake.script(
      p,
      streamed(p, { chunks: [], calls: [{ name: 'works_find', input: { text: '河流' } }] }),
      streamed(p, {
        chunks: [
          '還是',
          '草稿。',
          '\n\n§',
          '§{"cards":[{"fr',
          'om":"r1"}],"next":["看看還沒發的"]}',
        ],
      }),
    );
    const t = await ask(s, '河流寫到哪了', { provider: p, ...modelOf(p) });
    await expect.poll(() => heard).toContain('"succeeded"');
    stop.abort();
    await reading;
    expect(heard).toContain('還是');
    expect(heard).not.toContain('§');
    expect(heard).not.toContain('\\"from\\"');
    expect(fake.for(p)).toHaveLength(2);
    expect(t).toMatchObject({
      status: 'succeeded',
      reply: '還是草稿。',
      next: ['看看還沒發的'],
      cards: [{ kind: 'works', items: [{ id: work.id }] }],
    });
  });

  it('gets a card from the Mac when the model forgets the line, or it cannot be read', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流' });
    for (const answer of [
      '有 1 件。',
      '有 1 件。\n§§{"cards":[{',
      '有 1 件。\n§§{"cards":[{"from":"r99"}]}',
    ]) {
      fake.script('openai', uses(['works_find', {}]), says(answer));
      const before = fake.seen.length;
      const t = await ask(s, '有幾件作品');
      expect(fake.seen.length - before).toBe(2);
      expect(t).toMatchObject({
        status: 'succeeded',
        reply: '有 1 件。',
        cards: [{ kind: 'works', items: [{ id: work.id }] }],
      });
    }
    fake.script('openai', uses(['works_find', {}]), says('有 1 件。', { cards: [] }));
    expect((await ask(s, '有幾件作品')).cards).toEqual([]);
  });

  it('asks again only when there are no words at all', async () => {
    const { s, fake } = await start();
    fake.script('openai', says('', { next: ['看看草稿'] }), says('你好。'));
    expect(await ask(s, '你好')).toMatchObject({ reply: '你好。', next: ['看看草稿'] });
    expect(fake.seen).toHaveLength(2);
  });
});

describe('suggestions', () => {
  const none: BotCard[] = [];
  it('are only for what the tools can do', () => {
    expect(
      suggestions(
        ['看看這篇的播放量', '發布到小紅書', '把狀態改成待發布', '看看還沒發的', '看看還沒發的'],
        none,
        '這週發了什麼',
      ),
    ).toEqual(['看看還沒發的']);
    const fine = ['把第二段刪掉', '最後一段移到前面', '各個狀態有幾件'];
    expect(suggestions(fine, none, '')).toEqual(fine);
    expect(suggestions(['刪掉這篇', '放進旅行項目', '移到回收站'], none, '')).toEqual([]);
    // Only half of it can be done: the cover is the author's.
    expect(suggestions(['把封面和發布資料補齊', '補齊發布資料'], none, '')).toEqual([
      '補齊發布資料',
    ]);
  });
  it('do not repeat the author, the cards or their buttons', () => {
    const item = { id: '00000000-0000-4000-8000-000000000001', title: '河流' };
    const works = { kind: 'works', total: 1, items: [item], show: 'status' } as unknown as BotCard;
    expect(suggestions(['河流', '這週發了什麼？', '讀一下河流'], [works], '這週發了什麼')).toEqual([
      '讀一下河流',
    ]);
    const choices = { kind: 'choices', items: [item] } as unknown as BotCard;
    expect(suggestions(['看看草稿'], [choices], '')).toEqual([]);
    const edit = { kind: 'edit' } as unknown as BotCard;
    expect(suggestions(['撤銷這次修改', '再短一點'], [edit], '')).toEqual(['再短一點']);
  });
});

describe('how long the model thinks', () => {
  const at = (read: boolean, written = false) => ({ read, written });
  it('is short for looking up, longer where text is written', () => {
    for (const words of ['這週發了幾件', '這篇寫了什麼', '改過哪些', '每天八點提醒我寫字'])
      expect(writes(words, at(true))).toBe(false);
    for (const words of ['寫一篇講潮汐的短文', '給我三個標題', '起草一封信'])
      expect(writes(words, at(false))).toBe(true);
    // The text has to be read first; after the change only the reply is left.
    expect(writes('第二段改得輕鬆一點', at(false))).toBe(false);
    expect(writes('第二段改得輕鬆一點', at(true))).toBe(true);
    expect(writes('第二段改得輕鬆一點', at(true, true))).toBe(false);
  });
  it('can be set to compare', () => {
    expect(thinkingFrom(undefined)).toEqual({ look: 'low', write: 'low' });
    expect(thinkingFrom('default,high')).toEqual({ look: null, write: 'high' });
    expect(() => thinkingFrom('fast')).toThrow('CREATORHUB_BOT_THINKING');
  });
  it.each([
    ['gemini', undefined, '"thinkingLevel":"LOW"'],
    ['gemini', 'gemini-2.5-flash', null],
    ['openai', undefined, '"reasoning":{"effort":"low"}'],
    ['openai', 'gpt-4.1', null],
    ['anthropic', undefined, '"output_config":{"effort":"low"}'],
    ['new-api', 'relay-model', null],
  ] as const)('is sent to %s %s only where it is known', async (p, model, setting) => {
    const { s, fake } = await start();
    await setUp(s, p);
    fake.script(p, streamed(p, { chunks: ['你好。'] }));
    await ask(s, '你好', { provider: p, ...(model === undefined ? {} : { model }) });
    const body = sent(fake.for(p)[0]);
    if (setting === null) expect(body).not.toMatch(/thinkingLevel|"reasoning":|output_config/);
    else expect(body).toContain(setting);
  });
  it('gives a step that writes room for a long answer, and a look-up a short one', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '河流', markdown: '河水向東。' });
    fake.script(
      'openai',
      uses(['work_read', { work_id: work.id }]),
      uses([
        'article_edit',
        { work_id: work.id, edits: [{ find: '東', replace: '西' }], author_words: '向東改成向西' },
      ]),
      says('改好了。'),
    );
    await ask(s, '向東改成向西', { work_id: work.id });
    expect(fake.seen.map((x) => x.body['max_output_tokens'])).toEqual([8_000, 24_192, 8_000]);
    expect(fake.seen.map((x) => (x.body['reasoning'] as { effort: string }).effort)).toEqual([
      'low',
      'low',
      'low',
    ]);
  });
});

describe('what the model is told', () => {
  const HANT = /[這個來說對時會後與為們標題內讀寫發動開關]/u;

  it('is all in the script of the app, and leaves the words of the author alone', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '舊書攤', markdown: '這裡的書很舊。' });
    fake.script(
      'openai',
      uses(['works_find', { text: '舊書' }], ['works_find', { project: '舊書' }]),
      uses(['work_read', { work_id: work.id }]),
      says('还是草稿。'),
    );
    await ask(s, '旧书摊写到哪了', { interface_language: 'zh-Hans' });
    const { instructions, tools, input } = fake.seen[0]?.body ?? {};
    expect(JSON.stringify([instructions, tools, input])).not.toMatch(HANT);
    const last = sent(fake.seen.at(-1));
    expect(last).toContain('舊書攤');
    expect(last).toContain('這裡的書很舊。');
    expect(last).toContain('没有叫“舊書”的项目');
  });

  it('changes only our own words', () => {
    const to = wording('zh-Hans');
    const title = '舊書攤「上」';
    expect(phrase(to)`作者正在項目「${title}」裡`).toBe('作者正在项目“舊書攤「上」”里');
    expect(aroundQuotes(to)('沒有叫「舊書」的項目，有《書攤》。')).toBe(
      '没有叫“舊書”的项目，有《書攤》。',
    );
    expect(explained({ note: '還沒有生效。', title }, to)).toEqual({ note: '还没有生效。', title });
    expect(wording('zh-Hant')('還沒「好」')).toBe('還沒「好」');
  });

  // What changes between turns comes after the tools and instructions, or no cache is ever used.
  it.each(PROVIDERS)(
    'sends %s the same instructions and tools, letter by letter, for every question',
    async (p) => {
      const { s, fake } = await start();
      await setUp(s, p);
      const work = await s.client.works.create({ title: '河流' });
      fake.script(p, says('好。'), says('好。'));
      await ask(s, '你好', { provider: p, ...modelOf(p) });
      await ask(s, '說說這篇', { provider: p, work_id: work.id, ...modelOf(p) });
      const [first, second] = fake.for(p).map((x) => x.body);
      const fixed = (body: Record<string, unknown> | undefined) => {
        const { tools, instructions, systemInstruction, system, messages } = body ?? {};
        const config = (body?.['config'] ?? {}) as Record<string, unknown>;
        const chat = Array.isArray(messages)
          ? (messages as { role: string }[]).filter((m) => m.role === 'system')
          : undefined;
        return JSON.stringify([
          tools ?? config['tools'],
          instructions ?? systemInstruction ?? config['systemInstruction'],
          // Anthropic: the first block; the context is a block of its own after it.
          Array.isArray(system) ? system[0] : system,
          chat,
        ]);
      };
      expect(fixed(first)).toContain('author_wants');
      expect(fixed(first)).toContain('怎麼回答');
      expect(fixed(first)).not.toMatch(/現在是 2|剛剛算好/u);
      expect(fixed(second)).toBe(fixed(first));
      // The time and the library are still sent, after them.
      expect(JSON.stringify(second)).toMatch(/現在是 2[^]*剛剛算好/u);
    },
  );

  it('explains every tool once, without what only the Mac checks', () => {
    const tools = JSON.stringify(chatTools(TOOLS, 'zh-Hant'));
    expect(tools).not.toMatch(/[0-9a-f]-\[1-8\]|maxLength|9007199254740991/);
    expect(tools.split('last_N_days')).toHaveLength(2);
    expect(tools).toContain('author_wants');
  });
});

describe('the most one reply may cost', () => {
  it('is US$0.50, and for a dearer model enough for every step', () => {
    expect(turnLimit(AI_PRICE_TABLE['gemini-3.8-flash'] ?? null).usd).toBe(0.5);
    expect(turnLimit(null)).toEqual({ usd: 0.5, tokens: 600_000 });
    for (const price of Object.values(AI_PRICE_TABLE)) {
      const { usd } = turnLimit(price);
      const step = (12_000 * price.input_per_mtok + 1_500 * price.output_per_mtok) / 1e6;
      const held = (30_000 * price.input_per_mtok + 24_192 * price.output_per_mtok) / 1e6;
      expect(usd).toBeGreaterThanOrEqual(0.5);
      expect(usd).toBeLessThanOrEqual(3);
      expect((MAX_STEPS - 1) * step + held).toBeLessThanOrEqual(usd);
    }
  });
});

describe('what the library is like now', () => {
  it('answers a simple question with one question to the model, and its card', async () => {
    const { s, fake } = await start();
    for (const title of ['晨跑', '夜市'])
      await s.client.works.create({ title, status: 'published' });
    await s.client.works.create({ title: '草稿一', status: 'drafting' });
    fake.script('openai', says('今天發了 2 件。'), says('你好。'), says('還有 1 件草稿。'));
    const today = await ask(s, '今天發了幾件');
    expect(fake.seen).toHaveLength(1);
    const told = sent(fake.seen[0]);
    expect(told).toContain('作品庫現況');
    expect(told).toMatch(/今天發布\\":2,\\"works\\":\[\\"(?:晨跑|夜市)/u);
    expect(today).toMatchObject({
      status: 'succeeded',
      cards: [{ kind: 'works', total: 2, show: 'published' }],
    });
    // Nothing that was known before is put under a reply that is not about it.
    expect((await ask(s, '你好')).cards).toEqual([]);
    expect((await ask(s, '還有草稿嗎')).cards).toMatchObject([{ kind: 'groups', total: 3 }]);
    expect(fake.seen).toHaveLength(3);
  });
});

describe('a work the author describes', () => {
  it('is looked up by their words, not picked from what the library is like now', async () => {
    const { s, fake } = await start();
    for (const title of ['陽台種番茄', '陽台的貓', '陽台種菜日記'])
      await s.client.works.create({ title, markdown: '陽台。' });
    fake.script(
      'openai',
      uses(['works_find', { text: '陽台種菜日記' }]),
      uses(['works_find', { text: '陽台' }]),
      says('有三篇和陽台有關，想看哪一篇？'),
      uses(['works_find', { text: '陽台種菜日記' }]),
      says('找到了。'),
    );
    await ask(s, '打開陽台那篇');
    const told = sent(fake.seen[1]);
    expect(told).toContain('作者沒有說《陽台種菜日記》');
    expect(told).not.toContain('"total":1');
    // Named by the author, it is looked up at once.
    await ask(s, '打開陽台種菜日記');
    expect(sent(fake.seen[4])).not.toContain('作者沒有說');
    // Found by a look-up of this turn, it is known.
    fake.script(
      'openai',
      uses(['works_find', { text: '陽台' }]),
      uses(['works_find', { text: '陽台種菜日記' }]),
      says('就是這篇。'),
    );
    await ask(s, '陽台那幾篇裡寫種菜的那篇');
    expect(sent(fake.seen[7])).not.toContain('作者沒有說');
  });
});
