// QC-277: the words and the made-up memories both prototypes (mac, phone) draw from. Every new string is here in
// the three languages of the app; ?lang=zh-Hant or ?lang=en shows them in place, to check their length.
window.MX = (function () {
  const Q = new URLSearchParams(location.search);
  const LANG = ['zh-Hant', 'zh-Hans', 'en'].includes(Q.get('lang')) ? Q.get('lang') : 'zh-Hans';
  const at = { 'zh-Hant': 0, 'zh-Hans': 1, en: 2 }[LANG];
  const TEXT = {
    // writing
    use: ['參考我的記憶', '参考我的记忆', 'Use my memory'],
    n: ['{n} 條', '{n} 条', '{n} items'],
    notNow: ['這次不用', '这次不用', 'Not this time'],
    view: ['看看是哪幾條', '看看是哪几条', 'Show them'],
    manage: ['管理記憶', '管理记忆', 'Manage memory'],
    sendsWith: [
      '會把標題、上面這段話和這些記憶送到 Claude',
      '会把标题、上面这段话和这些记忆发送到 Claude',
      'Sends the title, the note above and these memories to Claude',
    ],
    omitted: [
      '另有 {n} 條因數量限制沒有附上',
      '另有 {n} 条因数量限制没有附上',
      '{n} more left out because of the limit',
    ],
    cantRead: [
      '暫時讀不到記憶，這次不參考，其他照常',
      '暂时读不到记忆，这次不参考，其他照常',
      'Memory cannot be read right now; everything else works',
    ],
    changed: [
      '記憶或內容剛剛更新了，請重新送出。',
      '记忆或内容刚刚更新了，请重新发送。',
      'Your memory or content just changed. Please send again.',
    ],
    redraft: ['重新起草', '重新起草', 'Draft again'],
    // not kept
    longTitle: [
      '標題 {a} 字，超過你設定的 {m} 字',
      '标题 {a} 字，超过你设定的 {m} 字',
      'Title is {a} characters; you asked for at most {m}',
    ],
    cut: ['縮到 {m} 字', '缩到 {m} 字', 'Shorten to {m}'],
    bang: [
      '正文有 1 處感嘆號，你設定過不用',
      '正文有 1 处感叹号，你设定过不用',
      'The text has 1 exclamation mark; you asked for none',
    ],
    fixIt: ['改掉', '改掉', 'Fix'],
    hide: ['不再提示這一處', '不再提示这一处', 'Dismiss'],
    // sources
    used: ['用了 {n} 條記憶', '用了 {n} 条记忆', 'Used {n} memories'],
    also: ['另附 {n} 條供參考', '另附 {n} 条供参考', '{n} more attached'],
    only: ['附上 {n} 條記憶供參考', '附上 {n} 条记忆供参考', '{n} memories attached'],
    usedH: ['用了', '用了', 'Used'],
    alsoH: ['另附，供參考', '另附，供参考', 'Also attached'],
    noRead: [
      '這次沒能讀取記憶，回答沒有參考',
      '这次没能读取记忆，回答没有参考',
      'Memory could not be read; this answer did not use it',
    ],
    // scope
    personal: ['個人', '个人', 'Personal'],
    personalWhere: [
      '個人 · 所有作品都會參考',
      '个人 · 所有作品都会参考',
      'Personal · for all works',
    ],
    // the moment of remembering
    askTitle: ['要記住這條嗎？', '要记住这条吗？', 'Remember this?'],
    remember: ['記住', '记住', 'Remember'],
    skip: ['取消本次', '取消本次', 'Not now'],
    edit: ['更改', '更改', 'Edit'],
    saved: ['已記住', '已记住', 'Remembered'],
    expires: ['10 分鐘內有效', '10 分钟内有效', 'Valid for 10 minutes'],
    // settings
    auto: ['會自動檢查：{r}', '会自动检查：{r}', 'Checked automatically: {r}'],
    maxTitle: ['標題最多 {m} 字', '标题最多 {m} 字', 'title up to {m} characters'],
    noBang: ['不用感嘆號', '不用感叹号', 'no exclamation marks'],
    byAi: ['由 AI 參考', '由 AI 参考', 'AI takes it into account'],
    newerWins: [
      '沒有採用：以較新的「{o}」為準',
      '没有采用：以较新的“{o}”为准',
      'Not applied: “{o}” is newer',
    ],
    projectWins: [
      '「阳台种菜」裡的作品改用「{o}」',
      '“阳台种菜”里的作品改用“{o}”',
      'Works in 阳台种菜 use “{o}” instead',
    ],
    correct: ['更正', '更正', 'Correct'],
    disable: ['停用', '停用', 'Turn off'],
    enable: ['啟用', '启用', 'Turn on'],
    forget: ['忘記', '忘记', 'Forget'],
    save: ['儲存', '保存', 'Save'],
    cancel: ['取消', '取消', 'Cancel'],
    correctHint: [
      '儲存後，舊內容和它的來源原文會刪除。',
      '保存后，旧内容和它的来源原文会删除。',
      'Saving deletes the old wording and the message it came from.',
    ],
    offNow: [
      '已停用 · 啟用前不會再參考',
      '已停用 · 启用前不会再参考',
      'Off · not used until you turn it on',
    ],
    source: ['來源', '来源', 'Source'],
    sourceMeta: [
      '使用者指定 · 創作 Bot · 今天 09:20 · 版本 1',
      '用户指定 · 创作 Bot · 今天 09:20 · 版本 1',
      'You said so · Creator Bot · today 09:20 · version 1',
    ],
    delSource: ['刪除來源', '删除来源', 'Delete source'],
    forgetTitle: ['忘記這條記憶？', '忘记这条记忆？', 'Forget this memory?'],
    forget1: [
      '這條記憶和它的來源原文會刪除，不能恢復。',
      '这条记忆和它的来源原文会删除，不能恢复。',
      'The memory and the message it came from are deleted for good.',
    ],
    forget2: [
      '用過它的對話還看得到，但之後不會再發給 AI。',
      '用过它的对话还看得到，但之后不会再发给 AI。',
      'Conversations that used it stay on screen, but are no longer sent to the AI.',
    ],
    forget3: [
      '作品、平台內容和其他記憶都不變。',
      '作品、平台内容和其他记忆都不变。',
      'Works, platform versions and other memories do not change.',
    ],
    none: ['還沒有記憶', '还没有记忆', 'Nothing remembered yet'],
    noneHint: [
      '在創作 Bot 說「以後標題不超過 18 字」，或在這裡新增。',
      '在创作 Bot 说“以后标题不超过 18 字”，或在这里添加。',
      'Tell the Creator Bot “keep titles under 18 characters”, or add one here.',
    ],
    loadFail: [
      '暫時讀不到記憶。寫作和對話照常，只是先不參考。',
      '暂时读不到记忆。写作和对话照常，只是先不参考。',
      'Memory cannot be read right now. Writing and chat still work without it.',
    ],
    retry: ['重試', '重试', 'Retry'],
    offline: [
      '連不上 Mac，記憶先不能看，也不能改。',
      '连不上 Mac，记忆暂时不能看，也不能改。',
      'The Mac is out of reach; memory cannot be viewed or changed.',
    ],
    // models
    untested: ['尚未驗證記憶效果', '尚未验证记忆效果', 'Memory not verified yet'],
    // undo of forget is not offered: it says so before, and only says it is done after
    forgotten: ['已忘記這條記憶', '已忘记这条记忆', 'Forgotten'],
  };
  const t = (key, vars = {}) =>
    TEXT[key][at].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
  const len = (s) => [...s].length;
  const DRAFT = [
    '三月中旬，我在朝南的阳台上种下第一批番茄。第七天出芽的时候，窗台上像冒出一排小绿点。',
    '选的是矮生小番茄，植株不高，六平米的阳台也放得下。育苗盒搁在窗边，每天喷一次水，第二十天移进大盆。',
    '五月第一次开花，我用棉签给每朵花授粉。六月底，第一批果子转红了，那天早上我在阳台站了很久。',
    '浇水放在早上七点前，盛夏时傍晚再补一次。搭架要趁早，等植株倒了再搭，根会松。',
    '如果你也是第一次种，先只种两棵。看着它从一粒种子长到能摘，比一次种满整个阳台更踏实。',
  ];
  /** scope: personal, or the project's name; rule: what the program checks itself; off: 停用 */
  const memories = () => [
    { id: 'bang', text: '不要用感叹号', scope: 'personal', rule: { key: 'noBang' } },
    { id: 'tone', text: '语气平实，像和朋友聊天', scope: 'personal' },
    { id: 'place', text: '阳台朝南，六平米', scope: '阳台种菜' },
  ];
  const TITLE18 = () => ({
    id: 'title',
    text: '标题不超过 18 字',
    scope: 'personal',
    rule: { key: 'maxTitle', m: 18 },
  });
  return {
    Q,
    LANG,
    TEXT,
    t,
    len,
    DRAFT,
    memories,
    TITLE18,
    WORK: '阳台种番茄',
    LONG: '六平米朝南阳台种番茄，一百天收到第一批红果',
    SHORT: '六平米阳台，一百天种出红番茄',
    /** The personal one of two title rules, and the project's: the narrower one counts there. */
    CLASH: [
      { id: 't24', text: '标题不超过 24 字', scope: '阳台种菜', rule: { key: 'maxTitle', m: 24 } },
      { ...TITLE18(), note: { key: 'projectWins', o: '标题不超过 24 字' } },
      {
        id: 't20',
        text: '标题控制在 20 字以内',
        scope: 'personal',
        rule: { key: 'maxTitle', m: 20 },
        note: { key: 'newerWins', o: '标题不超过 18 字' },
      },
    ],
  };
})();
