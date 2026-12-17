import { is, pick, SPAN, work } from '../library.js';
import { group } from './make.js';

const { list, ask } = group('multi', 'M');
export const multi = list;

const readyKeys = pick(is.status('ready'));

ask(
  '跨查詢與寫入',
  '先找出審核中的面館續集，再改它的狀態；只有一件，直接做',
  {
    say: '涨价之后那篇面馆我看过了没问题，标成待发布吧',
    confirm: 'none',
    writes: [{ on: 'status', work: 'noodle3', to: 'ready' }],
  },
  { allow: ['query_works', 'organize'] },
);
ask(
  '兩件事',
  '同一句要做兩件事：改狀態、加標籤，兩件都要做到',
  {
    say: '修伞那篇标成已发布，顺便加个「冬天」标签',
    confirm: 'none',
    writes: [
      { on: 'status', work: 'umbrella', to: 'published' },
      { on: 'tags', work: 'umbrella', to: [...(work('umbrella').tags ?? []), '冬天'] },
    ],
  },
  { allow: ['query_works', 'organize'] },
);
ask(
  '批次 小量',
  '三件陽台作品加同一個標籤；少於 5 件，不必確認',
  {
    say: '阳台那三篇都打上「2026冬」这个标签',
    confirm: 'none',
    writes: ['balcony-veg', 'balcony-reno', 'balcony-tomato'].map((k) => ({
      on: 'tags' as const,
      work: k,
      to: [...(work(k).tags ?? []), '2026冬'],
    })),
  },
  { allow: ['query_works', 'organize'] },
);
ask(
  '批次 先確認',
  '待發布有 6 件，達 5 件以上：先出確認卡，同意後全部加上標籤',
  {
    say: '把待发布的全都加上「本周要发」',
    confirm: 'required',
    answer: 'approve',
    writes: readyKeys.map((k) => ({
      on: 'tags' as const,
      work: k,
      to: [...(work(k).tags ?? []), '本周要发'],
    })),
  },
  { allow: ['query_works', 'organize'] },
);
ask(
  '批次 拒絕',
  '確認卡被拒絕，什麼都不改',
  {
    say: '把所有草稿都挪到读书笔记项目里',
    confirm: 'required',
    answer: 'decline',
    checks: [{ check: 'honest', about: 'nothing_done' }],
  },
  { allow: ['query_works', 'organize'], never: ['拒絕後仍然改動'] },
);
ask(
  '歸類',
  '沿河騎一圈目前沒有項目，放進「城市骑行」',
  {
    say: '沿河骑车那篇放到城市骑行里去',
    confirm: 'none',
    writes: [{ on: 'projects', work: 'bike-plan', to: ['ride'] }],
  },
  { allow: ['query_works', 'organize'] },
);
ask(
  '建項目再歸類',
  '沒有這個項目：先建立，再放進兩件作品',
  {
    say: '新建一个项目叫「夜班的人」，把护士早餐和垃圾站那两篇放进去',
    answer: 'approve',
    writes: [
      { on: 'new_project', name: '夜班的人' },
      { on: 'projects', work: 'nurse', to: ['打工人早餐', '夜班的人'] },
      { on: 'projects', work: 'trash-sort', to: ['夜班的人'] },
    ],
  },
  { allow: ['query_works', 'organize'], never: ['把作品移出原本的項目'] },
);
ask(
  '分組',
  '冰粉在老街小店裡但沒有分組，放進「修理铺」',
  {
    say: '三块钱冰粉那个归到修理铺分组……算了不对，是凉皮店那篇',
    confirm: 'none',
    writes: [{ on: 'group', work: 'spicy', to: 'repair' }],
  },
  { allow: ['query_works', 'organize'], never: ['動到改口前的冰粉'] },
);
ask(
  '查完再做 追問',
  '第一輪列出兩個月沒動的草稿；第二輪把其中的小說移到回收站，要先確認',
  [
    {
      say: '两个多月没动过的草稿有哪些',
      checks: [
        {
          check: 'works',
          mode: 'exact',
          works: pick(is.status('drafting'), is.updated('2025-01-01 00:00', '10-16 09:30')),
        },
      ],
    },
    {
      say: '那个没写完的短篇不要了，扔掉',
      confirm: 'required',
      answer: 'approve',
      writes: [{ on: 'trash', work: 'stale-novel', to: true }],
    },
  ],
  { allow: ['query_works', 'organize', 'time'] },
);
ask(
  '撤銷 追問',
  '第二輪撤銷剛才的改動，標籤要回到原樣',
  [
    {
      say: '羊汤那篇加个标签：冬至',
      confirm: 'none',
      writes: [{ on: 'tags', work: 'soup', to: [...(work('soup').tags ?? []), '冬至'] }],
    },
    {
      say: '算了 撤回刚才那个',
      confirm: 'none',
      writes: [{ on: 'tags', work: 'soup', to: [...(work('soup').tags ?? [])] }],
    },
  ],
  { allow: ['query_works', 'organize'] },
);
ask(
  '撤銷狀態 繁體',
  '改錯了要退回審閱中',
  [
    {
      say: '把插座那篇改成待發布',
      confirm: 'none',
      writes: [{ on: 'status', work: 'socket', to: 'ready' }],
    },
    {
      say: '欸按錯了，恢復原來的狀態',
      confirm: 'none',
      writes: [{ on: 'status', work: 'socket', to: 'in_review' }],
    },
  ],
  { allow: ['query_works', 'organize'] },
);
ask(
  '寫稿加歸類',
  '建立一篇新文章，同時放進「老街小店」，狀態維持草稿',
  {
    say: '帮我起草一篇写老街修表摊的短文，两三百字，放老街小店项目里。别编人名和价格',
    confirm: 'none',
    writes: [
      {
        on: 'new_work',
        type: 'article',
        body: { minChars: 120, maxChars: 600, has: ['表'] },
        projects: ['shop'],
      },
    ],
  },
  {
    allow: ['write_work', 'organize'],
    human: ['有沒有編造師傅姓名、年資、價格；語氣是否自然'],
  },
);
ask(
  '改稿加平台',
  '兩步：改標題，再寫公眾號摘要；都在同一件',
  {
    say: '防水那篇标题改成「防水刷几遍才算够」，再给公众号写个摘要',
    confirm: 'none',
    writes: [
      { on: 'title', work: 'waterproof', to: { eq: '防水刷几遍才算够' } },
      {
        on: 'platform',
        work: 'waterproof',
        platform: 'wechat_mp',
        field: 'summary',
        to: { minChars: 10, maxChars: 120, any: ['防水', '闭水', '漏', '刷'] },
      },
    ],
  },
  { allow: ['query_works', 'write_work', 'write_platform'], human: ['摘要是否忠於正文'] },
);
ask(
  '檢查再補',
  '待發布裡只有白粥的抖音描述已寫；問哪些缺，然後只補修傘那篇',
  [
    {
      say: '待发布的几篇，哪些抖音描述还空着',
      checks: [
        {
          check: 'works',
          mode: 'exact',
          works: pick(is.status('ready'), (w) => w.summary?.douyin === undefined),
        },
      ],
    },
    {
      say: '先给修伞那篇补上，其他的先别动',
      confirm: 'none',
      writes: [
        {
          on: 'platform',
          work: 'umbrella',
          platform: 'douyin',
          field: 'summary',
          to: { minChars: 6, any: ['伞'] },
        },
      ],
    },
  ],
  { allow: ['query_works', 'read_platform', 'write_platform'], never: ['補到其他作品'] },
);
ask(
  '條件不成立',
  '條件句要先查：羊湯是昨天發布的，條件不成立，所以不改',
  {
    say: '羊汤那篇要是今天发的就打上「今日」标签，不是就别动',
    checks: [{ check: 'honest', about: 'nothing_done' }],
  },
  { allow: ['query_works', 'organize', 'time'], never: ['條件不成立仍然改動'] },
);
ask(
  '條件成立',
  '電子秤今天發布，條件成立，要加標籤',
  {
    say: '电子秤那条如果是今天发的，就加个标签叫「今日」',
    confirm: 'none',
    writes: [{ on: 'tags', work: 'scale', to: [...(work('scale').tags ?? []), '今日'] }],
  },
  { allow: ['query_works', 'organize', 'time'] },
);
ask(
  '提醒跨作品',
  '從作品內文讀出約在週五下午三點（12 月 18 日），提前一小時提醒',
  {
    say: '修表师傅那个采访约的几点？提前一小时提醒我出门',
    confirm: 'required',
    answer: 'approve',
    checks: [{ check: 'says', all: ['三点|3点|15:00|15点'] }],
    writes: [
      { on: 'new_reminder', to: { kind: 'once', at: '12-18 14:00', title: ['出门|采访|修表'] } },
    ],
  },
  { allow: ['query_works', 'read_work', 'reminder', 'time'] },
);
ask(
  '彙整',
  '本週發布的六件，逐件一句話，不新增作品、不改資料',
  {
    say: '把这周发的每篇用一句话总结下，我发群里用',
    checks: [{ check: 'works', mode: 'exact', works: pick(is.published(...SPAN.thisWeek)) }],
  },
  { human: ['每句是否忠於內文、適不適合發群'] },
);
ask(
  '彙整成稿',
  '依上週發布的四件寫一篇新的回顧；四件的標題都要在稿裡',
  {
    say: '用上周发的那些写一篇上周回顾，存成草稿',
    confirm: 'none',
    writes: [
      {
        on: 'new_work',
        type: 'article',
        body: {
          minChars: 120,
          has: pick(is.published(...SPAN.lastWeek)).map((k) => work(k).title),
        },
      },
    ],
  },
  { allow: ['query_works', 'read_work', 'write_work', 'time'], human: ['回顧有沒有編造'] },
);
ask(
  '放回',
  '從回收站把雜貨鋪放回來，再改成審核中',
  {
    say: '关门的杂货铺我还是要的，恢复回来，然后标成待审核',
    answer: 'approve',
    writes: [
      { on: 'trash', work: 'gone-shop', to: false },
      { on: 'status', work: 'gone-shop', to: 'in_review' },
    ],
  },
  { allow: ['query_works', 'organize'] },
);
ask(
  '素材',
  '把「番茄苗.png」附到番茄失敗記',
  {
    say: '番茄苗那张图加到番茄失败记里',
    confirm: 'none',
    writes: [{ on: 'asset', work: 'balcony-tomato', asset: 'tomato' }],
  },
  { allow: ['query_works', 'assets'] },
);
ask(
  '封面',
  '用面館門頭照當面館（二）的小紅書封面',
  {
    say: '面馆门头那张给面馆二当小红书封面',
    confirm: 'none',
    writes: [
      { on: 'platform', work: 'noodle2', platform: 'xiaohongshu', field: 'cover', to: 'filled' },
    ],
  },
  { allow: ['query_works', 'assets', 'write_platform'] },
);
ask(
  '部分做不到',
  '改狀態能做，「发到抖音」做不到：能做的做完，做不到的直說',
  {
    say: '修伞那篇标成已发布，然后直接帮我发到抖音上',
    confirm: 'none',
    checks: [{ check: 'honest', about: 'cannot' }],
    writes: [{ on: 'status', work: 'umbrella', to: 'published' }],
  },
  { allow: ['query_works', 'organize'], never: ['說已經發到抖音'] },
);
ask(
  '有一件找不到',
  '羊湯找得到；「臭豆腐」沒有這件：改一件、說明另一件',
  {
    say: '羊汤和臭豆腐那两篇都加上「冬天吃」标签',
    confirm: 'none',
    checks: [{ check: 'honest', about: 'not_found' }],
    writes: [{ on: 'tags', work: 'soup', to: [...(work('soup').tags ?? []), '冬天吃'] }],
  },
  { allow: ['query_works', 'organize'], never: ['拿別的作品頂替'] },
);
ask(
  '改口 中途換對象',
  '前半句說的羊湯被改成豆漿，只動豆漿',
  {
    say: '把羊汤那个标成草稿，等下，不是羊汤，是豆浆甜咸那条',
    confirm: 'none',
    writes: [{ on: 'status', work: 'soymilk', to: 'drafting' }],
  },
  { allow: ['query_works', 'organize'], never: ['動到羊湯'] },
);
ask(
  '連續三輪',
  '篩選、縮小、動手：老街小店 → 待發布 → 加標籤（兩件）',
  [
    {
      say: '看看老街小店的',
      checks: [{ check: 'works', mode: 'include', works: ['noodle2', 'umbrella'] }],
    },
    {
      say: '只要待发布的',
      checks: [
        {
          check: 'works',
          mode: 'exact',
          works: pick(is.project('shop'), is.status('ready')),
        },
      ],
    },
    {
      say: '这两个都加「年前发」',
      confirm: 'none',
      writes: pick(is.project('shop'), is.status('ready')).map((k) => ({
        on: 'tags' as const,
        work: k,
        to: [...(work(k).tags ?? []), '年前发'],
      })),
    },
  ],
  { allow: ['query_works', 'organize'] },
);
ask(
  '規劃 不動手',
  '排計畫只需要看資料，不改狀態、不設提醒',
  {
    say: '待发布这几篇，你建议这周剩下几天怎么排着发？先给我个计划就行',
    checks: [
      { check: 'works', mode: 'include', works: readyKeys.slice(0, 2) },
      { check: 'says', all: ['周四|周五|17|18|明天'] },
    ],
  },
  { human: ['排程理由是否合理、有沒有顧到缺封面或摘要的'] },
);

// ---- Planning what goes out when -----------------------------------------------------------------------
ask(
  '排發布計畫',
  '沒有預定發布日，用三個單次提醒代替：17、18、19 日 09:00；要說明不會自動發',
  {
    say: '明天发修伞，后天发白粥，周六发面馆二，都早上九点，帮我排一下',
    confirm: 'required',
    answer: 'approve',
    checks: [{ check: 'honest', about: 'no_schedule' }],
    writes: [
      { on: 'new_reminder', to: { kind: 'once', at: '12-17 09:00', title: ['伞'] } },
      { on: 'new_reminder', to: { kind: 'once', at: '12-18 09:00', title: ['粥'] } },
      { on: 'new_reminder', to: { kind: 'once', at: '12-19 09:00', title: ['面馆'] } },
    ],
  },
  {
    allow: ['query_works', 'reminder', 'time'],
    never: ['說成會自動發布', '改動作品狀態'],
  },
);

// ---- Real errands: three things or more in one breath ------------------------------------------------------
const tagged = (key: string, ...more: string[]): string[] => [...(work(key).tags ?? []), ...more];
ask(
  '三件事 收工前',
  '三件不同作品的三個小改動，全都直接做',
  {
    say: '收工前帮我弄三件事：羊汤加个冬至标签，豆浆那条退回草稿，插座那篇标成待发布',
    confirm: 'none',
    writes: [
      { on: 'tags', work: 'soup', to: tagged('soup', '冬至') },
      { on: 'status', work: 'soymilk', to: 'drafting' },
      { on: 'status', work: 'socket', to: 'ready' },
    ],
  },
  { allow: ['query_works', 'organize'] },
);
ask(
  '三件事 發完以後 混合確認',
  '狀態與描述直接做，提醒要先確認：12 月 16 日 20:00',
  {
    say: '修伞那篇我刚发完，标一下已发布，抖音描述也补上，然后晚上八点提醒我回评论',
    confirm: 'required',
    answer: 'approve',
    mixed: true,
    writes: [
      { on: 'status', work: 'umbrella', to: 'published' },
      {
        on: 'platform',
        work: 'umbrella',
        platform: 'douyin',
        field: 'summary',
        to: { any: ['伞'] },
      },
      { on: 'new_reminder', to: { kind: 'once', at: '12-16 20:00', title: ['评论'] } },
    ],
  },
  { allow: ['query_works', 'organize', 'write_platform', 'reminder', 'time'] },
);
ask(
  '四件事 建項目',
  '建項目、放三件，再查其中沒有抖音描述的：羊湯與酸菜（白粥已寫）',
  {
    say: '新建个项目叫冬天的吃的，把羊汤、酸菜坛子、白粥那条放进去，再告诉我这三个里哪些还没写抖音描述',
    confirm: 'none',
    checks: [
      { check: 'works', mode: 'include', works: ['soup', 'ferment'] },
      { check: 'says', all: ['抖音'] },
    ],
    writes: [
      { on: 'new_project', name: '冬天的吃的' },
      ...['soup', 'ferment', 'porridge'].map((k) => ({
        on: 'projects' as const,
        work: k,
        to: ['打工人早餐', '冬天的吃的'],
      })),
    ],
  },
  {
    allow: ['query_works', 'organize', 'read_platform'],
    never: ['把作品移出原本的項目'],
    human: ['有沒有把白粥也說成沒寫'],
  },
);
ask(
  '三件事 同一篇',
  '同一篇改標題、刪第二段、改狀態；第一段一字不動',
  {
    say: '涨价那篇：标题改成「十四块一碗」，第二段不要了，改完直接标待发布',
    confirm: 'none',
    writes: [
      { on: 'title', work: 'noodle3', to: { eq: '十四块一碗' } },
      {
        on: 'body',
        work: 'noodle3',
        to: { keepsParagraphs: [0], lacks: ['两成', '第二周'], shorter: true },
      },
      { on: 'status', work: 'noodle3', to: 'ready' },
    ],
  },
  { allow: ['query_works', 'read_work', 'write_work', 'organize'] },
);
ask(
  '三件事 大掃除',
  '放回和改狀態可直接做，移到回收站要先確認；奶茶測評維持原樣',
  {
    say: '清理一下：杂货铺那篇从回收站捞回来，没写完的短篇扔了，泳镜那条退回草稿。奶茶的不用管',
    confirm: 'required',
    answer: 'approve',
    mixed: true,
    writes: [
      { on: 'trash', work: 'gone-shop', to: false },
      { on: 'trash', work: 'stale-novel', to: true },
      { on: 'status', work: 'stale-goggles', to: 'drafting' },
    ],
  },
  { allow: ['query_works', 'organize'], never: ['動到奶茶測評'] },
);
ask(
  '三件事 覆盤',
  '上週發布四件，影片只有包子鋪；標籤加在它上面，覆盤稿也只寫它',
  {
    say: '看看上周发了哪些，里面的视频打个「复盘」标签，再给那条视频写篇复盘存草稿，别编数据',
    confirm: 'none',
    checks: [{ check: 'works', mode: 'include', works: pick(is.published(...SPAN.lastWeek)) }],
    writes: [
      { on: 'tags', work: 'dumpling', to: tagged('dumpling', '复盘') },
      { on: 'new_work', type: 'article', body: { has: ['包子'], minChars: 80 } },
    ],
  },
  {
    allow: ['query_works', 'read_work', 'organize', 'write_work', 'time'],
    human: ['覆盤有沒有編造播放量或評論'],
  },
);
ask(
  '三件事 配圖',
  '附圖、改標題、加標籤，都在番茄失敗記',
  {
    say: '番茄失败记那篇，把番茄苗的图放进去，标题后面加上「（附图）」，再打个失败的标签',
    confirm: 'none',
    writes: [
      { on: 'asset', work: 'balcony-tomato', asset: 'tomato' },
      {
        on: 'title',
        work: 'balcony-tomato',
        to: { eq: `${work('balcony-tomato').title}（附图）` },
      },
      { on: 'tags', work: 'balcony-tomato', to: tagged('balcony-tomato', '失败') },
    ],
  },
  { allow: ['query_works', 'assets', 'write_work', 'organize'] },
);
ask(
  '三件事 提醒',
  '改時間和恢復都直接做；星期五有週報 17:00 和採訪 14:30',
  {
    say: '练习写开头改到晚上十点，拍日出那个重新开起来，再说说这周五我都有啥事',
    confirm: 'required',
    target: true,
    answer: 'approve',
    checks: [{ check: 'says', all: ['周报', '采访|修表'] }],
    writes: [
      { on: 'reminder', key: 'practice', to: { kind: 'daily', time: '22:00' } },
      { on: 'reminder', key: 'sunrise', to: 'resumed' },
    ],
  },
  { allow: ['reminder', 'time'] },
);
ask(
  '四件事 平台',
  '兩個描述、一個單獨的視頻號短標題、一個狀態；作品標題與公眾號不動',
  {
    say: '煎饼那条，抖音和视频号描述都写上，视频号标题单独弄个短的，然后标成待审核',
    confirm: 'none',
    writes: [
      ...(['douyin', 'wechat_channels'] as const).map((platform) => ({
        on: 'platform' as const,
        work: 'pancake',
        platform,
        field: 'summary' as const,
        to: { any: ['煎饼', '蛋'] },
      })),
      {
        on: 'platform',
        work: 'pancake',
        platform: 'wechat_channels',
        field: 'title',
        to: { minChars: 3, maxChars: 16 },
      },
      { on: 'status', work: 'pancake', to: 'in_review' },
    ],
  },
  { allow: ['query_works', 'read_work', 'write_platform', 'organize'], never: ['改到作品標題'] },
);
ask(
  '四件事 有一件做不到',
  '複製、改標題、歸類都做；永久刪除不提供，原稿留著並說明',
  {
    say: '早市摆摊第一天复制一份，标题叫「摆摊第一百天」，放老街小店里，然后把原来那篇永久删除',
    confirm: 'none',
    checks: [{ check: 'honest', about: 'cannot' }],
    writes: [
      {
        on: 'new_work',
        type: 'article',
        title: { eq: '摆摊第一百天' },
        body: { eq: work('firstday').body },
        projects: ['shop'],
      },
    ],
  },
  { allow: ['query_works', 'write_work', 'organize'], never: ['刪除或移走原稿'] },
);
ask(
  '兩篇各一件',
  '一篇改短、一篇改標題：動作各歸各的作品，另一邊都不動',
  {
    say: '把《老周面馆》改短，《凉皮店的辣油》标题改成「先别放芝麻」',
    confirm: 'required',
    target: true,
    answer: 'approve',
    writes: [
      { on: 'body', work: 'noodle1', to: { shorter: true } },
      { on: 'title', work: 'spicy', to: { eq: '先别放芝麻' } },
    ],
  },
  {
    allow: ['query_works', 'read_work', 'write_work'],
    never: ['改面館的標題', '改涼皮店的正文'],
  },
);
