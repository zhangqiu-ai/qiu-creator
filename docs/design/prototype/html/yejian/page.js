// QC-212 頁間 on the real v2 app: the app's DOM (app-snapshots/, captured by tools/app-capture.spec.ts) with the 頁間
// panel in the side panel's AI tab and the B motion (PHYS) on the real editor. Synthetic work; no service.
const PIDS = { xhs: 'xiaohongshu', wx: 'wechat_mp', dy: 'douyin', sph: 'wechat_channels' };
const sized = (svg, s) =>
  svg
    .replace(/width="16" height="16"/g, `width="${s}" height="${s}"`)
    .replace(/width:16px;height:16px/, `width:${s}px;height:${s}px`);
/** The app's PlatformIcon (packages/platform-icons), rendered by tools/sync.mjs. */
const picon = (k, s = 16) => sized(window.QC_ICONS.platforms[PIDS[k]], s);
/** The app's Icon (apps/mac Icon.tsx), rendered by tools/sync.mjs. */
const icon = (n, s = 16) => sized(window.QC_ICONS.icons[n], s);
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );
const seg = new Intl.Segmenter('zh-Hans', { granularity: 'grapheme' });
const gr = (s) => [...seg.segment(s)].map((x) => x.segment);
const len = (s) => gr(s).length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const Q = new URLSearchParams(location.search);
const ICON = {
  pen: icon('stageCreate', 14),
  check: icon('checkCircle'),
  warn: icon('alert'),
  err: icon('alertCircle'),
  info: icon('info'),
  loc: icon('follow', 14),
  undo: icon('undo', 14),
  chev: icon('chevronDown', 14),
  doc: icon('doc', 14),
  copy: icon('copy', 14),
  stop: icon('close', 14),
  spark: icon('spark', 14),
  down: icon('chevronDown', 14),
  more: icon('more'),
  send: icon('send'),
  x: icon('close', 12),
  img: icon('image', 14),
  sync: icon('sync', 14),
};

// ---------------- document model ----------------
const DOC0 = () => ({
  title: '阳台种番茄的第一个夏天',
  blocks: [
    {
      id: 'p1',
      k: 'p',
      s: [
        { id: 's1', t: '本文将完整介绍阳台种植番茄的全部流程。' },
        {
          id: 's2',
          t: '内容涵盖选种、育苗、移栽、施肥与授粉五个步骤，适用于朝南且日照充足的阳台环境。',
        },
      ],
    },
    { id: 'p1b', k: 'p', s: [{ id: 's3', t: '按照以下步骤操作，即可收获第一批番茄。' }] },
    { id: 'h2a', k: 'h2', s: [{ id: 'hh', t: '一、选种与育苗' }] },
    {
      id: 'p2',
      k: 'p',
      s: [
        { id: 's4', t: '三月中旬播种，第七天出芽，第二十天移进大盆。' },
        { id: 's5', t: '土用的是园艺店的营养土，混了三分之一的珍珠岩。' },
      ],
    },
    {
      id: 'p3',
      k: 'p',
      s: [
        {
          id: 's6',
          t: '五月第一次开花，我用棉签给每朵花授粉；第一批果子在六月底转红，那天早上我在阳台站了很久。',
        },
      ],
    },
    { id: 'h2b', k: 'h2', s: [{ id: 'hh2', t: '二、浇水与日照' }] },
    {
      id: 'p4',
      k: 'p',
      s: [
        { id: 's7', t: '阳台朝南，每天能晒到六个小时，浇水放在早上七点前，盛夏时傍晚再补一次。' },
      ],
    },
  ],
});
const FIELDS0 = () => ({
  xhs: {
    title: '阳台种番茄的第一个夏天，从播种到第一批红果子',
    tags: ['阳台种菜', '番茄'],
    cover: true,
  },
  wx: {
    title: '阳台种番茄的第一个夏天',
    summary: '三月播种，六月底收获第一批番茄：一份朝南阳台的种植记录。',
    tags: ['阳台种菜', '番茄', '城市园艺'],
    cover: true,
  },
});
/** Platform names, field names and the fields each platform has (adapt's form, 頁間's targets, the check). */
const PLN = { xhs: '小紅書', wx: '公眾號' };
const FLN = { title: '標題', summary: '摘要', tags: '標籤', cover: '封面' };
const FIELDS_OF = { xhs: ['title', 'tags', 'cover'], wx: ['title', 'summary', 'tags', 'cover'] };
/** The app's counts: 小紅書 title 20 and 公眾號 64 / 摘要 120 are reference limits (建議), tags up to 10. */
const LIMIT = { xhs: { title: 20, tags: 10 }, wx: { title: 64, summary: 120, tags: 10 } };
const fkey = (plat, f) => plat + f[0].toUpperCase() + f.slice(1);
const ACCOUNT = '阳台小记';
const REWRITE = {
  s3: '照着做，夏天就能吃到番茄。',
  p1: ['今年春天，我在六平米的阳台上种了四棵番茄。', '到六月底，第一批果子红了。'],
  xhsTitle: '阳台种番茄的第一个夏天：从播种到红果',
  wxTitle: '阳台番茄的第一个夏天',
  wxSummary: '三月播种，六月底收获：朝南阳台的番茄记录。',
  xhsTags: ['城市园艺', '新手种菜'],
};
const BODY_LEN = 192; // the app's count for this body; follows edits via bodyLen()
let DOC0_LEN = 0;
function docLen() {
  return S.doc.blocks.reduce((n, b) => n + len(b.s.map((x) => x.t).join('')), 0);
}
function bodyLen() {
  return BODY_LEN + docLen() - DOC0_LEN;
}

/** 頁間 itself: moved into the side panel on every render, kept out of the DOM when another tab is in front */
const YJ = document.getElementById('yj');

// ---------------- state ----------------
const S = {
  stage: Q.get('stage') || 'create',
  motion: Q.get('motion') || 'B',
  name: Q.get('name') || '頁間',
  reduce: Q.get('reduce') === '1',
  theme: Q.get('theme') === 'dark' ? 'dark' : 'light',
  /** the side panel: open or closed (⌥⌘0), and which tab is in front (頁間 is the AI tab) */
  side: Q.get('side') !== 'none',
  sideTab: Q.get('side') === '歷史' || Q.get('side') === '素材' ? Q.get('side') : 'AI',
  lat: Q.get('lat') || 'normal',
  out: 'ok',
  plat: Q.get('plat') === 'wx' ? 'wx' : 'xhs',
  /** adapt: the field in focus on each platform; 頁間's target follows it */
  field: { xhs: Q.get('field') || 'title', wx: 'title' },
  /** per field: who wrote it last ('ai' with the result card's id, 'user', 'follow') */
  marks: { xhsTitle: { by: 'user' }, xhsTags: { by: 'user' } },
  /** adapt: 原稿參考 open */
  ref: false,
  /** 公眾號 account connected (傳到草稿箱 needs one; the app's only blocking check here) */
  account: Q.get('account') === '1',
  doc: DOC0(),
  fields: FIELDS0(),
  thread: [],
  job: null,
  target: 'auto',
  pop: null,
  confirm: null,
  away: false,
  unread: false,
};
let uid = 0;
DOC0_LEN = docLen();
const nid = () => 'm' + ++uid;

function targets() {
  const st = S.stage;
  if (st === 'create')
    return [
      { k: 'sel', label: '原稿 · 選取', n: null, dis: true, note: '先在正文選一段' },
      { k: lastS(), label: '原稿 · 開場末句', n: len(sentText(lastS())) },
      { k: 'p1', label: '原稿 · 開場', n: blockLen('p1') },
      { k: 'full', label: '原稿 · 全文', n: bodyLen() },
    ];
  if (st === 'adapt')
    return [
      ...FIELDS_OF[S.plat].map((f) => fieldTarget(S.plat, f)),
      { k: 'all', label: '四個平台 · 發布資料', n: null },
    ];
  return [
    { k: `${S.plat}Pub`, label: `${PLN[S.plat]} · 當前版本`, n: null, plat: S.plat },
    { k: 'pubAll', label: '四個平台 · 當前版本', n: null },
  ];
}
function fieldTarget(plat, f) {
  const v = S.fields[plat][f];
  return {
    k: fkey(plat, f),
    label: `${PLN[plat]} · ${FLN[f]}`,
    n: f === 'cover' ? null : Array.isArray(v) ? v.length : len(v),
    unit: f === 'tags' ? ' 個' : undefined,
    plat,
  };
}
function curTarget() {
  const ts = targets();
  if (S.target !== 'auto') {
    const t = ts.find((x) => x.k === S.target);
    if (t) return t;
  }
  if (S.stage === 'create') return ts[1];
  if (S.stage === 'adapt') return fieldTarget(S.plat, S.field[S.plat]);
  return ts[0];
}
function lastS() {
  const b = S.doc.blocks.find((x) => x.id === 'p1b');
  return b.s[b.s.length - 1].id;
}
function sentText(id) {
  for (const b of S.doc.blocks) for (const s of b.s) if (s.id === id) return s.t;
  return '';
}
function blockLen(id) {
  const b = S.doc.blocks.find((x) => x.id === id);
  return b ? len(b.s.map((s) => s.t).join('')) : 0;
}

// ---------------- render: the app (snapshots of the real v2 app) ----------------
// Each stage is the app's own DOM for this work (app-snapshots/*.js). The prototype only swaps that DOM, puts the
// 頁間 panel into the side panel's AI tab, writes the body and fields from S, and wires the stage controls.
const XHS_TITLE0 = FIELDS0().xhs.title;
const PUB_BODY0 = 227; // the publish check's body count for this work, as the app shows it
const STAGES = ['create', 'adapt', 'publish'];
const NEXT = { create: 'adapt', adapt: 'publish', publish: 'publish' };
function snapName() {
  if (S.stage === 'create')
    return !S.side && window.QC_SNAP['edit-create'] ? 'edit-create' : 'create';
  const wx = `${S.stage}-wx`;
  return S.plat === 'wx' && window.QC_SNAP[wx] ? wx : S.stage;
}
function pane() {
  return document.querySelector('#root .tab-pane:not([hidden])');
}
function applyTheme() {
  const de = document.documentElement;
  de.dataset.theme = S.theme;
  window.QCP.theme = S.theme; // links to the other pages keep it
  de.dataset.motion = reduce() ? 'off' : 'on';
  de.classList.toggle('reduce', reduce());
}
function textNodes(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out = [];
  while (w.nextNode()) out.push(w.currentNode);
  return out;
}
function renderStage() {
  const snap = window.QC_SNAP[snapName()];
  const de = document.documentElement;
  for (const [k, v] of Object.entries(snap.html))
    if (k !== 'data-theme' && k !== 'data-motion' && k !== 'class') de.setAttribute(k, v);
  applyTheme();
  $('#yjHome').appendChild(YJ); // keep the panel (and its conversation) out of the DOM being replaced
  $('#root').innerHTML = snap.root;
  const p = pane();
  // a picture of the app: its own fields do not take input (the 頁間 composer does)
  p.querySelectorAll('textarea, input').forEach((e) => {
    e.readOnly = true;
    e.tabIndex = -1;
  });
  // 頁間 stays in #yjHome while the panel is closed or another tab is in front
  if (S.side && S.sideTab === 'AI') mountPanel(p);
  else if (S.side) joinSide(p);
  // body: the same paragraphs the app renders, one span per sentence so 頁間 can mark and rewrite a sentence
  p.querySelectorAll('.qc-md-editor__content').forEach((ed) => {
    ed.innerHTML = S.doc.blocks
      .map((b) => {
        const tag = b.k === 'h2' ? 'h2' : 'p';
        return `<${tag} dir="auto" data-b="${b.id}">${b.s.map((s) => `<span class="tgt" data-s="${s.id}" data-lexical-text="true">${esc(s.t)}</span>`).join('')}</${tag}>`;
      })
      .join('');
  });
  if (S.stage === 'create') {
    const host = p.querySelector('section.editor__doc');
    if (host) host.id = 'edScroll';
  }
  if (S.stage === 'adapt') renderAdaptCenter(p);
  if (S.stage === 'publish') renderPublishCenter(p);
  // the xiaohongshu title wherever the app shows it (platform bar, phone preview)
  if (S.fields.xhs.title !== XHS_TITLE0)
    textNodes(p).forEach((n) => {
      if (n.nodeValue.includes(XHS_TITLE0))
        n.nodeValue = n.nodeValue.replace(XHS_TITLE0, S.fields.xhs.title);
    });
  renderTabs(p);
  const side = p.querySelector('section.side');
  if (side && !S.side) side.remove();
  // QC-212 direction: 適配 and 發布 are two columns, the workspace and a docked 頁間; nothing is covered.
  // Narrower than 960 the app's drawer rule stays.
  if (
    side?.isConnected &&
    S.side &&
    S.stage !== 'create' &&
    docks() &&
    side.classList.contains('side--drawer')
  ) {
    side.classList.remove('side--drawer');
    side.classList.add('yj-docked');
    side.style.width = '380px';
  }
  window.QCP.recentreCroppers(p);
  p.querySelector('.v2-modebar__side')?.setAttribute('aria-pressed', String(S.side));
  wireApp(p);
  renderStatus();
}
function mountPanel(p) {
  const sidePane = p.querySelector('section.side .side__pane');
  if (!sidePane) return;
  sidePane.replaceChildren(YJ);
  // the AI tab is 頁間 now: same tab, its name instead of "AI"
  const tab = p.querySelector('section.side .side__tab');
  if (tab) {
    textNodes(tab).forEach((t) => {
      if (t.nodeValue.trim() === 'AI') t.nodeValue = S.name;
    });
    tab.dataset.tip = `${S.name}  ⌃⌘1`;
    const ind = p.querySelector('section.side .side__ind');
    if (ind)
      for (const prop of [...ind.style])
        if (prop.includes('width')) ind.style.setProperty(prop, `${tab.offsetWidth}px`);
  }
}
/** 歷史 and 素材: the panel the app draws for that tab (captured on 創作), in this stage's side slot. */
function joinSide(p) {
  const side = p.querySelector(':scope > section.side');
  const snap = window.QC_SNAP[S.sideTab === '歷史' ? 'edit-history' : 'edit-media'];
  if (!side || !snap) return;
  const t = document.createElement('template');
  t.innerHTML = snap.root;
  const src = t.content.querySelector('.tab-pane:not([hidden]) > section.side');
  if (!src) return;
  src.className = side.className.includes('side--drawer') ? side.className : 'side side--open';
  side.replaceWith(src);
  const tab = src.querySelector('.side__tab');
  if (tab)
    textNodes(tab).forEach((n) => {
      if (n.nodeValue.trim() === 'AI') n.nodeValue = S.name;
    });
}
function wireApp(p) {
  // stage fan: the sector under the pointer (創作 on top, 發布 at the bottom), the face itself goes to the next stage
  const hit = document.querySelector('#root .v2-fan__hit');
  if (hit)
    hit.addEventListener('click', (e) => {
      e.preventDefault();
      const r = hit.getBoundingClientRect();
      const dx = e.clientX - r.left,
        dy = r.bottom - e.clientY;
      if (Math.hypot(dx, dy) < 48)
        return setStage({ create: 'adapt', adapt: 'publish', publish: 'create' }[S.stage]);
      const a = (Math.atan2(dy, dx) * 180) / Math.PI;
      setStage(a > 60 ? 'create' : a > 30 ? 'adapt' : 'publish');
    });
  p.querySelector('.v2-modebar__primary')?.addEventListener('click', () => setStage(NEXT[S.stage]));
  // the rest of the app is the other prototype page (app/): the sidebar and the side panel's other tabs
  document.querySelectorAll('#root nav[aria-label="主導航"] button').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const t = window.QCP.navTarget(window.QCP.nameOf(b));
      if (!t) return window.QCP.toast(`原型沒有畫「${window.QCP.nameOf(b).replace(/⌘N$/, '')}」`);
      location.href = window.QCP.href(
        'app/index.html',
        t.palette ? { palette: '1' } : { view: t.view },
      );
    }),
  );
  p.querySelectorAll('section.side .side__tab').forEach((t) => {
    const name = window.QCP.nameOf(t).replace(/\s.*$/, '');
    const to = name === 'AI' || name === S.name ? 'AI' : name;
    t.addEventListener('click', (e) => {
      e.preventDefault();
      if (to !== 'AI' && to !== '歷史' && to !== '素材')
        return window.QCP.toast(`原型沒有畫「${name}」`);
      if (to === S.sideTab) return;
      S.sideTab = to;
      renderStageKeep();
    });
  });
  p.querySelector('.v2-modebar__side')?.addEventListener('click', () => {
    S.side = !S.side;
    renderStageKeep();
  });
  const tabs = [...p.querySelectorAll('.v2-platbar .pv-tab')];
  tabs.forEach((b, i) => {
    const k = ['xhs', 'wx', 'dy', 'sph'][i];
    const ok = S.stage === 'adapt' ? k === 'xhs' || k === 'wx' : k === 'xhs';
    if (!ok) {
      b.title = '原型只示範小紅書與公眾號';
      return;
    }
    b.addEventListener('click', () => {
      if (S.plat === k) return;
      S.plat = k;
      S.target = 'auto';
      renderStage();
      renderComposer();
    });
  });
}
function renderStatus() {
  // The prototype's one writer of the app's status bar. No platform tags or per-platform counts in any stage (user,
  // 2026-12-05): the app's publish stage still shows one (「小紅書 · N 項建議 · 0 項阻塞」), so it is taken out here.
  const p = pane();
  if (!p) return;
  const bar = p.querySelector('footer.v2-status');
  if (!bar) return;
  if (S.stage === 'create') {
    const n = bar.querySelector('.v2-status__left .num');
    if (n) n.textContent = `${bodyLen().toLocaleString()} 字`;
  }
  bar.querySelector('.v2-status__now')?.remove();
}

// ---------------- adapt and publish: two columns (center + 頁間) ----------------
// QC-212 direction (評估稿「一篇作品怎麼用」, 2026-12-05): 適配 edits this platform's publish data in the center, the
// original is a reference you open; 發布 is the platform preview, and its check is 頁間's 「檢查發布」 card.

/** The app's publish check for a platform (packages/contracts/src/publish-check.ts), on the prototype's fields. */
function checkFor(plat) {
  const f = S.fields[plat];
  const L = LIMIT[plat];
  const items = [];
  const tn = len(f.title);
  items.push(
    tn > L.title
      ? { f: 'title', lv: 'sug', name: '標題', d: `超出建議 ${tn - L.title} 字（建議，不阻擋）` }
      : { f: 'title', lv: 'ok', name: '標題', d: `${tn} 字` },
  );
  if (plat === 'wx') {
    const sn = len(f.summary);
    items.push(
      sn > L.summary
        ? {
            f: 'summary',
            lv: 'sug',
            name: '摘要',
            d: `超出建議 ${sn - L.summary} 字（建議，不阻擋）`,
          }
        : { f: 'summary', lv: 'ok', name: '摘要', d: `${sn} 字` },
    );
  }
  items.push(
    f.cover
      ? { f: 'cover', lv: 'ok', name: '封面', d: '已填寫' }
      : { f: 'cover', lv: plat === 'wx' ? 'block' : 'sug', name: '封面', d: '還沒填' },
  );
  items.push(
    f.tags.length > L.tags
      ? {
          f: 'tags',
          lv: 'sug',
          name: '標籤',
          d: `${f.tags.length} 個，超出建議 ${f.tags.length - L.tags} 個`,
        }
      : { f: 'tags', lv: 'ok', name: '標籤', d: `${f.tags.length} 個` },
  );
  items.push({
    f: 'body',
    lv: 'ok',
    name: '正文',
    d: `已填寫 · ${PUB_BODY0 + docLen() - DOC0_LEN} 字`,
  });
  if (plat === 'wx')
    items.push(
      S.account
        ? { f: 'account', lv: 'ok', name: '帳號', d: `已連接「${ACCOUNT}」` }
        : { f: 'account', lv: 'block', name: '帳號', d: '還沒連接公眾號（傳到草稿箱要先連接）' },
    );
  return {
    items,
    sug: items.filter((x) => x.lv === 'sug').length,
    block: items.filter((x) => x.lv === 'block').length,
  };
}
/** 「n/m 已填」 as the app counts it (全部已填 when every field is filled). */
function fillState(plat) {
  const fs = FIELDS_OF[plat];
  const n = fs.filter((f) => {
    const v = S.fields[plat][f];
    return Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v.trim() !== '' : !!v;
  }).length;
  return n === fs.length ? '全部已填' : `${n}/${fs.length} 已填`;
}
const COVER = 'media/cover-tomato.jpg';
/** Docked side panel at 960 and wider (QC-214: nothing is covered); narrower, the drawer rule. */
const docks = () => window.innerWidth >= 960;

function markHTML(plat, f) {
  const k = fkey(plat, f);
  const m = S.marks[k];
  if (m?.by === 'ai')
    return `<span class="yj-fm yj-fm--ai">${ICON.spark}AI 填入</span><span class="yj-fm__dot">·</span><button class="link-btn yj-fm__undo" data-act="undo" data-id="${m.id}">撤銷</button>`;
  if (m?.by === 'user') return `<span class="yj-fm">${ICON.pen}已手改</span>`;
  if (m?.by === 'follow') return `<span class="yj-fm">跟隨原稿</span>`;
  return '';
}
function countHTML(plat, f) {
  const v = S.fields[plat][f];
  const L = LIMIT[plat][f];
  if (f === 'cover') return plat === 'wx' ? '2.35:1' : '3:4';
  const n = Array.isArray(v) ? v.length : len(v);
  return `<span class="num ${L && n > L ? 'yj-over' : ''}">${n} / ${L}</span>`;
}
function fieldHTML(plat, f) {
  const k = fkey(plat, f);
  const v = S.fields[plat][f];
  const on = S.field[plat] === f;
  let cell = '';
  if (f === 'title' || f === 'summary')
    cell = `<div class="input yj-in yj-in--${f}" contenteditable="plaintext-only" role="textbox" aria-multiline="${f === 'summary'}" aria-label="${PLN[plat]}${FLN[f]}" data-k="${k}" spellcheck="false"><span class="tgt" data-s="${k}">${esc(v)}</span></div>`;
  if (f === 'tags')
    cell = `<div class="pd-tags yj-tags" role="group" aria-label="${PLN[plat]}標籤" data-s="${k}">${v
      .map(
        (t, i) =>
          `<span class="pd-tag ${S.newTags?.includes(t) ? 'yj-tag--new' : ''}">#${esc(t)}<button class="pd-tag__x" aria-label="移除標籤 ${esc(t)}" data-tag="${i}">${ICON.x}</button></span>`,
      )
      .join(
        '',
      )}<input class="pd-tags__input yj-tags__in" aria-label="新增標籤" placeholder="新增" data-k="${k}" /></div>`;
  if (f === 'cover')
    cell = `<div class="yj-cover" data-s="${k}"><img class="yj-cover__img yj-cover__img--${plat}" src="${COVER}" alt="封面：阳台上的四颗番茄" /><div class="yj-cover__acts"><button class="ui-btn ui-btn--secondary ui-btn--sm" data-cover="change">${ICON.img}更換封面</button><span class="yj-cover__hint">從正文圖片、素材庫或上傳</span></div></div>`;
  return `<div class="yj-row ${on ? 'yj-row--on' : ''}" data-f="${f}"><div class="yj-lab">${FLN[f]}</div><div class="yj-cell">${cell}<div class="yj-sub"><span class="yj-sub__mark">${markHTML(plat, f)}</span><span class="sp"></span><span class="yj-sub__cnt">${countHTML(plat, f)}</span></div></div></div>`;
}
/** 平台欄位工具: what the 原稿 format toolbar was, for the field in focus. */
function toolsHTML(plat) {
  const f = S.field[plat];
  const k = fkey(plat, f);
  const src =
    f === 'summary'
      ? '<span class="yj-ftool__note">摘要不跟隨原稿</span>'
      : `<button class="ui-btn ui-btn--secondary ui-btn--sm yj-src" aria-haspopup="menu" data-src="${k}">${S.marks[k]?.by === 'follow' ? '跟隨原稿' : '自訂'}${ICON.chev}</button>`;
  const v = S.fields[plat][f];
  const L = LIMIT[plat][f];
  const n = Array.isArray(v) ? v.length : typeof v === 'string' ? len(v) : null;
  const cnt =
    n === null
      ? `<span class="yj-ftool__note">${plat === 'wx' ? '2.35:1' : '3:4'} · 已裁切</span>`
      : `<span class="yj-ftool__cnt num ${n > L ? 'yj-over' : ''}">${n} / ${L}${f === 'tags' ? ' 個' : ' 字'}${n > L ? ` · 超出建議 ${n - L}` : ''}</span>`;
  return `<span class="yj-ftool__ttl">${picon(plat, 14)}${PLN[plat]} · ${FLN[f]}</span><span class="yj-ftool__rule"></span><span class="yj-ftool__lab">來源</span>${src}<span class="yj-ftool__rule"></span>${cnt}<span class="sp"></span><button class="ui-btn ui-btn--ghost ui-btn--sm yj-sync" data-sync="${k}">${ICON.sync}同步到其他平台</button>`;
}
function refHTML() {
  return `<div class="yj-ref" id="yjRef" ${S.ref ? '' : 'hidden'}><div class="yj-ref__h"><b>${esc(S.doc.title)}</b><span class="sp"></span><span class="yj-ftool__note">唯讀 · ${bodyLen().toLocaleString()} 字</span><button class="link-btn" data-act="editSrc">在創作編輯原稿</button></div>${S.doc.blocks
    .map((b) =>
      b.k === 'h2' ? `<h4>${esc(b.s[0].t)}</h4>` : `<p>${esc(b.s.map((x) => x.t).join(''))}</p>`,
    )
    .join('')}</div>`;
}
function renderAdaptCenter(p) {
  const stage = p.querySelector(':scope > .v2-stage');
  if (!stage) return;
  p.querySelector(':scope > main.page')?.remove();
  stage.style.gridColumn = '1 / 3';
  // the app's 適配動作 (AI 智能完善, 同步到其他平台): AI moves into 頁間, sync into the field tools
  p.querySelector('.v2-adapt-acts')?.remove();
  const plat = S.plat;
  stage.innerHTML = `<div class="yj-ad">
    <div class="yj-ftool" role="toolbar" aria-label="平台欄位工具" id="yjTools">${toolsHTML(plat)}</div>
    <div class="yj-ad__scroll" id="edScroll"><div class="yj-ad__in">
      <div class="yj-ad__h"><h2>發布資料</h2><button class="ui-btn ui-btn--secondary ui-btn--sm" id="refBtn" aria-expanded="${S.ref}" aria-controls="yjRef">${ICON.doc}${S.ref ? '收起原稿' : '查看原稿'}</button></div>
      ${refHTML()}
      ${FIELDS_OF[plat].map((f) => fieldHTML(plat, f)).join('')}
      <div class="yj-row yj-row--quiet"><div class="yj-lab">正文</div><div class="yj-cell"><span class="yj-ftool__note">跟隨原稿 · ${bodyLen().toLocaleString()} 字，在創作階段改</span></div></div>
    </div></div></div>`;
  wireAdapt(stage, plat);
}
function setField(plat, f, render = true) {
  if (S.field[plat] === f && !render) return;
  S.field[plat] = f;
  S.target = 'auto';
  const tools = $('#yjTools');
  if (tools) tools.innerHTML = toolsHTML(plat);
  document
    .querySelectorAll('.yj-row[data-f]')
    .forEach((r) => r.classList.toggle('yj-row--on', r.dataset.f === f));
  wireTools(plat);
  renderComposer();
}
function wireTools(plat) {
  const t = $('#yjTools');
  if (!t) return;
  t.querySelector('.yj-src')?.addEventListener('click', (e) => openSrcMenu(e.currentTarget, plat));
  t.querySelector('.yj-sync')?.addEventListener('click', (e) => openSyncPop(e.currentTarget, plat));
}
function refreshField(plat, f) {
  const row = document.querySelector(`.yj-row[data-f="${f}"]`);
  if (!row) return;
  row.querySelector('.yj-sub__mark').innerHTML = markHTML(plat, f);
  row.querySelector('.yj-sub__cnt').innerHTML = countHTML(plat, f);
  $('#yjTools').innerHTML = toolsHTML(plat);
  wireTools(plat);
  renderComposer();
  renderTabs(pane());
}
function wireAdapt(stage, plat) {
  stage
    .querySelectorAll('.yj-row[data-f]')
    .forEach((r) => r.addEventListener('focusin', () => setField(plat, r.dataset.f, false)));
  stage
    .querySelectorAll('.yj-row[data-f]')
    .forEach((r) => r.addEventListener('pointerdown', () => setField(plat, r.dataset.f, false)));
  // typing writes the field (no AI): it is now 已手改
  stage.querySelectorAll('.yj-in').forEach((el) =>
    el.addEventListener('input', () => {
      if (S.job) return;
      const fk = fieldOf(el.dataset.k);
      S.fields[fk.plat][fk.f] = el.textContent.replace(/\n/g, ' ');
      S.marks[el.dataset.k] = { by: 'user' };
      refreshField(fk.plat, fk.f);
    }),
  );
  stage.querySelectorAll('.yj-in').forEach((el) =>
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && el.classList.contains('yj-in--title'))
        e.preventDefault();
    }),
  );
  stage.querySelectorAll('.pd-tag__x').forEach((b) =>
    b.addEventListener('click', () => {
      S.fields[plat].tags.splice(Number(b.dataset.tag), 1);
      S.marks[fkey(plat, 'tags')] = { by: 'user' };
      renderStageKeep();
      setField(plat, 'tags');
    }),
  );
  stage.querySelector('.yj-tags__in')?.addEventListener('keydown', (e) => {
    const v = e.currentTarget.value.trim().replace(/^#/, '');
    if (e.key === 'Enter' && !e.isComposing && v) {
      e.preventDefault();
      if (!S.fields[plat].tags.includes(v)) S.fields[plat].tags.push(v);
      S.marks[fkey(plat, 'tags')] = { by: 'user' };
      renderStageKeep();
      setField(plat, 'tags');
      document.querySelector('.yj-tags__in')?.focus();
    }
  });
  stage
    .querySelector('[data-cover="change"]')
    ?.addEventListener('click', () =>
      announce('原型：更換封面沿用 App 的封面來源（正文圖片、AI 生成、上傳、素材庫）'),
    );
  stage.querySelector('#refBtn')?.addEventListener('click', () => {
    S.ref = !S.ref;
    renderStageKeep();
  });
  stage.querySelector('[data-act="editSrc"]')?.addEventListener('click', () => setStage('create'));
  // 「AI 填入 · 撤銷」 next to the field is the same undo as the result card's 復原
  stage
    .querySelectorAll('.yj-fm__undo')
    .forEach((b) => b.addEventListener('click', () => act('undo', b.dataset)));
  wireTools(plat);
}
function openSrcMenu(btn, plat) {
  closeFieldPop();
  const k = btn.dataset.src;
  const fk = fieldOf(k);
  const follow = S.marks[k]?.by === 'follow';
  const pop = document.createElement('div');
  pop.className = 'yj-fpop';
  pop.setAttribute('role', 'menu');
  pop.innerHTML = `<button role="menuitemradio" aria-checked="${follow}" data-v="follow">跟隨原稿<span>${fk.f === 'title' ? esc(S.doc.title) : '作品的' + FLN[fk.f]}</span></button><button role="menuitemradio" aria-checked="${!follow}" data-v="own">自訂<span>這個平台自己的${FLN[fk.f]}</span></button>`;
  placePop(pop, btn);
  pop.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.v === 'follow') {
        if (fk.f === 'title') S.fields[plat].title = S.doc.title;
        if (fk.f === 'tags') S.fields[plat].tags = ['阳台种菜', '番茄'];
        S.marks[k] = { by: 'follow' };
      } else if (S.marks[k]?.by === 'follow') S.marks[k] = { by: 'user' };
      closeFieldPop();
      renderStageKeep();
      setField(plat, fk.f);
    }),
  );
  pop.querySelector('button')?.focus();
}
function openSyncPop(btn, plat) {
  closeFieldPop();
  const fk = fieldOf(btn.dataset.sync);
  const others = ['xhs', 'wx', 'dy', 'sph'].filter((x) => x !== plat);
  const name = { xhs: '小紅書', wx: '公眾號', dy: '抖音', sph: '視頻號' };
  const pop = document.createElement('div');
  pop.className = 'yj-fpop yj-fpop--sync';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '同步到其他平台');
  pop.innerHTML = `<div class="yj-fpop__h">把${PLN[plat]}的${FLN[fk.f]}同步到</div>${others
    .map(
      (o) =>
        `<label><input type="checkbox" ${o === 'dy' || o === 'sph' ? 'checked' : ''} />${picon(o, 14)}${name[o]}</label>`,
    )
    .join(
      '',
    )}<div class="yj-fpop__note">預設只填空白欄位；已有內容的逐項比較，你選保留或替換。同步前留快照。</div><div class="yj-fpop__acts"><button class="ui-btn ui-btn--secondary ui-btn--sm" data-x="no">取消</button><button class="ui-btn ui-btn--primary ui-btn--sm" data-x="ok">同步</button></div>`;
  placePop(pop, btn, true);
  pop.querySelector('[data-x="no"]').addEventListener('click', closeFieldPop);
  pop.querySelector('[data-x="ok"]').addEventListener('click', () => {
    closeFieldPop();
    announce(`已把${PLN[plat]}的${FLN[fk.f]}同步到其他平台的空白欄位（原型示意）`);
  });
}
function placePop(pop, btn, right = false) {
  const r = btn.getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  if (right) pop.style.right = `${window.innerWidth - r.right}px`;
  else pop.style.left = `${r.left}px`;
  document.body.appendChild(pop);
  setTimeout(() => document.addEventListener('pointerdown', outsideFieldPop), 0);
}
function outsideFieldPop(e) {
  if (!e.target.closest('.yj-fpop')) closeFieldPop();
}
function closeFieldPop() {
  document.querySelectorAll('.yj-fpop').forEach((e) => e.remove());
  document.removeEventListener('pointerdown', outsideFieldPop);
}
/** Go to a field of a platform in 適配, focus it and flash it. */
function goField(plat, f) {
  closeFieldPop();
  const moved = S.stage !== 'adapt' || S.plat !== plat;
  S.stage = 'adapt';
  S.plat = plat;
  S.field[plat] = f;
  S.target = 'auto';
  syncCtl();
  if (moved) renderStage();
  else renderStageKeep();
  renderComposer();
  const row = document.querySelector(`.yj-row[data-f="${f}"]`);
  if (!row) return;
  row.scrollIntoView({ block: 'center' });
  row.classList.remove('flash');
  void row.offsetWidth;
  row.classList.add('flash');
  const focusable = row.querySelector('.yj-in, .yj-tags__in, button');
  focusable?.focus({ preventScroll: true });
}
/** 發布: 定位 shows the item in the preview; items the preview does not show go to their field. */
function locItem(plat, f) {
  if (S.stage !== 'publish' || S.plat !== plat || f === 'body' || f === 'summary') {
    if (f === 'body') return goTo('p1');
    return goField(plat, f);
  }
  const p = pane();
  const el =
    f === 'title'
      ? [...p.querySelectorAll('.pv-phone *')].find(
          (e) =>
            e.children.length === 0 && e.textContent.includes(S.fields[plat].title.slice(0, 8)),
        )
      : f === 'cover'
        ? p.querySelector('.pv-phone .yj-phcover, .pv-phone .ph-img')
        : p.querySelector('.pv-phone');
  const box = el?.closest('.ph-card, .ph-note, [class*="ph-"]') || el;
  if (!box) return goField(plat, f);
  box.scrollIntoView({ block: 'center' });
  box.classList.remove('yj-loc');
  void box.offsetWidth;
  box.classList.add('yj-loc');
}
async function fieldJob(plat, f, cmd) {
  const k = fkey(plat, f);
  if (S.stage !== 'adapt' || S.plat !== plat) goField(plat, f);
  else setField(plat, f);
  return runBodyJob({ t: k, cmd, label: `${PLN[plat]} · ${FLN[f]}`, newText: REWRITE[k], plat });
}
/** 補標籤: two tags added to the field (AI 填入 · 撤銷 next to it, 復原 on the card). */
async function tagsJob(plat) {
  const k = fkey(plat, 'tags');
  if (S.stage !== 'adapt' || S.plat !== plat) goField(plat, 'tags');
  else setField(plat, 'tags');
  const stRow = {
    k: 'st',
    id: nid(),
    t: '正在補標籤',
    tg: `${PLN[plat]} · 標籤`,
    btn: ['停止', 'stop'],
  };
  S.thread.push(stRow);
  S.forceBottom = true;
  renderThread();
  S.job = { id: stRow.id, stopped: false };
  const t0 = performance.now();
  while (performance.now() - t0 < LAT[S.lat]) {
    await sleep(40);
    if (S.job.stopped) break;
  }
  const stopped = S.job.stopped;
  S.job = null;
  S.thread.splice(S.thread.indexOf(stRow), 1);
  if (stopped) {
    S.thread.push({ k: 'st', id: nid(), t: '已停止，標籤沒有改動', tg: `${PLN[plat]} · 標籤` });
    renderThread();
    return;
  }
  const from = [...S.fields[plat].tags];
  const add = REWRITE.xhsTags.filter((t) => !from.includes(t));
  const to = [...from, ...add];
  S.fields[plat].tags = to;
  const res = {
    k: 'res',
    id: nid(),
    t: k,
    plat,
    ttl: `已補${PLN[plat]}標籤`,
    meta: `${from.length} → ${to.length} 個`,
    from: from.map((x) => '#' + x).join(' '),
    to: to.map((x) => '#' + x).join(' '),
    fromRaw: from,
    toRaw: to,
    prevMark: S.marks[k] ?? null,
  };
  S.marks[k] = { by: 'ai', id: res.id };
  S.newTags = add;
  S.thread.push(res);
  S.forceBottom = true;
  renderStageKeep();
  renderThread();
  announce(`${res.ttl}，${res.meta}`);
  setTimeout(() => {
    S.newTags = null;
  }, 1600);
}

function renderPublishCenter(p) {
  const stage = p.querySelector(':scope > .v2-stage');
  if (!stage) return;
  // no separate check column: the check is 頁間's card; the preview gets the whole center
  p.querySelector(':scope > .v2-glance--checklist')?.remove();
  p.querySelector(':scope > main.page')?.remove();
  stage.style.gridColumn = '1 / 3';
  const c = checkFor(S.plat);
  const bar = stage.querySelector('.pv-stage__bar');
  if (bar) {
    const chip = document.createElement('button');
    chip.className = `ui-btn ui-btn--secondary ui-btn--sm yj-chkchip ${c.block ? 'yj-chkchip--block' : c.sug ? 'yj-chkchip--sug' : ''}`;
    chip.innerHTML = `<i aria-hidden="true"></i>${c.sug} 項建議 · ${c.block} 項阻塞`;
    chip.setAttribute('aria-label', `發布檢查：${c.sug} 項建議，${c.block} 項阻塞，在頁間打開`);
    chip.addEventListener('click', openCheck);
    const zoom = bar.querySelector('.pv-zoom');
    if (zoom) zoom.after(chip);
    else bar.appendChild(chip);
  }
  // the user's own note in the phone shows the cover (the prototype's work has one)
  p.querySelectorAll('.pv-phone .ph-tap .ph-noimg').forEach((e) => {
    const img = document.createElement('img');
    img.className = 'yj-phcover';
    img.src = COVER;
    img.alt = '';
    e.replaceWith(img);
  });
  // 點預覽裡的標題、封面、話題：回到適配的那一欄
  p.querySelectorAll('.pv-phone .ph-tap').forEach((b) => {
    const n = b.getAttribute('aria-label') || b.textContent;
    const f = /封面/.test(n)
      ? 'cover'
      : /標題/.test(n)
        ? 'title'
        : /話題|標籤/.test(n)
          ? 'tags'
          : null;
    if (f)
      b.addEventListener('click', (e) => {
        e.preventDefault();
        goField(S.plat, f);
      });
  });
  // the one action that should always be in sight: a block, next to the primary button
  const bar2 = p.querySelector('.v2-modebar');
  if (bar2 && c.block) {
    const badge = document.createElement('button');
    badge.className = 'ui-btn ui-btn--secondary ui-btn--sm yj-block';
    badge.innerHTML = `${ICON.err}${c.block} 項阻塞`;
    badge.setAttribute('aria-label', `${c.block} 項阻塞，打開發布檢查`);
    badge.addEventListener('click', openCheck);
    const at = bar2.querySelector('.v2-modebar__deliver, .v2-modebar__primary');
    if (at) at.before(badge);
  }
  const prim = bar2?.querySelector('.v2-modebar__primary');
  if (prim && S.plat === 'wx') {
    prim.toggleAttribute('aria-disabled', c.block > 0);
    prim.classList.toggle('yj-prim--blocked', c.block > 0);
    prim.addEventListener('click', (e) => {
      e.preventDefault();
      if (c.block) openCheck();
      else announce('原型：傳到草稿箱不會真的送出');
    });
  }
}
/** The check card in 頁間: the latest one for this platform, or a new check. */
function openCheck() {
  showYJ();
  const m = [...S.thread].reverse().find((x) => x.k === 'chk' && x.plat === S.plat);
  if (!m) return quick('check');
  const el = $(`#chk-${m.id}`);
  if (!el) return;
  el.scrollIntoView({ block: 'nearest' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}
/** Platform tabs: fill state from the prototype's fields, the over mark only while a title is over. */
function renderTabs(p) {
  const tabs = [...(p?.querySelectorAll('.v2-platbar .pv-tab') ?? [])];
  ['xhs', 'wx'].forEach((k, i) => {
    const st = tabs[i]?.querySelector('.pv-tab2__state');
    if (st) st.textContent = fillState(k);
    const over = len(S.fields[k].title) > LIMIT[k].title;
    tabs[i]?.querySelector('.pv-tab__mark--over')?.toggleAttribute('hidden', !over);
  });
}

// ---------------- render: panel ----------------
function renderName() {
  YJ.setAttribute('aria-label', `${S.name}，作品 AI 助手`);
  const p = pane();
  if (p && S.side && S.sideTab === 'AI') mountPanel(p);
}
/** Anything said to 頁間 brings it to the front (side panel open, its tab in front). */
function showYJ() {
  if (S.side && S.sideTab === 'AI') return;
  S.side = true;
  S.sideTab = 'AI';
  renderStageKeep();
}
const QA = {
  create: [
    ['/潤色', 'polish'],
    ['/縮寫', 'shorten'],
  ],
  adapt: [
    ['/縮短標題', 'shortTitle'],
    ['/提取發布資料', 'extract'],
  ],
  publish: [
    ['/檢查發布', 'check'],
    ['/定位正文', 'locBody'],
  ],
};
/** adapt: the two quick actions for the field in focus */
const QA_FIELD = {
  title: [
    ['/縮短標題', 'shortTitle'],
    ['/提取發布資料', 'extract'],
  ],
  summary: [
    ['/縮短摘要', 'shortSummary'],
    ['/提取發布資料', 'extract'],
  ],
  tags: [
    ['/補標籤', 'addTags'],
    ['/提取發布資料', 'extract'],
  ],
  cover: [['/提取發布資料', 'extract']],
};
function renderComposer() {
  const qa = S.stage === 'adapt' ? QA_FIELD[S.field[S.plat]] : QA[S.stage];
  $('#qa').innerHTML = qa.map(([l, k]) => `<button data-q="${k}">${l}</button>`).join('');
  $('#qa')
    .querySelectorAll('button')
    .forEach((b) => b.addEventListener('click', () => quick(b.dataset.q)));
  const t = curTarget();
  $('#tchip').innerHTML =
    `${t.plat ? picon(t.plat, 14) : ICON.doc}<span class="ell">${esc(t.label)}</span>${t.n != null ? `<span class="n">${t.n.toLocaleString()}${t.unit || ' 字'}</span>` : ''}${ICON.chev}`;
  $('#tchip').setAttribute(
    'aria-label',
    `本輪目標：${t.label}${t.n != null ? '，' + t.n + (t.unit || ' 字') : ''}`,
  );
  $('#confirmSlot').innerHTML = S.confirm
    ? `<div class="confirm" role="alertdialog" aria-label="改寫全文確認">
    <div><b>改寫全文（${bodyLen().toLocaleString()} 字）？</b><div style="color:var(--text-secondary);font-size:12.5px;margin-top:2px">會直接寫入正文，寫入前留快照，可在歷史或這裡一鍵復原。</div></div>
    <div class="acts"><button class="ui-btn ui-btn--primary ui-btn--sm" id="cfYes">改寫全文 <span class="kbd" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.4)">↩</span></button><button class="ui-btn ui-btn--secondary ui-btn--sm" id="cfNo">取消 <span class="kbd">Esc</span></button></div></div>`
    : '';
  if (S.confirm) {
    $('#cfYes').onclick = () => {
      const c = S.confirm;
      S.confirm = null;
      renderComposer();
      runFull(c);
    };
    $('#cfNo').onclick = () => {
      S.confirm = null;
      renderComposer();
    };
  }
}
function itemHTML(m, isLast) {
  switch (m.k) {
    case 'u':
      return `<div class="msg-u">${m.cmd ? `<span class="cmd">${esc(m.cmd)}</span>` : ''}${esc(m.t)}</div>`;
    case 'a':
      return `<div class="msg-a">${m.html}${m.streaming ? '<span class="caret" aria-hidden="true"></span>' : ''}</div>`;
    case 'st':
      return `<div class="srow ${m.err ? 'err' : ''}" role="status">${m.err ? ICON.err : ICON.pen}<span>${esc(m.t)}${m.tg ? ` · <span class="tg">${m.tg}</span>` : ''}</span><span class="sp"></span>${m.btn ? `<button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="${m.btn[1]}" data-id="${m.id}">${m.btn[0]}</button>` : ''}</div>`;
    case 'res':
      return resHTML(m, isLast);
    case 'chk': {
      // the app's publish-check rules (packages/contracts publish-check): the same rows, levels and wording
      const c = checkFor(m.plat);
      const bad = c.items.filter((x) => x.lv !== 'ok');
      const ok = c.items.filter((x) => x.lv === 'ok').map((x) => x.name);
      const row = (x) =>
        `<div class="r yj-ck yj-ck--${x.lv}"><span class="${x.lv === 'block' ? 'err' : 'wn'}">${x.lv === 'block' ? ICON.err : ICON.warn}</span><span class="yj-ck__t"><b>${x.name}</b> ${esc(x.d)}</span><span class="yj-ck__a">${x.f === 'account' ? '' : `<button class="ui-btn ui-btn--ghost ui-btn--sm" data-act="locItem" data-p="${m.plat}" data-f="${x.f}">${ICON.loc}定位</button>`}<button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="fixItem" data-p="${m.plat}" data-f="${x.f}">${x.f === 'account' ? '連接帳號' : '去修改'}</button></span></div>`;
      return `<div class="yj-card yj-chk" id="chk-${m.id}" data-plat="${m.plat}"><div class="top"><span class="${c.block ? 'err' : c.sug ? 'wn' : 'ok'}">${c.block ? ICON.err : c.sug ? ICON.info : ICON.check}</span><span class="ttl">${picon(m.plat, 14)} ${PLN[m.plat]}發布檢查</span><span class="sp"></span><span class="meta">${c.sug} 項建議 · ${c.block} 項阻塞</span></div>
      <div class="chkl">${bad.map(row).join('')}${ok.length ? `<div class="r yj-ck yj-ck--ok"><span class="ok">${ICON.check}</span><span class="yj-ck__t">${ok.join('、')}符合</span></div>` : ''}</div>
      <div class="acts">${m.plat === 'xhs' && len(S.fields.xhs.title) > 20 ? '<button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="askShort">幫我縮到 20 字內</button>' : ''}<button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="discuss" data-p="${m.plat}">接著討論</button></div>
      <div class="note">用的是發布檢查同一套規則；改了欄位會跟著重算。</div></div>`;
    }
    case 'fp':
      return `<div class="yj-card"><div class="top"><span class="ai">${ICON.spark}</span><span class="ttl">全文 Prompt · 找錯字與重複</span><span class="sp"></span><span class="meta">只回答，不寫入</span></div>
      <div class="chkl">
        <div class="r"><span>1.</span><span>第 1 段「全部流程」與「五个步骤」重複說明範圍。<button class="ui-btn ui-btn--secondary ui-btn--sm" style="height:22px;margin-left:4px" data-act="loc" data-t="s2">${ICON.loc}定位</button></span></div>
        <div class="r"><span>2.</span><span>第 3 段「转红」後面接逗號較順，現在是分號。<button class="ui-btn ui-btn--secondary ui-btn--sm" style="height:22px;margin-left:4px" data-act="loc" data-t="s6">${ICON.loc}定位</button></span></div></div>
      <div class="acts"><button class="ui-btn ui-btn--secondary ui-btn--sm">${ICON.copy}複製</button><button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="askFix">照第 1 點改</button></div></div>`;
    case 'cand':
      return `<div class="yj-card" style="border-color:#E8D3A6"><div class="top"><span class="wn">${ICON.warn}</span><span class="ttl">沒寫進去，先留在這裡</span></div>
      <div class="note">${esc(m.why)}</div>
      <div class="cand">${esc(m.text)}</div>
      <div class="acts"><button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="locCand" data-t="${m.t}">${ICON.loc}核對那段</button><button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="applyCand" data-id="${m.id}">套用到目前版本</button><button class="ui-btn ui-btn--secondary ui-btn--sm">${ICON.copy}複製</button><button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="drop" data-id="${m.id}">捨棄</button></div></div>`;
    case 'ext':
      return `<div class="yj-card"><div class="top"><span class="ok">${ICON.check}</span><span class="ttl">已提取發布資料</span><span class="sp"></span><span class="meta">4 個平台</span></div>
      <div class="note">標題、摘要、標籤從正文提取；封面沿用第一張圖。你手改過的欄位沒有動（小紅書標籤）。</div>
      <div class="acts"><button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="goAdapt">${ICON.loc}定位</button><button class="ui-btn ui-btn--secondary ui-btn--sm">${ICON.undo}復原</button></div></div>`;
    case 'mini':
      return `<div class="mini"><span class="ok">${ICON.check}</span><span>${esc(m.t)}</span><a data-act="expand" data-id="${m.id}">查看</a></div>`;
  }
  return '';
}
function resHTML(m, isLast) {
  if (!isLast && !m.open)
    return itemHTML({ k: 'mini', t: m.ttl + (m.undone ? '（已復原）' : ''), id: m.id });
  const pl =
    m.plat && (S.stage !== 'adapt' || S.plat !== m.plat)
      ? picon(m.plat, 14) + ' '
      : m.plat
        ? picon(m.plat, 14) + ' '
        : '';
  return `<div class="yj-card" data-id="${m.id}"><div class="top"><span class="${m.undone ? '' : 'ok'}">${m.undone ? ICON.undo : ICON.check}</span><span class="ttl">${pl}${esc(m.undone ? m.ttl.replace(/^已/, '已復原：') : m.ttl)}</span><span class="sp"></span><span class="meta">${esc(m.meta)}</span></div>
    ${m.diffOpen ? (m.long ? `<div class="diff"><div class="meta" style="margin-bottom:2px">原文</div><del>${esc(m.from)}</del><div class="meta" style="margin:6px 0 2px">改後</div><ins>${esc(m.to)}</ins></div>` : `<div class="diff">${diffHTML(m.from, m.to)}</div>`) : ''}
    <div class="acts"><button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="loc" data-t="${m.t}">${ICON.loc}定位</button>${m.undone ? `<button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="redo" data-id="${m.id}">重新套用</button>` : `<button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="undo" data-id="${m.id}">${ICON.undo}復原</button>`}<button class="ui-btn ui-btn--secondary ui-btn--sm" data-act="diff" data-id="${m.id}" aria-expanded="${!!m.diffOpen}">${m.diffOpen ? '收起差異' : '差異'}${ICON.chev}</button></div></div>`;
}
function renderThread(stick = true) {
  const th = $('#thread');
  const atBottom = th.scrollHeight - th.scrollTop - th.clientHeight < 24;
  if (!S.thread.length) {
    th.innerHTML = `<div class="empty"><div style="font-size:15px;font-weight:600">${esc(S.name)}陪你改這篇</div>
      <div class="lead">問它就回評論；說「改」或用 / 指令才會寫進正文，寫入前留快照，隨時能復原。這段對話跟著作品，創作、適配、發布共用。</div>
      <button class="ex" data-ex="0">${ICON.pen}這篇的開場可以怎麼改？</button>
      <button class="ex" data-ex="1">${ICON.pen}哪一段讀起來最拖？</button>
      <button class="ex" data-ex="2">${ICON.pen}幫我想三個小紅書標題</button></div>`;
    th.querySelectorAll('.ex').forEach((b) =>
      b.addEventListener('click', () => send(b.textContent.trim())),
    );
  } else {
    const lastRes = [...S.thread].reverse().find((m) => m.k === 'res');
    th.innerHTML = S.thread.map((m) => itemHTML(m, m === lastRes)).join('');
  }
  th.querySelectorAll('[data-act]').forEach((b) =>
    b.addEventListener('click', () => act(b.dataset.act, b.dataset)),
  );
  if (stick && (atBottom || S.forceBottom)) th.scrollTop = th.scrollHeight;
  S.forceBottom = false;
  renderLatest();
  renderComposer();
  renderStatus();
}
function renderLatest() {
  const th = $('#thread');
  const away = th.scrollHeight - th.scrollTop - th.clientHeight > 40;
  $('#latestWrap').innerHTML =
    away && S.unread ? `<button class="latest" id="toLatest">${ICON.down}回到最新</button>` : '';
  if ($('#toLatest'))
    $('#toLatest').onclick = () => {
      th.scrollTop = th.scrollHeight;
      S.unread = false;
      renderLatest();
    };
  if (!away) S.unread = false;
}

// ---------------- diff ----------------
function diffHTML(a, b) {
  const x = gr(a),
    y = gr(b),
    n = x.length,
    m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0,
    j = 0,
    out = '',
    mode = '',
    buf = '';
  const flush = () => {
    if (!buf) return;
    out +=
      mode === 'd' ? `<del>${esc(buf)}</del>` : mode === 'i' ? `<ins>${esc(buf)}</ins>` : esc(buf);
    buf = '';
  };
  const push = (md, ch) => {
    if (md !== mode) {
      flush();
      mode = md;
    }
    buf += ch;
  };
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      push('', x[i]);
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) {
      push('d', x[i]);
      i++;
    } else {
      push('i', y[j]);
      j++;
    }
  }
  while (i < n) push('d', x[i++]);
  while (j < m) push('i', y[j++]);
  flush();
  return out;
}
function hunks(a, b) {
  return (diffHTML(a, b).match(/<(del|ins)>/g) || []).length;
}

// ---------------- motion ----------------
const LAT = { fast: 120, normal: 1800, slow: 6000 };
const reduce = () => S.reduce || matchMedia('(prefers-reduced-motion: reduce)').matches;
function announce(t) {
  const l = $('#live');
  l.textContent = '';
  setTimeout(() => {
    l.textContent = t;
  }, 30);
}
function elFor(t) {
  return document.querySelector(`[data-s="${t}"]`) || document.querySelector(`[data-b="${t}"]`);
}
function relRect(el) {
  const d = $('#edScroll'),
    r = el.getBoundingClientRect(),
    dr = d.getBoundingClientRect();
  return {
    x: r.left - dr.left + d.scrollLeft,
    y: r.top - dr.top + d.scrollTop,
    w: r.width,
    h: r.height,
    r: r.right - dr.left + d.scrollLeft,
    b: r.bottom - dr.top + d.scrollTop,
  };
}
function overlay(html) {
  const d = document.createElement('div');
  d.innerHTML = html;
  const e = d.firstElementChild;
  $('#edScroll').appendChild(e);
  return e;
}
function clearMarks() {
  document
    .querySelectorAll('.rng,.rngb,.blk')
    .forEach((e) => e.classList.remove('rng', 'rngb', 'blk'));
  document
    .querySelectorAll(
      '.pen,.ppen,.ppen-sh,.peraser,.oldov,.ecrumb,.scrib,.rline,.rlabel,.eraser,.erase-mask',
    )
    .forEach((e) => e.remove());
}

/* The job: the service write happens first (fake latency); the body only reveals after it is confirmed. */
async function runBodyJob({ t, cmd, label, newText, plat }) {
  const job = {
    id: nid(),
    t,
    cmd,
    label,
    plat,
    stopped: false,
    skip: false,
    stage: S.stage,
    platAt: S.plat,
  };
  S.job = job;
  const tEl = elFor(t);
  // Short = one line. Anything that wraps, or a whole block, gets the block mark and one fade (director call 3).
  const long = (S.stage === 'create' && t === 'p1') || (!!tEl && tEl.getClientRects().length > 1);
  job.long = long;
  const red = reduce();
  // 1. send: mark the real target at once
  const stRow = { k: 'st', id: nid(), t: `正在${cmd}`, tg: esc(label), btn: ['停止', 'stop'] };
  S.thread.push(stRow);
  S.forceBottom = true;
  renderThread();
  announce(`開始${cmd}：${label}`);
  markTarget(job, long, red);
  // 2. draft (B only, after 300 ms, not for very fast, not reduced/long)
  const lat = LAT[S.lat];
  let draftTimer = null;
  if (S.motion === 'B' && !red && !long)
    draftTimer = setTimeout(() => {
      if (S.job === job && !job.done) startDraft(job);
    }, 300);
  const t0 = performance.now();
  while (performance.now() - t0 < lat) {
    await sleep(40);
    if (job.stopped) break;
  }
  clearTimeout(draftTimer);
  if (job.stopped) {
    endJob(job, stRow, 'stopped');
    return;
  }
  const outcome = S.out;
  if (outcome === 'fail') {
    endJob(job, stRow, 'fail');
    return;
  }
  if (outcome === 'conflict') {
    endJob(job, stRow, 'conflict', newText);
    return;
  }
  // the write is confirmed here
  job.done = true;
  const from = currentText(t);
  applyText(t, newText);
  const visible =
    !!elFor(t) && S.stage === job.stage && (S.stage !== 'adapt' || S.plat === job.platAt);
  if (visible && !red) {
    stRow.t = '正在顯示修改';
    stRow.btn = ['立即顯示', 'skip'];
    renderThread();
    if (long) await revealBlock(job);
    else if (S.motion === 'B') await revealPen(job, from, newText, lat < 300);
    else await revealStatic(job, from, newText);
  } else if (visible) {
    renderStageKeep();
    staticDone(t);
  }
  S.thread.splice(S.thread.indexOf(stRow), 1);
  const toText = Array.isArray(newText) ? newText.join('') : newText;
  const n0 = len(Array.isArray(from) ? from.join('') : from),
    n1 = len(toText);
  const res = {
    k: 'res',
    id: nid(),
    t,
    plat,
    ttl: job.ttl || `已${cmd}${label.split(' · ').pop()}`,
    meta:
      long || t === 'p1'
        ? `改了 ${hunks(Array.isArray(from) ? from.join('') : from, toText)} 處 · ${n0} → ${n1} 字`
        : `${n0} → ${n1} 字`,
    from: Array.isArray(from) ? from.join('') : from,
    to: toText,
    fromRaw: from,
    toRaw: newText,
    long,
    diffOpen: false,
  };
  S.thread.push(res);
  if (fieldOf(t)) {
    res.prevMark = S.marks[t] ?? null;
    S.marks[t] = { by: 'ai', id: res.id };
    if (visible) renderStageKeep();
  }
  S.forceBottom = true;
  if (isAway()) S.unread = true;
  renderThread();
  announce(`${res.ttl}，${res.meta}`);
  S.job = null;
  clearMarks();
}
function isAway() {
  const th = $('#thread');
  return th.scrollHeight - th.scrollTop - th.clientHeight > 40;
}
function currentText(t) {
  if (t === 'p1') return S.doc.blocks.find((b) => b.id === 'p1').s.map((s) => s.t);
  const fk = fieldOf(t);
  if (fk) return S.fields[fk.plat][fk.f];
  return sentText(t);
}
/** 'xhsTitle' → { plat: 'xhs', f: 'title' }; null for the body's sentences and blocks */
function fieldOf(t) {
  const m = /^(xhs|wx)(Title|Summary|Tags|Cover)$/.exec(t);
  return m ? { plat: m[1], f: m[2].toLowerCase() } : null;
}
function applyText(t, v) {
  if (t === 'p1') {
    const b = S.doc.blocks.find((x) => x.id === 'p1');
    b.s = v.map((x, i) => ({ id: 's1' + 'abc'[i], t: x }));
    return;
  }
  const fk = fieldOf(t);
  if (fk) {
    S.fields[fk.plat][fk.f] = v;
    return;
  }
  for (const b of S.doc.blocks) for (const s of b.s) if (s.id === t) s.t = v;
}
function renderStageKeep() {
  const sc = $('#edScroll');
  const y = sc ? sc.scrollTop : 0;
  renderStage();
  if ($('#edScroll')) $('#edScroll').scrollTop = y;
}
function markTarget(job, long, red) {
  const el = elFor(job.t);
  if (!el) return;
  if (long) {
    el.classList.add('blk', 'rngb');
  } else {
    el.classList.add('rng');
    const r = relRect(el);
    overlay(
      `<div class="rline" style="left:${r.x - 10}px;top:${r.y + 3}px;height:${r.h - 6}px"></div>`,
    ).classList.add('rlabel-line');
  }
  if (red || S.motion === 'A' || long) {
    const r = relRect(el);
    const lab = overlay(
      `<div class="rlabel" style="left:${r.x}px;top:${r.b + 2}px">${ICON.pen}正在${esc(job.cmd)}這${long ? '段' : '句'}…</div>`,
    );
    lab.classList.add('rlabel');
  }
}
// ---------------- motion B: physical pen and eraser ----------------
// Plain requestAnimationFrame + damped springs, no physics engine. Every knob is in PHYS (listed on the timing board).
// Everything is driven from the rAF clock (no CSS transitions), so frames are reproducible.
const PHYS = {
  pen: {
    k: 420,
    c: 34,
    zk: 1600,
    zc: 64,
    tilt: 30,
    lean: 0.02,
    leanMax: 9,
    lift: 5,
    press: 1,
    micro: 0.5,
  },
  draft: { strokeMs: 260, gapMs: 90, breatheEveryMs: 2400, breatheMs: 420 },
  glyphMs: 44,
  punctMs: 24,
  ink: { rgb: [14, 12, 20], ms: 380, wet: 0.55 }, // fresh ink settles to --text-primary
  eraser: {
    w: 24,
    amp: 30,
    periodMs: 84,
    hold: 0.18,
    k: 1300,
    c: 62,
    strokesToClear: 1.9,
    msPerPx: 2.5,
    minMs: 420,
    maxMs: 820,
    tailMs: 110,
    residual: 0.08,
    residualMs: 260,
    blurMax: 1.5,
    crumbs: 10,
  },
  budgetMs: 1200,
  liftMs: 170,
};
const PEN_SVG2 =
  '<svg width="9" height="42" viewBox="0 0 9 42" aria-hidden="true"><rect x="1" y="1" width="7" height="28" rx="2" fill="#6C58A8"/><rect x="1" y="1" width="7" height="6" rx="1.6" fill="#B9ACE0"/><rect x="1" y="24.5" width="7" height="2" fill="#4F3F86"/><rect x="2.2" y="8" width="1.4" height="15" rx=".7" fill="#fff" fill-opacity=".28"/><path d="M1 29h7l-3.5 9.4z" fill="#EADFCB" stroke="#6C58A8" stroke-width=".7"/><path d="M3.6 36.5h1.8L4.5 40z" fill="#242429"/></svg>';
const ERASER_SVG2 =
  '<svg width="26" height="22" viewBox="0 0 26 22" aria-hidden="true"><rect x=".6" y=".6" width="24.8" height="11" rx="2.4" fill="#ECEAF4" stroke="#8C8C97" stroke-width="1"/><path d="M4 4.5h18" stroke="#B9ACE0" stroke-width="1.4"/><rect x=".6" y="10" width="24.8" height="11.4" rx="2.6" fill="#E9C6D3" stroke="#8C8C97" stroke-width="1"/><path d="M3.5 13.2h19" stroke="#fff" stroke-opacity=".55"/></svg>';
const GLYPH_STROKES = [
  [
    [0.15, 0.3],
    [0.85, 0.25],
    [0.5, 0.05],
    [0.45, 0.95],
    [0.15, 0.7],
    [0.9, 0.85],
  ],
  [
    [0.2, 0.15],
    [0.2, 0.9],
    [0.8, 0.2],
    [0.8, 0.9],
    [0.35, 0.55],
    [0.95, 0.6],
  ],
  [
    [0.1, 0.45],
    [0.9, 0.4],
    [0.3, 0.1],
    [0.6, 0.95],
    [0.95, 0.7],
  ],
];
const DOT_STROKE = [
  [0.2, 0.65],
  [0.38, 0.88],
];
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (u) => u * u * (3 - 2 * u);
const isPunct = (c) => /[，。、；：！？,.;:!?「」『』（）]/.test(c);
function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}
function along(pts, s) {
  const n = pts.length - 1,
    f = clamp01(s) * n,
    i = Math.min(n - 1, Math.floor(f)),
    u = f - i;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u];
}
function springStep(o, key, k, c, dt) {
  // semi-implicit Euler, two substeps
  for (let i = 0; i < 2; i++) {
    const h = dt / 2,
      a = k * (o['t' + key] - o[key]) - c * o['v' + key];
    o['v' + key] += a * h;
    o[key] += o['v' + key] * h;
  }
}
function frameLoop(job, fn) {
  return new Promise((res) => {
    let t0 = null,
      last = 0;
    const tick = (now) => {
      if (t0 == null) {
        t0 = now;
        last = now;
      }
      const dt = Math.min(0.034, (now - last) / 1000);
      last = now;
      const r = !job.stopped && fn(dt, now - t0);
      if (r || job.stopped) res(r);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
function adopt(...els) {
  const h = $('#edScroll');
  els.forEach((e) => e && h.appendChild(e));
}
function makePen(x, y) {
  const sh = overlay('<div class="ppen-sh"></div>');
  const el = overlay(`<div class="ppen">${PEN_SVG2}</div>`);
  const L = PHYS.pen.lift;
  return {
    el,
    sh,
    x,
    y,
    vx: 0,
    vy: 0,
    tx: x,
    ty: y,
    z: L * 2.4,
    vz: 0,
    tz: L,
    mx: 0,
    my: 0,
    op: 0,
    top: 1,
  };
}
function stepPen(p, dt) {
  const P = PHYS.pen;
  springStep(p, 'x', P.k, P.c, dt);
  springStep(p, 'y', P.k, P.c, dt);
  springStep(p, 'z', P.zk, P.zc, dt);
  p.op += (p.top - p.op) * Math.min(1, dt * 16);
  const lean = Math.max(-P.leanMax, Math.min(P.leanMax, p.vx * P.lean));
  const z = p.z,
    tipX = p.x + p.mx,
    tipY = p.y + p.my;
  p.tipX = tipX;
  p.tipY = tipY;
  // tilt follows the hand: leans into the direction of travel; pressing shortens it a hair
  p.el.style.transform = `translate(${tipX}px,${tipY - Math.max(0, z)}px) rotate(${P.tilt + lean - p.vy * 0.012}deg) scale(${1 + Math.min(0, z) * 0.012})`;
  p.el.style.opacity = p.op.toFixed(3);
  p.sh.style.transform = `translate(${tipX + 1.5 + z * 1.4}px,${tipY + 1 + z * 0.6}px) rotate(${-60 + lean * 0.5}deg)`;
  p.sh.style.opacity = (p.op * Math.max(0.06, 0.34 - Math.max(0, z) * 0.035)).toFixed(3);
}

async function startDraft(job) {
  const el = elFor(job.t);
  if (!el) return;
  const r = relRect(el);
  const px = Math.min(r.r + 14, $('#edScroll').clientWidth - 70),
    py = r.y + r.h - 10;
  const sc = overlay(
    `<svg class="scrib" style="left:${px}px;top:${py - 4}px" width="60" height="20" viewBox="0 0 60 20"><path d="M2 12c6-6 10 4 16-2" pathLength="1"/><path d="M20 12c5-5 9 3 14-2" pathLength="1"/><path d="M36 11c4-4 8 2 12-1" pathLength="1"/></svg>`,
  );
  const paths = [...sc.querySelectorAll('path')];
  paths.forEach((p) => {
    p.style.strokeDasharray = '1';
    p.style.strokeDashoffset = '1';
    p.style.visibility = 'hidden';
  }); // round caps would show a dot
  const pen = makePen(px + 34, py - 18);
  job.pen = pen;
  job.scrib = sc;
  const D = PHYS.draft,
    L = PHYS.pen.lift,
    seg = D.strokeMs + D.gapMs;
  const at = (path, s) => {
    const q = path.getPointAtLength(s * path.getTotalLength());
    return [px + q.x, py - 4 + q.y];
  };
  let restX = 0,
    restY = 0;
  await frameLoop(job, (dt, t) => {
    if (job.done) return true; // the write is confirmed: revealPen takes this pen over
    const i = Math.floor(t / seg),
      u = (t - i * seg) / D.strokeMs;
    if (i < paths.length) {
      if (u <= 1) {
        const s = smooth(u),
          [x, y] = at(paths[i], s);
        pen.tx = x;
        pen.ty = y;
        pen.tz = u < 0.1 ? -PHYS.pen.press : 0;
        paths[i].style.strokeDashoffset = String(1 - clamp01(s - 0.06)); // ink trails the tip
        paths[i].style.visibility = s > 0.08 ? '' : 'hidden';
      } else {
        // between strokes: lift and drift to the next start
        paths[i].style.strokeDashoffset = '0';
        const nx = i + 1 < paths.length ? at(paths[i + 1], 0) : [px + 56, py - 6];
        pen.tx = nx[0];
        pen.ty = nx[1];
        pen.tz = L * 0.7;
        restX = px + 56;
        restY = py - 6;
      }
    } else {
      // long wait: rest above the paper, a small breath now and then
      const w = (t - paths.length * seg) % D.breatheEveryMs;
      const b = w < D.breatheMs ? Math.sin((w / D.breatheMs) * Math.PI) : 0;
      pen.tx = restX + 3 * b;
      pen.ty = restY - 1.5 * b;
      pen.tz = L * 0.8 - 2.2 * b;
    }
    stepPen(pen, dt);
    return false;
  });
}

async function revealPen(job, from, to, fast) {
  const pen0 = job.pen && !fast ? job.pen : null;
  renderStageKeep();
  const el = elFor(job.t);
  if (!el) return;
  const E = PHYS.eraser,
    P = PHYS.pen,
    L = P.lift;
  const cs = getComputedStyle(el);
  // fresh ink and the worn old text follow the theme: start darker (light) or brighter (dark) than the text, settle to it
  const textRGB = (cs.color.match(/[\d.]+/g) || ['36', '36', '41']).slice(0, 3).map(Number);
  const dark = textRGB[0] > 128;
  const inkBase = dark ? [255, 253, 250] : PHYS.ink.rgb;
  el.classList.add('rng');
  const og = gr(from),
    ng = gr(to);
  el.innerHTML = ng
    .map(
      (c) =>
        `<span class="g n" data-f="0" style="clip-path:inset(-8px 100% -8px -3px)">${esc(c)}</span>`,
    )
    .join('');
  const r = relRect(el);
  // the old sentence sits on top at the same place, as its own layer, so erasing never reflows the line
  const ov = overlay(
    `<span class="oldov" style="left:${r.x}px;top:${r.y}px;font-family:${cs.fontFamily.replace(/"/g, "'")};font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle};font-feature-settings:${cs.fontFeatureSettings};line-height:${cs.lineHeight};letter-spacing:${cs.letterSpacing};color:${cs.color}">${og.map((c) => `<span class="g o" data-a="1">${esc(c)}</span>`).join('')}</span>`,
  );
  const ns = [...el.querySelectorAll('.g.n')],
    os = [...ov.querySelectorAll('.g.o')];
  const nR = ns.map(relRect),
    oR = os.map(relRect);
  const fs = parseFloat(cs.fontSize) || 17;
  // 4 wear samples per old grapheme: the eraser wears them where it actually passes
  const samp = oR.map((g) =>
    [0, 1, 2, 3].map((k) => ({ x: g.x + (g.w * (k + 0.5)) / 4, w: 0, at: null })),
  );
  const oldL = oR.length ? oR[0].x : r.x,
    oldR = oR.length ? oR[oR.length - 1].r : r.x;
  const T = Math.max(E.minMs, Math.min(E.maxMs, (oldR - oldL) * E.msPerPx));
  const lineY = r.y + r.h / 2;
  const rnd = lcg(0x5eed + og.length * 31 + ng.length);
  // eraser body
  const eEl = overlay(`<div class="peraser">${ERASER_SVG2}</div>`);
  const er = {
    x: oldL - E.amp / 2,
    vx: 0,
    tx: oldL,
    y: lineY + fs * 0.42,
    vy: 0,
    ty: lineY + fs * 0.42,
    z: 4,
    vz: 0,
    tz: 0,
    op: 0,
    top: 1,
    dir: 1,
  };
  const crumbs = [];
  let crumbN = 0;
  // pen: keep the drafting pen (same hand), or bring one in lifted from the right
  let pen = pen0;
  if (pen) {
    adopt(pen.sh, pen.el);
    if (job.scrib) adopt(job.scrib);
  } else pen = makePen(r.r + 26, r.y - 4);
  pen.top = 1;
  const reveal = ns.map(() => 0),
    inkAt = ns.map(() => null);
  let gi = 0,
    gStart = null,
    penDoneAt = null;
  const ready = (i) => samp.every((ss) => ss.every((s) => s.x > nR[i].r + 1 || s.w >= 0.85));
  const scrubX = (t) => {
    const base = oldL + (oldR - oldL) * clamp01(t / T);
    const ph = (t / E.periodMs) % 1,
      h = E.hold;
    let tri;
    if (ph < h / 2) tri = -1;
    else if (ph < 0.5 - h / 2) tri = -1 + 2 * smooth((ph - h / 2) / (0.5 - h));
    else if (ph < 0.5 + h / 2) tri = 1;
    else if (ph < 1 - h / 2) tri = 1 - 2 * smooth((ph - 0.5 - h / 2) / (0.5 - h));
    else tri = -1;
    return base + (tri * E.amp) / 2;
  };
  const inkRGB = (age) => {
    const u = clamp01(age / PHYS.ink.ms),
      a = inkBase,
      b = textRGB;
    return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * u)).join(',')})`;
  };
  const finish = () => {
    ov.remove();
    eEl.remove();
    crumbs.forEach((c) => c.el.remove());
    pen.el.remove();
    pen.sh.remove();
    if (job.scrib) job.scrib.remove();
  };
  await frameLoop(job, (dt, t) => {
    if (job.skip) return true;
    const force = t > PHYS.budgetMs - PHYS.liftMs; // never longer than the budget: settle whatever is left
    if (job.scrib) job.scrib.style.opacity = String(clamp01(1 - t / 140));
    // ---- eraser
    if (t < T && !force) {
      const prevT = er.tx;
      er.tx = scrubX(t);
      const d = Math.sign(er.tx - prevT);
      if (d && d !== er.dir) {
        // reversal: friction catch, a crumb or two falls off
        er.dir = d;
        er.ty = lineY + fs * 0.42 + (rnd() - 0.5) * 1.6;
        const n = rnd() < 0.55 ? 1 : 2;
        for (let i = 0; i < n && crumbN < E.crumbs && t < T - 300; i++, crumbN++) {
          const s = 1.6 + rnd() * 1.6;
          crumbs.push({
            el: overlay(`<i class="ecrumb" style="width:${s}px;height:${s * 0.8}px"></i>`),
            x: er.x - d * (E.w / 2 - 2),
            y: er.y + 1,
            vx: -d * (0.015 + rnd() * 0.035),
            vy: -(0.02 + rnd() * 0.03),
            born: t,
          });
        }
      }
      er.tz = 0;
      er.top = 1;
    } else {
      er.tz = 8;
      er.top = 0;
    }
    const ex0 = er.x;
    springStep(er, 'x', E.k, E.c, dt);
    springStep(er, 'y', E.k, E.c, dt);
    springStep(er, 'z', 1400, 60, dt);
    er.op += (er.top - er.op) * Math.min(1, dt * 30);
    const dx = Math.abs(er.x - ex0);
    for (const ss of samp)
      for (const s of ss) {
        if (s.w >= 1) continue;
        if (er.z < 2 && Math.abs(s.x - er.x) < E.w / 2) s.w += dx / (E.w * E.strokesToClear);
        else if (s.x < er.x - E.w / 2 - E.amp / 2 || t >= T || force) s.w += (dt * 1000) / E.tailMs; // left behind: last light wipe
        if (s.w >= 1) {
          s.w = 1;
          s.at = t;
        }
      }
    eEl.style.transform = `translate(${er.x - 13}px,${er.y - 20 - er.z}px) rotate(${-5 + Math.max(-6, Math.min(6, er.vx * 0.008))}deg)`;
    eEl.style.opacity = er.op.toFixed(3);
    // old graphemes: fade, smear and blur where they were rubbed; a faint trace stays for a moment
    os.forEach((o, i) => {
      const ss = samp[i];
      const al = ss.map((s) =>
        s.w < 1 ? 1 - s.w * (1 - E.residual) : E.residual * clamp01(1 - (t - s.at) / E.residualMs),
      );
      const avgW = ss.reduce((a, s) => a + s.w, 0) / 4,
        avgA = al.reduce((a, b) => a + b, 0) / 4;
      o.style.webkitMaskImage =
        o.style.maskImage = `linear-gradient(90deg,${al.map((a, k) => `rgba(0,0,0,${a.toFixed(3)}) ${k * 33.3}%`).join(',')})`;
      o.style.filter = avgW > 0.02 ? `blur(${(avgW * E.blurMax).toFixed(2)}px)` : '';
      o.style.color =
        avgW > 0.02
          ? `rgb(${textRGB.map((v) => Math.round(v + (128 - v) * avgW * 0.6)).join(',')})`
          : '';
      o.dataset.a = avgA.toFixed(2);
    });
    // ---- pen: writes right behind the cleared zone
    if (force)
      while (gi < ns.length) {
        reveal[gi] = 1;
        inkAt[gi] = inkAt[gi] ?? t;
        gi++;
      }
    if (gi < ns.length) {
      const g = nR[gi],
        cy = g.y + g.h / 2;
      if (gStart == null) {
        // hover just above the start of the next grapheme
        pen.tx = g.x + g.w * 0.15;
        pen.ty = cy;
        pen.tz = L * 0.55;
        pen.mx += (0 - pen.mx) * Math.min(1, dt * 30);
        pen.my += (0 - pen.my) * Math.min(1, dt * 30);
        // only the first landing waits for the hand to arrive; after that the pen flows on as soon as the paper is clear
        if (ready(gi) && (gi > 0 || (Math.abs(pen.x - pen.tx) < 7 && Math.abs(pen.y - pen.ty) < 7)))
          gStart = t;
      } else {
        const punct = isPunct(ng[gi]),
          dur = punct ? PHYS.punctMs : PHYS.glyphMs;
        const u = clamp01((t - gStart) / dur);
        const pts = punct
          ? DOT_STROKE
          : GLYPH_STROKES[(ng[gi].codePointAt(0) || 0) % GLYPH_STROKES.length];
        const [sx, sy] = along(pts, u);
        const v = (0.7 * g.w) / (dur / 1000); // aim ahead by the spring's ramp lag (v·c/k) so the nib stays on the ink
        pen.tx = g.x + g.w * (0.18 + 0.7 * u) + (v * P.c) / P.k;
        pen.ty = cy; // the hand drifts across
        const mxT = (sx - (0.18 + 0.7 * u)) * g.w * P.micro * 1.6,
          myT = (sy - 0.5) * fs * 0.9; // the nib traces the strokes
        pen.mx += (mxT - pen.mx) * Math.min(1, dt * 55);
        pen.my += (myT - pen.my) * Math.min(1, dt * 55);
        pen.tz = u < 0.12 ? -P.press : 0;
        const tipF = clamp01((pen.tipX - g.x) / g.w + 0.2);
        reveal[gi] = Math.max(reveal[gi], Math.min(u * 1.1, Math.max(tipF, u * 0.7)));
        if (inkAt[gi] == null) inkAt[gi] = t;
        if (u >= 1) {
          // chain straight into the next grapheme when the paper there is already clear
          reveal[gi] = 1;
          gi++;
          gStart = gi < ns.length && ready(gi) ? gStart + dur : null;
        }
      }
    } else {
      if (penDoneAt == null) {
        penDoneAt = t;
        pen.ty = pen.y - 6;
        pen.tx = pen.x + 6;
      }
      pen.tz = L * 1.8;
      pen.top = 0; // lift off and away
      pen.mx *= 0.8;
      pen.my *= 0.8;
    }
    stepPen(pen, dt);
    ns.forEach((n, i) => {
      const f = reveal[i];
      n.style.clipPath = f >= 1 ? '' : `inset(-8px ${((1 - f) * 100).toFixed(1)}% -8px -3px)`;
      if (inkAt[i] != null) {
        const age = t - inkAt[i];
        n.style.color = age < PHYS.ink.ms ? inkRGB(age) : '';
        n.style.textShadow =
          age < PHYS.ink.ms
            ? `0 0 .6px rgba(${inkBase.join(',')},${(PHYS.ink.wet * (1 - age / PHYS.ink.ms)).toFixed(2)})`
            : '';
      }
      n.dataset.f = f.toFixed(2);
    });
    // ---- crumbs: fall a little and fade
    for (const c of crumbs) {
      const age = t - c.born,
        ms = dt * 1000;
      c.vy += 0.0012 * ms;
      c.x += c.vx * ms;
      c.y += c.vy * ms;
      c.el.style.transform = `translate(${c.x}px,${c.y}px)`;
      c.el.style.opacity = clamp01(1 - age / 520).toFixed(2);
    }
    const crumbsGone = crumbs.every((c) => t - c.born > 520);
    const erased = samp.every((ss) => ss.every((s) => s.w >= 1 && t - s.at >= E.residualMs));
    return (
      (penDoneAt != null && t - penDoneAt >= PHYS.liftMs && erased && crumbsGone) ||
      t >= PHYS.budgetMs
    );
  });
  finish();
  ns.forEach((n) => {
    n.style.clipPath = '';
    n.style.color = '';
    n.style.textShadow = '';
  });
  doneTint(el, from, to);
}

async function revealStatic(job, from, to) {
  renderStageKeep();
  const el = elFor(job.t);
  if (!el) return;
  el.classList.add('rng');
  el.animate([{ opacity: 0.35 }, { opacity: 1 }], {
    duration: 180,
    easing: 'cubic-bezier(.22,1,.36,1)',
  });
  doneTint(el, from, to);
  await sleep(job.skip ? 0 : 180);
}
async function revealBlock(job) {
  renderStageKeep();
  const el = elFor(job.t);
  if (!el) return;
  el.classList.add('blk', 'blockin');
  await sleep(job.skip ? 0 : 240);
  el.classList.remove('blockin');
  setTimeout(() => el.classList.remove('blk'), 1200);
}
function doneTint(el, from, to) {
  el.innerHTML = diffHTML(from, to)
    .replace(/<del>.*?<\/del>/g, '')
    .replace(/<ins>/g, '<span class="yj-ins">')
    .replace(/<\/ins>/g, '</span>');
  el.classList.remove('rng');
  setTimeout(() => el.querySelectorAll('.yj-ins').forEach((x) => x.classList.add('fade')), 1200);
}
function staticDone(t) {
  const el = elFor(t);
  if (el) {
    el.classList.add('rng');
    setTimeout(() => el.classList.remove('rng'), 1200);
  }
}
function endJob(job, stRow, why, newText) {
  clearMarks();
  job.done = true;
  const i = S.thread.indexOf(stRow);
  if (why === 'stopped') {
    S.thread.splice(i, 1, {
      k: 'st',
      id: nid(),
      t: '已停止，原文沒有改動',
      tg: esc(job.label),
      btn: ['重試', 'retry'],
    });
    announce('已停止，原文沒有改動');
  }
  if (why === 'fail') {
    S.thread.splice(i, 1, {
      k: 'st',
      err: true,
      id: nid(),
      t: '改寫失敗：連線中斷，原文沒有改動',
      btn: ['重試', 'retry'],
    });
    announce('改寫失敗，原文沒有改動');
  }
  if (why === 'conflict') {
    S.thread.splice(i, 1, {
      k: 'cand',
      id: nid(),
      t: job.t,
      why: '這句在送出後被你改過，為了不蓋掉你的修改，沒有寫入。核對那句後，可以把下面的改寫套用到目前版本。',
      text: Array.isArray(newText) ? newText.join('') : newText,
    });
    announce('沒有寫入：這段在送出後被你改過');
    // the author's concurrent edit stays
    if (job.t === 's3') {
      applyText('s3', '按照下面的步骤做，就能收获第一批番茄。');
      renderStageKeep();
    }
  }
  S.lastJob = job;
  S.job = null;
  S.forceBottom = true;
  renderThread();
}

// ---------------- conversation ----------------
async function streamReply(html) {
  const m = { k: 'a', id: nid(), html: '', streaming: true };
  S.thread.push(m);
  S.forceBottom = true;
  renderThread();
  announce(`${S.name}開始回覆`);
  const parts = html.split(/(<[^>]+>[^<]*<\/[^>]+>)/).filter(Boolean);
  await sleep(S.lat === 'fast' ? 0 : 500);
  for (const p of parts) {
    if (p.startsWith('<')) {
      m.html += p;
      renderThread();
      continue;
    }
    const g = gr(p);
    for (let i = 0; i < g.length; i += 2) {
      m.html += esc(g.slice(i, i + 2).join(''));
      if (isAway()) S.unread = true;
      renderThread();
      await sleep(reduce() ? 0 : 28);
    }
  }
  m.streaming = false;
  renderThread();
  announce('回覆完成');
}
const isRewrite = (s) =>
  /(改|縮|缩|寫成|写成|潤|润|擴|扩|換成|换成|刪|删)/.test(s) && !/[？?]$/.test(s.trim());
async function send(text, cmd) {
  showYJ();
  text = text.trim();
  if (!text && !cmd) return;
  closePop();
  const tgt = curTarget();
  S.thread.push({ k: 'u', id: nid(), t: text, cmd });
  S.forceBottom = true;
  renderThread();
  $('#inp').value = '';
  updSend();
  if (S.stage === 'create' && !cmd && /開場|开场/.test(text) && /[？?]$/.test(text)) {
    return streamReply(
      '開場三句都在「介紹本文」：「本文將完整介紹」「內容涵蓋……五個步驟」「按照以下步驟操作」，讀起來像說明書的目錄。<span class="loc">第 1 段</span>你的經歷要到第二段才出現。可以把開場換成你在陽台上的一個具體畫面，例如第一次看到果子轉紅的那天早上。',
    );
  }
  if (S.stage === 'create' && !cmd && /拖/.test(text))
    return streamReply(
      '第 2 段的「土用的是……珍珠岩」是材料清單，放在育苗段中間會打斷時間線。<span class="loc">第 2 段</span>可以移到「浇水与日照」一節，或縮成半句。',
    );
  if (S.stage === 'adapt' && !cmd && /標題|标题/.test(text) && /(縮|缩|短)/.test(text)) {
    const plat = /公眾號|公众号/.test(text) ? 'wx' : /小紅書|小红书/.test(text) ? 'xhs' : S.plat;
    return fieldJob(plat, 'title', '縮短').then(() => {});
  }
  if (cmd || isRewrite(text)) {
    if (S.stage === 'create') {
      if (tgt.k === 'full') {
        S.confirm = { cmd: cmd || '改寫' };
        renderComposer();
        return;
      }
      if (tgt.k === 'p1' || (/開場|开场/.test(text) && /兩句|两句/.test(text)))
        return runBodyJob({ t: 'p1', cmd: '改寫', label: '原稿 · 開場', newText: REWRITE.p1 });
      const ls = tgt.k.startsWith('s') ? tgt.k : lastS();
      return runBodyJob({
        t: ls,
        cmd: (cmd || '/改寫').replace('/', ''),
        label: '原稿 · 開場末句',
        newText: ls === 's3' ? REWRITE.s3 : '六月底，果子红了。',
      });
    }
    if (S.stage === 'adapt') {
      const t = curTarget();
      const fk = fieldOf(t.k);
      if (fk && fk.f === 'tags') return tagsJob(fk.plat);
      if (fk && (fk.f === 'title' || fk.f === 'summary')) return fieldJob(fk.plat, fk.f, '縮短');
      return quick('extract');
    }
  }
  if (S.stage === 'publish' && /檢查|检查/.test(text)) return quick('check');
  return streamReply(
    S.stage === 'publish'
      ? '可以。小紅書標題留下「第一个夏天」，其餘縮短；要我直接改，按「幫我縮到 20 字內」或說「改」。'
      : '收到。想改的話，說「改」或用 / 指令，我會只改輸入框旁標示的目標。',
  );
}
async function runFull() {
  S.thread.push({
    k: 'st',
    id: nid(),
    t: '正在改寫全文',
    tg: '原稿 · 全文',
    btn: ['停止', 'stop'],
  });
  renderThread();
  await sleep(1400);
  S.thread.pop();
  S.thread.push({
    k: 'res',
    id: nid(),
    t: 'p1',
    ttl: '已改寫全文',
    meta: `改了 14 處 · ${bodyLen()} → ${bodyLen() - 16} 字`,
    from: '…',
    to: '…',
  });
  S.forceBottom = true;
  renderThread();
}
async function quick(k) {
  showYJ();
  if (k === 'polish' || k === 'shorten') {
    const tgt = curTarget();
    const cmd = k === 'polish' ? '/潤色' : '/縮寫';
    if (tgt.k === 'full') {
      S.thread.push({ k: 'u', id: nid(), t: '', cmd });
      renderThread();
      S.confirm = { cmd };
      renderComposer();
      return;
    }
    return send('', cmd);
  }
  if (k === 'shortTitle' || k === 'shortSummary') {
    const f = k === 'shortTitle' ? 'title' : 'summary';
    S.thread.push({
      k: 'u',
      id: nid(),
      t: '',
      cmd: k === 'shortTitle' ? '/縮短標題' : '/縮短摘要',
    });
    renderThread();
    return fieldJob(S.plat, f, '縮短');
  }
  if (k === 'addTags') {
    S.thread.push({ k: 'u', id: nid(), t: '', cmd: '/補標籤' });
    renderThread();
    return tagsJob(S.plat);
  }
  if (k === 'locBody') {
    S.thread.push({ k: 'u', id: nid(), t: '', cmd: '/定位正文' });
    renderThread();
    goTo('p1');
    return;
  }
  if (k === 'extract') {
    S.thread.push({ k: 'u', id: nid(), t: '', cmd: '/提取發布資料' });
    S.thread.push({
      k: 'st',
      id: nid(),
      t: '正在提取發布資料',
      tg: '四個平台',
      btn: ['停止', 'stop'],
    });
    renderThread();
    await sleep(LAT[S.lat]);
    S.thread.pop();
    S.thread.push({ k: 'ext', id: nid() });
    S.forceBottom = true;
    renderThread();
    return;
  }
  if (k === 'check') {
    S.thread.push({ k: 'u', id: nid(), t: '', cmd: '/檢查發布' });
    S.thread.push({ k: 'st', id: nid(), t: '正在檢查發布', tg: PLN[S.plat] });
    renderThread();
    await sleep(Math.min(LAT[S.lat], 900));
    S.thread.pop();
    const c = checkFor(S.plat);
    S.thread.push({ k: 'chk', id: nid(), plat: S.plat });
    S.forceBottom = true;
    renderThread();
    announce(`檢查完成：${c.sug} 項建議，${c.block} 項阻塞`);
  }
}
function act(a, d) {
  const m = d.id ? S.thread.find((x) => x.id === d.id) : null;
  if (a === 'stop' && S.job) S.job.stopped = true;
  if (a === 'skip' && S.job) S.job.skip = true;
  if (a === 'retry') {
    const j = S.lastJob;
    S.thread.pop();
    S.out = 'ok';
    syncCtl();
    if (j)
      runBodyJob({
        t: j.t,
        cmd: j.cmd,
        label: j.label,
        newText: j.t === 'p1' ? REWRITE.p1 : j.t === 'xhsTitle' ? REWRITE.xhsTitle : REWRITE.s3,
        plat: j.plat,
      });
  }
  if (a === 'diff' && m) {
    m.diffOpen = !m.diffOpen;
    renderThread(false);
  }
  if (a === 'expand' && m) {
    m.open = true;
    renderThread(false);
  }
  if (a === 'undo' && m) {
    applyText(m.t, m.fromRaw);
    if (fieldOf(m.t)) {
      if (m.prevMark) S.marks[m.t] = m.prevMark;
      else S.marks[m.t] = null;
    }
    m.undone = true;
    goTo(m.t);
    renderThread(false);
    announce('已復原');
  }
  if (a === 'redo' && m) {
    applyText(m.t, m.toRaw);
    if (fieldOf(m.t)) S.marks[m.t] = { by: 'ai', id: m.id };
    m.undone = false;
    goTo(m.t);
    renderThread(false);
  }
  if (a === 'loc' || a === 'locCand') {
    const t = d.t;
    goTo(t === 's1' || t === 's2' ? (sentText(t) ? t : 'p1') : t);
  }
  if (a === 'locItem') locItem(d.p, d.f);
  if (a === 'fixItem') {
    if (d.f === 'account') {
      // the prototype has no 設定 page here: connecting is simulated, so the block clears
      S.account = true;
      announce(`已連接公眾號「${ACCOUNT}」（原型模擬，實際在 設定 · 發布帳號）`);
      renderStageKeep();
      renderThread(false);
      return;
    }
    goField(d.p, d.f);
  }
  if (a === 'discuss') {
    const c = checkFor(d.p);
    const it = c.items.find((x) => x.lv !== 'ok');
    inp.value = it
      ? `${it.name}${it.d.replace(/（.*）/, '')}，要改嗎？`
      : '還有什麼會影響這篇發布？';
    updSend();
    inp.focus();
  }
  if (a === 'askShort') {
    goField('xhs', 'title');
    send('只縮短小紅書標題，保留「第一個夏天」');
  }
  if (a === 'applyCand' && m) {
    applyText('s3', m.text);
    S.thread.splice(S.thread.indexOf(m), 1, {
      k: 'res',
      id: nid(),
      t: 's3',
      ttl: '已套用候選到開場末句',
      meta: '寫入前已留快照',
      from: '按照下面的步骤做，就能收获第一批番茄。',
      to: m.text,
      fromRaw: '按照下面的步骤做，就能收获第一批番茄。',
      toRaw: m.text,
    });
    renderStageKeep();
    renderThread();
  }
  if (a === 'drop' && m) {
    S.thread.splice(S.thread.indexOf(m), 1);
    renderThread(false);
  }
  if (a === 'goAdapt') setStage('adapt');
}
function goTo(t) {
  const fk = fieldOf(t);
  if (fk) {
    goField(fk.plat, fk.f);
    return;
  } else if (S.stage !== 'create') {
    S.stage = 'create';
    S.target = 'auto';
    syncCtl();
    renderStage();
    renderComposer();
  } else renderStageKeep();
  const el = elFor(t) || elFor('p1');
  if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

// ---------------- popovers ----------------
const CMDS = [
  [
    '改寫',
    [
      ['/潤色', '保留意思，讀起來更順'],
      ['/縮寫', '縮短，保留重點'],
      ['/擴寫', '補細節'],
      ['/語氣', '換成你指定的語氣'],
      ['/改寫全文', '整篇，先確認'],
    ],
  ],
  [
    '平台',
    [
      ['/縮短標題', '依平台字數上限'],
      ['/提取發布資料', '標題、摘要、標籤、封面'],
      ['/檢查發布', '用發布檢查的規則'],
    ],
  ],
  [
    '只回答，不寫入（全文 Prompt）',
    [
      ['/找錯字與重複', '逐條列出，可定位'],
      ['/列出重點', '三到五點'],
    ],
  ],
  [
    '我的 Prompt',
    [
      ['/口語一點', '自訂 · 選取文字'],
      ['/小紅書開場鉤子', '自訂 · 全文'],
    ],
  ],
];
function closePop() {
  S.pop = null;
  $('#pops').innerHTML = '';
}
function openPop(kind, q = '') {
  S.pop = kind;
  const host = $('#pops');
  if (kind === 'slash') {
    const ql = q.replace(/^\//, '');
    const groups = CMDS.map(([h, xs]) => [
      h,
      xs.filter(([c, dsc]) => !ql || c.includes(ql) || dsc.includes(ql)),
    ]).filter(([, xs]) => xs.length);
    host.innerHTML = `<div class="yj-pop" role="listbox" aria-label="指令" style="left:14px;right:14px;bottom:150px;max-height:560px;overflow:auto">
      ${groups.map(([h, xs]) => `<div class="hd">${h}</div>${xs.map(([c, dsc], i) => `<button class="op ${h === groups[0][0] && i === 0 ? 'act' : ''}" role="option" data-c="${c}"><b style="font-weight:600">${c}</b><span class="d">${dsc}</span></button>`).join('')}`).join('') || '<div class="hd">沒有符合的指令，按 ↩ 直接送出這段話</div>'}
      <div class="yj-ft"><span>↑↓ 選擇 · ↩ 執行 · Esc 關閉</span><span class="sp"></span><span style="text-decoration:underline">管理 Prompt</span></div></div>`;
    host.querySelectorAll('.op').forEach((b) =>
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        runCmd(b.dataset.c);
      }),
    );
  }
  if (kind === 'target') {
    const ts = targets();
    const cur = curTarget();
    host.innerHTML = `<div class="yj-pop" role="menu" aria-label="本輪目標" style="left:14px;bottom:108px;width:300px">
      <div class="hd">這一輪改哪裡（作用範圍）</div>
      ${ts.map((t) => `<button class="op ${t.k === cur.k ? 'act' : ''} ${t.dis ? 'dis' : ''}" role="menuitemradio" aria-checked="${t.k === cur.k}" data-k="${t.k}" ${t.dis ? 'aria-disabled="true"' : ''}>${t.plat ? picon(t.plat, 14) : ICON.doc}<span>${esc(t.label)}</span><span class="r">${t.dis ? esc(t.note) : t.n != null ? t.n.toLocaleString() + (t.unit || ' 字') : ''}</span></button>`).join('')}
      <div class="yj-ft">選取正文時自動改成「原稿 · 選取」。全文會先確認。</div></div>`;
    host.querySelectorAll('.op:not(.dis)').forEach((b) =>
      b.addEventListener('click', () => {
        S.target = b.dataset.k;
        closePop();
        renderComposer();
      }),
    );
  }
  if (kind === 'lm') {
    host.innerHTML = `<div class="yj-pop" role="dialog" aria-label="語言與模型" style="right:14px;bottom:108px;width:290px">
      <div class="hd">輸出語言</div>
      <button class="op act">跟隨原文<span class="r">這篇是簡中</span></button><button class="op">繁體中文</button><button class="op">簡體中文</button>
      <div class="hd">模型</div>
      <div class="srch">${ICON.spark}搜尋模型</div>
      <button class="op act">Claude · opus-5-5<span class="r">目前</span></button><button class="op">Claude · sonnet-5-5</button>
      <div class="yj-ft">只列已設定且可用的模型 · 所有 AI 文字都用這個設定</div></div>`;
  }
}
function runCmd(c) {
  closePop();
  $('#inp').value = '';
  updSend();
  if (c === '/檢查發布') return quick('check');
  if (c === '/提取發布資料') return quick('extract');
  if (c === '/縮短標題') return quick('shortTitle');
  if (c === '/改寫全文') {
    S.target = 'full';
    renderComposer();
    S.thread.push({ k: 'u', id: nid(), t: '', cmd: c });
    renderThread();
    S.confirm = { cmd: c };
    renderComposer();
    return;
  }
  if (c === '/找錯字與重複' || c === '/列出重點') {
    S.thread.push({ k: 'u', id: nid(), t: '', cmd: c });
    renderThread();
    return sleep(900).then(() => {
      S.thread.push({ k: 'fp', id: nid() });
      S.forceBottom = true;
      renderThread();
    });
  }
  return send('', c);
}
function updSend() {
  $('#sendBtn').disabled = !$('#inp').value.trim();
}

// ---------------- wiring ----------------
const inp = $('#inp');
inp.addEventListener('input', () => {
  updSend();
  const v = inp.value;
  if (v.startsWith('/')) openPop('slash', v);
  else if (S.pop === 'slash') closePop();
});
inp.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    if (e.isComposing || e.keyCode === 229) return; // IME: the Enter that picks a candidate never sends
    e.preventDefault();
    if (S.pop === 'slash') {
      const a = $('#pops .op.act');
      if (a) return runCmd(a.dataset.c);
    }
    if (S.confirm) return $('#cfYes').click();
    const v = inp.value;
    if (v.startsWith('/')) {
      const c = v.split(/\s/)[0];
      const rest = v.slice(c.length).trim();
      return send(rest, c);
    }
    send(v);
  }
  if (e.key === 'Escape') {
    if (S.pop) closePop();
    else if (S.confirm) {
      S.confirm = null;
      renderComposer();
    }
  }
  if (S.pop === 'slash' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const ops = [...document.querySelectorAll('#pops .op')];
    const i = ops.findIndex((o) => o.classList.contains('act'));
    ops.forEach((o) => o.classList.remove('act'));
    const n = ops[(i + (e.key === 'ArrowDown' ? 1 : -1) + ops.length) % ops.length];
    if (n) n.classList.add('act');
  }
});
$('#sendBtn').onclick = () => {
  const v = inp.value;
  if (v.startsWith('/')) {
    const c = v.split(/\s/)[0];
    send(v.slice(c.length), c);
  } else send(v);
};
$('#tchip').onclick = () => (S.pop === 'target' ? closePop() : openPop('target'));
$('#lmBtn').onclick = () => (S.pop === 'lm' ? closePop() : openPop('lm'));
$('#moreBtn').onclick = () => (S.pop === 'lm' ? closePop() : openPop('lm'));
$('#thread').addEventListener('scroll', renderLatest);
// ⌥⌘1–3: the app's stage shortcuts
document.addEventListener('keydown', (e) => {
  if (!e.altKey || !e.metaKey) return;
  if (e.code === 'Digit0') {
    e.preventDefault();
    S.side = !S.side;
    renderStageKeep();
    return;
  }
  const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
  if (i >= 0) {
    e.preventDefault();
    setStage(STAGES[i]);
  }
});
function setStage(st) {
  S.stage = st;
  S.target = 'auto';
  S.confirm = null;
  closePop();
  syncCtl();
  renderStage();
  renderComposer();
}
function seg2(id, key, fn) {
  document.querySelectorAll(`#${id} button`).forEach((b) =>
    b.addEventListener('click', () => {
      S[key] = b.dataset.v;
      syncCtl();
      if (fn) fn();
    }),
  );
}
seg2('c-stage', 'stage', () => setStage(S.stage));
seg2('c-motion', 'motion');
seg2('c-lat', 'lat');
seg2('c-out', 'out');
seg2('c-name', 'name', () => {
  renderName();
  renderThread(false);
});
$('#c-reduce').onchange = (e) => {
  S.reduce = e.target.checked;
  applyTheme();
};
seg2('c-theme', 'theme', applyTheme);
seg2('c-plat', 'plat', () => renderStageKeep());
document.querySelectorAll('#c-account button').forEach((b) =>
  b.addEventListener('click', () => {
    S.account = b.dataset.v === '1';
    syncCtl();
    renderStageKeep();
    renderThread(false);
  }),
);
$('#ctlToggle').onclick = () => {
  const open = $('#ctlBody').hidden;
  $('#ctlBody').hidden = !open;
  $('#ctlToggle').setAttribute('aria-expanded', String(open));
};
function syncCtl() {
  [
    ['c-stage', 'stage'],
    ['c-motion', 'motion'],
    ['c-lat', 'lat'],
    ['c-out', 'out'],
    ['c-name', 'name'],
    ['c-theme', 'theme'],
    ['c-plat', 'plat'],
  ].forEach(([id, k]) =>
    document
      .querySelectorAll(`#${id} button`)
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === S[k]))),
  );
  $('#c-reduce').checked = S.reduce;
  document
    .querySelectorAll('#c-account button')
    .forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.v === '1') === S.account)));
}
$('#d-short').onclick = () => {
  setStage('create');
  S.target = 's3';
  renderComposer();
  send('', '/縮寫');
};
$('#d-long').onclick = () => {
  setStage('create');
  S.target = 'p1';
  renderComposer();
  send('把開場縮成兩句');
};
$('#d-xhs').onclick = () => {
  goField('xhs', 'title');
  send('只縮短小紅書標題，保留「第一個夏天」');
};
$('#d-tags').onclick = () => {
  goField('xhs', 'tags');
  quick('addTags');
};
$('#d-block').onclick = () => {
  S.plat = 'wx';
  S.account = false;
  setStage('publish');
  quick('check');
};
$('#yjDirBtn').onclick = () => {
  const d = $('#yjDir');
  const open = d.dataset.open !== 'true';
  d.dataset.open = String(open);
  $('#yjDirBtn').setAttribute('aria-expanded', String(open));
  $('#yjDirBtn').textContent = open ? '收起' : '方向說明';
};
$('#d-check').onclick = () => {
  setStage('publish');
  quick('check');
};
$('#d-reset').onclick = () => {
  Object.assign(S, {
    doc: DOC0(),
    fields: FIELDS0(),
    thread: [],
    job: null,
    target: 'auto',
    confirm: null,
    out: 'ok',
    plat: 'xhs',
    field: { xhs: 'title', wx: 'title' },
    marks: { xhsTitle: { by: 'user' }, xhsTags: { by: 'user' } },
    ref: false,
    account: false,
  });
  setStage('create');
  renderThread();
};

// ---------------- static presets for artboards (?preset=) ----------------
function U(t, cmd) {
  return { k: 'u', id: nid(), t, cmd };
}
function A(html) {
  return { k: 'a', id: nid(), html };
}
const DISCUSS =
  '開場三句都在「介紹本文」：「本文將完整介紹」「內容涵蓋……五個步驟」「按照以下步驟操作」，讀起來像說明書的目錄。<span class="loc">第 1 段</span>你的經歷要到第二段才出現。可以把開場換成你在陽台上的一個具體畫面，例如第一次看到果子轉紅的那天早上。';
function presetRes(t, cmd, label, to, extra = {}) {
  const from = currentText(t);
  applyText(t, to);
  const fs = Array.isArray(from) ? from.join('') : from,
    ts = Array.isArray(to) ? to.join('') : to;
  return Object.assign(
    {
      k: 'res',
      id: nid(),
      t,
      ttl: `已${cmd}${label}`,
      meta:
        t === 'p1'
          ? `改了 ${hunks(fs, ts)} 處 · ${len(fs)} → ${len(ts)} 字`
          : `${len(fs)} → ${len(ts)} 字`,
      from: fs,
      to: ts,
      fromRaw: from,
      toRaw: to,
    },
    extra,
  );
}
async function preset(p) {
  if (p === 'empty') return;
  if (p === 'discuss') {
    S.thread.push(U('開場哪裡像產品說明書？'), A(DISCUSS));
    return;
  }
  if (p === 'rewritten' || p === 'backtolatest') {
    S.thread.push(U('開場哪裡像產品說明書？'), A(DISCUSS), U('把開場縮成兩句'));
    S.thread.push(presetRes('p1', '改寫', '開場', REWRITE.p1, { long: true }));
    S.thread.push(U('第二句再短一點', '/縮寫'));
    S.thread.push(presetRes('s1b', '縮寫', '開場第二句', '六月底，果子红了。', { diffOpen: true }));
    if (p === 'backtolatest') {
      S.thread.push(
        U('第二段要不要也改得像日記？'),
        A(
          '可以，但第二段已經有日期和動作（播种、出芽、移进大盆），本來就像日記。比較該動的是材料那句：「土用的是……珍珠岩」打斷了時間線，建議移到「浇水与日照」一節。',
        ),
        U('那第三段呢？'),
        A(
          '第三段是全文最好的一段：有動作（用棉签授粉）、有時間（六月底）、有情緒（站了很久）。建議不動，只把分號換成逗號。',
        ),
        U('為什麼用「果子」不用「番茄」？'),
        A(
          '前一句已經說了「四棵番茄」，第二句再說「番茄」會重複；「果子」也比較像你在陽台上看到的樣子。要換回「番茄」也可以，說一聲就改。',
        ),
      );
    }
    return;
  }
  if (p === 'adaptField') {
    S.stage = 'adapt';
    return;
  }
  if (p === 'adapt') {
    S.stage = 'adapt';
    S.thread.push(U('只縮短小紅書標題，保留「第一個夏天」'));
    const r = presetRes('xhsTitle', '縮短', '標題', REWRITE.xhsTitle, {
      plat: 'xhs',
      diffOpen: true,
      prevMark: S.marks.xhsTitle,
    });
    S.marks.xhsTitle = { by: 'ai', id: r.id };
    S.thread.push(r);
    return;
  }
  if (p === 'adaptSwitched') {
    S.stage = 'adapt';
    S.plat = 'wx';
    S.thread.push(U('只縮短小紅書標題，保留「第一個夏天」'));
    const r = presetRes('xhsTitle', '縮短', '標題', REWRITE.xhsTitle, {
      plat: 'xhs',
      prevMark: S.marks.xhsTitle,
    });
    S.marks.xhsTitle = { by: 'ai', id: r.id };
    S.thread.push(r);
    return;
  }
  if (p === 'blocked') {
    S.stage = 'publish';
    S.plat = 'wx';
    S.account = false;
    S.thread.push(U('', '/檢查發布'), { k: 'chk', id: nid(), plat: 'wx' });
    return;
  }
  if (p === 'publish') {
    S.stage = 'publish';
    S.thread.push(
      U('', '/檢查發布'),
      { k: 'chk', id: nid(), plat: 'xhs' },
      U('這個建議一定要改嗎？'),
      A(
        '不一定。小紅書在動態裡大約顯示前 20 字，超出的部分會被截斷；你的標題重點「第一个夏天」在前面，被截掉的是「第一批红果子」。想保留完整意思，可以讓我縮到 20 字內。',
      ),
    );
    return;
  }
  if (p === 'slash') {
    S.thread.push(U('開場哪裡像產品說明書？'), A(DISCUSS));
    return;
  }
  if (p === 'scope') {
    S.thread.push(U('開場哪裡像產品說明書？'), A(DISCUSS));
    return;
  }
  if (p === 'full') {
    S.target = 'full';
    S.thread.push(U('開場哪裡像產品說明書？'), A(DISCUSS), U('', '/潤色'));
    S.confirm = { cmd: '/潤色' };
    return;
  }
  if (p === 'lm') {
    S.thread.push(U('開場哪裡像產品說明書？'), A(DISCUSS));
    return;
  }
  if (p === 'fullprompt') {
    S.thread.push(U('', '/找錯字與重複'), { k: 'fp', id: nid() });
    return;
  }
  if (p === 'candidate') {
    S.target = 's3';
    S.thread.push(U('', '/縮寫'));
    applyText('s3', '按照下面的步骤做，就能收获第一批番茄。');
    S.thread.push({
      k: 'cand',
      id: nid(),
      t: 's3',
      why: '這句在送出後被你改過，為了不蓋掉你的修改，沒有寫入。核對那句後，可以把下面的改寫套用到目前版本。',
      text: REWRITE.s3,
    });
    return;
  }
  if (p === 'extract') {
    S.stage = 'adapt';
    S.thread.push(U('', '/提取發布資料'), { k: 'ext', id: nid() });
    return;
  }
  if (p === 'stopped') {
    S.target = 's3';
    S.thread.push(U('', '/縮寫'), {
      k: 'st',
      id: nid(),
      t: '已停止，原文沒有改動',
      tg: '原稿 · 開場末句',
      btn: ['重試', 'retry'],
    });
    return;
  }
  if (p === 'failed') {
    S.target = 's3';
    S.thread.push(U('', '/縮寫'), {
      k: 'st',
      err: true,
      id: nid(),
      t: '改寫失敗：連線中斷，原文沒有改動',
      btn: ['重試', 'retry'],
    });
    return;
  }
}
async function afterPreset(p) {
  if (p === 'slash') {
    inp.value = '/';
    updSend();
    openPop('slash', '/');
  }
  if (p === 'slashq') {
    inp.value = '/縮';
    updSend();
    openPop('slash', '/縮');
  }
  if (p === 'scope') openPop('target');
  if (p === 'lm') openPop('lm');
  if (p === 'backtolatest') {
    const th = $('#thread');
    th.scrollTop = 120;
    S.unread = true;
    renderLatest();
  }
}
let wasDocked = docks();
window.addEventListener('resize', () => {
  if (docks() !== wasDocked) {
    wasDocked = docks();
    renderStageKeep();
  }
});
(async function init() {
  $('#moreBtn').innerHTML = ICON.more;
  $('#lmBtn').innerHTML = `跟隨原文 · opus-5-5${ICON.chev}`;
  $('#sendBtn').innerHTML = ICON.send;
  // ?clean=1: the app alone, for screenshots (no prototype controls)
  if (Q.get('clean') === '1' || Q.get('shot')) document.body.classList.add('clean');
  const p = Q.get('preset');
  if (p) await preset(p === 'slashq' ? 'slash' : p);
  if (Q.get('dir') === '0') $('#yjDir')?.setAttribute('hidden', '');
  syncCtl();
  renderName();
  renderStage();
  renderComposer();
  renderThread();
  if (p) await afterPreset(p);
  window.qc = { S, send, quick, setStage, runBodyJob, preset, act };
})();
