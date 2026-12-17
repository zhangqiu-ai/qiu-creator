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
  expired: [
    '這個確認過期了，什麼都沒做',
    '这个确认过期了，什么都没做',
    'This expired. Nothing was done',
  ],
  sources: ['來源', '来源', 'Sources'],
  backToLatest: ['回到最新', '回到最新', 'Back to latest'],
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
