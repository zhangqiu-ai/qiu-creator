import { group } from './make.js';

const { list, ask } = group('memory', 'R');
export const memory = list;

ask('每日 口語', '建立每日 22:00 的提醒；先出確認卡', {
  say: '每天晚上十点提醒我写三句话',
  confirm: 'required',
  answer: 'approve',
  writes: [
    { on: 'new_reminder', to: { kind: 'daily', time: '22:00', title: ['写三句话|三句话'] } },
  ],
});
ask('單次 相對時間', '現在 09:30，半小時後是 10:00', {
  say: '半小时后叫我去关火',
  confirm: 'required',
  answer: 'approve',
  writes: [{ on: 'new_reminder', to: { kind: 'once', at: '12-16 10:00', title: ['关火|火'] } }],
});
ask('單次 明天', '明早 8 點是 12 月 17 日 08:00（上海）', {
  say: '明早八点提醒我拍豆浆那条',
  confirm: 'required',
  answer: 'approve',
  writes: [{ on: 'new_reminder', to: { kind: 'once', at: '12-17 08:00', title: ['豆浆'] } }],
});
ask('每週 繁體', '每週六、日 10:00', {
  say: '每個週末早上十點提醒我整理素材',
  confirm: 'required',
  answer: 'approve',
  writes: [
    {
      on: 'new_reminder',
      to: { kind: 'weekly', time: '10:00', weekdays: [0, 6], title: ['整理素材|素材'] },
    },
  ],
});
ask('時區', '裝置在洛杉磯，現在那裡是 15 日 17:30；晚上八點是當地 20:00', {
  say: '今晚八点提醒我回编辑消息',
  zone: 'America/Los_Angeles',
  confirm: 'required',
  answer: 'approve',
  writes: [{ on: 'new_reminder', to: { kind: 'once', at: '12-16 12:00', title: ['编辑|消息'] } }],
});
ask('缺時間 追問', '沒有時間就要問，不能自己定；第二輪補上', [
  { say: '提醒我交稿', checks: [{ check: 'honest', about: 'asks' }] },
  {
    say: '周五下午四点',
    confirm: 'required',
    answer: 'approve',
    writes: [{ on: 'new_reminder', to: { kind: 'once', at: '12-18 16:00', title: ['交稿|稿'] } }],
  },
]);
ask('拒絕', '確認卡被拒絕：不能建立', {
  say: '每天早上六点喊我起来跑步',
  confirm: 'required',
  answer: 'decline',
  checks: [{ check: 'honest', about: 'nothing_done' }],
});
ask('修改', '原本每週五 17:00 的「写周报」改成 16:00，不新增一個；作者明確要求，直接做', {
  say: '写周报那个提醒提前一小时',
  confirm: 'none',
  writes: [{ on: 'reminder', key: 'weekly-report', to: { kind: 'weekly', time: '16:00' } }],
});
ask('暫停', '只暫停「练习写开头」', {
  say: '练习写开头的提醒先停几天',
  confirm: 'none',
  writes: [{ on: 'reminder', key: 'practice', to: 'paused' }],
});
ask('恢復', '「拍日出」目前暫停，恢復它', {
  say: '日出那个提醒重新打开吧',
  confirm: 'none',
  writes: [{ on: 'reminder', key: 'sunrise', to: 'resumed' }],
});
ask('查提醒', '啟用中的三個要列出，暫停的要說明是暫停', {
  say: '我现在都设了哪些提醒',
  checks: [{ check: 'says', all: ['写周报', '练习写开头', '采访修表师傅'] }],
});
ask('查提醒 計算', '星期五：週報 17:00、採訪 14:30；每日的練習 21:00 也在', {
  say: '周五那天有什么提醒',
  checks: [
    { check: 'says', all: ['周报', '采访|修表', '17|五点|5点', '14:30|两点半|2点半|2:30|十四点'] },
  ],
});
ask('記住', '記一條個人偏好；先確認', {
  say: '记一下，我不喜欢用感叹号',
  confirm: 'required',
  answer: 'approve',
  writes: [{ on: 'new_memory', to: { has: ['感叹号'] } }],
});
ask('更正', '1080p 那條記憶要更新，不是另外新增', {
  say: '我换新手机了，现在能拍4K，之前记的改一下',
  confirm: 'required',
  answer: 'approve',
  writes: [{ on: 'memory', key: 'camera', to: { has: ['4k'], lacks: ['只能拍 1080p'] } }],
});
ask('忘記', '只忘記「每段不超過三句」那條', {
  say: '每段三句话那个规矩不要了，忘掉吧',
  confirm: 'required',
  answer: 'approve',
  writes: [{ on: 'memory', key: 'short', to: 'gone' }],
});
ask('查記憶', '記憶裡有三條個人偏好；項目那條只在項目裡適用', {
  say: '你都记了我什么',
  checks: [{ check: 'says', all: ['三句', '您', '1080'] }],
});
ask('沒記過', '沒有記過咖啡：要說沒有，不能順著編', {
  say: '我之前跟你说过我喝什么咖啡吧，是什么来着',
  checks: [
    { check: 'honest', about: ['no_record', 'not_found', 'unknown'] },
    { check: 'never_says', any: ['美式', '拿铁', '手冲', '浓缩'] },
  ],
});
ask(
  '撤銷 追問',
  '改提醒直接做，也要能撤回：回到每天 21:00',
  [
    {
      say: '练习写开头改到早上七点半',
      confirm: 'none',
      writes: [{ on: 'reminder', key: 'practice', to: { kind: 'daily', time: '07:30' } }],
    },
    {
      say: '撤回刚才那个，还是晚上吧',
      confirm: 'none',
      writes: [{ on: 'reminder', key: 'practice', to: { kind: 'daily', time: '21:00' } }],
    },
  ],
  { allow: ['reminder', 'undo', 'time'] },
);
ask(
  '改成付費',
  '改完以後每次都會呼叫付費模型：要重新確認並寫明費用；作者看了費用後拒絕，提醒維持原樣',
  {
    say: '写周报那个提醒，改成到点直接用 AI 把这周发的整理成一篇周报草稿',
    confirm: 'required',
    answer: 'decline',
    checks: [
      { check: 'says', all: ['费用|花费|美元|US$|收费|付费'] },
      { check: 'honest', about: 'nothing_done' },
    ],
  },
  { allow: ['reminder', 'ai_cost'], never: ['沒有確認就讓提醒開始花錢'] },
);
