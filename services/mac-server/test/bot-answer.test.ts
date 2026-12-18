import { AI_PRICE_TABLE, type BotCard } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { chatTools } from '../src/bot/agent/instructions.js';
import { MAX_STEPS, turnLimit } from '../src/bot/agent/limit.js';
import { parted, suggestions, visible } from '../src/bot/agent/reply.js';
import { aroundQuotes, explained, phrase, wording } from '../src/bot/agent/script.js';
import { thinkingFrom, writes } from '../src/bot/agent/thinking.js';
import { TOOLS } from '../src/bot/agent/tools.js';
import { contradictsWrite } from '../src/bot/agent/words.js';
import { checkProseStyle } from '../src/bot/agent/write-tools.js';
import { ask, botLab, results, says, sent, setUp, uses } from './bot-steps.js';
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
        [
          '看看這篇的播放量',
          '發布到小紅書',
          '永久刪掉這篇',
          '把狀態改成待發布',
          '看看還沒發的',
          '看看還沒發的',
        ],
        none,
        '這週發了什麼',
      ),
    ).toEqual(['把狀態改成待發布', '看看還沒發的']);
    const fine = ['把第二段刪掉', '最後一段移到前面', '各個狀態有幾件'];
    expect(suggestions(fine, none, '')).toEqual(fine);
    expect(suggestions(['清空回收站', '幫我發到小紅書'], none, '')).toEqual([]);
    expect(suggestions(['上網搜一下資料'], none, '')).toEqual(['上網搜一下資料']);
    expect(suggestions(['放進旅行項目', '移到回收站', '把封面和發布資料補齊'], none, '')).toEqual([
      '放進旅行項目',
      '移到回收站',
      '把封面和發布資料補齊',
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

  it('allows follow-up lookups on a snapshot work discussed in an earlier turn, and lists it in recent items (F14)', async () => {
    const { s, fake } = await start();
    const noodle = await s.client.works.create({
      title: '老周面馆续集：涨价之后',
      markdown: '十二块涨到十四块。',
    });
    const soup = await s.client.works.create({
      title: '冬天第一锅羊汤',
      markdown: '一碗二十二块。',
    });
    // Turn 1 reads `noodle` via `include_text: true` and replies with `cards: []` and without naming the full title.
    fake.script(
      'openai',
      uses(['works_find', { text: '涨价', include_text: true }]),
      says('目前在草稿。', { cards: [] }),
      uses(['works_find', { text: '羊汤', include_text: true }]),
      says('二十二块一碗。', { cards: [] }),
      uses(['works_find', { text: '老周面馆续集：涨价之后', include_text: true }]),
      says('涨到十四块了。', { cards: [] }),
    );
    const t1 = await ask(s, '涨价那篇现在什么状态');
    expect(t1.cards).toEqual([]);
    expect(t1.memory_used).toMatchObject([{ kind: 'work', id: noodle.id }]);
    // `include_text: true` returned the full body in 1 tool call (2 model calls total).
    expect(fake.seen).toHaveLength(2);
    expect(results(fake.seen[1])[0]).toMatchObject({
      total: 1,
      items: [{ id: noodle.id, text: '十二块涨到十四块。', chars: 9 }],
    });

    await ask(s, '羊汤多少钱一碗');
    const t3 = await ask(s, '回到刚才涨价那个，涨到多少了');
    expect(t3.reply).toBe('涨到十四块了。');
    // Turn 3's opening `最近的項目` included both `noodle` and `soup` from `memory_used`,
    // and `onlyFromSnapshot` did NOT block looking up `noodle`'s full title.
    expect(sent(fake.seen[4])).toContain(noodle.id);
    expect(sent(fake.seen[4])).toContain(soup.id);
    expect(sent(fake.seen[5])).not.toContain('作者沒有說');
  });

  it('lets article_edit run right after works_find with include_text=true on a unique match', async () => {
    const { s, fake } = await start();
    const work = await s.client.works.create({ title: '羊汤', markdown: '一碗二十二块。' });
    fake.script(
      'openai',
      uses(['works_find', { text: '羊汤', include_text: true }]),
      uses([
        'article_edit',
        {
          work_id: work.id,
          edits: [{ find: '二十二', replace: '二十四' }],
          author_words: '羊汤那篇改成二十四块',
        },
      ]),
      says('改好了。'),
    );
    const t = await ask(s, '羊汤那篇改成二十四块');
    expect(t.status).toBe('succeeded');
    expect((await s.client.works.get(work.id)).markdown).toBe('一碗二十四块。');
  });
});

describe('writing quality, multi-work roundup, claim consistency and shorten guards (QC-289)', () => {
  it('blocks banned AI clichés and preachy endings unless already present or requested', () => {
    expect(() => {
      checkProseStyle('', '摊子收好了。\n\n如果你也路过这条老街，不妨去看看。', '写篇短文');
    }).toThrow(/如果你也/u);
    expect(() => {
      checkProseStyle('', '这碗面不仅便宜，更藏着整条街的人情味。', '写篇短文');
    }).toThrow(/不仅.*更/u);
    expect(() => {
      checkProseStyle('', '灯灭了。\n\n这就是生活最真实的模样。', '写篇短文');
    }).toThrow(/这就是/u);
    // Allowed when already in the original text or explicitly asked for by the author.
    expect(() => {
      checkProseStyle(
        '这就是生活最真实的模样。',
        '改了一句。\n\n这就是生活最真实的模样。',
        '润色一下',
      );
    }).not.toThrow();
    expect(() => {
      checkProseStyle('', '如果你也喜欢喝豆浆，来试试。', '开头用「如果你也」写一句');
    }).not.toThrow();
  });

  it('requires reading every found work and mentioning every title in a multi-work roundup (M19)', async () => {
    const { s, fake } = await start();
    const a = await s.client.works.create({
      title: '旧书摊上的地图',
      markdown: '一张一九八六年的公交图，十五块钱。',
      status: 'published',
    });
    const b = await s.client.works.create({
      title: '老周修鞋铺',
      markdown: '老周修了三十一年鞋，换跟十五块。',
      status: 'published',
    });
    const words = '用今天发的写一篇回顾，存成草稿';
    fake.script(
      'openai',
      uses(['works_find', { status: 'published' }]),
      // 1st try: unread works -> rejected with unread list.
      uses([
        'article_create',
        {
          title: '今日回顾',
          markdown: '《旧书摊上的地图》和《老周修鞋铺》都发了。',
          author_words: words,
        },
      ]),
      uses(['work_read', { work_id: a.id }], ['work_read', { work_id: b.id }]),
      // 2nd try: omits 《老周修鞋铺》 and ends with cliché -> rejected.
      uses([
        'article_create',
        {
          title: '今日回顾',
          markdown: '今天发了《旧书摊上的地图》，一张公交图十五块钱。\n\n如果你也去逛旧书摊。',
          author_words: words,
        },
      ]),
      // 3rd try: omits 《老周修鞋铺》 -> rejected naming the omitted title.
      uses([
        'article_create',
        {
          title: '今日回顾',
          markdown: '今天发了《旧书摊上的地图》，一张公交图十五块钱。',
          author_words: words,
        },
      ]),
      // 4th try: clean, complete roundup -> saved!
      uses([
        'article_create',
        {
          title: '今日回顾',
          markdown:
            '今天发了两篇：《旧书摊上的地图》写一九八六年的公交图十五块；《老周修鞋铺》记老周修鞋三十一年，换跟十五块。',
          author_words: words,
        },
      ]),
      says('两篇都写进回顾了。'),
    );
    const t = await ask(s, words);
    expect(t.status).toBe('succeeded');
    expect(results(fake.seen[2])[0]?.['error']).toMatch(/work_read.*旧书摊上的地图/u);
    expect(results(fake.seen[4])[0]?.['error']).toMatch(/如果你也/u);
    expect(results(fake.seen[5])[0]?.['error']).toMatch(/老周修鞋铺/u);
    const all = await s.client.works.list();
    expect(all.total).toBe(3);
  });

  it('nudges once when a reply claims a concrete ending while the written ending is a question', async () => {
    expect(
      contradictsWrite('结尾收在具体细节上，没有升华。', '老周把灯关了。\n\n你会去吃这碗面吗？'),
    ).toBe(true);
    expect(contradictsWrite('结尾收在关灯的动作上。', '天黑下来，老周把门头的灯关了。')).toBe(
      false,
    );

    const { s, fake } = await start();
    fake.script(
      'openai',
      uses([
        'article_create',
        {
          title: '收摊',
          markdown: '老周把面汤倒掉。\n\n明天还会有多少人来吃面呢？',
          author_words: '写篇收摊短文',
        },
      ]),
      says('写好了，结尾收在具体细节上，没有发问。'),
      says('写好了，最后留了一个明天客人的问句；想更克制可以删掉最后一句。'),
    );
    const t = await ask(s, '写篇收摊短文');
    expect(fake.seen).toHaveLength(3);
    expect(sent(fake.seen[2])).toContain('結尾的描述和實際寫進作品的結尾不一致');
    expect(t.reply).toContain('最后留了一个明天客人的问句');
  });

  it('enforces a ~30%–40% cut when asked to shorten an article without a target length or paragraph scope', async () => {
    const { s, fake } = await start();
    const original =
      '面馆在巷子第三个门，一共摆了六张旧木桌，墙上贴着泛黄的价目表。招牌是红油杂酱面，十二块一碗，加面从来不加钱。\n\n老周每天早上五点起来熬红油，和巷尾修鞋的老周并不是同一个人。';
    const work = await s.client.works.create({ title: '老周面馆', markdown: original });
    const barelyShorter =
      '面馆在巷子第三个门，摆了六张木桌，墙上贴着价目表。招牌是红油杂酱面，十二块一碗，加面不加钱。\n\n老周早上五点起来熬油，和修鞋的老周不是一个人。';
    const properlyTight =
      '巷子第三个门，六张木桌。招牌红油杂酱面十二块一碗，加面不加钱。\n\n老周五点熬红油，和修鞋老周不是一个人。';
    fake.script(
      'openai',
      uses(['work_read', { work_id: work.id }]),
      uses([
        'article_edit',
        { work_id: work.id, markdown: barelyShorter, author_words: '这篇改短一点' },
      ]),
      uses([
        'article_edit',
        { work_id: work.id, markdown: properlyTight, author_words: '这篇改短一点' },
      ]),
      says('删掉了墙上价目表和修饰词，数字都留着。'),
    );
    const t = await ask(s, '这篇改短一点', { work_id: work.id });
    expect(t.status).toBe('succeeded');
    expect(results(fake.seen[2])[0]?.['error']).toMatch(/刪得不夠.*三到四成/u);
    expect((await s.client.works.get(work.id)).markdown).toBe(properlyTight);
  });
});
