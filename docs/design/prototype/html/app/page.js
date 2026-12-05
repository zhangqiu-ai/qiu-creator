// QC-212 part 2: the v2 app as a clickable local prototype. Every view is the app's own DOM (app-snapshots/, from
// tools/app-capture.spec.ts); this file only picks which one shows, joins the editor's side panel to a stage, opens
// ⌘K and follows clicks. Nothing is sent anywhere.
const { Q, toast, nameOf } = window.QCP;
const $ = (s, r = document) => r.querySelector(s);
const SNAP = window.QC_SNAP;
const STAGES = ['create', 'adapt', 'publish'];
const NEXT = { create: 'adapt', adapt: 'publish', publish: 'publish' };
const VIEWS = ['library', 'project', 'edit', 'assets', 'ai', 'prompts', 'settings'];
/** 設定's categories the prototype draws (the app opens 設定 on 外觀). */
const CATEGORIES = { 外觀: 'settings', 'AI 服務': 'settings-ai', 發布帳號: 'settings-accounts' };
/** Side panel tabs drawn here; AI is 頁間, on its own page. */
const SIDE_SNAP = { 歷史: 'edit-history', 素材: 'edit-media' };
const WORK = '阳台种番茄的第一个夏天';

const S = {
  view: VIEWS.includes(Q.get('view')) ? Q.get('view') : 'library',
  stage: STAGES.includes(Q.get('stage')) ? Q.get('stage') : 'create',
  side: Object.hasOwn(SIDE_SNAP, Q.get('side') ?? '') ? Q.get('side') : 'none',
  lastSide: '歷史',
  cat: Object.hasOwn(CATEGORIES, Q.get('cat') ?? '') ? Q.get('cat') : '外觀',
  empty: Q.get('empty') === '1',
  /** ⌘K: null closed, else the query typed so far */
  palette: Q.has('palette') ? (Q.get('q') ?? '') : null,
};
if (S.empty && (S.view === 'edit' || S.view === 'project')) S.view = 'library';

function snapName() {
  switch (S.view) {
    case 'library':
      return S.empty ? 'empty-library' : 'library';
    case 'project':
      return 'library-project';
    case 'assets':
      return S.empty ? 'empty-assets' : 'assets';
    case 'settings':
      return CATEGORIES[S.cat];
    case 'edit':
      return `edit-${S.stage}`;
    default:
      return S.view;
  }
}
function pane() {
  return $('#root .tab-pane:not([hidden])');
}
function parse(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content;
}

// ---------------- render ----------------
function render() {
  const snap = SNAP[snapName()];
  window.QCP.htmlAttrs(snap);
  window.QCP.theme = S.theme ?? window.QCP.theme;
  window.QCP.applyTheme();
  $('#root').innerHTML = snap.root;
  $('#portals').innerHTML = '';
  // a picture of the app: its fields do not keep input (not readOnly: the app greys read-only fields)
  $('#root')
    .querySelectorAll('textarea, input')
    .forEach((e) => {
      e.tabIndex = -1;
    });
  // the app's popovers (toasts, tooltips, an old ⌘K) stay shut; only the prototype's own ⌘K opens
  $('#root')
    .querySelectorAll('[popover]')
    .forEach((e) => e.remove());
  if (S.view === 'edit') {
    joinSide();
    window.QCP.recentreCroppers($('#root'));
  }
  // No platform tags in the status bar in any stage (QC-214): the app's publish stage still shows one
  pane()?.querySelector('footer.v2-status .v2-status__now')?.remove();
  wire();
  if (S.palette !== null) openPalette();
  renderControls();
  syncUrl();
}

/**
 * The work's side panel on any stage. The app's closed stage is joined with the panel the app draws for that tab,
 * and docked as on 創作: in 適配 and 發布 too the workspace narrows and nothing is covered (QC-214's target; the
 * app today lays the panel over 適配's fields as a drawer).
 */
function joinSide() {
  const p = pane();
  const side = p?.querySelector(':scope > section.side');
  if (!p || !side) return;
  const toggle = p.querySelector('.v2-modebar__side');
  if (S.side === 'none') return;
  const src = parse(SNAP[SIDE_SNAP[S.side]].root).querySelector(
    '.tab-pane:not([hidden]) > section.side',
  );
  if (!src) return;
  src.className = 'side side--open';
  src.style.width = '380px';
  side.replaceWith(src);
  if (toggle) {
    toggle.setAttribute('aria-expanded', 'true');
    toggle.dataset.tip = '收起側邊欄  ⌥⌘0';
  }
}

// ---------------- clicks ----------------
function go(patch) {
  Object.assign(S, patch);
  if (S.empty && (S.view === 'edit' || S.view === 'project')) {
    toast('全新的工作區沒有作品，也沒有項目');
    S.view = 'library';
  }
  render();
  window.scrollTo(0, 0);
}
function toYejian() {
  location.href = window.QCP.href('yejian/index.html', { stage: S.stage });
}
function notDrawn(what) {
  toast(`原型沒有畫「${what}」`);
}
function wire() {
  const root = $('#root');
  // sidebar
  root.querySelectorAll('nav[aria-label="主導航"] button').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const name = nameOf(b);
      const t = window.QCP.navTarget(name);
      if (!t) return notDrawn(name.replace(/⌘N$/, ''));
      if (t.palette) return go({ palette: '' });
      go({ view: t.view, cat: '外觀' });
    });
  });
  // work cards
  root.querySelectorAll('main .wcard').forEach((c) => {
    c.addEventListener('click', (e) => {
      e.preventDefault();
      if (c.textContent.includes('阳台种番茄') || c.textContent.includes('本文将完整介绍阳台'))
        return go({ view: 'edit', stage: 'create' });
      notDrawn(c.querySelector('.wcard__title')?.textContent.trim() ?? '這張卡');
    });
  });
  const byName = (name, fn) =>
    root.querySelectorAll('main button').forEach((b) => {
      if (nameOf(b) === name)
        b.addEventListener('click', (e) => {
          e.preventDefault();
          fn();
        });
    });
  byName('Prompt 庫', () => go({ view: 'prompts' }));
  byName('前往設定', () => go({ view: 'settings', cat: 'AI 服務' }));
  // 設定
  root.querySelectorAll('.set-nav__item').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const name = nameOf(b);
      if (CATEGORIES[name]) go({ cat: name });
      else notDrawn(name);
    });
  });
  root.querySelectorAll('.theme-card').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const name = nameOf(b);
      S.theme = name.startsWith('深色')
        ? 'dark'
        : name.startsWith('淺色')
          ? 'light'
          : matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light';
      render();
    });
  });
  if (S.view === 'edit') wireEditor();
}
$('#root').addEventListener('input', (e) => {
  const f = e.target;
  if (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement) {
    f.value = f.defaultValue;
    toast('原型的欄位不能輸入');
  }
});
// anything else in the app does nothing here, and says so (#root stays; its content is replaced)
$('#root').addEventListener('click', (e) => {
  const b = e.target.closest('button, [role="tab"], [role="option"], a');
  if (!b || e.defaultPrevented) return;
  e.preventDefault();
  const name = nameOf(b);
  if (name) notDrawn(name.length > 16 ? `${name.slice(0, 16)}…` : name);
});
function wireEditor() {
  const p = pane();
  if (!p) return;
  // stage fan: the sector under the pointer (創作 on top, 發布 at the bottom); the face goes to the next stage
  const hit = $('#root .v2-fan__hit');
  hit?.addEventListener('click', (e) => {
    e.preventDefault();
    const r = hit.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = r.bottom - e.clientY;
    if (Math.hypot(dx, dy) < 48)
      return go({ stage: { create: 'adapt', adapt: 'publish', publish: 'create' }[S.stage] });
    const a = (Math.atan2(dy, dx) * 180) / Math.PI;
    go({ stage: a > 60 ? 'create' : a > 30 ? 'adapt' : 'publish' });
  });
  p.querySelector('.v2-modebar__primary')?.addEventListener('click', (e) => {
    e.preventDefault();
    go({ stage: NEXT[S.stage] });
  });
  p.querySelector('.v2-modebar__side')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (S.side === 'none') go({ side: S.lastSide });
    else go({ side: 'none' });
  });
  p.querySelectorAll('section.side .side__tab').forEach((t) => {
    t.addEventListener('click', (e) => {
      e.preventDefault();
      const name = nameOf(t).replace(/\s.*$/, '');
      if (name === 'AI') return toYejian();
      if (!SIDE_SNAP[name]) return notDrawn(name);
      go({ side: name, lastSide: name });
    });
  });
  // the other open work's tab
  $('#root')
    .querySelectorAll('.tab-slot > [role="tab"]')
    .forEach((t) => {
      if (!t.textContent.includes(WORK))
        t.addEventListener('click', (e) => {
          e.preventDefault();
          notDrawn(t.textContent.trim());
        });
    });
}

// ---------------- ⌘K ----------------
const PAL_GO = {
  全部作品: { view: 'library' },
  素材庫: { view: 'assets' },
  'AI 工作台': { view: 'ai' },
  'Prompt 庫': { view: 'prompts' },
  設定: { view: 'settings', cat: '外觀' },
  外觀: { view: 'settings', cat: '外觀' },
  'AI 服務': { view: 'settings', cat: 'AI 服務' },
  發布帳號: { view: 'settings', cat: '發布帳號' },
  [WORK]: { view: 'edit', stage: 'create' },
};
const paletteDialog = (name) => parse(SNAP[name].root).querySelector('.scrim[role="dialog"]');
function paletteList(q) {
  const base = paletteDialog('palette').querySelector('.palette__list');
  if (q === '') return base.innerHTML;
  if (/[番茄]|阳台|tomato/i.test(q) && !S.empty)
    return paletteDialog('palette-query').querySelector('.palette__list').innerHTML;
  // commands whose name has the query, in their groups
  const list = base.cloneNode(true);
  list.querySelectorAll('.palette__item').forEach((i) => {
    if (!i.textContent.includes(q)) i.remove();
  });
  list.querySelectorAll('.palette__group').forEach((g) => {
    if (!g.querySelector('.palette__item')) g.remove();
  });
  return list.querySelector('.palette__item')
    ? list.innerHTML
    : '<div class="palette__empty" role="status">沒有符合的結果</div>';
}
function openPalette() {
  const dlg = paletteDialog('palette');
  if (!dlg) return;
  $('#portals').replaceChildren(dlg);
  $('#root .v2-sb__search')?.setAttribute('aria-expanded', 'true');
  dlg.showPopover?.();
  const input = dlg.querySelector('.palette__input');
  input.value = S.palette ?? '';
  input.removeAttribute('value');
  const list = dlg.querySelector('.palette__list');
  const fill = () => {
    list.innerHTML = paletteList(input.value.trim());
    const items = [...list.querySelectorAll('.palette__item')];
    items.forEach((it, i) => {
      it.setAttribute('aria-selected', String(i === 0));
      it.toggleAttribute('data-highlighted', i === 0);
      it.addEventListener('click', () => choose(it));
      it.addEventListener('mousemove', () => highlight(it));
    });
  };
  const highlight = (it) => {
    list.querySelectorAll('.palette__item').forEach((x) => {
      x.setAttribute('aria-selected', String(x === it));
      x.toggleAttribute('data-highlighted', x === it);
    });
  };
  const choose = (it) => {
    const label = it.querySelector('.palette__label')?.textContent.trim() ?? '';
    const to = PAL_GO[label];
    if (!to) {
      closePalette();
      return notDrawn(label);
    }
    go({ ...to, palette: null });
  };
  fill();
  input.addEventListener('input', () => {
    S.palette = input.value;
    fill();
    syncUrl();
  });
  input.addEventListener('keydown', (e) => {
    const items = [...list.querySelectorAll('.palette__item')];
    const at = items.findIndex((x) => x.hasAttribute('data-highlighted'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
      if (n) {
        highlight(n);
        n.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter' && !e.isComposing && items[at]) {
      e.preventDefault();
      choose(items[at]);
    }
  });
  dlg.querySelector('.palette__away')?.addEventListener('click', closePalette);
  input.focus();
}
function closePalette() {
  S.palette = null;
  $('#portals').innerHTML = '';
  $('#root .v2-sb__search')?.setAttribute('aria-expanded', 'false');
  syncUrl();
}

// ---------------- keys ----------------
document.addEventListener('keydown', (e) => {
  if (e.metaKey && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (S.palette === null) {
      S.palette = '';
      openPalette();
      syncUrl();
    } else closePalette();
  } else if (e.key === 'Escape' && S.palette !== null) {
    e.preventDefault();
    closePalette();
  } else if (S.view === 'edit' && e.metaKey && e.altKey && /^Digit[123]$/.test(e.code)) {
    e.preventDefault();
    go({ stage: STAGES[Number(e.code.slice(5)) - 1] });
  } else if (S.view === 'edit' && e.metaKey && e.altKey && e.code === 'Digit0') {
    e.preventDefault();
    go({ side: S.side === 'none' ? S.lastSide : 'none' });
  }
});

// ---------------- prototype controls ----------------
function seg(id, value, fn) {
  const el = $(id);
  el.querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.v === value));
    b.onclick = () => fn(b.dataset.v);
  });
}
function renderControls() {
  seg('#c-view', S.view, (v) => go({ view: v, palette: null }));
  seg('#c-stage', S.view === 'edit' ? S.stage : '', (v) => go({ view: 'edit', stage: v }));
  seg('#c-side', S.view === 'edit' ? S.side : '', (v) => {
    if (v === 'AI') return toYejian();
    go({ view: 'edit', side: v, lastSide: v === 'none' ? S.lastSide : v });
  });
  seg('#c-theme', window.QCP.theme, (v) => {
    S.theme = v;
    render();
  });
  seg('#c-empty', S.empty ? '1' : '0', (v) => go({ empty: v === '1' }));
  $('#d-palette').onclick = () => go({ palette: '' });
  $('#d-query').onclick = () => go({ palette: '番茄' });
}
$('#ctlToggle').addEventListener('click', () => {
  const body = $('#ctlBody');
  body.hidden = !body.hidden;
  $('#ctlToggle').setAttribute('aria-expanded', String(!body.hidden));
});
function syncUrl() {
  const u = new URLSearchParams();
  u.set('view', S.view);
  if (S.view === 'edit') {
    u.set('stage', S.stage);
    if (S.side !== 'none') u.set('side', S.side);
  }
  if (S.view === 'settings' && S.cat !== '外觀') u.set('cat', S.cat);
  if (S.empty) u.set('empty', '1');
  if (S.palette !== null) {
    u.set('palette', '1');
    if (S.palette) u.set('q', S.palette);
  }
  if (window.QCP.theme === 'dark') u.set('theme', 'dark');
  if (window.QCP.clean) u.set('clean', '1');
  history.replaceState(null, '', `?${u.toString()}`);
}

render();
