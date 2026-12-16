// QC-268 適配: AI beside every field, one 補齊 for a platform or all of them, and the video's suggestions fitted to
// the platform in front. The window around it is the app's own DOM (app-snapshots/); this file draws the platform
// tabs, the form and the video's AI panel. Nothing is sent anywhere.
const { Q, toast } = window.QCP;
const { len, NAME, LIMIT, RATIO, fieldName, fieldsOf, WORKS, GEN, STILL, ANALYSIS } = window.AX;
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

// [value, label] of the demo cases; the first row is the main path, the second what can go wrong
const FLOW = [
  ['idle', '打開'],
  ['plan', '補齊前'],
  ['planall', '補齊全部平台'],
  ['run', '填充中'],
  ['done', '填好了'],
  ['menu', '欄位選單'],
  ['user', '手改過'],
  ['new', '視頻沒分析'],
  ['plannew', '先分析再填'],
];
const COND = [
  ['still', '仍超限'],
  ['timeout', '逾時'],
  ['quota', '額度用完'],
  ['unpriced', '費用未知'],
  ['noai', '沒設 AI'],
  ['offline', '離線'],
];
const pick = (key, list, fallback) => (list.includes(Q.get(key)) ? Q.get(key) : fallback);
const S = {
  work: pick('work', ['video', 'article'], 'video'),
  show: pick(
    'show',
    [...FLOW, ...COND].map((x) => x[0]),
    'idle',
  ),
  theme: window.QCP.theme,
};
let W, P, D, RUN, POP, ANALYZED, COND_NOW, TIMER, LAST, FOCUS;

// ---------------- the work's state ----------------
function reset() {
  clearTimeout(TIMER);
  W = WORKS[S.work];
  P = Q.get('platform') ?? (S.work === 'video' ? 'wechat_channels' : 'xiaohongshu');
  if (!W.platforms.includes(P)) P = W.platforms[0];
  D = {};
  for (const p of W.platforms)
    D[p] = {
      title: { v: W.title, mark: 'follow' },
      summary: { v: '', mark: null },
      tags: { v: [...W.tags], mark: 'follow' },
      cover: { v: S.work === 'article' ? 0 : null, mark: null },
    };
  RUN = null;
  POP = null;
  LAST = null;
  FOCUS = 'title';
  ANALYZED = !['new', 'plannew'].includes(S.show);
  COND_NOW = COND.some((c) => c[0] === S.show) ? S.show : null;
}
const text = (p, f) => D[p][f].v;
const size = (p, f) => (f === 'tags' ? D[p].tags.v.length : f === 'cover' ? 0 : len(text(p, f)));
const empty = (p, f) => (f === 'cover' ? D[p].cover.v === null : size(p, f) === 0);
const over = (p, f) => {
  const l = f === 'cover' ? null : LIMIT[p][f];
  return l === null ? 0 : Math.max(0, size(p, f) - l);
};
const todo = (p) => fieldsOf(p).filter((f) => empty(p, f) || over(p, f) > 0);
const unit = (f) => (f === 'tags' ? '個' : '字');
const busy = () => RUN !== null && RUN.at < RUN.items.length;
const off = () => COND_NOW === 'noai' || COND_NOW === 'offline';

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
    const el = x.p === P ? $(`[data-field="${x.f}"] textarea`) : null;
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
    return ['run', '補齊中'];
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
    return `<span class="ax-mark" title="AI 補齊不會動這一欄">${icon('lock', 11)}你改過</span>`;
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
  if (f === 'cover' && st !== 'write' && st !== 'wait' && !x.fail)
    left += `<span class="ax-src"><button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-act="na">AI 生成…</button><button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-act="na">上傳</button><button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-act="na">素材庫</button></span>`;
  const n = st === 'write' && run.part !== undefined ? len(run.part) : size(p, f);
  const hot = l !== null && n > l;
  const count =
    f === 'cover'
      ? `<span class="pd-count num">${RATIO[p].join(':')}</span>`
      : `<span class="pd-count num ${hot ? 'pd-count--over' : ''}">${hot ? icon('alertCircle', 12) : ''}${n}${l === null ? (f === 'tags' ? ' 個' : '') : ` / ${l}`}</span>`;
  return `<div class="ax-foot">${left}<span class="pd-card__grow"></span>${count}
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
    return `<textarea class="input pd-input${over(p, f) ? ' pd-input--over' : ''}${live}" data-in="summary" rows="3" aria-label="${fieldName(f, p)}" placeholder="${p === 'wechat_mp' ? '一兩句話講清楚這篇寫什麼' : '介紹這支作品，會顯示在標題下面'}">${esc(run?.part ?? x.v)}</textarea>`;
  if (f === 'tags')
    return `<div class="pd-tags${live}" role="group" aria-label="標籤">${x.v.map((t) => `<span class="pd-tag${x.before && !x.before.v.includes(t) ? ' ax-new' : ''}">#${esc(t)}<button type="button" class="pd-tag__x" aria-label="移除標籤 ${esc(t)}" data-act="untag" data-t="${esc(t)}">${icon('close', 10)}</button></span>`).join('')}<input class="pd-tags__input" data-in="tag" aria-label="輸入標籤" placeholder="新增" /></div>`;
  const [w, h] = RATIO[p];
  const pics = FRAMES[S.work];
  const box =
    x.v === null
      ? `<div class="ax-nocover${live}"><span>${run?.st === 'write' ? '正在看 8 格畫面…' : '還沒有封面'}</span></div>`
      : `<div class="ax-cover"><img src="${pics[x.v].src}" alt="目前的封面" style="aspect-ratio:${w}/${h}" /></div>`;
  return `${box}<div class="ax-strip" role="group" aria-label="${S.work === 'video' ? '視頻畫面' : '正文圖片'}">${pics
    .map(
      (fr, i) =>
        `<button type="button" class="ax-frame" aria-pressed="${x.v === i}" data-act="frame" data-i="${i}" aria-label="${fr.t ? `${fr.t} 的畫面` : `第 ${i + 1} 張`}"><img src="${fr.src}" alt="" />${fr.t ? `<span>${fr.t}</span>` : ''}</button>`,
    )
    .join('')}</div>
`;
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
  if (LAST?.quota)
    return b(
      'pd-note--warn',
      'alert',
      'Google Gemini 的額度用完了',
      `已填的 ${LAST.done.length} 項保留，還有 ${LAST.items.length - LAST.done.length} 項沒填。`,
      `<button type="button" class="btn btn--small" data-act="model">換模型</button><button type="button" class="btn btn--small" data-act="resume">${icon('retry', 12)}繼續填</button>`,
    );
  return '';
}
function form() {
  const n = todo(P).length;
  const rest = W.platforms.filter((p) => todo(p).length).length;
  const main = RUN
    ? `<button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" data-act="stop">${icon('close', 12)}<span class="ui-btn__label">停止</span></button>`
    : `<button type="button" class="ui-btn ui-btn--ai ui-btn--sm" id="ax-fill" data-act="plan" aria-haspopup="dialog" aria-expanded="${POP?.kind === 'plan'}" aria-keyshortcuts="Alt+Meta+E" title="${n || rest ? 'AI 補齊  ⌥⌘E' : '都填好了'}" ${off() || rest === 0 ? 'aria-disabled="true"' : ''}>${icon('spark', 14)}<span class="ui-btn__label">AI 補齊${n ? ` ${n} 項` : ''}</span></button>`;
  const own = ['title', 'tags'].includes(FOCUS);
  const f = fieldsOf(P).includes(FOCUS) ? FOCUS : 'title';
  return `<div class="pd-tools" role="toolbar" aria-label="平台欄位工具"><span class="pd-tools__field">${fieldName(f, P)}</span>
      ${own ? `<span class="pd-tools__rule" aria-hidden="true"></span><span class="pd-tools__label">來源</span><button type="button" class="ui-btn ui-btn--secondary ui-btn--sm pd-follow2" data-act="na">${D[P][f].mark === 'follow' ? '跟隨原稿' : '自訂'}${icon('chevronDown', 13)}</button>` : ''}
      <span class="pd-card__grow"></span>${main}
      <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" data-act="na">${icon('sync', 14)}<span class="ui-btn__label">同步到其他平台</span></button></div>
    <div class="pd-formhead ax-head"><div><h2 class="pd-formhead__title">發布資料</h2><p class="ax-line" role="status">${line(P)}</p></div>
      <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm pd-formhead__src" data-act="na">${icon('doc', 14)}查看原稿</button></div>
    ${banner()}
    ${fieldsOf(P)
      .map(
        (g) =>
          `<section class="pd-card ax-card" data-field="${g}" aria-label="${fieldName(g, P)}"><h3 class="pd-card__title">${fieldName(g, P)}</h3><div class="ax-col">${body(P, g)}${foot(P, g)}${g === 'title' ? offer(P) : ''}</div></section>`,
      )
      .join('')}
    <div class="pd-bodyrow"><h3 class="pd-card__title">正文</h3><span class="pd-bodyrow__note">跟隨原稿 · ${W.chars ?? 0} 字，在創作階段改</span></div>`;
}

// ---------------- the plan: what will be filled, from what, for how much ----------------
function planItems() {
  const ps = POP.all ? W.platforms : [P];
  return ps.flatMap((p) =>
    fieldsOf(p).map((f) => {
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
  if (f === 'summary') return p === 'wechat_mp' ? `寫一句，${l} 字內` : `寫一段，${l} 字內`;
  return `${l === null ? '' : `${l} ${unit(f)}內`}`;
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
  const source = !upload
    ? `<p class="ax-from"><b>參考</b><span>${S.work === 'video' ? '視頻分析結果、標題、標籤' : `正文 ${W.chars} 字、1 張圖、標題、標籤`}，送到${COND_NOW === 'unpriced' ? '你的 New API 中轉站' : ' Google Gemini'}</span></p>`
    : `<fieldset class="ax-how"><legend>AI 還沒看過這支視頻</legend>
        <label><input type="radio" name="how" data-how="video" ${POP.how !== 'text' ? 'checked' : ''} /><span><b>先看視頻再填</b><i>上傳整支視頻（${W.facts}）到 Google Gemini</i></span></label>
        <label><input type="radio" name="how" data-how="text" ${POP.how === 'text' ? 'checked' : ''} /><span><b>只照標題和標籤寫</b><i>不上傳視頻；內容會比較籠統，封面要自己選</i></span></label></fieldset>`;
  const viaVideo = upload && POP.how !== 'text';
  const cost =
    COND_NOW === 'unpriced'
      ? '費用無法預估'
      : viaVideo
        ? '預估最多 US$0.02'
        : `預估 US$${(0.0006 * chosen.length).toFixed(4)}`;
  const go = viaVideo ? `上傳並填 ${chosen.length} 項` : `開始填 ${chosen.length} 項`;
  return `<div class="ax-pop ax-plan" role="dialog" aria-label="AI 補齊">
    <div class="ax-plan__head"><b>AI 補齊</b><div class="seg ax-scope" role="group" aria-label="範圍"><button type="button" aria-pressed="${!POP.all}" data-act="scope" data-all="0">${NAME[P]}</button><button type="button" aria-pressed="${POP.all}" data-act="scope" data-all="1">全部平台</button></div></div>
    <div class="ax-plan__body">${groups}${source}</div>
    ${viaVideo ? `<label class="ax-ack"><input type="checkbox" data-ack ${POP.ack ? 'checked' : ''} />我了解視頻會上傳到 Google，並可能產生最多 US$0.02 的費用</label>` : ''}
    <div class="ax-plan__foot"><span class="num ${COND_NOW === 'unpriced' ? 'ax-warn' : ''}" ${COND_NOW === 'unpriced' ? 'title="中轉站沒有提供這個模型的價格，以中轉站計價為準"' : ''}>${cost}<i>${COND_NOW === 'unpriced' ? 'New API · deepseek-v4' : 'Gemini 3.8 Flash'}</i></span>
      <button type="button" class="ui-btn ui-btn--primary" data-act="go" data-go ${chosen.length === 0 || (viaVideo && !POP.ack) ? 'disabled' : ''}>${go}</button></div></div>`;
}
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
  const o = len(t) > l;
  const fit = f === 'title' && o ? (ANALYSIS.fitted[P][i] ?? null) : null;
  const used = D[P][f].mark === 'ai' && (D[P][f].v === t || (fit !== null && D[P][f].v === fit));
  const act = used
    ? `<span class="ax-used">${icon('check', 12)}已用</span><button type="button" class="link-btn ax-link" data-act="undo" data-f="${f}">撤銷</button>`
    : `<button type="button" class="btn btn--small" data-act="adopt" data-f="${f}" data-i="${i}" ${busy() || (o && off()) ? 'disabled' : ''}>${o ? `${icon('spark', 12)}縮到 ${l} 字再用` : `用在${NAME[P]}`}</button>`;
  return `<div class="ax-sugg"><p>${esc(t)}</p><div><span class="ax-ns">${counts(t, f)}</span>${act}</div></div>`;
}
function panel() {
  if (RUN?.analyze)
    return `<div class="ax-ai"><div class="ax-first"><span class="spin" aria-hidden="true"></span><b>正在看視頻…</b><p>通常 1 分鐘內。可以先做別的，看完會接著填。</p><button type="button" class="btn btn--small" data-act="stop">停止</button></div></div>`;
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
    <p class="ax-note">AI 可能看錯，發布前請對照視頻。<button type="button" class="link-btn ax-link" data-act="analyze">重新分析…</button></p></div>`;
}

// ---------------- draw ----------------
const FRAMES = { video: [], article: [] };
for (const [k, n] of [
  ['video', 'ai-adapt-video'],
  ['article', 'ai-adapt-article'],
]) {
  const t = document.createElement('template');
  t.innerHTML = SNAP[n].root;
  $$('.pd-strip img, .pd-thumb img', t.content).forEach((img, i) => {
    const src = img.getAttribute('src');
    if (!FRAMES[k].some((x) => x.src === src && k === 'article'))
      FRAMES[k].push({
        src,
        t: k === 'video' ? `0:${String(Math.round(1.3 + i * 2.63)).padStart(2, '0')}` : null,
      });
  });
}
function mount() {
  const snap = SNAP[S.work === 'video' ? 'ai-adapt-video' : 'ai-adapt-article'];
  window.QCP.htmlAttrs(snap);
  window.QCP.theme = S.theme;
  window.QCP.applyTheme();
  $('#root').innerHTML = snap.root;
  draw();
}
const pane = () => $('#root .tab-pane:not([hidden])');
function grow(el) {
  el.style.height = 'auto';
  el.style.height = `${Math.max(el.scrollHeight + 2, el.rows === 3 ? 108 : 34)}px`;
}
function draw() {
  const pd = $('.pd', pane());
  const keep = pd.scrollTop;
  const scroller = $$('.pv-split__body, .pv-stagebox, .pd', pane()).map((e) => [e, e.scrollTop]);
  $('.v2-platbar .pv-tabs', pane()).innerHTML = tabs();
  pd.innerHTML = form();
  $$('textarea', pd).forEach(grow);
  const ai = $('.side__pane .vw__side', pane());
  if (ai) {
    const sc = ai.scrollTop;
    ai.innerHTML = panel();
    ai.scrollTop = sc;
  }
  scroller.forEach(([e, t]) => {
    e.scrollTop = t;
  });
  pd.scrollTop = keep;
  pops();
  controls();
}
function pops() {
  const host = $('#portals');
  if (!POP) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML = POP.kind === 'plan' ? plan() : menu();
  const el = host.firstElementChild;
  const at =
    POP.kind === 'plan' ? $('#ax-fill') : $(`[data-field="${POP.f}"] [data-act="${POP.kind}"]`);
  if (!at) return;
  const r = at.getBoundingClientRect();
  const left =
    POP.kind === 'menu' ? at.parentElement.getBoundingClientRect().left : r.right - el.offsetWidth;
  el.style.left = `${Math.max(12, left)}px`;
  const below = r.bottom + 6;
  el.style.top = `${below + el.offsetHeight > innerHeight - 12 ? Math.max(12, r.top - el.offsetHeight - 6) : below}px`;
}
function controls() {
  const row = (list) =>
    list
      .map(([v, l]) => `<button data-v="${v}" aria-pressed="${S.show === v}">${l}</button>`)
      .join('');
  $('#c-show').innerHTML = row(
    FLOW.filter(([v]) => S.work === 'video' || !['new', 'plannew'].includes(v)),
  );
  $('#c-cond').innerHTML = row(COND);
  $$('[data-ctl="work"] button, [data-ctl="theme"] button').forEach((b) => {
    b.setAttribute('aria-pressed', String(S[b.parentElement.dataset.ctl] === b.dataset.v));
  });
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
  reset();
  const s = S.show;
  const fill = (p, f) => {
    D[p][f] = { v: produce(p, f), mark: 'ai', before: { ...D[p][f] } };
  };
  if (s === 'plan' || s === 'unpriced' || s === 'plannew') openPlan();
  if (s === 'planall') openPlan(true);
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
  if (s === 'done' || s === 'timeout' || s === 'quota' || s === 'still') {
    const items = need(P).map((x) => ({ ...x, st: 'done', before: { ...D[x.p][x.f] } }));
    items.forEach((x, i) => {
      if (s === 'timeout' && x.f === (fieldsOf(P).includes('summary') ? 'summary' : 'title')) {
        x.st = 'fail';
        D[x.p][x.f].fail = '60 秒沒有回應';
      } else if (s === 'quota' && i > 0) x.st = 'fail';
      else if (s === 'still' && x.f === 'title') {
        x.st = 'over';
        D[x.p].title.offer = STILL;
      } else fill(x.p, x.f);
    });
    LAST = { items, done: items.filter((x) => x.st === 'done'), quota: s === 'quota' };
  }
  mount();
}

// ---------------- clicks, keys, typing ----------------
document.addEventListener('click', (e) => {
  const ctl = e.target.closest('[data-ctl] button');
  if (ctl) {
    S[ctl.parentElement.dataset.ctl] = ctl.dataset.v;
    if (ctl.parentElement.dataset.ctl === 'work' && ['new', 'plannew'].includes(S.show))
      S.show = 'idle';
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
  } else if (act === 'scope') POP.all = el.dataset.all === '1';
  else if (act === 'go' && el.hasAttribute('data-go')) {
    const viaVideo = S.work === 'video' && !ANALYZED && POP.how !== 'text';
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
      POP.pick = new Map(fieldsOf(P).map((g) => [`${P}/${g}`, g === f]));
    } else return start([{ p: P, f, how: act === 'short' ? 'short' : null }]);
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
    if (act === 'model') toast('已換成 Claude（示意）');
    return start(LAST.items.filter((x) => x.st === 'fail').map(({ p, f: g }) => ({ p, f: g })));
  } else if (act === 'follow') {
    D[P][f] = { v: W.title, mark: 'follow' };
    POP = null;
  } else if (act === 'useoffer') {
    const b = { ...D[P].title, offer: undefined };
    D[P].title = { v: b.offer ?? STILL, mark: 'ai', before: b };
    LAST = null;
  } else if (act === 'untag')
    D[P].tags = { v: D[P].tags.v.filter((t) => t !== el.dataset.t), mark: 'user' };
  else if (act === 'frame') {
    const b = { ...D[P].cover };
    D[P].cover = { v: Number(el.dataset.i), mark: el.dataset.ai ? 'ai' : 'user', before: b };
  } else if (act === 'analyze') {
    openPlan();
    ANALYZED = false;
  } else if (act === 'adopt') {
    const i = Number(el.dataset.i);
    const t = f === 'title' ? ANALYSIS.titles[i] : ANALYSIS.descs[i];
    const v = len(t) > LIMIT[P][f] ? (ANALYSIS.fitted[P][i] ?? t) : t;
    const before = { ...D[P][f] };
    D[P][f] = { v, mark: 'ai', before };
    LAST = null;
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
  const el = $(`[data-field="${f}"] textarea`);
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
  if (e.altKey && e.metaKey && e.code === 'KeyE' && !off() && !RUN) {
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
addEventListener('resize', pops);
stage();
