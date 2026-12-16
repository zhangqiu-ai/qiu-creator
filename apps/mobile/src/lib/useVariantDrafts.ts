import type { CreatorHubClient } from '@qiu-creator/api-client';
import { ApiError } from '@qiu-creator/api-client';
import type { Platform, VariantView } from '@qiu-creator/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { parseTags } from './aiFill';
import {
  dirtyFieldsOf,
  syncDraft,
  withLive,
  type DraftState,
  type VariantText,
} from './variantDraft';

const textOf = (v: VariantView): VariantText => ({
  title: v.title,
  summary: v.summary ?? '',
  tags: v.tags.join(' '),
});

/**
 * The adapt form's typed text (QC-274): kept per platform until saved, so
 * switching platform loses nothing; an update from the service (an AI write, a
 * reload) only replaces the fields the user has not touched; and `flush` saves
 * what was typed before anything is sent to the AI.
 */
export function useVariantDrafts(input: {
  client: CreatorHubClient;
  workId: string;
  variants: readonly VariantView[];
  setVariants: React.Dispatch<React.SetStateAction<VariantView[]>>;
  platform: Platform;
  /** Whether the platform has a 摘要 at all. */
  hasSummary: (platform: Platform) => boolean;
}) {
  const { client, workId, variants, setVariants, platform, hasSummary } = input;
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [tags, setTags] = useState('');
  const store = useRef<Partial<Record<Platform, DraftState>>>({});
  const loaded = useRef<Platform | null>(null);
  const live = useRef<VariantText>({ title, summary, tags });
  live.current = { title, summary, tags };
  const variantsRef = useRef(variants);
  variantsRef.current = variants;

  // What is typed is the draft of the platform on show.
  useEffect(() => {
    if (loaded.current !== platform) return;
    const next = withLive(store.current[platform], live.current);
    if (next !== undefined) store.current[platform] = next;
  }, [title, summary, tags, platform]);

  // The service's text arrives (or the platform changes): untouched fields follow it.
  useEffect(() => {
    if (loaded.current === platform) {
      const typed = withLive(store.current[platform], live.current);
      if (typed !== undefined) store.current[platform] = typed;
    }
    for (const v of variants)
      store.current[v.platform] = syncDraft(store.current[v.platform], textOf(v));
    const cur = store.current[platform];
    if (cur === undefined) return;
    loaded.current = platform;
    setTitle(cur.draft.title);
    setSummary(cur.draft.summary);
    setTags(cur.draft.tags);
  }, [variants, platform]);

  const flush = useCallback(
    async (list: readonly Platform[]): Promise<'ok' | 'conflict' | 'failed'> => {
      for (const p of list) {
        if (loaded.current === p) {
          const typed = withLive(store.current[p], live.current);
          if (typed !== undefined) store.current[p] = typed;
        }
        const state = store.current[p];
        if (dirtyFieldsOf(state).length === 0 || state === undefined) continue;
        const variant = variantsRef.current.find((v) => v.platform === p);
        if (variant === undefined) continue;
        const { draft } = state;
        try {
          const updated = await client.variants.patch(workId, p, {
            base_revision: variant.revision,
            title: draft.title.trim() === '' ? null : draft.title.trim(),
            tags: parseTags(draft.tags),
            ...(hasSummary(p)
              ? { summary: draft.summary.trim() === '' ? null : draft.summary.trim() }
              : {}),
          });
          variantsRef.current = variantsRef.current.map((v) => (v.platform === p ? updated : v));
          setVariants((prev) => prev.map((v) => (v.platform === p ? updated : v)));
        } catch (err) {
          return err instanceof ApiError && err.status === 409 ? 'conflict' : 'failed';
        }
      }
      return 'ok';
    },
    [client, workId, setVariants, hasSummary],
  );

  return {
    variantTitle: title,
    setVariantTitle: setTitle,
    variantSummary: summary,
    setVariantSummary: setSummary,
    variantTagsText: tags,
    setVariantTagsText: setTags,
    flushDrafts: flush,
  };
}
