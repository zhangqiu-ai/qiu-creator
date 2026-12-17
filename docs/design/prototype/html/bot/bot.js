// QC-286: the conversation itself: waiting, answers with cards, retrying in place. The same code drives both pages;
// a host gives it the thread, the input, the send button and how a work's details are shown.
// Figures, titles and times are the program's (data.js stands in for it); the model only picks the question and the card.
window.BOT = (function () {
  const { Q, t, COVER, P, TYPE, STATUS, W, ASK, DID, EDIT, HELLO, FIRST, L, AND, day } = window.BX;
  const JOBS = window.BOT_JOBS;
  const CLOCK = JOBS.DUE ? '09:00' : '20:06';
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
      ? `${t('published')} ${[day(w.day), w.time].filter(Boolean).join(' ')}`
      : `${STATUS[w.status]} · ${t('edited', { x: [day(w.day), w.time].filter(Boolean).join(' ') })}`;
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
      )}</div><p class="bx-state ${d.missing.length ? 'is-missing' : ''}">${d.missing.length ? t('missing', { x: d.missing.map((k) => t(k)).join(AND) }) : t('ready')}</p>${field('title', d.title)}${field('summary', d.summary)}${field('tags', d.tags.map((x) => `#${x}`).join(' '))}<div class="bx-foot"><button type="button" class="bx-btn" data-act="na">${t('open')}</button><button type="button" class="bx-btn bx-btn--main" data-act="copy">${icon('copy', 15)}<span>${t('copyAll')}</span></button></div></div>`;
  }

  const gap = (w) =>
    `${Object.entries(w.platforms)
      .map(([p, d]) => `${P[p]}缺${d.missing.map((k) => t(k)).join('和')}`)
      .join('，')}。`;

  // ---------------- cards: a fixed set; what the answer holds decides which one ----------------
  const FEW = 5;
  function start({ thread, input, send, inline, sheet, note, openSettings }) {
    const TURNS = [];
    let N = 0;
    const workRow = (w, show, turn) => {
      const open = inline && turn.open === w.id;
      return `<li><button type="button" class="bx-row" data-act="work" data-id="${w.id}" ${inline ? `aria-expanded="${open}"` : 'aria-haspopup="dialog"'}>${cover(w)}${turn.a.card?.publish && turn.on[w.id] ? about({ ...w, day: '今天', time: '20:06' }, 'published') : about(w, show)}<span class="bx-go ${inline ? 'bx-go--down' : ''}">${icon(inline ? 'chevronDown' : 'chevronRight', 14)}</span></button>${open ? `<div class="bx-inline">${panel(w, turn.tab)}</div>` : ''}${publishOf(w, turn)}</li>`;
    };
    /** The brief's works can be settled where they are. */
    const publishOf = (w, turn) =>
      turn.a.card?.publish
        ? `<div class="bx-act">${
            turn.on[w.id]
              ? `<button type="button" data-act="unpublish" data-id="${w.id}">${t('undo')}</button>`
              : `<button type="button" data-act="publish" data-id="${w.id}">${t('publish')}</button>`
          }</div>`
        : '';
    const size = (id, signs) =>
      EDIT[id].filter(([k]) => signs.includes(k)).reduce((n, [, x]) => n + x.length, 0);
    const chars = (id) => t('chars', { a: size(id, '=-'), b: size(id, '=+') });
    const diff = (id) =>
      `<div class="bx-diff">${EDIT[id]
        .map(([k, x]) =>
          k === '=' ? esc(x) : k === '-' ? `<del>${esc(x)}</del>` : `<ins>${esc(x)}</ins>`,
        )
        .join('')}</div>`;
    const filled = (id) => {
      const d = W[id].filled;
      return `<div class="bx-panel">${['title', 'summary', 'tags']
        .map(
          (k) =>
            `<div class="bx-field"><small>${t(k)}</small><button type="button" class="bx-copy" data-act="copy" aria-label="${t('copy')}${t(k)}">${icon('copy', 14)}<span>${t('copy')}</span></button><p>${esc(k === 'tags' ? d.tags.map((x) => `#${x}`).join(' ') : d[k])}</p></div>`,
        )
        .join(
          '',
        )}<p class="bx-state is-missing" style="padding-bottom:14px">${t('missing', { x: t('cover') })}</p></div>`;
    };
    const btn = (act, label, { main = false, i = '', id = '' } = {}) =>
      `<button type="button" class="bx-btn ${main ? 'bx-btn--main' : ''}" data-act="${act}" data-i="${i}" data-id="${id}">${label}</button>`;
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
              `<li><button type="button" class="bx-row" data-act="group" data-v="${esc(r.name)}" ${inline ? `aria-expanded="${turn.group === r.name}"` : 'aria-haspopup="dialog"'}><span class="bx-name bx-name--wide">${esc(r.name)}</span><span class="bx-count"><small>${[r.ago, day(r.when)].filter(Boolean).join(' · ')}</small></span><span class="bx-go ${inline ? 'bx-go--down' : ''}">${icon(inline ? 'chevronDown' : 'chevronRight', 14)}</span></button>${inline && turn.group === r.name ? `<div class="bx-inline"><ul>${r.ids.map((id) => workRow(W[id], 'status', turn)).join('')}</ul></div>` : ''}</li>`,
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
      /** Everything that asks first: what it is about, what it does, what it costs. */
      confirm(c, turn, i) {
        const st = turn.on[i];
        if (st === 'dropped') return `<p class="bx-said">${t('skipped')}</p>`;
        const works = c.ids?.map((id) => W[id]);
        const names = works
          ? works.length === 1
            ? esc(works[0].title)
            : `${works
                .slice(0, 2)
                .map((w) => esc(w.title))
                .join(
                  AND,
                )}${works.length > 2 ? ` ${t('items', { n: `+${works.length - 2}` })}` : ''}`
          : '';
        const object = works
          ? works.length > 1
            ? `<button type="button" class="bx-link" data-act="object" data-i="${i}" ${inline ? `aria-expanded="${turn.object === i}"` : 'aria-haspopup="dialog"'}><span>${names}</span>${icon(inline ? 'chevronDown' : 'chevronRight', 13)}</button>`
            : names
          : '';
        const row = (k, v) => (v ? `<div><dt>${t(k)}</dt><dd>${v}</dd></div>` : '');
        const head = st === 'expired' ? t('expired') : st === 'done' ? c.did : c.ask;
        const foot =
          st === 'expired'
            ? btn('retry', t('again'))
            : st === 'done'
              ? (c.fix ? btn('reword', c.fix) : '') + (c.back ? btn('drop', c.back, { i }) : '')
              : btn('settle', c.main, { main: true, i }) +
                btn('reword', t('edit')) +
                btn('drop', t('skip'), { i });
        const list =
          inline && turn.object === i
            ? `<div class="bx-inline" style="margin-inline:-16px"><ul>${works.map((w) => workRow(w, 'status', turn)).join('')}</ul></div>`
            : '';
        return `<section class="bx-card bx-ask" aria-label="${esc(head)}"><header class="${st === 'done' ? 'is-done' : ''}">${icon(st === 'done' ? 'checkCircle' : st === 'expired' ? 'clock' : c.icon, 16)}${esc(head)}</header>${c.what ? `<b>${esc(c.what)}</b>` : ''}${st === 'expired' ? '' : `<dl>${row('object', object)}${row(c.label ?? 'effect', esc(c.effect).replace(/\n/g, '<br>'))}${st === 'done' ? '' : row('cost', c.cost ?? t('free'))}</dl>`}${list}${foot ? `<div class="bx-foot">${foot}</div>` : ''}</section>`;
      },
      /** What was done, one line each, each undone or opened by itself. */
      done(c, turn, i) {
        const w = W[c.id];
        const rows = c.rows.map((k, n) => {
          const d = DID[k];
          const st =
            turn.on[`${i}${k}`] ?? (c.fail === k ? 'fail' : n >= (c.from ?? 99) ? 'todo' : 'ok');
          const words = {
            ok: [d.name, k === 'short' ? chars(c.id) : d.note],
            undone: [d.was, t('undone')],
            fail: [
              L('抖音資料沒補成', '抖音资料没补成', 'Douyin details not filled in'),
              L(
                'AI 暫時連不上，原來的內容沒有動',
                'AI 暂时连不上，原来的内容没有动',
                'AI is not reachable. Nothing was changed',
              ),
            ],
            busy: [d.was, t('doing')],
            todo: [d.was, t('todo')],
          }[st];
          const b = (act, label) =>
            `<button type="button" data-act="${act}" data-i="${i}${k}" data-id="${c.id}" data-v="${d.view}">${label}</button>`;
          const acts = {
            ok: b('view', t(d.view === 'edit' ? 'see' : 'seeInfo')) + b('undone', t('undo')),
            undone: b('redo', t('redo')),
            fail: b('again', t('retry')),
            busy: '',
            todo: '',
          }[st];
          const mark = {
            ok: 'check',
            undone: 'undo',
            fail: 'alertCircle',
            busy: 'loader',
            todo: 'circleDashed',
          }[st];
          const shown = inline && turn.view === `${i}${k}`;
          return `<li><div class="bx-did" data-st="${st}"><i>${icon(mark, 16)}</i><span><b>${words[0]}</b><small>${words[1]}</small></span><span class="bx-acts">${acts}</span></div>${shown ? `<div class="bx-inline">${d.view === 'edit' ? diff(c.id) : filled(c.id)}</div>` : ''}</li>`;
        });
        return `<div class="bx-card"><button type="button" class="bx-row bx-of" data-act="na">${cover(w)}<span class="bx-what"><b>${esc(w.title)}</b></span><span class="bx-go">${icon('chevronRight', 14)}</span></button><ul class="bx-dids">${rows.join('')}</ul></div>`;
      },
      edit(c, turn, i) {
        const w = W[c.id];
        const st = turn.on[i];
        const tail =
          st === 'later'
            ? `<p class="bx-note bx-pad">${t('later')}</p><div class="bx-foot">${btn('na', t('history'))}</div>`
            : `<div class="bx-foot">${st === 'undone' ? btn('redo', t('redo'), { i }) : btn('undone', t('undo'), { i })}${btn('na', t('open'))}</div>`;
        return `<div class="bx-card"><div class="bx-row">${cover(w)}<span class="bx-what"><b>${esc(w.title)}</b><small>${st === 'undone' ? t('undone') : chars(c.id)}</small></span></div>${st === 'undone' ? '' : diff(c.id)}${tail}</div>`;
      },
      /** Work on a schedule: asked for, running, paused, being changed, or the line under what it made. */
      job(c, turn, i) {
        const st = turn.on[i] ?? c.st;
        const job = turn.job ?? c.job;
        if (st === 'dropped') return `<p class="bx-said">${t('skipped')}</p>`;
        if (st === 'ran')
          return `<p class="bx-said bx-ran num"><span>${JOBS.when(job)} · ${t('spent', { x: '0.01' })}</span><button type="button" data-act="job-pause" data-i="${i}">${t('pause')}</button><button type="button" data-act="job-edit" data-i="${i}">${t('edit')}</button></p>`;
        const [name, label, tone = ''] = {
          ask: ['clock', t('askJob')],
          change: ['clock', t('askChange')],
          on: ['checkCircle', t('jobOn'), 'is-done'],
          paused: ['clock', t('jobOff')],
          edit: ['clock', t('jobEdit')],
        }[st];
        const act = (k, text, main) => btn(k, text, { main, i });
        const foot = {
          ask:
            act('job-on', t('jobMain'), true) + act('job-edit', t('edit')) + act('drop', t('skip')),
          change:
            act('job-on', t('apply'), true) + act('job-edit', t('edit')) + act('drop', t('skip')),
          on: act('job-edit', t('edit')) + act('job-pause', t('pause')),
          paused: act('job-on', t('goOn'), true) + act('job-edit', t('edit')),
          edit:
            act('job-save', t(turn.was === 'ask' ? 'ok' : 'apply'), true) +
            act('job-back', t('cancel')),
        }[st];
        const note = { ask: 'anytime', change: 'anytime', paused: 'pausedHint' }[st];
        const body =
          st === 'edit'
            ? JOBS.form(turn.draft)
            : st === 'paused'
              ? `<dl><div><dt>${t('when')}</dt><dd>${JOBS.when(job)}</dd></div></dl>`
              : `<dl>${JOBS.rows(job, st === 'change' ? c.was : null)}</dl>`;
        return `<section class="bx-card bx-ask num" aria-label="${label}"><header class="${tone}">${icon(name, 16)}${label}</header><b>${esc(job.name)}</b>${body}${note ? `<p class="bx-note">${t(note)}</p>` : ''}<div class="bx-foot">${foot}</div></section>`;
      },
      stats(c) {
        return `<div class="bx-card bx-stats">${c.rows
          .filter(([, n]) => n > 0)
          .map(([k, n]) => `<div><b>${n}</b><small>${k}</small></div>`)
          .join('')}</div>`;
      },
      assets(c) {
        return `<div class="bx-card bx-tiles">${c.items
          .map(
            ([k, name]) =>
              `<button type="button" data-act="na" aria-label="${name}"><span style="background-image:url(&quot;${COVER[k]}&quot;)"></span><small>${name}</small></button>`,
          )
          .join('')}</div>`;
      },
      sources(c, turn) {
        const open = turn.src !== undefined && turn.src !== null;
        return `<div class="bx-card"><button type="button" class="bx-row bx-srcs" data-act="src" data-v="" aria-expanded="${open}">${icon('link', 15)}<span class="bx-what"><b>${t('sources')} ${c.items.length}</b></span><small>${c.items.map((x) => x.site).join(AND)}</small><span class="bx-go bx-go--down">${icon('chevronDown', 14)}</span></button>${open ? `<ul class="bx-inline">${c.items.map((x, n) => `<li><button type="button" class="bx-row ${turn.src === String(n + 1) ? 'is-on' : ''}" data-act="na"><span class="bx-num">${n + 1}</span><span class="bx-what"><b>${esc(x.title)}</b><small>${x.site} · ${t('read', { x: x.at })}</small></span><span class="bx-go">${icon('link', 13)}</span></button></li>`).join('')}</ul>` : ''}</div>`;
      },
    };
    const muteOf = (turn) =>
      turn.a.mute
        ? turn.muted
          ? `<p class="bx-said" role="status">${t('muted')}<button type="button" data-act="unmute">${t('undo')}</button><button type="button" data-act="set">${t('settings')}</button></p>`
          : `<button type="button" class="bx-quiet" data-act="mute">${t('mute')}</button>`
        : '';
    const cardOf = (turn) => {
      const list = turn.a.cards ?? (turn.a.card ? [turn.a.card] : []);
      return list.map((c, i) => CARD[c.kind](c, turn, i)).join('') + muteOf(turn);
    };
    const cite = (s) =>
      esc(s).replace(
        /\[(\d)\]/g,
        (_, n) =>
          `<button type="button" class="bx-cite" data-act="src" data-v="${n}" aria-label="${t('sources')} ${n}">${n}</button>`,
      );
    const prose = (s) =>
      s
        .split('\n\n')
        .map((p) =>
          p.startsWith('> ') ? `<blockquote>${esc(p.slice(2))}</blockquote>` : `<p>${cite(p)}</p>`,
        )
        .join('');
    const waiting = (words) =>
      `<div class="bx-wait" role="status" aria-label="${t('thinking')}">${GLOW ? '<i class="bx-glow"></i>' : FACE}${words ? `<span>${words}</span>` : still.matches ? `<span>${t('thinking')}</span>` : ''}</div>`;
    const bubbleOf = (turn) =>
      ({
        wait: () => waiting(turn.late ? (turn.a.late?.[turn.late] ?? t(turn.late)) : ''),
        done: () => (turn.a.say ? `<div class="bx-in">${prose(turn.a.say)}</div>` : ''),
        fail: () =>
          `<div class="bx-line ${turn.a.failed ? 'bx-line--long' : ''}" role="alert"><span>${turn.a.failed ?? t('failed')}</span><button type="button" data-act="retry">${turn.a.redo ?? t('retry')}</button></div>`,
        stopped: () =>
          `<div class="bx-line"><span style="color:var(--b-ink2)">${t('stopped')}</span><button type="button" data-act="retry">${t('again')}</button></div>`,
        stale: () =>
          `<div class="bx-line bx-line--long" role="alert"><span>${t('stale')}</span><button type="button" data-act="latest">${t('latest')}</button><button type="button" class="is-quiet" data-act="keep">${t('cancel')}</button></div>`,
      })[turn.state]();
    const nextOf = (turn) =>
      turn.state === 'done' && turn === TURNS.at(-1) && turn.a.next.length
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
        ? `<div class="bx-tech num">${turn.state === 'fail' ? (turn.a.why ?? L('失敗 · 供應商暫時無法使用<br>已自動重試 2 次', '失败 · 供应商暂时无法使用<br>已自动重试 2 次', 'Failed · provider unavailable<br>Retried twice')) : (turn.a.tech ?? ['查作品']).map((x) => `${L('已完成', '已完成', 'Done')} · ${x}`).join('<br>')}<br>gemini-3.8-flash · ${L('本機', '本机', 'This Mac')} · ${day('今天')} ${CLOCK}</div>`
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
      // words that are arriving, or stopped half way, belong to speak()
      const html = ['say', 'cut'].includes(turn.state) ? bub.dataset.html : bubbleOf(turn);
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
          : turn.state === 'cut' && !turn.quiet
            ? `<div class="bx-line bx-line--bare"><span>${t('stopped')}</span><button type="button" data-act="resume">${t('resume')}</button></div>`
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
    const atEnd = () => thread.scrollHeight - thread.clientHeight - thread.scrollTop < 60;
    const latest = document.createElement('button');
    latest.type = 'button';
    latest.className = 'bx-latest';
    latest.hidden = true;
    latest.dataset.act = 'latest-msg';
    latest.setAttribute('aria-label', t('latestMsg'));
    latest.innerHTML = icon('chevronDown', 18);
    // whoever scrolls up to read is left alone until they come back down
    const hold = () => {
      const turn = busy();
      if (turn) turn.held = !atEnd();
      latest.toggleAttribute('hidden', atEnd());
    };
    for (const k of ['wheel', 'touchmove', 'keyup'])
      thread.addEventListener(k, () => requestAnimationFrame(hold), { passive: true });
    thread.addEventListener('scroll', () => atEnd() && (latest.hidden = true));
    /** Follows the newest turn, but never pushes its question out of sight. */
    function follow(turn, smooth = true) {
      if (turn.held) return latest.toggleAttribute('hidden', atEnd());
      const el = at(turn);
      const pad = parseFloat(getComputedStyle(thread).paddingTop);
      const top = Math.min(el.offsetTop - pad, thread.scrollHeight - thread.clientHeight);
      thread.scrollTo({ top, behavior: smooth && !still.matches ? 'smooth' : 'auto' });
    }
    function add(q, a, { sep = '', state = 'wait', motion = true } = {}) {
      const last = TURNS.at(-1);
      const turn = { id: (N += 1), q, a, state, on: {}, joined: [] };
      TURNS.push(turn);
      thread.querySelector('.bx-hello')?.remove();
      if (last) at(last).querySelector('.bx-next')?.remove();
      thread
        .querySelector('.bx')
        .insertAdjacentHTML(
          'beforeend',
          `<article class="bx-turn" data-turn="${turn.id}">${sep ? `<span class="bx-sep num">${sep}</span>` : ''}${q ? `<p class="bx-me">${esc(q)}</p>` : ''}<div class="bx-a"><div class="bx-bub" hidden></div><div class="bx-rest" style="display:contents"></div></div></article>`,
        );
      if (q && motion && !still.matches)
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
      turn.began = Date.now();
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
        later(() => (end === 'done' && turn.a.say ? speak(turn) : settle(turn, end)), ms),
      ];
      button();
    }
    // ---------------- words as they come ----------------
    // Taken a word at a time from what has arrived, so a burst does not land all at once; a word that is there
    // never moves or plays again. Figures and Latin words stay whole.
    const CUT = new Intl.Segmenter('zh-Hans', { granularity: 'word' });
    const PACE = Number(Q.get('pace')) || 46;
    function speak(turn, upto = 0) {
      const bub = at(turn).querySelector('.bx-bub');
      const face = bub.hidden ? null : bub.firstElementChild?.cloneNode(true);
      const move = !still.matches;
      turn.timers?.forEach(clearTimeout);
      turn.state = 'say';
      // the bubble only ever grows from the size it waited at
      const { width, height } = bub.getBoundingClientRect();
      Object.assign(bub.style, { minWidth: `${width}px`, minHeight: `${height}px` });
      const whole = `<div class="bx-in">${prose(turn.a.say)}</div>`;
      bub.dataset.html = whole;
      bub.innerHTML = whole;
      bub.hidden = false;
      const inner = bub.firstElementChild;
      const walk = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (walk.nextNode()) texts.push(walk.currentNode);
      const words = texts.flatMap((node) => {
        const held = node.parentElement.closest('button');
        if (held) return [held];
        const parts = [...CUT.segment(node.data)].map(({ segment }) => {
          const el = document.createElement('span');
          el.textContent = segment;
          return el;
        });
        node.replaceWith(...parts);
        return parts;
      });
      const blocks = [...inner.children];
      for (const x of [...words, ...blocks]) x.hidden = true;
      const show = (x, moving) => {
        x.hidden = false;
        x.closest('p, blockquote').hidden = false;
        if (moving)
          x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
      };
      words.slice(0, upto).forEach((x) => show(x, false));
      let n = upto;
      if (face && move && !upto) {
        face.classList.add('bx-gone');
        face.setAttribute('aria-hidden', 'true');
        bub.append(face);
        face.animate(
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'scale(0.6)' },
          ],
          { duration: 190, easing: 'ease-in', fill: 'forwards' },
        ).onfinish = () => face.remove();
      }
      turn.step = () => {
        if (n >= words.length) {
          // the same words without their wrapping; nothing on the screen changes
          inner.innerHTML = prose(turn.a.say);
          Object.assign(bub.style, { minWidth: '', minHeight: '' });
          return settle(turn, 'done');
        }
        show(words[n], move);
        n += 1;
        turn.said = n;
        follow(turn, false);
        // a full stop takes a breath
        const wait = /[。！？\n]/.test(words[n - 1].textContent) ? PACE * 4 : PACE;
        return (turn.timers = [setTimeout(turn.step, wait)]);
      };
      turn.said = n;
      if (!turn.still) turn.timers = [setTimeout(turn.step, move && !upto ? 120 : 0)];
      paint(turn);
    }
    function halt(turn, quiet = false) {
      turn.timers?.forEach(clearTimeout);
      turn.quiet = quiet;
      turn.state = 'cut';
      paint(turn);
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
        [/暂停/, 'schedpause'],
        [/改到/, 'schedfri'],
        [/每.*整理/, 'sched'],
        [/改短.*(补|提醒)/, 'work'],
        [/改/, 'edit'],
        [/回收站|删/, 'trash'],
        [/草稿箱/, 'draft'],
        [/封面/, 'image'],
        [/标签/, 'batch'],
        [/种什么/, 'web'],
        [/照片|素材/, 'assets'],
        [/这个月|本月/, 'stats'],
        [/能做什么/, 'can'],
        [/今天/, 'today'],
        [/上个月|贴图/, 'empty'],
        [/这周|本周/, 'week'],
        [/没发|未发/, 'todo'],
        [/最久/, 'oldest'],
        [/缺/, 'missing'],
        [/提醒/, 'remind'],
        [/记住|以后/, 'memory'],
        [/最近/, 'one'],
        [/继续/, 'rest'],
        [/番茄/, 'choose'],
        [/怎么写|开头/, 'long'],
      ].flatMap(([re, k]) => (re.test(q) ? [ASK[k]] : []))[0] ?? {
        say: '原型里只准备了几个问题，可以点下面的试试。',
        card: null,
        next: ['我今天发了几个作品', '这周发了什么', '哪些还没发'],
      };
    let FAIL = false;
    const SLOW = Number(Q.get('ms')) || 2600;
    function ask(q, known) {
      latest.hidden = true;
      const now = busy();
      // said while it is still working: one more wish for the same answer
      if (now?.state === 'wait') {
        now.joined.push(q);
        at(now)
          .querySelector('.bx-a')
          .insertAdjacentHTML('beforebegin', `<p class="bx-me bx-me--more">${esc(q)}</p>`);
        now.a = now.a === ASK.work ? { ...ASK.worktone, q: now.q } : { ...find(q), q: now.q };
        follow(now);
        return run(now, SLOW);
      }
      // said while it is speaking: what was said stays, and the new question gets its own answer
      if (now) halt(now, true);
      const turn = add(q, known ?? find(q));
      const fail = FAIL;
      FAIL = false;
      run(turn, turn.a === ASK.work ? SLOW * 1.7 : SLOW, fail ? 'fail' : 'done');
    }
    const busy = () => TURNS.findLast((x) => ['wait', 'say'].includes(x.state));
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
      if (turn?.state === 'say') halt(turn);
      else if (turn?.a === ASK.work && Date.now() - turn.began > SLOW * 0.6) {
        // some of it was done already, and that is what it says
        turn.a = { ...ASK.cutwork, q: turn.q };
        speak(turn);
      } else if (turn) settle(turn, 'stopped');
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
      if (act === 'hello') {
        const h = (Q.get('show') === 'newhome' ? FIRST : HELLO)[v];
        return ask(h.q, h.a);
      }
      if (act === 'set') return openSettings();
      if (act === 'na') return note();
      if (act === 'latest-msg') {
        const turn = TURNS.at(-1);
        turn.held = false;
        latest.hidden = true;
        return thread.scrollTo({
          top: thread.scrollHeight,
          behavior: still.matches ? 'auto' : 'smooth',
        });
      }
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
      if (act === 'work' && !inline) return sheet.work(W[id], panel(W[id]));
      // settings have their own buttons
      if (!turn) return;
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
        if (turn.a.then) turn.a = ASK[turn.a.then];
        return check ? settle(turn, 'stale') : run(turn, SLOW);
      }
      if (act === 'keep') return settle(turn, 'fail');
      const { i } = b.dataset;
      if (act === 'resume') return speak(turn, turn.said);
      if (act === 'settle') turn.on[i] = 'done';
      if (act === 'drop') turn.on[i] = 'dropped';
      if (act === 'undone') turn.on[i] = Q.get('show') === 'later' ? 'later' : 'undone';
      if (act?.startsWith('job-')) {
        const c = (turn.a.cards ?? [turn.a.card])[i ?? turn.jobAt];
        if (act === 'job-on') turn.on[i] = 'on';
        if (act === 'job-pause') turn.on[i] = 'paused';
        if (act === 'job-edit') {
          turn.was = turn.on[i] ?? c.st;
          turn.jobAt = i;
          turn.draft = turn.job ?? c.job;
          turn.on[i] = 'edit';
        }
        if (act === 'job-back') turn.on[i] = turn.was;
        if (act === 'job-day') turn.draft = JOBS.change(turn.draft, 'day', Number(v));
        if (act === 'job-save') {
          turn.job = turn.draft;
          // before it was agreed to, an edit still has to be agreed to
          turn.on[i] = turn.was === 'ask' ? 'ask' : turn.was === 'paused' ? 'paused' : 'on';
        }
        live.textContent = { 'job-on': t('jobOn'), 'job-pause': t('jobOff') }[act] ?? '';
      }
      if (act === 'redo') turn.on[i] = null;
      if (act === 'again') {
        turn.on[i] = 'busy';
        setTimeout(() => {
          turn.on[i] = 'ok';
          paint(turn, false);
        }, SLOW * 0.7);
      }
      if (act === 'view') {
        if (!inline)
          return v === 'edit'
            ? sheet.html(`${W[id].title}`, `<p class="bx-note bx-pad">${chars(id)}</p>${diff(id)}`)
            : sheet.html(P.douyin, filled(id));
        turn.view = turn.view === i ? null : i;
      }
      if (act === 'object') {
        const c = (turn.a.cards ?? [turn.a.card])[i];
        if (!inline)
          return sheet.list(c.ask, c.ids.map((x) => workRow(W[x], 'status', turn)).join(''));
        turn.object = turn.object === Number(i) ? null : Number(i);
      }
      if (act === 'publish') turn.on[id] = true;
      if (act === 'unpublish') turn.on[id] = null;
      if (act === 'mute') turn.muted = true;
      if (act === 'unmute') turn.muted = false;
      if (act === 'src') turn.src = v || turn.src === undefined || turn.src === null ? v : null;
      if (act === 'reword') {
        input.value = turn.q;
        input.focus();
        return button();
      }
      return paint(turn, false);
    }
    document.addEventListener('click', click);
    thread.addEventListener('change', (e) => {
      const key = e.target.dataset?.job;
      const turn =
        key && TURNS.find((x) => String(x.id) === e.target.closest('[data-turn]').dataset.turn);
      if (!turn) return;
      turn.draft = JOBS.change(turn.draft, key, e.target.value);
      paint(turn, false);
      thread.querySelector(`[data-job="${key}"]`)?.focus({ preventScroll: true });
    });
    // the menu: held for a third of a second on the phone (as the app does), or the other mouse button
    const menu = (e) => {
      const el = e.target.closest?.('.bx-bub');
      const turn = el && TURNS.find((x) => String(x.id) === el.closest('[data-turn]').dataset.turn);
      if (!turn || ['wait', 'say', 'cut'].includes(turn.state)) return;
      e.preventDefault();
      turn.menu = true;
      paint(turn, false);
    };
    let press = 0;
    thread.addEventListener('contextmenu', menu);
    thread.addEventListener('pointerdown', (e) => {
      for (const x of TURNS.filter((y) => y.menu))
        if (!e.target.closest('.bx-menu, [data-act="menu"]')) {
          x.menu = false;
          paint(x, false);
        }
      clearTimeout(press);
      if (!inline) press = setTimeout(() => menu(e), 320);
    });
    for (const k of ['pointerup', 'pointercancel', 'scroll'])
      thread.addEventListener(k, () => clearTimeout(press), true);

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
      settled: () => put('memory', 'done', { on: { 0: 'done' } }),
      reminded: () => put('remind', 'done', { on: { 0: 'done' } }),
      expired: () => put('trash', 'done', { on: { 0: 'expired' } }),
      trashed: () => put('trash', 'done', { on: { 0: 'done' } }),
      undone: () => put('work', 'done', { on: { '0short': 'undone' } }),
      look: () => {
        put('work', 'done', { view: inline ? '0short' : null });
        if (!inline) thread.querySelector('[data-act="view"]').click();
      },
      later: () => put('edit'),
      later2: () => put('edit', 'done', { on: { 0: 'later' } }),
      source: () => put('web', 'done', { src: '1' }),
      cutwork: () => {
        ASK.cutwork.q = ASK.work.q;
        put('cutwork');
      },
      cut: () => {
        const turn = put('long', 'wait');
        turn.still = true;
        speak(turn, 34);
        halt(turn);
        turn.still = false;
      },
      say: () => {
        const turn = put('long', 'wait');
        turn.still = true;
        speak(turn, 34);
      },
      join: () => {
        const turn = put('work', 'wait');
        at(turn)
          .querySelector('.bx-a')
          .insertAdjacentHTML('beforebegin', '<p class="bx-me bx-me--more">开头也口语一点</p>');
      },
      brief: () => {
        const turn = add(null, ASK.brief, {
          sep: L('今天 09:00', '今天 09:00', 'Today 09:00'),
          state: 'done',
          motion: false,
        });
        paint(turn, false);
        return turn;
      },
      briefdone: () => {
        const turn = SHOW.brief();
        turn.on.d5 = true;
        turn.muted = true;
        paint(turn, false);
      },
      schedon: () => put('sched', 'done', { on: { 0: 'on' } }),
      schededit: () => {
        put('sched', 'done', { on: { 0: 'on' } });
        thread.querySelector('[data-act="job-edit"]').click();
      },
      due: (key = 'due', state = 'done') => {
        // by Monday "today" and "Wednesday" are dates
        const date = { 今天: 17, 周三: 16, 周二: 15, 周一: 14 };
        for (const w of Object.values(W))
          if (w.status === 'published' && date[w.day]) w.day = `12 月 ${date[w.day]} 日`;
        const turn = add(null, ASK[key], {
          sep: L('週一 09:00 · 定期工作', '周一 09:00 · 定期工作', 'Monday 09:00 · Scheduled'),
          state,
          motion: false,
        });
        paint(turn, false);
        return turn;
      },
      duepaused: () => {
        SHOW.due();
        thread.querySelector('[data-act="job-pause"]').click();
        thread.scrollTop = thread.scrollHeight;
      },
      dueedit: () => {
        SHOW.due();
        thread.querySelector('[data-act="job-edit"]').click();
        thread.scrollTop = thread.scrollHeight;
      },
      duefail: () => SHOW.due('duefail', 'fail'),
      missed: () => SHOW.due('missed', 'fail'),
      dowork: () => ask(ASK.work.q),
      doweb: () => ask(ASK.web.q),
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
          sep: L('昨天 20:00', '昨天 20:00', 'Yesterday 20:00'),
          state: 'done',
          motion: false,
        });
        paint(turn, false);
        const next = add(ASK.one.q, ASK.one, {
          sep: L('今天 20:06', '今天 20:06', 'Today 20:06'),
          state: 'done',
          motion: false,
        });
        paint(next, false);
      },
    };
    const show = Q.get('show') ?? 'home';
    thread.innerHTML = `<div class="bx"></div>`;
    thread.append(latest);
    if (show === 'home' || !(SHOW[show] || ASK[show]))
      thread
        .querySelector('.bx')
        .insertAdjacentHTML(
          'beforebegin',
          `<div class="bx bx-hello">${FACE}<div class="bx-starts">${(show === 'newhome' ? FIRST : HELLO).map(({ q, why }, n) => `<button type="button" data-act="hello" data-v="${n}"><b>${q}</b>${why ? `<small>${why}</small>` : ''}</button>`).join('')}</div></div>`,
        );
    (SHOW[show] ?? (ASK[show] ? () => put(show) : SHOW.home))();
    button();
    return { submit, ask };
  }
  return { start, icon, FACE };
})();
