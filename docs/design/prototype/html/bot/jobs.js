// QC-286: work the Bot does on a schedule: how one is said, what it costs and how it is changed. The conversation and
// the settings pages draw the same thing from here. "Now" is Thursday 2026-12-17 20:06, or the Monday after it.
window.BOT_JOBS = (function () {
  const { Q, LANG, t, L, AND } = window.BX;
  const DUE = /^(due|missed)/.test(Q.get('show') ?? '');
  const NOW = DUE ? Date.UTC(2026, 11, 21, 9, 0) : Date.UTC(2026, 11, 17, 20, 6);
  // made-up ceilings for this one piece of work; the app works them out from its price table
  const MODELS = {
    'gemini-3.8-flash': { name: 'gemini-3.8-flash', max: 0.01 },
    'claude-opus-5-5': { name: 'claude-opus-5-5', max: 0.05 },
    local: { name: L('本地模型', '本地模型', 'Local model'), max: 0 },
  };
  const SHORT = L(
    ['日', '一', '二', '三', '四', '五', '六'],
    ['日', '一', '二', '三', '四', '五', '六'],
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  );
  const LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const ORDER = [1, 2, 3, 4, 5, 6, 0];
  const when = ({ days, time }) => {
    const list = ORDER.filter((x) => days.includes(x));
    const each = L('每週', '每周', 'Every ');
    if (list.length === 7) return `${L('每天', '每天', 'Every day')} ${time}`;
    if (list.length === 1 && LANG === 'en') return `${each}${LONG[list[0]]} ${time}`;
    return `${each}${list.map((x) => SHORT[x]).join(AND)} ${time}`;
  };
  function next({ days, time }) {
    const [h, m] = time.split(':').map(Number);
    for (let i = 0; i < 8; i += 1) {
      const d = new Date(NOW + i * 86400000);
      d.setUTCHours(h, m, 0, 0);
      if (d.getTime() > NOW && days.includes(d.getUTCDay()))
        return window.BX.day(`${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`);
    }
    return '';
  }
  const cost = ({ model }) =>
    MODELS[model].max ? t('perRun', { x: MODELS[model].max.toFixed(2) }) : t('free');
  const sent = ({ model }) =>
    MODELS[model].max
      ? L(
          '上週作品的標題、項目和發布時間，不含正文和圖片',
          '上周作品的标题、项目和发布时间，不含正文和图片',
          'Titles, projects and publish times from last week. No text or images',
        )
      : L('不送出，在 Mac 上處理', '不送出，在 Mac 上处理', 'Nothing. It stays on your Mac');
  const rows = (job, was) =>
    [
      [
        'when',
        `${was && when(was) !== when(job) ? `<del>${when(was)}</del> ` : ''}${when(job)}<br>${t('next', { x: next(job) })}`,
      ],
      ['sent', sent(job)],
      ['model', MODELS[job.model].name],
      ['cost', cost(job)],
    ]
      .map(([k, v]) => `<div><dt>${t(k)}</dt><dd>${v}</dd></div>`)
      .join('');
  /** The same card grows into its own form; the cost follows the model while it is being chosen. */
  const form = (job) =>
    `<div class="bx-form"><div class="bx-days" role="group" aria-label="${t('when')}">${ORDER.map(
      (x) =>
        `<button type="button" data-act="job-day" data-v="${x}" aria-pressed="${job.days.includes(x)}">${SHORT[x]}</button>`,
    ).join(
      '',
    )}</div><label><span>${t('when')}</span><input type="time" data-job="time" value="${job.time}" required /></label><label><span>${t('model')}</span><select data-job="model">${Object.entries(
      MODELS,
    )
      .map(
        ([k, m]) => `<option value="${k}" ${k === job.model ? 'selected' : ''}>${m.name}</option>`,
      )
      .join(
        '',
      )}</select></label><dl><div><dt>${t('sent')}</dt><dd>${sent(job)}</dd></div><div><dt>${t(
      'cost',
    )}</dt><dd>${cost(job)}</dd></div></dl></div>`;
  /** One change in the form; a schedule always keeps at least one day and a time. */
  function change(job, key, value) {
    if (key === 'day') {
      const days = job.days.includes(value)
        ? job.days.filter((x) => x !== value)
        : [...job.days, value];
      return days.length ? { ...job, days } : job;
    }
    return value ? { ...job, [key]: value } : job;
  }
  return { DUE, MODELS, when, next, cost, rows, form, change };
})();
