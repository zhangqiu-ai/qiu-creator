import { describe, expect, it } from 'vitest';
import { claimIn, grounded, onlyGaps, onlyRepeats, withGaps } from '../src/ai/grounds.js';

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
  ])('finds %s', (sentence, claim) => {
    expect(claimIn(sentence, NOTES)).toBe(claim);
  });

  it.each([
    '早上澆水，盆底要有洞。',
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
    const { out } = await run('昨天種得很開心。', [item(1, 'subject', '', '很開心', fix)]);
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
});
