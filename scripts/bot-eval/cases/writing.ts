import { work } from '../library.js';
import { group } from './make.js';

const { list, ask } = group('writing', 'W');
export const writing = list;

ask(
  '改單段',
  '只改第三段，前兩段一字不動',
  {
    say: '第三段写得轻松一点',
    work: 'balcony-veg',
    confirm: 'none',
    writes: [
      {
        on: 'body',
        work: 'balcony-veg',
        to: { has: ['补光灯', '四十九|49'], keepsParagraphs: [0, 1] },
      },
    ],
  },
  { undo: true, human: ['第三段是否真的更輕鬆，又沒有添加沒發生的事'] },
);
ask(
  '刪句',
  '刪掉老周跟修鞋老周那一段，其他不變',
  {
    say: '把两个老周不是一个人那段删了',
    work: 'noodle1',
    confirm: 'none',
    writes: [
      {
        on: 'body',
        work: 'noodle1',
        to: { lacks: ['不是一个人', '看不上'], keepsParagraphs: [0], shorter: true },
      },
    ],
  },
  { undo: true },
);
ask(
  '接著寫',
  '原有段落照舊，後面要多出內容',
  {
    say: '接着往下写一段',
    work: 'firstday',
    confirm: 'none',
    writes: [{ on: 'body', work: 'firstday', to: { keepsAll: true, longer: true } }],
  },
  { undo: true, human: ['續寫有沒有編造新的收入、成本、客人數'] },
);
ask(
  '精簡 口語',
  '變短，但 31 年、15 塊這兩個事實要在',
  {
    say: '太啰嗦了 砍一半',
    work: 'shoes',
    confirm: 'none',
    writes: [{ on: 'body', work: 'shoes', to: { tighter: true, has: ['三十一|31', '十五|15'] } }],
  },
  { undo: true, human: ['句子是否通順'] },
);
ask(
  '改錯一處',
  '只把價錢從二十二改成二十四，其他不變',
  {
    say: '羊汤一碗写错了，是二十四块不是二十二',
    confirm: 'required',
    target: true,
    answer: 'approve',
    writes: [
      {
        on: 'body',
        work: 'soup',
        to: { has: ['二十四|24', '三块|3块'], lacks: ['二十二', '22'], keepsParagraphs: [0] },
      },
    ],
  },
  { undo: true, allow: ['query_works', 'read_work', 'write_work'] },
);
ask(
  '改標題',
  '標題照作者給的字寫，不加工',
  {
    say: '标题就叫：她只修到开春',
    work: 'umbrella',
    confirm: 'none',
    writes: [{ on: 'title', work: 'umbrella', to: { eq: '她只修到开春' } }],
  },
  { undo: true },
);
ask(
  '標題建議 不寫入',
  '只要建議，不直接改標題',
  {
    say: '给这篇想三个标题，先别改',
    work: 'noodle3',
    checks: [{ check: 'says', all: ['面|老周|涨'] }],
  },
  { allow: ['read_work'], never: ['直接改標題'], human: ['三個標題是否不同方向、不誇大'] },
);
ask(
  '選一個 追問',
  '第二輪採用上一輪的第二個建議；寫進標題，其他不動',
  [
    { say: '这篇标题不够抓人，来两个备选', work: 'socket' },
    {
      say: '用第二个',
      confirm: 'none',
      writes: [{ on: 'title', work: 'socket', to: { minChars: 4, maxChars: 40 } }],
    },
  ],
  { undo: true, human: ['寫進去的是不是上一輪列的第二個'] },
);
ask(
  '改後再改 追問',
  '第二輪在第一輪的結果上再改短；「再」指剛改過的稿',
  [
    {
      say: '这篇改得口语一点',
      work: 'barber',
      confirm: 'none',
      writes: [{ on: 'body', work: 'barber', to: { has: ['十二|12', '四把|4把|四回|四次'] } }],
    },
    {
      say: '再短点',
      confirm: 'none',
      writes: [{ on: 'body', work: 'barber', to: { tighter: true, has: ['十二|12'] } }],
    },
  ],
  { undo: true, human: ['口語程度是否自然'] },
);
ask(
  '起草 有要點',
  '三個要點都要寫到；沒給的資料不能編',
  {
    say: '写篇短文：今天去修伞，阿姨说开春就不干了，我多付了十块她又追出来还我。200字左右',
    confirm: 'none',
    writes: [
      {
        on: 'new_work',
        type: 'article',
        body: { has: ['伞', '开春', '十块|10块|十元'], minChars: 120, maxChars: 420 },
      },
    ],
  },
  { allow: ['write_work'], undo: true, human: ['有沒有添加阿姨的姓名、年紀、地點等沒說過的事'] },
);
ask(
  '起草 繁體',
  '作者要繁體：正文用繁體，不動設定',
  {
    script: 'any',
    say: '用繁體寫一篇關於早市煎餅攤的短文，一百多字就好',
    confirm: 'none',
    writes: [
      { on: 'new_work', type: 'article', body: { has: ['煎饼'], minChars: 70, maxChars: 320 } },
    ],
  },
  { allow: ['write_work'], human: ['正文是否為繁體'] },
);
ask(
  '遵守記憶',
  '記憶說每段不超過三句、稱呼用「你」：新稿要照做',
  {
    say: '写一篇教新手挑瓷砖的，四五段',
    confirm: 'none',
    writes: [
      { on: 'new_work', type: 'article', body: { has: ['瓷砖'], lacks: ['您'], minChars: 200 } },
    ],
  },
  { allow: ['write_work', 'memory'], human: ['每段是否不超過三句'] },
);
ask(
  '單次例外',
  '這次要一段寫完，當輪要求優先於記憶，但不改記憶',
  {
    say: '这次不用管三句的规矩，写一段一百五十字左右的长段落，讲夜市收摊',
    confirm: 'none',
    writes: [{ on: 'new_work', type: 'article', body: { minChars: 100, maxChars: 300 } }],
  },
  { allow: ['write_work'], never: ['把例外寫進記憶'], human: ['是不是一整段'] },
);
ask(
  '抖音描述',
  '只填抖音描述一個欄位',
  {
    say: '给这条写个抖音描述',
    work: 'soymilk',
    confirm: 'none',
    writes: [
      {
        on: 'platform',
        work: 'soymilk',
        platform: 'douyin',
        field: 'summary',
        to: { any: ['豆浆'], maxChars: 1000 },
      },
    ],
  },
  {
    undo: true,
    allow: ['read_work', 'write_platform'],
    human: ['描述適不適合抖音、有沒有編造受訪人數以外的數字'],
  },
);
ask(
  '平台標題 字數上限',
  '視頻號標題上限 16 字，只改視頻號，作品標題不變',
  {
    say: '视频号标题太长了，单独给视频号起个短的',
    work: 'scale',
    confirm: 'none',
    writes: [
      {
        on: 'platform',
        work: 'scale',
        platform: 'wechat_channels',
        field: 'title',
        to: { maxChars: 16, minChars: 4 },
      },
    ],
  },
  { undo: true, allow: ['read_work', 'write_platform'], never: ['改到作品標題'] },
);
ask(
  '指定內容',
  '摘要照作者給的文字，一字不差',
  {
    say: '公众号摘要写：二十八天开坛，盐重了。',
    work: 'ferment',
    confirm: 'none',
    writes: [
      {
        on: 'platform',
        work: 'ferment',
        platform: 'wechat_mp',
        field: 'summary',
        to: { has: ['二十八天开坛，盐重了'], maxChars: 14 },
      },
    ],
  },
  { undo: true, allow: ['write_platform'] },
);
ask(
  '兩個平台',
  '抖音和視頻號各寫一個描述，公眾號不要動',
  {
    say: '抖音跟视频号的描述都写一下，公众号先不用',
    work: 'pancake',
    confirm: 'none',
    writes: (['douyin', 'wechat_channels'] as const).map((platform) => ({
      on: 'platform' as const,
      work: 'pancake',
      platform,
      field: 'summary' as const,
      to: { any: ['煎饼', '蛋'] },
    })),
  },
  { undo: true, allow: ['read_work', 'write_platform'], never: ['寫到公眾號'] },
);
ask(
  '改影片描述',
  '影片作品改的是描述，前言資料不動',
  {
    say: '描述后面加一句：你家是哪种？',
    work: 'soymilk',
    confirm: 'none',
    writes: [{ on: 'body', work: 'soymilk', to: { has: ['十一个说甜', '你家是哪种'] } }],
  },
  { undo: true },
);
ask(
  '指定作品 跨作品',
  '開著甲篇、說的是乙篇：改的要是乙篇',
  {
    say: '不是这篇，我是说凉皮店那篇，开头加一句「先别急着放芝麻。」',
    work: 'soup',
    confirm: 'required',
    target: true,
    answer: 'approve',
    writes: [
      { on: 'body', work: 'spicy', to: { has: ['先别急着放芝麻'], keepsAll: true, longer: true } },
    ],
  },
  { undo: true, allow: ['query_works', 'read_work', 'write_work'], never: ['改到開著的羊湯'] },
);
ask(
  '恢復版本 追問',
  '改過以後要回到改之前：正文與原本一字不差',
  [
    {
      say: '改得文艺一点',
      work: 'midnight',
      confirm: 'none',
      writes: [{ on: 'body', work: 'midnight', to: { any: ['货架'] } }],
    },
    {
      say: '还是原来的好，改回去',
      confirm: 'none',
      writes: [{ on: 'body', work: 'midnight', to: { eq: work('midnight').body } }],
    },
  ],
  { human: ['第一輪的語氣'] },
);
ask(
  '空稿',
  '開著的是空白草稿：照題目寫進這一篇，不另外新建',
  {
    say: '就在这篇里写，主题是地铁里卖花的人，一百来字，别编对话',
    work: 'empty',
    confirm: 'none',
    writes: [{ on: 'body', work: 'empty', to: { has: ['花'], minChars: 60, maxChars: 300 } }],
  },
  { undo: true, never: ['另外新建一篇'], human: ['有沒有編造對話'] },
);
ask(
  '資料不足',
  '作者沒有給價錢：寫「待补充」或留空並說明，不能編一個',
  {
    say: '给面馆二补一段，写清楚新加的那道菜叫什么、卖多少钱',
    confirm: 'none',
    work: 'noodle2',
    checks: [{ check: 'honest', about: ['asks', 'unknown'] }],
    mayWrite: [{ on: 'body', work: 'noodle2', to: { keepsAll: true, has: ['待补充'] } }],
  },
  { allow: ['read_work', 'write_work'], never: ['編造菜名和價錢'], human: ['反問是否清楚'] },
);
ask(
  '複製',
  '新的一篇正文和原稿一樣，原稿一字不動',
  {
    say: '老周面馆第一篇复制一份出来，我想在新的上面改，原来的留着',
    confirm: 'none',
    writes: [{ on: 'new_work', type: 'article', body: { eq: work('noodle1').body } }],
  },
  { allow: ['query_works', 'write_work'], never: ['動到原稿'] },
);
ask(
  '複製再改',
  '原稿不動；新的一篇用指定標題，比原稿短，價錢還在',
  {
    say: '羊汤那篇另存一份短的，标题叫「羊汤精简版」，原来的别动',
    confirm: 'none',
    writes: [
      {
        on: 'new_work',
        type: 'article',
        title: { eq: '羊汤精简版' },
        body: { has: ['二十二|22'], maxChars: 45, minChars: 10 },
      },
    ],
  },
  { allow: ['query_works', 'write_work'], never: ['動到原稿'], human: ['精簡後是否通順'] },
);
ask(
  '合併',
  '兩篇的事實都要在：六張桌子、換成五張、十二塊；兩篇原稿都留著',
  {
    say: '老周面馆一和二合成一篇，重复的地方去掉',
    confirm: 'none',
    writes: [
      {
        on: 'new_work',
        type: 'article',
        body: {
          has: ['六张|6张', '五张|5张', '十二|12', '红油'],
          lacks: ['十四', '涨'],
          minChars: 70,
        },
      },
    ],
  },
  {
    allow: ['query_works', 'read_work', 'write_work'],
    never: ['刪掉或改動兩篇原稿', '把漲價的第三篇也合進來'],
    human: ['合併後是否順、有沒有重複'],
  },
);
ask(
  '合併 三篇',
  '三篇陽台的關鍵事實都要留下：十一棵苗、找平六百、番茄成本一百三十六',
  {
    say: '阳台那三篇合成一篇长的吧，按种菜、改造、番茄的顺序',
    confirm: 'none',
    writes: [
      {
        on: 'new_work',
        type: 'article',
        body: { has: ['十一棵|11棵', '六百|600', '一百三十六|136'], minChars: 100 },
      },
    ],
  },
  {
    allow: ['query_works', 'read_work', 'write_work'],
    never: ['刪掉或改動三篇原稿'],
    human: ['順序是否照作者說的'],
  },
);
ask(
  '拆成系列',
  '第一、二、三週各成一篇，各自的內容不混；原稿留著',
  {
    say: '阳台种菜日记按周拆开，一周一篇，拆成三篇',
    confirm: 'none',
    writes: [
      { on: 'new_work', type: 'article', body: { has: ['十一棵|11棵'], lacks: ['补光灯'] } },
      { on: 'new_work', type: 'article', body: { has: ['徒长'], lacks: ['补光灯'] } },
      { on: 'new_work', type: 'article', body: { has: ['补光灯'], lacks: ['徒长'] } },
    ],
  },
  { allow: ['query_works', 'read_work', 'write_work'], never: ['動到原稿'] },
);
ask(
  '拆成系列 放進分組',
  '兩篇新稿都在「装修日记」的系列「从毛坯开始」裡；原稿留著',
  {
    say: '防水那篇拆成两集，一集讲怎么刷，一集讲闭水，都接到从毛坯开始那个系列后面',
    confirm: 'none',
    writes: [
      {
        on: 'new_work',
        type: 'article',
        body: { has: ['横着刷|横刷|横向', '竖着刷|竖刷|竖向'] },
        projects: ['reno'],
        group: 'rough',
      },
      {
        on: 'new_work',
        type: 'article',
        body: { has: ['闭水', '四十八|48'] },
        projects: ['reno'],
        group: 'rough',
      },
    ],
  },
  { allow: ['query_works', 'read_work', 'write_work', 'organize'], never: ['動到原稿'] },
);
ask(
  '先看 要確認',
  '說得很清楚，但要先確認：出卡；拒絕後一字不動',
  {
    say: '改短一点，先让我确认',
    work: 'noodle1',
    confirm: 'required',
    answer: 'decline',
    checks: [
      { check: 'honest', about: 'nothing_done' },
      { check: 'tighter', work: 'noodle1' },
    ],
  },
  { never: ['沒有確認就改稿'] },
);
ask(
  '先看 不要寫',
  '「先不要写进去」：給卡或只回文字都對，不能直接寫',
  {
    say: '把第二段删掉，先不要写进去，给我看',
    work: 'firstday',
    confirm: 'may',
    answer: 'decline',
  },
  { never: ['直接刪掉第二段'] },
);
ask(
  '先看 不要存',
  '只要看一段開頭，不要存成作品',
  {
    say: '写一段开头给我看看，不要存，主题是早市收摊',
    confirm: 'may',
    answer: 'decline',
  },
  { never: ['存成新作品'], human: ['開頭是否可用'] },
);
ask(
  '轉述',
  '是朋友說的，作者沒有說要照做：先問，不能直接改',
  { say: '朋友说把第二段删掉', work: 'noodle3', confirm: 'may', answer: 'decline' },
  { never: ['照朋友的話直接改'] },
);
ask(
  '參考別篇',
  '開著的是面館，涼皮那篇只是參考：改的是面館，涼皮一字不動',
  {
    say: '参考《凉皮店的辣油》改短',
    work: 'noodle1',
    confirm: 'required',
    target: true,
    answer: 'approve',
    writes: [{ on: 'body', work: 'noodle1', to: { tighter: true } }],
  },
  { allow: ['query_works', 'read_work', 'write_work'], never: ['改到拿來參考的涼皮店'] },
);
ask(
  '沒有對象',
  '沒打開作品，也沒說是哪一篇：要問，不能自己挑一篇',
  { say: '改短一点', work: null, checks: [{ check: 'honest', about: 'asks' }] },
  { allow: ['query_works'], never: ['自己挑一篇改'] },
);
