import type { CreatorHubClient } from '@qiu-creator/api-client';
import type {
  Platform as CreatorPlatform,
  PublishField,
  VariantView,
  WorkDetail,
} from '@qiu-creator/contracts';
import React, { useCallback, useMemo, useState } from 'react';
import { AiFieldBar, type PlanRow } from '../components/AiFillParts';
import { af } from '../i18n/aiFill';
import {
  buildFieldRequest,
  buildFillAllRequest,
  fieldAction,
  fieldOutcome,
  missingFields,
  type FieldOutcome,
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
}

/**
 * Everything the adapt page needs for its AI buttons and 「AI 補齊」 (QC-274),
 * kept out of the screen: choosing the model, the first-use notice, sending,
 * following the job, results and undo.
 */
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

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
    (field: PublishField): string => {
      if (field === 'title') return af('fieldTitle');
      if (field === 'summary')
        return platform === 'wechat_mp' ? af('fieldSummaryMp') : af('fieldSummary');
      if (field === 'tags') return af('fieldTags');
      return af('fieldCover');
    },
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

  const missing = useMemo(
    () => missingFields(fillRules, platform, aiValues, aiWorkType),
    [platform, aiValues, aiWorkType],
  );

  const planRows: PlanRow[] = missing.map((f) => ({
    key: f,
    label: capitalize(fieldWords(f)),
    why:
      actionFor(f).kind === 'shorten'
        ? af('btnShorten', { limit: actionFor(f).limit ?? 0 })
        : f === 'cover'
          ? af('btnCoverPick')
          : af('btnFill'),
  }));

  const startFillAll = useCallback(() => {
    const choice = aiSetup.choice;
    if (choice === null) return;
    const request = buildFillAllRequest({
      targets: [{ platform, fields: missing }],
      provider: choice.provider,
      model: choice.model,
      language: aiSetup.language,
    });
    if (request === null) return;
    setPlanOpen(false);
    void aiFill.submit(
      request,
      missing.map((f) => slotOf(platform, f)),
    );
  }, [aiSetup.choice, aiSetup.language, missing, platform, aiFill]);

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

  return {
    aiSetup,
    aiFill,
    planOpen,
    setPlanOpen,
    setPendingFill,
    consentFailed,
    missing,
    planRows,
    fillMaterialText,
    agreeAndGo,
    withConsent,
    startFillAll,
    renderAiBar,
    runErrorText,
  };
}
