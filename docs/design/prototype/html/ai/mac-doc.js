// QC-268: an article in 創作. The text's AI has one button at the end of the format bar (the same list comes up on a
// selection); the title has its own under it, as in 適配; an empty article asks what to write. Uses mac.js.
/* global $, $$, S, POP:writable, FRAMES, pane, esc, icon, pi, aiBtn, pops, stage, toast, gate, AGREED, WHO */
window.AXDOC = (() => {
  const { DOC, GEN: G, LIMIT: L, NAME: N, WORKS: WK, len: count } = window.AX;
  let T, NOTE, TEXT, SEL, TYPING, OPT;
  const content = () => $('.qc-md-editor__content', pane());
  /** Characters as the app's status bar counts them: punctuation and spaces are not words. */
  const words = (t) => count(t.replace(/[\p{P}\s]/gu, ''));
  const chars = (blocks) => blocks.reduce((n, b) => n + (b[0] === 'img' ? 0 : words(b[1])), 0);
  const total = (blocks) => blocks.reduce((n, b) => n + count(b[1]), 0);
  const html = (blocks) =>
    blocks
      .map(([t, v, cls]) =>
        t === 'img'
          ? v === null
            ? '<div class="ax-pic ax-pic--wait" role="status"><span class="spin" aria-hidden="true"></span>正在畫…通常 20 秒內，可以先繼續寫</div>'
            : `<figure class="ax-pic"><img src="${v}" alt="AI 配的圖" /></figure>`
          : `<${t} dir="auto" class="${cls ?? ''}">${esc(v)}</${t}>`,
      )
      .join('');
  const titles = () =>
    TEXT.some((b) => b[1] === DOC.article[0][1]) ? G.article.base.title : DOC.titles;
  const aiOff = () => S.show === 'docnoai' || S.show === 'docoffline';

  function mount() {
    clearTimeout(TYPING);
    const s = S.show;
    const fresh = [
      'empty',
      'brief',
      'drafting',
      'drafted',
      'doctimeout',
      'docnoai',
      'docoffline',
    ].includes(s);
    T = { v: fresh ? DOC.emptyTitle : WK.article.title, before: null };
    TEXT = fresh ? [] : DOC.article.map((b) => [...b]);
    NOTE = null;
    SEL = null;
    OPT = {
      size: '中',
      open: s !== 'empty',
      ask: s === 'empty' ? '' : '用平实的口气，写给第一次做泡菜的人',
    };
    const start = $('.v2-start', pane());
    if (start) start.className = 'v2-start ax-start';
    content()?.closest('.qc-md-editor')?.classList.toggle('ax-hide', fresh);
    const head = $('.v2-doc-head', pane());
    head.insertAdjacentHTML('beforeend', '<div class="ax-tline"></div>');
    $('.v2-doc-title', head).value = T.v;
    head.insertAdjacentHTML('beforeend', '<div class="ax-dnote" role="status"></div>');
    $('.v2-edtb__bar', pane()).insertAdjacentHTML(
      'beforeend',
      '<span class="pd-card__grow"></span><span class="ax-tb"></span>',
    );
    if (s === 'drafting') {
      TEXT = cut(DOC.draft, 0.55);
      TYPING = -1;
    }
    if (s === 'drafted') {
      TEXT = DOC.draft.map((b) => [...b]);
      NOTE = { text: `AI 起草了 ${chars(TEXT)} 字`, back: [], redo: 'draft' };
    }
    if (s === 'docmenu') POP = docMenu();
    if (s === 'select') SEL = 3;
    if (s === 'polished') polish(3, true);
    if (s === 'picture' || s === 'picnokey') {
      SEL = null;
      POP = picture();
    }
    if (s === 'pictured') {
      insertPic();
      NOTE = {
        text: '已在第一段後面配了一張圖，也存進素材',
        back: DOC.article.map((b) => [...b]),
        redo: 'pic',
      };
    }
  }
  /** The first part of some blocks, as they look half written. */
  function cut(blocks, share) {
    let left = Math.round(total(blocks) * share);
    const out = [];
    for (const [t, v] of blocks) {
      if (left <= 0) break;
      out.push([t, [...v].slice(0, left).join('')]);
      left -= count(v);
    }
    return out;
  }
  const PICS = () => FRAMES.video[0].src;
  function insertPic() {
    TEXT = [TEXT[0], ['img', PICS()], ...TEXT.slice(1).filter((b) => b[0] !== 'img')];
  }
  function polish(i, still) {
    const back = TEXT.map((b) => [...b]);
    const go = () => {
      TEXT[i] = ['p', DOC.polish, 'ax-hl'];
      NOTE = { text: '已潤色選取的一段', back, redo: 'polish' };
      SEL = null;
    };
    if (still) return go();
    NOTE = { run: '正在潤色選取的一段' };
    draw0();
    TYPING = setTimeout(() => {
      go();
      draw0();
    }, 1300);
  }
  const draw0 = () => window.AXDOC.redraw();

  function type(blocks, keep, done) {
    const all = total(blocks);
    let n = 0;
    const step = () => {
      n = Math.min(all, n + 6);
      TEXT = [...keep, ...cut(blocks, n / all)];
      content().innerHTML = html(TEXT);
      count0();
      if (n < all) TYPING = setTimeout(step, 40);
      else {
        TYPING = null;
        done();
        draw0();
      }
    };
    step();
  }
  const count0 = () => {
    const c = $('.v2-status__left, .v2-status', pane());
    const el =
      c &&
      [...c.querySelectorAll('*')].find(
        (e) => e.children.length === 0 && /^\d+ 字$/.test(e.textContent.trim()),
      );
    if (el) el.textContent = `${chars(TEXT)} 字`;
  };

  function docMenu() {
    return {
      kind: 'doc',
      at: '.ax-tb button',
      html: () => `<div class="pop ax-pop ax-menu ax-docmenu" role="menu" aria-label="AI">
        <p class="ax-menu__h">${SEL === null ? `整篇 · ${chars(TEXT)} 字` : `選取的一段 · ${words(TEXT[SEL][1])} 字`}</p>
        ${[
          ['lines', '接著往下寫', 'more'],
          ['spark', '潤色', 'polish'],
          ['shortenText', '縮短', 'polish'],
          ['expandText', '補細節', 'polish'],
          ['tone', '換個語氣…', 'na'],
        ]
          .map(
            ([ic, l, a]) =>
              `<button type="button" role="menuitem" class="pop__item" data-act="doc-${a}">${icon(ic, 15)}${l}</button>`,
          )
          .join('')}
        <div class="pop__sep" role="separator"></div>
        ${[
          ['image', '配一張圖…', 'pic'],
          ['stageAdapt', '填各平台的標題和描述…', 'adapt'],
        ]
          .map(
            ([ic, l, a]) =>
              `<button type="button" role="menuitem" class="pop__item" data-act="doc-${a}">${icon(ic, 15)}${l}</button>`,
          )
          .join('')}</div>`,
    };
  }
  function picture() {
    if (S.show === 'picnokey')
      return {
        kind: 'doc',
        at: '.ax-tb button',
        html: () =>
          `<div class="ax-pop ax-plan ax-first1" role="dialog" aria-label="配一張圖"><div class="ax-plan__head"><b>還不能畫圖</b></div><div class="ax-plan__body"><p>畫圖用的是 New API，和寫文字的 Google Gemini 分開設定。現在還沒有設定。</p></div><div class="ax-plan__foot"><button type="button" class="ui-btn ui-btn--ghost" data-act="firstno">取消</button><button type="button" class="ui-btn ui-btn--primary" data-act="na">前往設定</button></div></div>`,
      };
    return {
      kind: 'doc',
      at: '.ax-tb button',
      html: () => `<div class="ax-pop ax-plan" role="dialog" aria-label="配一張圖"><div class="ax-plan__head"><b>配一張圖</b><span class="ax-sub">放在第一段後面</span></div>
        <div class="ax-plan__body"><label class="ax-fl">畫什麼<textarea class="input" rows="3">朝南阳台上成串转红的小番茄，暖色调扁平插画，背景干净</textarea></label>
        <div class="ax-fl">比例<div class="seg ax-scope" role="group" aria-label="比例"><button type="button" aria-pressed="true">3:4</button><button type="button" aria-pressed="false">1:1</button><button type="button" aria-pressed="false">16:9</button></div></div></div>
        <div class="ax-plan__foot"><span class="num">預估 US$0.04<i>New API · gpt-image-2</i></span><button type="button" class="ui-btn ui-btn--primary" data-act="doc-draw">開始畫</button></div></div>`,
    };
  }
  /** An empty article: what to write, how long, and the one button. */
  function start() {
    const why = aiOff() ? (S.show === 'docnoai' ? '還沒設定 AI' : '沒有網路，連上後就能起草') : '';
    return `${icon('doc', 28)}<b class="v2-start__title">想寫什麼？</b>
      <div class="ax-brief"><textarea class="input" data-brief rows="3" aria-label="想寫什麼" placeholder="補充重點、對象或口氣；不寫也可以，AI 會照標題寫">${esc(OPT.ask)}</textarea>
      <div class="ax-brief__row"><span class="ax-sub">長度</span><div class="seg ax-scope" role="group" aria-label="長度">${['短', '中', '長'].map((l) => `<button type="button" data-act="doc-size" data-v="${l}" aria-pressed="${OPT.size === l}">${l}</button>`).join('')}</div><span class="ax-sub num">約 ${{ 短: 300, 中: 800, 長: 1500 }[OPT.size]} 字</span>
      <span class="pd-card__grow"></span><button type="button" class="ui-btn ui-btn--ai" data-act="doc-draft" ${aiOff() ? 'aria-disabled="true"' : ''}>${icon('spark', 14)}<span class="ui-btn__label">用 AI 起草</span></button></div>
      ${NOTE?.bad ? `<p class="ax-bad" role="alert">${icon('alert', 13)}${NOTE.bad}</p>` : ''}
      ${why ? `<p class="ax-brief__why">${why}${S.show === 'docnoai' ? ' · <button type="button" class="link-btn ax-link" data-act="na">前往設定</button>' : ''}</p>` : `<p class="ax-brief__why">會把標題和上面這段話送到 Google Gemini · 預估 US$0.003</p>`}</div>
      <p class="v2-start__text">也可以直接在下面打字、貼上，或<button type="button" class="link-btn ax-link" data-act="na">插入素材</button></p>`;
  }
  function draw() {
    const typing =
      TYPING !== null &&
      TYPING !== undefined &&
      TYPING !== 0 &&
      (S.show === 'drafting' || NOTE?.run);
    const none = TEXT.length === 0;
    $('.ax-tb', pane()).innerHTML = typing
      ? `<button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" data-act="doc-stop">${icon('close', 12)}<span class="ui-btn__label">停止</span></button>`
      : `<button type="button" class="ui-btn ui-btn--ai ui-btn--sm" data-act="doc-menu" aria-haspopup="menu" aria-expanded="${POP?.kind === 'doc'}" ${none || aiOff() ? 'aria-disabled="true"' : ''}>${icon('spark', 14)}<span class="ui-btn__label">AI</span>${icon('chevronDown', 12)}</button>`;
    const st = $('.v2-start', pane());
    if (st) {
      st.hidden = !none;
      if (none) st.innerHTML = start();
    }
    content().closest('.qc-md-editor').classList.toggle('ax-hide', none);
    content().innerHTML = html(TEXT) + '<div class="ax-end"></div>';
    $$('.qc-md-editor__content > *', pane()).forEach((e, i) => {
      e.dataset.i = i;
      e.classList.toggle('ax-sel', SEL === i);
    });
    const over = WK.article.platforms.filter((p) => count(T.v) > L[p].title);
    $('.ax-tline', pane()).innerHTML = none
      ? ''
      : `${aiBtn('優化標題', { act: 'data-act="doc-title"', dis: aiOff() || typing })}${T.before ? '<span class="ax-mark">AI 改的</span><button type="button" class="link-btn ax-link" data-act="doc-titleback">撤銷</button>' : ''}<span class="pd-card__grow"></span>${over.length ? `<span class="ax-ns">${over.map((p) => `<span class="ax-n ax-n--over num" title="${N[p]}超出 ${count(T.v) - L[p].title} 字；適配時可以只為它縮短">${pi(p, 13)}${count(T.v)}/${L[p].title}</span>`).join('')}</span>` : ''}`;
    const run = S.show === 'drafting' && typing ? `正在起草 · 已寫 ${chars(TEXT)} 字` : NOTE?.run;
    const note = $('.ax-dnote', pane());
    note.hidden = !run && !NOTE?.text;
    note.innerHTML = run
      ? `<span class="spin ax-spin" aria-hidden="true"></span>${run}`
      : NOTE?.text
        ? `${icon('check', 13)}<span>${NOTE.text}</span><button type="button" class="link-btn ax-link" data-act="doc-back">撤銷</button>${NOTE.redo ? `<button type="button" class="link-btn ax-link" data-act="doc-redo">換一版</button>` : ''}<span class="pd-card__grow"></span><button type="button" class="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon" data-act="doc-close" aria-label="關閉">${icon('close', 12)}</button>`
        : '';
    $('.ax-end', pane()).innerHTML =
      none || typing ? '' : aiBtn('接著往下寫', { act: 'data-act="doc-more"', dis: aiOff() });
    count0();
    $('.ax-bubble')?.remove();
    if (SEL !== null && !typing) {
      const at = $(`.qc-md-editor__content > [data-i="${SEL}"]`, pane()).getBoundingClientRect();
      const b = document.createElement('div');
      b.className = 'pop ax-bubble';
      b.setAttribute('role', 'toolbar');
      b.setAttribute('aria-label', '選取的文字');
      b.innerHTML = [
        ['spark', '潤色', 'polish'],
        ['shortenText', '縮短', 'polish'],
        ['expandText', '補細節', 'polish'],
        ['tone', '換語氣…', 'na'],
        ['image', '配圖…', 'pic'],
      ]
        .map(
          ([ic, l, a]) =>
            `<button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" data-act="doc-${a}">${icon(ic, 14)}${l}</button>`,
        )
        .join('');
      $('#portals').after(b);
      b.style.left = `${at.left}px`;
      b.style.top = `${at.top - b.offsetHeight - 8}px`;
    }
  }
  function draft() {
    if (S.show === 'doctimeout') {
      NOTE = { bad: '60 秒沒有回應，什麼都沒寫進去。可以再按一次。' };
      return draw0();
    }
    S.show = 'drafting';
    NOTE = null;
    content().closest('.qc-md-editor').classList.remove('ax-hide');
    TYPING = -1;
    TEXT = cut(DOC.draft, 0.01);
    draw0();
    type(DOC.draft, [], () => {
      S.show = 'drafted';
      NOTE = { text: `AI 起草了 ${chars(TEXT)} 字`, back: [], redo: 'draft' };
    });
  }
  function click(e, el) {
    if (POP && !e.target.closest('.ax-pop') && !el) {
      POP = null;
      return draw0();
    }
    const para = e.target.closest('.qc-md-editor__content > p');
    if (!el) {
      const next = para ? Number(para.dataset.i) : null;
      if (e.target.closest('.ax-bubble, .ax-pop, .pctl')) return;
      if (next !== SEL) {
        SEL = next;
        draw0();
      }
      return;
    }
    if (el.getAttribute('aria-disabled') === 'true') return;
    const act = el.dataset.act;
    // one press sends and costs: the first time it says so (the brief and the picture show it beside their button)
    const once = {
      'doc-title': ['.ax-tline button', '優化標題'],
      'doc-polish': [SEL === null ? '.ax-tb button' : '.ax-sel', '改寫'],
      'doc-more': ['.ax-end button', '往下寫'],
    }[act];
    if (once && !AGREED.has(WHO)) {
      const part =
        act === 'doc-polish' && SEL !== null
          ? `選取的一段 ${words(TEXT[SEL][1])} 字、標題`
          : act === 'doc-title'
            ? `標題和正文 ${chars(TEXT)} 字`
            : `正文 ${chars(TEXT)} 字、標題`;
      return gate(() => click({ target: el }, el), ...once, part);
    }
    if (act === 'doc-draft' || act === 'doc-draw') AGREED.add(WHO);
    const was = POP;
    POP = null;
    if (act === 'doc-menu') POP = was ? null : docMenu();
    else if (act === 'doc-size') OPT.size = el.dataset.v;
    else if (act === 'doc-draft') return draft();
    else if (act === 'doc-stop') {
      clearTimeout(TYPING);
      TYPING = null;
      const n = chars(TEXT);
      S.show = 'drafted';
      NOTE = n ? { text: `已停止，留下 ${n} 字`, back: [], redo: 'draft' } : null;
    } else if (act === 'doc-back') {
      TEXT = NOTE.back;
      NOTE = null;
      if (TEXT.length === 0) S.show = 'empty';
    } else if (act === 'doc-redo') {
      if (NOTE.redo === 'draft') {
        TEXT = [];
        return draft();
      }
      const b = NOTE.back;
      toast('換了一版（示意）');
      NOTE = { ...NOTE, back: b };
    } else if (act === 'doc-close') NOTE = null;
    else if (act === 'doc-title') {
      T = {
        v: titles()[T.v === titles()[0] ? 1 : 0],
        before: T.before ?? T.v,
      };
      $('.v2-doc-title', pane()).value = T.v;
    } else if (act === 'doc-titleback') {
      T = { v: T.before, before: null };
      $('.v2-doc-title', pane()).value = T.v;
    } else if (act === 'doc-polish') {
      if (SEL === null) SEL = 3;
      return polish(SEL);
    } else if (act === 'doc-more') {
      const back = TEXT.map((b) => [...b]);
      NOTE = { run: '正在接著往下寫' };
      TYPING = -1;
      draw0();
      return type(DOC.more, back, () => {
        NOTE = { text: `AI 接著寫了 ${chars(DOC.more)} 字`, back, redo: 'more' };
      });
    } else if (act === 'doc-pic') {
      SEL = null;
      draw0();
      POP = picture();
      return pops();
    } else if (act === 'doc-draw') {
      const back = TEXT.filter((b) => b[0] !== 'img').map((b) => [...b]);
      TEXT = [back[0], ['img', null], ...back.slice(1)];
      NOTE = { run: '正在配圖' };
      draw0();
      TYPING = setTimeout(() => {
        TYPING = null;
        insertPic();
        NOTE = { text: '已在第一段後面配了一張圖，也存進素材', back, redo: 'pic' };
        draw0();
      }, 2200);
      return;
    } else if (act === 'doc-adapt') {
      S.stage = 'adapt';
      S.show = 'plan';
      return stage();
    } else toast('這個動作和現在的 App 相同，原型不另外畫');
    draw0();
  }
  document.addEventListener('input', (e) => {
    if (e.target.hasAttribute?.('data-brief')) OPT.ask = e.target.value;
  });
  const leave = () => $('.ax-bubble')?.remove();
  return { mount, draw, click, leave, redraw: () => window.AXDRAW() };
})();
