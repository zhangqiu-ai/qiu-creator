import { catalog, translate, type MessageParams } from '@qiu-creator/i18n';
import reviewCopy from '../../shared/memory-review.json';
import { currentLocale, t } from '../i18n.js';

type MemoryKey = keyof typeof catalog.memory.en;

export function m(key: MemoryKey, params?: MessageParams) {
  return t(`memory.${key}`, params);
}

export function term(value: string) {
  if (value === 'cooldown') return m('cooling');
  return Object.hasOwn(catalog.memory.en, value) ? m(value as MemoryKey) : m('other');
}

export function displayText(value: string) {
  return value.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu, '').trim();
}

// Legacy notifications are a single string. Only translate the service's
// framing at the start of each part, leaving titles and memory text intact.
export function noticeText(title: string, message: string) {
  if (!message.startsWith(title + ' ')) return displayText(message);
  const parts = [title];
  let rest = message.slice(title.length + 1);
  for (const key of [
    'checkPublication',
    'checkWork',
    'checkTask',
    'noticeUpdated',
    'noticeFinished',
    'noticePublished',
  ] as const) {
    const prefix = translate('zh-Hant', `memory.${key}`);
    if (rest === prefix || rest.startsWith(prefix + ' ')) {
      parts.push(m(key));
      rest = rest.slice(prefix.length).trimStart();
    }
  }
  const related = translate('zh-Hant', 'memory.related', { text: '' });
  const [draft, end] = translate('zh-Hant', 'memory.checkDraft').split('{title}');
  if (draft && end && rest.startsWith(draft)) {
    const stop = rest.indexOf(end + ' ' + related);
    const index = stop >= 0 ? stop : rest.endsWith(end) ? rest.length - end.length : -1;
    if (index >= draft.length) {
      parts.push(m('checkDraft', { title: rest.slice(draft.length, index) }));
      rest = rest.slice(index + end.length).trimStart();
    }
  }
  if (rest)
    parts.push(
      rest.startsWith(related) ? m('related', { text: rest.slice(related.length) }) : rest,
    );
  return displayText(parts.join(' '));
}

export function reviewText(key: keyof typeof reviewCopy) {
  return reviewCopy[key][{ 'zh-Hant': 0, 'zh-Hans': 1, en: 2 }[currentLocale()]] ?? key;
}
