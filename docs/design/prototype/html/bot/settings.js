// QC-286: the daily brief and the schedules in 设置. One state and one set of actions; each page brings the row it
// already has (the Mac's set-row, the iPhone's inset group).
window.BOT_SET = (function () {
  const { Q, t, L, ASK } = window.BX;
  const J = window.BOT_JOBS;
  const show = Q.get('show') ?? '';
  const S = {
    on: show !== 'setoff',
    fail: false,
    kinds: [
      {
        name: L('可以發布', '可以发布', 'Ready to publish'),
        hint: L(
          '資料都齊了，還沒標為已發布的作品',
          '资料都齐了，还没标为已发布的作品',
          'Works with everything filled in, not marked published',
        ),
        stopped: show === 'setmuted' ? t('setInChat') : '',
      },
      {
        name: L('還缺資料', '还缺资料', 'Missing details'),
        hint: L(
          '待發布，但還缺標題、描述或封面',
          '待发布，但还缺标题、描述或封面',
          'Ready, but without a title, description or cover',
        ),
        stopped: '',
      },
      {
        name: L('很久沒更新的項目', '很久没更新的项目', 'Quiet projects'),
        hint: L('30 天沒動過', '30 天没动过', 'Nothing changed for 30 days'),
        stopped: '',
      },
    ],
    jobs:
      show === 'setempty' ? [] : [{ ...ASK.sched.card.job, paused: show === 'setpaused', id: 0 }],
    gone: null,
    draft: null,
  };
  const kindText = (k) => (k.stopped ? t('setStopped', { x: k.stopped }) : k.hint);
  const jobText = (j) =>
    j.paused
      ? `${t('jobOff')} · ${J.when(j)}`
      : `${J.when(j)} · ${t('next', { x: J.next(j) })}<br>${J.MODELS[j.model].name} · ${J.cost(j)}`;
  /** Draws into `box` with the page's own rows and keeps it current. */
  function mount(box, row) {
    const act = (k, label, tone = '') => ({ k, label, tone });
    const draw = () => {
      const kinds = S.kinds
        .map((k, n) =>
          row.toggle({
            name: k.name,
            hint: kindText(k),
            on: !k.stopped,
            off: !S.on,
            act: 'kind',
            v: n,
          }),
        )
        .join('');
      const jobs = S.jobs
        .map((j) =>
          S.draft
            ? row.form(
                j.name,
                `${J.form(S.draft)}<div class="bx-foot"><button type="button" class="bx-btn bx-btn--main" data-set-act="save">${t('apply')}</button><button type="button" class="bx-btn" data-set-act="cancel">${t('cancel')}</button></div>`,
              )
            : row.job({
                name: j.name,
                text: jobText(j),
                acts: [
                  act('edit', t('edit')),
                  act('pause', t(j.paused ? 'goOn' : 'pause')),
                  act('remove', t('remove'), 'bad'),
                ],
              }),
        )
        .join('');
      const gone = S.gone ? row.gone(t('removed', { x: S.gone.name }), t('undo')) : '';
      const none = S.jobs.length || S.gone ? '' : row.empty(t('setNone'), t('setNoneHint'));
      box.innerHTML = [
        row.group(
          '',
          row.toggle({
            name: t('setBrief'),
            hint: t('setBriefHint'),
            on: S.on,
            act: 'brief',
            fail: S.fail ? t('setFail') : '',
          }),
        ),
        row.group(t('setKinds'), kinds, S.on ? '' : t('setKindsOff')),
        row.group(t('setJobs'), jobs + gone + none),
      ].join('');
    };
    const run = {
      save: () => {
        S.jobs = S.jobs.map((j) => ({ ...j, ...S.draft }));
        S.draft = null;
      },
      cancel: () => (S.draft = null),
      edit: () => (S.draft = S.jobs[0]),
      pause: () => (S.jobs = S.jobs.map((j) => ({ ...j, paused: !j.paused }))),
      remove: () => {
        [S.gone] = S.jobs;
        S.jobs = [];
      },
      back: () => {
        S.jobs = [S.gone];
        S.gone = null;
      },
    };
    const again = (sel) => {
      draw();
      box.querySelector(sel)?.focus({ preventScroll: true });
    };
    box.addEventListener('click', (e) => {
      const day = e.target.closest('[data-act="job-day"]');
      if (day) {
        S.draft = J.change(S.draft, 'day', Number(day.dataset.v));
        return again(`[data-act="job-day"][data-v="${day.dataset.v}"]`);
      }
      const b = e.target.closest('[data-set-act]');
      if (!b) return undefined;
      const k = b.dataset.setAct;
      run[k]();
      return again(
        {
          edit: '[data-act="job-day"]',
          remove: '[data-set-act="back"]',
          pause: '[data-set-act="pause"]',
        }[k] ?? '[data-set-act="edit"]',
      );
    });
    box.addEventListener('change', (e) => {
      const { act: k, v, job } = e.target.dataset;
      if (job) {
        S.draft = J.change(S.draft, job, e.target.value);
        return again(`[data-job="${job}"]`);
      }
      // what could not be saved goes back to what it was, and says so there
      S.fail = k === 'brief' && show === 'setfail' && !S.fail;
      if (k === 'brief' && !S.fail) S.on = e.target.checked;
      if (k === 'kind') S.kinds[v].stopped = e.target.checked ? '' : t('setHere');
      return again(`[data-act="${k}"]${v === undefined ? '' : `[data-v="${v}"]`}`);
    });
    draw();
    if (show === 'setedit') {
      run.edit();
      draw();
    }
    if (show === 'setfail') {
      S.fail = true;
      draw();
      S.fail = false;
    }
  }
  return { mount, on: () => S.on };
})();
