import type { CreatorHubClient } from '@qiu-creator/api-client';
import { ApiError } from '@qiu-creator/api-client';
import type { Platform, VariantView } from '@qiu-creator/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { parseTags } from './aiFill';
import {
  anyDirty,
  dirtyFieldsOf,
  settleSaved,
  syncDraft,
  variantPatchOf,
  withLive,
  type DraftState,
  replacedFields,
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
  // What the author typed last, per field: a text that differs from it came from outside (an AI
  // write, a refresh, another platform), and the inputs are rebuilt so iOS re-measures them
  // (a non-scrolling multiline input keeps its old height otherwise). Typing never rebuilds.
  const typed = useRef<VariantText>({ title: '', summary: '', tags: '' });
  const [inputEpoch, setInputEpoch] = useState<Record<keyof VariantText, number>>({
    title: 0,
    summary: 0,
    tags: 0,
  });
  useEffect(() => {
    const replaced = replacedFields(typed.current, { title, summary, tags });
    if (replaced.length === 0) return;
    typed.current = { title, summary, tags };
    setInputEpoch((prev) => {
      const next = { ...prev };
      for (const field of replaced) next[field] += 1;
      return next;
    });
  }, [title, summary, tags]);
  const typeTitle = useCallback((text: string) => {
    typed.current = { ...typed.current, title: text };
    setTitle(text);
  }, []);
  const typeSummary = useCallback((text: string) => {
    typed.current = { ...typed.current, summary: text };
    setSummary(text);
  }, []);
  const typeTags = useCallback((text: string) => {
    typed.current = { ...typed.current, tags: text };
    setTags(text);
  }, []);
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
        try {
          const body = variantPatchOf(state, hasSummary(p), parseTags);
          if (Object.keys(body).length === 0) continue;
          const sent = { ...state.draft };
          const updated = await client.variants.patch(workId, p, {
            base_revision: variant.revision,
            ...body,
          });
          // Typed again while the request ran: keep that; the rest follows the service.
          if (loaded.current === p) {
            const typed = withLive(store.current[p], live.current);
            if (typed !== undefined) store.current[p] = typed;
          }
          const now = store.current[p];
          if (now !== undefined) {
            const settled = settleSaved(now, sent, textOf(updated));
            store.current[p] = settled;
            // The form shows the settled text at once: the next sync reads `live` as the typed text.
            if (loaded.current === p) {
              live.current = { ...settled.draft };
              setTitle(settled.draft.title);
              setSummary(settled.draft.summary);
              setTags(settled.draft.tags);
            }
          }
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

  /** Typed and not saved, on any platform (what is on screen counts). */
  const hasUnsaved = useCallback((): boolean => {
    const shown = loaded.current;
    if (shown !== null) {
      const typed = withLive(store.current[shown], live.current);
      if (typed !== undefined) store.current[shown] = typed;
    }
    return anyDirty(Object.values(store.current));
  }, []);

  const unsavedPlatforms = useCallback((): Platform[] => {
    hasUnsaved();
    return (Object.keys(store.current) as Platform[]).filter(
      (p) => dirtyFieldsOf(store.current[p]).length > 0,
    );
  }, [hasUnsaved]);

  /** Is this field showing text that is not what the service holds (typed, not saved)? */
  const isFieldDirty = useCallback((p: Platform, field: keyof VariantText): boolean => {
    if (loaded.current === p) {
      const typedNow = withLive(store.current[p], live.current);
      if (typedNow !== undefined) store.current[p] = typedNow;
    }
    return dirtyFieldsOf(store.current[p]).includes(field);
  }, []);

  return {
    isFieldDirty,
    inputEpoch,
    typeVariantTitle: typeTitle,
    typeVariantSummary: typeSummary,
    typeVariantTagsText: typeTags,
    hasUnsavedDrafts: hasUnsaved,
    unsavedPlatforms,
    variantTitle: title,
    setVariantTitle: setTitle,
    variantSummary: summary,
    setVariantSummary: setSummary,
    variantTagsText: tags,
    setVariantTagsText: setTags,
    flushDrafts: flush,
    savedVariant: (p: Platform) => variantsRef.current.find((v) => v.platform === p),
  };
}
