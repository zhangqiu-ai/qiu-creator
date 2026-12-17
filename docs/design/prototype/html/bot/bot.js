// QC-286: the conversation itself: waiting, answers with cards, retrying in place. The same code drives both pages;
// a host gives it the thread, the input, the send button and how a work's details are shown.
// Figures, titles and times are the program's (data.js stands in for it); the model only picks the question and the card.
window.BOT = (function () {
  const { Q, LANG, t, COVER, P, TYPE, STATUS, W, ASK } = window.BX;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const icon = (name, size = 16) =>
    (window.QC_ICONS.icons[name] ?? '').replace(
      /width="\d+" height="\d+"/,
      `width="${size}" height="${size}"`,
    );
  const TYPE_ICON = { article: 'doc', image: 'image', video: 'video' };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const GLOW = Q.get('wait') === 'glow';
  const CURVE = 'cubic-bezier(0.22, 0.8, 0.24, 1)';

  const FACE = '<i class="bx-face"><span class="bx-eyes"><i></i><i></i></span></i>';

  // ---------------- pieces ----------------
  const cover = (w) =>
    w.cover
      ? `<span class="bx-cover" style="background-image:url(&quot;${COVER[w.cover]}&quot;)"></span>`
      : `<span class="bx-cover">${icon(TYPE_ICON[w.type], 18)}</span>`;
  /** When, in words that only say what the library knows: the moment it was marked as published. */
  const when = (w, show) =>
    show === 'published'
      ? `${t('published')} ${[w.day, w.time].filter(Boolean).join(' ')}`
      : `${STATUS[w.status]} · ${t('edited', { x: [w.day, w.time].filter(Boolean).join(' ') })}`;
  const about = (w, show) =>
    `<span class="bx-what"><b>${esc(w.title)}</b><small>${TYPE[w.type]} · ${esc(w.project)}</small><small>${when(w, show)}</small></span>`;

  function panel(w, p) {
    const list = Object.keys(w.platforms);
    const on = list.includes(p) ? p : list[0];
    const d = w.platforms[on];
    const copy = (key, label) =>
      `<button type="button" class="bx-copy" data-act="copy" aria-label="${t('copy')}${label}">${icon('copy', 14)}<span>${t('copy')}</span></button>`;
    const field = (key, value) =>
      value
        ? `<div class="bx-field"><small>${t(key)}</small>${copy(key, t(key))}<p>${esc(value)}</p></div>`
        : '';
    return `<div class="bx-panel" data-work="${w.id}"><div class="bx-tabs" role="tablist" aria-label="平台">${list
      .map(
        (x) =>
          `<button type="button" role="tab" aria-selected="${x === on}" data-act="tab" data-id="${w.id}" data-v="${x}">${window.QC_ICONS.platforms[x]}${P[x]}</button>`,
      )
      .join(
        '',
      )}</div><p class="bx-state ${d.missing.length ? 'is-missing' : ''}">${d.missing.length ? t('missing', { x: d.missing.map((k) => t(k)).join(LANG === 'en' ? ', ' : '、') }) : t('ready')}</p>${field('title', d.title)}${field('summary', d.summary)}${field('tags', d.tags.map((x) => `#${x}`).join(' '))}<div class="bx-foot"><button type="button" class="bx-btn" data-act="na">${t('open')}</button><button type="button" class="bx-btn bx-btn--main" data-act="copy">${icon('copy', 15)}<span>${t('copyAll')}</span></button></div></div>`;
  }

  const gap = (w) =>
    `${Object.entries(w.platforms)
      .map(([p, d]) => `${P[p]}缺${d.missing.map((k) => t(k)).join('和')}`)
      .join('，')}。`;

  // ---------------- cards: a fixed set; what the answer holds decides which one ----------------
  const FEW = 5;
  function start({ thread, input, send, inline, sheet }) {
    const TURNS = [];
    let N = 0;
    const workRow = (w, show, turn) => {
      const open = inline && turn.open === w.id;
      return `<li><button type="button" class="bx-row" data-act="work" data-id="${w.id}" ${inline ? `aria-expanded="${open}"` : 'aria-haspopup="dialog"'}>${cover(w)}${about(w, show)}<span class="bx-go ${inline ? 'bx-go--down' : ''}">${icon(inline ? 'chevronDown' : 'chevronRight', 14)}</span></button>${open ? `<div class="bx-inline">${panel(w, turn.tab)}</div>` : ''}</li>`;
    };
    const CARD = {
      works(c, turn) {
        const list = c.ids.map((id) => W[id]);
        if (list.length === 1) {
          const [w] = list;
          const open = inline && turn.open === w.id;
          return `<div class="bx-card"><button type="button" class="bx-big" data-act="work" data-id="${w.id}" ${inline ? `aria-expanded="${open}"` : 'aria-haspopup="dialog"'}>${cover(w)}<span class="bx-row">${about(w, c.show)}<span class="bx-go ${inline ? 'bx-go--down' : ''}">${icon(inline ? 'chevronDown' : 'chevronRight', 14)}</span></span></button>${open ? `<div class="bx-inline">${panel(w, turn.tab)}</div>` : ''}</div>`;
        }
        const shown = turn.all ? list : list.slice(0, FEW);
        const more =
          list.length > FEW
            ? `<button type="button" class="bx-row bx-more" data-act="all" aria-expanded="${!!turn.all}">${turn.all ? t('less') : t('all', { n: list.length })}</button>`
            : '';
        return `<div class="bx-card"><ul>${shown.map((w) => workRow(w, c.show, turn)).join('')}</ul>${more}</div>`;
      },
      groups(c, turn) {
        const max = Math.max(...c.rows.map((r) => r.n));
        return `<div class="bx-card"><ul>${c.rows
          .filter((r) => r.n > 0)
          .map(
            (r) =>
              `<li><button type="button" class="bx-row" data-act="group" data-v="${esc(r.name)}" ${inline ? `aria-expanded="${turn.group === r.name}"` : 'aria-haspopup="dialog"'}><span class="bx-name">${esc(r.name)}</span><span class="bx-bar"><i style="width:${(r.n / max) * 100}%"></i></span><span class="bx-count">${r.n}</span></button>${inline && turn.group === r.name ? `<div class="bx-inline"><ul>${r.ids.map((id) => workRow(W[id], c.show, turn)).join('')}</ul></div>` : ''}</li>`,
          )
          .join('')}</ul></div>`;
      },
      dates(c, turn) {
        return `<div class="bx-card"><ul>${c.rows
          .map(
            (r) =>
              `<li><button type="button" class="bx-row" data-act="group" data-v="${esc(r.name)}" ${inline ? `aria-expanded="${turn.group === r.name}"` : 'aria-haspopup="dialog"'}><span class="bx-name bx-name--wide">${esc(r.name)}</span><span class="bx-count"><small>${[r.ago, r.when].filter(Boolean).join(' · ')}</small></span><span class="bx-go ${inline ? 'bx-go--down' : ''}">${icon(inline ? 'chevronDown' : 'chevronRight', 14)}</span></button>${inline && turn.group === r.name ? `<div class="bx-inline"><ul>${r.ids.map((id) => workRow(W[id], 'status', turn)).join('')}</ul></div>` : ''}</li>`,
          )
          .join('')}</ul></div>`;
      },
      platforms(c, turn) {
        const w = W[c.id];
        return `<div class="bx-card"><div class="bx-row">${cover(w)}${about(w, 'status')}</div>${panel(w, turn.tab)}</div>`;
      },
      choices(c, turn) {
        return `<div class="bx-card" role="group"><ul>${c.ids
          .map(
            (id) =>
              `<li><button type="button" class="bx-row" data-act="pick" data-id="${id}" ${turn.picked ? 'disabled' : ''}>${cover(W[id])}${about(W[id], 'status')}<span class="bx-go" ${turn.picked === id ? 'style="color:var(--b-accent)"' : ''}>${turn.picked === id ? icon('check', 16) : ''}</span></button></li>`,
          )
          .join('')}</ul></div>`;
      },
      ask(c, turn) {
        const mem = c.kind === 'memory';
        const done = turn.settled;
        const head = done ? t(mem ? 'remembered' : 'reminded') : t(mem ? 'askMemory' : 'askRemind');
        const lines = mem
          ? [t('memWhere'), t('memRule')]
          : [c.weekly ? '每周一 20:00 · 下次是 12 月 21 日' : t('remindWhen'), t('remindTo')];
        const b = (act, label, main = false) =>
          `<button type="button" class="bx-btn ${main ? 'bx-btn--main' : ''}" data-act="${act}">${label}</button>`;
        const foot = done
          ? b('reword', t(mem ? 'correct' : 'edit')) + b('undo', t(mem ? 'forget' : 'off'))
          : b('settle', t(mem ? 'remember' : 'remind'), true) +
            b('reword', t('edit')) +
            b('undo', t('skip'));
        return `<section class="bx-card bx-ask" aria-label="${head}"><header class="${done ? 'is-done' : ''}">${icon(done ? 'checkCircle' : mem ? 'spark' : 'alertCircle', 16)}${head}</header><b>${esc(c.text)}</b><span class="bx-note" style="margin:0">${lines.join('<br>')}</span><div class="bx-foot">${foot}</div></section>`;
      },
    };
    const cardOf = (turn) => {
      const c = turn.a.card;
      if (!c || turn.dropped) return '';
      return (CARD[c.kind] ?? CARD.ask)(c, turn);
    };
    const prose = (s) =>
      s
        .split('\n\n')
        .map((p) =>
          p.startsWith('> ') ? `<blockquote>${esc(p.slice(2))}</blockquote>` : `<p>${esc(p)}</p>`,
        )
        .join('');
    const waiting = (words) =>
      `<div class="bx-wait" role="status" aria-label="${t('thinking')}">${GLOW ? '<i class="bx-glow"></i>' : FACE}${words ? `<span>${words}</span>` : still.matches ? `<span>${t('thinking')}</span>` : ''}</div>`;
    const bubbleOf = (turn) =>
      ({
        wait: () => waiting(turn.late ? t(turn.late) : ''),
        done: () =>
          turn.dropped
            ? `<div class="bx-in"><p>${t('skipped')}</p></div>`
            : turn.a.say
              ? `<div class="bx-in">${prose(turn.a.say)}</div>`
              : '',
        fail: () =>
          `<div class="bx-line" role="alert"><span>${t('failed')}</span><button type="button" data-act="retry">${t('retry')}</button></div>`,
        stopped: () =>
          `<div class="bx-line"><span style="color:var(--b-ink2)">${t('stopped')}</span><button type="button" data-act="retry">${t('again')}</button></div>`,
        stale: () =>
          `<div class="bx-line bx-line--long" role="alert"><span>${t('stale')}</span><button type="button" data-act="latest">${t('latest')}</button><button type="button" class="is-quiet" data-act="keep">${t('cancel')}</button></div>`,
      })[turn.state]();
    const nextOf = (turn) =>
      turn.state === 'done' && turn === TURNS.at(-1) && turn.a.next.length && !turn.dropped
        ? `<div class="bx-next">${turn.a.next.map((q) => `<button type="button" data-act="ask">${esc(q)}</button>`).join('')}</div>`
        : '';

    const menuOf = (turn) => {
      if (!['done', 'fail', 'stopped'].includes(turn.state) || !bubbleOf(turn)) return '';
      const item = (act, name, label) =>
        `<button type="button" role="menuitem" data-act="${act}">${icon(name, 15)}${label}</button>`;
      const menu = turn.menu
        ? `<div class="bx-menu" role="menu" aria-label="${t('more')}">${turn.a.say && turn.state === 'done' ? item('menu-copy', 'copy', t('copyReply')) : ''}${item('tech', 'info', t(turn.tech ? 'techOff' : 'tech'))}</div>`
        : '';
      const more = inline
        ? `<button type="button" class="bx-quiet bx-dots" data-act="menu" aria-haspopup="menu" aria-expanded="${!!turn.menu}" aria-label="${t('more')}" title="${t('more')}">${icon('more', 15)}</button>`
        : '';
      const tech = turn.tech
        ? `<div class="bx-tech num">${turn.state === 'fail' ? '失败 · 供应商暂时无法使用<br>已自动重试 2 次' : '已完成 · 理解问题<br>已完成 · 查作品'}<br>gemini-3.8-flash · 本机 · 今天 20:06</div>`
        : '';
      return menu + tech + more;
    };
    const usedOf = (turn) =>
      turn.a.used
        ? `<button type="button" class="bx-quiet" data-act="used" aria-expanded="${!!turn.used}">${icon('spark', 14)}${t('used', { n: turn.a.used.length })}${icon(turn.used ? 'chevronUp' : 'chevronDown', 13)}</button>${turn.used ? `<div class="bx-used">${turn.a.used.map(esc).join('<br>')}</div>` : ''}`
        : '';

    // ---------------- drawing one turn; the bubble grows out of what it was ----------------
    const at = (turn) => thread.querySelector(`[data-turn="${turn.id}"]`);
    function paint(turn, motion = true) {
      const el = at(turn);
      const bub = el.querySelector('.bx-bub');
      const html = bubbleOf(turn);
      const move = motion && !still.matches;
      if (bub.dataset.html !== html) {
        const from = bub.hidden ? null : bub.getBoundingClientRect();
        const gone = from && move ? bub.firstElementChild?.cloneNode(true) : null;
        bub.dataset.html = html;
        bub.innerHTML = html;
        bub.hidden = html === '';
        const to = bub.getBoundingClientRect();
        const inner = bub.firstElementChild;
        if (move && inner && to.width) {
          inner.style.width = `${to.width}px`;
          inner.style.boxSizing = 'border-box';
          const grow = bub.animate(
            [
              from
                ? { width: `${from.width}px`, height: `${from.height}px` }
                : { transform: 'scale(0.7)', transformOrigin: 'left bottom', opacity: 0 },
              from
                ? { width: `${to.width}px`, height: `${to.height}px` }
                : { transform: 'none', transformOrigin: 'left bottom', opacity: 1 },
            ],
            { duration: from ? 380 : 260, easing: CURVE },
          );
          if (from)
            inner.animate([{ opacity: 0 }, { opacity: 1 }], {
              duration: 240,
              delay: 70,
              fill: 'backwards',
            });
          // what was there leaves while the new words arrive, so the bubble is never empty
          if (gone) {
            gone.classList.add('bx-gone');
            gone.setAttribute('aria-hidden', 'true');
            bub.append(gone);
            gone.animate([{ opacity: 1 }, { opacity: 0 }], {
              duration: 200,
              fill: 'forwards',
            }).onfinish = () => gone.remove();
          }
          grow.onfinish = () => (inner.style.width = '');
        }
      }
      const rest = el.querySelector('.bx-rest');
      const had = rest.contains(document.activeElement) ? document.activeElement.dataset : null;
      const was = rest.childElementCount;
      rest.innerHTML =
        turn.state === 'done'
          ? cardOf(turn) + usedOf(turn) + menuOf(turn) + nextOf(turn)
          : menuOf(turn);
      if (had)
        [...rest.querySelectorAll('button')]
          .find((x) => ['act', 'id', 'v'].every((k) => x.dataset[k] === had[k]))
          ?.focus({ preventScroll: true });
      if (move && !was)
        [...rest.querySelectorAll('.bx-card, li, .bx-next')].forEach((x, i) =>
          x.animate(
            [
              { opacity: 0, transform: 'translateY(10px)' },
              { opacity: 1, transform: 'none' },
            ],
            {
              duration: 360,
              delay: 180 + Math.min(i, 6) * 55,
              easing: CURVE,
              fill: 'backwards',
            },
          ),
        );
      if (move && !was)
        rest.querySelectorAll('.bx-bar i').forEach((x, i) =>
          x.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], {
            duration: 520,
            delay: 320 + i * 60,
            easing: CURVE,
            fill: 'backwards',
          }),
        );
      button();
    }
    /** Follows the newest turn, but never pushes its question out of sight. */
    function follow(turn, smooth = true) {
      const el = at(turn);
      const pad = parseFloat(getComputedStyle(thread).paddingTop);
      const top = Math.min(el.offsetTop - pad, thread.scrollHeight - thread.clientHeight);
      thread.scrollTo({ top, behavior: smooth && !still.matches ? 'smooth' : 'auto' });
    }
    function add(q, a, { sep = '', state = 'wait', motion = true } = {}) {
      const last = TURNS.at(-1);
      const turn = { id: (N += 1), q, a, state };
      TURNS.push(turn);
      thread.querySelector('.bx-hello')?.remove();
      if (last) at(last).querySelector('.bx-next')?.remove();
      thread
        .querySelector('.bx')
        .insertAdjacentHTML(
          'beforeend',
          `<article class="bx-turn" data-turn="${turn.id}">${sep ? `<span class="bx-sep num">${sep}</span>` : ''}<p class="bx-me">${esc(q)}</p><div class="bx-a"><div class="bx-bub" hidden></div><div class="bx-rest" style="display:contents"></div></div></article>`,
        );
      if (motion && !still.matches)
        at(turn)
          .querySelector('.bx-me')
          .animate(
            [
              { opacity: 0, transform: 'translateY(16px)' },
              { opacity: 1, transform: 'none' },
            ],
            { duration: 300, easing: CURVE },
          );
      return turn;
    }

    // ---------------- time ----------------
    const LATE = [
      ['wait8', 8000],
      ['wait20', 20000],
    ];
    function run(turn, ms, end = 'done') {
      turn.timers?.forEach(clearTimeout);
      turn.state = 'wait';
      turn.late = null;
      const later = (fn, d) => setTimeout(fn, d);
      turn.timers = [
        // the question settles first; the eyes open where the answer will be
        later(
          () => {
            paint(turn);
            follow(turn);
          },
          at(turn).querySelector('.bx-bub').hidden ? 220 : 0,
        ),
        ...LATE.filter(([, d]) => d < ms).map(([k, d]) =>
          later(() => {
            turn.late = k;
            paint(turn);
          }, d),
        ),
        later(() => settle(turn, end), ms),
      ];
      button();
    }
    function settle(turn, state) {
      turn.timers?.forEach(clearTimeout);
      turn.state = state;
      paint(turn);
      follow(turn);
      live.textContent = state === 'done' ? (turn.a.say ?? '') : '';
    }
    const live = document.createElement('div');
    live.className = 'bx-live';
    live.setAttribute('aria-live', 'polite');
    document.body.append(live);

    const find = (q) =>
      Object.values(ASK).find((a) => a.q === q) ??
      [
        [/今天/, 'today'],
        [/上个月|贴图/, 'empty'],
        [/这周|本周/, 'week'],
        [/没发|未发/, 'todo'],
        [/最久/, 'oldest'],
        [/缺/, 'missing'],
        [/提醒/, 'remind'],
        [/记住|以后/, 'memory'],
        [/最近/, 'one'],
        [/番茄/, 'choose'],
        [/怎么写|开头/, 'long'],
      ].flatMap(([re, k]) => (re.test(q) ? [ASK[k]] : []))[0] ?? {
        say: '原型里只准备了几个问题，可以点下面的试试。',
        card: null,
        next: ['我今天发了几个作品', '这周发了什么', '哪些还没发'],
      };
    let FAIL = false;
    const SLOW = Number(Q.get('ms')) || 2600;
    function ask(q) {
      const turn = add(q, find(q));
      const fail = FAIL;
      FAIL = false;
      run(turn, SLOW, fail ? 'fail' : 'done');
    }
    const busy = () => TURNS.findLast((x) => x.state === 'wait');
    /** One button: send while there is text, stop while an answer is on its way and there is none. */
    function button() {
      const stop = !input.value.trim() && !!busy();
      send(stop ? 'stop' : input.value.trim() ? 'send' : 'idle');
    }
    const submit = () => {
      const q = input.value.trim();
      if (q) {
        input.value = '';
        return ask(q);
      }
      const turn = busy();
      if (turn) settle(turn, 'stopped');
      return undefined;
    };
    input.addEventListener('input', button);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    });

    function click(e) {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const { act, id, v } = b.dataset;
      if (act === 'ask') return ask(b.textContent);
      if (act === 'na') return;
      if (act === 'copy') {
        // only looks copied: a prototype leaves the clipboard alone
        const s = b.querySelector('span');
        const label = s.textContent;
        if (b.classList.contains('is-done')) return;
        b.classList.add('is-done');
        s.textContent = t('copied');
        live.textContent = t('copied');
        setTimeout(() => {
          b.classList.remove('is-done');
          s.textContent = label;
        }, 1600);
        return;
      }
      const turn = TURNS.find((x) => String(x.id) === b.closest('[data-turn]')?.dataset.turn);
      if (act === 'tab' && !turn) return (b.closest('.bx-panel').outerHTML = panel(W[id], v));
      if (act === 'menu') turn.menu = !turn.menu;
      if (act === 'menu-copy') {
        turn.menu = false;
        live.textContent = t('copied');
      }
      if (act === 'tech') {
        turn.menu = false;
        turn.tech = !turn.tech;
      }
      if (act === 'used') turn.used = !turn.used;
      if (act === 'work') {
        if (!inline) return sheet.work(W[id], panel(W[id]));
        turn.open = turn.open === id ? null : id;
        turn.tab = null;
      }
      if (act === 'tab') turn.tab = v;
      if (act === 'all') {
        if (!inline) {
          const { ids, show } = turn.a.card;
          return sheet.list(turn.a.q, ids.map((x) => workRow(W[x], show, turn)).join(''));
        }
        turn.all = !turn.all;
      }
      if (act === 'group') {
        const r = turn.a.card.rows.find((x) => x.name === v);
        const show = turn.a.card.show ?? 'status';
        if (!inline) return sheet.list(v, r.ids.map((x) => workRow(W[x], show, turn)).join(''));
        turn.group = turn.group === v ? null : v;
        turn.open = null;
      }
      if (act === 'pick') {
        turn.picked = id;
        paint(turn, false);
        return run(
          add(
            W[id].title,
            id === 'd1'
              ? ASK.missing
              : { ...ASK.missing, say: gap(W[id]), card: { kind: 'platforms', id } },
          ),
          SLOW,
        );
      }
      if (act === 'retry' || act === 'latest') {
        const check = act === 'retry' && Q.get('show') === 'stale' && turn.state === 'fail';
        return check ? settle(turn, 'stale') : run(turn, SLOW);
      }
      if (act === 'keep') return settle(turn, 'fail');
      if (act === 'settle') turn.settled = true;
      if (act === 'undo') turn.dropped = true;
      if (act === 'reword') {
        input.value = turn.q;
        input.focus();
        return button();
      }
      return paint(turn, act === 'undo');
    }
    document.addEventListener('click', click);
    // the menu: held for a third of a second on the phone (as the app does), or the other mouse button
    const menu = (e) => {
      const el = e.target.closest?.('.bx-bub');
      const turn = el && TURNS.find((x) => String(x.id) === el.closest('[data-turn]').dataset.turn);
      if (!turn || turn.state === 'wait') return;
      e.preventDefault();
      turn.menu = true;
      paint(turn, false);
    };
    let hold = 0;
    thread.addEventListener('contextmenu', menu);
    thread.addEventListener('pointerdown', (e) => {
      for (const x of TURNS.filter((y) => y.menu))
        if (!e.target.closest('.bx-menu, [data-act="menu"]')) {
          x.menu = false;
          paint(x, false);
        }
      clearTimeout(hold);
      if (!inline) hold = setTimeout(() => menu(e), 320);
    });
    for (const k of ['pointerup', 'pointercancel', 'scroll'])
      thread.addEventListener(k, () => clearTimeout(hold), true);

    // ---------------- where a page opens ----------------
    const put = (key, state = 'done', extra = {}) => {
      const turn = add(ASK[key].q, ASK[key], { state, motion: false });
      Object.assign(turn, extra);
      paint(turn, false);
      return turn;
    };
    const SHOW = {
      home: () => {},
      wait: () => put('today', 'wait'),
      wait8: () => put('todo', 'wait', { late: 'wait8' }),
      wait20: () => put('todo', 'wait', { late: 'wait20' }),
      failed: () => put('todo', 'fail'),
      stale: () => put('missing', 'fail'),
      stale2: () => put('missing', 'stale'),
      stopped: () => put('todo', 'stopped'),
      slow: () => run(add(ASK.todo.q, ASK.todo), 24000),
      fail: () => {
        FAIL = true;
        ask(ASK.todo.q);
      },
      play: () => ask(ASK.today.q),
      menu: () => put('today', 'done', { menu: true }),
      tech: () => put('todo', 'fail', { tech: true }),
      used: () => put('long', 'done', { used: true }),
      settled: () => put('memory', 'done', { settled: true }),
      reminded: () => put('remind', 'done', { settled: true }),
      picked: () => {
        put('choose', 'done', { picked: 'd1' });
        put('missing');
        thread.querySelectorAll('.bx-me')[1].textContent = W.d1.title;
      },
      all: () => {
        put('todo', 'done', { all: inline });
        if (!inline) thread.querySelector('[data-act="all"]').click();
      },
      group: () => {
        put('week', 'done', { group: inline ? '阳台种菜' : null });
        if (!inline) thread.querySelector('[data-act="group"]').click();
      },
      detail: () => {
        put('today', 'done', { open: inline ? 'v1' : null });
        if (!inline) thread.querySelector('[data-id="v1"]').click();
      },
      time: () => {
        const turn = add(ASK.empty.q, ASK.empty, {
          sep: '昨天 20:00',
          state: 'done',
          motion: false,
        });
        paint(turn, false);
        const next = add(ASK.one.q, ASK.one, { sep: '今天 20:06', state: 'done', motion: false });
        paint(next, false);
      },
    };
    const show = Q.get('show') ?? 'home';
    thread.innerHTML = `<div class="bx"></div>`;
    if (show === 'home' || !(SHOW[show] || ASK[show]))
      thread
        .querySelector('.bx')
        .insertAdjacentHTML(
          'beforebegin',
          `<div class="bx bx-hello"><div class="bx-next">${['today', 'week', 'todo'].map((k) => `<button type="button" data-act="ask">${ASK[k].q}</button>`).join('')}</div></div>`,
        );
    (SHOW[show] ?? (ASK[show] ? () => put(show) : SHOW.home))();
    button();
    return { submit, ask };
  }
  return { start, icon, FACE };
})();
