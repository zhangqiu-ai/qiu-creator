import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  Platform as CreatorPlatform,
  PublishField,
  VariantView,
  WorkDetail,
} from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AiFieldBar, type PlanItem } from '../components/AiFillParts';
import { af } from '../i18n/aiFill';
import {
  buildFieldRequest,
  buildDescriptionRequest,
  buildFillAllRequest,
  fieldAction,
  fieldOutcome,
  missingFields,
  platformState,
  type FieldOutcome,
  type PlatformValues,
  type FillKind,
  type RunErrorKey,
} from './aiFill';
import { fillRules } from './aiFillRules';
import { hapticSelection } from './haptics';
import { slotOf, useAiFill } from './useAiFill';
import { useAiFillSetup } from './useAiFillSetup';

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
    variants,
    platforms,
    description,
    workRevision,
    reloadWork,
  } = input;

  // AI filling of the adapted fields (QC-274)
  const aiSetup = useAiFillSetup(client, active, workId, online);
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
  /** Suggestions the user took with 「用這句」: written as the job's, so undoable like a fill. */
  const [usedSlots, setUsedSlots] = useState<Record<string, true>>({});
  const aiWorkType = work?.type ?? 'article';

  const aiValues = useMemo(
    () => ({
      title: variantTitle,
      summary: variantSummary,
      tags: variantTagsText.split(/[\s,，、#]+/u).filter((x) => x !== ''),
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
          return af('btnCoverPick');
        case 'cover_change':
          return af('btnCoverChange');
      }
    },
    [actionFor, fieldWords],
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

  const runField = useCallback(
    (field: PublishField, kind?: FillKind) => {
      const choice = aiSetup.choice;
      if (choice === null) return;
      const action = actionFor(field);
      const request = buildFieldRequest({
        platform,
        field,
        kind: kind ?? action.kind,
        provider: choice.provider,
        model: choice.model,
        language: aiSetup.language,
        limit: action.limit,
      });
      setUndoneSlots((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([k]) => k !== slotOf(platform, field))),
      );
      hapticSelection();
      withConsent(() => {
        void aiFill.submit(request, [slotOf(platform, field)]);
      });
    },
    [aiSetup.choice, aiSetup.language, actionFor, platform, aiFill, withConsent],
  );

  // A work with no picture has nothing to pick a cover from.
  const canCover = aiWorkType === 'video' || (work?.media?.images.length ?? 0) > 0;
  /** Image works on 小紅書: the post's text is the work's own description. */
  const hasWorkDescription = (p: CreatorPlatform): boolean =>
    aiWorkType === 'image' && p === 'xiaohongshu';
  const descriptionEmpty = description.trim() === '';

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
    const extra = hasWorkDescription(p) && descriptionEmpty ? 1 : 0;
    const count = st.fields.length + extra;
    let status: string;
    if (count === 0) status = af('statusDone');
    else if (count > 1) status = af('statusMany', { count });
    else if (st.only === undefined) status = af('statusMissing', { field: af('descLabel') });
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
  const fillCount = missing.length + (hasWorkDescription(platform) && descriptionEmpty ? 1 : 0);
  const othersNeed = platformStates.some((x) => x.platform !== platform && x.todo);

  // ---- the plan sheet: scope, ticks, cost ----
  const [scope, setScope] = useState<'one' | 'all'>('one');
  const [unpicked, setUnpicked] = useState<ReadonlySet<string>>(new Set());
  const [planCost, setPlanCost] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!planOpen) return;
    setScope('one');
    setUnpicked(new Set());
  }, [planOpen]);

  const planItems: PlanItem[] = useMemo(() => {
    const out: PlanItem[] = [];
    const ps = scope === 'all' ? platforms : [platform];
    for (const p of ps) {
      const values = valuesOf(p);
      const lack = new Set<string>(missingFields(fillRules, p, values, aiWorkType, canCover));
      if (hasWorkDescription(p) && descriptionEmpty) lack.add('description');
      const order: string[] = ['title'];
      if (hasWorkDescription(p)) order.push('description');
      if (fillRules.hasSummary(p)) order.push('summary');
      order.push('tags');
      if (canCover) order.push('cover');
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
        else if (field === 'cover') say = af('planCoverRow');
        else if (field === 'description')
          say = aiWorkType === 'image' ? af('planWriteImages') : af('planWriteBody');
        else say = af('planWrite');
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
    return out;
  }, [scope, platforms, platform, valuesOf, aiWorkType, canCover, descriptionEmpty, unpicked]);

  const buildPlanRequest = useCallback(() => {
    const choice = aiSetup.choice;
    if (choice === null) return null;
    const chosen = planItems.filter((i) => i.needs && i.checked);
    const byPlatform = new Map<CreatorPlatform, PublishField[]>();
    let desc = false;
    for (const item of chosen) {
      const field = item.key.slice(item.platform.length + 1);
      if (field === 'description') {
        desc = true;
        continue;
      }
      byPlatform.set(item.platform as CreatorPlatform, [
        ...(byPlatform.get(item.platform as CreatorPlatform) ?? []),
        field as PublishField,
      ]);
    }
    const request = buildFillAllRequest({
      targets: [...byPlatform].map(([p, fields]) => ({ platform: p, fields })),
      workDescription: desc && workRevision !== null ? { workRevision } : undefined,
      provider: choice.provider,
      model: choice.model,
      language: aiSetup.language,
    });
    if (request === null) return null;
    const slots = chosen.map((i) =>
      i.key.endsWith(':description') ? slotOf('work', 'description') : i.key,
    );
    return { request, slots };
  }, [aiSetup.choice, aiSetup.language, planItems, workRevision]);

  useEffect(() => {
    if (!planOpen || (aiSetup.status !== null && aiSetup.status.consent === null)) return;
    const built = buildPlanRequest();
    if (built === null) {
      setPlanCost(undefined);
      return;
    }
    let cancelled = false;
    setPlanCost(undefined);
    void client.ai
      .estimateExtract(workId, built.request)
      .then((res) => {
        if (!cancelled) setPlanCost(res.total_max_cost_usd ?? res.estimate.max_cost_usd);
      })
      .catch(() => {
        if (!cancelled) setPlanCost(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [planOpen, buildPlanRequest, client, workId, aiSetup.status]);

  const togglePlanItem = useCallback((key: string) => {
    setUnpicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const startFillAll = useCallback(() => {
    const built = buildPlanRequest();
    if (built === null) return;
    setPlanOpen(false);
    void aiFill.submit(built.request, built.slots);
  }, [buildPlanRequest, aiFill]);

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
    const run = aiFill.run;
    const variant = activeVariant;
    if (variant === null) return;
    if (field === 'title') setVariantTitle(candidate);
    else setVariantSummary(candidate);
    if (run === null || run.jobId === null) return;
    void client.variants
      .patch(workId, platform, {
        base_revision: variant.revision,
        [field]: candidate,
        ai_job_id: run.jobId,
      })
      .then((next) => {
        setVariants((prev) => prev.map((v) => (v.platform === platform ? next : v)));
        setUsedSlots((prev) => ({ ...prev, [slotOf(platform, field)]: true }));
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
      const run = aiFill.run;
      const variant = activeVariant;
      if (run === null || run.jobId === null || variant === null) return;
      void client.variants
        .undo(workId, {
          changes: [
            {
              platform,
              base_revision: variant.revision,
              ai_job_id: run.jobId,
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
          setUndoneSlots((prev) => ({ ...prev, [slotOf(platform, field)]: true }));
        })
        .catch(() => {
          setError(af('undoFailed'));
        });
    },
    [aiFill.run, activeVariant, client, workId, platform, reloadVariants],
  );

  const renderAiBar = (field: PublishField): React.JSX.Element => {
    const slot = aiFill.slots[slotOf(platform, field)];
    const used =
      usedSlots[slotOf(platform, field)] === true && undoneSlots[slotOf(platform, field)] !== true;
    const written = used || (slot?.status === 'done' && slot.result?.status === 'written');
    const candidate = slot?.result?.candidate;
    return (
      <AiFieldBar
        label={labelFor(field)}
        busy={slot?.status === 'running'}
        disabled={!online || aiSetup.choice === null || aiSetup.support !== 'yes'}
        onPress={() => {
          runField(field);
        }}
        outcome={used ? { key: 'written', tone: 'ok' } : outcomeOf(field)}
        onUndo={
          written && undoneSlots[slotOf(platform, field)] !== true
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

  const runErrorText = (key: RunErrorKey): string => {
    switch (key) {
      case 'no_material':
        return af('errNoMaterial');
      case 'no_vision':
        return af('errNoVision');
      case 'revision_conflict':
        return af('errConflict');
      case 'no_key':
        return af('errNoKey');
      case 'consent':
        return af('errConsent');
      case 'budget':
        return af('errBudget');
      case 'timeout':
        return af('errTimeout');
      case 'offline':
        return af('errOffline');
      case 'old_mac':
        return af('errOldMac');
      case 'other':
        return af('errOther');
    }
  };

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
  const descSlot = aiFill.slots[slotOf('work', 'description')];
  const [descUndone, setDescUndone] = useState(false);
  const runDescription = useCallback(() => {
    const choice = aiSetup.choice;
    if (choice === null || workRevision === null) return;
    const request = buildDescriptionRequest({
      platform,
      workRevision,
      hasText: description.trim() !== '',
      provider: choice.provider,
      model: choice.model,
      language: aiSetup.language,
    });
    setDescUndone(false);
    hapticSelection();
    withConsent(() => {
      void aiFill.submit(request, [slotOf('work', 'description')]);
    });
  }, [aiSetup.choice, aiSetup.language, workRevision, platform, description, aiFill, withConsent]);

  const undoDescription = useCallback(() => {
    const before = aiFill.run?.beforeWork;
    if (before === undefined || workRevision === null) return;
    void client.works
      .restore(workId, before, { base_revision: workRevision })
      .then(() => {
        setDescUndone(true);
        reloadWork();
      })
      .catch(() => {
        setError(af('undoFailed'));
      });
  }, [aiFill.run, client, workId, workRevision, reloadWork, setError]);

  const renderDescriptionBar = (): React.JSX.Element => {
    const slot = descSlot;
    const written = slot?.status === 'done' && slot.result?.status === 'written' && !descUndone;
    return (
      <AiFieldBar
        label={descriptionEmpty ? af('btnFill') : af('btnOptimize', { field: af('descLabel') })}
        busy={slot?.status === 'running'}
        disabled={!online || aiSetup.choice === null || aiSetup.support !== 'yes'}
        onPress={runDescription}
        outcome={descUndone ? null : slot?.result === undefined ? null : fieldOutcome(slot.result)}
        onUndo={written ? undoDescription : undefined}
        onRetry={runDescription}
      />
    );
  };

  return {
    aiSetup,
    aiFill,
    planOpen,
    setPlanOpen,
    setPendingFill,
    consentFailed,
    missing,
    fillCount,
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
