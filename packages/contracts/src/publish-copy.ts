import { isUntitled } from './publish-check.js';

/**
 * What copying a platform's publish fields puts on the clipboard (QC-283), for
 * publishing by hand in the platform's own app. The Mac and the phone share it.
 */

export interface PublishCopyInput {
  title: string;
  /** 描述 or 摘要; null or undefined where the platform has none. */
  summary?: string | null | undefined;
  tags: readonly string[];
}

/** Each ready for the clipboard; '' when there is nothing to copy. */
export interface PublishCopy {
  /** As written; a work still named 「未命名」 has none. */
  title: string;
  /** As written. */
  summary: string;
  /** 「#露營 #新手」 */
  tags: string;
  /** Title, description and tags, a blank line between them. */
  all: string;
}

const blank = (text: string): boolean => text.trim() === '';

/**
 * Tags as topics: one # in front, no spaces inside (a platform ends a topic at
 * the first one), empty and repeated ones left out. Case does not tell two
 * topics apart; the first spelling stays.
 */
function topicsOf(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  return tags.flatMap((tag) => {
    const name = tag.replace(/[\s\u200b\u2060]+/gu, '').replace(/^[#＃]+/u, '');
    const key = name.toLowerCase();
    if (name === '' || seen.has(key)) return [];
    seen.add(key);
    return [name];
  });
}

/** Whether `text` has the topic written out: 「#露營新手」 is not 「#露營」. */
function mentions(text: string, name: string): boolean {
  const literal = name.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&');
  return new RegExp(`[#＃]${literal}(?![\\p{L}\\p{M}\\p{N}_+])`, 'iu').test(text);
}

const hashed = (names: readonly string[]): string => names.map((n) => `#${n}`).join(' ');

export function publishCopy({ title: named, summary, tags }: PublishCopyInput): PublishCopy {
  const title = isUntitled(named) ? '' : named;
  const text = summary ?? '';
  const topics = topicsOf(tags);
  // A # inside a link is not a topic.
  const prose = text.replace(/https?:\/\/[\x21-\x7e]+/giu, ' ');
  const parts = [title, text, hashed(topics.filter((n) => !mentions(prose, n)))];
  return {
    title: blank(title) ? '' : title,
    summary: blank(text) ? '' : text,
    tags: hashed(topics),
    all: parts
      .filter((part) => !blank(part))
      // Blank lines at a part's ends would add to the one between the parts.
      .map((part) => part.replace(/^(?:[^\S\n]*\n)+/u, '').replace(/\s+$/u, ''))
      .join('\n\n'),
  };
}
