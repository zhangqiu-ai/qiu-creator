// QC-286: the made-up works, what the Bot answers to each question, and every new string in the app's three
// languages (?lang=zh-Hant, ?lang=en). Shared by phone.html and mac.html. Nothing here comes from a real library.
window.BX = (function () {
  const Q = new URLSearchParams(location.search);
  const LANG = ['zh-Hant', 'zh-Hans', 'en'].includes(Q.get('lang')) ? Q.get('lang') : 'zh-Hans';
  const at = { 'zh-Hant': 0, 'zh-Hans': 1, en: 2 }[LANG];
  /** Words the program fills in, in the interface's language: 繁體, 简体, English. Questions and answers are not. */
  const L = (...words) => words[at];
  const AND = LANG === 'en' ? ', ' : '、';
  // two icons the Mac's own set does not have yet (the iPhone has bell and clock)
  const own = (d) =>
    `<svg class="icon" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"></path></svg>`;
  Object.assign(window.QC_ICONS.icons, {
    bell: own('M6 16.5V11a6 6 0 1 1 12 0v5.5l1.500 2h-15zM10 21.500h4'),
    clock: own('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.500V12l3 2'),
  });
  const MONTH = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const WEEK_DAYS = ['日', '一', '二', '三', '四', '五', '六'];
  const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  /** A day as the interface says it: 今天, 周三, 12 月 14 日. */
  const day = (x) =>
    LANG === 'zh-Hans'
      ? x
      : LANG === 'zh-Hant'
        ? x.replace('周', '週')
        : x
            .replace('今天', 'today')
            .replace('昨天', 'yesterday')
            .replace(/周(.)/, (_, c) => WEEK_EN[WEEK_DAYS.indexOf(c)])
            .replace(/(\d+) 月 (\d+) 日/, (_, m, n) => `${MONTH[m - 1]} ${n}`);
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
    skipped: ['好，這次不做。', '好，这次不做。', 'OK, skipped.'],
    edit: ['更改', '更改', 'Edit'],
    correct: ['更正', '更正', 'Correct'],
    forget: ['忘記', '忘记', 'Forget'],
    off: ['取消提醒', '取消提醒', 'Cancel reminder'],
    resume: ['繼續', '继续', 'Continue'],
    object: ['對象', '对象', 'For'],
    when: ['時間', '时间', 'When'],
    effect: ['影響', '影响', 'Effect'],
    cost: ['費用', '费用', 'Cost'],
    free: ['不花錢', '不花钱', 'Free'],
    expired: [
      '這個確認過期了，什麼都沒做',
      '这个确认过期了，什么都没做',
      'This expired. Nothing was done',
    ],
    restore: ['恢復', '恢复', 'Restore'],
    undo: ['撤銷', '撤销', 'Undo'],
    redo: ['重做', '重做', 'Redo'],
    undone: ['已恢復成原來的', '已恢复成原来的', 'Back to how it was'],
    doing: ['正在重試', '正在重试', 'Retrying'],
    todo: ['還沒做', '还没做', 'Not done yet'],
    see: ['看改動', '看改动', 'See changes'],
    seeInfo: ['看資料', '看资料', 'See details'],
    chars: ['{a} 字改成 {b} 字', '{a} 字改成 {b} 字', '{a} to {b} characters'],
    later: [
      '這篇之後又改過，不能直接撤銷。可以到歷史裡挑一版恢復。',
      '这篇之后又改过，不能直接撤销。可以到历史里挑一版恢复。',
      'This post changed later, so it cannot simply be undone. Pick a version in its history.',
    ],
    history: ['打開歷史', '打开历史', 'Open history'],
    publish: ['標為已發布', '标为已发布', 'Mark published'],
    mute: ['不再提這類', '不再提这类', 'Stop these'],
    muted: ['好，不再提「可以發布」', '好，不再提“可以发布”', 'OK, no more of these'],
    sources: ['來源', '来源', 'Sources'],
    read: ['{x} 讀取', '{x} 读取', 'Read {x}'],
    latestMsg: ['回到最新', '回到最新', 'Back to latest'],
    send: ['傳送', '发送', 'Send'],
    say: ['想交辦什麼？', '想交办什么？', 'What would you like me to do?'],
    back: ['返回', '返回', 'Back'],
    settings: ['設定', '设置', 'Settings'],
    // work done on a schedule
    askJob: ['要定期做這件事嗎？', '要定期做这件事吗？', 'Do this on a schedule?'],
    askChange: ['要改成這樣嗎？', '要改成这样吗？', 'Change it to this?'],
    jobMain: ['定期做', '定期做', 'Schedule'],
    jobOn: ['已安排', '已安排', 'Scheduled'],
    jobOff: ['已暫停', '已暂停', 'Paused'],
    jobEdit: ['更改定期工作', '更改定期工作', 'Edit schedule'],
    next: ['下次是 {x}', '下次是 {x}', 'next {x}'],
    sent: ['會送出', '会送出', 'Sends'],
    model: ['模型', '模型', 'Model'],
    perRun: ['每次最多約 ${x}', '每次最多约 ${x}', 'Up to about ${x} each time'],
    anytime: [
      '只讀，不會改作品。隨時可以暫停。',
      '只读，不会改作品。随时可以暂停。',
      'Read only. It never changes your works. Pause any time.',
    ],
    pausedHint: [
      '暫停時不送出內容，也不花錢。',
      '暂停时不送出内容，也不花钱。',
      'Nothing is sent or spent while paused.',
    ],
    pause: ['暫停', '暂停', 'Pause'],
    goOn: ['恢復', '恢复', 'Resume'],
    remove: ['刪除', '删除', 'Delete'],
    removed: ['已刪除「{x}」', '已删除“{x}”', 'Deleted “{x}”'],
    apply: ['確認更改', '确认更改', 'Confirm change'],
    ok: ['好了', '好了', 'Done'],
    spent: ['這次約 ${x}', '这次约 ${x}', 'about ${x}'],
    // settings
    setTitle: ['簡報與定期工作', '简报与定期工作', 'Brief & schedules'],
    setBrief: ['每日簡報', '每日简报', 'Daily brief'],
    setBriefHint: [
      '每天最多一則，只出現在創作 Bot 裡。在 Mac 上算，不用 AI，不花錢。',
      '每天最多一则，只出现在创作 Bot 里。在 Mac 上算，不用 AI，不花钱。',
      'At most one a day, only in Creator Bot. Worked out on your Mac without AI, for free.',
    ],
    setKinds: ['簡報會提到', '简报会提到', 'What the brief mentions'],
    setKindsOff: [
      '簡報已關閉，這些選擇會保留。',
      '简报已关闭，这些选择会保留。',
      'The brief is off. These choices are kept.',
    ],
    setStopped: ['已停掉 · {x}', '已停掉 · {x}', 'Stopped · {x}'],
    setInChat: ['今天在對話裡', '今天在对话里', 'today, in the chat'],
    setHere: ['剛才', '刚才', 'just now'],
    setJobs: ['定期工作', '定期工作', 'Schedules'],
    setNone: ['還沒有定期工作', '还没有定期工作', 'No schedules yet'],
    setNoneHint: [
      '在創作 Bot 裡說一聲，例如「每週一整理上週發布的作品」。',
      '在创作 Bot 里说一声，例如“每周一整理上周发布的作品”。',
      'Just tell Creator Bot, for example “Every Monday, sum up what I published last week”.',
    ],
    setFail: ['沒存上，已改回來。', '没存上，已改回来。', 'Not saved, so it was set back.'],
    on: ['開', '开', 'On'],
    offWord: ['關', '关', 'Off'],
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
      platforms: {
        wechat_mp: {
          title: '阳台朝南，六平米能种什么',
          summary: '番茄、生菜和小葱，按光照分三层。',
          tags: [],
          missing: [],
        },
      },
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
      platforms: {
        douyin: {
          title: '宇治的老茶铺',
          summary: '三代人守着的一家茶铺，石臼还在转。',
          tags: ['宇治', '抹茶'],
          missing: [],
        },
      },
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
      status: 'ready',
      day: '12 月 9 日',
      time: '',
      platforms: {
        douyin: {
          title: '菜刀这样磨',
          summary: '先粗后细，角度不变，每面二十下。',
          tags: ['厨房', '磨刀'],
          missing: [],
        },
      },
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

  const REMIND = (what, effect) => ({
    kind: 'confirm',
    icon: 'bell',
    ask: t('askRemind'),
    label: 'when',
    what,
    effect,
    main: t('remind'),
    did: t('reminded'),
    back: t('off'),
    fix: t('edit'),
  });
  const TOMORROW = REMIND(
    '发布“冬天阳台还能种什么”',
    `${L('明天 09:00，只提醒一次', '明天 09:00，只提醒一次', 'Tomorrow 09:00, once')}\n${t('remindTo')}`,
  );

  const JOB = { name: '整理上周发布的作品', days: [1], time: '09:00', model: 'gemini-3.8-flash' };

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
          {
            name: '厨房小工具',
            when: '10 月 21 日',
            ago: L('57 天前', '57 天前', '57 days ago'),
            ids: ['k1'],
          },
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
      say: '好，确认后我就记住。',
      card: {
        kind: 'confirm',
        icon: 'spark',
        ask: t('askMemory'),
        what: '标题不超过 18 字',
        effect: `${t('memWhere')}\n${t('memRule')}`,
        main: t('remember'),
        did: t('remembered'),
        back: t('forget'),
        fix: t('correct'),
      },
      next: [],
    },
    remind: {
      q: '每天晚上八点提醒我写作',
      say: '好，确认后就按这个时间提醒。',
      card: REMIND('写作', `${t('remindWhen')}\n${t('remindTo')}`),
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
      say: '好，确认后就按这个时间提醒。',
      card: REMIND(
        '更新“厨房小工具”',
        `${L('每週一 20:00 · 下次是 12 月 21 日', '每周一 20:00 · 下次是 12 月 21 日', 'Every Monday 20:00 · next Dec 21')}\n${t('remindTo')}`,
      ),
      next: [],
    },
    // ---------------- several things at once, and what is left when one of them fails ----------------
    work: {
      q: '把冬天阳台那篇改短，补齐抖音资料，明早提醒我发',
      say: `改短了，抖音资料也填好了，只差封面。提醒要你确认一下。`,
      cards: [{ kind: 'done', id: 'd7', rows: ['short', 'info'] }, TOMORROW],
      next: [],
      late: { wait8: '事情有点多，还在做' },
      tech: ['读作品', '改正文', '填抖音资料', '检查抖音资料', '准备提醒'],
    },
    worktone: {
      say: '改短了，开头也换得口语一点。抖音资料填好了，只差封面。提醒要你确认一下。',
      cards: [{ kind: 'done', id: 'd7', rows: ['short', 'info'] }, TOMORROW],
      next: [],
    },
    partial: {
      q: '把冬天阳台那篇改短，补齐抖音资料，明早提醒我发',
      say: '正文改短了。抖音资料没补成，原来的内容没有动。',
      cards: [{ kind: 'done', id: 'd7', rows: ['short', 'info'], fail: 'info' }, TOMORROW],
      next: [],
    },
    cutwork: {
      say: '停下来了。正文已经改短，抖音资料和提醒还没做。',
      card: { kind: 'done', id: 'd7', rows: ['short', 'info', 'remind'], from: 1 },
      next: ['继续'],
    },
    rest: {
      q: '继续',
      say: '抖音资料填好了，只差封面。提醒要你确认一下。',
      cards: [{ kind: 'done', id: 'd7', rows: ['info'] }, TOMORROW],
      next: [],
    },
    edit: {
      q: '番茄叶子发黄那篇，开头改短一点',
      say: '开头改短了，先说原因，再讲怎么看。',
      card: { kind: 'edit', id: 'd2' },
      next: [],
    },
    // ---------------- asks first: the same card for all of them ----------------
    trash: {
      q: '把没封面的草稿都移到回收站',
      say: '找到 3 件没有封面的草稿。',
      card: {
        kind: 'confirm',
        icon: 'trash',
        ask: L('把這 3 件移到回收站？', '把这 3 件移到回收站？', 'Move these 3 to Trash?'),
        ids: ['d7', 'd9', 'd11'],
        effect: L(
          '30 天內可以恢復，之後自動刪除',
          '30 天内可以恢复，之后自动删除',
          'Restorable for 30 days, then deleted',
        ),
        main: L('移到回收站', '移到回收站', 'Move to Trash'),
        did: L('3 件已移到回收站', '3 件已移到回收站', '3 moved to Trash'),
        back: t('restore'),
      },
      next: [],
    },
    batch: {
      q: '京都旅行的都加上“旅行”标签',
      say: '“京都旅行”里有 5 件。',
      card: {
        kind: 'confirm',
        icon: 'tag',
        ask: L(
          '給這 5 件加上「旅行」標籤？',
          '给这 5 件加上“旅行”标签？',
          'Add the tag “旅行” to these 5?',
        ),
        ids: ['d4', 'w5', 'w6', 'd5', 'd10'],
        effect: L('只加標籤，其他內容不變', '只加标签，其他内容不变', 'Only adds the tag'),
        main: L('加上標籤', '加上标签', 'Add tag'),
        did: L('5 件已加上「旅行」標籤', '5 件已加上“旅行”标签', 'Tag added to 5'),
        back: t('undo'),
      },
      next: [],
    },
    draft: {
      q: '把阳台朝南那篇传到公众号草稿箱',
      say: '可以传，正文和资料都齐了。',
      card: {
        kind: 'confirm',
        icon: 'upload',
        ask: L('傳到公眾號草稿箱？', '传到公众号草稿箱？', 'Send to WeChat drafts?'),
        ids: ['w3'],
        effect: L(
          '正文和圖片會傳給公眾號，只存成草稿，不會發布\n要刪掉得到公眾號後台',
          '正文和图片会传给公众号，只存成草稿，不会发布\n要删掉得到公众号后台',
          'Text and images go to WeChat as a draft, not published\nDelete it in the WeChat console',
        ),
        main: L('傳到草稿箱', '传到草稿箱', 'Send to drafts'),
        did: L('已傳到公眾號草稿箱', '已传到公众号草稿箱', 'Sent to WeChat drafts'),
      },
      next: [],
    },
    image: {
      q: '给冬天阳台那篇做一张封面',
      say: '好，先看一下要花多少。',
      card: {
        kind: 'confirm',
        icon: 'image',
        ask: L('生成 1 張封面？', '生成 1 张封面？', 'Create 1 cover?'),
        ids: ['d7'],
        effect: L(
          '標題和正文開頭會送給 AI',
          '标题和正文开头会送给 AI',
          'The title and opening are sent to AI',
        ),
        cost: L('最多約 $0.04', '最多约 $0.04', 'Up to about $0.04'),
        main: L('生成封面', '生成封面', 'Create cover'),
        did: L('封面已生成並放到作品裡', '封面已生成并放到作品里', 'Cover created and added'),
        back: t('undo'),
      },
      next: [],
    },
    // ---------------- other kinds of answer ----------------
    web: {
      q: '冬天阳台种什么好活',
      say: '生菜、菠菜和小葱都合适，夜里不低于 5 °C 就能慢慢长[1]。\n\n你的阳台朝南，白天够暖，可以先种生菜。朝北的话，小葱更稳[2]。',
      card: {
        kind: 'sources',
        items: [
          { title: '冬季阳台蔬菜的温度和光照', site: 'garden.example', at: `${day('今天')} 20:06` },
          { title: '小葱四季盆栽', site: 'balcony.example', at: `${day('今天')} 20:06` },
        ],
      },
      next: [],
    },
    noweb: {
      q: '冬天阳台种什么好活',
      say: '现在用的模型不能上网查。可以换一个能上网的，或者把网页的文字贴给我。',
      card: null,
      next: [],
    },
    stats: {
      q: '这个月做了多少',
      say: '到今天为止，这个月发布了 11 件，又开了 14 件新的。',
      card: {
        kind: 'stats',
        rows: [
          [L('發布', '发布', 'Published'), 11],
          [L('新建', '新建', 'New'), 14],
          [L('還沒發', '还没发', 'Not published'), 12],
        ],
      },
      next: ['这周发了什么'],
    },
    assets: {
      q: '找几张番茄的照片',
      say: '素材库里找到 5 张。',
      card: {
        kind: 'assets',
        items: [
          ['tomato', '第一批红果'],
          ['board', '切开的番茄'],
          ['pot', '番茄苗'],
          ['jar', '番茄泡菜'],
          ['tomato', '挂在架上的番茄'],
        ],
      },
      next: [],
    },
    can: {
      q: '你能做什么',
      say: '查作品、写和改正文、补平台资料、找素材、设提醒，也能上网查资料。\n\n直接说想要的结果就行，几件事可以一起说。改过的都能撤销，影响大的我会先问你。',
      card: null,
      next: ['帮我写第一篇'],
    },
    first: {
      q: '帮我写第一篇',
      say: '好。这篇想写什么？一句话就够，比如“阳台种番茄的第一个月”。',
      card: null,
      next: [],
    },
    // ---------------- the same work every week ----------------
    sched: {
      q: '每周一整理上周发布的作品',
      say: '好，先看一下时间、会送出什么和费用。',
      card: { kind: 'job', st: 'ask', job: JOB },
      next: [],
    },
    schedfri: {
      q: '整理改到每周五下午五点',
      say: '好，确认后就改到每周五。',
      card: { kind: 'job', st: 'change', was: JOB, job: { ...JOB, days: [5], time: '17:00' } },
      next: [],
    },
    schedpause: {
      q: '先暂停每周的整理',
      say: '暂停了，想恢复随时说。',
      card: { kind: 'job', st: 'paused', job: JOB },
      next: [],
    },
    due: {
      say: '上周发布了 7 件，“阳台种菜”最多，有 4 件。7 件里 3 件是视频。\n\n作品集中在周一到周四，周五以后没有发布。“厨房实验”只发了 1 件。',
      cards: [
        {
          kind: 'groups',
          total: 7,
          show: 'published',
          rows: ['阳台种菜', '京都旅行', '厨房实验'].map((p) => ({
            name: p,
            n: of(WEEK, p).length,
            ids: of(WEEK, p),
          })),
        },
        { kind: 'job', st: 'ran', job: JOB },
      ],
      tech: ['查上周发布的作品', '整理成文字'],
      next: [],
    },
    duefail: {
      failed: L(
        '週一的整理沒做成，AI 暫時連不上',
        '周一的整理没做成，AI 暂时连不上',
        'Monday’s summary did not work. AI is not reachable right now',
      ),
      then: 'due',
      next: [],
    },
    missed: {
      failed: L(
        '週一 09:00 Mac 沒有開著，這次沒做',
        '周一 09:00 Mac 没有开着，这次没做',
        'Your Mac was off on Monday at 09:00, so this one was skipped',
      ),
      redo: L('現在做', '现在做', 'Do it now'),
      why: L('沒有執行 · Mac 沒有開著', '没有执行 · Mac 没有开着', 'Not run · Mac was off'),
      then: 'due',
      next: [],
    },
    // what the Bot says by itself: at most one a day, worked out on the Mac without any AI
    brief: {
      say: L(
        '「宇治的茶铺」和「菜刀怎么磨」資料都齊了，可以發布。',
        '“宇治的茶铺”和“菜刀怎么磨”资料都齐了，可以发布。',
        '“宇治的茶铺” and “菜刀怎么磨” have everything they need to be published.',
      ),
      card: { kind: 'works', ids: ['d5', 'd8'], show: 'status', publish: true },
      mute: true,
      next: [],
    },
  };
  /** One row of work done: what, its figures, and what opens when it is looked at. */
  const DID = {
    short: {
      name: L('正文改短了', '正文改短了', 'Text shortened'),
      was: L('正文', '正文', 'Text'),
      view: 'edit',
    },
    info: {
      name: L('抖音資料填好了', '抖音资料填好了', 'Douyin details filled in'),
      note: L(
        '標題、描述、3 個標籤；還缺封面',
        '标题、描述、3 个标签；还缺封面',
        'Title, description, 3 tags; cover missing',
      ),
      view: 'info',
      was: L('抖音資料', '抖音资料', 'Douyin details'),
    },
    remind: { was: L('明早的提醒', '明早的提醒', 'Reminder for tomorrow') },
  };
  // the changes themselves; the figures on the cards are counted from these
  const EDIT = {
    d7: [
      ['=', '冬天的阳台不一定要空着。'],
      [
        '-',
        '很多朋友都会觉得，一到冬天气温降下来以后，阳台上就什么也种不了了，其实这个想法并不完全正确，只要挑对了品种，还是有不少蔬菜可以慢慢长起来的。',
      ],
      ['+', '挑耐寒的种，照样有菜吃。'],
      ['=', '生菜、菠菜和小葱都行，'],
      ['-', '它们对温度的要求并不是特别高，所以相对来说是比较适合新手朋友们去尝试的。'],
      ['+', '新手也种得活。'],
    ],
    d2: [
      [
        '-',
        '最近有不少人来问我，说自己家里种的番茄叶子突然开始发黄了，不知道到底是怎么一回事，也不知道应该从什么地方开始检查。',
      ],
      ['+', '番茄叶子发黄，多半是水浇多了。'],
      ['=', '先看发黄的是哪一层叶子。'],
    ],
  };
  W.d7.filled = {
    title: '冬天阳台还能种这些',
    summary: '生菜、菠菜、小葱，夜里不低于 5 °C 就能长。',
    tags: ['阳台种菜', '冬天', '新手'],
    missing: ['cover'],
  };
  /** The rules on the Mac pick these from the works there are; the small line says why. */
  const hello = (k, q, why, say) => ({
    q,
    why,
    a: LANG === 'zh-Hans' ? ASK[k] : { ...ASK[k], q, say, next: [] },
  });
  const HELLO = [
    hello(
      'missing',
      L('番茄炒蛋那篇還缺什麼', ASK.missing.q, 'What is “番茄炒蛋的三个火候” missing?'),
      L(
        '待發布，還缺描述和封面',
        '待发布，还缺描述和封面',
        'Ready, but needs a description and a cover',
      ),
      L(
        '小紅書缺描述和封面，公眾號缺封面。',
        '',
        'Xiaohongshu needs a description and a cover. WeChat needs a cover.',
      ),
    ),
    hello(
      'week',
      L('這週發了什麼', ASK.week.q, 'What did I publish this week?'),
      L('7 件標為已發布', '7 件标为已发布', '7 marked published'),
      L('這週發布了 7 件，「阳台种菜」最多。', '', '7 this week, most of them in “阳台种菜”.'),
    ),
    hello(
      'oldest',
      L('哪個項目最久沒更新', ASK.oldest.q, 'Which project has waited longest?'),
      L('有個項目 57 天沒動過', '有个项目 57 天没动过', 'One has not changed for 57 days'),
      L(
        '「厨房小工具」最久沒更新，上次是 10 月 21 日。',
        '',
        '“厨房小工具”. It was last updated on Oct 21.',
      ),
    ),
  ];
  const FIRST = [
    hello(
      'first',
      L('幫我寫第一篇', ASK.first.q, 'Help me write my first post'),
      '',
      L('好。這篇想寫什麼？一句話就夠。', '', 'Sure. What is it about? One sentence is enough.'),
    ),
    hello(
      'can',
      L('你能做什麼', ASK.can.q, 'What can you do?'),
      '',
      L(
        '查作品、寫和改正文、補平台資料、找素材、設提醒，也能上網查資料。\n\n直接說想要的結果就行，幾件事可以一起說。改過的都能撤銷，影響大的我會先問你。',
        '',
        'Find works, write and edit, fill in platform details, find assets, set reminders and look things up online.\n\nJust say what you want, several things at once if you like. Every edit can be undone, and I ask before anything big.',
      ),
    ),
  ];
  return { Q, LANG, t, COVER, P, TYPE, STATUS, W, ASK, DID, EDIT, HELLO, FIRST, L, AND, day, JOB };
})();
