// QC-286: the states a reader can jump to; the same list beside the phone, on the Mac page and in index.html.
window.BOT_STATES = [
  [
    '主流程',
    [
      ['play', '问今天发了几个'],
      ['today', '回答：2 件'],
      ['detail', '看平台资料'],
      ['fail', '失败，再重试'],
    ],
  ],
  [
    '等待',
    [
      ['wait', '等待'],
      ['wait8', '8 秒后'],
      ['wait20', '20 秒后'],
      ['slow', '真的等 24 秒'],
      ['stopped', '停止后'],
      ['say', '说到一半'],
      ['cut', '说到一半停止'],
      ['join', '等待时补一句'],
    ],
  ],
  [
    '失敗',
    [
      ['failed', '失败'],
      ['stale', '作品改过：点重试'],
      ['stale2', '要先确认'],
      ['tech', '技术细节'],
    ],
  ],
  [
    '几件事一起',
    [
      ['dowork', '从头做一次'],
      ['work', '做完了'],
      ['look', '看改动'],
      ['undone', '撤销一件'],
      ['partial', '一件没成'],
      ['cutwork', '做到一半停止'],
      ['edit', '改稿'],
      ['later', '又改过：点撤销'],
      ['later2', '不能直接撤销'],
    ],
  ],
  [
    'Bot 先说',
    [
      ['home', '空的对话'],
      ['newhome', '还没有作品'],
      ['brief', '每日简报'],
      ['briefdone', '处理后'],
    ],
  ],
  [
    '定期工作',
    [
      ['sched', '要定期做吗'],
      ['schedon', '已安排'],
      ['schededit', '更改'],
      ['schedfri', '说一句就改'],
      ['schedpause', '说一句就暂停'],
      ['due', '到期后的回复'],
      ['duepaused', '在回复里暂停'],
      ['dueedit', '在回复里更改'],
      ['duefail', '没做成'],
      ['missed', 'Mac 没开'],
    ],
  ],
  [
    '設定',
    [
      ['setpage', '入口'],
      ['set', '简报与定期工作'],
      ['setmuted', '停掉一类'],
      ['setoff', '简报关闭'],
      ['setpaused', '定期暂停'],
      ['setedit', '定期更改'],
      ['setempty', '没有定期工作'],
      ['setfail', '没存上'],
    ],
  ],
  [
    '卡片',
    [
      ['one', '一件'],
      ['todo', '很多件'],
      ['all', '看全部'],
      ['week', '分组'],
      ['group', '打开一组'],
      ['oldest', '项目时间'],
      ['missing', '平台资料'],
      ['choose', '选是哪一件'],
      ['picked', '选好了'],
      ['stats', '数字'],
      ['assets', '素材'],
      ['web', '网络来源'],
      ['source', '打开来源'],
      ['noweb', '不能上网'],
      ['empty', '没有结果'],
      ['long', '长文字'],
      ['used', '参考的记忆'],
      ['menu', '长按选单'],
      ['time', '时间分隔'],
    ],
  ],
  [
    '要你點頭',
    [
      ['memory', '记住'],
      ['settled', '已记住'],
      ['remind', '提醒'],
      ['reminded', '提醒已设置'],
      ['batch', '批次'],
      ['trash', '回收站'],
      ['trashed', '已移到回收站'],
      ['draft', '传草稿箱'],
      ['image', '生成封面'],
      ['expired', '过期'],
    ],
  ],
];
/** Every choice is an address, so each state can be opened, shared and captured on its own. */
window.BOT_CONTROLS = function (box) {
  const Q = new URLSearchParams(location.search);
  const now = (k, or) => Q.get(k) ?? or;
  const seg = (key, list, or) =>
    list
      .map(
        ([v, l]) =>
          `<button data-set="${key}" data-v="${v}" aria-pressed="${now(key, or) === v}">${l}</button>`,
      )
      .join('');
  const row = (label, html) =>
    `<div class="grp"><span>${label}</span><div class="seg">${html}</div></div>`;
  box.innerHTML =
    window.BOT_STATES.map(([l, list]) => row(l, seg('show', list))).join('') +
    row(
      '動畫',
      seg(
        'wait',
        [
          ['eyes', 'Bot 自己'],
          ['glow', '一道光'],
        ],
        'eyes',
      ),
    ) +
    row(
      '外觀',
      seg(
        'theme',
        [
          ['light', '浅色'],
          ['dark', '深色'],
        ],
        'light',
      ),
    );
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-set]');
    if (!b) return;
    Q.set(b.dataset.set, b.dataset.v);
    location.search = Q.toString();
  });
};
