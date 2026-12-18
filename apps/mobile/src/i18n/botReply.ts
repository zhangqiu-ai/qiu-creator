import { fillTemplate } from './template.ts';
import { getLocale, type Locale } from './index.ts';

// The Bot's replies (QC-286): waiting, stopping, failing, cards. All three languages sit
// together so a missing one is a type error. The words follow the approved prototype
// (docs/design/prototype/html/bot/data.js).
type Copy = readonly [traditional: string, simplified: string, english: string];
const index = { 'zh-Hant': 0, 'zh-Hans': 1, en: 2 } as const satisfies Record<Locale, number>;

const messages = {
  thinking: ['正在想', '正在想', 'Thinking'],
  waitStill: ['還在查，稍等一下', '还在查，稍等一下', 'Still looking, one moment'],
  waitMany: ['事情有點多，還在做', '事情有点多，还在做', 'A lot to do, still at it'],
  waitLong: [
    '比平常久一點，答案會留在這裡',
    '比平时久一点，答案会留在这里',
    'Taking longer than usual. The answer will be here',
  ],
  stop: ['停止', '停止', 'Stop'],
  stopped: ['已停止', '已停止', 'Stopped'],
  askAgain: ['重新問', '重新问', 'Ask again'],
  resume: ['繼續', '继续', 'Continue'],
  failed: ['這次沒能回答', '这次没能回答', 'Could not answer this time'],
  retry: ['重試', '重试', 'Retry'],
  techShow: ['查看技術細節', '查看技术细节', 'View technical details'],
  techHide: ['收起技術細節', '收起技术细节', 'Hide technical details'],
  openHistory: ['打開歷史', '打开历史', 'Open history'],
  picked: ['已選這一件', '已选这一件', 'Picked'],
  skipped: ['好，這次不做。', '好，这次不做。', 'OK, skipped.'],
  confirmReplaced: ['已由新的確認取代', '已由新的确认取代', 'Replaced by a newer one'],
  confirmFailed: ['沒有做成', '没有做成', 'Did not go through'],
  missingTitle: ['標題', '标题', 'title'],
  missingSummary: ['描述', '描述', 'description'],
  missingTags: ['標籤', '标签', 'tags'],
  missingCover: ['封面', '封面', 'cover'],
  missingBody: ['正文', '正文', 'body'],
  missingImages: ['圖片', '图片', 'images'],
  groupCount: ['{n} 件', '{n} 件', '{n}'],
  mute: ['不再提這類', '不再提这类', 'Stop these'],
  markPublished: ['標為已發布', '标为已发布', 'Mark published'],
  edited: ['{x} 更新', '{x} 更新', 'Edited {x}'],
  publishedAt: ['標為已發布 {x}', '标为已发布 {x}', 'Marked published {x}'],
  charsChanged: ['{a} 字改成 {b} 字', '{a} 字改成 {b} 字', '{a} to {b} characters'],
  moreCut: ['只顯示一部分', '只显示一部分', 'Showing part'],
  untitledWork: ['未命名', '未命名', 'Untitled'],
  workChangedTitle: ['作品改過了', '作品改过了', 'The work changed'],
  workChangedBody: [
    '問這個問題之後，作品又被改過。要用現在的內容再回答一次嗎？',
    '问这个问题之后，作品又被改过。要用现在的内容再回答一次吗？',
    'The work was edited after you asked. Answer again with its current text?',
  ],
  useLatest: ['用現在的內容', '用现在的内容', 'Use current text'],
  readAt: ['{x} 讀取', '{x} 读取', 'read {x}'],
  panelFailed: [
    '沒能讀到這件作品的平台資料',
    '没能读到这件作品的平台资料',
    'Could not read this work',
  ],
  seeAll: ['看全部 {n} 件', '看全部 {n} 件', 'See all {n}'],
  showLess: ['收起', '收起', 'Show less'],
  fieldTitle: ['標題', '标题', 'Title'],
  fieldSummary: ['描述', '描述', 'Description'],
  fieldTags: ['標籤', '标签', 'Tags'],
  copy: ['複製', '复制', 'Copy'],
  copyAll: ['複製全部', '复制全部', 'Copy all'],
  copyField: ['複製{field}', '复制{field}', 'Copy {field}'],
  missing: ['還缺{x}', '还缺{x}', 'Missing: {x}'],
  allSet: ['資料齊了', '资料齐了', 'All set'],
  openWork: ['打開作品', '打开作品', 'Open post'],
  done: ['完成', '完成', 'Done'],
  panelEmpty: ['還沒有內容', '还没有内容', 'Nothing here yet'],
  undo: ['撤銷', '撤销', 'Undo'],
  redo: ['重做', '重做', 'Redo'],
  undone: ['已恢復成原來的', '已恢复成原来的', 'Back to how it was'],
  doing: ['正在重試', '正在重试', 'Retrying'],
  notYet: ['還沒做', '还没做', 'Not done yet'],
  seeChanges: ['看改動', '看改动', 'See changes'],
  seeDetails: ['看資料', '看资料', 'See details'],
  confirmObject: ['對象', '对象', 'For'],
  confirmWhen: ['時間', '时间', 'When'],
  confirmEffect: ['影響', '影响', 'Effect'],
  confirmCost: ['費用', '费用', 'Cost'],
  free: ['不花錢', '不花钱', 'Free'],
  notNow: ['取消本次', '取消本次', 'Not now'],
  edit: ['更改', '更改', 'Edit'],
  onceOnly: ['只提醒一次', '只提醒一次', 'Once only'],
  cancelReminder: ['取消提醒', '取消提醒', 'Cancel reminder'],
  expired: [
    '這個確認過期了，什麼都沒做',
    '这个确认过期了，什么都没做',
    'This expired. Nothing was done',
  ],
  sources: ['來源', '来源', 'Sources'],
  backToLatest: ['回到最新', '回到最新', 'Back to latest'],
  briefSummaryOn: ['每日簡報已開', '每日简报已开', 'Daily brief on'],
  briefSummaryOff: ['每日簡報已關', '每日简报已关', 'Daily brief off'],
  schedulesCount: ['{n} 項定期工作', '{n} 项定期工作', '{n} scheduled'],
  scheduleNext: ['下次 {x}', '下次 {x}', 'Next {x}'],
  scheduleInvalidTime: [
    '請輸入 HH:mm 格式的時間（例如 09:00）',
    '请输入 HH:mm 格式的时间（例如 09:00）',
    'Enter time as HH:mm (e.g. 09:00)',
  ],
  listSeparator: ['、', '、', ', '],
} as const satisfies Record<string, Copy>;

type Key = keyof typeof messages;

type Fields<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? (Name extends `${infer Base}|${string}` ? Base : Name) | Fields<Rest>
  : never;
type Params<K extends Key> = Fields<(typeof messages)[K][number]>;

export type BotReplyKey = Key;

/** The Bot-reply words in the interface language. */
export function br<K extends Key>(
  key: K,
  ...args: Params<K> extends never ? [] : [Record<Params<K>, string | number>]
): string {
  const text = messages[key][index[getLocale()]];
  const values: Record<string, string | number> | undefined = args[0];
  return values === undefined ? text : fillTemplate(text, values);
}

/** Only an explicit `true` says 只提醒一次; absent (older replies) says nothing either way. */
export function withOnce(when: string, once: boolean | undefined): string {
  return once === true && !when.includes(br('onceOnly')) ? when + ' · ' + br('onceOnly') : when;
}
