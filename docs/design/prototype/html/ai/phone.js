// QC-268 on iPhone: the Mac's AI entries at touch size. A button under each field, one floating 補齊 for the whole
// screen, its plan in a sheet. Same data and words as the Mac (data.js). Nothing is sent anywhere.
const { DOC, len, NAME, LIMIT, RATIO, PICTURES, fieldName, fieldsOf, WORKS, GEN } = window.AX;
const ICON = window.QC_ICONS.icons;
const PI = window.QC_ICONS.platforms;
const Q = new URLSearchParams(location.search);
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (name, size = 16) =>
  (ICON[name] ?? '').replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
const pi = (p, size = 16) =>
  PI[p]
    .replace(/width:16px;height:16px/, `width:${size}px;height:${size}px`)
    .replace(/width="16" height="16"/, `width="${size}" height="${size}"`);
const FRAMES = Object.fromEntries(
  ['video', 'article', 'image'].map((k) => {
    const t = document.createElement('template');
    t.innerHTML = window.QC_SNAP[`ai-adapt-${k}`].root;
    const list = [...t.content.querySelectorAll('.tab-pane:not([hidden]) .pd-thumb img')];
    return [k, list.map((i) => i.getAttribute('src'))];
  }),
);

const STAGES = [
  ['create', '創作'],
  ['adapt', '適配'],
  ['publish', '發布'],
];
const KINDS = [
  ['video', '視頻'],
  ['article', '文章'],
  ['image', '貼圖'],
];
const STATES = [
  ['idle', '打開'],
  ['plan', '補齊前'],
  ['run', '填充中'],
  ['done', '填好了'],
  ['first', '第一次用'],
  ['empty', '空白文章'],
];
const one = (key, list, fallback) =>
  list.some((x) => x[0] === Q.get(key)) ? Q.get(key) : fallback;
const S = {
  stage: one('stage', STAGES, 'adapt'),
  work: one('work', KINDS, 'video'),
  show: one('show', STATES, 'idle'),
  theme: Q.get('theme') === 'dark' ? 'dark' : 'light',
};
const MORE = `AI 接著寫了 ${DOC.more.reduce((n, b) => n + len(b[1].replace(/[\p{P}\s]/gu, '')), 0)} 字`;
let W, P, D, RUN, LAST, SHEET, TIMER, TEXT, NOTE;
/** A yes given once, here or on the Mac, covers both: the Mac keeps it, and the Mac is what sends. */
let SEEN = false;
function gate(run, label) {
  if (SEEN) return run();
  SHEET = { kind: 'first', run, label };
  draw();
}
const isDoc = () => S.stage === 'create' && S.work === 'article';
const blank = () => S.show === 'empty';
const material = () =>
  isDoc()
    ? '正文和標題'
    : S.work === 'video'
      ? '視頻分析結果、標題、標籤'
      : S.work === 'image'
        ? '3 張圖（縮小後）、標題和描述'
        : '正文 156 字、1 張圖、標題、標籤';
const price = (n) => `US$${((S.work === 'image' ? 0.0021 : 0.0006) * n).toFixed(4)}`;
/** An image post's text on 小紅書 is the work's own description, shared by every platform. */
const shared = (p, f) => S.work === 'image' && p === 'xiaohongshu' && f === 'summary';

function reset() {
  clearTimeout(TIMER);
  if (blank() && !isDoc()) S.show = 'idle';
  W = WORKS[S.work];
  P = S.stage === 'create' ? 'base' : S.work === 'video' ? 'wechat_channels' : 'xiaohongshu';
  if (S.stage !== 'create' && W.platforms.includes(Q.get('platform'))) P = Q.get('platform');
  D = {};
  for (const p of ['base', ...W.platforms])
    D[p] = {
      title: { v: W.title },
      summary: { v: '' },
      tags: { v: [...W.tags] },
      cover: { v: S.work === 'video' ? null : 0 },
    };
  LIMIT.xiaohongshu.summary = S.work === 'image' ? 1000 : null;
  if (S.work === 'image')
    Object.defineProperty(D.xiaohongshu, 'summary', {
      enumerable: true,
      get: () => D.base.summary,
      set: (v) => {
        D.base.summary = v;
      },
    });
  RUN = null;
  LAST = null;
  SHEET = null;
  NOTE = null;
  TEXT = blank() ? [] : DOC.article;
  const items = need([P]);
  if (S.show === 'first') first();
  if (S.show === 'plan') SHEET = { kind: isDoc() ? 'doc' : 'plan', all: false, off: new Set() };
  if (isDoc()) {
    if (S.show === 'run') {
      TEXT = [...DOC.article, DOC.more[0]];
      RUN = { doc: '正在接著往下寫' };
    }
    if (S.show === 'done') {
      TEXT = [...DOC.article, ...DOC.more];
      NOTE = MORE;
    }
    return;
  }
  if (S.show === 'done') {
    items.forEach(fill);
    LAST = items;
  }
  if (S.show === 'run') {
    fill(items[0]);
    const g = GEN[S.work][items[1].p][items[1].f][0];
    RUN = { items, at: 1, part: typeof g === 'string' ? [...g].slice(0, 26).join('') : '' };
  }
}
/** The demo of the first press: the notice for the first empty field. */
function first() {
  SEEN = false;
  const p = P;
  if (isDoc())
    SHEET = {
      kind: 'first',
      label: '往下寫',
      run: () => docRun('正在接著往下寫', DOC.more, MORE, TEXT),
    };
  else
    SHEET = {
      kind: 'first',
      label: '填充',
      run: () => start([{ p, f: fields(p).includes('summary') ? 'summary' : 'title' }]),
    };
}
const fields = (p) =>
  p === 'base' ? ['title', 'summary', ...(S.work === 'video' ? ['cover'] : [])] : fieldsOf(p);
const size = (p, f) => (f === 'tags' ? D[p].tags.v.length : len(D[p][f].v));
const empty = (p, f) => (f === 'cover' ? D[p].cover.v === null : size(p, f) === 0);
const over = (p, f) =>
  f === 'cover' || LIMIT[p][f] === null ? 0 : Math.max(0, size(p, f) - LIMIT[p][f]);
const todo = (p) => fields(p).filter((f) => empty(p, f) || over(p, f) > 0);
const need = (ps) => ps.flatMap((p) => todo(p).map((f) => ({ p, f })));
const name = (p, f) => fieldName(f, p);
function fill({ p, f }) {
  const before = { ...D[p][f] };
  const list = GEN[S.work][p][f];
  const i = list.findIndex((x) => JSON.stringify(x) === JSON.stringify(before.v));
  D[p][f] = { v: list[(i + 1) % list.length], ai: true, before };
}

// ---------------- pretend AI ----------------
function start(items) {
  SHEET = null;
  LAST = null;
  RUN = { items, at: 0, part: '' };
  step();
}
function step() {
  const x = RUN.items[RUN.at];
  if (!x) {
    LAST = RUN.items;
    RUN = null;
    return draw();
  }
  const list = GEN[S.work][x.p][x.f];
  const goal = list[0];
  RUN.part = '';
  draw();
  let n = 0;
  const tick = () => {
    n += 3;
    if (typeof goal === 'string' && n < len(goal)) {
      RUN.part = [...goal].slice(0, n).join('');
      const el = $(`[data-in="${x.f}"]`);
      if (el && x.p === P) el.value = RUN.part;
      TIMER = setTimeout(tick, 60);
    } else {
      fill(x);
      RUN.at += 1;
      TIMER = setTimeout(step, 250);
    }
  };
  TIMER = setTimeout(tick, typeof goal === 'string' ? 300 : 900);
}

// ---------------- pieces ----------------
const ai = (label, act, quiet = false, ic = 'spark') =>
  `<button type="button" class="p-ai ${quiet ? 'p-ai--quiet' : ''}" ${act} ${RUN ? 'disabled' : ''}>${icon(ic, 15)}${label}</button>`;
function label(p, f) {
  if (over(p, f)) return `縮到 ${LIMIT[p][f]} 字`;
  if (f === 'cover') return empty(p, f) ? 'AI 挑一格' : S.work === 'video' ? '換一格' : '換一張';
  if (empty(p, f)) return 'AI 填充';
  return f === 'tags' ? '補標籤' : `優化${name(p, f)}`;
}
function acts(p, f) {
  const at = RUN?.items?.findIndex((x) => x.p === p && x.f === f) ?? -1;
  if (at >= 0 && at === RUN.at)
    return `<span class="p-live" role="status"><i class="p-spin" aria-hidden="true"></i>正在寫…</span>`;
  if (at > (RUN?.at ?? 0)) return '<span class="p-sub">排隊中</span>';
  const loud = empty(p, f) || over(p, f) > 0;
  return `${ai(label(p, f), `data-act="one" data-f="${f}"`, !loud)}${D[p][f].ai ? `<button type="button" class="p-link" data-act="undo" data-f="${f}">撤銷</button>` : ''}`;
}
function field(p, f) {
  const l = f === 'cover' ? null : LIMIT[p][f];
  const now = RUN?.items?.[RUN.at];
  const live = now && now.p === p && now.f === f && f !== 'tags' && f !== 'cover' ? RUN.part : null;
  const v = live ?? D[p][f].v;
  const count =
    f === 'cover'
      ? `${p === 'wechat_mp' ? '2.35:1 ＋ 1:1' : RATIO[p].join(':')}${S.work === 'image' ? ` · 3 / ${PICTURES[p]} 張` : ''}`
      : f === 'tags'
        ? `${v.length}${l === null ? ' 個' : ` / ${l}`}`
        : l === null
          ? ''
          : `${len(v)} / ${l}`;
  const body =
    f === 'cover'
      ? `<div class="p-cover" role="group" aria-label="可以當封面的畫面">${FRAMES[S.work]
          .slice(0, 7)
          .map(
            (src, i) =>
              `<button type="button" data-act="frame" data-i="${i}" aria-pressed="${v === i}" aria-label="第 ${i + 1} 格"><img src="${src}" alt="" /></button>`,
          )
          .join('')}</div>`
      : f === 'tags'
        ? `<div class="p-tags">${v.map((t) => `<span>#${esc(t)}</span>`).join('')}</div>`
        : `<textarea class="p-in ${f === 'title' ? 'p-in--title' : ''}" data-in="${f}" rows="${f === 'title' ? 1 : 3}" aria-label="${name(p, f)}" placeholder="${f === 'title' ? '還沒填' : S.work === 'image' ? '寫幾句話介紹這組圖片' : '介紹這支作品'}">${esc(v)}</textarea>`;
  const fits =
    p === 'base' && f !== 'cover'
      ? `<span class="p-fits num">${W.platforms
          .filter((q) => LIMIT[q][f] !== null)
          .map(
            (q) =>
              `<span class="${len(v) > LIMIT[q][f] ? 'todo' : ''}">${pi(q, 14)}${len(v)}/${LIMIT[q][f]}</span>`,
          )
          .join('')}</span>`
      : `<span class="num ${l !== null && f !== 'tags' && len(v) > l ? 'todo' : ''}">${count}</span>`;
  return `<section class="p-card" data-field="${f}"><div class="p-card__h"><span>${name(p, f)}</span>${fits}</div>${body}<div class="p-acts">${f === 'cover' && FRAMES[S.work].length < 2 ? '' : acts(p, f)}${f === 'cover' ? '<span class="p-grow"></span><button type="button" class="p-link" data-act="na">更換或 AI 生成…</button>' : ''}${shared(p, f) ? '<span class="p-grow"></span><span class="p-sub">寫進原稿，各平台共用</span>' : ''}</div></section>`;
}
function done() {
  if (!LAST) return '';
  return `<p class="p-done" role="status"><span class="ok">${icon('check', 15)}</span>AI 填好 ${LAST.length} 項<button type="button" class="p-link" data-act="undoall">全部撤銷</button></p>`;
}
function platforms() {
  return `<div class="p-plats ${W.platforms.length > 2 ? 'p-plats--many' : ''}" role="group" aria-label="平台">${W.platforms
    .map((p) => {
      const list = todo(p);
      const st =
        list.length === 0
          ? '已填好'
          : list.length > 1
            ? `差 ${list.length} 項`
            : empty(p, list[0])
              ? `缺${name(p, list[0])}`
              : `${name(p, list[0])}超 ${over(p, list[0])} 字`;
      return `<button type="button" class="p-plat" data-act="plat" data-p="${p}" aria-pressed="${p === P}">${pi(p, 22)}<span>${NAME[p]}<small class="${list.length ? 'todo' : 'ok'}">${st}</small></span></button>`;
    })
    .join('')}</div>`;
}
function check(f) {
  const bad = empty(P, f) || over(P, f) > 0;
  const now = RUN?.items?.[RUN.at];
  const live = now?.f === f;
  const v =
    f === 'cover'
      ? ''
      : f === 'tags'
        ? D[P].tags.v.map((t) => `#${t}`).join(' ')
        : live
          ? RUN.part
          : D[P][f].v;
  const st = live
    ? '正在寫…'
    : empty(P, f)
      ? '還沒填'
      : over(P, f)
        ? `超出 ${over(P, f)} 字`
        : f === 'cover'
          ? '已選'
          : v;
  const ic = live
    ? '<i class="p-spin" aria-hidden="true"></i>'
    : `<span class="${bad ? 'todo' : 'ok'}">${icon(bad ? 'alertCircle' : 'checkCircle', 20)}</span>`;
  const act = live
    ? ''
    : bad
      ? ai(label(P, f), `data-act="one" data-f="${f}"`)
      : D[P][f].ai
        ? `<button type="button" class="p-link" data-act="undo" data-f="${f}">撤銷</button>`
        : '';
  return `<div class="p-ck">${ic}<div><b>${name(P, f)}</b><p class="${bad && !live ? 'todo' : ''}">${esc(live && v ? v : st)}${bad && !live ? ' <button type="button" class="p-link p-fix" data-act="stage" data-v="adapt">去修正</button>' : ''}</p></div>${act}</div>`;
}

// ---------------- screens ----------------
/** What heads 創作 today: the kind and the status (tapped to change it), and the work's own pictures. */
const chips = () =>
  `<div class="p-chips"><span>${{ article: '長文', image: '貼圖', video: '視頻' }[S.work]}</span><button type="button" data-act="na" aria-label="狀態：創作中">創作中</button></div>`;
const assets = (n, src) =>
  `<div class="p-assets">${src ? `<img src="${src}" alt="" />` : ''}<button type="button" class="p-assets__n" data-act="na">本篇素材（${n}）${n ? icon('chevronDown', 14) : ''}</button><button type="button" class="p-link" data-act="na">插入素材</button></div>`;
function article() {
  const blocks = TEXT.map(([t, v]) => `<${t}>${esc(v)}</${t}>`).join('');
  const title = blank() ? DOC.emptyTitle : WORKS.article.title;
  if (TEXT.length === 0)
    return `${chips()}<div class="p-doc"><h1>${title}</h1>${assets(0)}</div><div class="p-brief"><div class="p-card__h"><span>想寫什麼？</span></div>
      <textarea class="p-in" rows="4" aria-label="想寫什麼" placeholder="補充重點、對象或口氣；不寫也可以，AI 會照標題寫"></textarea>
      <div class="p-acts"><span class="p-sub num">約 800 字 · 預估 US$0.003</span><span class="p-grow"></span>${ai('用 AI 起草', 'data-act="draft"')}</div></div>`;
  return `${chips()}<div class="p-doc"><h1>${title}</h1><div class="p-acts">${ai('優化標題', 'data-act="na"', true)}</div>${assets(1, FRAMES.article[0])}${
    NOTE
      ? `<p class="p-done" role="status"><span class="ok">${icon('check', 15)}</span>${NOTE}<button type="button" class="p-link" data-act="docundo">撤銷</button></p>`
      : ''
  }${blocks}${RUN ? '' : `<div class="p-acts">${ai('接著往下寫', 'data-act="more"', true)}</div>`}</div>`;
}
/** What 創作 has at the bottom today: how the text is shown, its length, whether it is saved. */
function status() {
  if (S.stage !== 'create') return '';
  const n = isDoc()
    ? TEXT.reduce((k, b) => k + len(b[1].replace(/[\p{P}\s]/gu, '')), 0)
    : len(D.base.summary.v);
  return `<div class="p-status"><div class="p-seg"><button type="button" aria-pressed="true">視覺</button><button type="button" data-act="na" aria-pressed="false">原碼</button></div><span class="p-sub num">${n} 字 · 已同步</span></div>`;
}
/** 發布's preview and 公眾號's delivery, under the checklist as today. */
function preview() {
  const v = D[P];
  const cover = v.cover.v === null ? '' : `<img src="${FRAMES[S.work][v.cover.v]}" alt="" />`;
  const sim = `<section class="p-card p-sim"><div class="p-card__h"><span>${NAME[P]}模擬預覽</span><span class="p-sub">實際以平台為準</span></div>${cover}<b>${esc(v.title.v)}</b>${v.summary.v && P !== 'wechat_mp' ? `<p>${esc(v.summary.v)}</p>` : ''}${P === 'wechat_mp' ? `<p>${esc(DOC.article[0][1])}</p>` : `<p class="p-simtags">${v.tags.v.map((t) => `#${esc(t)}`).join(' ')}</p>`}</section>`;
  if (P !== 'wechat_mp' || S.work !== 'article') return sim;
  const looks = ['素箋', '清單', '留白', '墨線'].map(
    (t, i) => `<button type="button" data-act="na" aria-pressed="${i === 0}">${t}</button>`,
  );
  return `<div class="p-looks" role="group" aria-label="排版主題">${looks.join('')}</div>${sim}<section class="p-card"><div class="p-card__h"><span>公眾號草稿箱直傳</span><span class="p-sub">尚未連結帳號</span></div><div class="p-acts"><button type="button" class="p-save" data-act="na" disabled>傳到草稿箱</button></div></section>`;
}
function bar() {
  if (RUN) {
    const x = RUN.items?.[RUN.at];
    const t = RUN.doc ?? `正在寫${name(x.p, x.f)} · 第 ${RUN.at + 1} 項，共 ${RUN.items.length} 項`;
    return `<div class="p-bar p-bar--run glass" role="status"><i class="p-spin" aria-hidden="true"></i>${t}<button type="button" class="p-link" data-act="stop">停止</button></div>`;
  }
  if (isDoc() && TEXT.length === 0) return '';
  if (isDoc())
    return `<button type="button" class="p-bar glass" data-act="doc">${icon('spark', 18)}AI</button>`;
  const n = todo(P).length;
  const rest = P === 'base' ? 0 : need(W.platforms).length;
  if (n + rest === 0) return '';
  const word = S.stage === 'publish' ? 'AI 修好' : 'AI 補齊';
  return `<button type="button" class="p-bar glass" data-act="plan">${icon('spark', 18)}${n ? `${word} ${n} 項` : 'AI 補齊其他平台'}</button>`;
}
function sheet() {
  if (!SHEET) return '';
  if (SHEET.kind === 'first')
    return `<div class="p-scrim" data-act="close"></div><div class="p-sheet" role="dialog" aria-label="第一次用 Google Gemini"><h2>第一次用 Google Gemini</h2>
      <div class="card" style="margin:12px 0"><div class="p-opt">送出<span>${material()}</span></div><div class="p-opt">送到<span>Google（Gemini），由 Mac 送出</span></div><div class="p-opt">費用<span class="num">預估 ${price(1)}</span></div></div>
      <p class="p-from">同意後，再用 Google Gemini 就直接執行；換成別家時會再問一次。手機和 Mac 共用這個記錄；要撤回，到 Mac 的「設定 › AI 服務」。</p>
      <button type="button" class="p-go" data-act="yes">同意並${SHEET.label}</button></div>`;
  if (SHEET.kind === 'doc')
    return `<div class="p-scrim" data-act="close"></div><div class="p-sheet" role="dialog" aria-label="AI"><h2>AI</h2><div class="card" style="margin-top:12px">${[
      ['lines', '接著往下寫', 'more'],
      ['spark', '潤色', 'na'],
      ['shortenText', '縮短', 'na'],
      ['expandText', '補細節', 'na'],
      ['tone', '換個語氣…', 'na'],
      ['image', '配一張圖…', 'na'],
      ['stageAdapt', '填各平台的標題和描述…', 'adapt'],
    ]
      .map(
        ([ic, l, a]) =>
          `<button type="button" class="p-opt" data-act="${a}">${icon(ic, 20)}${l}</button>`,
      )
      .join(
        '',
      )}</div><p class="p-from">整篇 · ${TEXT.reduce((n, b) => n + len(b[1].replace(/[\p{P}\s]/gu, '')), 0)} 字。先選一段，就只改那一段。</p></div>`;
  const ps = SHEET.all ? W.platforms : [P];
  const rows = ps.flatMap((p) =>
    fields(p)
      .filter((f) => !SHEET.all || todo(p).includes(f))
      .map((f) => ({ p, f, on: todo(p).includes(f) })),
  );
  const chosen = rows.filter((r) => r.on && !SHEET.off.has(`${r.p}/${r.f}`));
  const look = S.work === 'image' ? '看 3 張圖' : '';
  const say = ({ p, f, on }) => {
    if (!on) return '已填，不動';
    if (over(p, f)) return `${size(p, f)} 字縮到 ${LIMIT[p][f]} 字內`;
    if (f === 'cover') return '從視頻挑一格';
    if (f === 'tags') return '挑 3 到 5 個';
    return shared(p, f) ? `${look}寫一段，寫進原稿` : `${look}寫一段`;
  };
  return `<div class="p-scrim" data-act="close"></div><div class="p-sheet" role="dialog" aria-label="AI 補齊"><h2>AI 補齊</h2>
    ${P === 'base' ? '<div style="height:12px"></div>' : `<div class="p-seg" role="group" aria-label="範圍"><button type="button" data-act="scope" data-all="0" aria-pressed="${!SHEET.all}">${NAME[P]}</button><button type="button" data-act="scope" data-all="1" aria-pressed="${SHEET.all}">全部平台</button></div>`}
    <div class="card">${rows
      .map((r) => {
        const k = `${r.p}/${r.f}`;
        const on = r.on && !SHEET.off.has(k);
        return `<button type="button" class="p-opt" role="checkbox" aria-checked="${on}" data-act="pick" data-k="${k}" ${r.on ? '' : 'disabled'}><i>${on ? icon('check', 14) : ''}</i>${SHEET.all ? pi(r.p, 18) : ''}${name(r.p, r.f)}<span>${say(r)}</span></button>`;
      })
      .join('')}</div>
    <p class="p-from num">參考 ${material()}，由 Mac 送到 ${SEEN ? 'Google Gemini' : 'Google（Gemini，第一次用）'} · 預估 ${price(chosen.length)}</p>
    <button type="button" class="p-go" data-act="go" ${chosen.length ? '' : 'disabled'}>${SEEN ? '' : '同意並'}開始填 ${chosen.length} 項</button></div>`;
}
function screen() {
  const title = isDoc() && blank() ? DOC.emptyTitle : W.title;
  let main;
  if (isDoc()) main = article();
  else if (S.stage === 'publish')
    main = `${platforms()}<div class="p-h">${pi(P, 20)}發布檢查<small>${todo(P).length ? `還差 ${todo(P).length} 項` : '都好了'}</small></div>${done()}<div class="card">${fieldsOf(P).map(check).join('')}${P === 'wechat_mp' ? `<div class="p-ck"><span class="p-bad">${icon('xCircle', 20)}</span><div><b>公眾號帳號</b><p>要先在 Mac 連接，才能傳到草稿箱</p></div></div>` : ''}</div>${preview()}`;
  else {
    const top =
      S.stage === 'adapt'
        ? platforms()
        : S.work === 'video'
          ? `${chips()}<div class="p-video"><img src="${FRAMES.video[0]}" alt="視頻" /><i>▶</i></div>${assets(1, FRAMES.video[0])}`
          : `${chips()}<section class="p-card"><div class="p-card__h"><span>圖片</span><span class="p-fits num">${W.platforms.map((q) => `<span>${pi(q, 14)}3/${PICTURES[q]}</span>`).join('')}</span></div><div class="p-cover">${FRAMES.image.map((src) => `<button type="button" data-act="na"><img src="${src}" alt="" /></button>`).join('')}<button type="button" class="p-add" data-act="na" aria-label="加入圖片">${icon('plus', 22)}</button></div></section>`;
    const save =
      S.stage === 'adapt'
        ? `<button type="button" class="p-save" data-act="na">儲存 ${NAME[P]} 適配設定</button>`
        : '';
    main = `${top}${done()}${fields(P)
      .map((f) => field(P, f))
      .join('')}${save}`;
  }
  return `<div class="screen ${S.stage === 'create' ? 'p-create' : ''}"><div class="scroll p-scroll">${main}</div>
    <header class="p-top"><div class="p-nav"><button type="button" class="p-icon" data-act="na" aria-label="返回">${icon('chevronLeft', 22)}</button><b>${title}</b><button type="button" class="p-icon p-icon--s" data-act="na" aria-label="AI 助手">${icon('robot', 21)}</button><button type="button" class="p-icon p-icon--s" data-act="na" aria-label="版本歷史">${icon('history', 20)}</button><button type="button" class="p-icon" data-act="na" aria-label="更多">${icon('more', 22)}</button></div>
    <div class="p-seg" role="group" aria-label="工作階段">${[
      ['create', '創作'],
      ['adapt', '適配'],
      ['publish', '發布'],
    ]
      .map(
        ([v, l]) =>
          `<button type="button" data-act="stage" data-v="${v}" aria-pressed="${S.stage === v}">${l}</button>`,
      )
      .join('')}</div></header>${status()}${bar()}${sheet()}</div>`;
}
function draw() {
  document.documentElement.dataset.theme = S.theme;
  const top = $('.p-scroll')?.scrollTop ?? 0;
  $('#screen').innerHTML = screen();
  document.querySelectorAll('.p-in').forEach((e) => {
    e.style.height = 'auto';
    e.style.height = `${e.scrollHeight}px`;
  });
  $('.p-scroll').scrollTop = top;
  const row = (key, list) =>
    list
      .map(
        ([v, l]) =>
          `<button data-set="${key}" data-v="${v}" aria-pressed="${S[key] === v}">${l}</button>`,
      )
      .join('');
  const states = STATES.filter(([v]) => v !== 'empty' || isDoc());
  $('#ctl').innerHTML = [
    row('stage', STAGES),
    row('work', KINDS),
    row('show', states),
    row('theme', [
      ['light', '淺色'],
      ['dark', '深色'],
    ]),
  ]
    .map((r) => `<div>${r}</div>`)
    .join('');
}
function docRun(say, blocks, note, keep) {
  SHEET = null;
  RUN = { doc: say };
  let n = 0;
  const tick = () => {
    n += 1;
    TEXT = [...keep, ...blocks.slice(0, n)];
    draw();
    if (n < blocks.length) TIMER = setTimeout(tick, 600);
    else {
      RUN = null;
      NOTE = note;
      draw();
    }
  };
  draw();
  TIMER = setTimeout(tick, 600);
}

document.addEventListener('click', (e) => {
  const set = e.target.closest('[data-set]');
  if (set) {
    S[set.dataset.set] = set.dataset.v;
    if (set.dataset.set !== 'theme') reset();
    return draw();
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, f } = el.dataset;
  if (act === 'plat') P = el.dataset.p;
  else if (act === 'stage') {
    const keep = D;
    const at = P;
    S.stage = el.dataset.v;
    S.show = 'idle';
    reset();
    D = keep;
    if (at !== 'base' && P !== 'base') P = at;
  } else if (act === 'plan') SHEET = { kind: 'plan', all: todo(P).length === 0, off: new Set() };
  else if (act === 'doc') SHEET = { kind: 'doc' };
  else if (act === 'scope') SHEET.all = el.dataset.all === '1';
  else if (act === 'pick') {
    if (SHEET.off.has(el.dataset.k)) SHEET.off.delete(el.dataset.k);
    else SHEET.off.add(el.dataset.k);
  } else if (act === 'close') SHEET = null;
  else if (act === 'go' && (SEEN = true))
    return start(
      need(SHEET.all ? W.platforms : [P]).filter((x) => !SHEET.off.has(`${x.p}/${x.f}`)),
    );
  else if (act === 'yes') {
    SEEN = true;
    const { run } = SHEET;
    SHEET = null;
    return run();
  } else if (act === 'one') {
    const p = P;
    return gate(() => start([{ p, f }]), label(P, f).replace(/^AI /, ''));
  } else if (act === 'undo') {
    D[P][f] = D[P][f].before;
    LAST = null;
  } else if (act === 'undoall') {
    LAST.forEach((x) => {
      D[x.p][x.f] = D[x.p][x.f].before ?? D[x.p][x.f];
    });
    LAST = null;
  } else if (act === 'stop') {
    clearTimeout(TIMER);
    if (RUN.items) LAST = RUN.at > 0 ? RUN.items.slice(0, RUN.at) : null;
    else NOTE = '已停止，寫好的留著';
    RUN = null;
  } else if (act === 'frame') D[P].cover = { v: Number(el.dataset.i) };
  else if (act === 'draft') return docRun('正在起草', DOC.draft, 'AI 起草好了', []);
  else if (act === 'more')
    return gate(() => docRun('正在接著往下寫', DOC.more, MORE, TEXT), '往下寫');
  else if (act === 'docundo') {
    TEXT = blank() ? [] : DOC.article;
    NOTE = null;
  } else if (act === 'adapt') {
    S.stage = 'adapt';
    S.show = 'plan';
    reset();
  } else SHEET = null;
  draw();
});
document.addEventListener('input', (e) => {
  const f = e.target.dataset.in;
  if (f && !RUN) D[P][f] = { v: e.target.value };
});
if (Q.get('clean') === '1') document.body.classList.add('clean');
reset();
draw();
