// QC-268: AI in 創作, 適配 and 發布. One set of fields, one way to fill them (a button beside each, 補齊 for all of
// them), used by all three stages. The window around it is the app's own DOM (app-snapshots/); this file draws the
// platform tabs, the form, the checklist and the AI panel. An article's 創作 is in mac-doc.js. Nothing is sent anywhere.
const { Q, toast } = window.QCP;
const { len, NAME, LIMIT, RATIO, PICTURES, fieldName, fieldsOf, WORKS, GEN, STILL, ANALYSIS } =
  window.AX;
const SNAP = window.QC_SNAP;
const ICON = window.QC_ICONS.icons;
const PI = window.QC_ICONS.platforms;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (name, size = 14) =>
  (ICON[name] ?? '').replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
const pi = (p, size = 14) =>
  PI[p]
    .replace(/width:16px;height:16px/, `width:${size}px;height:${size}px`)
    .replace(/width="16" height="16"/, `width="${size}" height="${size}"`);

// the demo cases per stage: [value, label]; flow is the main path, cond what can go wrong
const FLOWS = {
  create: {
    article: [
      ['empty', '空白'],
      ['brief', '說想寫什麼'],
      ['drafting', '起草中'],
      ['drafted', '起草好了'],
      ['doc', '有正文'],
      ['docmenu', 'AI 選單'],
      ['select', '選取一段'],
      ['polished', '潤色後'],
      ['picture', '配圖'],
      ['pictured', '配好了'],
    ],
    fields: [
      ['idle', '打開'],
      ['plan', '補齊前'],
      ['run', '填充中'],
      ['done', '填好了'],
    ],
  },
  adapt: {
    fields: [
      ['idle', '打開'],
      ['plan', '補齊前'],
      ['planall', '補齊全部平台'],
      ['run', '填充中'],
      ['done', '填好了'],
      ['menu', '欄位選單'],
      ['user', '手改過'],
      ['first', '第一次用'],
      ['other', '換了供應商'],
      ['chat', '用說的填'],
    ],
  },
  publish: {
    fields: [
      ['idle', '打開'],
      ['run', '修正中'],
      ['done', '修好了'],
    ],
  },
};
const NEW = [
  ['new', '視頻沒分析'],
  ['plannew', '先分析再填'],
];
const COND = [
  ['still', '仍超限'],
  ['stillused', '用了超限的那句'],
  ['timeout', '逾時'],
  ['quota', '額度用完'],
  ['unpriced', '費用未知'],
  ['noai', '沒設 AI'],
  ['offline', '離線'],
  ['changed', '填到一半改了正文'],
];
const LOOKFAIL = ['lookfail', '視頻沒看完'];
const DOCCOND = [
  ['doctimeout', '逾時'],
  ['docnoai', '沒設 AI'],
  ['docoffline', '離線'],
  ['picnokey', '畫圖沒設定'],
];
const isDoc = () => S.stage === 'create' && S.work === 'article';
const flow = () =>
  isDoc()
    ? FLOWS.create.article
    : [...FLOWS[S.stage].fields, ...(S.work === 'video' && S.stage !== 'publish' ? NEW : [])];
const conds = () =>
  isDoc()
    ? DOCCOND
    : [
        ...COND.filter(
          ([v]) =>
            (S.stage !== 'create' || !['still', 'stillused'].includes(v)) &&
            (S.work === 'article' || v !== 'changed'),
        ),
        ...(S.work === 'video' && S.stage !== 'publish' ? [LOOKFAIL] : []),
      ];
const legal = () => {
  if (![...flow(), ...conds()].some((x) => x[0] === S.show)) S.show = flow()[0][0];
};
const pick = (key, list, fallback) => (list.includes(Q.get(key)) ? Q.get(key) : fallback);
const S = {
  stage: pick('stage', ['create', 'adapt', 'publish'], 'adapt'),
  work: pick('work', ['video', 'article', 'image'], 'video'),
  show: Q.get('show') ?? '',
  theme: window.QCP.theme,
};
let W, P, D, RUN, POP, ANALYZED, COND_NOW, TIMER, LAST, FOCUS;

// ---------------- the work's state ----------------
function reset() {
  clearTimeout(TIMER);
  W = WORKS[S.work];
  P =
    Q.get('platform') ??
    (S.work === 'video'
      ? 'wechat_channels'
      : S.stage === 'publish' && S.work === 'article'
        ? 'wechat_mp'
        : 'xiaohongshu');
  if (!W.platforms.includes(P)) P = W.platforms[0];
  if (S.stage === 'create') P = 'base';
  D = {};
  for (const p of ['base', ...W.platforms])
    D[p] = {
      title: { v: W.title, mark: 'follow' },
      summary: { v: '', mark: null },
      tags: { v: [...W.tags], mark: 'follow' },
      cover: { v: S.work === 'video' ? null : 0, mark: null },
    };
  if (S.work === 'article') D.wechat_mp.tags = { v: [...W.tags, '城市园艺'], mark: 'user' };
  // 小紅書 has no description of its own; an image post's text there is the work's description
  LIMIT.xiaohongshu.summary = S.work === 'image' ? 1000 : null;
  if (D.xiaohongshu)
    Object.defineProperty(D.xiaohongshu, 'summary', {
      enumerable: true,
      get: () => D.base.summary,
      set: (v) => {
        D.base.summary = v;
      },
    });
  RUN = null;
  POP = null;
  LAST = null;
  FOCUS = 'title';
  ANALYZED = !['new', 'plannew', 'lookfail'].includes(S.show);
  COND_NOW = COND.some((c) => c[0] === S.show) ? S.show : null;
  WHO = { unpriced: 'relay', other: 'anthropic' }[S.show] ?? 'google';
}
const text = (p, f) => D[p][f].v;
const size = (p, f) => (f === 'tags' ? D[p].tags.v.length : f === 'cover' ? 0 : len(text(p, f)));
const empty = (p, f) => (f === 'cover' ? D[p].cover.v === null : size(p, f) === 0);
const over = (p, f) => {
  const l = f === 'cover' ? null : LIMIT[p][f];
  return l === null ? 0 : Math.max(0, size(p, f) - l);
};
const workFields = (p) =>
  p === 'base' ? ['title', 'summary', ...(S.work === 'video' ? ['cover'] : [])] : fieldsOf(p);
const todo = (p) => workFields(p).filter((f) => empty(p, f) || over(p, f) > 0);
const unit = (f) => (f === 'tags' ? '個' : '字');
/** Written into the work itself, so every platform shows it. */
const shared = (p, f) => S.work === 'image' && p === 'xiaohongshu' && f === 'summary';
const busy = () => RUN !== null && RUN.at < RUN.items.length;
const off = () => COND_NOW === 'noai' || COND_NOW === 'offline';
/** What an AI request takes along, in words. */
const material = () =>
  S.work === 'video'
    ? '視頻分析結果、標題、標籤'
    : S.work === 'image'
      ? '3 張圖（縮小後）、標題和描述'
      : `正文 ${W.chars} 字、1 張圖、標題、標籤`;
/**
 * Who gets the content. Each is asked about once, whatever model it runs; a New API address is a service of its own,
 * and a new address is a new one. The Mac keeps the answers, for the phone too.
 */
const SERVICES = {
  google: { name: 'Google Gemini', to: 'Google（Gemini）', model: 'Gemini 3.8 Flash', cost: 1 },
  anthropic: { name: 'Claude', to: 'Anthropic（Claude）', model: 'Claude Sonnet 5.5', cost: 4 },
  relay: {
    name: 'New API',
    to: '你的中轉站 relay.example.com，再由它轉給模型供應商',
    model: 'New API · deepseek-v4',
    cost: null,
  },
};
let WHO = 'google';
const service = () => SERVICES[WHO].name;
const price = (n) =>
  SERVICES[WHO].cost === null
    ? '費用無法預估'
    : `預估 US$${((S.work === 'image' ? 0.0021 : 0.0006) * SERVICES[WHO].cost * n).toFixed(4)}`;

// ---------------- the first time with a service ----------------
// A button beside a field sends and costs at once. The first time with a service it says what goes, to whom and for
// how much, and sends nothing without a yes; after that it just runs. 補齊 says the same in its own list, so a yes
// there counts too. Uploading a video asks every time.
const AGREED = new Set();
function gate(run, at, label, what = material()) {
  if (AGREED.has(WHO)) return run();
  const unknown = SERVICES[WHO].cost === null;
  POP = {
    kind: 'first',
    at,
    left: true,
    run,
    html: () => `<div class="ax-pop ax-plan ax-first1" role="dialog" aria-label="第一次用 ${service()}">
      <div class="ax-plan__head"><b>第一次用 ${service()}</b></div>
      <div class="ax-plan__body"><dl><dt>送出</dt><dd>${what}</dd><dt>送到</dt><dd>${SERVICES[WHO].to}</dd><dt>費用</dt><dd class="num ${unknown ? 'ax-warn' : ''}">${price(1)}${unknown ? '，以中轉站計價為準' : ''}</dd></dl>
      <p class="ax-sub">同意後，再用 ${service()} 就直接執行；換成別家時會再問一次。</p></div>
      <div class="ax-plan__foot"><button type="button" class="ui-btn ui-btn--ghost" data-act="firstno">取消</button><button type="button" class="ui-btn ui-btn--primary" data-act="firstyes">同意並${label}</button></div></div>`,
  };
  draw();
  $('[data-act="firstyes"]')?.focus();
}

// ---------------- pretend AI ----------------
function produce(p, f, how) {
  const g = GEN[S.work][p];
  if (f === 'title' && how === 'short') return g.short;
  const list = g[f];
  const now = JSON.stringify(D[p][f].v);
  if (f === 'summary' && how === 'short')
    return '三月播种，六月底收到第一批红番茄。朝南的小阳台也能种成。';
  const i = list.findIndex((x) => JSON.stringify(x) === now);
  return list[(i + 1) % list.length];
}
function start(items, opts = {}) {
  POP = null;
  clearTimeout(TIMER);
  RUN = {
    items: items.map((x) => ({ ...x, st: 'wait', before: { ...D[x.p][x.f] } })),
    at: 0,
    ...opts,
  };
  LAST = null;
  for (const x of RUN.items) delete D[x.p][x.f].fail;
  for (const x of RUN.items) delete D[x.p][x.f].offer;
  draw();
  if (opts.analyze)
    TIMER = setTimeout(() => {
      ANALYZED = true;
      RUN.analyze = false;
      next();
    }, 2200);
  else next();
}
function next() {
  const x = RUN.items[RUN.at];
  if (x === undefined) return finish();
  if (D[x.p][x.f].touched) {
    x.st = 'kept';
    RUN.at += 1;
    return next();
  }
  x.st = 'write';
  const goal = produce(x.p, x.f, x.how);
  if (COND_NOW === 'timeout' && x.f === 'summary') {
    draw();
    TIMER = setTimeout(() => fail(x, '60 秒沒有回應'), 1600);
    return;
  }
  if (COND_NOW === 'quota' && RUN.at === 1) {
    draw();
    TIMER = setTimeout(() => {
      x.st = 'fail';
      RUN.quota = true;
      finish();
    }, 900);
    return;
  }
  if (COND_NOW === 'still' && x.f === 'title' && over(x.p, 'title')) {
    draw();
    TIMER = setTimeout(() => {
      x.st = 'over';
      D[x.p].title.offer = STILL;
      RUN.at += 1;
      next();
    }, 1500);
    return;
  }
  if (typeof goal !== 'string') {
    draw();
    TIMER = setTimeout(() => {
      put(x, goal);
      RUN.at += 1;
      next();
    }, 700);
    return;
  }
  const chars = [...goal];
  let n = 0;
  const step = () => {
    n = Math.min(chars.length, n + (x.f === 'title' ? 1 : 3));
    x.part = chars.slice(0, n).join('');
    if (n === 1 || n === 3) draw();
    const el = x.p === P ? $(`[data-in="${x.f}"]`) : null;
    if (el) {
      el.value = x.part;
      grow(el);
    }
    if (n < chars.length) TIMER = setTimeout(step, 45);
    else {
      put(x, goal);
      RUN.at += 1;
      TIMER = setTimeout(next, 250);
    }
  };
  step();
}
function put(x, value) {
  x.st = 'done';
  D[x.p][x.f] = { v: value, mark: 'ai', before: x.before };
}
function fail(x, why) {
  x.st = 'fail';
  D[x.p][x.f].fail = why;
  RUN.at += 1;
  next();
}
function finish() {
  LAST = { ...RUN, done: RUN.items.filter((x) => x.st === 'done') };
  RUN = null;
  draw();
}
function stop() {
  clearTimeout(TIMER);
  LAST = { ...RUN, stopped: true, done: RUN.items.filter((x) => x.st === 'done') };
  RUN = null;
  draw();
}
function undo(p, f) {
  const now = D[p][f];
  D[p][f] = { ...now.before };
  if (LAST) LAST.done = LAST.done.filter((x) => !(x.p === p && x.f === f));
  if (LAST && LAST.done.length === 0) LAST = null;
  draw();
}

// ---------------- platform tabs ----------------
function tabState(p) {
  if (
    RUN &&
    RUN.items.some((x) => x.p === p) &&
    RUN.items.some((x) => x.p === p && ['wait', 'write'].includes(x.st))
  )
    return ['run', '填寫中'];
  const list = todo(p);
  if (list.length === 0) return ['ok', '已填好'];
  if (list.length > 1) return ['todo', `差 ${list.length} 項`];
  const f = list[0];
  return [
    'todo',
    empty(p, f) ? `缺${fieldName(f, p)}` : `${fieldName(f, p)}超 ${over(p, f)} ${unit(f)}`,
  ];
}
function tabs() {
  return W.platforms
    .map((p) => {
      const [st, label] = tabState(p);
      const tail = st === 'run' ? '<span class="spin ax-spin" aria-hidden="true"></span>' : '';
      return `<button class="pv-tab pv-tab2" role="tab" type="button" data-state="${st}" data-act="tab" data-p="${p}"
        aria-selected="${p === P}" title="${
          todo(p)
            .map((f) => why(p, f))
            .join('、') || '都填好了'
        }">${pi(p, 16)}<span class="pv-tab2__name">${NAME[p]}</span>${tail}<span class="pv-tab2__state num">${st === 'ok' ? `${icon('check', 12)}` : ''}${label}</span></button>`;
    })
    .join('');
}
const why = (p, f) =>
  empty(p, f) ? `${fieldName(f, p)}是空的` : `${fieldName(f, p)}超出 ${over(p, f)} ${unit(f)}`;

// ---------------- the form ----------------
const aiBtn = (label, { kind = 'quiet', act = '', name = 'spark', dis = false } = {}) =>
  `<button type="button" class="ui-btn ui-btn--sm ${kind === 'loud' ? 'ui-btn--ai' : 'ui-btn--ghost ax-quiet'}" ${act} ${dis ? 'aria-disabled="true"' : ''}>${icon(name, 13)}<span class="ui-btn__label">${label}</span></button>`;

/** What AI would do for a field now: the one button beside it. */
function mainAction(p, f) {
  if (over(p, f) > 0) return { label: `縮到 ${LIMIT[p][f]} ${unit(f)}`, loud: true, how: null };
  if (f === 'cover')
    return empty(p, f)
      ? { label: S.work === 'video' ? 'AI 挑一格' : 'AI 挑封面', loud: true }
      : { label: S.work === 'video' ? '換一格' : '換一張' };
  if (empty(p, f)) return { label: 'AI 填充', loud: true };
  if (f === 'tags') return { label: '補標籤' };
  return { label: f === 'title' ? '優化標題' : `優化${fieldName(f, p)}` };
}
function chip(p, f) {
  const x = D[p][f];
  if (x.mark === 'ai')
    return `<span class="ax-mark ax-mark--ai">AI ${f === 'cover' ? '挑選' : '填入'}</span><button type="button" class="link-btn ax-link" data-act="undo" data-f="${f}">撤銷</button>`;
  if (x.mark === 'user')
    return `<span class="ax-mark" title="AI 補齊不會動這一欄">${icon('lock', 11)}已手改</span>`;
  return '';
}
function foot(p, f) {
  const run = RUN?.items.find((x) => x.p === p && x.f === f);
  const st = run?.st;
  const x = D[p][f];
  const l = f === 'cover' ? null : LIMIT[p][f];
  const o = over(p, f);
  let left;
  if (st === 'write')
    left = `<span class="ax-live" role="status"><span class="spin ax-spin" aria-hidden="true"></span>${f === 'title' && o && !run.part ? '正在縮短…' : '正在寫…'}</span>`;
  else if (st === 'wait') left = `<span class="ax-mark">排隊中</span>`;
  else {
    const m = mainAction(p, f);
    const dis = off() || busy();
    const more =
      f === 'title' || f === 'summary'
        ? `<button type="button" class="ui-btn ui-btn--sm ui-btn--icon ${m.loud ? 'ui-btn--ai' : 'ui-btn--ghost ax-quiet'} ax-split" aria-label="${fieldName(f, p)}的其他 AI 動作" aria-haspopup="menu" data-act="menu" data-f="${f}" ${dis ? 'aria-disabled="true"' : ''}>${icon('chevronDown', 12)}</button>`
        : '';
    left = x.fail
      ? `<span class="ax-bad" role="alert">${icon('alert', 13)}${x.fail}，原來的內容沒動</span>${aiBtn('重試', { kind: 'loud', name: 'retry', act: `data-act="ai" data-f="${f}"` })}`
      : `<span class="ax-pair">${f === 'cover' && x.v !== null && FRAMES[S.work].length < 2 ? '' : aiBtn(m.label, { kind: m.loud ? 'loud' : 'quiet', act: `data-act="ai" data-f="${f}"`, dis })}${empty(p, f) ? '' : more}</span>${chip(p, f)}`;
  }
  const n = st === 'write' && run.part !== undefined ? len(run.part) : size(p, f);
  const hot = l !== null && n > l;
  const count =
    f === 'cover'
      ? ''
      : `<span class="pd-count num ${hot ? 'pd-count--over' : ''}">${hot ? icon('alertCircle', 12) : ''}${n}${l === null ? (f === 'tags' ? ' 個' : '') : ` / ${l}`}${p === 'wechat_mp' && f === 'summary' ? '（參考）' : ''}</span>`;
  return `<div class="ax-foot">${left}<span class="pd-card__grow"></span>${shared(p, f) ? '<span class="ax-mark">寫進原稿，各平台共用</span>' : ''}${count}
    <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon ax-more" aria-label="${fieldName(f, p)}的更多動作" aria-haspopup="menu" data-act="more" data-f="${f}">${icon('more', 15)}</button></div>`;
}
function offer(p) {
  const t = D[p].title.offer;
  if (!t) return '';
  return `<div class="ax-offer" role="status"><div><b>試了 2 次，最短還是 ${len(t)} 字</b><span>原標題沒有動。可以先用這句再自己刪 ${len(t) - LIMIT[p].title} 字。</span><p>${esc(t)}</p></div>
    <button type="button" class="btn btn--small" data-act="useoffer">用這句</button><button type="button" class="btn btn--small" data-act="ai" data-f="title">${icon('retry', 12)}再試一次</button></div>`;
}
function body(p, f) {
  const x = D[p][f];
  const run = RUN?.items.find((r) => r.p === p && r.f === f);
  const live = run?.st === 'write' ? ' ax-writing' : '';
  if (f === 'title')
    return `<textarea class="input pd-input pd-input--title${x.mark === 'follow' ? ' pd-input--follow' : ''}${over(p, f) ? ' pd-input--over' : ''}${live}" data-in="title" rows="1" aria-label="標題" placeholder="還沒填">${esc(run?.part ?? x.v)}</textarea>`;
  if (f === 'summary')
    return `<textarea class="input pd-input${over(p, f) ? ' pd-input--over' : ''}${live}" data-in="summary" rows="3" aria-label="${fieldName(f, p)}" placeholder="${p === 'wechat_mp' ? '留空時，公眾號通常會自動擷取正文開頭' : S.work === 'image' ? '寫幾句話介紹這組圖片' : '介紹這支作品，會顯示在標題下面'}">${esc(run?.part ?? x.v)}</textarea>`;
  if (f === 'tags')
    return `<div class="pd-tags${live}" role="group" aria-label="標籤">${x.v.map((t) => `<span class="pd-tag${x.before && !x.before.v.includes(t) ? ' ax-new' : ''}">#${esc(t)}<button type="button" class="pd-tag__x" aria-label="移除標籤 ${esc(t)}" data-act="untag" data-t="${esc(t)}">${icon('close', 10)}</button></span>`).join('')}<input class="pd-tags__input" data-in="tag" aria-label="輸入標籤" placeholder="新增" /></div>`;
  return coverBody(p, x, run, live);
}
/** 封面 as the app has it: its facts, the crop (or a video's frame), where it comes from. */
function coverBody(p, x, run, live) {
  const pics = FRAMES[S.work];
  const image = S.work === 'image';
  const ratio = p === 'wechat_mp' ? '2.35:1 ＋ 1:1' : RATIO[p].join(':');
  const facts = `<div class="ax-cinfo num"><span>${ratio}${image ? ' · 第 1 張' : ''}</span>${image ? `<span>${pics.length} / ${PICTURES[p]} 張</span>` : ''}</div>`;
  const now = x.v === null ? null : pics[x.v];
  const box =
    now === null
      ? `<div class="ax-nocover${live}"><span>${run?.st === 'write' ? '正在看 8 格畫面…' : '還沒有封面'}</span></div>`
      : S.work === 'video'
        ? `<figure class="pd-cover__frame"><img src="${now.src}" alt="目前的封面" style="aspect-ratio:${RATIO[p].join('/')}" /><figcaption class="pd-cover__badge">${icon('video', 12)}畫格 ${now.t}</figcaption></figure>`
        : window.AXCROP.html(now.src, p, RATIO[p]);
  // an image post's cover is its first picture: choosing one puts it first
  const order = pics.map((_, i) => i);
  if (image) order.sort((a, b) => (b === x.v) - (a === x.v));
  const [first, hint] = {
    video: ['影片畫格', '影片畫格 · 點一格當封面'],
    image: ['貼圖', '貼圖作品的封面就是第一張圖；換封面＝把那張排到第一'],
    article: ['正文圖片', `從正文挑圖 · 共 ${pics.length} 張`],
  }[S.work];
  const strip = order
    .map((i, at) => {
      const fr = pics[i];
      return `<button type="button" class="ax-frame" aria-pressed="${x.v === i}" data-act="frame" data-i="${i}" aria-label="${fr.t ? `${fr.t} 的畫面` : `第 ${at + 1} 張`}"><img src="${fr.src}" alt="" />${fr.t ? `<span>${fr.t}</span>` : ''}</button>`;
    })
    .join('');
  return `${facts}${box}<div class="pd-sources"><div class="seg pd-sources__tabs" role="tablist" aria-label="封面來源"><button type="button" role="tab" aria-selected="true">${first}</button>${[
    [`${icon('spark', 12)}AI 生成`],
    ['上傳'],
    ['素材庫'],
  ]
    .map(
      ([t]) => `<button type="button" role="tab" aria-selected="false" data-act="na">${t}</button>`,
    )
    .join(
      '',
    )}</div><span class="pd-sub">${hint}</span><div class="ax-strip" role="group" aria-label="${first}">${strip}</div></div>`;
}
/** One line under 發布資料, always there: what is missing, what is being written, what was done. */
function line(p) {
  if (RUN) {
    if (RUN.analyze)
      return `<span class="spin ax-spin" aria-hidden="true"></span>正在看視頻，看完就開始填 · 通常 1 分鐘內`;
    const x = RUN.items[RUN.at];
    const many = new Set(RUN.items.map((i) => i.p)).size > 1;
    return x
      ? `<span class="spin ax-spin" aria-hidden="true"></span>正在寫${many ? `${NAME[x.p]}的` : ''}${fieldName(x.f, x.p)} · 第 ${RUN.at + 1} 項，共 ${RUN.items.length} 項`
      : '';
  }
  if (LAST) {
    const n = LAST.done.length;
    const places = [...new Set(LAST.items.map((x) => x.p))];
    const where =
      places.length > 1
        ? places
            .map((q) => [q, LAST.done.filter((x) => x.p === q).length])
            .filter((x) => x[1])
            .map(([q, k]) => `${NAME[q]} ${k} 項`)
            .join('、')
        : `${n} 項`;
    const bad = LAST.items.filter((x) => x.st === 'fail');
    const kept = LAST.items.filter((x) => x.st === 'kept');
    const stopped = LAST.stopped ? '已停止。' : '';
    const badText =
      bad.length && !LAST.quota
        ? `${bad.map((x) => fieldName(x.f, x.p)).join('、')}沒有寫成，可以在欄位旁重試。`
        : '';
    const keptText = kept.length
      ? `${kept.map((x) => fieldName(x.f, x.p)).join('、')}你剛改過，沒有動。`
      : '';
    const still = LAST.items
      .filter((x) => x.st === 'over')
      .map((x) => `${fieldName(x.f, x.p)}還超出 ${over(x.p, x.f)} 字。`)
      .join('');
    const ok =
      n > 0
        ? `${bad.length || still || stopped ? '' : icon('check', 13)}<span>${stopped}AI 填好 ${where}。${badText}${still}${keptText}</span><button type="button" class="link-btn ax-link" data-act="undoall">全部撤銷</button>`
        : `<span>${stopped}${badText || still || keptText || '還沒有填任何欄位。'}</span>`;
    return ok;
  }
  const list = todo(p);
  if (list.length === 0) return `${icon('check', 13)}${NAME[p]}都填好了`;
  return `還差 ${list.length} 項：${list.map((f) => `<button type="button" class="link-btn ax-link ${over(p, f) ? 'ax-link--warn' : ''}" data-act="go" data-f="${f}">${empty(p, f) ? fieldName(f, p) : why(p, f)}</button>`).join('<i>、</i>')}`;
}
function banner() {
  const b = (tone, ic, strong, rest, acts) =>
    `<div class="pd-note ${tone} ax-banner" role="status">${icon(ic, 14)}<span><b>${strong}</b> ${rest}</span>${acts}</div>`;
  if (COND_NOW === 'noai')
    return b(
      'pd-note--info',
      'info',
      '還沒設定 AI',
      '設定後就能用 AI 填充、縮短和挑封面；現在可以先手填。',
      `<button type="button" class="btn btn--small btn--primary" data-act="na">前往設定</button>`,
    );
  if (COND_NOW === 'offline')
    return b(
      'pd-note--info',
      'offline',
      '沒有網路',
      'AI 先暫停，連上後會自動恢復；手填、選封面、同步都照常。',
      '',
    );
  if (S.show === 'changed' && LAST)
    return b(
      'pd-note--warn',
      'alert',
      '正文剛改過',
      `還沒寫的 ${LAST.items.length - LAST.done.length} 項先停下，免得照舊內容寫。已填的保留。`,
      `<button type="button" class="btn btn--small" data-act="resume">${icon('retry', 12)}照新的正文填</button>`,
    );
  if (LAST?.quota)
    return b(
      'pd-note--warn',
      'alert',
      `${service()} 的額度用完了`,
      `已填的 ${LAST.done.length} 項保留，還有 ${LAST.items.length - LAST.done.length} 項沒填。`,
      `<button type="button" class="btn btn--small" data-act="model">換模型</button><button type="button" class="btn btn--small" data-act="resume">${icon('retry', 12)}繼續填</button>`,
    );
  return '';
}
/** An article's text goes along as it is; a video or an image post has its description above instead. */
const bodyRow = () =>
  S.work === 'article'
    ? `<div class="pd-bodyrow"><h3 class="pd-card__title">正文</h3><span class="pd-bodyrow__note">跟隨原稿 · ${W.chars} 字，在創作階段改</span></div>`
    : '';
function form() {
  const own = ['title', 'tags'].includes(FOCUS);
  const f = workFields(P).includes(FOCUS) ? FOCUS : 'title';
  return `<div class="pd-tools" role="toolbar" aria-label="平台欄位工具"><span class="pd-tools__field">${fieldName(f, P)}</span>
      ${own ? `<span class="pd-tools__rule" aria-hidden="true"></span><span class="pd-tools__label">來源</span><button type="button" class="ui-btn ui-btn--secondary ui-btn--sm pd-follow2" data-act="na">${D[P][f].mark === 'follow' ? '跟隨原稿' : '自訂'}${icon('chevronDown', 13)}</button>` : ''}
      ${f === 'cover' ? '' : `<span class="pd-tools__rule" aria-hidden="true"></span><span class="pd-tools__count num ${over(P, f) ? 'pd-over' : ''}">${size(P, f)}${LIMIT[P][f] === null ? '' : ` / ${LIMIT[P][f]}`}</span>`}
      <span class="pd-card__grow"></span>${fillBtn()}
      <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" data-act="na">${icon('sync', 14)}<span class="ui-btn__label">同步到其他平台</span></button></div>
    <div class="pd-formhead ax-head"><div><h2 class="pd-formhead__title">發布資料</h2><p class="ax-line" role="status">${line(P)}</p></div>
      <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm pd-formhead__src" data-act="na">${icon('doc', 14)}查看原稿</button></div>
    ${banner()}
    ${workFields(P)
      .map(
        (g) =>
          `<section class="pd-card ax-card" data-field="${g}" aria-label="${fieldName(g, P)}"><h3 class="pd-card__title">${fieldName(g, P)}</h3><div class="ax-col">${body(P, g)}${foot(P, g)}${g === 'title' ? offer(P) : ''}</div></section>`,
      )
      .join('')}
${bodyRow()}`;
}

// ---------------- the plan: what will be filled, from what, for how much ----------------
function planItems() {
  const ps = POP.all ? W.platforms : [P];
  return ps.flatMap((p) =>
    workFields(p).map((f) => {
      const need = empty(p, f) || over(p, f) > 0;
      const mine = D[p][f].mark === 'user';
      const key = `${p}/${f}`;
      return { p, f, need, mine, key, on: POP.pick.has(key) ? POP.pick.get(key) : need && !mine };
    }),
  );
}
function planText({ p, f, need, mine }) {
  const l = f === 'cover' ? null : LIMIT[p][f];
  if (mine && need) return `超出 ${over(p, f)} ${unit(f)}，但你改過；勾選才會縮短`;
  if (!need)
    return mine ? '你改過，不動' : f === 'tags' ? `已有 ${size(p, f)} 個，不動` : '已填，不動';
  if (over(p, f)) return `${size(p, f)} 字縮到 ${l} 字內`;
  if (f === 'cover') return S.work === 'video' ? '從視頻挑一格' : '從正文挑一張';
  if (p === 'base')
    return f === 'summary' ? (S.work === 'image' ? '看 3 張圖寫一段' : '寫一段') : '寫一個';
  const look = S.work === 'image' ? '看 3 張圖' : '';
  if (shared(p, f)) return `${look}寫一段，寫進原稿`;
  if (f === 'summary')
    return p === 'wechat_mp' ? `${look}寫一句，${l} 字內` : `${look}寫一段，${l} 字內`;
  return '挑 3 到 5 個';
}
function plan() {
  const items = planItems();
  const chosen = items.filter((x) => x.on);
  const row = (x) =>
    `<label class="ax-row ${x.need ? '' : 'ax-row--skip'}"><input type="checkbox" data-pick="${x.key}" ${x.on ? 'checked' : ''} ${x.need ? '' : 'disabled'} /><b>${fieldName(x.f, x.p)}</b><span>${x.mine ? icon('lock', 11) : ''}${planText(x)}</span></label>`;
  const groups = POP.all
    ? W.platforms
        .map(
          (p) =>
            `<div class="ax-grp"><h4>${pi(p, 14)}${NAME[p]}</h4>${
              items
                .filter((x) => x.p === p && x.need)
                .map(row)
                .join('') || '<p class="ax-none">都填好了</p>'
            }</div>`,
        )
        .join('')
    : `<div class="ax-grp">${items.map(row).join('')}</div>`;
  const upload = S.work === 'video' && !ANALYZED;
  const fresh = !AGREED.has(WHO) && !(upload && POP.how !== 'text');
  const source = !upload
    ? `<p class="ax-from"><b>參考</b><span>${material()}，送到 ${fresh ? `${SERVICES[WHO].to}（第一次用）` : service()}</span></p>`
    : `<fieldset class="ax-how"><legend>AI 還沒看過這支視頻</legend>
        <label><input type="radio" name="how" data-how="video" ${POP.how !== 'text' ? 'checked' : ''} /><span><b>先看視頻再填</b><i>上傳整支視頻（${W.facts}）到 Google Gemini</i></span></label>
        <label><input type="radio" name="how" data-how="text" ${POP.how === 'text' ? 'checked' : ''} /><span><b>只照標題和標籤寫</b><i>不上傳視頻；內容會比較籠統，封面要自己選</i></span></label></fieldset>`;
  const viaVideo = upload && POP.how !== 'text';
  const cost = viaVideo ? '預估最多 US$0.02' : price(chosen.length);
  const go = viaVideo
    ? `上傳並填 ${chosen.length} 項`
    : `${fresh ? '同意並' : ''}開始填 ${chosen.length} 項`;
  return `<div class="ax-pop ax-plan" role="dialog" aria-label="AI 補齊">
    <div class="ax-plan__head"><b>AI 補齊</b>${P === 'base' ? '' : `<div class="seg ax-scope" role="group" aria-label="範圍"><button type="button" aria-pressed="${!POP.all}" data-act="scope" data-all="0">${NAME[P]}</button><button type="button" aria-pressed="${POP.all}" data-act="scope" data-all="1">全部平台</button></div>`}</div>
    <div class="ax-plan__body">${groups}${upload ? source : ''}</div>${upload ? '' : source}
    ${viaVideo ? `<label class="ax-ack"><input type="checkbox" data-ack ${POP.ack ? 'checked' : ''} />我了解視頻會上傳到 Google，並可能產生最多 US$0.02 的費用</label>` : ''}
    <div class="ax-plan__foot"><span class="num ${SERVICES[WHO].cost === null ? 'ax-warn' : ''}">${cost}<button type="button" class="ax-model" data-act="who" ${viaVideo ? 'disabled' : ''} title="換模型">${SERVICES[WHO].model}${icon('chevronDown', 11)}</button></span>
      <button type="button" class="ui-btn ui-btn--primary" data-act="go" data-go ${chosen.length === 0 || (viaVideo && !POP.ack) ? 'disabled' : ''}>${go}</button></div></div>`;
}
const stages = () =>
  `<div class="pop ax-pop ax-menu" role="menu" aria-label="工作階段">${[
    ['create', '創作', 'stageCreate'],
    ['adapt', '適配', 'stageAdapt'],
    ['publish', '發布', 'stagePublish'],
  ]
    .map(
      ([v, l, ic]) =>
        `<button type="button" role="menuitem" class="pop__item" data-act="stage" data-v="${v}">${icon(ic, 15)}${l}</button>`,
    )
    .join('')}</div>`;
function menu() {
  const f = POP.f;
  const n = fieldName(f, P);
  const items =
    POP.kind === 'more'
      ? [
          ['sync', '同步這一欄到其他平台…', 'na'],
          ...(D[P][f].mark !== 'follow' && f === 'title'
            ? [['undo', '改回跟隨原稿', 'follow']]
            : []),
        ]
      : [
          ...(over(P, f) ? [] : [['spark', `優化${n}`, 'ai']]),
          ['shortenText', '縮短一點', 'short'],
          ['retry', '換一個寫法', 'ai'],
          ['send', '告訴 AI 怎麼改…', 'na'],
        ];
  return `<div class="pop ax-pop ax-menu" role="menu" aria-label="${n}">${items.map(([ic, label, act]) => `<button type="button" role="menuitem" class="pop__item" data-act="${act}" data-f="${f}">${icon(ic, 15)}${label}</button>`).join('')}</div>`;
}

// ---------------- the video's AI panel ----------------
function counts(t, f) {
  return W.platforms
    .map((p) => {
      const l = LIMIT[p][f];
      const o = Math.max(0, len(t) - l);
      return `<span class="ax-n num ${o ? 'ax-n--over' : ''}" title="${NAME[p]}${o ? `超出 ${o} 字` : '放得下'}">${pi(p, 13)}${len(t)}/${l}</span>`;
    })
    .join('');
}
function sugg(t, f, i) {
  const l = LIMIT[P][f];
  const o = l !== null && len(t) > l;
  const fit = f === 'title' && o ? (ANALYSIS.fitted[P]?.[i] ?? null) : null;
  const used = D[P][f].mark === 'ai' && (D[P][f].v === t || (fit !== null && D[P][f].v === fit));
  const act = used
    ? `<span class="ax-used">${icon('check', 12)}已用</span><button type="button" class="link-btn ax-link" data-act="undo" data-f="${f}">撤銷</button>`
    : `<button type="button" class="btn btn--small" data-act="adopt" data-f="${f}" data-i="${i}" ${busy() || (o && off()) ? 'disabled' : ''}>${o ? `${icon('spark', 12)}縮到 ${l} 字再用` : P === 'base' ? `用作${fieldName(f, P)}` : `用在${NAME[P]}`}</button>`;
  const own =
    P === 'base'
      ? ''
      : `<button type="button" class="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon" data-act="sug" data-f="${f}" data-i="${i}" aria-haspopup="menu" aria-label="這條建議的更多用法">${icon('more', 15)}</button>`;
  return `<div class="ax-sugg"><p>${esc(t)}</p><div><span class="ax-ns">${counts(t, f)}</span>${act}${own}</div></div>`;
}
function panel() {
  if (RUN?.analyze)
    return `<div class="ax-ai"><div class="ax-first"><span class="spin" aria-hidden="true"></span><b>正在看視頻…</b><p>通常 1 分鐘內。可以先做別的，看完會接著填。</p><button type="button" class="btn btn--small" data-act="stop">停止</button></div></div>`;
  if (S.show === 'lookfail' && !ANALYZED)
    return `<div class="ax-ai"><div class="ax-first"><span class="ax-bad">${icon('alert', 28)}</span><b>這支視頻沒有看完</b><p>Google Gemini 回報額度不足。視頻和已填的內容都沒有動。</p>
      <div class="ax-two"><button type="button" class="btn btn--small" data-act="na">前往設定</button><button type="button" class="btn btn--small" data-act="analyze">${icon('retry', 12)}再試一次</button></div></div></div>`;
  if (!ANALYZED)
    return `<div class="ax-ai"><div class="ax-first">${icon('video', 28)}<b>先讓 AI 看過這支視頻</b><p>看完會給出摘要、時間點、標題、描述和封面，也能一鍵填到各平台。</p>
      <button type="button" class="ui-btn ui-btn--ai" data-act="analyze" ${off() ? 'aria-disabled="true"' : ''}>${icon('spark', 14)}<span class="ui-btn__label">分析視頻…</span></button><small>會上傳整支視頻（${W.facts}）到 Google Gemini，預估最多 US$0.02</small></div></div>`;
  const a = ANALYSIS;
  return `<div class="ax-ai">
    <section><h3>摘要</h3><p class="ax-sum">${a.summary}</p></section>
    <section><h3>標題</h3>${a.titles.map((t, i) => sugg(t, 'title', i)).join('')}</section>
    <section><h3>描述</h3>${a.descs.map((t, i) => sugg(t, 'summary', i)).join('')}</section>
    <section><h3>封面</h3>${a.moments
      .map((m) => {
        const used = D[P].cover.v === m.frame;
        return `<div class="ax-pickf"><img src="${FRAMES.video[m.frame].src}" alt="${m.t} 的畫面" /><div><b class="num">${m.t}</b><p>${m.why}</p>${used ? `<span class="ax-used">${icon('check', 12)}目前的封面</span>` : `<button type="button" class="btn btn--small" data-act="frame" data-ai="1" data-i="${m.frame}">用這格</button>`}</div></div>`;
      })
      .join('')}</section>
    <section><h3>時間點</h3><ul class="ax-mom">${a.moments.map((m) => `<li><button type="button" class="link-btn num" data-act="na">${m.t}</button><div><b>${m.label}</b><span>${m.desc}</span></div></li>`).join('')}</ul></section>
    <p class="ax-note">由 Google Gemini 分析。AI 可能看錯，發布前請對照視頻。<button type="button" class="link-btn ax-link" data-act="analyze">重新分析…</button></p></div>`;
}

// ---------------- draw ----------------
const FRAMES = { video: [], article: [], image: [] };
for (const [k, n] of [
  ['video', 'ai-adapt-video'],
  ['article', 'ai-adapt-article'],
  ['image', 'ai-adapt-image'],
]) {
  const t = document.createElement('template');
  t.innerHTML = SNAP[n].root;
  $$('.pd-strip img, .pd-thumb img', t.content).forEach((img, i) => {
    const src = img.getAttribute('src');
    if (!FRAMES[k].some((x) => x.src === src && k !== 'video'))
      FRAMES[k].push({
        src,
        t: k === 'video' ? `0:${String(Math.round(1.3 + i * 2.63)).padStart(2, '0')}` : null,
      });
  });
}
const BASE = () =>
  S.stage === 'create'
    ? {
        video: 'ai-create-video',
        image: 'ai-create-image',
        article: [
          'empty',
          'brief',
          'drafting',
          'drafted',
          'doctimeout',
          'docnoai',
          'docoffline',
        ].includes(S.show)
          ? 'ai-create-empty'
          : 'ai-create-article',
      }[S.work]
    : S.stage === 'adapt'
      ? { video: 'ai-adapt-video', article: 'ai-adapt-article', image: 'ai-adapt-image' }[S.work]
      : { video: 'ai-publish-video', article: 'ai-publish-wx-check', image: 'ai-publish-image' }[
          S.work
        ];
const pane = () => $('#root .tab-pane:not([hidden])');
/** The open side panel of another captured screen, for the ones the app shows without it. */
function borrowSide(from) {
  const t = document.createElement('template');
  t.innerHTML = SNAP[from].root;
  const side = $('.tab-pane:not([hidden]) section.side', t.content);
  $('section.side', pane())?.replaceWith(side);
}
/** The conversation's input from the article's AI tab, under what a video's AI tab shows. */
function addComposer() {
  const t = document.createElement('template');
  t.innerHTML = SNAP['ai-create-article'].root;
  const box = $('.tab-pane:not([hidden]) .yj-composer', t.content);
  $('.yj-tchip__l', box).textContent = S.stage === 'create' ? '標題和描述' : `${NAME[P]} · 描述`;
  $('.yj-tchip__n', box).textContent = '';
  $('.yj-qa', box).innerHTML =
    '<button type="button" data-act="na">/優化標題</button><button type="button" data-act="na">/縮短描述</button>';
  const side = $('.side__pane .vw__side', pane());
  side.classList.add('ax-talkable');
  side.after(box);
  side.parentElement.classList.add('ax-vpane');
}
/** Said instead of pressed: the fields named are the ones written, and the answer says which. */
function addChat() {
  const asked = workFields(P).filter((f) => f !== 'cover');
  const names = (list) => list.map((f) => fieldName(f, P)).join('、');
  const wrote = LAST.done.map((x) => x.f);
  const left = asked.filter((f) => !wrote.includes(f));
  const say = `<div class="yj-u"><div class="yj-u__body">把${NAME[P]}的${names(asked)}一次填好，要能直接發布</div></div>
    <div class="yj-card"><div class="yj-card__top"><span class="yj-ok">${icon('checkCircle', 14)}</span><span class="yj-card__ttl">${pi(P, 14)}已填好${names(wrote)}</span></div>
    <ul class="ax-said">${wrote.map((f) => `<li><b>${fieldName(f, P)}</b><span>${f === 'tags' ? D[P].tags.v.map((t) => `#${esc(t)}`).join(' ') : esc(D[P][f].v)}</span></li>`).join('')}</ul>
    ${left.length ? `<p class="yj-card__note">${names(left)}原本就有，符合上限，沒有動。</p>` : ''}
    <div class="yj-card__acts"><button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" data-act="undoall">${icon('undo', 13)}全部撤銷</button></div></div>`;
  const thread = $('.yj-thread__in', pane());
  if (thread) thread.innerHTML = say;
  else
    $('.yj-composer', pane()).insertAdjacentHTML(
      'beforebegin',
      `<div class="yj yj--said">${say}</div>`,
    );
}
function mount() {
  window.AXDOC.leave();
  const snap = SNAP[BASE()];
  window.QCP.htmlAttrs(snap);
  window.QCP.theme = S.theme;
  window.QCP.applyTheme();
  $('#root').innerHTML = snap.root;
  if (S.work === 'image' && S.stage !== 'publish') borrowSide('ai-create-article');
  if (S.work === 'image' && S.stage === 'adapt') {
    $('.yj-tchip__l', pane()).textContent = `${NAME[P]} · 描述`;
    $('.yj-tchip__n', pane()).textContent = '';
    askImages();
  }
  if (S.stage === 'publish' && S.work !== 'article') borrowSide('ai-publish-wx-check');
  $$('video', pane()).forEach((v) => {
    v.removeAttribute('crossorigin');
    v.setAttribute('poster', FRAMES.video[0].src);
  });
  if (S.work === 'video' && S.stage !== 'publish') addComposer();
  if (S.show === 'chat') addChat();
  if (S.stage === 'create' && !isDoc()) mountCreate();
  if (isDoc()) window.AXDOC.mount();
  draw();
}
function grow(el) {
  if (el.classList.contains('post__desc')) return;
  el.style.height = 'auto';
  el.style.height = `${Math.max(el.scrollHeight + 2, el.rows === 3 ? 108 : 34)}px`;
}

// ---------------- 創作 of a video or an image post: the same fields, under the app's own inputs ----------------
/** The AI tab an image post does not have today: the same conversation, with questions about pictures. */
function askImages() {
  const asks = ['哪一張當封面比較好？', '這幾張圖怎麼排順序？', '描述再口語一點'];
  $$('.yj-ex', pane()).forEach((b, i) => {
    b.lastChild.textContent = asks[i];
  });
}
function mountCreate() {
  const doc = $('.post__doc', pane());
  const title = $('.post__title', doc);
  const desc = $('.post__desc', doc);
  const head = document.createElement('div');
  head.className = 'post__head ax-chead';
  head.innerHTML =
    '<h2 class="post__h">文案<span class="vw__own">共用</span></h2><p class="ax-line" role="status"></p><span class="ax-cfill"></span>';
  const sec = title.closest('section');
  $('.post__head', sec)?.remove();
  sec.prepend(head);
  for (const [el, f] of [
    [title, 'title'],
    [desc, 'summary'],
  ]) {
    el.readOnly = false;
    el.dataset.in = f;
    const box = document.createElement('div');
    box.dataset.field = f;
    box.className = 'ax-cf';
    const old = el.nextElementSibling;
    if (old?.classList.contains('post__chips')) old.remove();
    el.replaceWith(box);
    box.append(el);
    const under = document.createElement('div');
    under.className = 'ax-under';
    box.append(under);
  }
  $$('.post__count', doc).forEach((e) => e.remove());
  $$('label.post__label', doc).forEach((l) => {
    if (l.textContent === '簡介') l.textContent = '描述';
  });
  // how many pictures each platform takes, as the same quiet counts as under the fields
  const many = $('.post__chips[aria-label="各平台張數"]', doc);
  if (many) {
    many.className = 'ax-ns';
    many.innerHTML = W.platforms
      .map(
        (p) =>
          `<button type="button" data-act="toplat" data-p="${p}" class="ax-n num" title="到適配看${NAME[p]}">${pi(p, 13)}3/${PICTURES[p]}</button>`,
      )
      .join('');
    askImages();
    const now = $('.yj-tchip__l', pane());
    if (now) {
      now.textContent = '標題和描述';
      $('.yj-tchip__n', pane()).textContent = '';
    }
  }
  $('.post__add', doc)?.insertAdjacentHTML(
    'beforeend',
    `<button type="button" class="btn btn--small" data-act="na">${icon('spark', 13)}AI 生成…</button>`,
  );
  const cov = $('section[aria-label="封面"]', doc);
  if (cov) {
    cov.dataset.field = 'cover';
    $$('.vw__frame', cov).forEach((b, i) => {
      b.dataset.act = 'frame';
      b.dataset.i = i;
    });
    const slot = document.createElement('span');
    slot.className = 'ax-ccover';
    $('.post__h', cov).after(slot);
  }
}
/** How a text fits each platform, under the work's own field. */
const fits = (f) =>
  W.platforms
    .filter((p) => LIMIT[p][f] !== null)
    .map((p) => {
      const o = over2(p, f);
      return `<button type="button" data-act="toplat" data-p="${p}" class="ax-n num ${o ? 'ax-n--over' : ''}" title="${o ? `${NAME[p]}超出 ${o} 字；` : ''}到適配看${NAME[p]}">${pi(p, 13)}${size('base', f)}/${LIMIT[p][f]}</button>`;
    })
    .join('');
const over2 = (p, f) => Math.max(0, size('base', f) - LIMIT[p][f]);
function drawCreate() {
  const doc = $('.post__doc', pane());
  for (const f of ['title', 'summary']) {
    const el = $(`[data-in="${f}"]`, doc);
    const run = RUN?.items.find((x) => x.f === f);
    const v = run?.part ?? D.base[f].v;
    if (el.value !== v) el.value = v;
    el.classList.toggle('ax-writing', run?.st === 'write');
    $('.ax-under', el.parentElement).innerHTML = foot('base', f).replace(
      /<span class="pd-count[\s\S]*<\/button><\/div>$/,
      `<span class="ax-ns ax-ns--end">${fits(f)}</span></div>`,
    );
  }
  const slot = $('.ax-ccover', doc);
  if (slot) {
    const run = RUN?.items.find((x) => x.f === 'cover');
    slot.innerHTML =
      run && run.st === 'write'
        ? '<span class="ax-live"><span class="spin ax-spin" aria-hidden="true"></span>正在看 8 格畫面…</span>'
        : `${aiBtn(mainAction('base', 'cover').label, { kind: empty('base', 'cover') ? 'loud' : 'quiet', act: 'data-act="ai" data-f="cover"', dis: off() || busy() })}${chip('base', 'cover')}`;
    $$('.vw__frame', doc).forEach((b, i) =>
      b.setAttribute('aria-pressed', String(D.base.cover.v === i)),
    );
    $$('.vw__crop-box', doc).forEach((b) => {
      b.innerHTML =
        D.base.cover.v === null
          ? '<span class="vw__crop-empty">尚無封面</span>'
          : `<img src="${FRAMES.video[D.base.cover.v].src}" alt="" />`;
    });
  }
  $('.ax-chead .ax-line', doc).innerHTML = todo('base').length || RUN || LAST ? line('base') : '';
  $('.ax-cfill', doc).innerHTML = fillBtn();
  $('.ax-cbanner', doc)?.remove();
  if (banner())
    $('.ax-chead', doc).insertAdjacentHTML(
      'afterend',
      banner().replace('ax-banner', 'ax-banner ax-cbanner'),
    );
}

// ---------------- 發布: the checklist, each line fixed where it stands ----------------
function checks() {
  const list = workFields(P).map((f) => ({ f, bad: empty(P, f) || over(P, f) > 0 }));
  if (S.work === 'article') list.push({ f: 'body', bad: false });
  if (P === 'wechat_mp') list.push({ f: 'account', bad: true, hard: true });
  return list;
}
const nBad = () => checks().filter((x) => x.bad && !x.hard).length;
const nHard = () => checks().filter((x) => x.bad && x.hard).length;
function checkRow({ f, bad }) {
  if (f === 'account')
    return `<li class="ax-ck" data-level="blocking">${icon('xCircle', 15)}<div><b>公眾號帳號</b><span>還沒連接，所以不能傳到草稿箱</span></div><button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" data-act="na">連接帳號</button></li>`;
  if (f === 'body')
    return `<li class="ax-ck" data-level="ok">${icon('checkCircle', 15)}<div><b>正文</b><span>${W.chars} 字</span></div></li>`;
  const run = RUN?.items.find((x) => x.p === P && x.f === f);
  const x = D[P][f];
  const l = f === 'cover' ? null : LIMIT[P][f];
  const value =
    f === 'cover'
      ? x.v === null
        ? ''
        : `<img class="ax-ck__img" src="${FRAMES[S.work][x.v].src}" alt="目前的封面" />`
      : f === 'tags'
        ? esc(x.v.map((t) => `#${t}`).join(' '))
        : esc(run?.part ?? x.v);
  const state =
    run?.st === 'write'
      ? over(P, f) && !run.part
        ? '正在縮短…'
        : '正在寫…'
      : run?.st === 'wait'
        ? '排隊中'
        : x.fail
          ? `${x.fail}，原來的內容沒動`
          : bad
            ? empty(P, f)
              ? '還沒填'
              : `超出 ${over(P, f)} ${unit(f)}`
            : f === 'cover'
              ? `已選 · ${RATIO[P].join(':')}`
              : f === 'tags'
                ? `${size(P, f)} 個`
                : l === null
                  ? `${size(P, f)} 字`
                  : `${size(P, f)} / ${l} 字`;
  const m = mainAction(P, f);
  const act =
    run && ['write', 'wait'].includes(run.st)
      ? ''
      : bad
        ? aiBtn(x.fail ? '重試' : m.label, {
            kind: 'loud',
            name: x.fail ? 'retry' : 'spark',
            act: `data-act="ai" data-f="${f}"`,
            dis: off() || busy(),
          })
        : x.mark === 'ai'
          ? `<button type="button" class="link-btn ax-link" data-act="undo" data-f="${f}">撤銷</button>`
          : '';
  const lv = run?.st === 'write' ? 'run' : bad ? 'todo' : 'ok';
  const ic =
    lv === 'run'
      ? '<span class="spin ax-spin" aria-hidden="true"></span>'
      : icon(lv === 'ok' ? 'checkCircle' : 'alertCircle', 15);
  return `<li class="ax-ck" data-level="${lv}" data-field="${f}">${ic}<div><button type="button" class="ax-ck__n" data-act="edit" data-f="${f}" title="到適配修改">${fieldName(f, P)}</button><span>${state}</span>${value ? `<button type="button" class="ax-ck__v" data-act="edit" data-f="${f}" title="到適配修改">${value}</button>` : ''}</div>${act}</li>${f === 'title' && offer(P) ? `<li class="ax-ck__offer">${offer(P)}</li>` : ''}`;
}
function checklist() {
  const n = nBad();
  const h = nHard();
  const head = RUN
    ? line(P)
    : n
      ? `還差 ${n + h} 項 · ${h ? '連接帳號後才能傳到草稿箱' : '都是建議，不填也能繼續'}`
      : h
        ? '內容都好了，只差連接帳號'
        : `${icon('check', 13)}都好了`;
  return `<section class="ax-checks" aria-label="發布檢查"><header><h3>${pi(P, 16)}${NAME[P]}發布檢查</h3>${RUN || n > 0 ? fillBtn() : ''}</header>
    <p class="ax-line" role="status">${LAST && !RUN ? line(P) : head}</p>${banner()}<ul>${checks().map(checkRow).join('')}</ul></section>`;
}
function drawPublish() {
  const yj = $('.side__pane .yj', pane());
  let box = $('.ax-checkbox', yj);
  if (!box) {
    box = document.createElement('div');
    box.className = 'ax-checkbox';
    $('.yj-thread', yj).before(box);
    $('.yj-thread__in', yj).innerHTML =
      '<p class="ax-talk">也可以直接交代，例如「標題口語一點」。</p>';
    $('.yj-qa', yj).innerHTML =
      '<button type="button" data-act="na">/檢查發布</button><button type="button" data-act="na">/定位正文</button>';
  }
  const label = $('.yj-tchip__l', yj);
  if (label) {
    label.textContent = `${NAME[P]} · 標題`;
    const ic = $('.yj-tchip .pi', yj);
    if (ic) ic.outerHTML = pi(P, 14);
  }
  box.innerHTML = checklist();
  const c = $('.v2-checkchip', pane());
  const n = nBad();
  c.dataset.tone = nHard() ? 'block' : n ? 'sug' : 'ok';
  c.innerHTML = `<span class="v2-checkchip__dot" aria-hidden="true"></span>${n ? `還差 ${n + nHard()} 項` : nHard() ? '還沒連接帳號' : '都好了'}`;
  // the phone shows what is in the fields
  $$('.ph-dtitle, .ph-full__title .ph-tap__text, .ph-wxtitle', pane()).forEach((e) => {
    e.textContent = D[P].title.v;
  });
  const at = $('.ph-bodyro', pane());
  if (at && S.work === 'video') {
    at.textContent = RUN?.items.find((x) => x.p === P && x.f === 'summary')?.part ?? D[P].summary.v;
    at.className = 'ph-bodyro ax-phdesc';
    $('.ph-srchint', pane())?.remove();
  }
}
function fillBtn() {
  const n = todo(P).length;
  const rest = P === 'base' ? n : W.platforms.filter((p) => todo(p).length).length;
  const word = S.stage === 'publish' ? 'AI 修好' : 'AI 補齊';
  return RUN
    ? `<button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" data-act="stop">${icon('close', 12)}<span class="ui-btn__label">停止</span></button>`
    : `<button type="button" class="ui-btn ui-btn--ai ui-btn--sm" id="ax-fill" data-act="plan" aria-haspopup="dialog" aria-expanded="${POP?.kind === 'plan'}" aria-keyshortcuts="Alt+Meta+E" title="${n || rest ? `${word}  ⌥⌘E` : '都填好了'}" ${off() || rest === 0 ? 'aria-disabled="true"' : ''}>${icon('spark', 14)}<span class="ui-btn__label">${word}${n ? ` ${n} 項` : ''}</span></button>`;
}
/** In the mode bar while a platform is being filled and 創作 is in front. */
function drawGoing() {
  const bar = $('.v2-modebar', pane());
  $('.ax-going', bar)?.remove();
  const x = RUN?.items[RUN.at];
  if (S.stage !== 'create' || !x || x.p === 'base') return;
  $('.v2-stage-sw', bar).insertAdjacentHTML(
    'beforebegin',
    `<span class="ax-going" role="status"><span class="spin ax-spin" aria-hidden="true"></span>正在填${NAME[x.p]} · 第 ${RUN.at + 1} 項，共 ${RUN.items.length} 項<button type="button" class="link-btn ax-link" data-act="stop">停止</button></span>`,
  );
}
function draw() {
  drawGoing();
  if (isDoc()) {
    window.AXDOC.draw();
    pops();
    return controls();
  }
  const scroller = $$(
    '.pv-split__body, .pv-stagebox, .pd, .editor__body, .ax-checkbox, .side__pane .vw__side',
    pane(),
  ).map((e) => [e, e.scrollTop]);
  if (S.stage !== 'create') $('.v2-platbar .pv-tabs', pane()).innerHTML = tabs();
  if (S.stage === 'adapt') {
    const pd = $('.pd', pane());
    pd.innerHTML = form();
    $$('textarea', pd).forEach(grow);
    window.AXCROP.place(pd, D[P].cover);
  } else if (S.stage === 'create') drawCreate();
  else drawPublish();
  const ai = $('.side__pane .vw__side', pane());
  if (ai) ai.innerHTML = panel();
  scroller.forEach(([e, t]) => {
    e.scrollTop = t;
  });
  pops();
  controls();
}
function pops() {
  const host = $('#portals');
  if (!POP) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML =
    POP.kind === 'plan' ? plan() : POP.kind === 'stage' ? stages() : POP.html ? POP.html() : menu();
  const el = host.firstElementChild;
  const at = POP.at
    ? $(POP.at, pane())
    : POP.kind === 'stage'
      ? $('.v2-stage-sw__trigger', pane())
      : POP.kind === 'plan'
        ? $('#ax-fill')
        : $(`[data-field="${POP.f}"] [data-act="${POP.kind}"]`);
  if (!at) return;
  const r = at.getBoundingClientRect();
  const left = POP.left
    ? r.left
    : POP.kind === 'menu'
      ? at.parentElement.getBoundingClientRect().left
      : r.right - el.offsetWidth;
  el.style.left = `${Math.max(12, Math.min(left, innerWidth - el.offsetWidth - 12))}px`;
  const below = r.bottom + 6;
  el.style.top = `${below + el.offsetHeight > innerHeight - 12 ? Math.max(12, r.top - el.offsetHeight - 6) : below}px`;
}
function controls() {
  const row = (list) =>
    list
      .map(([v, l]) => `<button data-v="${v}" aria-pressed="${S.show === v}">${l}</button>`)
      .join('');
  $('#c-show').innerHTML = row(flow());
  $('#c-cond').innerHTML = row(conds());
  $$('[data-ctl="work"] button').forEach((b) => {
    b.hidden = b.dataset.v === 'image' && S.stage !== 'create';
  });
  $$('[data-ctl="work"] button, [data-ctl="theme"] button, [data-ctl="stage"] button').forEach(
    (b) => {
      b.setAttribute('aria-pressed', String(S[b.parentElement.dataset.ctl] === b.dataset.v));
    },
  );
}
const openPlan = (all = false) => {
  POP = { kind: 'plan', all, pick: new Map(), how: 'video', ack: false };
};
const need = (p) =>
  todo(p)
    .filter((f) => D[p][f].mark !== 'user')
    .map((f) => ({ p, f }));

/** Put the page in a demo case, at rest (so it can be looked at and shot). */
function stage() {
  legal();
  reset();
  if (isDoc()) return mount();
  const s = S.show;
  let later = null;
  const fill = (p, f) => {
    D[p][f] = { v: produce(p, f), mark: 'ai', before: { ...D[p][f] } };
  };
  if (s === 'plan' || s === 'unpriced' || s === 'plannew') openPlan();
  if (s === 'planall') openPlan(true);
  if (s === 'first' || s === 'other') {
    AGREED.clear();
    if (s === 'other') AGREED.add('google');
    const f = workFields(P).find((g) => empty(P, g)) ?? 'title';
    const p = P;
    later = () => gate(() => start([{ p, f }]), `[data-field="${f}"] [data-act="ai"]`, '填充');
  }
  if (s === 'stillused') {
    D[P].title = { v: STILL, mark: 'ai', before: { ...D[P].title } };
    need(P)
      .filter((x) => x.f !== 'title')
      .forEach((x) => fill(x.p, x.f));
  }
  if (s === 'user') {
    const t =
      S.work === 'video'
        ? '我家阳台的番茄，从播种到第一批红果'
        : '我家阳台种番茄的第一年，从播种到第一批红果';
    D[P].title = { v: t, mark: 'user' };
    openPlan();
  }
  if (s === 'menu') {
    need(P).forEach((x) => fill(x.p, x.f));
    POP = { kind: 'menu', f: 'title' };
  }
  if (s === 'run') {
    const items = need(P).map((x) => ({ ...x, st: 'wait', before: { ...D[x.p][x.f] } }));
    fill(items[0].p, items[0].f);
    items[0].st = 'done';
    RUN = { items, at: 1 };
    const x = items[1];
    if (x) {
      x.st = 'write';
      const g = produce(x.p, x.f);
      if (typeof g === 'string') x.part = [...g].slice(0, Math.ceil(len(g) * 0.55)).join('');
    } else RUN = null;
  }
  if (['done', 'timeout', 'quota', 'still', 'chat', 'changed'].includes(s)) {
    const items = need(P)
      .filter((x) => s !== 'chat' || x.f !== 'cover')
      .map((x) => ({ ...x, st: 'done', before: { ...D[x.p][x.f] } }));
    items.forEach((x, i) => {
      if (s === 'timeout' && x.f === (workFields(P).includes('summary') ? 'summary' : 'title')) {
        x.st = 'fail';
        D[x.p][x.f].fail = '60 秒沒有回應';
      } else if ((s === 'quota' || s === 'changed') && i > 0) x.st = 'fail';
      else if (s === 'still' && x.f === 'title') {
        x.st = 'over';
        D[x.p].title.offer = STILL;
      } else fill(x.p, x.f);
    });
    LAST = {
      items,
      done: items.filter((x) => x.st === 'done'),
      quota: s === 'quota' || s === 'changed',
    };
  }
  mount();
  if (later) later();
}

// ---------------- clicks, keys, typing ----------------
document.addEventListener('click', (e) => {
  const ctl = e.target.closest('[data-ctl] button');
  if (ctl) {
    S[ctl.parentElement.dataset.ctl] = ctl.dataset.v;

    if (ctl.parentElement.dataset.ctl === 'theme') {
      window.QCP.theme = S.theme;
      window.QCP.applyTheme();
      controls();
    } else stage();
    return;
  }
  if (e.target.closest('#ctlToggle')) {
    const b = $('#ctlBody');
    b.hidden = !b.hidden;
    $('#ctlToggle').setAttribute('aria-expanded', String(!b.hidden));
    return;
  }
  const el = e.target.closest('[data-act]');
  const sw = e.target.closest('.v2-stage-sw__trigger');
  if (sw) {
    POP = POP?.kind === 'stage' ? null : { kind: 'stage' };
    return pops();
  }
  if (el?.dataset.act === 'stage') {
    const keep = D;
    const going = RUN && { run: RUN, timer: TIMER };
    TIMER = going ? 0 : TIMER;
    S.stage = el.dataset.v;
    S.show = '';
    stage();
    D = keep; // what was filled stays filled in the next stage
    if (going) {
      RUN = going.run;
      TIMER = going.timer;
    }
    return draw();
  }
  if (el?.dataset.act === 'firstno') {
    POP = null;
    return draw();
  }
  if (el?.dataset.act === 'firstyes') {
    AGREED.add(WHO);
    const { run } = POP;
    POP = null;
    return run();
  }
  if (isDoc()) return window.AXDOC.click(e, el);
  if (POP && !e.target.closest('.ax-pop') && !el) {
    POP = null;
    pops();
    draw();
    return;
  }
  if (!el) return;
  if (el.getAttribute('aria-disabled') === 'true') {
    if (off()) toast(COND_NOW === 'noai' ? '先設定 AI' : '連上網路後就能用');
    return;
  }
  const f = el.dataset.f;
  const act = el.dataset.act;
  if (act === 'tab') {
    P = el.dataset.p;
    POP = null;
    FOCUS = 'title';
  } else if (act === 'plan') {
    if (POP?.kind === 'plan') POP = null;
    else openPlan(todo(P).length === 0);
  } else if (act === 'who') {
    const all = Object.keys(SERVICES);
    WHO = all[(all.indexOf(WHO) + 1) % all.length];
  } else if (act === 'scope') POP.all = el.dataset.all === '1';
  else if (act === 'edit') {
    S.stage = 'adapt';
    S.show = 'idle';
    const keep = D;
    const p0 = P;
    legal();
    mount();
    D = keep;
    P = p0;
    LAST = null;
    draw();
    $(`[data-in="${f}"]`)?.focus();
    return;
  } else if (act === 'go' && el.hasAttribute('data-go')) {
    const viaVideo = S.work === 'video' && !ANALYZED && POP.how !== 'text';
    AGREED.add(WHO);
    return start(
      planItems()
        .filter((x) => x.on)
        .map(({ p, f: g }) => ({ p, f: g })),
      { analyze: viaVideo },
    );
  } else if (act === 'go') {
    const t = $(`[data-field="${f}"]`);
    t.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    $('textarea, input', t)?.focus({ preventScroll: true });
    return;
  } else if (act === 'ai' || act === 'short') {
    if (S.work === 'video' && !ANALYZED && (f === 'summary' || f === 'cover')) {
      openPlan();
      POP.pick = new Map(workFields(P).map((g) => [`${P}/${g}`, g === f]));
    } else {
      const p = P;
      return gate(
        () => start([{ p, f, how: act === 'short' ? 'short' : null }]),
        `[data-field="${f}"] [data-act="ai"]`,
        act === 'short' ? '縮短' : mainAction(P, f).label.replace(/^AI /, ''),
      );
    }
  } else if (act === 'menu' || act === 'more')
    POP = POP?.kind === act && POP.f === f ? null : { kind: act, f };
  else if (act === 'stop') return stop();
  else if (act === 'undo') return undo(P, f);
  else if (act === 'undoall') {
    const list = LAST.done;
    LAST = null;
    list.forEach((x) => {
      D[x.p][x.f] = { ...x.before };
    });
  } else if (act === 'resume' || act === 'model') {
    COND_NOW = null;
    if (S.show === 'changed') S.show = 'done';
    const rest = LAST.items.filter((x) => x.st !== 'done').map(({ p, f: g }) => ({ p, f: g }));
    if (act === 'model') {
      WHO = 'anthropic';
      return gate(() => start(rest), '[data-act="model"]', '繼續填');
    }
    return start(rest);
  } else if (act === 'follow') {
    D[P][f] = { v: W.title, mark: 'follow' };
    POP = null;
  } else if (act === 'useoffer') {
    // the person's own choice, so it is written; it is still over, and says so with the same way out
    const before = { ...D[P].title, offer: undefined };
    D[P].title = { v: STILL, mark: 'ai', before };
    LAST = null;
  } else if (act === 'untag')
    D[P].tags = { v: D[P].tags.v.filter((t) => t !== el.dataset.t), mark: 'user' };
  else if (act === 'frame') {
    const b = { ...D[P].cover };
    D[P].cover = { v: Number(el.dataset.i), mark: el.dataset.ai ? 'ai' : 'user', before: b };
  } else if (act === 'analyze') {
    openPlan();
    ANALYZED = false;
  } else if (act === 'sug') {
    const { i } = el.dataset;
    POP = {
      kind: 'sug',
      at: `[data-act="sug"][data-f="${f}"][data-i="${i}"]`,
      html: () =>
        `<div class="pop ax-pop ax-menu" role="menu" aria-label="這條建議"><button type="button" role="menuitem" class="pop__item" data-act="tobase" data-f="${f}" data-i="${i}">${icon('doc', 15)}用作作品${f === 'title' ? '標題' : '描述'}（各平台共用）</button></div>`,
    };
  } else if (act === 'tobase') {
    const list = f === 'title' ? ANALYSIS.titles : ANALYSIS.descs;
    const v = list[Number(el.dataset.i)];
    D.base[f] = { v, mark: 'ai', before: { ...D.base[f] } };
    for (const p of W.platforms) if (D[p][f].mark === 'follow') D[p][f] = { v, mark: 'follow' };
    POP = null;
    toast(`已寫進作品${f === 'title' ? '標題' : '描述'}`);
  } else if (act === 'toplat') {
    const keep = D;
    S.stage = 'adapt';
    S.show = '';
    stage();
    D = keep;
    P = el.dataset.p;
    return draw();
  } else if (act === 'adopt') {
    const i = Number(el.dataset.i);
    const t = f === 'title' ? ANALYSIS.titles[i] : ANALYSIS.descs[i];
    const long = LIMIT[P][f] !== null && len(t) > LIMIT[P][f];
    const v = long ? (ANALYSIS.fitted[P][i] ?? t) : t;
    const p = P;
    const use = () => {
      D[p][f] = { v, mark: 'ai', before: { ...D[p][f] } };
      LAST = null;
      draw();
    };
    // a suggestion that fits is only copied; one that has to be shortened asks the AI again
    return long ? gate(use, `[data-act="adopt"][data-f="${f}"][data-i="${i}"]`, '縮短') : use();
  } else {
    POP = null;
    pops();
    toast('這個動作和現在的 App 相同，原型不另外畫');
    return;
  }
  draw();
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.pick) POP.pick.set(t.dataset.pick, t.checked);
  else if (t.dataset.how) POP.how = t.dataset.how;
  else if (t.hasAttribute('data-ack')) POP.ack = t.checked;
  else return;
  pops();
});
document.addEventListener('input', (e) => {
  const f = e.target.dataset.in;
  if (f !== 'title' && f !== 'summary') return;
  const now = RUN?.items.find((x) => x.p === P && x.f === f);
  if (now?.st === 'write') return;
  D[P][f] = { v: e.target.value, mark: 'user', touched: RUN !== null };
  const c = e.target.selectionStart;
  draw();
  const el = $(`[data-in="${f}"]`);
  el.focus({ preventScroll: true });
  el.setSelectionRange(c, c);
});
document.addEventListener('focusin', (e) => {
  const f = e.target.closest?.('[data-field]')?.dataset.field;
  if (!f || f === FOCUS) return;
  FOCUS = f;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && POP) {
    POP = null;
    draw();
    $('#ax-fill')?.focus();
  }
  if (e.altKey && e.metaKey && e.code === 'KeyE' && !off() && !RUN && !isDoc()) {
    e.preventDefault();
    openPlan();
    draw();
    $('[data-go]')?.focus();
  }
  if (
    e.key === 'Enter' &&
    e.target.dataset?.in === 'tag' &&
    !e.isComposing &&
    e.target.value.trim()
  ) {
    D[P].tags = { v: [...D[P].tags.v, e.target.value.trim().replace(/^#/, '')], mark: 'user' };
    draw();
    $('.pd-tags__input').focus();
  }
});
addEventListener('resize', () => {
  pops();
  if (S.stage === 'adapt') window.AXCROP.place(pane(), D[P].cover);
});
window.AXCROP.listen(
  () => D[P].cover,
  () => {
    D[P].cover = { ...D[P].cover, mark: 'user' };
    draw();
  },
);
window.AXDRAW = draw;
stage();
if (Q.get('at'))
  $(`[data-field="${Q.get('at')}"]`, pane())
    ?.closest('section')
    ?.scrollIntoView({ block: 'center' });
