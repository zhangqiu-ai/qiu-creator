// 外出連線 in the Mac app's 設定 (prototype). The window around it is the app's own DOM
// (app-snapshots/settings-service.js); this file adds the category and its page. Nothing is sent anywhere.
const { Q, toast, nameOf } = window.QCP;
const SNAP = window.QC_SNAP['settings-service'];
const ICON = window.QC_ICONS.icons;
const $ = (s, r = document) => r.querySelector(s);

const CODE = '7K3M QX9T 4HWA R2VE 8NPC 6JYD F5';
const RULES = ['DOMAIN,out.example.com,DIRECT', 'IP-CIDR,203.0.113.10/32,DIRECT,no-resolve'];
const DEVICES = [
  {
    id: 'iphone',
    name: 'iPhone 16 Pro',
    kind: 'iPhone',
    live: true,
    used: '12 分鐘前使用',
    until: '2028 年 1 月 16 日到期',
  },
  {
    id: 'ipad',
    name: 'iPad Air',
    kind: 'iPad',
    live: false,
    used: '3 天前使用',
    until: '23 天後到期，回家連一次 Wi-Fi 會自動延長',
    soon: true,
  },
];

const pick = (key, allowed, fallback) => (allowed.includes(Q.get(key)) ? Q.get(key) : fallback);
const S = {
  st: pick('st', ['off', 'starting', 'ok', 'slow', 'bad'], 'off'),
  qr: pick('qr', ['none', 'show', 'code', 'expired', 'done'], 'none'),
  dev: pick('dev', ['two', 'none'], 'two'),
  theme: window.QCP.theme,
  /** open dialog: turn on, revoke a device, the Shadowrocket steps */
  dlg: pick('dlg', ['on', 'revoke', 'steps'], null),
  stepsFor: pick('for', ['mac', 'iphone'], 'mac'),
  revoking: 'iphone',
  revoked: [],
  left: Number(Q.get('left')) || 300,
  page: 'out',
};
let startTimer = 0;

const isOn = () => S.st !== 'off';
const running = () => S.st === 'ok' || S.st === 'slow';
/** Registering only needs the home network, so it also works while the way in from outside is down. */
const canRegister = () => isOn() && S.st !== 'starting';
const devices = () => (S.dev === 'none' ? [] : DEVICES.filter((d) => !S.revoked.includes(d.id)));
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const STATUS = {
  off: ['', '已關閉'],
  starting: ['run', '啟動中…'],
  ok: ['ok', '正常'],
  slow: ['warn', '變慢'],
  bad: ['bad', '連不上'],
};

function switchRow() {
  const [tone, label] = STATUS[S.st];
  const sub = {
    off: '在外面也能用手機連回這台 Mac',
    starting: '通常幾秒就好',
    ok: '剛剛檢查 · 反應 45 毫秒',
    slow: '剛剛檢查 · 反應 2,300 毫秒',
    bad: '手機在外面暫時連不回來，家裡 Wi-Fi 不受影響',
  }[S.st];
  return `<div class="set-row">
    <div class="set-row__k"><b id="out-sw">外出連線</b><span class="num">${sub}</span></div>
    <div class="out-acts">
      <span role="status" class="set-st ${tone ? `set-st--${tone}` : ''}">${tone ? '<i aria-hidden="true"></i>' : ''}${label}</span>
      <input class="sw" type="checkbox" role="switch" aria-labelledby="out-sw" data-act="toggle" ${isOn() ? 'checked' : ''} />
    </div>
  </div>`;
}

function notice() {
  if (S.st === 'slow')
    return `<div class="out-note" role="status">${ICON.alert}
      <div class="out-note__t"><b>外出連線變慢，可能走了代理</b><span>在 Shadowrocket 把它設成直連就會恢復。</span></div>
      <button type="button" class="btn btn--small" data-act="steps">設定步驟</button></div>`;
  if (S.st === 'bad')
    return `<div class="out-note out-note--bad" role="alert">${ICON.alert}
      <div class="out-note__t"><b>這台 Mac 連不到外出連線</b><span>確認 Mac 能上網。每 30 秒會自動再試。</span></div>
      <button type="button" class="btn btn--small" data-act="steps">檢查代理設定</button>
      <button type="button" class="btn btn--small" data-act="retry">現在重試</button></div>`;
  return '';
}

function qrArt() {
  const { size, path } = window.QC_QR;
  return `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="登記用的 QR code"><path d="${path}" fill="#17171a"/></svg>`;
}

function register() {
  const can = canRegister();
  const open = can && S.qr !== 'none';
  const why = can ? '手機要在家裡的 Wi-Fi' : isOn() ? '啟動後就能登記' : '先打開外出連線';
  const button = !open
    ? `<button type="button" class="btn ${can ? 'btn--primary' : ''} btn--small" data-act="qr" ${can ? '' : 'disabled'}>顯示 QR code</button>`
    : `<button type="button" class="btn btn--small" data-act="qr-close">${S.qr === 'done' ? '完成' : '取消'}</button>`;
  let body = '';
  if (open && S.qr === 'done') {
    body = `<div class="out-done" role="status">${ICON.checkCircle}iPhone 16 Pro 已登記 <span>可以帶出門了</span></div>`;
  } else if (open) {
    const gone = S.qr === 'expired';
    const right = gone
      ? `<span>QR code 只能用 5 分鐘，也只能用一次。</span>`
      : S.qr === 'code'
        ? `<span>在手機的「Mac 連線」按「用代碼登記」。</span>
           <span class="out-code" data-testid="code">${CODE}</span>
           <button type="button" class="btn btn--small" data-act="copy-code">${ICON.copy}複製代碼</button>
           <button type="button" class="btn btn--ghost btn--small" data-act="qr">改用 QR code</button>`
        : `<ol class="out-qr__steps"><li>打開 iPhone 的「相機」</li><li>對準 QR code</li><li>點畫面上的「創作台」</li></ol>
           <button type="button" class="btn btn--ghost btn--small" data-act="code">掃不了？用代碼</button>`;
    body = `<div class="out-qr">
      <div class="out-qr__plate" ${gone ? 'data-expired' : ''}>${qrArt()}${
        gone
          ? `<div class="out-qr__gone" role="status">已過期<button type="button" class="btn btn--primary btn--small" data-act="qr" data-theme="light">重新產生</button></div>`
          : ''
      }</div>
      <div class="out-qr__r">${right}${
        gone
          ? ''
          : `<span class="out-qr__time" ${S.left <= 30 ? 'data-soon' : ''}>剩餘 <b id="left">${clock(S.left)}</b></span>`
      }</div></div>`;
  }
  return `<section class="set-g" aria-labelledby="out-reg"><h2 class="set-g__t" id="out-reg">登記手機</h2>
    <div class="set-list"><div class="set-row set-row--top pair-row">
      <div class="pair-row__head"><div class="set-row__k"><b>登記新的 iPhone 或 iPad</b><span>${why}</span></div>${button}</div>
      ${body}</div></div></section>`;
}

function deviceList() {
  const list = devices();
  const rows =
    list.length === 0
      ? `<div class="set-row"><span class="set-row__k faint">還沒有登記的手機</span></div>`
      : list
          .map(
            (d) => `<div class="set-row set-row--top">
        <span class="set-row__ic" aria-hidden="true">${ICON.phone}</span>
        <div class="set-row__k"><div class="pair-dev__head"><b>${d.name}</b><span class="chip">${d.kind}</span>${
          d.live && running() ? '<span class="chip chip--ok">正在外面使用</span>' : ''
        }</div><span class="set-row__wrap num">${d.used} · <span class="${d.soon ? 'out-warn' : ''}">${d.until}</span></span></div>
        <div class="set-row__acts"><button type="button" class="btn btn--ghost btn--small" data-act="revoke" data-id="${d.id}" aria-label="撤銷 ${d.name}">撤銷</button></div></div>`,
          )
          .join('');
  return `<section class="set-g" aria-labelledby="out-dev"><h2 class="set-g__t" id="out-dev">已登記裝置${
    list.length > 0 ? `<span class="set-g__r num">${list.length}</span>` : ''
  }</h2><div class="set-list">${rows}</div>${
    list.length > 0 && !isOn() ? '<p class="set-fn">登記會保留，重新打開就能用。</p>' : ''
  }</section>`;
}

function page() {
  return `<section class="set-sec" aria-labelledby="set-out">
    <header class="set-h"><h1 id="set-out" class="set-h__title" tabindex="-1">外出連線</h1>
      <div class="set-h__r">${running() ? `<button type="button" class="btn btn--small" data-act="recheck">${ICON.refresh}重新檢查</button>` : ''}</div></header>
    <section class="set-g" aria-label="開關"><div class="set-list">${switchRow()}${notice()}
      <div class="set-row"><div class="set-row__k"><b>接電源時不自動睡眠</b><span>螢幕照常關閉；用電池時照常睡眠</span></div>
        <span class="set-row__v">${isOn() ? '生效中' : '打開後生效'}</span></div></div></section>
    ${register()}${deviceList()}</section>`;
}

// ---------------- dialogs ----------------
function steps() {
  const iphone = S.stepsFor === 'iphone';
  const rules = `<div class="out-rules">${RULES.map(
    (r, i) =>
      `<div><code>${r}</code><button type="button" class="btn btn--ghost btn--small" data-act="copy-rule" data-i="${i}" aria-label="複製第 ${i + 1} 條規則">${ICON.copy}複製</button></div>`,
  ).join('')}</div>`;
  const list = iphone
    ? [
        '打開 Shadowrocket，確認首頁「全局路由」是「配置」。',
        '進「配置」，點使用中設定檔右邊的 ⓘ，再進「规则」。',
        `點右上角 ＋，加入這兩條：${rules}`,
        '把兩條移到最上面。',
        '關閉再打開一次 Shadowrocket。',
      ]
    : [
        '打開 Shadowrocket，進使用中設定檔的「规则」。',
        `加入這兩條：${rules}`,
        '把兩條移到最上面。',
        '關閉再打開一次 Shadowrocket。',
      ];
  return {
    title: '讓外出連線直連',
    width: 560,
    body: `<div class="out-seg" role="tablist" aria-label="裝置">${[
      ['mac', 'Mac'],
      ['iphone', 'iPhone'],
    ]
      .map(
        ([v, t]) =>
          `<button type="button" role="tab" aria-selected="${S.stepsFor === v}" data-act="steps-for" data-v="${v}">${t}</button>`,
      )
      .join('')}</div>
      <ol class="out-steps">${list.map((t) => `<li>${t}</li>`).join('')}</ol>
      <p style="margin-top:14px">設定檔如果會自動更新，更新後要再加一次。</p>`,
    foot: `<button type="button" class="btn" data-act="dlg-close">關閉</button><button type="button" class="btn btn--primary dialog__primary" data-act="recheck" data-autofocus>設好了，重新檢查</button>`,
  };
}

function dialogSpec() {
  if (S.dlg === 'on')
    return {
      title: '打開外出連線？',
      width: 440,
      body: `<p>打開期間，這台 Mac 接電源時不會自動睡眠，這樣在外面才連得回來。螢幕照常關閉，用電池時照常睡眠。</p>
        <p>只有你登記過的手機能連。隨時可以關閉，關閉後馬上斷線。</p>`,
      foot: `<button type="button" class="btn" data-act="dlg-close">取消</button><button type="button" class="btn btn--primary dialog__primary" data-act="turn-on" data-autofocus>打開</button>`,
    };
  if (S.dlg === 'revoke') {
    const d = DEVICES.find((x) => x.id === S.revoking) ?? DEVICES[0];
    return {
      title: `撤銷 ${d.name} 的外出連線？`,
      width: 440,
      body: `<p>這台裝置在外面會馬上斷線，要再用就得回家重新登記。</p><p>在家裡的 Wi-Fi 仍然可以使用。</p>`,
      foot: `<button type="button" class="btn" data-act="dlg-close" data-autofocus>取消</button><button type="button" class="btn btn--danger-solid dialog__primary" data-act="revoke-yes">撤銷</button>`,
    };
  }
  return steps();
}

let opener = null;
function renderDialog() {
  const old = $('dialog.scrim');
  if (!S.dlg) {
    if (old) {
      old.remove();
      (opener && $(opener))?.focus();
      opener = null;
    }
    return;
  }
  const d = dialogSpec();
  const html = `<div class="dialog dialog--small out-dlg" style="max-width:${d.width}px"><div class="dialog__head"><h2 class="dialog__title" id="dlg-t">${d.title}</h2></div><div class="dialog__body">${d.body}</div><div class="dialog__foot">${d.foot}</div></div>`;
  if (old) {
    old.innerHTML = html;
    return;
  }
  const el = document.createElement('dialog');
  el.className = 'scrim';
  el.setAttribute('aria-labelledby', 'dlg-t');
  el.innerHTML = html;
  document.body.appendChild(el);
  el.addEventListener('cancel', (e) => {
    e.preventDefault();
    S.dlg = null;
    renderDialog();
  });
  el.showModal();
  $('[data-autofocus]', el)?.focus();
}

// ---------------- window ----------------
function selectorOf(el) {
  if (!el?.dataset?.act) return null;
  const { act, id, i, v } = el.dataset;
  return `[data-act="${act}"]${id ? `[data-id="${id}"]` : ''}${i ? `[data-i="${i}"]` : ''}${v ? `[data-v="${v}"]` : ''}`;
}

function mount() {
  window.QCP.htmlAttrs(SNAP);
  $('#root').innerHTML = SNAP.root;
  const server = [...document.querySelectorAll('.set-nav__item')].find(
    (b) => nameOf(b).startsWith('本機服務') || b.textContent.includes('本機服務'),
  );
  server.removeAttribute('aria-current');
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'set-nav__item';
  item.id = 'nav-out';
  item.innerHTML = `${ICON.phone}<span class="set-nav__label">外出連線</span><span id="nav-dot"></span>`;
  server.after(item);
}

function render() {
  window.QCP.theme = S.theme;
  window.QCP.applyTheme();
  const focus = selectorOf(document.activeElement);
  $('#nav-out').setAttribute('aria-current', 'page');
  const dot = { ok: ['ok', '正常'], slow: ['warn', '變慢'], bad: ['bad', '連不上'] }[S.st];
  $('#nav-dot').outerHTML = dot
    ? `<span id="nav-dot" class="set-nav__dot set-nav__dot--${dot[0]}" role="img" aria-label="${dot[1]}"></span>`
    : '<span id="nav-dot"></span>';
  $('.set-body .set-page').innerHTML = page();
  if (focus && !S.dlg) $(`.set-body ${focus}`)?.focus();
  renderDialog();
  document.querySelectorAll('[data-ctl]').forEach((g) => {
    g.querySelectorAll('button').forEach((b) =>
      b.setAttribute('aria-pressed', String(S[g.dataset.ctl] === b.dataset.v)),
    );
  });
}

function turnOn() {
  S.st = 'starting';
  clearTimeout(startTimer);
  startTimer = setTimeout(() => {
    if (S.st !== 'starting') return;
    S.st = 'ok';
    // the first phone: go straight to its QR code
    if (devices().length === 0) {
      S.qr = 'show';
      S.left = 300;
    }
    render();
  }, 1600);
}

async function copy(text, el) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // file:// pages may not reach the clipboard; the prototype shows the result anyway
  }
  const before = el.innerHTML;
  el.innerHTML = `${ICON.check}已複製`;
  setTimeout(() => {
    if (el.isConnected) el.innerHTML = before;
  }, 1600);
}

const ACT = {
  toggle() {
    if (isOn()) {
      // off at once: nothing to confirm, the safe direction
      clearTimeout(startTimer);
      S.st = 'off';
      S.qr = 'none';
    } else {
      S.dlg = 'on';
    }
  },
  'turn-on'() {
    S.dlg = null;
    turnOn();
  },
  'dlg-close'() {
    S.dlg = null;
  },
  steps() {
    S.dlg = 'steps';
    S.stepsFor = 'mac';
  },
  'steps-for'(el) {
    S.stepsFor = el.dataset.v;
  },
  recheck() {
    S.dlg = null;
    turnOn();
  },
  retry: turnOn,
  qr() {
    S.qr = 'show';
    S.left = 300;
  },
  code() {
    S.qr = 'code';
  },
  'qr-close'() {
    S.qr = 'none';
  },
  revoke(el) {
    S.revoking = el.dataset.id;
    S.dlg = 'revoke';
  },
  'revoke-yes'() {
    S.revoked.push(S.revoking);
    S.dlg = null;
  },
};

document.addEventListener('click', (e) => {
  const ctl = e.target.closest('[data-ctl] button');
  if (ctl) {
    const key = ctl.closest('[data-ctl]').dataset.ctl;
    S[key] = ctl.dataset.v;
    if (key === 'qr') {
      S.left = 300;
      if (ctl.dataset.v !== 'none' && !canRegister()) S.st = 'ok';
    }
    if (key === 'dev') S.revoked = [];
    S.dlg = null;
    render();
    return;
  }
  if (e.target.closest('#ctlToggle')) {
    const body = $('#ctlBody');
    body.hidden = !body.hidden;
    $('#ctlToggle').setAttribute('aria-expanded', String(!body.hidden));
    return;
  }
  const el = e.target.closest('[data-act]');
  if (el) {
    const { act } = el.dataset;
    if (act === 'copy-code') return void copy(CODE.replaceAll(' ', ''), el);
    if (act === 'copy-rule') return void copy(RULES[Number(el.dataset.i)], el);
    const was = S.dlg;
    if (!was) opener = selectorOf(el);
    ACT[act]?.(el);
    render();
    return;
  }
  const nav = e.target.closest('#root button, #root a');
  if (!nav || nav.id === 'nav-out') return;
  const label = nav.querySelector('.set-nav__label')?.textContent ?? nameOf(nav);
  if (['外觀', 'AI 服務', '發布帳號'].includes(label)) {
    location.href = window.QCP.href('app/index.html', { view: 'settings', cat: label });
    return;
  }
  const to = window.QCP.navTarget(label);
  if (to?.view) location.href = window.QCP.href('app/index.html', to);
  else toast(`原型沒有畫「${label}」`);
});

// the countdown runs on its own; ?clean=1 holds it for screenshots
setInterval(() => {
  if (window.QCP.clean || !canRegister() || (S.qr !== 'show' && S.qr !== 'code')) return;
  S.left -= 1;
  if (S.left <= 0) {
    S.qr = 'expired';
    render();
    return;
  }
  const el = $('#left');
  if (el) el.textContent = clock(S.left);
  el?.parentElement.toggleAttribute('data-soon', S.left <= 30);
}, 1000);

mount();
render();
