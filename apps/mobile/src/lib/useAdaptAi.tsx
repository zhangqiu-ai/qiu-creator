import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  Platform as CreatorPlatform,
  PublishField,
  VariantView,
  WorkDetail,
  WritingMemoryMode,
} from '@qiu-creator/contracts';
import { t } from '../i18n';
import { platformLabel } from './format';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiFieldBar, type PlanItem } from '../components/AiFillParts';
import { af, runErrorTextOf } from '../i18n/aiFill';
import {
  buildFieldRequest,
  buildDescriptionRequest,
  buildPlanBatches,
  canUndoWorkWrite,
  descriptionAction,
  descriptionGapOf,
  hasCoverSource,
  parseTags,
  type PlanPick,
  fieldAction,
  fieldOutcome,
  missingFields,
  platformState,
  type FieldOutcome,
  type PlatformValues,
  fixBarFor,
  summarizeUndo,
  defaultUnpicked,
  type UndoSummary,
  candidateCheck,
  type DescriptionSent,
  undoAllChanges,
  type FillBatch,
  type FillKind,
  type RunErrorKey,
} from './aiFill';
import { PLATFORM_LIMITS } from '@qiu-creator/contracts';
import { fillRules } from './aiFillRules';
import { hapticSelection } from './haptics';
import { effectiveShortenTarget, isUnmetResolved } from './memoryUi';
import { useWorkMemories } from './useWorkMemories';
import { precheckMaterial, withVideoConfirmed, type VideoAskInfo } from './videoAsk';
import { slotOf, useAiFill } from './useAiFill';
import { useAiFillSetup } from './useAiFillSetup';

/** What writing an AI's suggested description came to: the revisions around it, or why not. */
export type AdoptResult =
  { status: 'ok'; before: string; after: string } | { status: 'conflict' | 'failed' };

export interface AdaptAiInput {
  client: CreatorHubClient;
  workId: string;
  work: WorkDetail | null;
  /** Online with the Mac (not offline or reconnecting). */
  online: boolean;
  /** The adapt stage is showing: only then the model and notice are loaded. */
  active: boolean;
  platform: CreatorPlatform;
  activeVariant: VariantView | null;
  variantTitle: string;
  variantSummary: string;
  variantTagsText: string;
  setVariants: React.Dispatch<React.SetStateAction<VariantView[]>>;
  setVariantTitle: (value: string) => void;
  setVariantSummary: (value: string) => void;
  setError: (value: string | null) => void;
  /** 「用這句」 for the work's own description: save this text as the description (true: saved). */
  applyDescription?: ((text: string, jobId: string) => Promise<AdoptResult>) | undefined;
  /** True while the description has typing not saved yet. */
  descriptionUnsaved?: boolean | undefined;
  /** Every platform's variant, for what the platform row says about each. */
  variants: readonly VariantView[];
  /** The platforms this work type has, in order. */
  platforms: readonly CreatorPlatform[];
  /** The work's own description (image works), shared by every platform. */
  description: string;
  /** The work revision the screen shows: what a work-field write is based on. */
  workRevision: string | null;
  /** Reload the work after the AI wrote its own description. */
  reloadWork: () => void;
  /** Save the typed text of these platforms first; anything but 'ok': nothing is sent. */
  flushDrafts: (platforms: readonly CreatorPlatform[]) => Promise<'ok' | 'conflict' | 'failed'>;
  /** Save the work's own text first; its revision, or null when it did not save. */
  flushWork: () => Promise<string | null>;
  /** Open the version history (an undo that would also undo later edits goes there). */
  openHistory: () => void;
  /** Is this platform field showing typed text that is not saved? */
  isFieldDirty: (platform: CreatorPlatform, field: 'title' | 'summary' | 'tags') => boolean;
}

/**
 * Everything the adapt page needs for its AI buttons and 「AI 補齊」 (QC-274),
 * kept out of the screen: choosing the model, the first-use notice, sending,
 * following the job, results and undo.
 */
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const fieldWordsFor = (p: CreatorPlatform, field: PublishField): string => {
  if (field === 'title') return af('fieldTitle');
  if (field === 'summary') return p === 'wechat_mp' ? af('fieldSummaryMp') : af('fieldSummary');
  if (field === 'tags') return af('fieldTags');
  return af('fieldCover');
};

export function useAdaptAi(input: AdaptAiInput) {
  const {
    client,
    workId,
    work,
    online,
    active,
    platform,
    activeVariant,
    variantTitle,
    variantSummary,
    variantTagsText,
    setVariants,
    setVariantTitle,
    setVariantSummary,
    setError,
    applyDescription,
    descriptionUnsaved,
    variants,
    platforms,
    description,
    workRevision,
    reloadWork,
    isFieldDirty,
    flushDrafts,
    flushWork,
    openHistory,
  } = input;

  // AI filling of the adapted fields (QC-274)
  const aiSetup = useAiFillSetup(client, active, workId, online);
  const workMemories = useWorkMemories(client, workId, work?.project_ids, online, active);
  const [planUseMemory, setPlanUseMemory] = useState(true);
  const [fieldUseMemory, setFieldUseMemory] = useState<Record<string, boolean>>({});
  const [dismissedUnmet, setDismissedUnmet] = useState<Record<string, string>>({});
  const reloadVariants = useCallback(() => {
    void client.variants.list(workId).then((res) => {
      setVariants(res.items);
    });
  }, [client, workId]);
  const aiFill = useAiFill({
    client,
    workId,
    online,
    supported: aiSetup.support === 'yes',
    onWritten: reloadVariants,
  });
  const [planOpen, setPlanOpen] = useState(false);
  const [consentFailed, setConsentFailed] = useState(false);
  const [pendingFill, setPendingFill] = useState<(() => void) | null>(null);
  const [undoneSlots, setUndoneSlots] = useState<Record<string, true>>({});
  /** What the last undo said about itself (kept fields, fields it could not undo). */
  const [undoNote, setUndoNote] = useState<string | null>(null);
  /** Fields an undo kept because they were changed since: not offered to 「全部撤銷」 again. */
  const [keptSlots, setKeptSlots] = useState<Record<string, true>>({});
  /** What the last description request was sent with (text and revision); see `candidateCheck`. */
  const descSentRef = useRef<DescriptionSent | null>(null);
  const nameOfSlot = (key: string): string => {
    const [p, f] = key.split(':');
    if (p === undefined || f === undefined) return key;
    return `${platformLabel(p as CreatorPlatform)}${fieldWordsFor(p as CreatorPlatform, f as PublishField)}`;
  };
  const noteFor = (sum: {
    undone: string[];
    kept: string[];
    conflicted: string[];
  }): string | null => {
    const parts: string[] = [];
    if (sum.kept.length > 0)
      parts.push(af('undoAllKept', { names: sum.kept.map(nameOfSlot).join('、') }));
    if (sum.conflicted.length > 0)
      parts.push(af('undoAllLeft', { names: sum.conflicted.map(nameOfSlot).join('、') }));
    if (parts.length === 0) return null;
    return [af('undoAllDone', { count: sum.undone.length }), ...parts].join('；');
  };
  /** Suggestions the user took with 「用這句」: written as the job's, so undoable like a fill. */
  const [usedSlots, setUsedSlots] = useState<Record<string, string>>({});
  const aiWorkType = work?.type ?? 'article';

  const aiValues = useMemo(
    () => ({
      title: variantTitle,
      summary: variantSummary,
      tags: parseTags(variantTagsText),
      hasCover: activeVariant?.cover !== null && activeVariant?.cover !== undefined,
    }),
    [variantTitle, variantSummary, variantTagsText, activeVariant],
  );

  const fieldWords = useCallback(
    (field: PublishField): string => fieldWordsFor(platform, field),
    [platform],
  );

  const actionFor = useCallback(
    (field: PublishField) =>
      fieldAction(
        fillRules,
        platform,
        field,
        field === 'tags'
          ? { text: '', tags: aiValues.tags }
          : field === 'cover'
            ? { text: '', hasCover: aiValues.hasCover }
            : { text: field === 'title' ? aiValues.title : aiValues.summary },
        aiWorkType,
      ),
    [platform, aiValues, aiWorkType],
  );

  const labelFor = useCallback(
    (field: PublishField): string => {
      const { kind, limit } = actionFor(field);
      switch (kind) {
        case 'fill':
          return af('btnFill');
        case 'optimize':
          return af('btnOptimize', { field: fieldWords(field) });
        case 'shorten':
          return af('btnShorten', { limit: limit ?? 0 });
        case 'tags':
          return af('btnTags');
        case 'cover_pick':
          return af(aiWorkType === 'video' ? 'btnCoverPick' : 'btnCoverPickPicture');
        case 'cover_change':
          return af('btnCoverChange');
      }
    },
    [actionFor, fieldWords, aiWorkType],
  );

  /** Run `go` once the provider may be sent to; the notice is asked the first time only. */
  const withConsent = useCallback(
    (go: () => void) => {
      if (aiSetup.status !== null && aiSetup.status.consent === null) {
        setConsentFailed(false);
        setPendingFill(() => go);
        setPlanOpen(true);
        return;
      }
      go();
    },
    [aiSetup.status],
  );

  /** A new run on these slots: what was said about the last one (written, undone) no longer applies. */
  const clearMarks = useCallback((slots: readonly string[]) => {
    const drop = <T,>(prev: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => !slots.includes(k)));
    setUndoneSlots(drop);
    setUsedSlots(drop);
  }, []);

  /** Typed text is saved before anything is sent, so the AI works on what the user sees. */
  const saveTypedFirst = useCallback(
    async (list: readonly CreatorPlatform[]): Promise<boolean> => {
      const res = await flushDrafts(list);
      if (res === 'ok') return true;
      setError(res === 'conflict' ? af('errConflict') : af('saveFirstFailed'));
      return false;
    },
    [flushDrafts, setError],
  );

  /** A video with no text is looked at only after a yes to the upload, asked again for every run. */
  const [videoAsk, setVideoAsk] = useState<
    (VideoAskInfo & { batches: readonly FillBatch[] }) | null
  >(null);
  const submitBatches = useCallback(
    async (batches: readonly FillBatch[]): Promise<void> => {
      if (aiWorkType === 'video') {
        for (const batch of batches) {
          const pre = await precheckMaterial(
            (r) => client.ai.estimateExtract(workId, r),
            batch.request,
          );
          if (pre.kind === 'ask') {
            setVideoAsk({ ...pre.ask, batches });
            return;
          }
          if (pre.kind === 'none') {
            setError(runErrorTextOf('no_material'));
            return;
          }
        }
      }
      await aiFill.submit(batches);
    },
    [aiWorkType, client, workId, aiFill, setError],
  );
  const confirmVideo = useCallback(() => {
    const ask = videoAsk;
    setVideoAsk(null);
    if (ask === null) return;
    void aiFill.submit(withVideoConfirmed(ask.batches));
  }, [videoAsk, aiFill]);
  const cancelVideo = useCallback(() => {
    setVideoAsk(null);
  }, []);

  const runField = useCallback(
    (
      field: PublishField,
      kind?: FillKind,
      options?: { memoryMode?: WritingMemoryMode; limit?: number | null },
    ) => {
      const choice = aiSetup.choice;
      if (choice === null) return;
      const action = actionFor(field);
      const slotKey = slotOf(platform, field);
      const useMem = options?.memoryMode ?? (fieldUseMemory[slotKey] === false ? 'off' : 'normal');
      if (fieldUseMemory[slotKey] === false) {
        setFieldUseMemory((prev) => ({ ...prev, [slotKey]: true }));
      }
      const request = buildFieldRequest({
        platform,
        field,
        kind: kind ?? action.kind,
        provider: choice.provider,
        model: choice.model,
        language: aiSetup.language,
        limit: options?.limit !== undefined ? options.limit : action.limit,
        memoryMode: field === 'cover' ? undefined : useMem,
      });
      clearMarks([slotKey]);
      hapticSelection();
      withConsent(() => {
        void (async () => {
          if (!(await saveTypedFirst([platform]))) return;
          await submitBatches([{ request, slots: [slotKey] }]);
        })();
      });
    },
    [
      aiSetup.choice,
      aiSetup.language,
      actionFor,
      platform,
      fieldUseMemory,
      submitBatches,
      withConsent,
      clearMarks,
      saveTypedFirst,
    ],
  );

  // A work with no picture has nothing to pick a cover from.
  const coverSourceOf = (p: CreatorPlatform): boolean => {
    const v = variants.find((x) => x.platform === p);
    return hasCoverSource({
      workType: aiWorkType,
      variantImageCount: v?.images.length ?? 0,
      coverIsAsset: v?.cover !== null && v?.cover !== undefined && 'asset_id' in v.cover,
      mediaImageCount: work?.media?.images.length ?? 0,
      markdown: description,
    });
  };
  const canCover = coverSourceOf(platform);
  /** Image works on 小紅書: the post's text is the work's own description. */
  const hasWorkDescription = (p: CreatorPlatform): boolean =>
    aiWorkType === 'image' && p === 'xiaohongshu';
  /** The post's text is a gap when empty, and when over the limit (shortening it is the user's call). */
  const descriptionGap = descriptionGapOf(
    description,
    aiWorkType === 'image' ? PLATFORM_LIMITS.xiaohongshu.bodyMaxChars : null,
  );

  const missing = useMemo(
    () => missingFields(fillRules, platform, aiValues, aiWorkType, canCover),
    [platform, aiValues, aiWorkType, canCover],
  );

  const valuesOf = useCallback(
    (p: CreatorPlatform): PlatformValues => {
      if (p === platform) return aiValues;
      const v = variants.find((x) => x.platform === p);
      return {
        title: v?.title ?? '',
        summary: v?.summary ?? '',
        tags: v?.tags ?? [],
        hasCover: v?.cover !== null && v?.cover !== undefined,
      };
    },
    [platform, aiValues, variants],
  );

  /** What each platform still lacks, from the live values of the one being edited. */
  const platformStates = platforms.map((p) => {
    const st = platformState(fillRules, p, valuesOf(p), aiWorkType, canCover);
    const extra = hasWorkDescription(p) && descriptionGap.gap ? 1 : 0;
    const count = st.fields.length + extra;
    let status: string;
    if (count === 0) status = af('statusDone');
    else if (count > 1) status = af('statusMany', { count });
    else if (st.only === undefined)
      status =
        descriptionGap.over > 0
          ? af('statusOver', { field: af('descLabel'), over: descriptionGap.over })
          : af('statusMissing', { field: af('descLabel') });
    else {
      const word = fieldWordsFor(p, st.only.field);
      status =
        st.only.over !== null
          ? af('statusOver', { field: word, over: st.only.over })
          : af('statusMissing', { field: word });
    }
    return { platform: p, status, todo: count > 0 };
  });

  /** What 「AI 補齊」 counts on this platform. */
  const fillCount =
    missing.length + (hasWorkDescription(platform) && description.trim() === '' ? 1 : 0);
  /** Only the shared description is left, and it is over its limit: shortening it is the author's call. */
  const onlySharedLeft =
    hasWorkDescription(platform) &&
    descriptionGap.over > 0 &&
    fillCount === 0 &&
    missing.length === 0;
  const othersNeed = platformStates.some((x) => x.platform !== platform && x.todo);

  // ---- the plan sheet: scope, ticks, cost ----
  const [scope, setScope] = useState<'one' | 'all'>('one');
  const [unpicked, setUnpicked] = useState<ReadonlySet<string>>(new Set());
  const [planCost, setPlanCost] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!planOpen) return;
    setScope('one');
    setPlanUseMemory(true);
    // The shared description is rewritten only when the author ticks it; an empty one is written as usual.
    setUnpicked(new Set(defaultUnpicked(descriptionGap.over)));
  }, [planOpen]);

  const plan = useMemo(() => {
    const out: PlanItem[] = [];
    const picks: Record<string, PlanPick> = {};
    const ps = scope === 'all' ? platforms : [platform];
    for (const p of ps) {
      const values = valuesOf(p);
      const coverOk = coverSourceOf(p);
      const lack = new Set<string>(missingFields(fillRules, p, values, aiWorkType, coverOk));
      if (hasWorkDescription(p) && descriptionGap.gap) lack.add('description');
      const order: string[] = ['title'];
      if (hasWorkDescription(p)) order.push('description');
      if (fillRules.hasSummary(p)) order.push('summary');
      order.push('tags');
      if (coverOk) order.push('cover');
      for (const field of order) {
        const needs = lack.has(field);
        if (scope === 'all' && !needs) continue;
        const key = `${p}:${field}`;
        const act =
          field === 'description' || field === 'cover' || field === 'tags'
            ? null
            : fieldAction(
                fillRules,
                p,
                field as PublishField,
                { text: field === 'title' ? values.title : values.summary },
                aiWorkType,
              );
        let say: string;
        if (!needs) say = af('planKept');
        else if (act !== null && act.kind === 'shorten' && act.limit !== null)
          say = af('planShortenRow', {
            actual: Array.from(field === 'title' ? values.title : values.summary).length,
            limit: act.limit,
          });
        else if (field === 'tags') say = af('planTagsRow');
        else if (field === 'cover')
          say = af(aiWorkType === 'video' ? 'planCoverRow' : 'planCoverRowPicture');
        else if (field === 'description' && descriptionGap.over > 0)
          say = t('fill.planShortenShared', {
            count: Array.from(description).length,
            limit: PLATFORM_LIMITS.xiaohongshu.bodyMaxChars ?? 0,
          });
        else if (field === 'description')
          say = aiWorkType === 'image' ? af('planWriteImages') : af('planWriteBody');
        else say = af('planWrite');
        if (needs && field !== 'description') {
          picks[key] = {
            platform: p,
            field: field as PublishField,
            shorten: act !== null && act.kind === 'shorten' ? act.limit : null,
          };
        }
        out.push({
          key,
          platform: p,
          label:
            field === 'description'
              ? af('descLabel')
              : capitalize(fieldWordsFor(p, field as PublishField)),
          say,
          needs,
          checked: needs && !unpicked.has(key),
        });
      }
    }
    return { items: out, picks };
  }, [
    scope,
    platforms,
    platform,
    valuesOf,
    aiWorkType,
    variants,
    work,
    description,
    descriptionGap.gap,
    descriptionGap.over,
    unpicked,
  ]);
  const planItems = plan.items;

  /** The requests the ticked rows make; `revision` is the one the description is written against. */
  const buildBatches = useCallback(
    (revision: string | null) => {
      const choice = aiSetup.choice;
      if (choice === null) return [];
      const chosen = planItems.filter((i) => i.needs && i.checked);
      const picks = chosen
        .map((i) => plan.picks[i.key])
        .filter((p): p is PlanPick => p !== undefined);
      const desc = chosen.some((i) => i.key.endsWith(':description'));
      return buildPlanBatches({
        picks,
        workDescription:
          desc && revision !== null
            ? {
                workRevision: revision,
                shorten: descriptionGap.over > 0 ? PLATFORM_LIMITS.xiaohongshu.bodyMaxChars : null,
              }
            : undefined,
        provider: choice.provider,
        model: choice.model,
        language: aiSetup.language,
        memoryMode: planUseMemory ? 'normal' : 'off',
      });
    },
    [aiSetup.choice, aiSetup.language, planItems, plan.picks, descriptionGap.over, planUseMemory],
  );

  useEffect(() => {
    if (!planOpen || (aiSetup.status !== null && aiSetup.status.consent === null)) return;
    const batches = buildBatches(workRevision);
    if (batches.length === 0) {
      setPlanCost(undefined);
      return;
    }
    let cancelled = false;
    setPlanCost(undefined);
    void Promise.all(batches.map((b) => client.ai.estimateExtract(workId, b.request)))
      .then((all) => {
        if (cancelled) return;
        const costs = all.map((res) => res.total_max_cost_usd ?? res.estimate.max_cost_usd);
        setPlanCost(
          costs.some((c) => c === null) ? null : costs.reduce<number>((a, c) => a + (c ?? 0), 0),
        );
      })
      .catch(() => {
        if (!cancelled) setPlanCost(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [planOpen, buildBatches, client, workId, aiSetup.status, workRevision]);

  const togglePlanItem = useCallback((key: string) => {
    setUnpicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const startFillAll = useCallback(() => {
    const chosen = planItems.filter((i) => i.needs && i.checked);
    if (chosen.length === 0) return;
    const involved = [...new Set(chosen.map((i) => i.platform as CreatorPlatform))];
    const wantsDescription = chosen.some((i) => i.key.endsWith(':description'));
    setPlanOpen(false);
    void (async () => {
      if (!(await saveTypedFirst(involved))) return;
      let revision: string | null = workRevision;
      if (wantsDescription) {
        revision = await flushWork();
        if (revision === null) {
          setError(af('saveFirstFailed'));
          return;
        }
      }
      const batches = buildBatches(revision);
      if (
        wantsDescription &&
        revision !== null &&
        batches.some((b) => b.slots.includes('work:description'))
      )
        descSentRef.current = { text: description, revision, jobId: null };
      clearMarks(batches.flatMap((b) => b.slots));
      await submitBatches(batches);
    })();
  }, [
    planItems,
    saveTypedFirst,
    flushWork,
    workRevision,
    buildBatches,
    clearMarks,
    submitBatches,
    setError,
  ]);

  const agreeAndGo = useCallback(() => {
    void aiSetup.agree().then((ok) => {
      if (!ok) {
        setConsentFailed(true);
        return;
      }
      const go = pendingFill;
      setPendingFill(null);
      if (go === null) return; // opened from 補齊: stay on the plan, now past the notice
      setPlanOpen(false);
      go();
    });
  }, [aiSetup, pendingFill]);

  const outcomeOf = useCallback(
    (field: PublishField): FieldOutcome | null => {
      const slot = aiFill.slots[slotOf(platform, field)];
      if (slot?.result === undefined) {
        if (
          aiFill.run?.error !== null &&
          aiFill.run?.error !== undefined &&
          aiFill.run.slots.includes(slotOf(platform, field))
        ) {
          return { key: 'failed', tone: 'bad' };
        }
        return null;
      }
      return fieldOutcome(slot.result);
    },
    [aiFill.slots, aiFill.run, platform],
  );

  /** 「用這句」: the suggestion is written as the AI job's own (kept as AI, undoable). */
  const applyCandidate = (field: 'title' | 'summary', candidate: string): void => {
    // The suggestion belongs to the job that made it, not to whatever ran last.
    const jobId = aiFill.slots[slotOf(platform, field)]?.jobId;
    const variant = activeVariant;
    if (variant === null) return;
    if (field === 'title') setVariantTitle(candidate);
    else setVariantSummary(candidate);
    if (jobId === undefined) return;
    void client.variants
      .patch(workId, platform, {
        base_revision: variant.revision,
        [field]: candidate,
        ai_job_id: jobId,
      })
      .then((next) => {
        setVariants((prev) => prev.map((v) => (v.platform === platform ? next : v)));
        setUsedSlots((prev) => ({ ...prev, [slotOf(platform, field)]: jobId }));
        setUndoneSlots((prev) =>
          Object.fromEntries(Object.entries(prev).filter(([k]) => k !== slotOf(platform, field))),
        );
      })
      .catch(() => {
        setError(af('undoFailed'));
      });
  };

  const undoField = useCallback(
    (field: PublishField) => {
      const key = slotOf(platform, field);
      const jobId = aiFill.slots[key]?.jobId ?? usedSlots[key];
      const variant = activeVariant;
      if (jobId === undefined || variant === null) return;
      void client.variants
        .undo(workId, {
          changes: [
            {
              platform,
              base_revision: variant.revision,
              ai_job_id: jobId,
              fields: [field],
            },
          ],
        })
        .then((res) => {
          const changed = res.items[0];
          if (changed?.variant != null) {
            setVariants((prev) =>
              prev.map((v) => (v.platform === platform ? (changed.variant ?? v) : v)),
            );
          } else {
            reloadVariants();
          }
          const sum = summarizeUndo(res.items, [{ platform, fields: [field] }]);
          if (sum.undone.length > 0)
            setUndoneSlots((prev) => ({ ...prev, [slotOf(platform, field)]: true }));
          else setUndoNote(noteFor(sum));
        })
        .catch(() => {
          setError(af('undoFailed'));
        });
    },
    [aiFill.slots, usedSlots, activeVariant, client, workId, platform, reloadVariants],
  );

  const changesToUndo = undoAllChanges(
    Object.fromEntries(
      Object.entries(aiFill.slots).map(([k, v]) => [
        k,
        {
          status: v.status,
          ...(v.jobId !== undefined ? { jobId: v.jobId } : {}),
          written: v.result?.status === 'written',
        },
      ]),
    ),
    { ...undoneSlots, ...keptSlots },
  );
  const undoAllCount = changesToUndo.reduce((n, c) => n + c.fields.length, 0);
  /** What the last 「全部撤銷」 or field undo left: nothing is claimed that the service did not do. */
  /** 「全部撤銷」: every field the last AI runs wrote, one platform and job at a time. */
  const undoAll = (): void => {
    setUndoNote(null);
    void (async () => {
      const revisions = new Map(variants.map((v) => [v.platform, v.revision] as const));
      const total: UndoSummary = { undone: [], kept: [], conflicted: [] };
      let failedAt = -1;
      for (const [i, change] of changesToUndo.entries()) {
        const base = revisions.get(change.platform);
        if (base === undefined) {
          total.conflicted.push(...change.fields.map((f) => slotOf(change.platform, f)));
          continue;
        }
        try {
          const res = await client.variants.undo(workId, {
            changes: [
              {
                platform: change.platform,
                base_revision: base,
                ai_job_id: change.jobId,
                fields: change.fields,
              },
            ],
          });
          const next = res.items[0]?.variant;
          if (next != null) revisions.set(change.platform, next.revision);
          const sum = summarizeUndo(res.items, [
            { platform: change.platform, fields: change.fields },
          ]);
          total.undone.push(...sum.undone);
          total.kept.push(...sum.kept);
          total.conflicted.push(...sum.conflicted);
        } catch {
          failedAt = i;
          break;
        }
      }
      // A request that did not get through leaves its fields and every later one untouched.
      if (failedAt >= 0)
        for (const rest of changesToUndo.slice(failedAt))
          total.conflicted.push(...rest.fields.map((f) => slotOf(rest.platform, f)));
      setUndoneSlots((prev) => ({
        ...prev,
        ...Object.fromEntries(total.undone.map((k) => [k, true as const])),
      }));
      setKeptSlots((prev) => ({
        ...prev,
        ...Object.fromEntries(total.kept.map((k) => [k, true as const])),
      }));
      const note = noteFor(total);
      if (failedAt >= 0) setError(af('undoFailed'));
      setUndoNote(note);
      reloadVariants();
    })();
  };

  /** The AI wrote this field, but the screen keeps what the author typed meanwhile. */
  const mineKept = (field: string): boolean => {
    if (field !== 'title' && field !== 'summary' && field !== 'tags') return false;
    return outcomeOf(field)?.key === 'written' && isFieldDirty(platform, field);
  };

  const renderAiBar = (field: PublishField): React.JSX.Element => {
    const key = slotOf(platform, field);
    const slot = aiFill.slots[key];
    const used = usedSlots[key] !== undefined && undoneSlots[key] !== true;
    const written = used || (slot?.status === 'done' && slot.result?.status === 'written');
    const candidate = slot?.result?.candidate;
    const rawUnmet =
      field !== 'cover' &&
      undoneSlots[key] !== true &&
      slot?.memoryUnmet !== undefined &&
      slot.memoryUnmet.length > 0 &&
      dismissedUnmet[key] !== (slot.jobId ?? 'none')
        ? (slot.memoryUnmet[0] ?? null)
        : null;
    const currentValue =
      field === 'title'
        ? aiValues.title
        : field === 'summary'
          ? aiValues.summary
          : field === 'tags'
            ? aiValues.tags
            : '';
    const activeUnmet =
      rawUnmet !== null && field !== 'cover' && !isUnmetResolved(rawUnmet, field, currentValue)
        ? rawUnmet
        : null;
    const platformHardLimit =
      field === 'title'
        ? PLATFORM_LIMITS[platform].titleMaxChars
        : field === 'summary'
          ? PLATFORM_LIMITS[platform].summaryMaxChars
          : field === 'tags'
            ? PLATFORM_LIMITS[platform].tagsMax
            : null;
    const unmetTargetLimit =
      activeUnmet !== null
        ? effectiveShortenTarget(activeUnmet.limit, platformHardLimit)
        : undefined;
    const useMem = fieldUseMemory[key] !== false;
    return (
      <AiFieldBar
        label={labelFor(field)}
        busy={slot?.status === 'running'}
        disabled={!online || aiSetup.choice === null || aiSetup.support !== 'yes'}
        onPress={() => {
          runField(field);
        }}
        memoryCount={field === 'cover' || !online ? 0 : workMemories.items.length}
        useMemory={useMem}
        onUseMemoryChange={
          field === 'cover'
            ? undefined
            : (next) => {
                setFieldUseMemory((prev) => ({ ...prev, [key]: next }));
              }
        }
        outcome={
          undoneSlots[key] === true
            ? null
            : used
              ? { key: 'written', tone: 'ok' }
              : mineKept(field)
                ? { key: 'written_mine_kept', tone: 'neutral' }
                : outcomeOf(field)
        }
        unmet={activeUnmet}
        unmetField={field === 'cover' ? undefined : field}
        unmetTargetLimit={unmetTargetLimit}
        onUnmetFix={
          activeUnmet !== null && field !== 'cover'
            ? () => {
                if (unmetTargetLimit !== undefined && field !== 'tags') {
                  runField(field, 'shorten', { memoryMode: 'normal', limit: unmetTargetLimit });
                } else {
                  runField(field, field === 'tags' ? 'tags' : 'optimize', { memoryMode: 'normal' });
                }
              }
            : undefined
        }
        onUnmetDismiss={
          activeUnmet !== null
            ? () => {
                setDismissedUnmet((prev) => ({ ...prev, [key]: slot?.jobId ?? 'none' }));
              }
            : undefined
        }
        onUndo={
          written && undoneSlots[key] !== true
            ? () => {
                undoField(field);
              }
            : undefined
        }
        onRetry={() => {
          runField(field);
        }}
        onUseCandidate={
          candidate !== undefined && !used && (field === 'title' || field === 'summary')
            ? () => {
                applyCandidate(field, candidate);
              }
            : undefined
        }
      />
    );
  };

  const runErrorText = (key: RunErrorKey): string => runErrorTextOf(key);

  const fillMaterialText = (): string => {
    if (aiWorkType === 'video') return [af('matVideo'), af('matTitle'), af('matTags')].join(' · ');
    if (aiWorkType === 'image')
      return [
        af('matImages', { count: Math.min(9, work?.media?.images.length ?? 0) }),
        af('matTitle'),
        af('matDescription'),
      ].join(' · ');
    return [af('matBody'), af('matTitle')].join(' · ');
  };

  // ---- the work's own description (image works on 小紅書) ----
  const descKey = slotOf('work', 'description');
  const descSlot = aiFill.slots[descKey];
  const descUndone = undoneSlots[descKey] === true;
  const descAction = descriptionAction(
    description,
    aiWorkType === 'image' ? PLATFORM_LIMITS.xiaohongshu.bodyMaxChars : null,
  );
  const runDescription = useCallback(
    (options?: { memoryMode?: WritingMemoryMode; shorten?: number | null }) => {
      const choice = aiSetup.choice;
      if (choice === null) return;
      const useMem = options?.memoryMode ?? (fieldUseMemory[descKey] === false ? 'off' : 'normal');
      if (fieldUseMemory[descKey] === false) {
        setFieldUseMemory((prev) => ({ ...prev, [descKey]: true }));
      }
      hapticSelection();
      clearMarks([descKey]);
      withConsent(() => {
        void (async () => {
          // The description is the text on screen: save it, then write against that revision.
          const revision = await flushWork();
          if (revision === null) {
            setError(af('saveFirstFailed'));
            return;
          }
          const shorten =
            options?.shorten !== undefined
              ? options.shorten
              : descAction.kind === 'shorten'
                ? descAction.limit
                : null;
          const request = buildDescriptionRequest({
            platform,
            workRevision: revision,
            hasText: description.trim() !== '',
            shorten,
            provider: choice.provider,
            model: choice.model,
            language: aiSetup.language,
            memoryMode: useMem,
          });
          descSentRef.current = { text: description, revision, jobId: null };
          await submitBatches([{ request, slots: [descKey] }]);
        })();
      });
    },
    [
      aiSetup.choice,
      aiSetup.language,
      platform,
      description,
      descAction.kind,
      descAction.limit,
      fieldUseMemory,
      submitBatches,
      withConsent,
      clearMarks,
      flushWork,
      setError,
      descKey,
    ],
  );

  const undoDescription = useCallback(() => {
    const before = descSlot?.beforeWork;
    if (before === undefined) return;
    void (async () => {
      // Typed text not saved yet goes in first; if that makes the AI's write no longer the
      // latest, undoing would undo the typing too, so the history is the way.
      const current = await flushWork();
      if (current === null) {
        setError(af('saveFirstFailed'));
        return;
      }
      if (!canUndoWorkWrite(current, descSlot?.result?.revision_id)) {
        openHistory();
        return;
      }
      try {
        await client.works.restore(workId, before, { base_revision: current });
        setUndoneSlots((prev) => ({ ...prev, [descKey]: true }));
        reloadWork();
      } catch {
        setError(af('undoFailed'));
      }
    })();
  }, [descSlot, client, workId, flushWork, openHistory, reloadWork, setError, descKey]);

  const [adopted, setAdopted] = useState<{ jobId: string; before: string; after: string } | null>(
    null,
  );
  const descCandidate = descSlot?.result?.candidate;
  const descJob = descSlot?.jobId;
  // The first job to show for a request just sent is that request's: bound once, never moved.
  if (descJob !== undefined && descSentRef.current !== null && descSentRef.current.jobId === null)
    descSentRef.current.jobId = descJob;
  const useDescriptionCandidate = (): void => {
    if (descCandidate === undefined || descJob === undefined || applyDescription === undefined)
      return;
    const check = candidateCheck(descSentRef.current, descJob, {
      text: description,
      revision: workRevision,
      unsaved: descriptionUnsaved === true,
    });
    if (check !== 'ok') {
      setError(af(check === 'stale' ? 'candidateStale' : 'candidateUnknown'));
      return;
    }
    void applyDescription(descCandidate, descJob).then((res) => {
      if (res.status === 'ok') {
        setAdopted({ jobId: descJob, before: res.before, after: res.after });
        setUndoneSlots((prev) =>
          Object.fromEntries(Object.entries(prev).filter(([k]) => k !== descKey)),
        );
      } else setError(af(res.status === 'conflict' ? 'candidateStale' : 'applyFailed'));
    });
  };
  const undoAdopted = (): void => {
    if (adopted === null) return;
    if (!canUndoWorkWrite(workRevision, adopted.after)) {
      openHistory();
      return;
    }
    void client.works
      .restore(workId, adopted.before, { base_revision: adopted.after })
      .then(() => {
        setUndoneSlots((prev) => ({ ...prev, [descKey]: true }));
        reloadWork();
      })
      .catch(() => {
        setError(af('undoFailed'));
      });
  };

  const renderDescriptionBar = (): React.JSX.Element => {
    const slot = descSlot;
    const candidateUsed = adopted !== null && descJob === adopted.jobId && !descUndone;
    const written = slot?.status === 'done' && slot.result?.status === 'written' && !descUndone;
    // Undoing here restores the whole work as it was: only direct while nothing came after.
    const direct = canUndoWorkWrite(workRevision, slot?.result?.revision_id);
    const rawUnmet =
      !descUndone &&
      slot?.memoryUnmet !== undefined &&
      slot.memoryUnmet.length > 0 &&
      dismissedUnmet[descKey] !== (slot.jobId ?? 'none')
        ? (slot.memoryUnmet[0] ?? null)
        : null;
    const activeUnmet =
      rawUnmet !== null && !isUnmetResolved(rawUnmet, 'summary', description) ? rawUnmet : null;
    const platformHardLimit =
      aiWorkType === 'image' ? PLATFORM_LIMITS.xiaohongshu.bodyMaxChars : null;
    const unmetTargetLimit =
      activeUnmet !== null
        ? effectiveShortenTarget(activeUnmet.limit, platformHardLimit)
        : undefined;
    const useMem = fieldUseMemory[descKey] !== false;
    return (
      <AiFieldBar
        note={descAction.rewritesDraft ? af('descRewrites') : af('descShared')}
        label={
          descAction.kind === 'fill'
            ? af('btnFill')
            : descAction.kind === 'shorten'
              ? af('btnShorten', { limit: descAction.limit ?? 0 })
              : af('btnOptimize', { field: af('descLabel') })
        }
        busy={slot?.status === 'running'}
        disabled={!online || aiSetup.choice === null || aiSetup.support !== 'yes'}
        onPress={() => {
          runDescription();
        }}
        memoryCount={online ? workMemories.items.length : 0}
        useMemory={useMem}
        onUseMemoryChange={(next) => {
          setFieldUseMemory((prev) => ({ ...prev, [descKey]: next }));
        }}
        outcome={
          descUndone
            ? null
            : candidateUsed
              ? { key: 'written', tone: 'ok' }
              : slot?.result === undefined
                ? null
                : fieldOutcome(slot.result)
        }
        unmet={activeUnmet}
        unmetField="summary"
        unmetTargetLimit={unmetTargetLimit}
        onUnmetFix={
          activeUnmet !== null
            ? () => {
                runDescription({ memoryMode: 'normal', shorten: unmetTargetLimit ?? null });
              }
            : undefined
        }
        onUnmetDismiss={
          activeUnmet !== null
            ? () => {
                setDismissedUnmet((prev) => ({ ...prev, [descKey]: slot?.jobId ?? 'none' }));
              }
            : undefined
        }
        onUndo={
          candidateUsed
            ? undoAdopted
            : written
              ? direct
                ? undoDescription
                : openHistory
              : undefined
        }
        undoLabel={
          candidateUsed
            ? canUndoWorkWrite(workRevision, adopted.after)
              ? undefined
              : af('btnHistory')
            : written && !direct
              ? af('btnHistory')
              : undefined
        }
        onRetry={() => {
          runDescription();
        }}
        onUseCandidate={
          descCandidate !== undefined && applyDescription !== undefined && !candidateUsed
            ? useDescriptionCandidate
            : undefined
        }
      />
    );
  };

  /**
   * The AI button (and undo) under a publish-check row (QC-274): the same bars as the adapt
   * page. A row that is already fine shows one only to undo what the AI just wrote there.
   */
  const renderFixFor = (
    id: string,
    level: string,
    placeholders?: number,
  ): React.JSX.Element | null => {
    const field = id === 'title' || id === 'summary' || id === 'tags' || id === 'cover' ? id : null;
    const bar = fixBarFor({
      id,
      level,
      hasWorkDescription: hasWorkDescription(platform),
      canCover,
      placeholders,
      ran:
        field === null
          ? descSlot !== undefined
          : aiFill.slots[slotOf(platform, field)] !== undefined ||
            usedSlots[slotOf(platform, field)] !== undefined,
    });
    if (bar === null) return null;
    return bar === 'description' ? renderDescriptionBar() : renderAiBar(bar);
  };

  return {
    renderFixFor,
    undoAllCount,
    undoAll,
    undoNote,
    dismissUndoNote: () => {
      setUndoNote(null);
    },
    videoAsk,
    confirmVideo,
    cancelVideo,
    aiSetup,
    workMemories,
    planUseMemory,
    setPlanUseMemory,
    aiFill,
    planOpen,
    setPlanOpen,
    setPendingFill,
    consentFailed,
    missing,
    fillCount,
    onlySharedLeft,
    othersNeed,
    canCover,
    platformStates,
    planItems,
    planScope: scope,
    setPlanScope: setScope,
    togglePlanItem,
    planCost,
    renderDescriptionBar,
    fillMaterialText,
    agreeAndGo,
    withConsent,
    startFillAll,
    renderAiBar,
    runErrorText,
  };
}
