import { describe, expect, it } from 'vitest';
import {
  askedItems,
  claimIn,
  grounded,
  onlyGaps,
  onlyRepeats,
  proseLength,
  withAsked,
  withGaps,
} from '../src/ai/grounds.js';

const NOTES = [
  '陽台番茄怎麼種',
  '種在陽台的番茄，早上澆水，盆底要有洞。寫上花盆的價格、開放參觀的時間，還有一位鄰居的心得。先選苗，再搭架子。',
].join('\n');

describe('what nothing the author gave stands behind', () => {
  it.each([
    ['支援 Android 9 以上的手機。', 'version'],
    ['需要 2.3 版本。', 'version'],
    ['花盆免費送，另有付費方案。', 'price'],
    ['一個花盆 50 元。', 'price'],
    ['產量提高了三倍。', 'number'],
    ['每天平均省下快一個小時。', 'number'],
    ['幾分鐘就能裝好。', 'number'],
    ['有十幾個鄰居在用。', 'number'],
    ['隔壁鄰居說：「結得比去年還多」。', 'quote'],
    ['有位開店的老闆說，番茄長得很好。', 'testimony'],
    ['真實客戶都很滿意。', 'testimony'],
    ['調查顯示大家都愛番茄。', 'testimony'],
    ['我用了一段時間，發現很順手。', 'experience'],
    ['我們上次去的時候，先搭了架子。', 'experience'],
    ['最近聽朋友說起這個方法。', 'experience'],
    ['親測有效。', 'experience'],
    ['螢幕上會跳出二維碼。', 'workings'],
    ['手機記憶體不夠就會卡頓。', 'workings'],
    ['這種連接方式讓澆水變得方便。', 'workings'],
    ['螢幕反光會影響識別率。', 'workings'],
    ['隨手關閉能讓連接過程更穩。', 'workings'],
    ['先登入帳號，網路也要穩定。', 'workings'],
  ])('finds %s', (sentence, claim) => {
    expect(claimIn(sentence, NOTES)).toBe(claim);
  });

  it.each([
    '早上澆水，盆底要有洞。',
    '千萬別等到下雨才收。',
    '先撐過前幾天，收成才不會大打折扣。',
    '第 2 步先選苗，分 3 個步驟來做。',
    '一年四季都能種，隔三五天看一次。',
    '很多人第一次種都會手忙腳亂。',
    '一個花盆放在窗邊，兩邊留點空間。',
    '檔名像「番茄_v3.xlsx」這樣亂，找起來就慢。',
    '免費的花盆值不值得拿，要看有沒有洞？',
    '所謂「懶人種法」，其實還是要澆水。',
    '【待補充：2026 年的價格】',
  ])('leaves %s', (sentence) => {
    expect(claimIn(sentence, NOTES)).toBeNull();
  });

  it('takes what the author gave, in either script', () => {
    const given = '支援 Android 9 以上，一個 50 元。有位鄰居說結得很多。';
    for (const said of ['支持 Android 9 以上。', '一个 50 元。', '有位邻居说结得很多。']) {
      expect(claimIn(said, given)).toBeNull();
    }
  });

  it('does not take a story asked for as one told', () => {
    expect(claimIn('這是一位鄰居的心得，有位鄰居說很好種。', NOTES)).toBe('testimony');
  });

  it('leaves code, numbering and the author’s links alone', () => {
    const text = '1. 早上澆水\n2. 盆底要有洞\n\n```\nv 99\n```\n\n看[記錄 2025](assets/2025.md)。';
    expect(withGaps(text, NOTES)).toBe(text);
  });

  it('puts a gap where the sentence was, once for each kind, and keeps what was given', () => {
    const text = [
      '早上澆水。一個花盆 50 元。',
      '',
      '花盆現在免費送。',
      '',
      '我們上次去的時候，先選苗，再搭架子。',
      '',
      '這些都要寫上花盆的價格、開放參觀的時間。',
    ].join('\n');
    expect(withGaps(text, NOTES)).toBe(
      [
        '早上澆水。【待補充：價格與收費方式】',
        '',
        '先選苗，再搭架子。【待補充：你自己的經歷】',
        '',
        '【待補充：花盆的價格、開放參觀的時間】',
      ].join('\n'),
    );
  });
});

describe('asking the model what rules cannot tell', () => {
  const item = (n: number, about: string, quote = '', extra = '', fix = '') => ({
    n,
    about,
    quote,
    extra,
    fix,
  });
  const run = async (text: string, items: unknown, source = '') => {
    let prompt = '';
    const out = await grounded(text, source, `${NOTES}\n${source}`, (request) => {
      prompt = request.prompt;
      return Promise.resolve(items === null ? null : JSON.stringify({ items }));
    });
    return { out, prompt };
  };

  it('mends or drops the sentences it names, with a heading over nothing', async () => {
    const text =
      '很多人怕種不活。盆底要有洞，會自動排水\n\n## 功能\n\n還有權限控制。\n\n## 做法\n\n早上澆水。';
    const { out, prompt } = await run(text, [
      item(1, 'reader'),
      item(2, 'subject', '盆底要有洞', '會自動排水', '盆底要有洞'),
      item(3, 'reader'),
      item(4, 'subject', '', '還有權限控制', ''),
      item(5, 'reader'),
      item(6, 'subject', '早上澆水'),
    ]);
    expect(out).toBe('很多人怕種不活。盆底要有洞\n\n## 做法\n\n早上澆水。');
    expect(prompt).toContain('作者的要求，不是事實：「寫上花盆的價格');
  });

  it('believes no quote that is not the author’s, and no mend that changed nothing', async () => {
    const { out } = await run('早上澆水。可以離線使用。支援雲端同步。', [
      item(1, 'subject', '早上澆水'),
      item(2, 'subject', '可以離線使用'),
      item(3, 'subject', '', '支援雲端同步', '支援雲端同步。'),
    ]);
    expect(out).toBe('早上澆水。');
  });

  it('turns a request copied into the mend into a gap', async () => {
    const { out } = await run('花盆不貴。', [
      item(1, 'subject', '', '不貴', '花盆的價格、開放參觀的時間，都要寫。'),
    ]);
    expect(out).toBe('【待補充：花盆的價格、開放參觀的時間】');
  });

  it('holds to the rules when there is no usable answer', async () => {
    for (const items of [null, 'nonsense']) {
      expect((await run('早上澆水。一個 50 元。', items)).out).toBe(
        '早上澆水。【待補充：價格與收費方式】',
      );
    }
  });

  it('never asks about the author’s own sentences, and gives them back', async () => {
    const source = '我用了三年，番茄每年結 40 顆。\n\n盆子放在南邊的窗台。';
    const grown = '我用了三年，番茄每年結 40 顆。\n\n盆子放在南邊的窗台，會自動轉向太陽。';
    const { out, prompt } = await run(
      grown,
      [item(1, 'subject', '', '會自動轉向太陽', '')],
      source,
    );
    expect(prompt.split('<文章>')[1]).not.toContain('40 顆');
    expect(out).toBe(source);
  });

  it.each([
    // The rest of a visit the model was not told about.
    ['【待補充：你自己的經歷】再搭架子', '【待補充：你自己的經歷】'],
    ['【待補充：你自己的經歷】再搭架子和網子。', '【待補充：你自己的經歷】搭架子和網子。'],
    ['花盆的價格是【待補充：花盆的價格】，很划算。', '【待補充：花盆的價格】'],
    ['早上澆水，【待補充：澆水的量】', '早上澆水。【待補充：澆水的量】'],
    ['【待補充：澆水的量】因為早上澆水的時候。', '【待補充：澆水的量】'],
  ])('keeps no half sentence beside a gap: %s', async (fix, expected) => {
    const { out } = await run('昨天種得很開心，再搭架子和網子。', [
      item(1, 'subject', '', '很開心', fix),
    ]);
    expect(out).toBe(expected);
  });

  it('leaves no sentence leaning on one that went', async () => {
    const text = '早上先看溫室；我們上次去的時候很涼快。再去草坪野餐。否則會太熱。';
    const { out } = await run(text, null);
    expect(out).toBe('早上先看溫室。【待補充：你自己的經歷】去草坪野餐。否則會太熱。');
    const gone = await run(
      '花盆會自動轉向。而且早上要澆水。\n\n盆底要有洞。花盆會說話。再搭架子。',
      [
        item(1, 'subject', '', '會自動轉向', ''),
        item(2, 'subject', '早上澆水'),
        item(3, 'subject', '盆底要有洞'),
        item(4, 'subject', '', '會說話', ''),
        item(5, 'subject', '再搭架子'),
      ],
    );
    expect(gone.out).toBe('早上要澆水。\n\n盆底要有洞。再搭架子。');
  });

  it('does not touch the author’s sentence after a gap', async () => {
    const source = '【待補充：日期】再去草坪野餐；回家。';
    const { out } = await run(`${source}花盆一個 50 元。`, null, source);
    expect(out).toBe(`${source}【待補充：價格與收費方式】`);
  });

  it('writes gaps in mainland words when the text is in Simplified Chinese', async () => {
    const text = '很多人怕种不活。\n\n【待补充：支援的使用者和影片】\n\n需要 Android 9。';
    const out = await grounded(text, '', NOTES, () => Promise.resolve(null), 'zh-Hans');
    expect(out).toBe(
      '很多人怕种不活。\n\n【待补充：支持的用户和视频】\n\n【待补充：支持的系统和版本】',
    );
  });

  it('knows a text that says nothing new', () => {
    expect(onlyRepeats('早上澆水。盆底要有洞。', NOTES)).toBe(true);
    expect(onlyRepeats('早上澆水。傍晚再看一次土。', NOTES)).toBe(false);
    expect(onlyRepeats('早上澆水。\n\n![番茄](assets/a.png)', NOTES)).toBe(false);
  });

  it('knows a text that is nothing but gaps', () => {
    expect(onlyGaps('## 價格\n\n【待補充：價格】\n【待补充：日期】。')).toBe(true);
    expect(onlyGaps('早上澆水。【待補充：價格】')).toBe(false);
  });

  it('drops a section that lost nearly all it said, not one with the author’s fact', async () => {
    const tale = '這個花盆會自己轉向太陽，晚上還會發光，壞掉也會通知你來修理它。';
    const { out } = await run(
      `## 花盆\n\n早上澆水。${tale}\n\n## 陽光\n\n${tale}慢慢來就好。\n\n## 收成\n\n紅了就能摘。`,
      [
        item(1, 'reader'),
        item(2, 'subject', '早上澆水'),
        item(3, 'subject', '', tale, ''),
        item(5, 'subject', '', tale, ''),
        item(6, 'reader'),
        item(7, 'reader'),
        item(8, 'reader'),
      ],
    );
    expect(out).toBe('## 花盆\n\n早上澆水。\n\n## 收成\n\n紅了就能摘。');
  });

  it('leaves the reader’s side alone, whatever the check would do to it', async () => {
    const text = '很多人下班回家才想起來澆水。葉子垂了就知道晚了。';
    const { out } = await run(text, [
      item(1, 'reader', '', '下班回家', ''),
      item(2, 'reader', '', '', '改掉'),
    ]);
    expect(out).toBe(text);
  });

  it('keeps the author’s fact, once, when the check only says the sentence is wrong', async () => {
    const said = '盆底的洞會讓水自己流掉，番茄就永遠不會爛根。';
    const { out } = await run(`${said}盆底的設計非常聰明，什麼都不用管。早上澆水。`, [
      item(1, 'subject', '盆底要有洞', said, said),
      item(2, 'subject', '盆底要有洞', '非常聰明', ''),
      item(3, 'subject', '早上澆水'),
    ]);
    expect(out).toBe('盆底要有洞。早上澆水。');
  });

  it('drops a sentence that is only the name in the title', async () => {
    const text = '## 番茄助手手機端\n\n早上澆水，中午太陽大的時候別澆。番茄助手手機端。';
    const out = await grounded(text, '', '番茄助手手機端上手記', () => Promise.resolve(null));
    expect(out).toBe('## 番茄助手手機端\n\n早上澆水，中午太陽大的時候別澆。');
  });

  it('takes a mend that is a name or half a sentence for none', async () => {
    const out = await grounded(
      '番茄助手手機端很聰明。這一步雖然花時間，收成會好。',
      '',
      '番茄助手手機端上手記',
      () =>
        Promise.resolve(
          JSON.stringify({
            name: '番茄助手',
            items: [
              item(1, 'subject', '', '很聰明', '番茄助手手機端'),
              item(2, 'subject', '', '收成會好', '這一步雖然花時間'),
            ],
          }),
        ),
    );
    expect(out).toBe('【待補充：具體內容】');
  });
});

describe('what the author named', () => {
  const ASK =
    '寫給第一次種的人。早上澆水。寫上花盆的價格、去哪裡買苗，還有我自己收成那天的經過。口氣輕鬆一點，寫短一點。';
  const SOURCES = `陽台番茄怎麼種\n${ASK}`;

  it('is read item by item, without for whom, how and how long', () => {
    expect(askedItems(ASK)).toEqual(['花盆的價格', '去哪裡買苗', '我自己收成那天的經過']);
    expect(askedItems('提前買好花盆。加水。補貨要趁早。')).toEqual([]);
  });

  it('gets a gap under the heading it goes with, and no other', () => {
    const text = [
      '## 先備好花盆',
      '',
      '花盆的價格是很多人最先問的。',
      '【待補充：寫給第一次種的人】',
      '下一段。',
      '',
      '## 買苗',
      '',
      '先看葉子。',
      '',
      '## 收成',
      '',
      '【待補充：你自己的經歷】',
      '',
    ].join('\n');
    const out = withAsked(text, ASK, SOURCES);
    expect(out.trim()).toBe(
      [
        '## 先備好花盆',
        '',
        '下一段。',
        '',
        '【待補充：花盆的價格】',
        '',
        '## 買苗',
        '',
        '先看葉子。',
        '',
        '【待補充：去哪裡買苗】',
        '',
        '## 收成',
        '',
        '【待補充：我自己收成那天的經過】',
      ].join('\n'),
    );
    expect(withAsked(out, ASK, SOURCES)).toBe(out);
  });

  it('is no gap when the data is there, nor twice', () => {
    const given = `${SOURCES}\n花盆的價格 50 元。去哪裡買苗都行。`;
    const gap = '【待補充：我自己收成那天的經過】';
    expect(withAsked(gap, ASK, given)).toBe(gap);
    const all =
      '【待補充：花盆的價格、去哪裡買苗】\n\n【待補充：花盆的價格】\n\n【待補充：去哪裡買苗】';
    expect(withAsked(`${all}\n\n${gap}`, ASK, SOURCES)).toBe(
      `【待補充：花盆的價格】\n\n【待補充：去哪裡買苗】\n\n${gap}`,
    );
  });

  it('counts what was written, not gaps and marks', () => {
    expect(proseLength('## 標題\n\n- 早上澆水。\n\n【待補充：價格】')).toBe(7);
  });

  it('has no story in its section, and no question the author did not raise', () => {
    const ask = '早上澆水。還要寫我自己收成那天的經過。';
    const text = [
      '## 澆水',
      '',
      '先看土。早上澆水。',
      '',
      '【待補充：水壺的品牌】',
      '',
      '【待補充：價格與收費方式】',
      '',
      '## 【待補充：自己收成那天的經過】',
      '',
      '一路上心裡都很期待。早上澆水。番茄紅得發亮。',
    ].join('\n');
    const gap = '【待補充：我自己收成那天的經過】';
    expect(withAsked(text, ask, `番茄\n${ask}`).trim()).toBe(
      `## 澆水\n\n先看土。早上澆水。\n\n## 自己收成那天的經過\n\n早上澆水。\n\n${gap}`,
    );
    const bare = '【待補充：甲乙丙】\n\n【待補充：丁戊己】\n\n【待補充：庚辛壬】';
    expect(withAsked(bare, '', '番茄').trim()).toBe('【待補充：甲乙丙】\n\n【待補充：丁戊己】');
  });

  it('finds the untold story under another heading, and 「我」 elsewhere', () => {
    const ask = '還要寫我自己收成那天的經過。';
    const text =
      '## 澆水\n\n先看土。我每次都忘記。\n\n## 回憶收成時又緊張又開心\n\n番茄紅得發亮。鄰居都來看。';
    expect(withAsked(text, ask, `番茄\n${ask}`).trim()).toBe(
      '## 澆水\n\n先看土。\n\n## 回憶收成時又緊張又開心\n\n【待補充：我自己收成那天的經過】',
    );
  });

  it('leaves two questions when the author named nothing', () => {
    const text =
      '## 罈子\n\n【待補充：罈子的容量】\n\n【待補充：鹽的牌子】\n\n【待補充：菜的產地】';
    expect(withAsked(text, '寫給第一次做的人', '泡菜\n寫給第一次做的人').trim()).toBe(
      '## 罈子\n\n【待補充：罈子的容量】\n\n【待補充：鹽的牌子】',
    );
  });

  it('has the facts the author gave, in their words, when the draft left them out', () => {
    const ask = '番茄苗和竹竿要一起買，口氣輕鬆一點。參考去年那篇的寫法。';
    expect(withAsked('## 買竹竿和苗\n\n挑直的。\n\n## 澆水\n\n早上澆。', ask, ask).trim()).toBe(
      '## 買竹竿和苗\n\n番茄苗和竹竿要一起買。\n\n挑直的。\n\n## 澆水\n\n早上澆。',
    );
  });
});

describe('what is the author’s own', () => {
  const ask =
    '我家貓叫豆包，三個月大，第一天一直躲在床底，第三天晚上才出來吃東西。寫上疫苗打了哪幾針、第一個月花了多少錢，還有醫生給的建議。';
  const sources = `小貓到家第一週\n${ask}`;

  it('is not told beside the gap that asks for it', () => {
    const text = [
      '## 頭幾天',
      '',
      '豆包第一天一直躲在床底。',
      '',
      '第一個月一共花了多少錢，各項開銷加起來是個不小的數字。',
      '',
      '## 聽醫生的',
      '',
      '醫生給的建議是要順其自然，不要過度關注。每天換上乾淨的水。獸醫也提醒別急著洗澡。',
    ].join('\n');
    const out = withAsked(text, ask, sources);
    expect(out).not.toMatch(/順其自然|不小的數字|獸醫/u);
    expect(out).toContain('每天換上乾淨的水。');
    expect(out).toContain('【待補充：第一個月花了多少錢】');
    expect(out).toContain('【待補充：醫生給的建議】');
  });

  it('is asked about in a text about something in general too', async () => {
    const text =
      '小貓怕生，會先躲起來。豆包第一天一直躲在床底。牠連放飯的時候也不肯露面。生怕牠在角落裡害怕生病發抖。';
    const out = await grounded(text, '', sources, () =>
      Promise.resolve(
        JSON.stringify({
          name: '',
          items: [
            { n: 1, about: 'subject', quote: '', extra: '會先躲起來', fix: '' },
            { n: 2, about: 'author', quote: '第一天一直躲在床底', extra: '', fix: '' },
            { n: 3, about: 'author', quote: '', extra: '連放飯的時候也不肯露面', fix: '' },
            { n: 4, about: 'broken', quote: '', extra: '', fix: '' },
          ],
        }),
      ),
    );
    expect(out).toBe('小貓怕生，會先躲起來。豆包第一天一直躲在床底。');
  });

  it.each(['醫生建議順其自然。', '獸醫還特意叮囑別洗澡。', '醫生給的建議是多觀察。'])(
    'is nobody else’s to say: %s',
    (sentence) => {
      expect(claimIn(sentence, sources)).toBe('testimony');
      expect(claimIn('不放心就去問醫生。', sources)).toBeNull();
    },
  );

  it('has nothing told along with it that the author did not say, check or no check', async () => {
    const text =
      '小貓怕生，它會先躲起來。\n\n豆包三個月大，第一天一直躲在床底。它對什麼都充滿戒備，連放飯也不肯露面。直到第三天晚上，它才出來吃東西。';
    expect(await grounded(text, '', sources, () => Promise.resolve(null))).toBe(
      '小貓怕生，它會先躲起來。\n\n豆包三個月大，第一天一直躲在床底。直到第三天晚上，它才出來吃東西。',
    );
  });

  it('has no heading that says how it went over a gap', () => {
    const text =
      '## 頭幾天\n\n豆包第一天一直躲在床底。\n\n【待補充：疫苗打了哪幾針】\n\n【待補充：第一個月花了多少錢】\n\n## 醫生給的建議讓人安心不少\n\n醫生說要多觀察。';
    expect(withAsked(text, ask, sources)).toContain('## 醫生給的建議\n\n【待補充：醫生給的建議】');
  });

  it('comes first, and what is missing after it', () => {
    const text =
      '## 頭幾天\n\n豆包第一天一直躲在床底。\n\n【待補充：疫苗打了哪幾針】\n\n第三天晚上才出來吃東西。';
    expect(withAsked(text, ask, sources)).toMatch(
      /床底。\n\n第三天晚上才出來吃東西。\n\n【待補充/u,
    );
  });
});

describe('no half sentence is left', () => {
  const ask = (text: string, items: unknown[]) =>
    grounded(text, '', '番茄助手\n早上澆水。', () =>
      Promise.resolve(JSON.stringify({ name: '番茄助手', items })),
    );
  const reader = (n: number) => ({ n, about: 'reader', quote: '', extra: '', fix: '' });

  it('by a mend that took words from the middle of a clause', async () => {
    const text = '很多人種不活。師傅們自然希望能有更快的方法。盆底要先看好。';
    const fix = '師傅們自然希望能有的方法。';
    const mend = { n: 2, about: 'subject', quote: '', extra: '更快', fix };
    expect(await ask(text, [reader(1), mend, reader(3)])).toBe('很多人種不活。盆底要先看好。');
    // Leaving a clause out whole is fine.
    const whole = { n: 2, about: 'subject', quote: '', extra: '更快', fix: '先看葉子垂不垂。' };
    expect(
      await ask('很多人種不活。先看葉子垂不垂，這樣更快。盆底要先看好。', [
        reader(1),
        whole,
        reader(3),
      ]),
    ).toBe('很多人種不活。先看葉子垂不垂。盆底要先看好。');
  });

  it('nor the author’s words twice, when another sentence has them', async () => {
    const text = '早上澆水最好。早上澆水，番茄會長得飛快又特別甜。';
    const made = {
      n: 2,
      about: 'subject',
      quote: '早上澆水',
      extra: '番茄會長得飛快又特別甜',
      fix: '',
    };
    expect(await ask(text, [reader(1), made])).toBe('早上澆水最好。');
  });

  it('alone in a paragraph that lost the rest', async () => {
    const drop = (n: number) => ({ n, about: 'subject', quote: '', extra: '它很快', fix: '' });
    const text = '很多人種不活，多半是水的問題。\n\n它很快。它很穩。點的時候要小心。';
    expect((await ask(text, [reader(1), drop(2), drop(3), reader(4)])).trim()).toBe(
      '很多人種不活，多半是水的問題。',
    );
  });
});

describe('a text about something in general', () => {
  const ask = (name: string, sources: string, source = '') =>
    grounded('葉子垂了就是缺水。這樣能減少爛根。', source, sources, () =>
      Promise.resolve(
        JSON.stringify({
          name,
          items: [
            { n: 1, about: 'subject', quote: '', extra: '缺水', fix: '' },
            { n: 2, about: 'subject', quote: '', extra: '減少爛根', fix: '' },
          ],
        }),
      ),
    );

  it('keeps common knowledge, but not when it presents something', async () => {
    expect(await ask('', '陽台番茄怎麼種')).toBe('葉子垂了就是缺水。這樣能減少爛根。');
    expect(await ask('番茄助手', '陽台番茄怎麼種')).toBe('【待補充：具體內容】');
    // With a text of the author's, as when writing on, the check stays.
    expect(await ask('', '陽台番茄怎麼種', '早上澆水。')).toBe('【待補充：具體內容】');
    // Whatever the model says.
    expect(await ask('', '番茄助手手機端上手')).toBe('【待補充：具體內容】');
  });
});
