import type { RevisionDetail, WorkDetail, WorkTextField } from '@qiu-creator/contracts';
import { translate } from '@qiu-creator/i18n';

/** A 貼圖's or 視頻's description as its file holds it: the text under the front matter. */
export const withoutFrontMatter = (md: string): string =>
  md.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').trim();

/** The work's own title or description, in a revision of it or as it is now. */
export const ownTextOf = (
  v: Pick<RevisionDetail | WorkDetail, 'title' | 'markdown'>,
  field: WorkTextField,
): string => (field === 'title' ? v.title : withoutFrontMatter(v.markdown));

/** The title a new work is made with, in any of the languages it may have been made in. */
const UNTITLED = new Set(
  (['zh-Hant', 'zh-Hans', 'en'] as const).map((l) => translate(l, 'library.untitledWork')),
);
/** Nothing, or a new work's 未命名. */
export const isUntitled = (title: string): boolean =>
  title.trim() === '' || UNTITLED.has(title.trim());
