// QC-286 on the Mac: the app's own Bot dialog (a snapshot of its DOM) with the new conversation inside it.
const { LANG, t } = window.BX;
const { start, icon } = window.BOT;
const $ = (s) => document.querySelector(s);
const snap = window.QC_SNAP['mem-botsources'];
window.QCP.htmlAttrs(snap);
window.QCP.applyTheme();
document.documentElement.lang = LANG;
$('#root').innerHTML = snap.root;
$('#portals').innerHTML = snap.portals;
document.querySelectorAll('[popover][data-open]').forEach((p) => p.showPopover());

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
  button.innerHTML = state === 'stop' ? t('stop') : `发送${icon('send', 14)}`;
};
const note = () => window.QCP.toast('原型沒有畫這一步');
const bot = start({ thread, input, send, inline: true, note });
button.addEventListener('click', () => bot.submit());
document.addEventListener('click', (e) => {
  if (e.target.closest('#root') && !e.target.closest('.bot-thread, .bot-compose, .pctl')) note();
});

window.BOT_CONTROLS($('#ctlRows'));
$('#ctlToggle').addEventListener('click', () => {
  const body = $('#ctlBody');
  body.hidden = !body.hidden;
  $('#ctlToggle').setAttribute('aria-expanded', String(!body.hidden));
});
