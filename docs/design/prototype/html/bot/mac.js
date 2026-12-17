// QC-286 on the Mac: the app's own Bot dialog and settings page (snapshots of their DOM) with the new parts inside.
const { Q, LANG, t } = window.BX;
const { start, icon } = window.BOT;
const $ = (s) => document.querySelector(s);
const note = () => window.QCP.toast('原型沒有畫這一步');
const go = (show) => {
  Q.set('show', show);
  location.search = Q.toString();
};
const SETTINGS = (Q.get('show') ?? '').startsWith('set') && Q.get('show') !== 'settled';
const snap = window.QC_SNAP[SETTINGS ? 'mem-settings' : 'mem-botsources'];
window.QCP.htmlAttrs(snap);
window.QCP.applyTheme();
document.documentElement.lang = LANG;
$('#root').innerHTML = snap.root;
$('#portals').innerHTML = snap.portals;
document.querySelectorAll('[popover][data-open]').forEach((p) => p.showPopover());

function settings() {
  const memory = $('#set-memory').closest('.set-tabset');
  memory.querySelectorAll('.scrim').forEach((x) => x.remove());
  const [first, second] = memory.querySelectorAll('[role="tab"]');
  const third = second.cloneNode(true);
  third.removeAttribute('id');
  third.textContent = t('setTitle');
  third.setAttribute('aria-selected', 'true');
  third.tabIndex = 0;
  first.setAttribute('aria-selected', 'false');
  first.tabIndex = -1;
  second.after(third);
  const panel = memory.querySelector('[role="tabpanel"]');
  panel.className = 'set-panel bot-set';
  panel.setAttribute('aria-label', t('setTitle'));
  panel.removeAttribute('aria-labelledby');
  window.BOT_SET.mount(panel, {
    group: (title, rows, foot = '') =>
      `<section class="set-g">${title ? `<h2 class="set-g__t">${title}</h2>` : ''}${foot ? `<p class="bot-set__f">${foot}</p>` : ''}<div class="set-list">${rows}</div></section>`,
    toggle: ({ name, hint, on, off, act, v, fail }) =>
      `<label class="set-row set-row--top ${off ? 'set-row--dim' : ''}"><span class="set-row__k"><b>${name}</b><span class="set-row__wrap">${hint}</span>${fail ? `<span class="bot-set__x" role="alert">${fail}</span>` : ''}</span><input class="sw" type="checkbox" role="switch" data-act="${act}" ${v === undefined ? '' : `data-v="${v}"`} ${on ? 'checked' : ''} ${off ? 'disabled' : ''} /></label>`,
    job: ({ name, text, acts }) =>
      `<div class="set-row set-row--top"><div class="set-row__k"><b>${name}</b><span class="set-row__wrap num">${text}</span></div><div class="set-row__acts">${acts.map(({ k, label, tone }) => `<button type="button" class="btn btn--small ${tone ? 'btn--danger' : ''}" data-set-act="${k}">${label}</button>`).join('')}</div></div>`,
    form: (name, html) =>
      `<div class="set-row set-row--block bx bx-ask bot-set__form num"><b>${name}</b>${html}</div>`,
    gone: (text, undo) =>
      `<div class="set-row" role="status"><span class="set-row__k">${text}</span><button type="button" class="btn btn--small" data-set-act="back">${undo}</button></div>`,
    empty: (title, hint) =>
      `<div class="set-row set-row--top"><div class="set-row__k"><b>${title}</b><span class="set-row__wrap">${hint}</span></div></div>`,
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('#root button') && !e.target.closest('.bot-set')) note();
  });
}

function chat() {
  // the engine's name is not something the conversation needs
  $('.creator-bot .dialog__head .muted').remove();
  const thread = $('.bot-thread');
  thread.replaceChildren();
  const input = $('.bot-input');
  const button = $('.bot-compose .dialog__primary');
  const send = (state) => {
    if (button.dataset.state === state) return;
    button.dataset.state = state;
    button.disabled = state === 'idle';
    button.toggleAttribute('data-disabled', state === 'idle');
    button.innerHTML = state === 'stop' ? t('stop') : `${t('send')}${icon('send', 14)}`;
  };
  const bot = start({
    thread,
    input,
    send,
    inline: true,
    note,
    openSettings: () => go('setmuted'),
  });
  button.addEventListener('click', () => bot.submit());
  document.addEventListener('click', (e) => {
    if (e.target.closest('#root') && !e.target.closest('.bot-thread, .bot-compose, .pctl')) note();
  });
}

if (SETTINGS) settings();
else chat();
window.BOT_CONTROLS($('#ctlRows'));
$('#ctlToggle').addEventListener('click', () => {
  const body = $('#ctlBody');
  body.hidden = !body.hidden;
  $('#ctlToggle').setAttribute('aria-expanded', String(!body.hidden));
});
