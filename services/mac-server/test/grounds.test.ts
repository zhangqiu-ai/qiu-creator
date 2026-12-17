import { describe, expect, it } from 'vitest';
import {
  askedItems,
  atPlace,
  claimIn,
  grounded,
  onlyGaps,
  onlyRepeats,
  proseLength,
  presents,
  tellsDeeds,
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
    // Nothing else was written: there is no draft without them.
    expect(withAsked(bare, '', '番茄').trim()).toBe(bare);
  });

  it('finds the untold story under another heading, and 「我」 elsewhere', () => {
    const ask = '還要寫我自己收成那天的經過。';
    const text =
      '## 澆水\n\n先看土。我每次都忘記。\n\n## 回憶收成時又緊張又開心\n\n番茄紅得發亮。鄰居都來看。';
    expect(withAsked(text, ask, `番茄\n${ask}`).trim()).toBe(
      '## 澆水\n\n先看土。\n\n## 回憶收成時又緊張又開心\n\n【待補充：我自己收成那天的經過】',
    );
  });

  it('asks nothing when the author named nothing, and leaves no empty section', () => {
    const text =
      '## 先洗菜\n\n菜要晾乾。\n\n## 罈子\n\n【待補充：罈子的容量】\n\n【待補充：鹽的牌子】\n\n## 下鹽\n\n### 分兩次\n\n先撒一半。\n\n## 收尾';
    expect(withAsked(text, '寫給第一次做的人', '泡菜\n寫給第一次做的人').trim()).toBe(
      '## 先洗菜\n\n菜要晾乾。\n\n## 下鹽\n\n### 分兩次\n\n先撒一半。',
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

describe('one section for the author’s own, one for the product', () => {
  const note = '我家貓叫豆包，三個月大，第一天一直躲在床底，第三天晚上才出來吃東西。';
  const none = () => Promise.resolve(null);

  it('tells of the author’s own only what they said, and nothing that happened elsewhere', async () => {
    const text = [
      '## 剛到家為什麼躲起來',
      '',
      '小貓換了地方會先找地方躲。一進門它就已經嚇壞了。',
      '',
      '## 豆包的頭三天',
      '',
      '豆包第一天一直躲在床底，第三天晚上才出來吃東西。看著它終於肯低頭舔水，懸著的心總算放下。',
      '',
      '## 先準備什麼',
      '',
      '如果它已經兩天沒吃，先打電話問醫院。貓砂盆放在安靜的角落，別常常換位置。',
    ].join('\n');
    const out = await grounded(text, '', `小貓到家第一週\n${note}`, none, 'zh-Hant');
    expect(out).not.toMatch(/嚇壞|終於|總算/u);
    expect(out).toContain('小貓換了地方會先找地方躲。');
    expect(out).toContain('豆包第一天一直躲在床底，第三天晚上才出來吃東西。');
    expect(out).toContain('如果它已經兩天沒吃，先打電話問醫院。');
  });

  it('drops a section that only paints a scene of their home', async () => {
    const text = [
      '## 頭三天',
      '',
      '豆包第一天一直躲在床底，第三天晚上才出來吃東西。',
      '',
      '## 先準備什麼',
      '',
      '貓砂盆先放在安靜的角落。水碗離遠一點。新手最好別急著抱。',
      '',
      '## 一起生活',
      '',
      '小傢伙在客廳裡大搖大擺地走來走去。夕陽照進窗台，毛茸茸的一團睡得正香。推開門的那一刻都有了期待。',
    ].join('\n');
    const out = await grounded(text, '', `小貓到家第一週\n${note}`, none, 'zh-Hant');
    expect(out).not.toContain('一起生活');
    expect(out).not.toContain('期待');
    expect(out).toContain('水碗離遠一點。');
    expect(out).toContain('豆包第一天一直躲在床底');
  });

  it('says nothing of the product in what is said of the reader', async () => {
    const facts = '點餐助手\n客人掃碼就能點餐，廚房同步收到。以前靠服務員抄單。';
    const text = [
      '## 以前怎麼點餐',
      '',
      '中午人一多，服務員抄單容易漏。每桌都得等人過來。結帳時還要再對一次單。老闆在櫃台喊菜。',
      '',
      '## 點餐助手',
      '',
      '客人掃碼就能點餐，廚房同步收到。',
      '',
      '## 最容易出的疏漏',
      '',
      '沒等同步完就關機，廚房會少一張單。菜單先分好類。價格先對過。忌口先問清楚。',
    ].join('\n');
    const n = 10;
    const out = await grounded(text, '', facts, () =>
      Promise.resolve(
        JSON.stringify({
          name: '點餐助手',
          items: Array.from({ length: n + 4 }, (_, i) => ({
            n: i + 1,
            about: 'reader',
            quote: '',
            extra: '',
            fix: '',
          })),
          terms: ['掃碼', '同步'],
        }),
      ),
    );
    expect(out).not.toContain('關機');
    expect(out).toContain('客人掃碼就能點餐，廚房同步收到。');
    expect(out).toContain('服務員抄單容易漏。');
  });

  it('keeps the way the author does it when a rewrite changes it', async () => {
    const source = '土乾了再澆水。葉子黃了就剪掉。';
    const text = '等土完全乾透了再澆透水。葉子黃了就剪掉，別心疼。';
    const out = await grounded(
      text,
      source,
      source,
      (request) => {
        expect(request.system).toContain('changed');
        return Promise.resolve(
          JSON.stringify({
            name: '',
            items: [
              { n: 1, about: 'changed', quote: '土乾了再澆水', extra: '完全乾透', fix: '' },
              { n: 2, about: 'reader', quote: '', extra: '', fix: '' },
            ],
          }),
        );
      },
      'zh-Hant',
      'rewrite',
    );
    expect(out).toBe('土乾了再澆水。葉子黃了就剪掉，別心疼。');
  });

  it.each([
    ['順手挑掉爛根，再摻營養土。', '順手', true],
    ['把爛根挑出來就不用擔心了，再摻營養土。', '就不用擔心了', true],
    ['把爛根完全挑出來，再摻營養土。', '完全', false],
    ['馬上把爛根挑出來，再摻營養土。', '馬上', false],
  ])('lets a rewrite sound lighter, and nothing more: %s', async (text, extra, stays) => {
    const source = '把爛根挑出來，再摻營養土。';
    const item = { n: 1, about: 'changed', quote: source, extra, fix: '' };
    const out = await grounded(
      text,
      source,
      source,
      () => Promise.resolve(JSON.stringify({ name: '', items: [item] })),
      'zh-Hant',
      'rewrite',
    );
    expect(out).toBe(stays ? text : source);
  });

  it('gives the sentence back when a cut would take what the author said with it', async () => {
    const source = '裝盆的時候留兩指寬的邊，澆水才不會溢出來。';
    const item = {
      n: 1,
      about: 'subject',
      quote: source,
      extra: '就妥妥的了',
      fix: '裝盆時留出兩指寬的邊。',
    };
    const out = await grounded(
      '裝盆時留出兩指寬的邊，澆水就妥妥的了。',
      source,
      source,
      () => Promise.resolve(JSON.stringify({ name: '', items: [item] })),
      'zh-Hant',
      'rewrite',
    );
    expect(out).toBe(source);
  });
});

describe('what was asked for', () => {
  it('is one thing when it is one, and has one gap', () => {
    expect(
      askedItems('寫上前三盆是怎麼死的、現在多久澆一次水，還有樓下花店老闆跟我說的話。'),
    ).toEqual(['前三盆是怎麼死的', '現在多久澆一次水', '樓下花店老闆跟我說的話']);
    const ask = '寫上疫苗打了哪幾針，還有樓下花店老闆跟我說的話。';
    const text =
      '## 打針\n\n帶出門前先墊好箱子。\n\n【待補充：疫苗打了哪幾針】\n\n【待補充：具體打了哪幾種和哪幾針疫苗】\n\n【待補充：樓下花店老闆】\n\n【待補充：跟我說的話】';
    const out = withAsked(text, ask, `小貓\n${ask}`);
    expect(out.match(/【待補充/gu)).toHaveLength(2);
    expect(out).toContain('【待補充：樓下花店老闆跟我說的話】');
    // One for both: only for the one that has none.
    const both = withAsked(
      '## 打針\n\n【待補充：疫苗打了哪幾針】\n\n## 花店\n\n【待補充：疫苗打了哪幾針，還有樓下花店老闆跟我說的話】',
      ask,
      `小貓\n${ask}`,
    );
    expect(both).toBe(
      '## 打針\n\n【待補充：疫苗打了哪幾針】\n\n## 花店\n\n【待補充：樓下花店老闆跟我說的話】',
    );
  });

  it('is never how to write it, and nothing is said twice', () => {
    const ask = '電腦上點連接手機，手機掃碼就連上。像聊天一樣寫。';
    const title = '車間師傅用手機就能找到圖紙';
    const text = `## 怎麼用\n\n${title}\n\n電腦上點連接手機，手機掃碼就連上。電腦上點連接手機，手機一掃碼就連上了。`;
    const out = withAsked(text, ask, `${title}\n${ask}`);
    expect(out).not.toContain('像聊天');
    expect(out).not.toContain(title);
    expect(out.match(/連接手機/gu)).toHaveLength(1);
  });

  it.each([
    ['獸醫給的健康建議', '醫生給的建議', true],
    ['聽聽醫生怎麼說', '醫生給的建議', true],
    // One of the author's stories: what was made up for it goes altogether.
    ['花店老闆跟我說的話', '花店老闆跟我說的話', false],
    ['真實客戶的使用效果', '一個真實客戶的使用效果', false],
    ['阿明教我的辦法', '阿明教我的辦法', false],
  ])('leaves only the question under 「%s」', (heading, item, moved) => {
    const body = '有異常時要及時記錄下來。';
    const text = `## 先看土\n\n土乾了再澆。\n\n## ${heading}\n\n${body}\n\n【待補充：${item}】`;
    const ask = `寫上${item}。`;
    const sections = withAsked(text, ask, `陽台種花\n${ask}`)
      .trim()
      .split(/\n(?=## )/u);
    expect(sections.slice(1, -1).map((part) => part.trim())).toEqual(
      moved ? [`## 日常要留意的事\n\n${body}`] : [],
    );
    expect(sections.at(-1)).toMatch(new RegExp(`^## .+\\n\\n【待補充：${item}】$`, 'u'));
  });

  it.each(['醫生的建議', '花店老闆跟我說的話', '真實客戶的使用效果', '阿明教我的辦法'])(
    'has nobody say it under 「%s」 when nothing was asked',
    (heading) => {
      const body = '\n\n有異常時要及時記錄下來。';
      expect(withAsked(`## ${heading}${body}`, '', '陽台種花').trim()).toBe(
        `## 日常要留意的事${body}`,
      );
    },
  );

  it('leaves the heading over what the author told or nobody says', () => {
    const body = '\n\n有異常時要及時記錄下來。';
    const told = '醫生建議有異常時要及時記錄下來。';
    expect(withAsked(`## 醫生的建議\n\n${told}`, told, `陽台種花\n${told}`)).toContain(
      '## 醫生的建議',
    );
    for (const heading of ['給客戶的建議', '什麼時候要看醫生', '怎麼跟醫生說清楚']) {
      expect(withAsked(`## ${heading}${body}`, '', '陽台種花').trim()).toBe(`## ${heading}${body}`);
    }
  });

  it('writes what the author told where the draft asked for it', () => {
    const ask = '我家貓叫豆包，三個月大，到家第一天一直躲在床底。寫上疫苗打了哪幾針。';
    const text =
      '## 豆包到家\n\n【待補充：豆包到家第一天一直躲在床底】\n\n## 看醫生\n\n【待補充：疫苗打了哪幾針】\n\n先約好時間。';
    const out = withAsked(text, ask, `小貓到家\n${ask}`);
    expect(out).toContain('我家貓叫豆包，三個月大，到家第一天一直躲在床底。');
    expect(out.match(/待補充/gu)).toHaveLength(1);
    expect(out).toContain('【待補充：疫苗打了哪幾針】');
  });

  it('does not take a gap or a heading for what the author told', () => {
    const ask = '我前後養死了三盆薄荷，第四盆活到現在八個月了。寫上前三盆是怎麼死的。';
    const text =
      '## 我養死三盆的經歷\n\n第四盆活到現在八個月了。\n\n【待補充：前三盆是怎麼死的】\n\n## 先看土\n\n土乾了再澆。';
    expect(withAsked(text, ask, `陽台種薄荷\n${ask}`)).toContain('我前後養死了三盆薄荷');
  });

  it('is said where the rest of it is, and no fact twice for its figures', () => {
    const ask = '老周麵館賣牛肉麵，早上六點半開門。寫上一個真實客戶的效果。';
    const text =
      '## 早上吃什麼\n\n出門前想吃口熱的。\n\n## 麵館\n\n老周麵館賣牛肉麵。清晨六點半，大門準時打開迎接街坊。\n\n## 先想好\n\n趕時間就早點出門。';
    const out = withAsked(text, ask, `老周麵館\n${ask}`);
    expect(out.match(/六點半/gu)).toHaveLength(1);
    expect(out.split('## 先想好')[0]).toContain('【待補充：一個真實客戶的效果】');
  });
});

describe('a shop, and what the author did', () => {
  const none = (): Promise<string | null> => Promise.resolve(null);
  const ask =
    '介紹巷口的老林餃子館，給附近上班的人看。只賣兩種餃子：白菜豬肉、韭菜雞蛋，早上十點到晚上八點營業。寫上價格、地址，還有老闆對包餃子的講究。';
  const sources = `巷口那家餃子館，中午就開始排隊\n${ask}`;

  it.each([
    ['巷口那家餃子館\n只賣兩種餃子，早上十點營業。', true],
    ['週末市集\n介紹一下這個市集，週六下午兩點開始。', true],
    ['店長排班不用再傳紙條：排班小程序使用介紹\n給餐館店長看。店裡用手寫表格。', false],
    ['第一次開店要準備什麼\n', false],
    ['圖書館怎麼佔座\n', false],
    ['陽台種番茄\n澆水就好。', false],
  ])('knows a place to go to: %s', (about, is) => {
    expect(atPlace(about)).toBe(is);
  });

  it.each([
    '怎么开一家奶茶店｜写给第一次创业的人，介绍选址、装修、证照的步骤。',
    '公司年会活动怎么策划｜写给行政新人，介绍一下流程和常见问题。',
    '去图书馆学习的五个好习惯｜推荐给准备考试的人。',
    '逛博物馆前要做的功课｜写给带孩子的家长，介绍怎么提前预约。',
    '周末带孩子去公园玩什么｜推荐几种不花钱的游戏。',
    '社群活动运营三步法｜介绍拉新、促活、转化。',
    '小红书探店笔记怎么写｜推荐几种开头写法，给新手博主看。',
    '阳台变小花园｜推荐五种好养的花。',
    '直播间活动话术｜介绍三种开场。',
    '怎么办一场读书沙龙｜从定主题到报名，一步步讲清楚。',
    '猫咪活动量不够怎么办｜介绍三种室内游戏。',
    '养生馆老板怎么写朋友圈｜推荐五种写法。',
    '第一次办生日派对，场地怎么选｜写给新手爸妈，餐厅和家里各有什么好处。',
    '咖啡店里写作更专心吗｜写给在家办公的人，聊聊噪音和专注。',
    '夜市摆摊新手须知｜写给想兼职的人，从进货讲到收摊。',
    '看画展不再走马观花｜写给第一次看展的人，介绍先看什么后看什么。',
    '民宿退订的那些事｜很多民宿提前三天可以退，写给爱旅行的人。',
    '健身房办卡之前｜写给怕被推销的人，列出要问清楚的问题。',
    '小店老板的记账入门｜写给不懂会计的人，每天晚上九点到十点花一小时。',
    '周末逛展穿什么舒服｜博物馆一般周一闭馆，写给上班族。',
    '孩子第一次听音乐会｜写给家长，介绍礼仪和提前准备。',
    '社区活动没人来｜写给居委会新人，分析原因和改进办法。',
    '我在咖啡店打工三年学到的事｜我每天早上六点到下午两点上班，写给想打工的学生。',
    '餐厅里带娃不崩溃｜推荐几个小玩具。',
    '租一间小店之前｜写给想创业的人，合同里哪些条款要看。',
    '酒店前台最怕遇到的客人｜写给想入行的年轻人，讲讲日常。',
    '带爸妈逛花市｜写给子女，挑花和养花都讲一点。',
    '农场实习一个月学会的事｜写给农学专业的学生。',
    '看演出前先吃点什么｜演唱会一般七点半开始，写给怕饿的人。',
    '咖啡馆装修省钱清单｜写给第一次开店的人，按先后顺序列。',
    '图书馆的书怎么才不会逾期｜写给总忘记还书的人。',
    '老小区的菜场越来越少｜写给关心社区的人，分析原因。',
    '办完婚礼才知道的五件事｜写给准备结婚的人，从订酒店讲起。',
    '餐厅服务员怎么记住客人点的菜｜写给刚上班的新人。',
    '公司团建去哪儿都有人不满意｜写给行政，讲讲怎么收集意见。',
    '夏天开花店最难的是保鲜｜写给同行，早上五点到七点去进货最好。',
    '展会上怎么跟陌生人搭话｜给内向的销售看。',
  ])('takes a text in general for no shop: %s', (topic) => {
    expect(atPlace(topic.replace('｜', '\n'))).toBe(false);
    expect(presents(topic.replace('｜', '\n'))).toBe(false);
  });

  it.each([
    '巷口那家面馆，中午十一点就开始排队｜介绍巷口的老周面馆，给附近上班的人看。只卖三种面：牛肉面、葱油拌面、雪菜肉丝面，中午十一点到两点营业。写上每种面的价格、地址。',
    '巷口新开的老周面馆｜写给住附近的街坊。老周面馆十二月初开业，卖牛肉面和葱油拌面，早上六点半开门，店里八张桌子。',
    '城西新开的旧书店，周末可以坐一下午｜写给喜欢逛书店的人。半页旧书店十月开业，在城西纺织厂旧址二楼，一共四千多本旧书，周一休息。',
    '周六的社区跳蚤市集，把闲置带来换｜介绍社区跳蚤市集，给小区邻居看。这周六下午两点到五点，在中心花园，免费摆摊，自带垫子。',
    '新开的花店｜地址在南门，卖鲜花',
    '山脚下的云间民宿｜一共六间房，位于青溪村口，十月开业。写上房价。',
    '来听一场关于种树的讲座｜12月20日下午三点开始，在社区活动中心。写上怎么报名。',
    '老林修表铺还开着｜开在北街三十年了，每天上午九点到下午五点营业。',
    '周日下午来换书｜我们办读书沙龙，这周日14:00到16:00，在二楼阅览室。写给喜欢读书的邻居。',
    '小区门口多了一家烘焙店｜上个月新开的，卖吐司和贝果，周二休息。',
    '怎么去老周面馆不用等位｜老周面馆中午十一点到两点营业，地址在巷口。',
    '转角的小酒馆换了菜单｜上周三重新开业，晚上六点到十二点营业，卖三种精酿。',
    '这周日来公园放风筝｜风筝活动这周日上午九点半开始，在滨江公园南门集合。',
    '阿梅裁缝铺｜在和平路12号，改裤脚二十分钟可以取。',
    '校门口的旧物展｜12月18日到20日，在美术楼一层，免费参观。',
    '我开的小面馆｜我开的面馆在学校后门，早上七点开门，卖热干面。',
    '住进山里的一晚｜介绍半山民宿，一共八间房，地址在石桥村，晚上十点关大门。',
  ])('knows one shop or one event by what only it has: %s', (topic) => {
    expect(atPlace(topic.replace('｜', '\n'))).toBe(true);
  });

  it.each([
    '介绍我们的民宿｜写上房价和地址。',
    '四周写作训练营介绍｜每周一篇，有人改稿。写上价格。',
  ])('is as strict with one that comes without facts: %s', (topic) => {
    expect(atPlace(topic.replace('｜', '\n'))).toBe(false);
    expect(presents(topic.replace('｜', '\n'))).toBe(true);
  });

  it('leaves what anyone knows in a text about no one thing', async () => {
    const about = '逛博物馆前要做的功课\n写给带孩子的家长，介绍怎么提前预约。';
    const text =
      '## 公园里的免费游戏\n\n找树叶不用道具。\n\n## 怎么预约\n\n先注册账号，再选日期。提交后会收到二维码，入场时出示。门票要80元。';
    const said = (name: string) => () => Promise.resolve(JSON.stringify({ name, items: [] }));
    const out = await grounded(text, '', about, said(''), 'zh-Hans');
    expect(out).toContain('## 公园里的免费游戏');
    expect(out).toContain('先注册账号，再选日期。提交后会收到二维码，入场时出示。');
    expect(out).not.toContain('80元');
    // Of one thing by name, how it works is the author's to say.
    expect(await grounded(text, '', about, said('城东博物馆'), 'zh-Hans')).not.toContain('二维码');
  });

  it('writes an hour one way, and no name on a line of its own', async () => {
    const text =
      '## 午饭吃什么\n\n出门前总在想吃什么。外卖常常送晚。\n\n## 老周面馆\n\n巷口的老周面馆\n中午十1点到两点营业。';
    const note = '介绍巷口的老周面馆。中午十一点到两点营业。';
    const out = await grounded(text, '', `巷口那家面馆\n${note}`, none, 'zh-Hans');
    expect(out.split('## 老周面馆')[1]?.trim()).toBe('中午十一点到两点营业。');
  });

  it('does not ask for what the text is about', () => {
    expect(askedItems(ask)).toEqual(['價格', '地址', '老闆對包餃子的講究']);
    const gap = '## 只賣兩種餃子\n\n只賣兩種餃子。\n\n【待補充：巷口的老林餃子館】';
    expect(withAsked(gap, ask, sources)).not.toContain('【待補充：巷口的老林餃子館】');
  });

  it('says nothing of how it is to go there', async () => {
    const text = [
      '## 到了中午就發愁',
      '',
      '開完會才想起還沒吃飯。外賣常常送晚。店裡的座位還比較充裕。點單之後不用等太久。【待補充：價格】',
      '',
      '## 香飄十里的老林餃子館，只賣兩種餃子',
      '',
      '早上十點到晚上八點營業，每天這時店門口就會聚起人群。只賣兩種餃子：白菜豬肉、韭菜雞蛋。皮薄餡大，一口咬下去很滿足。',
      '',
      '## 避開高峰才吃得踏實',
      '',
      '有經驗的人往往十一點剛過就出門。晚了只能站在門口的凳子上等。',
    ].join('\n');
    const out = await grounded(text, '', sources, none, 'zh-Hant');
    expect(out.trim()).toBe(
      [
        '## 到了中午就發愁',
        '',
        '開完會才想起還沒吃飯。外賣常常送晚。',
        '',
        '## 只賣兩種餃子',
        '',
        '早上十點到晚上八點營業。只賣兩種餃子：白菜豬肉、韭菜雞蛋。',
      ].join('\n'),
    );
  });

  it("keeps every fact of an event, short as it is, and the reader's day", async () => {
    const about =
      '介紹社區跳蚤市集，給鄰居看。這週六下午兩點到五點，在中心花園，免費擺攤，自帶墊子。寫上怎麼報名。';
    const all = `週六的社區跳蚤市集\n${about}`;
    const text = [
      '## 東西越堆越多',
      '',
      '每到週六下午，衣櫃總是塞得滿滿的。丟掉可惜，送人又不知道問誰。很多人只好繼續留著。',
      '',
      '## 社區跳蚤市集',
      '',
      '這週六下午兩點到五點，歡迎大家一起來玩。擺攤完全免費，攤位先到先得。',
    ].join('\n');
    const out = withAsked(await grounded(text, '', all, none, 'zh-Hant'), about, all);
    expect(out).toContain('丟掉可惜，送人又不知道問誰。');
    expect(out).toMatch(/擺攤完全免費|免費擺攤/u);
    expect(out).toContain('自帶墊子');
    expect(out).toContain('在中心花園');
    expect(out).toContain('【待補充：怎麼報名】');
    expect(out).not.toMatch(/先到先得|一起來玩/u);
  });

  it('says what the author did where a time was all that was left', async () => {
    const about = '介紹老林餃子館。早上六點半開門，賣兩種餃子。';
    const all = `巷口那家餃子館\n${about}`;
    const text =
      '## 早起的人\n\n出門太早常常沒東西吃。\n\n## 老林餃子館\n\n清晨六點半，大門就會準時打開迎接街坊。賣兩種餃子。';
    const out = withAsked(await grounded(text, '', all, none, 'zh-Hant'), about, all);
    expect(out).not.toContain('清晨六點半。');
    expect(out).toContain('早上六點半開門');
  });

  it('asks nothing nobody raised when it goes on', async () => {
    const source = '蔬菜放抽屜裡，先擦乾再裝袋。';
    const text = '【待補充：袋子的種類】\n\n快過期的挪到前面，先用前面的。';
    expect(await grounded(text, source, `冰箱\n${source}`, none, 'zh-Hant', 'continue')).toBe(
      '快過期的挪到前面，先用前面的。',
    );
  });

  it('goes on with what the author did only as far as they told it', async () => {
    const source =
      '上週六我把陽台收拾了一遍，分兩步。\n\n第一步清舊花盆，裂了的扔掉兩個。\n\n第二步裝滴灌。';
    expect(tellsDeeds(source)).toBe(true);
    expect(tellsDeeds('陽台種番茄很簡單。去年我種了三盆。澆水要看土。盆底要有洞。')).toBe(false);
    const going = (text: string) =>
      grounded(text, source, `收拾陽台\n${source}`, none, 'zh-Hant', 'continue');
    expect(onlyGaps(await going('主管道沿著牆角用卡扣釘好，滴頭直接扎進土裡。'))).toBe(true);
    expect(await going('裂了的扔掉兩個。')).toBe('');
  });
});
