// QC-286 on iPhone: the Bot page around the conversation in bot.js, and the sheet a card opens.
const { Q, LANG, L, t } = window.BX;
const { start, icon, FACE } = window.BOT;
const $ = (s) => document.querySelector(s);
document.documentElement.dataset.theme = Q.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.lang = LANG;
document.body.classList.toggle('clean', Q.get('clean') === '1');
// two of the app's SF Symbols that the icon set does not have
const line = (d) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const OWN = {
  laptop: line('M5 16V7a1.5 1.5 0 0 1 1.5-1.5h11A1.5 1.5 0 0 1 19 7v9M3 18.5h18'),
  home: line('M4 11l8-6.5 8 6.5v8.5h-5.5v-5.5h-5v5.5H4z'),
};
document
  .querySelectorAll('[data-icon]')
  .forEach((b) => (b.innerHTML = OWN[b.dataset.icon] ?? icon(b.dataset.icon, 20)));
$('#face').innerHTML = FACE;
$('#input').placeholder = t('say');
if (window.BOT_JOBS.DUE) $('.statusbar span').textContent = '09:00';

let FROM = null;
let LIST = null;
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
function close() {
  $('#sheet').replaceChildren();
  $('#page').inert = false;
  LIST = null;
  FROM?.focus({ preventScroll: true });
}
function open(title, body, back = false) {
  const was = $('.bp-sheet');
  if (!was) FROM = document.activeElement;
  $('#sheet').innerHTML =
    `<div class="bp-scrim" data-close></div><section class="bp-sheet bx-sheet ${was ? 'is-in' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1"><header>${back ? `<button data-back aria-label="${t('back')}">${icon('chevronLeft', 20)}</button>` : '<span></span>'}<b>${esc(title)}</b><button data-close>${t('done')}</button></header><div class="bp-sheet__b">${body}</div></section>`;
  if (was) $('.bp-scrim').style.animation = 'none';
  $('#page').inert = true;
  $('.bp-sheet').focus({ preventScroll: true });
}
const sheet = {
  html(title, body) {
    open(title, body);
  },
  list(title, rows) {
    LIST = [title, `<ul>${rows}</ul>`];
    open(...LIST);
  },
  work(w, panel) {
    open(w.title, panel, !!LIST);
  },
};
$('#sheet').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) close();
  else if (e.target.closest('[data-back]')) open(...LIST);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('.bp-sheet')) close();
});

const send = (state) => {
  const b = $('#send');
  if (b.dataset.state === state) return;
  b.dataset.state = state;
  b.setAttribute('aria-label', state === 'stop' ? t('stop') : t('send'));
  b.innerHTML = `<span>${state === 'stop' ? '<i></i>' : icon('send', 18)}</span>`;
};
let NOTE = 0;
/** The prototype's own voice, not the app's. */
function note() {
  document.querySelector('.bp-note')?.remove();
  document
    .querySelector('.phone')
    .insertAdjacentHTML('beforeend', '<p class="bp-note" role="status">原型沒有畫這一步</p>');
  clearTimeout(NOTE);
  NOTE = setTimeout(() => $('.bp-note')?.remove(), 1800);
}
// ---------------- 设置: the page's own groups, and the sheet the new row opens ----------------
const group = (title, rows, foot = '') =>
  `<section>${title ? `<h2 class="grp__t">${title}</h2>` : ''}<div class="card">${rows}</div>${foot ? `<p class="grp__f">${foot}</p>` : ''}</section>`;
const ROWS = {
  group,
  toggle: ({ name, hint, on, off, act, v, fail }) =>
    `<label class="row row--plain ${off ? 'is-dim' : ''}"><span class="row__b"><b>${name}</b><span>${hint}</span>${fail ? `<span class="bad" role="alert">${fail}</span>` : ''}</span><input class="bp-sw" type="checkbox" role="switch" data-act="${act}" ${v === undefined ? '' : `data-v="${v}"`} ${on ? 'checked' : ''} ${off ? 'disabled' : ''} /></label>`,
  job: ({ name, text, acts }) =>
    `<div class="row row--plain"><span class="row__b"><b>${name}</b><span class="num">${text}</span><span class="bp-acts">${acts.map(({ k, label, tone }) => `<button type="button" class="${tone}" data-set-act="${k}">${label}</button>`).join('')}</span></span></div>`,
  form: (name, html) => `<div class="bx bx-ask bp-form num"><b>${name}</b>${html}</div>`,
  gone: (text, undo) =>
    `<div class="row row--plain" role="status"><span class="row__b">${text}</span><button type="button" class="bp-undo" data-set-act="back">${undo}</button></div>`,
  empty: (title, hint) =>
    `<div class="row row--plain"><span class="row__b"><b>${title}</b><span>${hint}</span></span></div>`,
};
function openSettings() {
  const row = (name, label, value, act = '') =>
    `<button type="button" class="row" ${act || 'data-no'}><span class="row__i">${OWN[name] ?? icon(name, 20)}</span><span class="row__b"><b>${label}</b></span><span class="row__v">${value}</span>${icon('chevronRight', 15)}</button>`;
  $('#page').innerHTML =
    `<div class="bp-set"><h1>${t('settings')}</h1>${group(L('Mac 連線與配對', 'Mac 连接与配对', 'Mac Connection & Pairing'), row('laptop', L('Mac 連線', 'Mac 连接', 'Mac Connection'), L('已連線', '已连接', 'Connected')))}${group(L('外觀與語言', '外观与语言', 'Appearance & Language'), row('appearance', L('外觀主題', '外观主题', 'Theme'), L('跟隨系統', '跟随系统', 'System')) + row('language', L('介面語言', '界面语言', 'Language'), L('繁體中文', '简体中文', 'English')))}${group(L('AI 與創作偏好', 'AI 与创作偏好', 'AI & Writing Preferences'), row('follow', L('記憶', '记忆', 'Memory'), '') + row('clock', t('setTitle'), t(window.BOT_SET.on() ? 'on' : 'offWord'), 'data-brief') + row('spark', L('預設對話模型', '默认对话模型', 'Default Chat Model'), 'gemini-3.8-flash') + row('language', L('AI 輸出語言', 'AI 输出语言', 'AI Output Language'), '简体中文'))}</div><div class="head"><button class="round glass" data-back-chat aria-label="${t('back')}">${icon('chevronLeft', 20)}</button></div>`;
}
/** The whole screen but for a strip at the top, as the memory sheet beside it. */
function briefSheet() {
  open(t('setTitle'), '<div class="bp-groups"></div>');
  $('.bp-sheet').classList.add('is-tall');
  window.BOT_SET.mount($('.bp-groups'), ROWS);
}
const SETTINGS = (Q.get('show') ?? '').startsWith('set') && Q.get('show') !== 'settled';
$('#page').addEventListener('click', (e) => {
  if (e.target.closest('[data-brief]')) briefSheet();
  else if (e.target.closest('[data-no]')) note();
  else if (e.target.closest('[data-back-chat]')) {
    Q.set('show', 'home');
    location.search = Q.toString();
  }
});
const bot = start({
  thread: $('#thread'),
  input: $('#input'),
  send,
  inline: false,
  sheet,
  note,
  openSettings,
});
const form = $('#compose');
form.addEventListener('submit', (e) => {
  e.preventDefault();
  bot.submit();
});
if (SETTINGS) {
  openSettings();
  if (Q.get('show') !== 'setpage') briefSheet();
}
window.BOT_CONTROLS($('#ctl'));
