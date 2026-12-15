// 外出連線 on iPhone (prototype). Synthetic data; nothing is sent anywhere. ?s=<screen>&st=<state>&route=<route>
// &theme=dark&clean=1 (no controls, time stands still) open any state directly.
const Q = new URLSearchParams(location.search);
const $ = (s, r = document) => r.querySelector(s);
const CLEAN = Q.get('clean') === '1';
const SEED = '../tools/seed-media/';

// ---------------- icons (drawn for the prototype; the app uses SF Symbols) ----------------
const PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9.5 6l6 6-6 6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M5.5 12.5l4.2 4.2 8.8-9.2"/>',
  alert:
    '<path d="M12 4.2l8.3 14.6H3.7z" stroke-linejoin="round"/><path d="M12 10v4.2M12 16.6v.1"/>',
  wifi: '<path d="M3.5 9.5a12.5 12.5 0 0 1 17 0M6.5 13a8 8 0 0 1 11 0M9.5 16.3a3.8 3.8 0 0 1 5 0"/><circle cx="12" cy="19" r=".8" fill="currentColor"/>',
  out: '<path d="M12 21c4.2-4.6 6.5-8 6.5-11a6.5 6.5 0 1 0-13 0c0 3 2.3 6.4 6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  net: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5.2 5 11.800 0 17M12 3.500c-5 5.200-5 11.800 0 17"/>',
  off: '<path d="M4 4l16 16M3.500 9.500a12 12 0 0 1 4-2.500M11 6.200a12.500 12.500 0 0 1 9.500 3.300M6.500 13a8 8 0 0 1 4-2.100M9.500 16.300a3.800 3.800 0 0 1 5 0"/>',
  mac: '<rect x="5" y="5.500" width="14" height="10" rx="1.500"/><path d="M2.500 18.500h19"/>',
  refresh: '<path d="M19.500 12a7.500 7.500 0 1 1-2.300-5.400L19.500 9M19.500 4.500V9H15"/>',
  pulse: '<path d="M3 12h4l2.500-6 4.500 12 2.500-6H21"/>',
  arrows: '<path d="M8 19V5M4.500 8.500L8 5l3.500 3.500M16 5v14M12.500 15.500L16 19l3.500-3.500"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.500"/><path d="M11 18h2"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2.500v2.500M20 14v6M14 20h3"/>',
  save: '<path d="M12 4v10.500M8 11l4 4 4-4M5 15.500V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.500"/>',
  play: '<path d="M8 5.500v13l11-6.500z" fill="currentColor" stroke-linejoin="round"/>',
  pause: '<path d="M9 6v12M15 6v12" stroke-width="3"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4.500v-6h-5v6H5a1 1 0 0 1-1-1z" stroke-linejoin="round"/>',
  doc: '<path d="M6 4h9l3 3v13H6z" stroke-linejoin="round"/><path d="M9 10h6M9 14h6"/>',
  grid: '<circle cx="7.500" cy="7.500" r="3"/><circle cx="16.500" cy="7.500" r="3"/><circle cx="7.500" cy="16.500" r="3"/><circle cx="16.500" cy="16.500" r="3"/>',
  photo:
    '<rect x="4" y="5" width="16" height="14" rx="2.500"/><path d="M4 16l4.500-4.500 4 4 2.500-2.500L20 17"/><circle cx="15.500" cy="9.500" r="1.200"/>',
  pen: '<path d="M5 19l1-4L16 5l3 3L9 18z" stroke-linejoin="round"/>',
};
const icon = (name, size = 20, w = 1.8) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" aria-hidden="true">${PATHS[name]}</svg>`;

// ---------------- data ----------------
/** KB per second: away (the planned limit) and on the home network (made up, for the prototype). */
const SPEED = { out: 300, home: 30_000 };
const CODE = '7K3M QX9T 4HWA R2VE 8NPC 6JYD F5';
const RULES = ['DOMAIN,out.example.com,DIRECT', 'IP-CIDR,203.0.113.10/32,DIRECT,no-resolve'];
const PHOTO = { name: '阳台的第一批番茄', img: 'tomato', mb: 4.2 };
const VIDEO = { name: '封坛全过程', img: 'jar', mb: 48, length: '1:12' };
const FILES = {
  large: { name: '番茄开花记录', img: 'tomato', mb: 386 },
  medium: { name: '咖啡拉花练习', img: 'coffee', mb: 24 },
  clip: { name: '封坛全过程', img: 'jar', mb: 48, down: true },
};

const ROUTES = {
  home: { label: '家裡 Wi-Fi', icon: 'wifi', tone: 'ok', ms: 12 },
  out: { label: '外出連線', icon: 'out', tone: 'ok', ms: 186 },
  tail: { label: 'Tailscale', icon: 'net', tone: 'ok', ms: 94 },
  slow: { label: '外出連線', icon: 'out', tone: 'warn', ms: 1840 },
  slowmac: { label: '外出連線', icon: 'out', tone: 'warn', ms: 2310 },
  slownet: { label: '外出連線', icon: 'out', tone: 'warn', ms: 960 },
  offline: { label: '連不到 Mac', icon: 'off', tone: 'bad', ms: null },
  expired: { label: '要重新登記', icon: 'off', tone: 'bad', ms: null },
};
const away = () => S.route !== 'home';
const reachable = () => ROUTES[S.route].ms !== null;

const size = (mb) =>
  mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
function time(mb, speed = away() ? SPEED.out : SPEED.home) {
  const s = Math.max(1, Math.round((mb * 1024) / speed));
  if (s < 60) return `${s} 秒`;
  if (s < 600) return `${Math.floor(s / 60)} 分${s % 60 ? ` ${s % 60} 秒` : '鐘'}`;
  return `${Math.round(s / 60)} 分鐘`;
}

const transfers = () => [
  { id: 'a', name: '番茄开花记录.mov', img: 'tomato', up: true, mb: 386, done: 166, state: 'run' },
  { id: 'b', name: '封坛全过程.mp4', img: 'jar', up: false, mb: 128, done: 79, state: 'paused' },
  { id: 'c', name: '岚山清晨.mov', img: 'bamboo', up: true, mb: 512, done: 0, state: 'wait' },
  { id: 'd', name: '湖边延时 4K.mov', img: 'lake', up: true, mb: 940, done: 0, state: 'wait' },
  { id: 'e', name: '咖啡拉花练习.mp4', img: 'coffee', up: false, mb: 24, done: 24, state: 'done' },
];

const SCREENS = {
  enrol: { run: '登記中', ok: '成功', expired: '過期', away: '不在家裡', unpaired: '還沒配對' },
  tools: { idle: '工具頁', busy: '傳輸中' },
  conn: { idle: '連線狀態' },
  diag: { idle: '診斷' },
  work: { idle: '作品' },
  image: { small: '壓縮圖', loading: '載入原圖', full: '原圖' },
  video: { cover: '封面', loading: '載入中', playing: '播放' },
  queue: { run: '傳輸中', lost: '連線中斷', home: '回到家', empty: '沒有項目' },
};
const SHEETS = {
  code: '輸入代碼',
  steps: '設定步驟',
  large: '大檔（386 MB）',
  medium: '中檔（24 MB）',
  clip: '保存影片（48 MB）',
  cancel: '取消傳輸',
};

const has = (map, key) => key !== null && Object.hasOwn(map, key);
const S = {
  s: has(SCREENS, Q.get('s')) ? Q.get('s') : 'tools',
  st: null,
  route: has(ROUTES, Q.get('route')) ? Q.get('route') : 'out',
  sheet: has(SHEETS, Q.get('sheet')) ? Q.get('sheet') : null,
  theme: Q.get('theme') === 'dark' ? 'dark' : 'light',
  back: [],
  /** enrolling: which of the three steps is running */
  step: 1,
  /** the original picture or video: MB fetched */
  got: 1.3,
  mode: 'auto',
  noteGone: false,
  tr: [],
  cancelling: 'a',
  undo: null,
  typed: '',
};
function enter(s, st) {
  S.s = s;
  S.st = has(SCREENS[s], st ?? null) ? st : Object.keys(SCREENS[s])[0];
  if (s === 'enrol') S.step = 1;
  if (s === 'image') {
    S.got = S.st === 'loading' ? 1.3 : 0;
    S.saving = false;
    S.saved = false;
  }
  if (s === 'video') S.got = S.st === 'loading' ? 1.9 : 0;
  if (s === 'queue') {
    S.tr = S.st === 'empty' ? [] : transfers();
    S.undo = null;
    if (S.st === 'home') {
      S.route = 'home';
      S.tr.forEach((t) => {
        if (t.state !== 'done') t.state = t.id === 'a' ? 'run' : 'queued';
      });
    }
    if (S.st === 'lost') S.route = 'offline';
  }
}
enter(S.s, Q.get('st'));

// ---------------- pieces ----------------
const BOT = '<span class="bot"><img src="media/bot.png" alt="" /><i></i><i></i></span>';
const round = (act, name, label, extra = '') =>
  `<button class="round glass" data-act="${act}" aria-label="${label}">${icon(name)}${extra}</button>`;
const header = (title, right = '<span style="width:44px"></span>') =>
  `<div class="veil"></div><header class="head">${round('back', 'back', '返回')}<h1 class="head__t">${title}</h1>${right}</header>`;
const img = (name, alt = '') => `<img src="${SEED}${name}.jpg" alt="${alt}" />`;
const row = ({ i, tone = '', title, sub = '', value = '', vtone = '', act = '' }) =>
  `<${act ? `button data-act="${act}"` : 'div'} class="row">${i ? `<span class="row__i ${tone}">${icon(i, 21)}</span>` : ''}
    <span class="row__b"><b>${title}</b>${sub ? `<span class="num">${sub}</span>` : ''}</span>
    ${value ? `<span class="row__v ${vtone}">${value}</span>` : ''}${act ? icon('next', 15, 2.4) : ''}</${act ? 'button' : 'div'}>`;
const group = (title, body, foot = '') =>
  `<section>${title ? `<h2 class="grp__t">${title}</h2>` : ''}<div class="card">${body}</div>${foot ? `<p class="grp__f">${foot}</p>` : ''}</section>`;
const bar = (done, mb, off = false) =>
  `<div class="prog" ${off ? 'data-off' : ''} role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round((done / mb) * 100)}"><i style="width:${(done / mb) * 100}%"></i></div>`;

function note() {
  if (S.noteGone) return '';
  const N = {
    slow: ['連線比平常慢', 'Shadowrocket 可能讓它走了代理。', 'steps', '查看設定步驟'],
    slowmac: [
      'Mac 那邊的連線變慢',
      '可能走了代理。請在 Mac 的 Shadowrocket 把外出連線設成直連。',
      'steps',
      '查看設定步驟',
    ],
    slownet: ['目前網路較慢', '換個位置或換 Wi-Fi 可能會好一點。', '', ''],
    offline: [
      '連不到 Mac',
      '確認 Mac 已開機、接著電源，並檢查 Shadowrocket 的直連設定。',
      'steps',
      '查看設定步驟',
    ],
    expired: [
      '這台手機要重新登記',
      '回到家裡的 Wi-Fi，在 Mac 打開「外出連線」再掃一次 QR code。',
      '',
      '',
    ],
  }[S.route];
  if (!N) return '';
  const bad = ROUTES[S.route].tone === 'bad';
  return `<div class="note ${bad ? 'note--bad' : ''}" role="status">${icon('alert', 20)}<div class="note__b"><b>${N[0]}</b><p>${N[1]}</p>${
    N[2] ? `<button data-act="${N[2]}">${N[3]}</button>` : '<div style="height:8px"></div>'
  }</div>${bad ? '<span style="width:8px"></span>' : `<button class="note__x" data-act="note-x" aria-label="關閉提示">${icon('x', 17, 2.2)}</button>`}</div>`;
}

// ---------------- screens ----------------
function enrol() {
  const V = {
    run: ['正在登記這台手機', '請留在家裡的 Wi-Fi。'],
    ok: ['可以帶出門了', '有效到 2028 年 1 月 16 日。在家連線時會自動延長。'],
    expired: ['QR code 過期了', '在 Mac 按「重新產生」，再用相機掃一次。'],
    away: ['要在家裡登記', '這台手機現在連不到 Mac。連上家裡的 Wi-Fi 後再試。'],
    unpaired: ['先和 Mac 配對', '在 Mac 的「本機服務」產生 6 位配對碼，配對後再掃一次。'],
  }[S.st];
  const bad = !['run', 'ok'].includes(S.st);
  const badge = S.st === 'ok' ? 'check' : bad ? 'x' : '';
  const steps = ['找到 Mac', '確認是你的手機', '完成登記']
    .map((t, i) => {
      const s = i < S.step ? 'done' : i === S.step ? 'now' : 'todo';
      const mark =
        s === 'done'
          ? icon('check', 22, 2.4)
          : s === 'now'
            ? '<span class="spin"></span>'
            : '<span class="dot"></span>';
      return `<li data-s="${s}">${mark}${t}</li>`;
    })
    .join('');
  const foot = {
    run: '<button class="cta cta--text" data-act="done">取消</button>',
    ok: '<button class="cta" data-act="done">完成</button>',
    expired:
      '<button class="cta" data-act="done">好</button><button class="cta cta--text" data-act="code">改用代碼</button>',
    away: '<button class="cta" data-act="again">再試一次</button><button class="cta cta--text" data-act="done">之後再說</button>',
    unpaired:
      '<button class="cta" data-act="to-conn">去配對</button><button class="cta cta--text" data-act="done">之後再說</button>',
  }[S.st];
  return `<section class="enrol"><div class="enrol__bot" data-t="${bad ? 'bad' : ''}">${BOT}${
    badge
      ? `<span class="enrol__badge ${bad ? 'enrol__badge--bad' : ''}">${icon(badge, 20, 3)}</span>`
      : ''
  }</div><h1 tabindex="-1">${V[0]}</h1><p class="enrol__p">${V[1]}</p>${S.st === 'run' ? `<ol class="enrol__steps">${steps}</ol>` : ''}<div class="enrol__foot">${foot}</div></section>`;
}

function ring(p) {
  const c = 2 * Math.PI * 8;
  return `<svg class="ring" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke-width="3" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="var(--fill)"/><circle cx="10" cy="10" r="8" stroke="var(--accent)" stroke-linecap="round" stroke-dasharray="${c * p} ${c}"/></svg>`;
}

function tools() {
  const r = ROUTES[S.route];
  const bg = S.theme === 'dark' ? '#000' : '#f7f7f8';
  return `<div class="scroll tools">${note()}
    <button class="tile" data-act="to-work" style="text-align:left"><span>素材庫</span><em style="background:#0d9488">${icon('photo', 22)}</em></button>
    <div class="tiles"><div class="tile"><span>新建作品</span><em style="background:#f59e0b">${icon('pen', 21)}</em></div>
    <button class="tile" data-act="large" style="text-align:left"><span>匯入素材</span><em style="background:#10b981">${icon('save', 21)}</em></button></div></div>
    <div class="veil" style="--veil:${bg}"></div>
    <header class="head">${round('to-conn', r.icon, `Mac 連線：${r.label}`, `<i class="${r.tone}"></i>`)}${
      S.st === 'busy'
        ? `<button class="pill glass num" data-act="to-queue" aria-label="傳輸中，43%，打開傳輸清單">${ring(0.43)}43%</button>`
        : ''
    }${round('none', 'gear', '設定')}</header>
    <nav class="tabs" aria-label="分頁（示意）"><div><span>${icon('home', 24)}</span><span class="tabs__bot">${BOT}</span><span>${icon('doc', 24)}</span><span data-on>${icon('grid', 25)}</span></div></nav>`;
}

function conn() {
  const r = ROUTES[S.route];
  const cls = { ok: '', warn: 'tag--warn', bad: 'tag--bad' }[r.tone];
  const on = (k) => r === ROUTES[k] || (k === 'out' && S.route.startsWith('slow'));
  const route = (k, i, title, idle, act = '') =>
    row({
      i,
      tone: on(k) ? r.tone : 'mute',
      title,
      sub: on(k) ? '使用中' : idle,
      value: on(k) ? `${r.ms.toLocaleString('en')} ms` : '',
      vtone: on(k) ? r.tone : '',
      act,
    });
  const modes = [
    ['auto', '自動'],
    ['home', '家裡'],
    ['out', '外出'],
    ['tail', 'Tailscale'],
  ];
  const waiting = 2;
  return `<div class="scroll">${note()}
    ${group(
      '',
      `<div class="row hero"><span class="row__i ${r.tone}">${icon('mac', 24)}</span><span class="row__b"><b>书房的 Mac</b><span class="tag ${cls}">${r.label}${r.ms === null ? '' : ` · ${r.ms.toLocaleString('en')} ms`}</span></span>
        <button class="round" style="background:var(--fill);width:44px;height:44px;margin:-6px -6px -6px 0" data-act="recheck" aria-label="重新檢查">${icon('refresh', 18, 2.2)}</button></div>
       <div class="hr"><div class="seg" role="radiogroup" aria-label="選擇路線">${modes
         .map(
           ([v, t]) =>
             `<button role="radio" aria-checked="${S.mode === v}" data-act="mode" data-v="${v}">${t}</button>`,
         )
         .join('')}</div></div>`,
    )}
    ${group(
      '路線',
      route('home', 'wifi', '家裡 Wi-Fi', away() ? '現在不在家' : '', 'todo') +
        route(
          'out',
          'out',
          '外出連線',
          S.route === 'expired' ? '要重新登記' : S.route === 'offline' ? '連不上' : '待命',
        ) +
        route('tail', 'net', 'Tailscale', '沒有打開，已略過', 'todo'),
    )}
    ${group(
      '外出連線',
      row({
        i: 'phone',
        title: '這台手機',
        value: S.route === 'expired' ? '已失效' : '2028/1/16 到期',
        vtone: S.route === 'expired' ? 'bad' : '',
      }) +
        row({ i: 'qr', title: '用代碼登記', act: 'code' }) +
        row({ i: 'arrows', title: '傳輸', value: `${waiting} 個等回家`, act: 'to-queue' }) +
        row({ i: 'pulse', title: '連線診斷', act: 'to-diag' }),
    )}
    ${group('裝置配對', row({ i: 'qr', title: '6 位配對碼', value: '已驗證', vtone: 'ok', act: 'todo' }) + row({ i: 'mac', title: '存取權杖', act: 'todo' }))}</div>${header('Mac 連線')}`;
}

function diag() {
  const r = ROUTES[S.route];
  const slow = r.tone === 'warn';
  const last = {
    home: [11, 12, 14, 12, 12],
    out: [192, 181, 186, 204, 179],
    tail: [91, 94, 99, 94, 90],
    slow: [1840, 1795, 1912, 2030, 1660],
    slowmac: [2310, 2250, 2480, 2190, 2366],
    slownet: [960, 840, 1130, 1015, 910],
  }[S.route];
  const vpn = S.route !== 'home' && S.route !== 'slownet';
  const viaOut = S.route === 'out' || S.route.startsWith('slow');
  const line = (title, value, tone = '', sub = '') =>
    `<div class="row row--plain"><span class="row__b"><b>${title}</b>${sub ? `<span class="num">${sub}</span>` : ''}</span><span class="row__v ${tone}">${value}</span></div>`;
  return `<div class="scroll">${note()}
    ${group(
      '現在',
      line('路線', r.label, r.tone) +
        line(
          '反應時間',
          r.ms === null ? '—' : `${r.ms.toLocaleString('en')} ms`,
          r.tone,
          last ? `最近：${last.map((n) => n.toLocaleString('en')).join('  ')}` : '',
        ) +
        (viaOut ? line('平常', '150–250 ms') : ''),
    )}
    ${group(
      '可能的原因',
      line('手機的 VPN', vpn ? '開著' : '沒開') +
        line(
          '外出連線的位址',
          vpn && viaOut ? '由 VPN 代管' : '正常',
          '',
          vpn && viaOut ? 'Shadowrocket 開著時是正常的' : '',
        ) +
        line(
          'Mac 那一端',
          S.route === 'slowmac' ? '變慢' : reachable() ? '正常' : '查不到',
          S.route === 'slowmac' ? 'warn' : reachable() ? 'ok' : '',
          reachable() ? '3 分鐘前檢查' : '最後一次：今天 9:12，正常',
        ),
    )}
    <div style="display:flex;flex-direction:column;gap:10px">${
      slow && S.route !== 'slownet'
        ? '<button class="cta" data-act="steps">查看設定步驟</button>'
        : ''
    }<button class="cta cta--2" data-act="recheck">重新檢查</button><button class="cta cta--text" data-act="copy-diag">複製診斷結果</button></div>
    </div>${header('連線診斷')}`;
}

function work() {
  return `<div class="scroll work"><h1>阳台种番茄的第一个夏天</h1>
    <p>五月第一次开花，我用棉签给每朵花授粉；第一批果子在六月底转红，那天早上我在阳台站了很久。</p>
    <button class="pic" data-act="to-image" aria-label="打開圖片：${PHOTO.name}">${img(PHOTO.img)}</button>
    <p>多出来的青果拿去腌了一坛泡菜。</p>
    <button class="pic pic--video" data-act="to-video" aria-label="影片：${VIDEO.name}，${VIDEO.length}，${size(VIDEO.mb)}">${img(VIDEO.img)}<span class="pic__play">${icon('play', 26)}</span><span class="pic__m">${VIDEO.length} · ${size(VIDEO.mb)}</span></button></div>
    <div class="veil" style="--veil:var(--canvas)"></div><header class="head">${round('back', 'back', '返回')}</header>`;
}

const viewTop = (file, sub, save, saved = false) =>
  `<div class="view__top"><div><b>${file.name}</b><span class="num">${sub}</span></div><button class="pill glass" style="min-height:44px;font-size:15px;padding:0 16px" data-act="${save}">${saved ? `${icon('check', 18, 2.6)}已保存` : `${icon('save', 18)}保存`}</button>${round('back', 'x', '關閉')}</div>`;

function image() {
  const full = S.st === 'full' || !away();
  const foot =
    S.st === 'loading'
      ? `<p class="num">${size(S.got)} / ${size(PHOTO.mb)}，剩約 ${time(PHOTO.mb - S.got)}</p>${bar(S.got, PHOTO.mb)}<button class="pill glass" data-act="image-stop">取消</button>`
      : full
        ? `<p class="num">原圖 · ${size(PHOTO.mb)}</p>`
        : `<button class="pill glass num" data-act="image-full">載入原圖（${size(PHOTO.mb)}）</button><p class="num">約 ${time(PHOTO.mb)}</p>`;
  return `<section class="view">${viewTop(PHOTO, full ? '原圖' : '壓縮圖', 'image-save', S.saved)}<div class="view__img ${full ? '' : 'view__img--soft'}">${img(PHOTO.img, PHOTO.name)}</div><div class="view__foot">${foot}</div></section>`;
}

function video() {
  const cover = `<div class="view__img">${img(VIDEO.img, `${VIDEO.name}的封面`)}</div>`;
  const foot = {
    cover: `<p class="num">${size(VIDEO.mb)}，全部載完約 ${time(VIDEO.mb)}${away() ? '<br />邊載邊播可能會停頓' : ''}</p>
      <button class="pill pill--1" data-act="video-play">${icon('play', 18)}播放</button>`,
    loading: `<p class="num">先載一小段再開始… ${size(S.got)} / ${size(VIDEO.mb)}</p>${bar(S.got, VIDEO.mb)}<button class="pill glass" data-act="video-stop">取消</button>`,
    playing: `${bar(14, 72)}<p class="num">0:14 / ${VIDEO.length}</p><button class="pill glass" data-act="video-stop">${icon('pause', 18)}暫停</button>`,
  }[S.st];
  return `<section class="view">${viewTop(VIDEO, VIDEO.length, 'clip')}${cover}<div class="view__foot">${foot}</div></section>`;
}

function transferRow(t) {
  const pct = Math.floor((t.done / t.mb) * 100);
  const dir = t.up ? '上傳' : '下載';
  const at = S.tr.filter((x) => x.state === 'queued').indexOf(t) + 1;
  const lost = !reachable() && (t.state === 'run' || t.state === 'queued');
  const line = lost
    ? `連線中斷，連上後從 ${pct}% 接著傳`
    : {
        run: `${t.up ? '↑' : '↓'} ${Math.round(t.done)} / ${size(t.mb)} · 剩 ${time(t.mb - t.done)}`,
        paused: `已暫停 · ${size(t.done)} / ${size(t.mb)}`,
        queued: `${dir} · ${t.done > 0 ? `已傳 ${pct}%，` : ''}排第 ${at}`,
        wait: `${dir} · ${size(t.mb)}`,
        done: `${dir}完成 · ${size(t.mb)}`,
      }[t.state];
  const acts = {
    run: lost
      ? ''
      : `<button data-act="pause" data-id="${t.id}" aria-label="暫停 ${t.name}">${icon('pause', 18)}</button>`,
    paused: `<button data-act="resume" data-id="${t.id}" aria-label="繼續 ${t.name}">${icon('play', 18)}</button>`,
    queued: '',
    wait: `<button data-act="now" data-id="${t.id}" aria-label="現在傳 ${t.name}"><span>現在傳</span></button>`,
    done: '',
  }[t.state];
  const bars = ['run', 'paused'].includes(t.state) || (t.state === 'queued' && t.done > 0);
  return `<div class="tr">${img(t.img)}<div class="tr__b"><b>${t.name}</b>${bars ? bar(t.done, t.mb, t.state !== 'run' || lost) : ''}<span>${line}</span></div><div class="tr__a">${acts}${
    t.state === 'done'
      ? `<span class="ok" style="padding:0 12px">${icon('check', 20, 2.4)}</span>`
      : `<button data-act="cancel" data-id="${t.id}" aria-label="取消 ${t.name}">${icon('x', 17, 2.2)}</button>`
  }</div></div>`;
}

function queue() {
  const of = (...st) => S.tr.filter((t) => st.includes(t.state));
  const now = [...of('run'), ...of('queued'), ...of('paused')];
  const wait = of('wait');
  const done = of('done');
  if (S.tr.length === 0)
    return `<div class="scroll"><div class="empty">${icon('arrows', 40, 1.5)}沒有傳輸</div></div>${header('傳輸')}`;
  const total = wait.reduce((n, t) => n + t.mb, 0);
  return `<div class="scroll">
    ${now.length ? group(S.route === 'home' ? '正用家裡 Wi-Fi 傳' : reachable() ? '現在傳' : '等待連線', now.map(transferRow).join(''), '離開 App 會暫停，回來自動接著傳。') : ''}
    ${wait.length ? group(`等回家再傳 · ${size(total)}`, wait.map(transferRow).join(''), '回家後打開 App 就會繼續。') : ''}
    ${done.length ? group('完成', done.map(transferRow).join('')) : ''}</div>${header('傳輸')}
    ${S.undo ? `<div class="undo glass" role="status"><span>已取消</span><button data-act="undo">復原</button></div>` : ''}`;
}

// ---------------- sheets ----------------
const sheetHead = (title) =>
  `<div class="veil" style="height:88px"></div><header class="head"><span style="width:44px"></span><h2 class="head__t" id="sheet-t">${title}</h2>${round('close', 'x', '關閉')}</header>`;

function bigFile(f) {
  const later = f.mb > 50;
  const wait = `<button class="opt ${later ? 'opt--1' : ''}" data-act="wait">等回家再傳<span>連上家裡 Wi-Fi 並打開 App 就會開始</span></button>`;
  const now = `<button class="opt num ${later ? '' : 'opt--1'}" data-act="send">現在傳<span>約 ${time(f.mb, SPEED.out)}，期間請開著 App</span></button>`;
  return `<div class="big">${img(f.img)}<div><h2 id="sheet-t">${f.name}</h2><p class="num">影片 · ${size(f.mb)}</p></div></div><div class="sheet__acts">${later ? wait + now : now + wait}<button class="cta cta--text" data-act="close">取消</button></div>`;
}

function sheet() {
  switch (S.sheet) {
    case 'large':
      return bigFile(FILES.large);
    case 'medium':
    case 'clip':
      return bigFile(FILES[S.sheet]);
    case 'cancel': {
      const t = S.tr.find((x) => x.id === S.cancelling) ?? transfers()[0];
      return `<h2 class="ask" id="sheet-t">取消這個傳輸？</h2><p class="ask num">已傳的 ${size(t.done)} 會丟掉，原檔不受影響。</p><div class="sheet__acts"><button class="cta cta--bad" data-act="cancel-yes">取消傳輸</button><button class="cta" data-act="close">繼續傳</button></div>`;
    }
    case 'code':
      return `<div class="scroll">${group('', `<textarea class="code" id="codeIn" aria-label="登記代碼" placeholder="貼上或輸入 Mac 上的代碼" autocapitalize="characters" spellcheck="false">${S.typed}</textarea>`, '在 Mac 的「外出連線」按「掃不了？用代碼」。')}<button class="cta" data-act="code-go" ${S.typed ? '' : 'disabled'}>登記</button>${S.typed ? '' : '<button class="cta cta--2" data-act="paste" style="margin-top:-12px">貼上</button>'}</div>${sheetHead('用代碼登記')}`;
    default: {
      const mac = S.route === 'slowmac';
      const rules = RULES.map(
        (r, i) =>
          `<div class="rule"><code>${r}</code><button data-act="copy" data-i="${i}" aria-label="複製第 ${i + 1} 條規則">複製</button></div>`,
      ).join('');
      const list = mac
        ? [
            '在 Mac 打開 Shadowrocket，進使用中設定檔的「规则」',
            `加入這兩條${rules}`,
            '把兩條移到最上面',
            '關閉再打開一次 Shadowrocket',
          ]
        : [
            '打開 Shadowrocket，確認首頁「全局路由」是「配置」',
            '進「配置」，點使用中設定檔右邊的 ⓘ，再進「规则」',
            `點右上角 ＋，加入這兩條${rules}`,
            '把兩條移到最上面',
            '關閉再打開一次 Shadowrocket',
          ];
      return `<div class="scroll"><section><div class="card"><ol class="steps">${list.map((t, i) => `<li><i>${i + 1}</i><div>${t}</div></li>`).join('')}</ol></div><p class="grp__f">設定檔如果會自動更新，更新後要再加一次。</p></section><button class="cta" data-act="recheck">設好了，重新檢查</button></div>${sheetHead(mac ? '在 Mac 設成直連' : '讓外出連線直連')}`;
    }
  }
}

// ---------------- render ----------------
const VIEW = { enrol, tools, conn, diag, work, image, video, queue };
let sheetShown = null;
let opener = null;

function keyOf(el) {
  const d = el?.dataset;
  if (!d?.act) return null;
  return `[data-act="${d.act}"]${d.id ? `[data-id="${d.id}"]` : ''}${d.v ? `[data-v="${d.v}"]` : ''}`;
}

function render() {
  document.documentElement.dataset.theme = S.theme;
  document.body.classList.toggle('clean', CLEAN);
  const focus = keyOf(document.activeElement);
  const at = $('.scroll', $('#screen'))?.scrollTop ?? 0;
  const key = `${S.s}/${S.route}`;
  const same = $('#screen').dataset.key === key;
  $('#screen').dataset.key = key;
  $('#screen').innerHTML = VIEW[S.s]();
  if (same && at) $('.scroll', $('#screen')).scrollTop = at;
  $('#phone').toggleAttribute('data-dark-top', S.s === 'image' || S.s === 'video');
  $('#signal').innerHTML =
    `${S.route === 'home' ? icon('wifi', 19, 2.4) : '5G'}<svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.500" fill="none" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="17" height="9" rx="2" fill="currentColor"/><path d="M25 4.500v4c1.200-.5 1.200-3.500 0-4z" fill="currentColor" opacity=".5"/></svg>`;

  const layer = $('#layer');
  $('#screen').toggleAttribute('inert', S.sheet !== null);
  if (S.sheet === null) {
    layer.innerHTML = '';
    if (sheetShown !== null) (opener && $(`#screen ${opener}`))?.focus({ preventScroll: true });
    else if (focus) $(`#screen ${focus}`)?.focus({ preventScroll: true });
  } else if (sheetShown === S.sheet) {
    $('.sheet', layer).innerHTML = sheet();
    if (focus) $(`#layer ${focus}`)?.focus({ preventScroll: true });
  } else {
    const page = S.sheet === 'code' || S.sheet === 'steps';
    layer.innerHTML = `<div class="scrim" data-act="close"></div><div class="sheet ${page ? 'sheet--page' : ''}" role="dialog" aria-modal="true" aria-labelledby="sheet-t" tabindex="-1">${sheet()}</div>`;
    $('.sheet', layer).focus({ preventScroll: true });
  }
  sheetShown = S.sheet;
  controls();
}

function controls() {
  const part = (title, key, map, now) =>
    `<h2>${title}</h2><div class="ctl__g">${Object.entries(map)
      .map(
        ([v, t]) =>
          `<button data-c="${key}" data-v="${v}" aria-pressed="${now === v}">${t}</button>`,
      )
      .join('')}</div>`;
  const names = {
    enrol: '掃碼登記',
    tools: '工具頁',
    conn: '連線狀態',
    diag: '診斷',
    work: '作品',
    image: '看圖片',
    video: '看影片',
    queue: '傳輸',
  };
  $('#ctl').innerHTML =
    part('畫面', 's', names, S.s) +
    part('狀態', 'st', SCREENS[S.s], S.st) +
    part('彈出', 'sheet', SHEETS, S.sheet) +
    part(
      '路線',
      'route',
      {
        home: '家裡',
        out: '外出',
        tail: 'Tailscale',
        slow: '慢：手機走代理',
        slowmac: '慢：Mac 走代理',
        slownet: '慢：網路',
        offline: '連不上',
        expired: '登記失效',
      },
      S.route,
    ) +
    part('外觀', 'theme', { light: '亮色', dark: '暗色' }, S.theme);
}

const say = (t) => {
  $('#live').textContent = t;
};
function go(s, st) {
  S.back.push([S.s, S.st]);
  S.sheet = null;
  enter(s, st);
}
function start(id) {
  // one at a time: what was running waits its turn
  S.tr.forEach((t) => {
    if (t.state === 'run') t.state = 'queued';
  });
  const t = S.tr.find((x) => x.id === id);
  if (t) t.state = 'run';
}
function nextUp() {
  if (S.tr.some((t) => t.state === 'run')) return;
  const t = S.tr.find((x) => x.state === 'queued');
  if (t) t.state = 'run';
}
async function copy(text, el) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // file:// pages may not reach the clipboard; the prototype shows the result anyway
  }
  const was = el.textContent;
  el.textContent = '已複製';
  say('已複製');
  setTimeout(() => {
    if (el.isConnected) el.textContent = was;
  }, 1600);
}

/** Add the chosen file to the list, waiting for home or now. */
function addFile(now) {
  const f = FILES[S.sheet];
  go('queue', 'run');
  const item = {
    id: 'new',
    name: `${f.name}（新）.mov`,
    img: f.img,
    up: !f.down,
    mb: f.mb,
    done: 0,
  };
  S.tr.splice(now ? 0 : 2, 0, { ...item, state: 'wait' });
  if (now) start('new');
}

const ACT = {
  back() {
    const [s, st] = S.back.pop() ?? (S.s === 'image' || S.s === 'video' ? ['work'] : ['tools']);
    enter(s, st);
  },
  done: () => enter('tools', 'idle'),
  again() {
    S.route = 'home';
    enter('enrol', 'run');
  },
  'to-conn': () => go('conn'),
  'to-diag': () => go('diag'),
  'to-queue': () => go('queue', 'run'),
  'to-work': () => go('work'),
  'to-image': () => go('image', 'small'),
  'to-video': () => go('video', 'cover'),
  close() {
    S.sheet = null;
  },
  steps() {
    S.sheet = 'steps';
  },
  code() {
    S.sheet = 'code';
    S.typed = '';
  },
  large() {
    S.sheet = 'large';
  },
  clip() {
    // at home there is nothing to choose
    if (away()) S.sheet = 'clip';
    else say('已保存到相簿');
  },
  'image-save'() {
    // under 10 MB: no question; the original is fetched, then saved
    S.saving = true;
    if (S.st === 'full' || !away()) S.saved = true;
    else if (S.st === 'small') ACT['image-full']();
  },
  todo() {
    $('#ctlNote').textContent = '這一列沿用 App 現有的畫面，原型沒有重畫。';
  },
  paste() {
    S.typed = CODE;
  },
  'code-go'() {
    S.sheet = null;
    S.route = 'home';
    enter('enrol', 'run');
  },
  wait: () => addFile(false),
  send: () => addFile(true),
  'note-x'() {
    S.noteGone = true;
  },
  recheck() {
    S.sheet = null;
    if (S.route.startsWith('slow') || S.route === 'offline') S.route = 'out';
    say(`${ROUTES[S.route].label}，反應 ${ROUTES[S.route].ms} 毫秒`);
  },
  mode(el) {
    S.mode = el.dataset.v;
    if (S.mode !== 'auto') S.route = S.mode;
  },
  'image-full'() {
    S.st = 'loading';
    S.got = 0;
  },
  'image-stop'() {
    S.saving = false;
    S.st = 'small';
  },
  'video-play'() {
    S.st = 'loading';
    S.got = 0;
  },
  'video-stop'() {
    S.st = 'cover';
  },
  pause(el) {
    S.tr.find((t) => t.id === el.dataset.id).state = 'paused';
    nextUp();
  },
  resume: (el) => start(el.dataset.id),
  now: (el) => start(el.dataset.id),
  cancel(el) {
    const i = S.tr.findIndex((t) => t.id === el.dataset.id);
    if (S.tr[i].done > 0) {
      S.cancelling = el.dataset.id;
      S.sheet = 'cancel';
      return;
    }
    // nothing sent yet: gone at once, with a way back
    S.undo = { i, t: S.tr[i] };
    S.tr.splice(i, 1);
  },
  undo() {
    S.tr.splice(S.undo.i, 0, S.undo.t);
    S.undo = null;
  },
  'cancel-yes'() {
    S.tr = S.tr.filter((t) => t.id !== S.cancelling);
    S.sheet = null;
    nextUp();
  },
  none() {},
};

document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-c]');
  if (c) {
    const { c: key, v } = c.dataset;
    if (key === 's') {
      S.sheet = null;
      S.back = [];
      enter(v);
    } else if (key === 'st') enter(S.s, v);
    else if (key === 'sheet') {
      S.sheet = S.sheet === v ? null : v;
      if (v === 'cancel' && S.s !== 'queue') enter('queue', 'run');
    } else S[key] = v;
    if (key === 'route') S.noteGone = false;
    render();
    $(`[data-c="${key}"][data-v="${v}"]`)?.focus({ preventScroll: true });
    return;
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act } = el.dataset;
  if (act === 'copy') return void copy(RULES[Number(el.dataset.i)], el);
  if (act === 'copy-diag') return void copy(`外出連線診斷：${ROUTES[S.route].label}`, el);
  if (S.sheet === null) opener = keyOf(el);
  ACT[act](el);
  render();
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'codeIn') return;
  S.typed = e.target.value;
  $('[data-act="code-go"]').disabled = S.typed.trim() === '';
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.sheet !== null && !e.isComposing) {
    S.sheet = null;
    render();
  }
});

// time passes (faster than it would), unless ?clean=1 holds it for screenshots
if (!CLEAN)
  setInterval(() => {
    let changed = false;
    if (S.s === 'enrol' && S.st === 'run') {
      S.step += 1;
      if (S.step > 2) {
        S.st = 'ok';
        say('登記完成');
      }
      changed = true;
    }
    if (S.s === 'image' && S.st === 'loading') {
      S.got += 0.6;
      if (S.got >= PHOTO.mb) {
        S.st = 'full';
        S.saved = S.saving;
        say(S.saved ? '已保存到相簿' : '已載入原圖');
      }
      changed = true;
    }
    if (S.s === 'video' && S.st === 'loading') {
      S.got += 1;
      if (S.got >= 4) S.st = 'playing';
      changed = true;
    }
    if (S.s === 'queue' && S.sheet === null && reachable()) {
      const t = S.tr.find((x) => x.state === 'run');
      if (t) {
        t.done = Math.min(t.mb, t.done + (S.route === 'home' ? 40 : 1));
        if (t.done >= t.mb) {
          t.state = 'done';
          nextUp();
        }
        changed = true;
      }
    }
    if (changed) render();
  }, 900);

render();
