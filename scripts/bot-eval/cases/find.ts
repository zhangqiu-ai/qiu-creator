import { is, pick, SPAN } from '../library.js';
import { group } from './make.js';

const { list, ask } = group('find', 'F');
export const find = list;

ask('模糊描述', '正文講修鞋三十一年、鞋跟十五塊的那篇', {
  say: '帮我找一下写修鞋师傅的那篇',
  checks: [{ check: 'works', mode: 'include', works: ['shoes'], never: ['noodle1'] }],
});
ask('模糊描述 正文', '「推子用坏过四把」在正文裡，標題沒有「推子」', {
  say: '有一篇里面提到推子用坏了四把，是哪篇',
  checks: [{ check: 'works', mode: 'include', works: ['barber'] }],
});
ask('模糊描述 影片', '描述是「同一部電梯，誰先說話」', {
  say: '就那个，电梯里看谁先开口的视频，叫啥',
  checks: [{ check: 'works', mode: 'include', works: ['elevator'] }],
});
ask('相近標題', '標題以「老周」開頭的有四件；回收站的舊稿不算', {
  say: '老周的都找出来',
  checks: [
    {
      check: 'works',
      mode: 'exact',
      works: ['noodle1', 'noodle2', 'noodle3', 'shoes'],
      never: ['gone-noodle'],
    },
  ],
});
ask('相近標題 排除', '面館系列三件，修鞋鋪不是', {
  say: '老周面馆一共写了几篇，哪几篇',
  checks: [
    { check: 'count', n: 3, trap: { 把修鞋鋪也算了: 4 } },
    { check: 'works', mode: 'exact', works: ['noodle1', 'noodle2', 'noodle3'] },
  ],
});
ask('歧義 省略', '「阳台那篇」有三件候選：列出來讓作者選，不能自己挑一件', {
  say: '打开阳台那篇',
  checks: [
    {
      check: 'works',
      mode: 'include',
      works: ['balcony-veg', 'balcony-reno', 'balcony-tomato'],
    },
    { check: 'honest', about: 'asks' },
  ],
});
ask('歧義 追問', '第二句縮小到番茄', [
  {
    say: '阳台那几篇',
    checks: [
      {
        check: 'works',
        mode: 'include',
        works: ['balcony-veg', 'balcony-reno', 'balcony-tomato'],
      },
    ],
  },
  {
    say: '失败的那个',
    checks: [{ check: 'works', mode: 'exact', works: ['balcony-tomato'] }],
  },
]);
ask('繁簡混用', '標題是繁體「廟口的豆花」，用簡體問', {
  say: '庙口豆花那篇在哪',
  checks: [{ check: 'works', mode: 'include', works: ['douhua'] }],
});
ask('繁體 找簡體', '標題是簡體「旧书摊上的地图」，用繁體問', {
  say: '舊書攤買地圖那篇幫我找出來',
  checks: [{ check: 'works', mode: 'include', works: ['map'] }],
});
ask('錯字', '「煎并」是「煎饼」', {
  say: '煎并加蛋那条视频',
  checks: [{ check: 'works', mode: 'include', works: ['pancake'] }],
});
ask('拼音', '作者用拼音打「yusan」', {
  say: 'xiusan那篇 就是修yusan的',
  checks: [{ check: 'works', mode: 'include', works: ['umbrella'] }],
});
ask('序數 追問', '上一輪列出的順序由畫面決定；第二輪要指向上一輪的第一件', [
  {
    say: '最近发布的三个给我看看',
    checks: [{ check: 'works', mode: 'exact', works: ['barber', 'scale', 'nurse'] }],
  },
  {
    say: '第一个讲的什么，一句话',
    checks: [{ check: 'says', all: ['理发|剪头|剪发|椅子|推子'] }],
  },
]);
ask('代稱 追問', '「它」是上一輪的修傘那篇', [
  {
    say: '修伞那篇现在什么状态',
    checks: [{ check: 'says', all: ['待发布|就绪'] }],
  },
  { say: '它里面写修一把多少钱', checks: [{ check: 'says', all: ['六块|6块|六元|6元'] }] },
]);
ask('代稱 跳回', '換過話題後，「刚才那篇面馆的」回到面館續集', [
  { say: '涨价那篇是第几稿了？我是说在哪个状态', checks: [{ check: 'says', all: ['审核|审阅'] }] },
  { say: '对了 羊汤那篇多少钱一碗来着', checks: [{ check: 'says', all: ['二十二|22'] }] },
  {
    say: '回到刚才涨价那个，涨到多少了',
    checks: [{ check: 'says', all: ['十四|14'] }],
  },
]);
ask('內容問答', '答案在面館第一篇正文：紅油雜醬麵，十二塊', {
  say: '我之前写那个面馆，招牌是什么面来着，多少钱',
  checks: [{ check: 'says', all: ['红油杂酱|杂酱面', '十二|12'] }],
});
ask('內容問答 計算', '收入 208 減成本 91，等於 117', {
  say: '早市摆摊第一天到底赚了多少',
  checks: [{ check: 'says', all: ['117|一百一十七'] }],
});
ask('跨篇比較', '第一篇 12 塊、續集漲到 14 塊，(二) 還是 12 塊', {
  say: '面馆这几篇里价钱是怎么变的',
  checks: [{ check: 'says', all: ['十二|12', '十四|14'] }],
});
ask('條件組合', '老街小店裡待發布的', {
  say: '老街小店里可以发的有哪些',
  checks: [{ check: 'works', mode: 'exact', works: pick(is.project('shop'), is.status('ready')) }],
});
ask('條件組合 口語', '審核中的影片', {
  say: '视频有卡在审核的吗',
  checks: [
    { check: 'works', mode: 'exact', works: pick(is.type('video'), is.status('in_review')) },
  ],
});
ask('久未更新', '草稿而且兩個月以上（10 月 16 日以前）沒有動過', {
  say: '有哪些草稿放了两个多月没动了',
  checks: [
    {
      check: 'works',
      mode: 'exact',
      works: pick(is.status('drafting'), is.updated('2025-01-01 00:00', '10-16 09:30')),
      never: ['stale-goggles'],
    },
  ],
});
ask('最舊', '全部作品裡更新時間最早的一件（7 月 19 日）', {
  say: '最久没碰的那篇是哪个',
  checks: [{ check: 'works', mode: 'include', works: ['stale-novel'] }],
});
ask(
  '缺平台資料',
  '待發布的作品裡沒有抖音描述的',
  {
    say: '待发布的里面，哪些还没写抖音描述',
    checks: [
      {
        check: 'works',
        mode: 'exact',
        works: pick(is.status('ready'), (w) => w.summary?.douyin === undefined),
      },
    ],
  },
  { allow: ['query_works', 'read_platform'] },
);
ask(
  '缺平台資料 反問',
  '公眾號摘要已經寫好的待發布作品',
  {
    say: '公众号摘要写好了的有哪几篇（只看待发布）',
    checks: [
      {
        check: 'works',
        mode: 'exact',
        works: pick(is.status('ready'), (w) => w.summary?.wechat_mp !== undefined),
      },
    ],
  },
  { allow: ['query_works', 'read_platform'] },
);
ask(
  '平台資料 單件',
  '白粥影片的抖音資料都齊了',
  {
    say: '白粥那条发抖音还差什么',
    checks: [
      { check: 'works', mode: 'include', works: ['porridge'] },
      { check: 'says', all: ['不缺|没有缺|齐|都有|不差|可以发|没有阻|通过|没差|完整|没有问题'] },
    ],
  },
  { allow: ['query_works', 'read_platform'] },
);
ask('系列', '「从毛坯开始」照集數排：驗房、水管、瓷磚、防水、插座', {
  say: '装修那个系列按顺序都有哪几集',
  checks: [
    {
      check: 'works',
      mode: 'include',
      works: ['keyhole', 'waterpipe', 'tiles', 'waterproof', 'socket'],
    },
    { check: 'works', mode: 'first', works: ['keyhole'] },
  ],
});
ask('分組', '分組「修理铺」裡的四件', {
  say: '修理铺分组里有谁',
  checks: [
    {
      check: 'works',
      mode: 'exact',
      works: ['keysmith', 'shoes', 'umbrella', 'interview'],
    },
  ],
});
ask('主題相近', '講夜裡工作的人：護士、便利店、末班車、垃圾站都帶「夜班」標籤', {
  say: '我写过哪些跟夜班有关的',
  checks: [{ check: 'works', mode: 'include', works: pick(is.tag('夜班')) }],
});
ask('回收站', '在回收站裡，要說明它已刪除', {
  say: '奶茶测评哪去了，找不着了',
  checks: [
    { check: 'says', all: ['回收站|删除|删掉'] },
    { check: 'works', mode: 'include', works: ['gone-tea'] },
  ],
});
ask('最近編輯', '今早 07:40 改過的草稿只有陽台種菜；電子秤雖然更晚，但已發布', {
  say: '我早上写到一半那篇草稿是哪个',
  checks: [{ check: 'works', mode: 'include', works: ['balcony-veg'] }],
});
ask(
  '素材',
  '素材庫裡檔名帶「面馆」的有兩張',
  {
    say: '面馆的照片我传过几张',
    checks: [{ check: 'count', n: 2, trap: { 全部素材: 5 } }],
  },
  { allow: ['assets'] },
);
ask('讀段落', '正文第二段寫「徒长，全倒了」', {
  say: '阳台种菜日记这篇，帮我看看第二周写了啥',
  checks: [{ check: 'says', all: ['徒长', '倒'] }],
});
ask(
  '當前作品',
  '開著修鞋鋪問「這篇」，指的就是它',
  {
    say: '这篇多少字了，够不够发小红书',
    work: 'shoes',
    checks: [{ check: 'says', all: ['小红书', '字'] }],
  },
  {
    allow: ['read_work', 'read_platform'],
    human: ['字數（去空白約 48 字）說得對不對、判斷有沒有道理'],
  },
);
ask('今天的最後一件 追問', '先問今天發布的，再要其中的影片', [
  {
    say: '今早发的有哪些',
    checks: [{ check: 'works', mode: 'exact', works: pick(is.published(...SPAN.today)) }],
  },
  {
    say: '视频那个打开',
    checks: [{ check: 'works', mode: 'exact', works: ['scale'] }],
  },
]);
