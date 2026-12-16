import type { ReferenceChanges } from '@qiu-creator/contracts';
import { t } from './i18n.js';

const SHOWN = 3;
const isLink = (x: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(x) && !/^(asset|file):/i.test(x);

/** 「少了圖片或檔案：a.png；多了連結：https://…」: what an AI text did to them, by name. */
export function referenceText({ missing, added }: ReferenceChanges): string {
  const part = (
    items: readonly string[],
    files: Parameters<typeof t>[0],
    links: Parameters<typeof t>[0],
  ): string[] =>
    [
      [
        items.filter((x) => !isLink(x)).map((x) => x.slice(x.lastIndexOf('/') + 1) || x),
        files,
      ] as const,
      [items.filter(isLink), links] as const,
    ].flatMap(([names, key]) =>
      names.length === 0
        ? []
        : [
            t(key, {
              list:
                names.slice(0, SHOWN).join(t('publish.listSep')) +
                (names.length > SHOWN ? t('ai.refsMore', { count: names.length }) : ''),
            }),
          ],
    );
  return [
    ...part(missing, 'ai.refsMissingFiles', 'ai.refsMissingLinks'),
    ...part(added, 'ai.refsAddedFiles', 'ai.refsAddedLinks'),
  ].join(t('ai.refsSep'));
}
