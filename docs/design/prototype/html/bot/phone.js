// QC-286 on iPhone: the Bot page around the conversation in bot.js, and the sheet a card opens.
const { Q, LANG, t } = window.BX;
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
    `<div class="bp-scrim" data-close></div><section class="bp-sheet bx-sheet ${was ? 'is-in' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1"><header>${back ? `<button data-back aria-label="返回">${icon('chevronLeft', 20)}</button>` : '<span></span>'}<b>${esc(title)}</b><button data-close>${t('done')}</button></header><div class="bp-sheet__b">${body}</div></section>`;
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
  b.setAttribute('aria-label', state === 'stop' ? t('stop') : '发送');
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
const bot = start({ thread: $('#thread'), input: $('#input'), send, inline: false, sheet, note });
$('#compose').addEventListener('submit', (e) => {
  e.preventDefault();
  bot.submit();
});
window.BOT_CONTROLS($('#ctl'));
