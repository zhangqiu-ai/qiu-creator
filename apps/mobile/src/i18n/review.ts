import copy from '../../../mac/src/shared/memory-review.json';
import { getLocale } from './index';

export function reviewText(key: keyof typeof copy) {
  return copy[key][{ 'zh-Hant': 0, 'zh-Hans': 1, en: 2 }[getLocale()]] ?? key;
}
