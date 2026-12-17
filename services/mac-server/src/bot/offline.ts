import {
  PlatformSchema,
  type Platform,
  type PublishChecklist,
  type PublishCheckItem,
} from '@qiu-creator/contracts';
import { fold } from '../memory/retrieval.js';
import type { Say } from './agent/tool.js';

/** What works without a model, and how the Mac words a checklist. */

const platforms: Record<Platform, string> = {
  xiaohongshu: '小紅書',
  wechat_mp: '公眾號',
  douyin: '抖音',
  wechat_channels: '視頻號',
};

// No natural-language inference without a provider. Accept only complete,
// fixed local commands from the old client, never fragments of quoted text.
const localCommands = new Map<
  string,
  { action: 'count' | 'hello' | 'check' | 'watch'; platforms: Platform[] }
>();
for (const command of ['你好', '您好', 'hello', 'hi'])
  localCommands.set(command, { action: 'hello', platforms: [] });
for (const command of ['有幾篇文章', '有几篇文章', 'how many articles', 'article count'])
  localCommands.set(command, { action: 'count', platforms: [] });
for (const platform of PlatformSchema.options) {
  for (const label of [platforms[platform], fold(platforms[platform]), platform]) {
    for (const cmd of [
      '持續追蹤' + label + '的發布檢查',
      '持续追踪' + label + '的发布检查',
      'watch ' + label + ' checklist',
    ])
      localCommands.set(cmd, { action: 'watch', platforms: [platform] });
    for (const cmd of [
      '檢查' + label + '發布資料',
      '检查' + label + '发布资料',
      'check ' + label + ' checklist',
    ])
      localCommands.set(cmd, { action: 'check', platforms: [platform] });
  }
}
export function offlineCommand(text: string) {
  const command = text
    .split('。', 1)[0]
    ?.trim()
    .replace(/[！!？?.]+$/u, '')
    .toLowerCase();
  return command ? localCommands.get(command) : undefined;
}

const FIELDS: Record<PublishCheckItem['id'], [string, string, string]> = {
  title: ['標題', '标题', 'title'],
  body: ['正文', '正文', 'text'],
  summary: ['摘要', '摘要', 'description'],
  tags: ['標籤', '标签', 'tags'],
  cover: ['封面', '封面', 'cover'],
  images: ['圖片', '图片', 'images'],
  account: ['草稿帳號', '草稿账号', 'draft account'],
};
/** One line for one platform: 「小紅書：缺描述、缺封面」. */
export function describeCheck(c: PublishChecklist, platform: string, t: Say): string {
  const colon = t('：', '：', ': ');
  const issues = c.items
    .filter((i) => i.level !== 'ok')
    .map((i) => {
      const field = t(...FIELDS[i.id]);
      const n = String(i.placeholders ?? i.limit ?? '');
      const what =
        i.code === 'no_account'
          ? t(`${field}未設定`, `${field}未设置`, `no ${field}`)
          : i.code === 'missing' && i.placeholders === undefined
            ? t(`缺${field}`, `缺${field}`, `no ${field}`)
            : i.code === 'missing'
              ? t(
                  `${field}有 ${n} 處待補充`,
                  `${field}有 ${n} 处待补充`,
                  `${n} gaps in the ${field}`,
                )
              : i.code === 'cover_not_image'
                ? t('封面要用圖片', '封面要用图片', 'the cover must be an image')
                : i.limit !== null
                  ? t(`${field}超過 ${n}`, `${field}超过 ${n}`, `${field} over ${n}`)
                  : t(`${field}需要核對`, `${field}需要核对`, `check the ${field}`);
      return i.level === 'blocking'
        ? what
        : t(`建議看一下：${what}`, `建议看一下：${what}`, `worth a look: ${what}`);
    });
  return platform + colon + (issues.join(t('、', '、', ', ')) || t('都齊了', '都齐了', 'all set'));
}

// A deadline is evaluated by the Mac in its own local time. Do not guess an
// appointment when the instruction merely mentions a time in the article.
export function deadline(text: string, now: Date): string | null {
  const delta =
    /(\d+)\s*(分鐘|分钟|小時|小时|minutes?|hours?)\s*(?:內|内|後|后|later|from now)/iu.exec(text);
  if (delta)
    return new Date(
      now.getTime() +
        Math.min(
          30 * 86400000,
          Number(delta[1]) * ((delta[2] ?? '').match(/小|hour/iu) ? 3600000 : 60000),
        ),
    ).toISOString();
  const m =
    /(今天|明天|明早|明晚|後天|后天|今晚|tomorrow|today)\s*(早上|上午|中午|下午|晚上)?\s*([一二三四五六七八九十\d]{1,3})(?:[:：點点時时](\d{1,2})?|(?=\s*(?:am|pm)))\s*(?:分)?\s*(am|pm)?/iu.exec(
      text,
    );
  if (!m) return null;
  const word = m[3] ?? '';
  const n = '零一二三四五六七八九十';
  const h = /^\d+$/u.test(word)
    ? Number(word)
    : word.startsWith('十') && word.length === 2
      ? 10 + n.indexOf(word[1] ?? '')
      : n.indexOf(word);
  const mins = Number(m[4] ?? 0);
  if (h < 0 || h > 23 || mins > 59) return null;
  const d = new Date(now);
  d.setDate(
    now.getDate() + (/明|tomorrow/iu.test(m[1] ?? '') ? 1 : /[後后]/u.test(m[1] ?? '') ? 2 : 0),
  );
  d.setHours(h + (/晚|下午|中午|pm/iu.test(m[0]) && h < 12 ? 12 : 0), mins, 0, 0);
  return d.toISOString();
}
