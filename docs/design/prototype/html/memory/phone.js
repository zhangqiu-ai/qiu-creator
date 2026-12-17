// QC-277 on iPhone: the same memory words and rules as the Mac (data.js), at touch size, drawn after the app's own
// components (CreateParts, AiFillParts, BotToolCards, ChatMemoryControls, MemorySettings). Nothing is sent anywhere.
const { Q, t, len, DRAFT, memories, TITLE18, ATTACHED, CLASH, WORK, LONG, SHORT } = window.MX;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (name, size = 18) =>
  (window.QC_ICONS.icons[name] ?? '').replace(
    /width="\d+" height="\d+"/,
    `width="${size}" height="${size}"`,
  );
const GROUPS = [
  [
    '主流程',
    [
      ['bot', '說「以後…」'],
      ['saved', '已記住'],
      ['start', '起草'],
      ['drafted', '起草好了'],
      ['titled', '標題沒守住'],
      ['fixed', '縮好了'],
      ['settings', '到設定'],
      ['forget', '忘記'],
      ['forgotten', '忘了'],
    ],
  ],
  [
    '寫作',
    [
      ['list', '看是哪幾條'],
      ['off', '這次不用'],
      ['docsheet', '改寫'],
      ['titlemenu', '標題選單'],
      ['bang', '正文沒守住'],
      ['plan', '補齊'],
      ['filled', '欄位沒守住'],
      ['over', '也超過平台上限'],
    ],
  ],
  [
    '對話',
    [
      ['sources', '來源收合'],
      ['opened', '來源展開'],
      ['many', '超過數量'],
      ['manyall', '超過數量：全部'],
      ['chat', '作品對話'],
      ['models', '模型選單'],
      ['noread', '讀不到記憶'],
      ['changed', '要重新送出'],
    ],
  ],
  [
    '狀況',
    [
      ['none', '沒有記憶：起草'],
      ['noneset', '沒有記憶：設定'],
      ['alloff', '全部停用'],
      ['clash', '兩條衝突'],
      ['source', '管理一條'],
      ['correct', '更正'],
      ['startnoread', '讀不到：起草'],
      ['startchanged', '剛更新：起草'],
      ['setfail', '讀不到：設定'],
      ['offline', '連不上 Mac'],
    ],
  ],
];
const ALL = GROUPS.flatMap((g) => g[1].map((x) => x[0]));
const S = {
  show: ALL.includes(Q.get('show')) ? Q.get('show') : 'bot',
  theme: Q.get('theme') === 'dark' ? 'dark' : 'light',
};
let M, USE, OPEN, EDIT, HIDE, TIMER;
let TITLE = WORK;
let ALL58 = false;
function reset() {
  clearTimeout(TIMER);
  M = [TITLE18(), ...memories()];
  if (['none', 'noneset'].includes(S.show)) M = [];
  if (['bot', 'forgotten'].includes(S.show)) M = memories();
  if (S.show === 'alloff') M.forEach((m) => (m.off = true));
  if (S.show === 'clash') M = [...CLASH, ...memories()];
  fresh();
}
/** What each screen opens with; the memories stay as they are. */
function fresh() {
  USE = S.show !== 'off';
  OPEN =
    {
      list: 'list',
      opened: 'src',
      many: 'src',
      manyall: 'src',
      source: 'title',
      correct: 'title',
      titlemenu: 'menu:title',
    }[S.show] ?? null;
  EDIT = S.show === 'correct' ? 'title' : null;
  HIDE = false;
  ALL58 = S.show === 'manyall';
  TITLE = { titled: LONG, fixed: SHORT, start: WORK }[S.show] ?? TITLE;
}
const active = () => M.filter((m) => !m.off);
const limit = () => {
  const r = active().find((m) => m.rule?.key === 'maxTitle');
  return r ? r.rule.m : null;
};
const where = (m) => (m.scope === 'personal' ? t('personal') : m.scope);
const what = (m) => (m.rule ? t('auto', { r: t(m.rule.key, m.rule) }) : t('byAi'));
const lines = (list) =>
  list.map((m) => `<li>${esc(m.text)}<small>${esc(where(m))}</small></li>`).join('');

// ---------------- pieces ----------------
const useRow = () => {
  if (!active().length) return '';
  const n = USE
    ? `<button class="mp-n num" data-act="open" data-id="list" aria-expanded="${OPEN === 'list'}" aria-label="${t('n', { n: active().length })}, ${t('view')}">${t('n', { n: active().length })}${icon(OPEN === 'list' ? 'chevronUp' : 'chevronDown', 14)}</button>`
    : `<span class="mp-n">${t('notNow')}</span>`;
  const list =
    OPEN === 'list' && USE
      ? `<ul class="mp-list">${lines(active())}<li><button class="mp-link" data-act="go" data-v="settings">${t('manage')}</button></li></ul>`
      : '';
  return `<div class="mp-use"><button role="checkbox" aria-checked="${USE}" data-act="use"><i class="mp-box">${icon('check', 15)}</i>${t('use')}</button>${n}</div>${list}`;
};
/** One AI button; the arrow behind it (only while a memory applies) opens what else there is, the choice last. */
const aiBtn = (label, { link = false, next = '', id = 'title', more = [] } = {}) => {
  const main = `<button class="mp-ai ${link ? 'mp-ai--link' : ''}" data-act="run" data-v="${next}">${icon('spark', 15)}<span>${label}</span></button>`;
  const open = OPEN === `menu:${id}`;
  const pop = open
    ? `<div class="mp-menu" role="menu">${more.map((x) => `<button class="mp-row" role="menuitem" data-act="run" data-v="${next}">${x}</button>`).join('')}<button class="mp-row" role="menuitemcheckbox" aria-checked="${USE}" data-act="use">${t('use')}<small class="num">${USE ? t('n', { n: active().length }) : t('notNow')}</small>${USE ? icon('check', 16) : ''}</button></div>`
    : '';
  return active().length
    ? `<span class="mp-split">${main}<button class="mp-ai2" data-act="open" data-id="menu:${id}" aria-label="更多选项" aria-haspopup="menu" aria-expanded="${open}">${icon('chevronDown', 15)}</button></span>${pop}`
    : main;
};
const unmet = (words, fix, next) =>
  HIDE
    ? ''
    : `<div class="mp-unmet" role="status">${icon('alertCircle', 16)}<span class="num">${words}</span><button data-act="run" data-v="${next}" class="num">${fix}</button><button class="x" data-act="hide" aria-label="${t('hide')}">${icon('close', 14)}</button></div>`;
const undo = `<button class="mp-undo" data-act="undo">${icon('undo', 14)}撤销</button>`;
const top_ = (stage) =>
  `<header class="mp-top"><div class="mp-nav"><button class="round glass" aria-label="返回">${icon('chevronLeft', 22)}</button><b>作品编辑</b></div><div class="mp-bar"><div class="mp-seg">${['创作', '适配', '发布'].map((x) => `<button aria-pressed="${x === stage}">${x}</button>`).join('')}</div><button class="mp-tool" data-act="go" data-v="chat">${icon('spark', 14)}AI 助手</button><button class="mp-tool" aria-label="历史">${icon('history', 16)}</button><button class="mp-tool" aria-label="更多">${icon('more', 16)}</button></div></header>`;
const foot = (n) =>
  `<footer class="mp-foot"><div class="mp-seg"><button aria-pressed="true">视觉</button><button aria-pressed="false">源码</button></div><span class="num">${n} 字 · 已同步</span><i style="width:96px"></i></footer>`;
const chips = `<div class="mp-chips"><span class="mp-chip">${icon('doc', 12)}长文</span><span class="mp-chip">创作中</span></div>`;

// ---------------- writing ----------------
function start(note = '') {
  return `<div class="mp">${top_('创作')}<main class="mp-body">${chips}<h1 class="mp-title">${WORK}</h1><section class="mp-brief"><small>想写什么？</small><textarea aria-label="想写什么？" placeholder="从播种写到第一批红果，写给第一次种的人"></textarea><div class="mp-len num"><button aria-pressed="false">短</button><button aria-pressed="true">中</button><button aria-pressed="false">长</button><span>约 800 字 · 最多 US$1.30</span></div>${note || useRow()}<button class="mp-ai" data-act="run" data-v="drafted">${icon('spark', 15)}<span>${S.show === 'startchanged' ? t('redraft') : '用 AI 起草'}</span></button></section></main>${foot(0)}</div>`;
}
const TITLES = ['优化标题', '缩短一点', '换一种写法'];
function article({ title = TITLE, line = '', bang = false, wrote = TITLE !== WORK } = {}) {
  const body = bang ? [DRAFT[0].replace(/。$/, '！'), ...DRAFT.slice(1)] : DRAFT;
  const n = DRAFT.reduce((sum, p) => sum + len(p.replace(/[，。、！？；：]/g, '')), 0);
  const next = limit() ? 'titled' : 'fixed';
  return `<div class="mp">${top_('创作')}<main class="mp-body">${chips}<h1 class="mp-title">${title}</h1><div><div class="mp-fieldbar">${aiBtn('优化标题', { link: true, next, more: TITLES })}${wrote ? undo : ''}</div>${line}</div><div><div class="mp-note">${icon('checkCircle', 16)}<span class="num">AI 起草了 ${n} 字 · 发布前请核对事实</span><button data-act="go" data-v="start">撤销</button></div>${bang ? unmet(t('bang'), t('fixIt'), 'drafted') : ''}</div>${body.map((p) => `<p class="mp-p">${p}</p>`).join('')}</main>${foot(n)}<button class="round glass" style="position:absolute;right:16px;bottom:88px;color:var(--ai);z-index:9" data-act="go" data-v="docsheet" aria-label="AI">${icon('spark', 20)}</button></div>`;
}
const longTitle = () =>
  limit() && len(LONG) > limit()
    ? unmet(t('longTitle', { a: len(LONG), m: limit() }), t('cut', { m: limit() }), 'fixed')
    : '';
function panel(title, inner, back) {
  return `<button class="mp-scrim" data-act="go" data-v="${back}" aria-label="关闭"></button><section class="mp-panel" role="dialog" aria-label="${title}"><h2>${title}</h2>${inner}</section>`;
}
const rowBtn = (i, label, act = 'go', v = 'drafted') =>
  `<button class="mp-row" data-act="${act}" data-v="${v}">${icon(i)}${label}</button>`;
function adapt(line, over) {
  const max = over ? 20 : 30;
  const title = `<div class="mp-fieldbar">${aiBtn(over ? t('cut', { m: limit() }) : '优化标题', { next: 'filled', more: over ? [] : TITLES })}${undo}</div>${line}`;
  return `<div class="mp">${top_('适配')}<main class="mp-body" style="padding-inline:16px"><div class="mp-choice" style="padding:0"><div>${['小红书', '公众号', '抖音', '视频号'].map((p) => `<span class="${p === (over ? '小红书' : '抖音') ? 'is-on' : ''}">${p}</span>`).join('')}</div></div><section class="mp-brief"><div class="mp-len"><small>平台标题</small><span class="mp-count num ${over ? 'is-over' : ''}">${len(LONG)} / ${max}</span></div><p style="font-size:16px;line-height:24px">${LONG}</p><div>${title}</div></section><section class="mp-brief"><div class="mp-len"><small>描述</small><span class="num">0 / 1000</span></div><p style="font-size:16px;color:var(--ink3)">介绍这支作品</p><div class="mp-fieldbar">${aiBtn('AI 填充', { id: 'desc' })}</div></section></main><button class="pill glass" style="position:absolute;right:16px;bottom:44px;color:var(--ai)" data-act="go" data-v="plan">${icon('spark', 16)}AI 补齐 2 项</button></div>`;
}
const planRow = (name, say, on) =>
  `<div class="mp-row"><i class="mp-box" style="${on ? 'border-color:var(--ink);background:var(--ink);color:var(--surface)' : 'opacity:.35'}">${icon('check', 15)}</i>${name}<small>${say}</small></div>`;

// ---------------- talking ----------------
const said = `<div class="mp-it"><ol><li>阳台番茄，一百天见红果</li><li>六平米种出一盆小番茄</li><li>第一次种番茄就收成了</li></ol></div>`;
const srcRow = (n) =>
  `<button class="mp-src num" data-act="open" data-id="src">${n}${icon('chevronRight', 13)}</button>`;
const many = () => S.show.startsWith('many');
const usedLine = () => `${t('used', { n: 2 })} · ${t('also', { n: many() ? ATTACHED.length : 1 })}`;
function chat(inner, { text = '', note = '', title = 'Bot', back = '' } = {}) {
  const bot = title === 'Bot';
  return `<div class="mp mp--chat"><header class="mp-head"><button class="round glass" aria-label="${bot ? '电脑' : '关闭'}" ${back ? `data-act="go" data-v="${back}"` : ''}>${icon(bot ? 'sidebar' : 'close')}</button><span class="pill glass">${bot ? '<i class="mp-face"><i></i><i></i></i>' : ''}${title}</span><button class="round glass" aria-label="设置" data-act="go" data-v="settings">${icon('sliders')}</button></header><main class="mp-body">${inner}</main><div class="mp-compose">${note ? `<p role="status">${note}</p>` : ''}<div class="glass ${text ? 'has-text' : ''}">${icon('plus', 20)}<span>${text || (bot ? '想交办什么？' : '继续交代这篇作品…')}</span><button class="mp-send" aria-label="发送" ${text ? 'data-act="go" data-v="sources"' : ''}>${icon('send', 16)}</button></div></div>${bot ? `<nav class="mp-tabs"><span>${icon('library', 22)}</span><span class="is-on">${icon('robot', 22)}</span><button data-act="go" data-v="start" aria-label="作品">${icon('doc', 22)}</button><span>${icon('grid', 22)}</span></nav>` : ''}</div>`;
}
const asked = (say) => `<div class="mp-me">${say}</div>`;
const answered = (line) =>
  asked('帮我想三个阳台番茄的标题') + `<div class="mp-turn">${said}${line}</div>`;
function sheet(title, body, back, left = '') {
  return `<button class="mp-scrim" data-act="go" data-v="${back}" aria-label="完成"></button><section class="mp-sheet" role="dialog" aria-label="${title}"><div class="mp-sheet__top"><div><button>${left}</button><b>${title}</b><button data-act="go" data-v="${back}">完成</button></div></div><div class="mp-sheet__body">${body}</div></section>`;
}
const group = (title, body, after = '') =>
  `<section>${title ? `<h2 class="grp__t">${title}</h2>` : ''}<div class="card">${body}</div>${after ? `<p class="grp__f num">${after}</p>` : ''}</section>`;
const plainRow = (m) =>
  `<div class="mp-row mp-row--2">${esc(m.text)}<small>${esc(where(m))}</small></div>`;
function sourcesSheet() {
  const [a, b, c] = [TITLE18(), memories()[1], memories()[0]];
  return sheet(
    '回答来源',
    group(t('usedH'), plainRow(a) + plainRow(b)) +
      (many()
        ? group(
            '',
            `<button class="mp-row num" data-act="all" aria-expanded="${ALL58}">${t('alsoH')}<small>${t('n', { n: ATTACHED.length })}</small>${icon(ALL58 ? 'chevronUp' : 'chevronDown', 14)}</button>${ALL58 ? ATTACHED.map(plainRow).join('') : ''}`,
            t('omitted', { n: 5 }),
          )
        : group(t('alsoH'), plainRow(c))) +
      group(
        '',
        `<button class="mp-row" data-act="go" data-v="settings">${t('manage')}${icon('chevronRight', 14)}</button>`,
      ),
    S.show,
  );
}
const askCard = () =>
  `<section class="mp-card" aria-label="${t('askTitle')}"><div class="mp-card__h">${icon('spark')}${t('askTitle')}</div><p>标题不超过 18 字</p><span class="mp-quiet num">${t('personalWhere')}<br>${t('auto', { r: t('maxTitle', { m: 18 }) })}</span><button class="mp-big" data-act="go" data-v="saved">${t('remember')}</button><div class="mp-pair"><button data-act="go" data-v="skipped" style="color:var(--ink2)">${t('skip')}</button><button data-act="go" data-v="change">${t('edit')}</button></div></section>`;
const savedCard = () =>
  `<section class="mp-card" role="status"><div class="mp-card__h" style="color:var(--ok)">${icon('checkCircle')}${t('saved')}</div><p>标题不超过 18 字</p><span class="mp-quiet num">${t('personalWhere')}<br>${t('auto', { r: t('maxTitle', { m: 18 }) })}</span><div class="mp-pair"><button data-act="go" data-v="correct">${t('correct')}</button><button data-act="go" data-v="forget" style="color:var(--bad)">${t('forget')}</button></div></section>`;

// ---------------- settings ----------------
function memRow(m) {
  const open = OPEN === m.id;
  const acts = !open
    ? ''
    : EDIT === m.id
      ? `<div class="mp-edit"><textarea aria-label="${t('correct')}">${esc(m.text)}</textarea><p class="mp-quiet">${t('correctHint')}</p><div class="mp-pair"><button data-act="edit" data-id="${m.id}" style="color:var(--ink2)">${t('cancel')}</button><button data-act="save" data-id="${m.id}" style="color:var(--accent)">${t('save')}</button></div></div>`
      : `<div class="mp-acts"><p class="mp-origin num">${t('sourceMeta')}<br>以后${esc(m.text)}</p><button class="mp-row bad" data-act="na">${t('delSource')}</button><button class="mp-row" data-act="edit" data-id="${m.id}">${t('correct')}</button><button class="mp-row" data-act="off" data-id="${m.id}">${t(m.off ? 'enable' : 'disable')}</button><button class="mp-row bad" data-act="ask" data-id="${m.id}">${t('forget')}</button></div>`;
  return `<div class="mp-memwrap"><button class="mp-mem ${m.off ? 'is-off' : ''}" aria-expanded="${open}" data-act="open" data-id="${m.id}"><b>${esc(m.text)}</b>${icon(open ? 'chevronUp' : 'chevronDown', 16)}<small class="num">${esc(where(m))} · ${m.off ? t('offNow') : what(m)}</small>${m.note && !m.off ? `<small class="num is-note">${t(m.note.key, m.note)}</small>` : ''}</button>${acts}</div>`;
}
let ASK = 'title';
function settings({ fail = '', ask = false } = {}) {
  const pick = (title, list) =>
    `<div class="mp-choice"><small>${title}</small><div>${list.map((x, i) => `<span class="${i ? '' : 'is-on'}">${x}</span>`).join('')}</div></div>`;
  const list = M.length
    ? group('', M.map(memRow).join(''))
    : group('', `<div class="mp-empty"><b>${t('none')}</b>${t('noneHint')}</div>`);
  const body = fail
    ? group(
        '',
        `<div class="mp-empty" role="status">${fail}<br>${S.show === 'setfail' ? `<button class="mp-link" data-act="go" data-v="settings">${t('retry')}</button>` : ''}</div>`,
      )
    : group(
        '',
        pick('管理', ['已保存', '整理差异', '设置']) +
          pick('范围', ['全部', '个人', '项目', '作品', '会话']),
        '待处理 0 条 · 后台整理已开启',
      ) +
      group('', `<button class="mp-row" data-act="na">${icon('plus')}添加个人记忆</button>`) +
      list;
  const m = M.find((x) => x.id === ASK) ?? M[0];
  const alert =
    ask && m
      ? `<button class="mp-scrim" style="z-index:32" data-act="go" data-v="settings" aria-label="${t('cancel')}"></button><section class="mp-alert" role="alertdialog" aria-label="${t('forgetTitle')}"><h2>${t('forgetTitle')}</h2><p style="color:var(--ink)">${esc(m.text)}</p><p>${t('forget1')}</p><p>${t('forget2')}</p><p>${t('forget3')}</p><div><button data-act="go" data-v="settings">${t('cancel')}</button><button class="bad" data-act="gone" data-id="${m.id}">${t('forget')}</button></div></section>`
      : '';
  return (
    chat(asked('帮我想三个阳台番茄的标题')) +
    sheet('记忆', body, 'sources', fail ? '' : '更新') +
    alert
  );
}

// ---------------- screens ----------------
const bar = (key) => `<p class="mp-quiet">${t(key)}</p>`;
const DRAW = {
  bot: () => chat(asked('以后标题不超过 18 字') + askCard()),
  saved: () => chat(asked('以后标题不超过 18 字') + savedCard()),
  start: () => start(),
  list: () => start(),
  off: () => start(),
  none: () => start(),
  startnoread: () => start(bar('cantRead')),
  startchanged: () =>
    start(
      `${useRow()}<p class="mp-quiet" role="status" style="color:var(--ink)">${t('changed')}</p>`,
    ),
  drafted: () => article(),
  titled: () => article({ title: LONG, wrote: true, line: longTitle() }),
  fixed: () => article({ title: SHORT, wrote: true }),
  bang: () => article({ bang: true }),
  titlemenu: () => article(),
  skipped: () =>
    chat(asked('以后标题不超过 18 字') + '<div class="mp-it">好，这次没有记住。</div>'),
  change: () => chat(asked('以后标题不超过 18 字'), { text: '以后标题不超过 18 字' }),
  docsheet: () =>
    article() +
    panel(
      'AI',
      `<div class="mp-group">${[
        ['lines', '接着往下写'],
        ['spark', '润色'],
        ['shortenText', '缩短'],
        ['expandText', '补细节'],
        ['tone', '换个语气…'],
        ['image', '配一张图…'],
        ['grid', '填各平台的标题和描述…'],
      ]
        .map(([i, l]) => rowBtn(i, l))
        .join(
          '',
        )}</div>${active().length ? `<div class="mp-group">${useRow()}</div>` : ''}<p class="mp-quiet num">整篇 · 192 字</p>`,
      'drafted',
    ),
  filled: () => adapt(longTitle(), false),
  over: () => adapt('', true),
  plan: () =>
    adapt('', false) +
    panel(
      'AI 补齐',
      `<div class="mp-group">${planRow('标题', '已填，不动', false)}${planRow('描述', '写一段，1,000 字内', true)}${planRow('标签', '挑 3 到 5 个', true)}${planRow('封面', '没有图片可挑', false)}</div>${active().length ? `<div class="mp-group">${useRow()}</div>` : ''}<p class="mp-quiet num">参考：标题、正文 192 字、项目名称，发送到 Claude<br>预估最多 US$0.35</p><button class="mp-go num" data-act="go" data-v="filled">开始填 2 项</button>`,
      'filled',
    ),
  sources: () => chat(answered(srcRow(usedLine()))) + (OPEN === 'src' ? sourcesSheet() : ''),
  opened: () => DRAW.sources(),
  many: () => DRAW.sources(),
  manyall: () => DRAW.sources(),
  noread: () => chat(answered(`<p class="mp-src">${t('noRead')}</p>`)),
  changed: () =>
    chat(answered(srcRow(usedLine())), { text: '再给我三个更短的', note: t('changed') }),
  chat: () =>
    chat(
      asked('这篇的开头写得怎么样？') +
        `<div class="mp-turn"><div class="mp-it">开头有画面，“一排小绿点”很具体。可以再早一句说清是第一次种。</div>${srcRow(t('only', { n: active().length }))}</div>`,
      { title: 'AI 助手', back: 'drafted' },
    ),
  models: () =>
    chat(answered(srcRow(usedLine()))) +
    panel(
      '模型',
      `<div class="mp-group">${[
        ['claude-opus-5-5', true, true],
        ['claude-haiku-5-5', false, false],
        ['gemini-3.8-flash', true, false],
      ]
        .map(
          ([n, ok, on]) =>
            `<button class="mp-row" data-act="go" data-v="sources"><span class="mp-row--2" style="display:flex;padding:7px 0;flex:1">${n}${ok ? '' : `<small>${t('untested')}</small>`}</span>${on ? icon('check') : ''}</button>`,
        )
        .join('')}</div>`,
      'sources',
    ),
  settings: () => settings(),
  noneset: () => settings(),
  alloff: () => settings(),
  clash: () => settings(),
  source: () => settings(),
  correct: () => settings(),
  forgotten: () => settings(),
  forget: () => settings({ ask: true }),
  setfail: () => settings({ fail: t('loadFail') }),
  offline: () => settings({ fail: t('offline') }),
};
function draw() {
  document.documentElement.dataset.theme = S.theme;
  document.body.classList.toggle('clean', Q.get('clean') === '1');
  $('#screen').innerHTML = DRAW[S.show]();
  const seg = (key, list) =>
    list
      .map(
        ([v, l]) =>
          `<button data-set="${key}" data-v="${v}" aria-pressed="${S[key] === v}">${l}</button>`,
      )
      .join('');
  $('#ctl').innerHTML =
    GROUPS.map(([l, list]) => `<div class="grp"><span>${l}</span>${seg('show', list)}</div>`).join(
      '',
    ) +
    `<div class="grp"><span>外觀</span>${seg('theme', [
      ['light', '淺色'],
      ['dark', '深色'],
    ])}</div>`;
}
function go(show) {
  clearTimeout(TIMER);
  S.show = show;
  if (show === 'saved') M = [TITLE18(), ...memories()];
  fresh();
  if (show === 'correct' && !M.some((m) => m.id === 'title')) M = [TITLE18(), ...M];
  draw();
}
document.addEventListener('click', (e) => {
  const set = e.target.closest('[data-set]');
  if (set) {
    S[set.dataset.set] = set.dataset.v;
    if (set.dataset.set === 'show') reset();
    return draw();
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id, v } = el.dataset;
  const m = M.find((x) => x.id === id);
  if (act === 'go' && v === S.show && OPEN === 'src') {
    OPEN = null;
    return draw();
  }
  if (act === 'go') return go(v);
  if (act === 'run') {
    if (!v) return;
    el.disabled = true;
    (el.querySelector('span') ?? el).textContent = '生成中…';
    // a send without the memories is not held to them
    const used = USE;
    TIMER = setTimeout(() => {
      go(v);
      HIDE = !used;
      if (HIDE) draw();
    }, 1000);
    return;
  }
  if (act === 'all') ALL58 = !ALL58;
  if (act === 'use') USE = !USE;
  if (act === 'undo') {
    TITLE = WORK;
    return go('drafted');
  }
  if (act === 'hide') HIDE = true;
  if (act === 'open') {
    OPEN = OPEN === id ? null : id;
    EDIT = null;
  }
  if (act === 'edit') EDIT = EDIT ? null : id;
  if (act === 'off') m.off = !m.off;
  if (act === 'save') {
    const text = el.closest('.mp-edit').querySelector('textarea').value.trim();
    const n = /(\d+)\s*字/.exec(text)?.[1];
    m.text = text;
    m.rule = /标题|標題/.test(text) && n ? { key: 'maxTitle', m: Number(n) } : undefined;
    EDIT = null;
  }
  if (act === 'ask') {
    ASK = id;
    return go('forget');
  }
  if (act === 'gone') {
    M = M.filter((x) => x.id !== id);
    return go('settings');
  }
  draw();
});
reset();
draw();
