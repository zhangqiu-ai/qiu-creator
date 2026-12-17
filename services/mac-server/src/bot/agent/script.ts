import type { Lang } from '../reminder-tools.js';
import { convertPlain } from '../../works/text-script.js';

/**
 * What the Bot's own words to the model are written in: Traditional Chinese in
 * the code, and Simplified for an author whose app is. A model answers in the
 * script it just read, whatever it is told (QC-289). Only our own words go
 * through here: titles, texts and names stay exactly as the author wrote them.
 */
export type Wording = (text: string) => string;

const same: Wording = (text) => text;
/** What is said differently, not only written: OpenCC changes the characters alone. */
const WORDS: Readonly<Record<string, string>> = {
  '「': '“',
  '」': '”',
  '『': '‘',
  '』': '’',
  影片: '视频',
  讯息: '消息',
  呼叫: '调用',
  连结: '链接',
  网路: '网络',
  搜寻: '搜索',
  金钥: '密钥',
  设定: '设置',
  帐单: '账单',
};
const TERMS = new RegExp(Object.keys(WORDS).join('|'), 'gu');
const simplified: Wording = (text) =>
  convertPlain(text, 'zh-Hans').replace(TERMS, (term) => WORDS[term] ?? term);

export const wording = (lang: Lang): Wording => (lang === 'zh-Hans' ? simplified : same);

/** As a template tag: only what is written in the code changes, not what is filled in. */
export const phrase =
  (to: Wording) =>
  (parts: TemplateStringsArray, ...values: readonly (string | number)[]): string =>
    parts.map((part, i) => to(part) + String(values[i] ?? '')).join('');

/** Our words around quoted ones, e.g. an error that names a title: the quoted stay. */
export const aroundQuotes =
  (to: Wording): Wording =>
  (text) =>
    text
      .split(/(「[^」]*」|《[^》]*》)/u)
      .map((part, i) =>
        i % 2 === 0 || to === same
          ? to(part)
          : part.startsWith('「')
            ? `“${part.slice(1, -1)}”`
            : part,
      )
      .join('');

/** The fields of a result that are explanations; all others are the author's data. */
const OURS: ReadonlySet<string> = new Set([
  'note',
  'date_note',
  'hint',
  'not_applicable',
  'not_for_video',
  'stopped_halfway',
  'every',
]);

/** A tool's result with its explanations in the author's script. */
export const explained = (data: object, to: Wording): object =>
  Object.fromEntries(
    Object.entries(data).map(([key, value]: [string, unknown]) => [
      key,
      OURS.has(key) && typeof value === 'string' ? aroundQuotes(to)(value) : value,
    ]),
  );
