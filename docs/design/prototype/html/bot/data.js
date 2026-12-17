// QC-286: the made-up works, what the Bot answers to each question, and every new string in the app's three
// languages (?lang=zh-Hant, ?lang=en). Shared by phone.html and mac.html. Nothing here comes from a real library.
window.BX = (function () {
  const Q = new URLSearchParams(location.search);
  const LANG = ['zh-Hant', 'zh-Hans', 'en'].includes(Q.get('lang')) ? Q.get('lang') : 'zh-Hans';
  const at = { 'zh-Hant': 0, 'zh-Hans': 1, en: 2 }[LANG];
  const TEXT = {
    thinking: ['正在想', '正在想', 'Thinking'],
    wait8: ['還在查，稍等一下', '还在查，稍等一下', 'Still looking, one moment'],
    wait20: [
      '比平常久一點，答案會留在這裡',
      '比平时久一点，答案会留在这里',
      'Taking longer than usual. The answer will be here',
    ],
    stop: ['停止', '停止', 'Stop'],
    stopped: ['已停止', '已停止', 'Stopped'],
    again: ['重新問', '重新问', 'Ask again'],
    failed: ['這次沒能回答', '这次没能回答', 'Could not answer this time'],
    retry: ['重試', '重试', 'Retry'],
    stale: [
      '這篇作品在你提問後改過了，要用最新內容重試嗎？',
      '这篇作品在你提问后改过了，要用最新内容重试吗？',
      'This post changed after you asked. Retry with the latest version?',
    ],
    latest: ['用最新內容重試', '用最新内容重试', 'Retry with latest'],
    cancel: ['取消', '取消', 'Cancel'],
    published: ['標為已發布', '标为已发布', 'Marked published'],
    edited: ['{x} 更新', '{x} 更新', 'Edited {x}'],
    all: ['看全部 {n} 件', '看全部 {n} 件', 'See all {n}'],
    less: ['收起', '收起', 'Show less'],
    items: ['{n} 件', '{n} 件', '{n}'],
    title: ['標題', '标题', 'Title'],
    summary: ['描述', '描述', 'Description'],
    tags: ['標籤', '标签', 'Tags'],
    copy: ['複製', '复制', 'Copy'],
    copied: ['已複製', '已复制', 'Copied'],
    copyAll: ['複製全部', '复制全部', 'Copy all'],
    cover: ['封面', '封面', 'Cover'],
    missing: ['還缺{x}', '还缺{x}', 'Missing: {x}'],
    ready: ['資料齊了', '资料齐了', 'All set'],
    open: ['打開作品', '打开作品', 'Open post'],
    done: ['完成', '完成', 'Done'],
    askMemory: ['要記住這條嗎？', '要记住这条吗？', 'Remember this?'],
    remember: ['記住', '记住', 'Remember'],
    remembered: ['已記住', '已记住', 'Remembered'],
    memWhere: ['個人 · 所有作品都會參考', '个人 · 所有作品都会参考', 'Personal · for all works'],
    memRule: [
      '會自動檢查：標題最多 18 字',
      '会自动检查：标题最多 18 字',
      'Checked automatically: title up to 18 characters',
    ],
    askRemind: ['要設這個提醒嗎？', '要设这个提醒吗？', 'Set this reminder?'],
    remind: ['設定提醒', '设置提醒', 'Set reminder'],
    reminded: ['提醒已設定', '提醒已设置', 'Reminder set'],
    remindWhen: [
      '每天 20:00 · 下次是明天',
      '每天 20:00 · 下次是明天',
      'Every day 20:00 · next tomorrow',
    ],
    remindTo: ['通知會送到你的手機', '通知会发到你的手机', 'Sent to your phone'],
    used: ['參考了 {n} 條記憶', '参考了 {n} 条记忆', 'Used {n} memories'],
    more: ['訊息選項', '消息选项', 'Message actions'],
    copyReply: ['複製', '复制', 'Copy'],
    select: ['選取文字', '选择文字', 'Select text'],
    tech: ['查看技術細節', '查看技术细节', 'View technical details'],
    techOff: ['收起技術細節', '收起技术细节', 'Hide technical details'],
    skip: ['取消本次', '取消本次', 'Not now'],
    edit: ['更改', '更改', 'Edit'],
    correct: ['更正', '更正', 'Correct'],
    forget: ['忘記', '忘记', 'Forget'],
    off: ['取消提醒', '取消提醒', 'Cancel reminder'],
    skipped: ['好，這次不做。', '好，这次不做。', 'OK, skipped.'],
  };
  const t = (k, v = {}) => TEXT[k][at].replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));

  // ---------------- covers: small drawings, so the cards have something true to size in them ----------------
  const svg = (sky, body) =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient></defs><path fill="url(#g)" d="M0 0h160v120H0z"/>${body}</svg>`)}`;
  const tomato = (x, y, r) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#d9412f"/><ellipse cx="${x - r * 0.35}" cy="${y - r * 0.4}" rx="${r * 0.24}" ry="${r * 0.15}" fill="#f2897a"/><path d="M${x} ${y - r * 0.8}l${r * 0.5}-${r * 0.25}-${r * 0.3} ${r * 0.42} ${r * 0.1} ${r * 0.4}-${r * 0.35}-${r * 0.32}-${r * 0.45} ${r * 0.26} ${r * 0.16}-${r * 0.45}-${r * 0.42}-${r * 0.3}z" fill="#3f7d3a"/>`;
  const COVER = {
    tomato: svg(
      ['#fbe6cf', '#f3c69c'],
      `<path d="M20 0q30 40 60 38t70-30" stroke="#4c8a43" stroke-width="4" fill="none"/>${tomato(52, 62, 24)}${tomato(102, 54, 20)}${tomato(84, 92, 22)}`,
    ),
    jar: svg(
      ['#e7efe9', '#c4d6cb'],
      '<rect x="50" y="30" width="60" height="76" rx="10" fill="#f8fbf7"/><rect x="50" y="52" width="60" height="54" rx="10" fill="#b8c96a"/><path d="M60 64l10 30M78 60l-4 36M92 62l6 32" stroke="#e8763a" stroke-width="6" stroke-linecap="round"/><rect x="46" y="22" width="68" height="13" rx="5" fill="#96643c"/>',
    ),
    pot: svg(
      ['#dcebf4', '#b3cfdf'],
      '<path d="M80 66V28" stroke="#437a3d" stroke-width="5"/><path d="M80 46q-30-2-32-26 30 0 32 26zm0-8q26-4 28-26-26 2-28 26z" fill="#5a9c50"/><path d="M52 66h56l-8 42H60z" fill="#c26a3f"/><rect x="47" y="60" width="66" height="13" rx="3" fill="#d37b4e"/>',
    ),
    gate: svg(
      ['#f8dccf', '#e8b6a7'],
      '<path d="M0 92q40-22 80-12t80-8v48H0z" fill="#7c9a74"/><path d="M28 30q52 12 104 0v12H28zM40 50h80v8H40zM48 38h10v62H48zM102 38h10v62h-10z" fill="#c43d2c"/>',
    ),
    tea: svg(
      ['#efe5d6', '#d8c4a6'],
      '<ellipse cx="80" cy="96" rx="52" ry="8" fill="#b79c78"/><path d="M48 54h64q0 40-32 40T48 54z" fill="#37524a"/><ellipse cx="80" cy="54" rx="32" ry="7" fill="#8fae5d"/><path d="M70 38q-6-8 0-16M88 38q-6-8 0-16" stroke="#fff" stroke-width="3" fill="none" opacity=".8"/>',
    ),
    board: svg(
      ['#f1ead9', '#dccda9'],
      `<rect x="24" y="44" width="112" height="56" rx="8" fill="#b98550"/>${tomato(60, 72, 17)}<path d="M88 84l34-34q10 10-4 22l-24 18z" fill="#dfe5e8"/>`,
    ),
  };
  // ---------------- works ----------------
  const pick = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v[at]]));
  const P = pick({
    xiaohongshu: ['小紅書', '小红书', 'Xiaohongshu'],
    wechat_mp: ['公眾號', '公众号', 'WeChat article'],
    douyin: ['抖音', '抖音', 'Douyin'],
    wechat_channels: ['視頻號', '视频号', 'Channels'],
  });
  const TYPE = pick({
    article: ['長文', '长文', 'Article'],
    image: ['貼圖', '贴图', 'Images'],
    video: ['視頻', '视频', 'Video'],
  });
  const STATUS = pick({
    drafting: ['創作中', '创作中', 'Drafting'],
    in_review: ['待審核', '待审核', 'In review'],
    ready: ['待發布', '待发布', 'Ready'],
    published: ['已發布', '已发布', 'Published'],
  });
  const W = {
    v1: {
      title: '阳台番茄全记录！从播种到第一批红果',
      type: 'video',
      project: '阳台种菜',
      cover: 'tomato',
      day: '今天',
      time: '09:12',
      platforms: {
        douyin: {
          title: '阳台种番茄，一百天见红果',
          summary:
            '三月播种，六月底收获第一批红果。选矮生品种、早上七点前浇水、开花时用棉签授粉，朝南的小阳台也能种成。',
          tags: ['阳台种菜', '番茄', '种植日记'],
          missing: [],
        },
        wechat_channels: {
          title: '阳台番茄一百天记录',
          summary: '从一粒种子到第一批红果，六平米阳台的一百天。',
          tags: ['阳台种菜', '番茄'],
          missing: [],
        },
      },
    },
    v2: {
      title: '第一次腌泡菜，三天后开坛',
      type: 'video',
      project: '厨房实验',
      cover: 'jar',
      day: '今天',
      time: '14:30',
      platforms: {
        douyin: {
          title: '第一次腌泡菜，三天就能开坛',
          summary: '一升水配五十克盐，加花椒和姜片。坛子要洗净晾干，坛沿加一圈水，放阴凉处三天。',
          tags: ['泡菜', '家常菜'],
          missing: [],
        },
        wechat_channels: {
          title: '泡菜三天开坛',
          summary: '一升水配五十克盐，三天开坛。',
          tags: ['泡菜'],
          missing: ['cover'],
        },
      },
    },
    w3: {
      title: '阳台朝南，六平米能种什么',
      type: 'article',
      project: '阳台种菜',
      cover: 'pot',
      day: '周三',
      time: '21:05',
    },
    w4: {
      title: '育苗盒每天喷几次水',
      type: 'image',
      project: '阳台种菜',
      cover: 'pot',
      day: '周二',
      time: '12:40',
    },
    w5: {
      title: '清晨六点的鸟居',
      type: 'image',
      project: '京都旅行',
      cover: 'gate',
      day: '周二',
      time: '08:15',
    },
    w6: {
      title: '一碗抹茶的做法',
      type: 'video',
      project: '京都旅行',
      cover: 'tea',
      day: '周一',
      time: '19:22',
    },
    w7: {
      title: '番茄搭架要趁早',
      type: 'article',
      project: '阳台种菜',
      cover: 'tomato',
      day: '周一',
      time: '10:03',
    },
    d1: {
      title: '番茄炒蛋的三个火候',
      type: 'article',
      project: '厨房实验',
      cover: 'board',
      status: 'ready',
      day: '今天',
      time: '18:40',
      platforms: {
        xiaohongshu: {
          title: '番茄炒蛋，火候分三次',
          summary: '',
          tags: ['家常菜', '番茄'],
          missing: ['summary', 'cover'],
        },
        wechat_mp: {
          title: '番茄炒蛋的三个火候',
          summary: '先大火炒蛋，再中火出汁，最后小火合味。',
          tags: [],
          missing: ['cover'],
        },
      },
    },
    d2: {
      title: '番茄叶子发黄怎么办',
      type: 'article',
      project: '阳台种菜',
      cover: 'pot',
      status: 'in_review',
      day: '今天',
      time: '11:26',
    },
    d3: {
      title: '番茄收成的九张照片',
      type: 'image',
      project: '阳台种菜',
      cover: 'tomato',
      status: 'drafting',
      day: '昨天',
      time: '22:10',
    },
    d4: {
      title: '京都三日的路线',
      type: 'article',
      project: '京都旅行',
      cover: 'gate',
      status: 'drafting',
      day: '昨天',
      time: '16:02',
    },
    d5: {
      title: '宇治的茶铺',
      type: 'video',
      project: '京都旅行',
      cover: 'tea',
      status: 'ready',
      day: '12 月 14 日',
      time: '',
    },
    d6: {
      title: '萝卜皮别扔',
      type: 'image',
      project: '厨房实验',
      cover: 'jar',
      status: 'drafting',
      day: '12 月 12 日',
      time: '',
    },
    d7: {
      title: '冬天阳台还能种什么',
      type: 'article',
      project: '阳台种菜',
      cover: null,
      status: 'drafting',
      day: '12 月 11 日',
      time: '',
    },
    d8: {
      title: '菜刀怎么磨',
      type: 'video',
      project: '厨房实验',
      cover: 'board',
      status: 'drafting',
      day: '12 月 9 日',
      time: '',
    },
    d9: {
      title: '换盆的时机',
      type: 'article',
      project: '阳台种菜',
      cover: null,
      status: 'drafting',
      day: '12 月 8 日',
      time: '',
    },
    d10: {
      title: '岚山的早晨',
      type: 'image',
      project: '京都旅行',
      cover: 'gate',
      status: 'drafting',
      day: '12 月 5 日',
      time: '',
    },
    d11: {
      title: '一个人吃的火锅',
      type: 'article',
      project: '厨房实验',
      cover: null,
      status: 'drafting',
      day: '12 月 3 日',
      time: '',
    },
    d12: {
      title: '种子怎么留',
      type: 'article',
      project: '阳台种菜',
      cover: 'pot',
      status: 'drafting',
      day: '12 月 1 日',
      time: '',
    },
    k1: {
      title: '削皮刀哪种顺手',
      type: 'article',
      project: '厨房小工具',
      cover: 'board',
      day: '10 月 21 日',
      time: '',
    },
  };
  for (const [id, w] of Object.entries(W)) {
    w.id = id;
    w.status ??= 'published';
    w.platforms ??= {
      [w.type === 'video' ? 'douyin' : 'xiaohongshu']: {
        title: w.title,
        summary: w.status === 'published' ? `“${w.project}”系列里的一件。` : '',
        tags: [w.project],
        missing: w.status === 'published' ? [] : w.cover ? ['summary'] : ['summary', 'cover'],
      },
    };
  }
  const TODO = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9', 'd10', 'd11', 'd12'];
  const WEEK = ['v2', 'v1', 'w3', 'w4', 'w5', 'w6', 'w7'];
  const of = (ids, p) => ids.filter((id) => W[id].project === p);

  /** One question, one answer: a sentence first, then at most one kind of card, then at most three next steps. */
  const ASK = {
    today: {
      q: '我今天发了几个作品',
      say: '今天发布了 2 件，都是视频。',
      card: { kind: 'works', ids: ['v2', 'v1'], show: 'published' },
      next: ['这周发了什么', '哪些还没发'],
    },
    week: {
      q: '这周发了什么',
      say: '这周发布了 7 件，“阳台种菜”最多。',
      card: {
        kind: 'groups',
        total: 7,
        show: 'published',
        rows: ['阳台种菜', '京都旅行', '厨房实验'].map((p) => ({
          name: p,
          n: of(WEEK, p).length,
          ids: of(WEEK, p),
        })),
      },
      next: ['哪些还没发', '哪个项目最久没更新'],
    },
    todo: {
      q: '哪些还没发',
      say: '还有 12 件没发布，最近改过的排在前面。',
      card: { kind: 'works', ids: TODO, show: 'status' },
      next: ['番茄炒蛋那篇还缺什么'],
    },
    oldest: {
      q: '哪个项目最久没更新',
      say: '“厨房小工具”最久没更新，上次是 10 月 21 日。',
      card: {
        kind: 'dates',
        rows: [
          { name: '厨房小工具', when: '10 月 21 日', ago: '57 天前', ids: ['k1'] },
          { name: '京都旅行', when: '昨天', ago: '', ids: of(TODO, '京都旅行') },
          { name: '阳台种菜', when: '今天', ago: '', ids: of(TODO, '阳台种菜') },
          { name: '厨房实验', when: '今天', ago: '', ids: of(TODO, '厨房实验') },
        ],
      },
      next: ['每周一提醒我更新它'],
    },
    one: {
      q: '最近发的是哪一件',
      say: '是今天下午发布的这支视频。',
      card: { kind: 'works', ids: ['v2'], show: 'published' },
      next: ['我今天发了几个作品'],
    },
    missing: {
      q: '番茄炒蛋那篇还缺什么',
      say: '小红书缺描述和封面，公众号缺封面。',
      card: { kind: 'platforms', id: 'd1' },
      next: [],
    },
    choose: {
      q: '帮我看看番茄那篇',
      say: '有几件都和番茄有关，你说的是哪一件？',
      card: { kind: 'choices', ids: ['d1', 'd2', 'd3'], to: 'missing' },
      next: [],
    },
    empty: {
      q: '上个月发了几张贴图',
      say: '没有找到 11 月发布的贴图。\n\n有 3 件较早发布的作品没有时间记录，没算进来。',
      card: null,
      next: ['这周发了什么'],
    },
    memory: {
      q: '以后标题不超过 18 字',
      say: '',
      card: { kind: 'memory', text: '标题不超过 18 字' },
      next: [],
    },
    remind: {
      q: '每天晚上八点提醒我写作',
      say: '',
      card: { kind: 'remind', text: '写作' },
      next: [],
    },
    long: {
      q: '开头怎么写才不像说明书',
      say: '从一个具体的画面开始，把说明放到后面。\n\n比如这篇，现在的第一句在介绍品种。可以换成那天早上看到的样子：\n\n> 第七天早上，窗台上冒出一排小绿点。\n\n读的人先看到画面，才会想知道你怎么种的。接下来再讲品种和浇水，每段只说一件事。',
      card: null,
      next: [],
      used: ['语气平实，像和朋友聊天', '开头先给画面，不先讲道理'],
    },
    weekly: {
      q: '每周一提醒我更新它',
      say: '',
      card: { kind: 'remind', text: '更新“厨房小工具”', weekly: true },
      next: [],
    },
  };
  return { Q, LANG, t, COVER, P, TYPE, STATUS, W, ASK };
})();
