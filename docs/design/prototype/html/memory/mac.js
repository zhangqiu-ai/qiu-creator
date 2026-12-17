// QC-277: where memory shows on the Mac. The window is the app's own DOM (app-snapshots/mem-*.js, 簡體 interface);
// this file only draws what memory adds to it, and makes the main flow clickable. Nothing is sent anywhere.
const { toast } = window.QCP;
const { Q, t, len, DRAFT, memories, TITLE18, ATTACHED, CLASH, LONG, SHORT } = window.MX;
const SNAP = window.QC_SNAP;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (name, size = 14) =>
  (window.QC_ICONS.icons[name] ?? '').replace(
    /width="\d+" height="\d+"/,
    `width="${size}" height="${size}"`,
  );

// [value, label, the app's screen under it]
const FLOW = [
  ['bot', '說「以後…」', 'botsources'],
  ['saved', '已記住', 'botsources'],
  ['start', '起草', 'start'],
  ['drafted', '起草好了', 'drafted'],
  ['titled', '標題沒守住', 'titled'],
  ['fixed', '縮好了', 'titled'],
  ['settings', '到設定', 'settings'],
  ['forget', '忘記', 'forget'],
  ['forgotten', '忘了', 'settings'],
];
const WRITE = [
  ['list', '看是哪幾條', 'start'],
  ['off', '這次不用', 'start'],
  ['docmenu', '改寫選單', 'docmenu'],
  ['titlemenu', '標題選單', 'titlemenu'],
  ['bang', '正文沒守住', 'drafted'],
  ['adapt', '適配欄位', 'adapt'],
  ['fieldmenu', '欄位選單', 'fieldmenu'],
  ['plan', '補齊', 'plan'],
  ['filled', '欄位沒守住', 'filled'],
  ['over', '也超過平台上限', 'filled'],
];
const TALK = [
  ['sources', '來源收合', 'botsources'],
  ['opened', '來源展開', 'botsources'],
  ['many', '超過數量', 'botsources'],
  ['manyall', '超過數量：全部', 'botsources'],
  ['chat', '作品對話', 'chat'],
  ['models', '模型選單', 'models'],
  ['noread', '讀不到記憶', 'botsources'],
  ['changed', '要重新送出', 'botsources'],
];
const CASES = [
  ['none', '沒有記憶：起草', 'start'],
  ['noneset', '沒有記憶：設定', 'settings'],
  ['alloff', '全部停用', 'settings'],
  ['clash', '兩條衝突', 'settings'],
  ['correct', '更正', 'settings'],
  ['source', '看來源', 'settings'],
  ['startnoread', '讀不到：起草', 'start'],
  ['startchanged', '剛更新：起草', 'start'],
  ['setfail', '讀不到：設定', 'settings'],
];
const ALL = [...FLOW, ...WRITE, ...TALK, ...CASES];
const S = {
  show: ALL.some((x) => x[0] === Q.get('show')) ? Q.get('show') : 'bot',
  theme: window.QCP.theme,
};
/** The memories of the demo; the flow adds the title rule and takes it away. */
let M, USE, OPEN, EDIT, TIMER;
let FREE = false;
let ALL58 = false;
const active = () => M.filter((m) => !m.off);
const here = () => active().length > 0;
const where = (m) => (m.scope === 'personal' ? t('personal') : m.scope);
const ruleText = (m) => (m.rule ? t('auto', { r: t(m.rule.key, m.rule) }) : t('byAi'));

function reset() {
  clearTimeout(TIMER);
  M = [TITLE18(), ...memories()];
  if (['bot', 'none', 'noneset', 'forgotten'].includes(S.show)) M = memories();
  if (['none', 'noneset'].includes(S.show)) M = [];
  if (S.show === 'alloff') M.forEach((m) => (m.off = true));
  if (S.show === 'clash') M = [...CLASH.map((m) => ({ ...m })), ...memories()];
  USE = S.show !== 'off';
  OPEN = ['list', 'source'].includes(S.show) ? 'title' : null;
  if (['opened', 'many', 'manyall'].includes(S.show)) OPEN = 'src';
  ALL58 = S.show === 'manyall';
  EDIT = S.show === 'correct' ? 'title' : null;
}

// ---------------- pieces ----------------
const tick = () =>
  `<button type="button" class="mx-box" role="checkbox" aria-checked="${USE}" aria-label="${t('use')}" data-act="use">${icon('check', 12)}</button>`;
const items = (list) =>
  list.map((m) => `<li>${esc(m.text)}<small>${esc(where(m))}</small></li>`).join('');
const manage = () =>
  `<button type="button" class="mx-link" data-act="go" data-v="settings">${t('manage')}</button>`;
/** How many apply, which is also the way to see them. */
const howMany = () =>
  USE
    ? `<button type="button" class="mx-link num" data-act="open" data-id="title" aria-expanded="${OPEN !== null}" title="${t('view')}" aria-label="${t('n', { n: active().length })}, ${t('view')}">${t('n', { n: active().length })}</button>`
    : `<span class="mx-n">${t('notNow')}</span>`;
/** The tick before a send, with the memories one press away. Nothing at all when none apply. */
function useRow() {
  if (!here()) return '';
  return `<div class="mx-userow"><label class="mx-use">${tick()}<span>${t('use')}</span></label>${howMany()}</div>${
    OPEN !== null && USE ? `<ul class="mx-list">${items(active())}<li>${manage()}</li></ul>` : ''
  }`;
}
/** The same tick as the last line of an AI menu. It stays open: the tick is for the action picked next. */
const menuTick = (itemClass) =>
  `<div class="pop__sep" role="separator"></div><div class="${itemClass} mx-mi" role="menuitemcheckbox" aria-checked="${USE}" tabindex="-1" data-act="use">${icon('check', 15)}${t('use')}<span class="mx-mi__n num">${USE ? t('n', { n: active().length }) : t('notNow')}</span></div>`;
const unmet = (say, go, act) =>
  `<div class="mx-unmet" role="status">${icon('alertCircle', 14)}<span class="num">${say}</span><button type="button" class="mx-go num" data-act="${act}">${go}</button><button type="button" class="mx-x" data-act="dismiss" aria-label="${t('hide')}" title="${t('hide')}">${icon('close', 12)}</button></div>`;
/** The length the user set for titles, if a memory in use says one. */
const limit = () => active().find((m) => m.rule?.key === 'maxTitle')?.rule.m ?? null;
/** Nothing is said about a write that was sent without the memories. */
const longTitle = () =>
  FREE || !limit() || len(LONG) <= limit()
    ? ''
    : unmet(t('longTitle', { a: len(LONG), m: limit() }), t('cut', { m: limit() }), 'cut');

/** What an answer went by: used and only attached are two things, closed until asked for. */
function sources({ used, sent, omitted = 0, open }) {
  const label = [
    used.length ? t('used', { n: used.length }) : '',
    sent.length ? t(used.length ? 'also' : 'only', { n: sent.length }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const rows = (list) =>
    list.map((m) => `<p>${esc(m.text)}<small>${esc(where(m))}</small></p>`).join('');
  const part = (head, list) => (list.length ? `<b>${head}</b>${rows(list)}` : '');
  // a long tail of attached ones stays shut, so the used ones are what an open list shows
  const rest =
    sent.length > 5
      ? `<button type="button" class="mx-link mx-all num" aria-expanded="${ALL58}" data-act="all">${t('alsoH')} · ${t('n', { n: sent.length })}${icon(ALL58 ? 'chevronUp' : 'chevronDown', 12)}</button>${ALL58 ? `<div class="mx-long" role="region" tabindex="0" aria-label="${t('alsoH')}">${rows(sent)}</div>` : ''}`
      : part(t('alsoH'), sent);
  return `<div class="mem-details" data-slot="collapsible"><button type="button" class="btn btn--ghost btn--small num" aria-expanded="${open}" data-act="src">${icon('chevronRight', 14)}${label}</button>${
    open
      ? `<div class="mx-src">${part(t('usedH'), used)}${rest}<div class="mx-foot">${omitted ? `<span class="num">${t('omitted', { n: omitted })}</span>` : ''}${manage()}</div></div>`
      : ''
  }</div>`;
}

// ---------------- each screen ----------------
const pane = () => $('#root .tab-pane:not([hidden])') ?? $('#root');
/** The article as it would read: the captured draft is cut short by the app's own checks on the fake service. */
function article(title, bang) {
  const body = $('.qc-md-editor__content', pane());
  const ps = [...DRAFT];
  if (bang) ps[0] = ps[0].replace('小绿点。', '小绿点！');
  const p0 = $('p', body);
  body.innerHTML = ps
    .map((s) => {
      const p = p0.cloneNode(false);
      p.textContent = s;
      return p.outerHTML;
    })
    .join('');
  const n = ps.join('').replace(/[\p{P}\s]/gu, '').length;
  const note = $('.cr-note > span:not(.spin)', pane());
  if (note) note.textContent = `AI 起草了 ${n} 字 · 发布前请核对事实`;
  const all = document.createTreeWalker($('#root'), NodeFilter.SHOW_TEXT);
  while (all.nextNode())
    if (/^131( 字)?$/.test(all.currentNode.data.trim()))
      all.currentNode.data = all.currentNode.data.replace('131', String(n));
  const head = $('.cr-menu__head');
  if (head) head.textContent = `整篇 · ${n} 字`;
  if (title) {
    const old = $('.v2-doc-title', pane()).textContent;
    $('.v2-doc-title', pane()).value = title;
    const w = document.createTreeWalker($('#root'), NodeFilter.SHOW_TEXT);
    while (w.nextNode())
      if (w.currentNode.data === old && !w.currentNode.parentElement.closest('textarea'))
        w.currentNode.data = title;
  }
}
/** The counts beside the title, for the title now in it. */
function counts(title) {
  $$('.own-count', pane()).forEach((c) => {
    const limit = Number(c.textContent.split('/')[1]);
    if (len(title) <= limit) c.remove();
    else if ($$('*', c).length) c.lastChild.textContent = `${len(title)}/${limit}`;
  });
}
const DRAW = {
  start() {
    const box = $('.cr-start', pane());
    const line = $('.cr-start__line', box);
    if (here() && S.show !== 'startnoread') {
      line.insertAdjacentHTML('beforebegin', useRow());
      if (USE) line.textContent = `${t('sendsWith')} · 预估最多 US$1.30`;
    }
    if (S.show === 'startnoread')
      line.insertAdjacentHTML(
        'beforebegin',
        `<div class="mx-userow is-sub">${t('cantRead')}</div>`,
      );
    if (S.show === 'startchanged')
      line.insertAdjacentHTML(
        'afterend',
        `<div class="mx-err" role="status">${t('changed')}<button type="button" class="link-btn" data-act="draft">${t('redraft')}</button></div>`,
      );
    $('.ui-btn--ai', box).dataset.act = 'draft';
  },
  drafted() {
    article(null, S.show === 'bang');
    if (S.show === 'bang')
      $('.cr-note', pane()).insertAdjacentHTML('afterend', unmet(t('bang'), t('fixIt'), 'fixbang'));
    if (S.show === 'docmenu')
      $('.v2-edtb__pop[role="menu"]').insertAdjacentHTML('beforeend', docTick());
    $('.fill-pair .ui-btn', pane()).dataset.act = 'title';
  },
  titled() {
    const title = S.show === 'fixed' ? SHORT : null;
    article(title, false);
    if (title) counts(title);
    const foot = $('.own-foot--title', pane());
    if (S.show === 'titled' && M.some((m) => m.id === 'title'))
      foot.insertAdjacentHTML('afterend', longTitle());
    if (S.show === 'titlemenu')
      $('.own-foot--title [role="menu"]').insertAdjacentHTML(
        'beforeend',
        menuTick('pop__item ui-menu__item'),
      );
    $('.fill-pair .ui-btn', pane()).dataset.act = 'title';
  },
  adapt() {
    if (here() && USE !== null)
      $$(
        '.pd-card[data-field="summary"] .fill-pair, .pd-card[data-field="tags"] .fill-pair',
        pane(),
      ).forEach((p) => {
        if (!$('.fill-split', p))
          p.insertAdjacentHTML(
            'beforeend',
            `<button type="button" class="ui-btn ui-btn--sm ui-btn--icon fill-split ui-btn--ai" data-act="na" aria-label="其他 AI 操作">${icon('chevronDown', 12)}</button>`,
          );
      });
    if (S.show === 'fieldmenu') {
      $('.pd-card[data-field="title"] .fill-mark', pane())?.remove();
      $('.pd-card [role="menu"]').insertAdjacentHTML('beforeend', docTick());
    }
    const pop = $('.fill-pop--plan');
    if (pop) {
      $('.fill-from', pop).insertAdjacentHTML(
        'afterend',
        here()
          ? `<label class="fill-row mx-planrow"><button type="button" class="mx-box" role="checkbox" aria-checked="${USE}" aria-label="${t('use')}" data-act="use">${icon('check', 12)}</button><span>${t('use')} ${howMany()}${OPEN && USE ? `<ul class="mx-list">${items(active())}<li>${manage()}</li></ul>` : ''}</span></label>`
          : '',
      );
    }
    if (S.show === 'filled' || S.show === 'over') {
      const card = $('.pd-card[data-field="title"]', pane());
      // 比建議長 and 超過你設定的 are the same remark: the person's own number is the one worth saying
      $('.fill-mark', card)?.remove();
      if (S.show === 'filled') $('.pd-foot2', card).insertAdjacentHTML('afterend', longTitle());
      else {
        // over the platform's limit as well: the app's own warning stands, and one press settles both
        const btn = $('.fill-pair .ui-btn', card);
        btn.classList.replace('ui-btn--ghost', 'ui-btn--ai');
        btn.classList.remove('fill-quiet');
        $('.ui-btn__label', btn).textContent = t('cut', { m: Math.min(limit() ?? 20, 20) });
        btn.dataset.act = 'cut';
        const split = $('.fill-split', card);
        split.classList.replace('ui-btn--ghost', 'ui-btn--ai');
        split.classList.remove('fill-quiet');
        $('.pd-count', card).textContent = '21 / 20';
        $('.pd-count', card).classList.add('pd-count--over');
        const tabs = $$('.v2-platbar [role="tab"]', pane());
        const red = tabs.find((x) => x.textContent.includes('小红书'));
        tabs.forEach((x) => {
          x.setAttribute('aria-selected', String(x === red));
          x.toggleAttribute('data-selected', x === red);
        });
        const ind = $('.v2-platbar .pv-ind', pane());
        ind.style.setProperty('--active-tab-left', `${red.offsetLeft}px`);
        ind.style.setProperty('--active-tab-width', `${red.offsetWidth}px`);
        ind.style.setProperty(
          '--active-tab-right',
          `${red.parentElement.clientWidth - red.offsetLeft - red.offsetWidth}px`,
        );
        $$('.v2-adapt-bar .num, .num', pane()).forEach((e) => {
          if (e.textContent.trim() === '21 / 30') e.textContent = '21 / 20';
        });
      }
    }
  },
  chat() {
    article(SHORT, false);
    counts(SHORT);
    $('.mem-details', pane()).outerHTML = sources({
      used: [],
      sent: active().slice(0, 3),
      open: OPEN !== null,
    });
  },
  settings() {
    const list = $('.mem-panel .set-list');
    // the app draws the dialog inside the row it is about; the rows are drawn anew here
    const ask = $('.scrim', list);
    if (ask) {
      $('#portals').append(ask);
      ask.showPopover();
    }
    if (S.show === 'setfail')
      list.innerHTML = `<div class="mx-empty" role="status"><span>${t('loadFail')}</span><button type="button" class="btn btn--small" data-act="go" data-v="settings">${t('retry')}</button></div>`;
    else if (M.length === 0)
      list.innerHTML = `<div class="mx-empty"><b>${t('none')}</b><span>${t('noneHint')}</span></div>`;
    else list.innerHTML = M.map(row).join('');
    if (S.show !== 'forget') return;
    const d = $('.dialog--small', ask);
    $('.dialog__title', d).textContent = t('forgetTitle');
    const gone = M.find((m) => m.id === (FORGET ?? 'title')) ?? M[0];
    $('.dialog__body', d).innerHTML =
      `<div class="mx-forget"><p>${esc(gone.text)}</p><ul><li>${t('forget1')}</li><li>${t('forget2')}</li><li>${t('forget3')}</li></ul></div>`;
    const [no, yes] = $$('.dialog__foot .btn', d);
    no.textContent = t('cancel');
    no.dataset.act = 'go';
    no.dataset.v = 'settings';
    yes.textContent = t('forget');
    yes.dataset.act = 'forgotten';
  },
  bot() {
    const thread = $('.bot-thread');
    const [answer, ask] = $$('.bot-task', thread);
    const old = $('.mem-details', answer);
    const meta = (el) => $('.bot-task__meta time', el);
    meta(answer).textContent = '09:18';
    meta(ask).textContent = '09:20';
    if (S.show === 'bot' || S.show === 'saved') {
      answer.remove();
      const card = $('.bot-confirm', ask);
      const it = TITLE18();
      const what = `<p class="mx-what">${esc(it.text)}</p><p class="mx-where">${t('personalWhere')} · ${ruleText(it)}</p>`;
      $('.bot-task__steps', ask).remove();
      $('.bot-task__reply', ask).remove();
      if (S.show === 'bot') {
        card.innerHTML = `<div class="bot-line"><strong>${t('askTitle')}</strong><time>${t('expires')}</time></div>${what}<div class="bot-line"><button type="button" class="btn btn--small btn--primary" data-act="go" data-v="saved">${t('remember')}</button><button type="button" class="btn btn--small" data-act="skip">${t('skip')}</button><button type="button" class="btn btn--small btn--ghost" data-act="reword">${t('edit')}</button></div>`;
      } else {
        $('.bot-task__meta strong', ask).textContent = t('saved');
        $('.bot-task__meta strong', ask).dataset.status = 'succeeded';
        card.outerHTML = EDIT
          ? `<div class="mx-saved"><textarea class="input" rows="2">${esc(it.text)}</textarea><div class="bot-line"><button type="button" class="btn btn--small" data-act="edit">${t('cancel')}</button><button type="button" class="btn btn--small btn--primary" data-act="edit">${t('save')}</button></div></div>`
          : `<div class="mx-saved">${what}<div class="bot-line"><button type="button" class="btn btn--small" data-act="edit" data-id="title">${t('correct')}</button><button type="button" class="btn btn--small btn--ghost" data-act="forget" data-id="title">${t('forget')}</button></div></div>`;
      }
      const last = $$('.bot-line', ask).at(-1);
      if (last.matches('article > .bot-line')) last.remove();
    } else {
      ask.remove();
      $('.bot-task__steps', answer)?.remove();
      if (S.show === 'noread') old.outerHTML = `<p class="mx-quiet">${t('noRead')}</p>`;
      else
        old.outerHTML = sources({
          used: M.filter((m) => ['title', 'tone'].includes(m.id)),
          sent: S.show.startsWith('many') ? ATTACHED : M.filter((m) => m.id === 'bang'),
          omitted: S.show.startsWith('many') ? 5 : 0,
          open: OPEN === 'src',
        });
    }
    if (S.show === 'changed') {
      $('.bot-compose').insertAdjacentHTML(
        'afterbegin',
        `<div class="mx-err" role="status">${t('changed')}</div>`,
      );
      $('.bot-input').value = '再给我三个更短的';
      const send = $('.bot-compose .btn--primary');
      send.disabled = false;
      send.removeAttribute('data-disabled');
      send.dataset.act = 'go';
      send.dataset.v = 'sources';
    }
    if (S.show === 'models') models();
    thread.scrollTop = 0;
  },
};
const docTick = () => (here() ? menuTick('pop__item') : '');
let FORGET = null;
function row(m) {
  const edit = EDIT === m.id;
  const open = OPEN === m.id;
  const acts = ['correct', m.off ? 'enable' : 'disable', 'forget']
    .map(
      (k) =>
        `<button type="button" class="btn btn--small ${k === 'forget' ? 'btn--danger' : ''}" data-act="${k === 'correct' ? 'edit' : k}" data-id="${m.id}">${t(k)}</button>`,
    )
    .join('');
  if (edit)
    return `<article class="set-row mx-row"><div class="mx-rowedit"><textarea class="input" rows="2" aria-label="${t('correct')}">${esc(m.text)}</textarea><div class="mem-line"><p class="mx-quiet">${t('correctHint')}</p><button type="button" class="btn btn--small" data-act="edit" data-id="${m.id}">${t('cancel')}</button><button type="button" class="btn btn--primary btn--small" data-act="save" data-id="${m.id}">${t('save')}</button></div></div></article>`;
  return `<article class="set-row mx-row ${m.off ? 'is-off' : ''}" aria-label="${esc(m.text)}"><div class="mx-row__t">${esc(m.text)}</div><div class="mx-row__m"><span>${esc(where(m))}</span>·<span class="num">${m.off ? t('offNow') : ruleText(m)}</span>·<button type="button" class="mx-link" aria-expanded="${open}" data-act="open" data-id="${m.id}">${t('source')}</button></div>${m.note && !m.off ? `<div class="mx-row__n num">${t(m.note.key, m.note)}</div>` : ''}<div class="mx-row__a">${acts}</div>${
    open
      ? `<div class="mx-src"><b>${t('sourceMeta')}</b><p>以后${esc(m.text)}</p><div class="mx-foot"><button type="button" class="mx-link" data-act="na">${t('delSource')}</button></div></div>`
      : ''
  }</article>`;
}
/** A few more models than the capture has, one of them not checked for memory yet. */
function models() {
  const scroll = $('.qpop .qpop__scroll');
  const group = $('[role="group"]', scroll);
  const opt = $('.qpop__o', group);
  const add = (g, name, ok, provider) => {
    const o = opt.cloneNode(true);
    o.classList.remove('is-on');
    o.setAttribute('aria-selected', 'false');
    $('.qpop__ck', o).innerHTML = '';
    const mark = o.children[1];
    if (provider) mark.style.color = 'var(--qc-ink2)';
    if (provider) mark.outerHTML = icon('spark', 15);
    $('.qpop__name', o).outerHTML = ok
      ? `<span class="qpop__name">${name}</span>`
      : `<span class="mx-model"><span class="qpop__name">${name}</span><small>${t('untested')}</small></span>`;
    g.append(o);
  };
  add(group, 'claude-haiku-5-5', false);
  const g2 = group.cloneNode(false);
  g2.innerHTML = `<div class="qpop__hd">Gemini</div>`;
  scroll.append(g2);
  add(g2, 'gemini-3.8-flash', true, 'g');
}

// ---------------- mounting ----------------
const BASE = {
  drafted: 'drafted',
  docmenu: 'drafted',
  titlemenu: 'titled',
  plan: 'adapt',
  fieldmenu: 'adapt',
  filled: 'adapt',
  forget: 'settings',
  botsources: 'bot',
  models: 'bot',
};
let MOUNTED = null;
function mount() {
  const name = ALL.find((x) => x[0] === S.show)[2];
  const snap = SNAP[`mem-${name}`];
  if (S.show !== MOUNTED) {
    window.QCP.htmlAttrs(snap);
    MOUNTED = S.show;
  }
  window.QCP.theme = S.theme;
  window.QCP.applyTheme();
  $('#root').innerHTML = snap.root;
  // the app keeps its popovers and dialogs in the browser's top layer
  $('#portals').innerHTML = snap.portals;
  $$('[popover][data-open]').forEach((p) => p.showPopover());
  DRAW[BASE[name] ?? name]();
  $$('textarea.v2-doc-title, textarea.pd-input--title').forEach((e) => {
    e.style.height = 'auto';
    e.style.height = `${e.scrollHeight}px`;
  });
  controls();
}
function controls() {
  const seg = (key, list) =>
    `<div class="seg">${list.map(([v, l]) => `<button data-set="${key}" data-v="${v}" aria-pressed="${S[key] === v}">${l}</button>`).join('')}</div>`;
  $('#ctlRows').innerHTML = [
    ['主流程', seg('show', FLOW)],
    ['寫作', seg('show', WRITE)],
    ['對話', seg('show', TALK)],
    ['狀況', seg('show', CASES)],
    [
      '外觀',
      seg('theme', [
        ['light', '淺色'],
        ['dark', '深色'],
      ]),
    ],
  ]
    .map(([l, b]) => `<div class="grp"><span>${l}</span>${b}</div>`)
    .join('');
}
/** To another screen; the memories as they are now go along. */
function go(show, free = false) {
  FREE = free;
  const keep = M;
  S.show = show;
  reset();
  if (show !== 'bot' && show !== 'forgotten') M = keep;
  OPEN = null;
  EDIT = null;
  mount();
}
function work(btn, word, next, ms = 1100) {
  btn.disabled = true;
  const l = $('.ui-btn__label', btn) ?? btn;
  l.textContent = word;
  const free = !USE;
  TIMER = setTimeout(() => go(next, free), ms);
}

document.addEventListener(
  'click',
  (e) => {
    const set = e.target.closest('[data-set]');
    if (set) {
      S[set.dataset.set] = set.dataset.v;
      FREE = false;
      if (set.dataset.set === 'show') reset();
      return mount();
    }
    if (e.target.closest('#ctlToggle')) {
      const b = $('#ctlBody');
      b.hidden = !b.hidden;
      return $('#ctlToggle').setAttribute('aria-expanded', String(!b.hidden));
    }
    if (e.target.closest('.pctl')) return;
    const el = e.target.closest('[data-act]');
    if (!el) return app(e);
    e.preventDefault();
    const { act, id, v } = el.dataset;
    const m = M.find((x) => x.id === id);
    if (act === 'go') {
      if (v === 'saved') M = [TITLE18(), ...memories()];
      return go(v);
    }
    if (act === 'skip') {
      el.closest('.bot-confirm').innerHTML = `<p class="mx-quiet">这次没有记住</p>`;
      return undefined;
    }
    if (act === 'reword') {
      const box = $('.bot-input');
      box.value = '以后标题不超过 18 字';
      return box.focus();
    }
    if (act === 'use') USE = !USE;
    if (act === 'open') OPEN = OPEN === id ? null : id;
    if (act === 'src') OPEN = OPEN === 'src' ? null : 'src';
    if (act === 'all') ALL58 = !ALL58;
    if (act === 'edit') EDIT = EDIT ? null : (id ?? null);
    if (act === 'save') {
      const text = el.closest('.mx-rowedit').querySelector('textarea').value.trim();
      const n = /(\d+)\s*字/.exec(text)?.[1];
      m.text = text;
      m.rule = /标题|標題/.test(text) && n ? { key: 'maxTitle', m: Number(n) } : undefined;
      EDIT = null;
    }
    if (act === 'disable' || act === 'enable') m.off = act === 'disable';
    if (act === 'forget') {
      FORGET = id;
      return go('forget');
    }
    if (act === 'forgotten') {
      M = M.filter((x) => x.id !== (FORGET ?? 'title'));
      const left = M;
      S.show = 'forgotten';
      reset();
      M = left;
      mount();
      return toast(t('forgotten'));
    }
    if (act === 'draft') return work(el, '起草中…', 'drafted');
    if (act === 'title') return work(el, '正在写…', limit() ? 'titled' : 'fixed');
    if (act === 'cut') {
      if (['filled', 'over'].includes(S.show)) return work(el, '正在缩短…', 'adapt');
      return work(el, '正在缩短…', 'fixed');
    }
    if (act === 'fixbang') return work(el, '正在改…', 'drafted');
    if (act === 'dismiss') return el.closest('.mx-unmet').remove();
    if (act === 'na') return toast('原型裡沒有這個畫面');
    mount();
  },
  true,
);
/** The app's own buttons that lead somewhere here. */
function app(e) {
  const b = e.target.closest('button, [role="tab"], [role="menuitem"]');
  if (!b) return;
  const name = window.QCP.nameOf(b);
  if (b.dataset.tb === 'ai') return go(S.show === 'docmenu' ? 'drafted' : 'docmenu');
  if (b.matches('.own-place .fill-split'))
    return go(S.show === 'titlemenu' ? 'titled' : 'titlemenu');
  if (b.matches('.pd-card .fill-split')) return go(S.show === 'fieldmenu' ? 'filled' : 'fieldmenu');
  if (name.startsWith('开始填')) return go('filled');
  if (b.dataset.item === 'fill') return go(S.show === 'plan' ? 'adapt' : 'plan');
  if (name === '设置') return go('settings');
  if (name.endsWith('创作 Bot') || name === 'AI 工作台') return go('saved');
  if (b.matches('.yj-lmchip')) return go(S.show === 'models' ? 'sources' : 'models');
  if (name === '关闭' && b.closest('.creator-bot')) return go('start');
  if (name === '全部作品' || name.startsWith('阳台种菜')) return go('start');
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const back = {
    docmenu: 'drafted',
    titlemenu: 'titled',
    fieldmenu: 'filled',
    plan: 'adapt',
    forget: 'settings',
    models: 'sources',
    bot: 'start',
    saved: 'start',
  }[S.show];
  if (back) go(back);
});
reset();
mount();
