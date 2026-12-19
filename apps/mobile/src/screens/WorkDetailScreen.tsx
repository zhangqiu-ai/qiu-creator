import type {
  AssetRecord,
  Platform as CreatorPlatform,
  Publication,
  PublishAccount,
  VariantView,
  WorkDetail,
} from '@qiu-creator/contracts';
import { imagesLimit, isUntitled, PLATFORM_LIMITS, publishCopy } from '@qiu-creator/contracts';
import { buildPreviewModel, deriveWorkVariantBody } from '@qiu-creator/platform-preview';
import type { WechatThemeId } from '@qiu-creator/platform-preview/wechat';
import { Image } from 'expo-image';
import { Stack, useNavigation, usePreventRemove, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AiCompanion } from '../components/AiCompanion';
import { AiImageStudioModal } from '../components/AiImageStudioModal';
import { BrowserDraftCard } from '../components/BrowserDraftCard';
import { CoverPickerSheet } from '../components/CoverPickerSheet';
import { EmptyState } from '../components/EmptyState';
import { ImageLightboxModal, type LightboxItem } from '../components/ImageLightboxModal';
import { InsertAssetModal } from '../components/InsertAssetModal';
import { MarkdownToolbar } from '../components/MarkdownToolbar';
import { PublishChecklistCard, type ChecklistJumpField } from '../components/PublishChecklistCard';
import { RevisionHistorySheet } from '../components/RevisionHistorySheet';
import { CopyButton, PublishCopyCard } from '../components/CopyButton';
import { AdaptBottomBar, AdaptCard, AdaptPlatformRow, TagPills } from '../components/AdaptParts';
import { SegmentedControl } from '../components/SegmentedControl';
import { StatusBadge, WorkTypeBadge } from '../components/StatusBadge';
import { SymbolIcon } from '../components/SymbolIcon';
import { useAwayMedia } from '../components/useAwayMedia';
import { VideoPlayerModal } from '../components/VideoPlayerModal';
import { VisualMarkdownView } from '../components/VisualMarkdownView';
import { WechatPreviewWebView } from '../components/WechatPreviewWebView';
import { WechatUploadStepper } from '../components/WechatUploadStepper';
import { WorkAssetsStrip } from '../components/WorkAssetsStrip';
import { WorkMetaSheet } from '../components/WorkMetaSheet';
import { useLocale, t, type MessageKey } from '../i18n';
import { ApiError, formatApiError } from '../lib/client';
import { browserPlatform } from '../lib/browserDraft';
import { referenceLines } from '../lib/referenceChanges';
import { coverAspectRatioLabel, defaultAspectRatioForPlatform } from '../lib/coverHelpers';
import { countChars, formatRelativeTime, platformLabel, platformsForWorkType } from '../lib/format';
import {
  hapticError,
  hapticLight,
  hapticSelection,
  hapticSuccess,
  hapticWarning,
} from '../lib/haptics';
import {
  imageMarkdown,
  renameBodyHeading,
  displayBody,
  joinFrontMatter,
  splitFrontMatter,
} from '../lib/markdown';
import {
  applyMarkdownFormat,
  type MarkdownFormatAction,
  type TextSelection,
} from '../lib/markdownFormatting';
import {
  clearOfflineDraft,
  flushOfflineDrafts,
  getOfflineDraft,
  saveOfflineDraft,
  type OfflineDraft,
} from '../lib/offlineDrafts';
import {
  EMPTY_WORK_MEDIA_BUNDLE,
  loadWorkMediaBundle,
  rewriteWorkMediaBundleOrigin,
  workMediaForRoute,
  type ResolvedWorkAsset,
  type WorkMediaBundle,
} from '../lib/workMedia';
import { AiFieldBar, AiFillSheet } from '../components/AiFillParts';
import { ImageGrid, MediaCard, VideoAskSheet, VideoCard } from '../components/CreateMediaParts';
import {
  AiBriefCard,
  AiDocSheet,
  AiDocStatus,
  AiNoteLine,
  AiPendingLine,
} from '../components/CreateParts';
import { UnmetNotice } from '../components/WritingMemoryParts';
import { effectiveShortenTarget, isUnmetResolved } from '../lib/memoryUi';
import { VideoFrameCover } from '../components/VideoFrameCover';
import { isLanUrl, isLoopbackUrl } from '../lib/endpointRouter';
import { af } from '../i18n/aiFill';
import {
  buildDraftRequest,
  canUndoWorkWrite,
  emptyWorkFields,
  fieldOutcome,
  parseTags,
  writtenChars,
  adoptFailure,
  type DocLength,
} from '../lib/aiFill';
import { copySourceOf, copyTexts, usesWorkDescription } from '../lib/copyField';
import { useAdaptAi } from '../lib/useAdaptAi';
import {
  applyPlan,
  ESTIMATE_DEBOUNCE_MS,
  reloadPlan,
  stillClean,
  type DocText,
} from '../lib/docSync';
import { useCreateAi } from '../lib/useCreateAi';
import { useVariantDrafts } from '../lib/useVariantDrafts';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

type Stage = 'create' | 'adapt' | 'publish';
type EditorMode = 'visual' | 'source';

export interface WorkDetailScreenProps {
  workId: string;
  onBack?: () => void;
  showInlineHeader?: boolean;
}

export function WorkDetailScreen({
  workId,
  onBack,
  showInlineHeader = false,
}: WorkDetailScreenProps): React.JSX.Element {
  const { width } = useWindowDimensions();
  const isPad = width >= 768;
  const insets = useSafeAreaInsets();
  const router = useRouter();

  useLocale();
  const { client, status, changeEpoch, activeServerUrl } = useSession();
  const { theme } = useTheme();
  const { colors, v2 } = theme;

  const stageOptions: readonly { value: Stage; label: string }[] = [
    { value: 'create', label: t('mobile.stageCreate') },
    { value: 'adapt', label: t('mobile.stageAdapt') },
    { value: 'publish', label: t('mobile.stagePublish') },
  ];

  const [stage, setStage] = useState<Stage>('create');
  const [work, setWork] = useState<WorkDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Stage 1: Create (Visual & Source Markdown editor)
  const [titleDraft, setTitleDraft] = useState('');
  const [frontMatter, setFrontMatter] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [tagsEditing, setTagsEditing] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>('visual');
  const [dirty, setDirty] = useState(false);
  // The description input is rebuilt when its text is replaced from outside (an AI write or its
  // undo): iOS keeps the old height of a non-scrolling multiline input otherwise.
  const [descEpoch, setDescEpoch] = useState(0);
  const descTypedRef = useRef('');
  const [saving, setSaving] = useState(false);
  const [saveStateKey, setSaveStateKey] = useState<MessageKey>('mobile.saveSynced');
  const [aiOpen, setAiOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [metaSheetOpen, setMetaSheetOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverPickerPlatform, setCoverPickerPlatform] = useState<CreatorPlatform | null>(null);
  const [aiImageStudioOpen, setAiImageStudioOpen] = useState(false);
  const [pendingOfflineDraft, setPendingOfflineDraft] = useState<OfflineDraft | null>(null);
  const [hasLocalOfflineDraft, setHasLocalOfflineDraft] = useState(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodySelectionRef = useRef<TextSelection>({ start: 0, end: 0 });
  // What the editor holds, and what it was last saved or loaded as: the service's own
  // writes (AI) are weighed against these so nothing typed is replaced silently.
  const localTextRef = useRef<DocText>({ title: '', frontMatter: '', body: '' });
  const baseTextRef = useRef<DocText>({ title: '', frontMatter: '', body: '' });
  const baseLoadedRef = useRef(false);
  const flushingDraftsRef = useRef(false);
  const prevStatusRef = useRef(status);

  // Work assets, signed URLs, Lightbox & Insert modal
  const [loadedMedia, setMediaBundle] = useState<WorkMediaBundle>(EMPTY_WORK_MEDIA_BUNDLE);
  const { enrolled, away } = useAwayMedia();
  const mediaBundle = useMemo(
    () => (enrolled ? workMediaForRoute(loadedMedia, away) : loadedMedia),
    [loadedMedia, enrolled, away],
  );
  const [mediaLoading, setMediaLoading] = useState(false);
  const [insertModalOpen, setInsertModalOpen] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    visible: boolean;
    items: LightboxItem[];
    initialIndex: number;
  }>({ visible: false, items: [], initialIndex: 0 });
  const [videoPlayerState, setVideoPlayerState] = useState<{
    visible: boolean;
    uri: string | null;
    title: string;
    duration: number | null;
    loading: boolean;
    error: string | null;
  }>({
    visible: false,
    uri: null,
    title: '',
    duration: null,
    loading: false,
    error: null,
  });
  const mediaReqSeqRef = useRef(0);
  const videoReqSeqRef = useRef(0);

  useEffect(() => {
    setMediaBundle((prev) => rewriteWorkMediaBundleOrigin(prev, activeServerUrl));
  }, [activeServerUrl]);

  // Stage 2: Adapt (4-platform variants)
  const [platform, setPlatform] = useState<CreatorPlatform>('xiaohongshu');
  const workType = work?.type;
  useEffect(() => {
    if (workType === undefined) return;
    const allowed = platformsForWorkType(workType);
    if (!allowed.includes(platform)) setPlatform(allowed[0] ?? 'xiaohongshu');
  }, [workType, platform]);
  const [variants, setVariants] = useState<VariantView[]>([]);
  const [variantSaving, setVariantSaving] = useState(false);
  const [variantSavedNote, setVariantSavedNote] = useState<{
    kind: 'saved' | 'cover';
    platform: CreatorPlatform;
  } | null>(null);

  // Stage 3: Publish (Preview + Publish Checklist + WeChat Draft Delivery)
  const [publishAccounts, setPublishAccounts] = useState<PublishAccount[]>([]);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [sendingDraft, setSendingDraft] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [stepperDismissed, setStepperDismissed] = useState(false);

  const refreshMedia = useCallback(
    async (detail: WorkDetail, variantList: readonly VariantView[]) => {
      const seq = mediaReqSeqRef.current + 1;
      mediaReqSeqRef.current = seq;
      setMediaLoading(true);
      try {
        const bundle = await loadWorkMediaBundle(client, detail, variantList, {
          previews: enrolled,
        });
        if (mediaReqSeqRef.current === seq) {
          setMediaBundle(bundle);
        }
      } catch {
        // Non-fatal: keep existing bundle or empty fallback
      } finally {
        if (mediaReqSeqRef.current === seq) {
          setMediaLoading(false);
        }
      }
    },
    [client, enrolled],
  );

  localTextRef.current = { title: titleDraft, frontMatter, body: bodyDraft };
  const docOf = (detail: WorkDetail): DocText => {
    const split = splitFrontMatter(detail.markdown);
    return { title: detail.title, frontMatter: split.frontMatter, body: split.bodyContent };
  };

  const loadWork = useCallback(
    async (propagate = false) => {
      try {
        const [detail, variantList] = await Promise.all([
          client.works.get(workId),
          client.variants.list(workId),
        ]);
        const split = splitFrontMatter(detail.markdown);
        const server: DocText = {
          title: detail.title,
          frontMatter: split.frontMatter,
          body: split.bodyContent,
        };
        // Whatever the user typed since the last save stays; only what they did not touch
        // follows the service. A service change to something they did touch keeps the old
        // revision, so the next save comes back as a conflict and they choose.
        // Before the first load there is nothing of the user's to protect: the service's text is it.
        const plan = baseLoadedRef.current
          ? reloadPlan(localTextRef.current, baseTextRef.current, server)
          : ({ title: 'server', text: 'server', adopt: true } as const);
        const next = applyPlan(plan, localTextRef.current, server);
        if (plan.adopt) {
          setWork(detail);
          baseTextRef.current = server;
          baseLoadedRef.current = true;
        }
        // What the editor will hold, known now: a second load that starts before the next render
        // must weigh against this, not against the text from before.
        localTextRef.current = next;
        setTitleDraft(next.title);
        setFrontMatter(next.frontMatter);
        setBodyDraft(next.body);
        setDirty(!stillClean(next, server));
        setSaveStateKey(
          plan.title === 'server' && plan.text === 'server'
            ? 'mobile.saveSynced'
            : 'mobile.saveUnsaved',
        );
        setVariants(variantList.items);
        setError(null);
        void refreshMedia(detail, variantList.items);

        // Check for any local unsynced offline draft for this work
        const localDraft = await getOfflineDraft(workId);
        if (localDraft !== null) {
          if (localDraft.title !== detail.title || localDraft.body !== detail.markdown) {
            setPendingOfflineDraft(localDraft);
            setHasLocalOfflineDraft(true);
          } else {
            await clearOfflineDraft(workId);
            setPendingOfflineDraft(null);
            setHasLocalOfflineDraft(false);
          }
        } else {
          setPendingOfflineDraft(null);
          setHasLocalOfflineDraft(false);
        }
      } catch (err) {
        setError(formatApiError(err));
        if (propagate) throw err;
      } finally {
        setLoading(false);
      }
    },
    [client, workId, refreshMedia],
  );

  const loadPublishing = useCallback(async () => {
    try {
      const [accountsRes, workPubsRes] = await Promise.all([
        client.publishing.accounts(),
        client.publishing.forWork(workId),
      ]);
      setPublishAccounts(accountsRes.items);
      setPublications(workPubsRes.items);
    } catch {
      // Non-fatal: publishing requires owner token; keep UI graceful
    }
  }, [client, workId]);

  useEffect(() => {
    setLoading(true);
    void loadWork();
  }, [loadWork]);

  useEffect(() => {
    if (stage === 'publish') {
      void loadPublishing();
    }
  }, [stage, loadPublishing, changeEpoch]);

  // Reload work on remote changes if user isn't mid-edit
  useEffect(() => {
    if (changeEpoch === 0 || dirty) return;
    void loadWork();
  }, [changeEpoch, dirty, loadWork]);

  // Sync variant form fields whenever active platform or variants list changes
  const activeVariant = useMemo(
    () => variants.find((v) => v.platform === platform) ?? null,
    [variants, platform],
  );

  useEffect(() => {
    setVariantSavedNote(null);
  }, [platform]);
  // The text of the fields as typed this instant: 複製 reads it when pressed, because a tap a
  // moment after a keystroke (or inside a pinyin composition) can land before the re-render.
  const liveFields = useRef({ title: '', summary: '', tags: '', description: '' });
  const {
    variantTitle,
    setVariantTitle,
    variantSummary,
    setVariantSummary,
    variantTagsText,
    flushDrafts,
    savedVariant,
    inputEpoch,
    isFieldDirty,
    typeVariantTitle,
    typeVariantSummary,
    typeVariantTagsText,
    hasUnsavedDrafts,
    unsavedPlatforms,
  } = useVariantDrafts({
    client,
    workId,
    variants,
    setVariants,
    platform,
    hasSummary: (p) => PLATFORM_LIMITS[p].summaryMaxChars !== null,
  });

  liveFields.current = {
    title: variantTitle,
    summary: variantSummary,
    tags: variantTagsText,
    description: bodyDraft,
  };
  const typeTitleLive = (next: string) => {
    liveFields.current.title = next;
    typeVariantTitle(next);
  };
  const typeSummaryLive = (next: string) => {
    liveFields.current.summary = next;
    typeVariantSummary(next);
  };
  const typeTagsLive = (next: string) => {
    liveFields.current.tags = next;
    typeVariantTagsText(next);
  };

  const {
    aiSetup,
    workMemories: adaptMemories,
    planUseMemory,
    setPlanUseMemory,
    aiFill,
    planOpen,
    setPlanOpen,
    setPendingFill,
    consentFailed,
    fillCount,
    othersNeed,
    canCover,
    platformStates,
    planItems,
    planScope,
    setPlanScope,
    togglePlanItem,
    planCost,
    renderDescriptionBar,
    fillMaterialText,
    agreeAndGo,
    withConsent,
    startFillAll,
    renderAiBar,
    renderFixFor,
    undoAllCount,
    undoAll,
    undoNote,
    dismissUndoNote,
    onlySharedLeft,
    runErrorText,
    videoAsk: adaptVideoAsk,
    confirmVideo: confirmAdaptVideo,
    cancelVideo: cancelAdaptVideo,
  } = useAdaptAi({
    client,
    workId,
    work,
    online: status === 'online',
    active: stage === 'adapt' || stage === 'publish',
    platform,
    activeVariant,
    variantTitle,
    variantSummary,
    variantTagsText,
    setVariants,
    setVariantTitle,
    setVariantSummary,
    setError,
    descriptionUnsaved: dirty,
    applyDescription: async (text, jobId) => {
      if (work === null || dirty) return { status: 'conflict' };
      const before = work.current_revision_id;
      try {
        // The AI's own write (an ai_accepted revision, as Mac does it): undoable, named in history.
        const next = await client.works.patch(work.id, {
          base_revision: before,
          description: text,
          ai_job_id: jobId,
        });
        await loadWork();
        return { status: 'ok', before, after: next.current_revision_id };
      } catch (err) {
        return { status: adoptFailure(err instanceof ApiError ? err.status : null) };
      }
    },
    variants,
    platforms: platformsForWorkType(work?.type ?? 'article'),
    description: bodyDraft,
    workRevision: work?.current_revision_id ?? null,
    reloadWork: () => {
      void loadWork();
    },
    flushDrafts,
    flushWork: async () => {
      if (work === null) return null;
      if (!dirty) return work.current_revision_id;
      return saveWork();
    },
    isFieldDirty,
    openHistory: () => {
      setHistoryOpen(true);
    },
  });

  const [briefText, setBriefText] = useState('');
  const [briefLength, setBriefLength] = useState<DocLength>('mid');
  const [briefUseMemory, setBriefUseMemory] = useState(true);
  const [briefCost, setBriefCost] = useState<number | null>(null);
  const [docSheetOpen, setDocSheetOpen] = useState(false);
  const [docUseMemory, setDocUseMemory] = useState(true);
  const [workFieldUseMemory, setWorkFieldUseMemory] = useState<
    Record<'title' | 'description', boolean>
  >({ title: true, description: true });
  const [dismissedWorkUnmet, setDismissedWorkUnmet] = useState<
    Partial<Record<'title' | 'description', string>>
  >({});
  useEffect(() => {
    if (docSheetOpen) setDocUseMemory(true);
  }, [docSheetOpen]);
  const createAi = useCreateAi({
    client,
    workId,
    work,
    online: status === 'online',
    active: stage === 'create',
    flushWork: async () => {
      if (work === null) return null;
      // What is in the editor and not saved is saved first; `text` is what the AI works from.
      if (stillClean(localTextRef.current, baseTextRef.current)) {
        return { revision: work.current_revision_id, text: localTextRef.current };
      }
      const sentText = localTextRef.current;
      const revision = await saveWork();
      return revision === null ? null : { revision, text: sentText };
    },
    localText: () => localTextRef.current,
    baseText: () => baseTextRef.current,
    onBodyCleared: (cleared) => {
      setWork(cleared);
      baseTextRef.current = docOf(cleared);
      localTextRef.current = { ...localTextRef.current, body: docOf(cleared).body };
      setBodyDraft(docOf(cleared).body);
      setDirty(false);
    },
    openHistory: () => {
      setHistoryOpen(true);
    },
    reloadWork: () => {
      void loadWork();
    },
    workRevision: work?.current_revision_id ?? null,
    selection: () => {
      if (editorMode !== 'source') return null;
      const sel = bodySelectionRef.current;
      if (sel.end <= sel.start) return null;
      // The service counts from the start of the whole file, front matter included.
      const prefix = joinFrontMatter(frontMatter, 'x').length - 1;
      return { start: sel.start + prefix, end: sel.end + prefix };
    },
    setError,
  });
  const mediaPage = work !== null && work.type !== 'article' && editorMode === 'visual';
  const missingFields = emptyWorkFields({
    title: titleDraft,
    description: bodyDraft,
    untitled: isUntitled,
  });
  const countsOf = (text: string, limitOf: (p: CreatorPlatform) => number | null) =>
    platformsForWorkType(work?.type ?? 'image').flatMap((platform) => {
      const limit = limitOf(platform);
      return limit === null ? [] : [{ platform, count: Array.from(text).length, limit }];
    });
  const titleCounts = countsOf(titleDraft, (p) => PLATFORM_LIMITS[p].titleMaxChars);
  // A picture post on 小紅書 has no summary: its text is the description, up to its body limit.
  // The other platforms write their own 摘要 for it, so only 小紅書's limit applies to this text.
  const descCounts = countsOf(bodyDraft, (p) =>
    work?.type === 'image'
      ? p === 'xiaohongshu'
        ? PLATFORM_LIMITS[p].bodyMaxChars
        : null
      : PLATFORM_LIMITS[p].summaryMaxChars,
  );
  const imageCounts = platformsForWorkType('image').map((platform) => ({
    platform,
    count: mediaBundle.assets.filter((a) => a.kind === 'image').length,
    limit: imagesLimit(platform, 'image'),
  }));
  const articleBlank = work?.type === 'article' && displayBody(bodyDraft, titleDraft).trim() === '';
  const draftModel = createAi.aiSetup.choice;
  const draftRevision = work?.current_revision_id ?? null;
  // The brief card (blank article) and the cards of a picture or video work stand in for the text view.
  const hideBody =
    mediaPage || (editorMode === 'visual' && articleBlank && createAi.aiSetup.support === 'yes');
  useEffect(() => {
    if (stage !== 'create' || !articleBlank || draftModel === null || draftRevision === null) {
      return;
    }
    let cancelled = false;
    // Typing the brief asks for the cost once the typing stops, not at every key; a late
    // answer to an older text is dropped.
    const timer = setTimeout(() => {
      void client.ai
        .estimateRewrite(
          workId,
          buildDraftRequest({
            provider: draftModel.provider,
            model: draftModel.model,
            baseRevision: draftRevision,
            brief: briefText,
            length: briefLength,
            memoryMode: briefUseMemory ? 'normal' : 'off',
          }),
        )
        .then((res) => {
          if (!cancelled) setBriefCost(res.estimate.max_cost_usd);
        })
        .catch(() => {
          if (!cancelled) setBriefCost(null);
        });
    }, ESTIMATE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    stage,
    articleBlank,
    draftModel,
    draftRevision,
    briefText,
    briefLength,
    briefUseMemory,
    client,
    workId,
  ]);

  /** The AI button under the work's own title or description, with its undo. */
  const renderWorkBar = (field: 'title' | 'description'): React.JSX.Element => {
    const slot = createAi.workSlot(field);
    const undone = createAi.workUndone(field);
    const written = slot?.status === 'done' && slot.result?.status === 'written' && !undone;
    const direct = canUndoWorkWrite(work?.current_revision_id ?? null, slot?.result?.revision_id);
    const empty =
      field === 'title'
        ? titleDraft.trim() === '' || isUntitled(titleDraft)
        : bodyDraft.trim() === '';
    const word = field === 'title' ? af('fieldTitle') : af('descLabel');
    const primaryPlatform = platformsForWorkType(work?.type ?? 'article')[0] ?? 'xiaohongshu';
    const useMem = workFieldUseMemory[field];
    const rawUnmet =
      !undone &&
      slot?.memoryUnmet !== undefined &&
      slot.memoryUnmet.length > 0 &&
      dismissedWorkUnmet[field] !== (slot.jobId ?? 'none')
        ? (slot.memoryUnmet[0] ?? null)
        : null;
    const unmetField = field === 'title' ? 'title' : 'summary';
    const currentValue = field === 'title' ? titleDraft : bodyDraft;
    const activeUnmet =
      rawUnmet !== null && !isUnmetResolved(rawUnmet, unmetField, currentValue) ? rawUnmet : null;
    const platformHardLimit =
      field === 'title'
        ? PLATFORM_LIMITS[primaryPlatform].titleMaxChars
        : PLATFORM_LIMITS[primaryPlatform].summaryMaxChars;
    const unmetTargetLimit =
      activeUnmet !== null
        ? effectiveShortenTarget(activeUnmet.limit, platformHardLimit)
        : undefined;
    const runWithCurrentMem = (): void => {
      const mode = useMem ? 'normal' : 'off';
      if (!useMem) setWorkFieldUseMemory((prev) => ({ ...prev, [field]: true }));
      createAi.runWorkField(field, primaryPlatform, !empty, { memoryMode: mode });
    };
    return (
      <AiFieldBar
        link={field === 'title'}
        label={empty ? af('btnFill') : af('btnOptimize', { field: word })}
        busy={slot?.status === 'running'}
        disabled={!createAi.ready}
        onPress={runWithCurrentMem}
        memoryCount={status === 'online' ? createAi.workMemories.items.length : 0}
        useMemory={useMem}
        onUseMemoryChange={(next) => {
          setWorkFieldUseMemory((prev) => ({ ...prev, [field]: next }));
        }}
        outcome={undone || slot?.result === undefined ? null : fieldOutcome(slot.result)}
        unmet={activeUnmet}
        unmetField={unmetField}
        unmetTargetLimit={unmetTargetLimit}
        onUnmetFix={
          activeUnmet !== null
            ? () => {
                createAi.runWorkField(field, primaryPlatform, true, {
                  memoryMode: 'normal',
                  shorten: unmetTargetLimit ?? null,
                });
              }
            : undefined
        }
        onUnmetDismiss={
          activeUnmet !== null
            ? () => {
                setDismissedWorkUnmet((prev) => ({ ...prev, [field]: slot?.jobId ?? 'none' }));
              }
            : undefined
        }
        onUndo={
          written
            ? () => {
                createAi.undoWorkField(field);
              }
            : undefined
        }
        undoLabel={written && !direct ? af('btnHistory') : undefined}
        onRetry={runWithCurrentMem}
      />
    );
  };

  const fullMarkdown = useMemo(
    () => joinFrontMatter(frontMatter, bodyDraft),
    [frontMatter, bodyDraft],
  );

  useEffect(() => {
    if (bodyDraft !== descTypedRef.current) {
      descTypedRef.current = bodyDraft;
      setDescEpoch((e) => e + 1);
    }
  }, [bodyDraft]);

  const saveWork = useCallback(
    async (manual = false): Promise<string | null> => {
      if (work === null || saving) return null;
      const cleanTitle = titleDraft.trim() === '' ? work.title : titleDraft.trim();
      const sent: DocText = { title: titleDraft, frontMatter, body: bodyDraft };
      setSaving(true);
      setSaveStateKey('mobile.saveSaving');
      try {
        const updated = await client.works.patch(work.id, {
          base_revision: work.current_revision_id,
          title: cleanTitle,
          markdown: fullMarkdown,
        });
        setWork(updated);
        baseTextRef.current = docOf(updated);
        // Typed more while this was on its way: that stays unsaved.
        const stillSame = stillClean(localTextRef.current, sent);
        setDirty(!stillSame);
        setSaveStateKey(stillSame ? 'mobile.saveSaved' : 'mobile.saveUnsaved');
        await clearOfflineDraft(work.id);
        setHasLocalOfflineDraft(false);
        setPendingOfflineDraft(null);
        if (manual) hapticSuccess();
        // Refresh variants & signed media URLs so derived fields and new images stay in sync
        const refreshedVariants = await client.variants.list(work.id);
        setVariants(refreshedVariants.items);
        void refreshMedia(updated, refreshedVariants.items);
        return updated.current_revision_id;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          hapticWarning();
          setSaveStateKey('mobile.saveConflict409');
          Alert.alert(t('mobile.conflictAlertTitle'), t('mobile.conflictAlertDesc'), [
            { text: t('mobile.conflictKeepLocal'), style: 'cancel' },
            {
              text: t('mobile.conflictReloadLatest'),
              style: 'destructive',
              onPress: () => {
                void loadWork();
              },
            },
          ]);
        } else if (
          !(err instanceof ApiError) ||
          status === 'offline' ||
          status === 'reconnecting'
        ) {
          await saveOfflineDraft({
            workId: work.id,
            title: cleanTitle,
            body: fullMarkdown,
            baseRevision: work.current_revision_id,
          });
          setHasLocalOfflineDraft(true);
          setSaveStateKey('mobile.saveOfflineCached');
          hapticWarning();
        } else {
          hapticError();
          setSaveStateKey('mobile.saveFailed');
          if (manual) Alert.alert(t('mobile.saveFailed'), formatApiError(err));
        }
      } finally {
        setSaving(false);
      }
      return null;
    },
    [
      work,
      saving,
      titleDraft,
      frontMatter,
      bodyDraft,
      fullMarkdown,
      client,
      status,
      loadWork,
      refreshMedia,
    ],
  );

  // Auto-flush offline drafts whenever connection returns to online
  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = status;

    if (status !== 'online' || work === null || flushingDraftsRef.current) return;
    if (prevStatus === 'online' && !hasLocalOfflineDraft) return;

    flushingDraftsRef.current = true;
    void (async () => {
      try {
        const results = await flushOfflineDrafts(client);
        const currentResult = results.find((r) => r.workId === workId);
        if (currentResult === undefined) return;

        if (currentResult.status === 'synced' && currentResult.updatedWork !== undefined) {
          const synced = currentResult.updatedWork;
          setWork(synced);
          baseTextRef.current = docOf(synced);
          setDirty(false);
          setHasLocalOfflineDraft(false);
          setPendingOfflineDraft(null);
          setSaveStateKey('mobile.saveAutoResumed');
          hapticSuccess();
          const refreshedVariants = await client.variants.list(synced.id);
          setVariants(refreshedVariants.items);
          void refreshMedia(synced, refreshedVariants.items);
        } else if (currentResult.status === 'conflict') {
          hapticWarning();
          setSaveStateKey('mobile.saveResumeConflict409');
          Alert.alert(t('mobile.offlineConflictTitle'), t('mobile.offlineConflictDesc'), [
            { text: t('mobile.offlineKeepLocal'), style: 'cancel' },
            {
              text: t('mobile.conflictReloadLatest'),
              style: 'destructive',
              onPress: () => {
                void clearOfflineDraft(workId).then(() => {
                  setHasLocalOfflineDraft(false);
                  setPendingOfflineDraft(null);
                  void loadWork();
                });
              },
            },
          ]);
        }
      } finally {
        flushingDraftsRef.current = false;
      }
    })();
  }, [status, work, workId, hasLocalOfflineDraft, client, loadWork, refreshMedia]);

  const handleRestoreOfflineDraft = useCallback(() => {
    if (pendingOfflineDraft === null) return;
    hapticSuccess();
    const split = splitFrontMatter(pendingOfflineDraft.body);
    setTitleDraft(pendingOfflineDraft.title);
    setFrontMatter(split.frontMatter);
    setBodyDraft(split.bodyContent);
    setDirty(true);
    setSaveStateKey('mobile.saveRestoredOffline');
    setPendingOfflineDraft(null);
  }, [pendingOfflineDraft]);

  const handleDiscardOfflineDraft = useCallback(() => {
    hapticLight();
    void clearOfflineDraft(workId).then(() => {
      setPendingOfflineDraft(null);
      setHasLocalOfflineDraft(false);
    });
  }, [workId]);

  const handleApplyMarkdownFormat = useCallback(
    (action: MarkdownFormatAction) => {
      const result = applyMarkdownFormat(bodyDraft, bodySelectionRef.current, action);
      bodySelectionRef.current = result.selection;
      setBodyDraft(result.text);
      setDirty(true);
      setSaveStateKey('mobile.saveUnsaved');
    },
    [bodyDraft],
  );

  const handleRevisionRestored = useCallback(
    (updatedWork: WorkDetail) => {
      const split = splitFrontMatter(updatedWork.markdown);
      setWork(updatedWork);
      baseTextRef.current = docOf(updatedWork);
      setTitleDraft(updatedWork.title);
      setFrontMatter(split.frontMatter);
      setBodyDraft(split.bodyContent);
      setDirty(false);
      setSaveStateKey('mobile.saveRestoredRevision');
      setPendingOfflineDraft(null);
      setHasLocalOfflineDraft(false);
      void clearOfflineDraft(updatedWork.id);
      void client.variants.list(updatedWork.id).then((res) => {
        setVariants(res.items);
        void refreshMedia(updatedWork, res.items);
      });
    },
    [client, refreshMedia],
  );

  const handleMetaUpdated = useCallback(
    (updatedWork?: WorkDetail) => {
      if (updatedWork !== undefined) {
        setWork(updatedWork);
      } else {
        void loadWork();
      }
    },
    [loadWork],
  );

  const handleWorkTrashed = useCallback(() => {
    void clearOfflineDraft(workId);
    if (onBack !== undefined) {
      onBack();
    } else if (router.canGoBack()) {
      router.back();
    }
  }, [workId, onBack, router]);

  const handleSelectVariantCover = useCallback(
    async (assetId: string, targetPlatform?: CreatorPlatform) => {
      if (work === null) return;
      const plat = targetPlatform ?? platform;
      const targetVariant = variants.find((v) => v.platform === plat);
      try {
        const updated = await client.variants.patch(work.id, plat, {
          base_revision: targetVariant?.revision ?? 0,
          cover: { asset_id: assetId },
        });
        const nextVariants = variants.map((v) => (v.platform === plat ? updated : v));
        setVariants(nextVariants);
        await refreshMedia(work, nextVariants);
        hapticSuccess();
        setVariantSavedNote({ kind: 'cover', platform: plat });
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          hapticWarning();
          Alert.alert(t('mobile.adaptConflictTitle'), t('mobile.adaptConflictDesc'), [
            {
              text: t('mobile.reload'),
              onPress: () => {
                void loadWork();
              },
            },
          ]);
        } else {
          hapticError();
          Alert.alert(t('mobile.adaptCoverUpdateFailed'), formatApiError(err));
        }
      }
    },
    [work, platform, variants, client, refreshMedia, loadWork],
  );

  const openLightbox = useCallback((items: LightboxItem[], initialIndex = 0) => {
    if (items.length === 0) return;
    setLightboxState({ visible: true, items, initialIndex });
  }, []);

  const openVideoAsset = useCallback(
    async (asset: ResolvedWorkAsset) => {
      if (asset.missing) {
        Alert.alert(asset.label, t('mobile.stripAssetMissingDesc'));
        return;
      }
      if (asset.fullUrl !== null) {
        setVideoPlayerState({
          visible: true,
          uri: asset.fullUrl,
          title: asset.label,
          duration: asset.durationSeconds ?? null,
          loading: false,
          error: null,
        });
        return;
      }
      if (asset.assetId === null) {
        Alert.alert(asset.label, t('mobile.stripAssetNotReadyDesc'));
        return;
      }
      const seq = ++videoReqSeqRef.current;
      setVideoPlayerState({
        visible: true,
        uri: null,
        title: asset.label,
        duration: asset.durationSeconds ?? null,
        loading: true,
        error: null,
      });
      try {
        const signed = await client.media.signedAssetUrls({
          asset_ids: [asset.assetId],
          variant: 'stream',
        });
        if (seq !== videoReqSeqRef.current) return;
        const first = signed.items[0];
        if (first === undefined) {
          setVideoPlayerState((prev) => ({
            ...prev,
            uri: null,
            loading: false,
            error: t('mobile.assetsNoStreamUrl'),
          }));
          return;
        }
        setVideoPlayerState((prev) => ({
          ...prev,
          uri: client.media.absoluteUrl(first.url),
          loading: false,
          error: null,
        }));
      } catch (err) {
        if (seq !== videoReqSeqRef.current) return;
        hapticError();
        setVideoPlayerState((prev) => ({
          ...prev,
          uri: null,
          loading: false,
          error: formatApiError(err),
        }));
      }
    },
    [client],
  );

  const handlePressStripAsset = useCallback(
    (asset: ResolvedWorkAsset) => {
      if (asset.kind === 'video') {
        void openVideoAsset(asset);
        return;
      }
      const viewable: LightboxItem[] = [];
      let targetIndex = 0;
      for (const item of mediaBundle.assets) {
        if (item.kind === 'video') continue;
        const uri = item.fullUrl ?? item.thumbUrl;
        if (uri === null || item.missing) continue;
        if (item.key === asset.key) {
          targetIndex = viewable.length;
        }
        viewable.push({ uri, caption: item.label });
      }
      if (viewable.length === 0) {
        Alert.alert(
          asset.label,
          asset.missing ? t('mobile.stripAssetMissingDesc') : t('mobile.stripAssetNotReadyDesc'),
        );
        return;
      }
      openLightbox(viewable, targetIndex);
    },
    [mediaBundle.assets, openLightbox, openVideoAsset],
  );

  const handleInsertAsset = useCallback(
    async (asset: AssetRecord) => {
      if (work === null) return;
      if (work.type === 'image') {
        await client.workAssets.link(work.id, { asset_id: asset.id, role: 'body' });
        if (!dirty) await loadWork();
        else await refreshMedia(work, variants);
        return;
      }
      try {
        const attached = await client.works.attachMedia(work.id, asset.id);
        const rawLabel = asset.display_name ?? asset.original_name ?? t('mobile.defaultImageLabel');
        const nextBody = imageMarkdown(bodyDraft, rawLabel, attached.src);
        const nextFull = joinFrontMatter(frontMatter, nextBody);
        const cleanTitle = titleDraft.trim() === '' ? work.title : titleDraft.trim();
        const updated = await client.works.patch(work.id, {
          base_revision: work.current_revision_id,
          title: cleanTitle,
          markdown: nextFull,
        });
        setBodyDraft(nextBody);
        setWork(updated);
        baseTextRef.current = docOf(updated);
        setDirty(false);
        setSaveStateKey('mobile.saveSaved');
        void client.variants
          .list(work.id)
          .then((result) => {
            setVariants(result.items);
            return refreshMedia(updated, result.items);
          })
          .catch((error: unknown) => {
            setError(formatApiError(error));
          });
      } catch (err) {
        if (
          err instanceof ApiError &&
          err.status === 409 &&
          err.code === 'attach_external_unsupported'
        ) {
          await client.workAssets.link(work.id, { asset_id: asset.id, role: 'body' });
          if (!dirty) await loadWork();
          else await refreshMedia(work, variants);
          return;
        }
        throw err;
      }
    },
    [work, client, bodyDraft, frontMatter, titleDraft, loadWork, refreshMedia, dirty, variants],
  );

  // Debounced auto-save after typing pauses
  useEffect(() => {
    if (!dirty || work === null || insertModalOpen) return;
    if (autoSaveTimerRef.current !== null) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      void saveWork(false);
    }, 1800);
    return () => {
      if (autoSaveTimerRef.current !== null) clearTimeout(autoSaveTimerRef.current);
    };
  }, [dirty, bodyDraft, titleDraft, work, saveWork, insertModalOpen]);

  /**
   * Leaving with platform text typed and not saved saves it first; when it cannot
   * (a conflict, no connection) the page stays and says why, so nothing is lost silently.
   */
  const saveBeforeLeaving = useCallback(async (): Promise<boolean> => {
    if (!hasUnsavedDrafts()) return true;
    const res = await flushDrafts(unsavedPlatforms());
    if (res === 'ok') return true;
    hapticWarning();
    // Never a trap: the person can stay, or leave and let the unsaved text go.
    return new Promise<boolean>((resolve) => {
      const stay = {
        text: af('leaveStay'),
        style: 'cancel' as const,
        onPress: () => {
          resolve(false);
        },
      };
      const leave = {
        text: af('leaveDiscard'),
        style: 'destructive' as const,
        onPress: () => {
          setDiscardLeave(true);
          resolve(true);
        },
      };
      if (res === 'conflict') {
        Alert.alert(t('mobile.adaptConflictTitle'), t('mobile.adaptConflictDesc'), [
          {
            text: t('mobile.reload'),
            onPress: () => {
              void loadWork();
              resolve(false);
            },
          },
          stay,
          leave,
        ]);
      } else {
        Alert.alert(t('mobile.saveFailed'), af('adaptLeaveUnsaved'), [stay, leave]);
      }
    });
  }, [hasUnsavedDrafts, unsavedPlatforms, flushDrafts, loadWork]);
  const saveBeforeLeavingRef = useRef(saveBeforeLeaving);
  saveBeforeLeavingRef.current = saveBeforeLeaving;
  const navigation = useNavigation();
  const leaving = useRef(false);
  const [discardLeave, setDiscardLeave] = useState(false);
  // While platform text is typed and not saved, a back swipe waits for the save.
  usePreventRemove(!discardLeave && hasUnsavedDrafts(), ({ data }) => {
    if (leaving.current) return;
    leaving.current = true;
    void saveBeforeLeavingRef.current().then((ok) => {
      leaving.current = false;
      // After 「不儲存」 the guard lifts on the next render, then the back action goes through.
      if (ok)
        setTimeout(() => {
          navigation.dispatch(data.action);
        }, 120);
    });
  });

  const handleSaveVariant = async () => {
    if (work === null || activeVariant === null || variantSaving) return;
    setVariantSaving(true);
    setVariantSavedNote(null);
    try {
      // Only what was changed is sent, the same save as before an AI run.
      const res = await flushDrafts([platform]);
      if (res === 'conflict') throw new ApiError(409, null, 'conflict');
      if (res === 'failed') throw new Error('save failed');
      hapticSuccess();
      setVariantSavedNote({ kind: 'saved', platform });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        hapticWarning();
        Alert.alert(t('mobile.adaptConflictTitle'), t('mobile.adaptConflictDesc'), [
          {
            text: t('mobile.reload'),
            onPress: () => {
              void loadWork();
            },
          },
        ]);
      } else {
        hapticError();
        Alert.alert(t('mobile.saveFailed'), formatApiError(err));
      }
    } finally {
      setVariantSaving(false);
    }
  };

  const handleWechatThemeChange = (nextTheme: WechatThemeId) => {
    if (work === null) return;
    const wechatVariant = variants.find((v) => v.platform === 'wechat_mp');
    if (wechatVariant === undefined) return;
    void client.variants
      .patch(work.id, 'wechat_mp', {
        base_revision: wechatVariant.revision,
        layout_theme: nextTheme,
      })
      .then((updated) => {
        setVariants((prev) => prev.map((v) => (v.platform === 'wechat_mp' ? updated : v)));
      })
      .catch(() => undefined);
  };

  const handleSendWechatDraft = async () => {
    if (work === null || sendingDraft) return;
    const account = publishAccounts[0];
    if (account === undefined) {
      Alert.alert(t('mobile.wechatNoAccountAlertTitle'), t('mobile.wechatNoAccountAlertDesc'));
      return;
    }

    const wechatVariant = variants.find((v) => v.platform === 'wechat_mp');
    const variantCover = wechatVariant?.cover ?? null;
    const coverAssetId: string | null =
      variantCover !== null && 'asset_id' in variantCover
        ? variantCover.asset_id
        : work.media?.cover?.kind === 'image'
          ? work.media.cover.item.asset_id
          : null;

    if (coverAssetId === null) {
      hapticWarning();
      Alert.alert(t('mobile.wechatNoCoverAlertTitle'), t('mobile.wechatNoCoverAlertDesc'), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('mobile.adaptCoverChangeBtn'),
          onPress: () => {
            setCoverPickerPlatform('wechat_mp');
            setCoverPickerOpen(true);
          },
        },
      ]);
      return;
    }

    const existingDraft = publications.find(
      (p) => p.account_id === account.id && p.status === 'succeeded',
    );
    setSendingDraft(true);
    hapticLight();
    try {
      const pub = await client.publishing.send(work.id, {
        account_id: account.id,
        base_revision: work.current_revision_id,
        action: existingDraft !== undefined ? 'update' : 'create',
        cover_asset_id: coverAssetId,
        fields: {
          title: (wechatVariant?.title || titleDraft || work.title).slice(0, 64),
          digest: (wechatVariant?.summary ?? '').slice(0, 120),
          author: '',
          content_source_url: '',
          need_open_comment: false,
          only_fans_can_comment: false,
        },
        figures: [],
      });
      setPublications((prev) => [pub, ...prev.filter((p) => p.id !== pub.id)]);
      setActiveTaskId(pub.id);
      setStepperDismissed(false);
      hapticSuccess();
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.wechatSendFailed'), formatApiError(err));
    } finally {
      setSendingDraft(false);
    }
  };

  const platformPreviewImages = useMemo<LightboxItem[]>(() => {
    const items: LightboxItem[] = [];
    const seen = new Set<string>();
    const push = (uri: string | null | undefined, caption: string) => {
      if (typeof uri !== 'string' || uri === '' || seen.has(uri)) return;
      seen.add(uri);
      items.push({ uri, caption });
    };

    if (activeVariant !== null) {
      if (activeVariant.cover !== null && 'asset_id' in activeVariant.cover) {
        const id = activeVariant.cover.asset_id;
        push(
          mediaBundle.assetFullUrls[id] ?? mediaBundle.assetThumbUrls[id],
          t('mobile.defaultCoverLabel'),
        );
      }
      for (const id of activeVariant.images) {
        push(
          mediaBundle.assetFullUrls[id] ?? mediaBundle.assetThumbUrls[id],
          t('mobile.defaultIllustrationLabel'),
        );
      }
    }

    if (items.length === 0) {
      for (const asset of mediaBundle.assets) {
        if (asset.missing) continue;
        const previewUri =
          asset.kind === 'video' ? asset.thumbUrl : (asset.fullUrl ?? asset.thumbUrl);
        push(previewUri, asset.label);
      }
    }
    return items;
  }, [activeVariant, mediaBundle]);

  const previewModel = useMemo(() => {
    if (work === null) return null;
    const derived = deriveWorkVariantBody(
      { title: titleDraft, markdown: fullMarkdown, description: bodyDraft },
      platform,
    );
    // 抖音／視頻號: the platform's own description (the variant summary) wins over the work's.
    const ownDescription =
      platform === 'douyin' || platform === 'wechat_channels'
        ? (activeVariant?.summary ?? '').trim()
        : '';
    const urls = platformPreviewImages.map((item) => item.uri);
    return buildPreviewModel({
      platform,
      title: activeVariant?.title ?? titleDraft,
      body: ownDescription === '' ? derived.text : ownDescription,
      tags: activeVariant?.tags ?? work.tags,
      coverUrl: urls[0] ?? null,
      imageUrls: urls,
      imageCount: urls.length > 0 ? urls.length : (activeVariant?.images.length ?? 0),
      workType: work.type,
    });
  }, [work, titleDraft, fullMarkdown, bodyDraft, platform, activeVariant, platformPreviewImages]);

  /** The video card's picture when the file has no thumbnail: the work's cover image, else a grabbed frame. */
  const renderVideoOwnCover = (): React.JSX.Element | null => {
    const coverId = work?.media?.cover?.kind === 'image' ? work.media.cover.item.asset_id : null;
    const coverUri =
      coverId === null
        ? null
        : (mediaBundle.assetFullUrls[coverId] ?? mediaBundle.assetThumbUrls[coverId] ?? null);
    if (coverUri !== null) {
      return <Image source={{ uri: coverUri }} style={styles.fullImg} contentFit="contain" />;
    }
    const frame = variants.find((v) => v.cover !== null && 'time_seconds' in v.cover)?.cover;
    const videoId = work?.media?.video?.asset_id ?? null;
    if (frame === undefined || frame === null || !('time_seconds' in frame) || videoId === null) {
      return null;
    }
    return (
      <VideoFrameCover
        videoUrl={mediaBundle.assetFullUrls[videoId] ?? null}
        assetId={videoId}
        version="1"
        seconds={frame.time_seconds}
        crop={frame.crop}
        waitForTap={!isLanUrl(activeServerUrl) && !isLoopbackUrl(activeServerUrl)}
        width={253}
        height={190}
      />
    );
  };

  const handleJumpToAdapt = useCallback(
    (field: ChecklistJumpField) => {
      if (field === 'body' || field === 'images') {
        setStage('create');
        return;
      }
      setStage('adapt');
      if (field === 'cover') {
        setCoverPickerPlatform(platform);
        setCoverPickerOpen(true);
      }
    },
    [platform],
  );

  /** The running line and the run's own error, above the fields (adapt and publish). */
  const renderAiNotices = (): React.JSX.Element => (
    <>
      {undoNote !== null && (
        <View
          style={[styles.aiError, { backgroundColor: colors.surface, borderColor: colors.line }]}
          accessibilityRole="alert"
        >
          <Text style={[styles.aiErrorText, { color: colors.ink2 }]}>{undoNote}</Text>
          <Pressable onPress={dismissUndoNote} accessibilityRole="button" hitSlop={8}>
            <Text style={[styles.aiErrorClose, { color: colors.accent }]}>{af('close')}</Text>
          </Pressable>
        </View>
      )}
      {undoAllCount > 1 && !aiFill.running && (
        <View
          style={[styles.aiError, { backgroundColor: colors.surface, borderColor: colors.line }]}
          accessibilityRole="summary"
        >
          <Text style={[styles.aiErrorText, { color: colors.ink2 }]}>
            {af('filledN', { count: undoAllCount })}
          </Text>
          <Pressable onPress={undoAll} accessibilityRole="button" hitSlop={8}>
            <Text style={[styles.aiErrorClose, { color: colors.accent }]}>{af('undoAllBtn')}</Text>
          </Pressable>
        </View>
      )}
      {aiFill.run?.error !== null && aiFill.run?.error !== undefined && !aiFill.running && (
        <View
          style={[styles.aiError, { backgroundColor: colors.surface, borderColor: colors.line }]}
        >
          <Text style={[styles.aiErrorText, { color: colors.bad }]}>
            {runErrorText(aiFill.run.error)}
          </Text>
          <Pressable onPress={aiFill.dismiss} accessibilityRole="button" hitSlop={8}>
            <Text style={[styles.aiErrorClose, { color: colors.accent }]}>{af('close')}</Text>
          </Pressable>
        </View>
      )}
    </>
  );

  /** The bottom bar and the plan sheet: 「AI 補齊」 on adapt, 「AI 修好」 on publish. */
  const renderAiBottom = (fix: boolean): React.JSX.Element => (
    <>
      {aiSetup.support === 'no' && (
        <Text style={[styles.aiProgress, { color: colors.bad, paddingHorizontal: 20 }]}>
          {af('errOldMac')}
        </Text>
      )}
      {onlySharedLeft && !aiFill.running && aiSetup.support === 'yes' && (
        <Text
          style={[
            styles.aiProgress,
            { color: colors.ink2, paddingHorizontal: 20, paddingBottom: insets.bottom + 8 },
          ]}
        >
          {t('fill.onlyShared')}
        </Text>
      )}
      {(fillCount > 0 || othersNeed || aiFill.running) && aiSetup.support === 'yes' && (
        <AdaptBottomBar
          busyLabel={
            aiFill.running && aiFill.run !== null
              ? af('progress', {
                  platform: platformLabel(platform),
                  at: aiFill.run.at,
                  total: aiFill.run.slots.length,
                })
              : undefined
          }
          onStop={aiFill.run?.jobId != null ? aiFill.stop : undefined}
          stopLabel={af('btnStop')}
          stopState={aiFill.stopState}
          stoppingLabel={af('btnStopping')}
          stopFailedLabel={af('errStopFailed')}
          label={
            aiFill.running
              ? af('btnBusy')
              : fillCount > 0
                ? af(fix ? 'fixAll' : 'fillAll', { count: fillCount })
                : af('fillOthers')
          }
          disabled={status !== 'online' || aiFill.running}
          bottomInset={insets.bottom}
          onPress={() => {
            hapticSelection();
            setPlanOpen(true);
          }}
        />
      )}
      <AiFillSheet
        visible={planOpen}
        platformLabel={platformLabel(platform)}
        showScope={platformStates.length > 1}
        scope={planScope}
        onScope={setPlanScope}
        items={planItems}
        onToggle={togglePlanItem}
        material={fillMaterialText()}
        costUsd={planCost}
        status={aiSetup.status}
        needsConsent={aiSetup.status !== null && aiSetup.status.consent === null}
        consentFailed={consentFailed}
        onAgree={agreeAndGo}
        onStart={() => {
          withConsent(startFillAll);
        }}
        onClose={() => {
          setPlanOpen(false);
          setPendingFill(null);
        }}
        memory={{
          items: adaptMemories.items,
          failed: adaptMemories.failed,
          offline: status !== 'online',
          checked: planUseMemory,
          onCheckedChange: setPlanUseMemory,
          scopeLabel: adaptMemories.scopeLabel,
        }}
      />
    </>
  );

  if (loading && work === null) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg }]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  if (error !== null || work === null) {
    return (
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        <EmptyState
          icon="exclamationmark.triangle.fill"
          title={t('mobile.editorLoadFailedTitle')}
          description={error ?? t('mobile.editorNotFoundDesc')}
          actionLabel={t('mobile.reload')}
          onAction={() => void loadWork()}
        />
      </View>
    );
  }

  const limits = PLATFORM_LIMITS[platform];
  // What 複製 puts on the clipboard: the values on screen now (typed, saved or following the
  // work), for this platform. An image post's 小紅書 text is the work's own description.
  const workText = usesWorkDescription(work.type, platform);
  const hasSummary = workText || limits.summaryMaxChars !== null;
  const copiesFrom = (fields: typeof liveFields.current) =>
    copyTexts(
      copySourceOf({
        workType: work.type,
        platform,
        platformHasSummary: limits.summaryMaxChars !== null,
        title: fields.title,
        variantSummary: fields.summary,
        workDescription: fields.description,
        tags: parseTags(fields.tags),
      }),
      publishCopy,
    );
  // What the buttons show comes from this render; what a press copies is read again then.
  const copies = copiesFrom(liveFields.current);
  const copyOf = (
    key: 'title' | 'summary' | 'tags',
    field: string,
  ): { text: string; read: () => string; accessibilityLabel: string } => ({
    text: copies[key],
    read: () => copiesFrom(liveFields.current)[key],
    accessibilityLabel: af('copyFieldLabel', { field }),
  });
  const browserSite = browserPlatform(work.type, platform);
  const latestPub = publications[0] ?? null;
  const checklistRefreshKey = `${work.current_revision_id}:${String(activeVariant?.revision ?? 0)}:${platform}:${String(publishAccounts.length)}`;
  const activeUploadTaskId = activeTaskId ?? latestPub?.id ?? null;
  const showWechatStepper = !stepperDismissed && activeUploadTaskId !== null;

  const activeCoverAssetId: string | null =
    activeVariant?.cover !== null &&
    activeVariant?.cover !== undefined &&
    'asset_id' in activeVariant.cover
      ? activeVariant.cover.asset_id
      : work.media?.cover?.kind === 'image'
        ? work.media.cover.item.asset_id
        : null;
  const activeCoverUri: string | null =
    activeCoverAssetId !== null
      ? (mediaBundle.assetFullUrls[activeCoverAssetId] ??
        mediaBundle.assetThumbUrls[activeCoverAssetId] ??
        null)
      : (platformPreviewImages[0]?.uri ?? null);
  const frameCover =
    activeVariant?.cover !== null &&
    activeVariant?.cover !== undefined &&
    'time_seconds' in activeVariant.cover
      ? activeVariant.cover
      : null;
  const coverShown =
    work.type === 'video'
      ? frameCover !== null || activeCoverAssetId !== null
      : activeCoverUri !== null;
  const coverThumbSize =
    work.type === 'video' || platform === 'douyin' || platform === 'wechat_channels'
      ? { width: 72, height: 128 }
      : { width: 84, height: 112 };
  const frameVideoId = work.media?.video?.asset_id ?? null;
  const frameVideoUrl =
    frameVideoId !== null ? (mediaBundle.assetFullUrls[frameVideoId] ?? null) : null;
  const frameRemote = !isLanUrl(activeServerUrl) && !isLoopbackUrl(activeServerUrl);
  const coverRatioLabel = coverAspectRatioLabel(defaultAspectRatioForPlatform(platform));

  const effectiveCoverPlatform = coverPickerPlatform ?? platform;
  const effectiveCoverVariant = variants.find((v) => v.platform === effectiveCoverPlatform) ?? null;
  const effectiveCoverAssetId: string | null =
    effectiveCoverVariant?.cover !== null &&
    effectiveCoverVariant?.cover !== undefined &&
    'asset_id' in effectiveCoverVariant.cover
      ? effectiveCoverVariant.cover.asset_id
      : work.media?.cover?.kind === 'image'
        ? work.media.cover.item.asset_id
        : null;

  const aiActiveFg = theme.isDark ? colors.bg : '#ffffff';
  const variantSavedBannerText =
    variantSavedNote === null
      ? null
      : variantSavedNote.kind === 'cover'
        ? t('mobile.adaptCoverUpdatedNote', { platform: platformLabel(variantSavedNote.platform) })
        : t('mobile.adaptSavedNote', { platform: platformLabel(variantSavedNote.platform) });

  const headerActions = (
    <View style={styles.headerActions}>
      <Pressable
        onPress={() => {
          hapticLight();
          setAiOpen((prev) => !prev);
        }}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={t('mobile.editorOpenAiA11y')}
        style={({ pressed }) => [
          styles.headerIconBtn,
          {
            backgroundColor: aiOpen ? v2.accentAi : 'transparent',
            opacity: pressed ? 0.75 : 1,
          },
        ]}
      >
        <SymbolIcon
          name="sparkles"
          size={14}
          color={aiOpen ? aiActiveFg : v2.accentAi}
          weight="semibold"
        />
      </Pressable>

      <Pressable
        onPress={() => {
          hapticLight();
          setHistoryOpen(true);
        }}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={t('mobile.editorHistoryA11y')}
        style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.75 : 1 }]}
      >
        <SymbolIcon name="clock.arrow.circlepath" size={15} color={colors.ink} weight="medium" />
      </Pressable>

      <Pressable
        onPress={() => {
          hapticLight();
          setMetaSheetOpen(true);
        }}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={t('mobile.editorMoreA11y')}
        style={({ pressed }) => [styles.headerIconBtn, { opacity: pressed ? 0.75 : 1 }]}
      >
        <SymbolIcon name="ellipsis" size={16} color={colors.ink2} weight="semibold" />
      </Pressable>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      {/* Top Bar (inline header for iPad or custom nav) + 3-Stage Switcher */}
      <View
        style={[
          styles.topChrome,
          {
            backgroundColor: colors.surface,
            borderBottomColor: colors.line,
            borderBottomWidth: theme.hairline,
          },
        ]}
      >
        {showInlineHeader && (
          <View style={styles.inlineHeaderRow}>
            {onBack !== undefined && (
              <Pressable
                onPress={() => {
                  hapticLight();
                  void saveBeforeLeaving().then((ok) => {
                    if (ok) onBack();
                  });
                }}
                hitSlop={4}
                style={styles.backBtn}
              >
                <SymbolIcon name="chevron.left" size={16} color={colors.accent} weight="semibold" />
                <Text style={[styles.backText, { color: colors.accent }]}>
                  {t('mobile.headerWorks')}
                </Text>
              </Pressable>
            )}
            <Text style={[styles.inlineTitle, { color: colors.ink }]} numberOfLines={1}>
              {titleDraft || work.title}
            </Text>
            <WorkTypeBadge type={work.type} size="sm" />
            <StatusBadge status={work.status} size="sm" />
            {headerActions}
          </View>
        )}
        {!showInlineHeader && (
          <Stack.Screen
            options={{
              title: titleDraft || work.title,
              headerRight: () => headerActions,
            }}
          />
        )}

        <View style={styles.stageRow}>
          <View style={styles.stageSegment}>
            <SegmentedControl options={stageOptions} value={stage} onChange={setStage} />
          </View>
        </View>
      </View>

      {/* Offline Draft Recovery / Local Safekeeping Banner */}
      {pendingOfflineDraft !== null ? (
        <View
          style={[
            styles.offlineBanner,
            {
              backgroundColor: colors.warnSoft,
              borderBottomColor: `${colors.warn}33`,
              borderBottomWidth: theme.hairline,
            },
          ]}
        >
          <View style={styles.offlineBannerInfo}>
            <SymbolIcon name="exclamationmark.triangle.fill" size={14} color={colors.warn} />
            <Text style={[styles.offlineBannerText, { color: colors.warn }]} numberOfLines={1}>
              {t('mobile.saveOfflineFound')}
            </Text>
          </View>
          <View style={styles.offlineBannerActions}>
            <Pressable
              onPress={handleRestoreOfflineDraft}
              hitSlop={8}
              style={({ pressed }) => [
                styles.offlineActionBtn,
                { backgroundColor: colors.warn, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Text
                style={[
                  styles.offlineActionPrimaryText,
                  { color: theme.isDark ? colors.bg : '#ffffff' },
                ]}
              >
                {t('common.restore')}
              </Text>
            </Pressable>
            <Pressable
              onPress={handleDiscardOfflineDraft}
              hitSlop={8}
              style={({ pressed }) => [
                styles.offlineActionBtn,
                {
                  backgroundColor: colors.surface,
                  borderColor: `${colors.warn}44`,
                  borderWidth: theme.hairline,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text style={[styles.offlineActionSecondaryText, { color: colors.warn }]}>
                {t('mobile.discard')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        hasLocalOfflineDraft && (
          <View
            style={[
              styles.offlinePillBar,
              {
                backgroundColor: colors.warnSoft,
                borderBottomColor: `${colors.warn}33`,
                borderBottomWidth: theme.hairline,
              },
            ]}
          >
            <SymbolIcon name="icloud.slash" size={13} color={colors.warn} />
            <Text style={[styles.offlineBannerText, { color: colors.warn }]} numberOfLines={1}>
              {t('mobile.saveOfflineBanner')}
            </Text>
          </View>
        )
      )}

      {/* Main Content + iPad Right AI Panel */}
      <View style={styles.workspaceRow}>
        <KeyboardAvoidingView
          style={styles.mainPane}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={100}
        >
          {stage === 'create' && (
            <View style={styles.editorContainer}>
              <ScrollView
                style={styles.editorScroll}
                contentContainerStyle={styles.editorContent}
                keyboardDismissMode="interactive"
              >
                <View style={styles.docMetaRow}>
                  <WorkTypeBadge type={work.type} />
                  <Pressable
                    onPress={() => {
                      hapticLight();
                      setMetaSheetOpen(true);
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile.editorMoreA11y')}
                    style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
                  >
                    <StatusBadge status={work.status} />
                  </Pressable>
                </View>
                {mediaPage ? (
                  <>
                    {work.type === 'image' && (
                      <MediaCard label={af('pictures')} counts={imageCounts}>
                        <ImageGrid
                          assets={mediaBundle.assets.filter((a) => a.kind === 'image')}
                          onPressAsset={(asset) => {
                            handlePressStripAsset(asset);
                          }}
                          onAdd={() => {
                            setInsertModalOpen(true);
                          }}
                        />
                        <AiFieldBar
                          link
                          label={af('btnGenImage')}
                          busy={false}
                          disabled={createAi.aiSetup.support !== 'yes'}
                          onPress={() => {
                            setAiImageStudioOpen(true);
                          }}
                        />
                      </MediaCard>
                    )}
                    {work.type === 'video' && (
                      <VideoCard
                        asset={mediaBundle.assets.find((a) => a.kind === 'video') ?? null}
                        onPlay={() => {
                          const video = mediaBundle.assets.find((a) => a.kind === 'video');
                          if (video !== undefined) handlePressStripAsset(video);
                        }}
                        cover={renderVideoOwnCover()}
                      />
                    )}
                    {work.type === 'video' && (
                      <WorkAssetsStrip
                        key={work.id}
                        workId={work.id}
                        assets={mediaBundle.assets}
                        loading={mediaLoading}
                        onPressAsset={(asset) => {
                          handlePressStripAsset(asset);
                        }}
                        onPressInsert={() => {
                          setInsertModalOpen(true);
                        }}
                      />
                    )}
                    <MediaCard label={af('fieldTitleCard')} counts={titleCounts}>
                      <TextInput
                        value={titleDraft}
                        onChangeText={(text) => {
                          setTitleDraft(text);
                          setDirty(true);
                          setSaveStateKey('mobile.saveUnsaved');
                        }}
                        placeholder={t('mobile.editorTitlePlaceholder')}
                        placeholderTextColor={colors.ink3}
                        style={[styles.mediaTitleInput, { color: colors.ink }]}
                        multiline
                      />
                      {createAi.aiSetup.support !== 'no' && renderWorkBar('title')}
                    </MediaCard>
                    <MediaCard label={af('descLabel')} counts={descCounts}>
                      <TextInput
                        key={descEpoch}
                        value={bodyDraft}
                        onChangeText={(text) => {
                          descTypedRef.current = text;
                          setBodyDraft(text);
                          setDirty(true);
                          setSaveStateKey('mobile.saveUnsaved');
                        }}
                        onSelectionChange={(event) => {
                          bodySelectionRef.current = event.nativeEvent.selection;
                        }}
                        placeholder={af(work.type === 'video' ? 'descHintVideo' : 'descHintImage')}
                        placeholderTextColor={colors.ink3}
                        style={[styles.mediaDescInput, { color: colors.ink }]}
                        multiline
                        textAlignVertical="top"
                        scrollEnabled={false}
                      />
                      {createAi.aiSetup.support === 'yes' && renderWorkBar('description')}
                    </MediaCard>
                  </>
                ) : (
                  <>
                    <TextInput
                      value={titleDraft}
                      onChangeText={(text) => {
                        if (work.type === 'article') {
                          setBodyDraft((value) =>
                            renameBodyHeading(
                              value,
                              titleDraft.trim() || work.title,
                              text.trim() || work.title,
                            ),
                          );
                        }
                        setTitleDraft(text);
                        setDirty(true);
                        setSaveStateKey('mobile.saveUnsaved');
                      }}
                      placeholder={t('mobile.editorTitlePlaceholder')}
                      placeholderTextColor={colors.ink3}
                      style={[styles.docTitleInput, { color: colors.ink }]}
                      multiline
                    />
                    <View
                      style={[
                        styles.titleRule,
                        { backgroundColor: colors.line, height: theme.hairline },
                      ]}
                    />
                    {!articleBlank && createAi.aiSetup.support !== 'no' && renderWorkBar('title')}
                  </>
                )}
                {createAi.aiSetup.support === 'no' && (
                  <Text style={[styles.aiProgress, { color: colors.bad }]}>{af('errOldMac')}</Text>
                )}

                {/* Work Assets Strip */}
                {!mediaPage && (
                  <WorkAssetsStrip
                    key={work.id}
                    workId={work.id}
                    assets={mediaBundle.assets}
                    loading={mediaLoading}
                    onPressAsset={(asset) => {
                      handlePressStripAsset(asset);
                    }}
                    onPressInsert={() => {
                      setInsertModalOpen(true);
                    }}
                  />
                )}

                {articleBlank && createAi.aiSetup.support === 'yes' && (
                  <AiBriefCard
                    length={briefLength}
                    onLength={setBriefLength}
                    brief={briefText}
                    onBrief={setBriefText}
                    costUsd={briefCost}
                    busy={createAi.phase.kind === 'running'}
                    disabled={!createAi.ready}
                    onDraft={() => {
                      createAi.draft(briefText, briefLength, briefUseMemory ? 'normal' : 'off');
                    }}
                    memory={{
                      items: createAi.workMemories.items,
                      failed: createAi.workMemories.failed,
                      offline: status !== 'online',
                      checked: briefUseMemory,
                      onCheckedChange: setBriefUseMemory,
                      scopeLabel: createAi.workMemories.scopeLabel,
                    }}
                  />
                )}
                <AiDocStatus
                  running={createAi.phase.kind === 'running' && work.type !== 'article'}
                  error={createAi.phase.kind === 'failed' ? createAi.phase.error : null}
                  neutral={createAi.phase.kind === 'failed' && createAi.phase.neutral === true}
                  onRetry={createAi.phase.kind === 'failed' ? createAi.phase.retry : null}
                  onClose={createAi.dismiss}
                />
                {createAi.pendingApply !== null && (
                  <AiPendingLine
                    text={
                      createAi.pendingApply.why === 'references'
                        ? af('refNote')
                        : createAi.pendingApply.why === 'typed'
                          ? af('mineChanged')
                          : af('lastDone')
                    }
                    details={referenceLines(createAi.pendingApply.references, {
                      missing: (items) => af('refMissing', { items }),
                      added: (items) => af('refAdded', { items }),
                    })}
                    applyLabel={
                      createAi.pendingApply.why === 'references'
                        ? af('refUseAnyway')
                        : createAi.pendingApply.why === 'typed'
                          ? af('applyAi')
                          : af('applyIt')
                    }
                    skipLabel={
                      createAi.pendingApply.why === 'typed' ? af('keepMine') : af('skipIt')
                    }
                    onApply={createAi.applyPending}
                    onSkip={createAi.skipPending}
                    {...(createAi.pendingApply.why === 'references' && createAi.pendingApply.retry
                      ? { retryLabel: af('refRetry'), onRetry: createAi.retryPending }
                      : {})}
                  />
                )}
                {createAi.note !== null && createAi.phase.kind !== 'running' && (
                  <AiNoteLine
                    text={createAi.note.text}
                    undoLabel={createAi.canUndo ? af('btnUndo') : af('btnHistory')}
                    onUndo={createAi.undo}
                  />
                )}
                {createAi.bodyUnmet !== null &&
                  createAi.phase.kind !== 'running' &&
                  !isUnmetResolved(createAi.bodyUnmet, 'body', bodyDraft) && (
                    <UnmetNotice
                      unmet={createAi.bodyUnmet}
                      field="body"
                      disabled={!createAi.ready}
                      onFix={() => {
                        if (createAi.bodyUnmet !== null) {
                          createAi.fixBodyUnmet(createAi.bodyUnmet);
                        }
                      }}
                      onDismiss={createAi.dismissBodyUnmet}
                    />
                  )}

                {hideBody ? null : editorMode === 'visual' ? (
                  <VisualMarkdownView
                    bodyContent={
                      work.type === 'article' ? displayBody(bodyDraft, titleDraft) : bodyDraft
                    }
                    resolveImage={mediaBundle.resolveMarkdownImage}
                    onPressImage={(uri, caption) => {
                      openLightbox([{ uri, caption }], 0);
                    }}
                    onPressVideo={(uri, title) => {
                      setVideoPlayerState({
                        visible: true,
                        uri,
                        title,
                        duration: null,
                        loading: false,
                        error: null,
                      });
                    }}
                    onRequestEdit={() => {
                      hapticSelection();
                      setEditorMode('source');
                    }}
                  />
                ) : (
                  <TextInput
                    value={bodyDraft}
                    onChangeText={(text) => {
                      setBodyDraft(text);
                      setDirty(true);
                      setSaveStateKey('mobile.saveUnsaved');
                    }}
                    onSelectionChange={(event) => {
                      bodySelectionRef.current = event.nativeEvent.selection;
                    }}
                    placeholder={t('mobile.editorBodyPlaceholder')}
                    placeholderTextColor={colors.ink3}
                    style={[styles.docBodyInput, { color: colors.ink }]}
                    multiline
                    textAlignVertical="top"
                    scrollEnabled={false}
                  />
                )}
                {work.type !== 'article' &&
                  !mediaPage &&
                  createAi.aiSetup.support === 'yes' &&
                  renderWorkBar('description')}
              </ScrollView>

              {mediaPage &&
                createAi.aiSetup.support === 'yes' &&
                (missingFields.length > 0 || createAi.aiFill.running) && (
                  <AdaptBottomBar
                    label={af('fillAll', { count: missingFields.length })}
                    busyLabel={createAi.aiFill.running ? af('docRunning') : undefined}
                    onStop={createAi.aiFill.run?.jobId != null ? createAi.aiFill.stop : undefined}
                    stopLabel={af('btnStop')}
                    stopState={createAi.aiFill.stopState}
                    stoppingLabel={af('btnStopping')}
                    stopFailedLabel={af('errStopFailed')}
                    disabled={!createAi.ready || createAi.aiFill.running}
                    bottomInset={0}
                    onPress={() => {
                      createAi.fillWork(
                        missingFields,
                        platformsForWorkType(work.type)[0] ?? 'xiaohongshu',
                      );
                    }}
                  />
                )}
              {work.type === 'article' && !articleBlank && createAi.aiSetup.support === 'yes' && (
                <AdaptBottomBar
                  label={af('docBar')}
                  busyLabel={createAi.phase.kind === 'running' ? af('docRunning') : undefined}
                  onStop={createAi.canStop ? createAi.stop : undefined}
                  stopLabel={af('btnStop')}
                  stopState={createAi.stopState}
                  stoppingLabel={af('btnStopping')}
                  stopFailedLabel={af('errStopFailed')}
                  disabled={!createAi.ready || createAi.phase.kind === 'running'}
                  bottomInset={0}
                  onPress={() => {
                    hapticSelection();
                    setDocSheetOpen(true);
                  }}
                />
              )}

              {/* Floating Markdown Formatting Bar in Source Mode */}
              {editorMode === 'source' && (
                <MarkdownToolbar
                  onApplyFormat={handleApplyMarkdownFormat}
                  onInsertImage={() => {
                    setInsertModalOpen(true);
                  }}
                  onOpenAiImage={() => {
                    setAiImageStudioOpen(true);
                  }}
                />
              )}

              {/* Editor Status Bar with Visual | Source Toggle */}
              <View
                style={[
                  styles.statusBar,
                  {
                    backgroundColor: colors.surface,
                    borderTopColor: colors.line,
                    borderTopWidth: theme.hairline,
                    paddingBottom: Math.max(10, insets.bottom),
                  },
                ]}
              >
                <View
                  style={[
                    styles.modePill,
                    {
                      backgroundColor: colors.sunken,
                      borderColor: colors.line,
                      borderWidth: theme.hairline,
                    },
                  ]}
                >
                  {(
                    [
                      { value: 'visual', label: t('mobile.editorModeVisual') },
                      { value: 'source', label: t('mobile.editorModeSource') },
                    ] as const
                  ).map((opt) => {
                    const active = editorMode === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => {
                          if (editorMode === opt.value) return;
                          hapticSelection();
                          setEditorMode(opt.value);
                        }}
                        hitSlop={6}
                        style={[styles.modePillBtn, active && { backgroundColor: colors.surface }]}
                      >
                        <Text
                          style={[
                            styles.modePillText,
                            {
                              color: active ? colors.ink : colors.ink3,
                              fontWeight: active ? '600' : '500',
                            },
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text
                  style={[styles.statusMeta, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}
                  numberOfLines={1}
                >
                  {t('mobile.charCount', { count: countChars(bodyDraft) })} · {t(saveStateKey)}
                </Text>

                {dirty && (
                  <Pressable
                    onPress={() => void saveWork(true)}
                    disabled={saving}
                    hitSlop={4}
                    style={({ pressed }) => [
                      styles.savePill,
                      {
                        backgroundColor: colors.accent,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}
                  >
                    {saving ? (
                      <ActivityIndicator size="small" color={colors.onAccent} />
                    ) : (
                      <Text style={[styles.savePillText, { color: colors.onAccent }]}>
                        {t('mobile.editorSaveBtn')}
                      </Text>
                    )}
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {stage === 'adapt' && (
            <View style={styles.adaptHost}>
              <ScrollView
                contentContainerStyle={[styles.scrollPane, styles.adaptScrollPane]}
                keyboardShouldPersistTaps="handled"
              >
                {/* Platform row: icon, name, what is left */}
                <AdaptPlatformRow
                  items={platformStates.map((x) => ({
                    ...x,
                    label: platformLabel(x.platform),
                  }))}
                  selected={platform}
                  onSelect={(p) => {
                    hapticSelection();
                    setPlatform(p as typeof platform);
                  }}
                />

                <CopyButton
                  text={copies.all}
                  read={() => copiesFrom(liveFields.current).all}
                  label={af('copyAll')}
                  accessibilityLabel={af('copyAllLabel')}
                  wide
                  quiet
                />

                {renderAiNotices()}

                {/* Title */}
                <AdaptCard
                  copy={copyOf('title', t('mobile.adaptTitleLabel'))}
                  label={t('mobile.adaptTitleLabel')}
                  counter={
                    limits.titleMaxChars !== null
                      ? `${String(Array.from(variantTitle).length)} / ${String(limits.titleMaxChars)}`
                      : undefined
                  }
                  counterBad={
                    limits.titleMaxChars !== null &&
                    Array.from(variantTitle).length > limits.titleMaxChars
                  }
                >
                  <TextInput
                    value={variantTitle}
                    key={inputEpoch.title}
                    onChangeText={typeTitleLive}
                    placeholder={t('mobile.adaptTitlePlaceholder')}
                    placeholderTextColor={colors.ink3}
                    style={[styles.formInput, styles.formInputTitle, { color: colors.ink }]}
                    multiline
                    scrollEnabled={false}
                  />
                  {renderAiBar('title')}
                </AdaptCard>

                {/* A picture post's or video's text on 小紅書 is the work's own description */}
                {workText && (
                  <AdaptCard
                    copy={copyOf('summary', af('descLabel'))}
                    label={af('descLabel')}
                    counter={`${String(Array.from(bodyDraft).length)} / 1000`}
                    counterBad={Array.from(bodyDraft).length > 1000}
                  >
                    <TextInput
                      key={descEpoch}
                      value={bodyDraft}
                      onChangeText={(next) => {
                        descTypedRef.current = next;
                        liveFields.current.description = next;
                        setBodyDraft(next);
                        setDirty(true);
                      }}
                      placeholder={af('descPlaceholder')}
                      placeholderTextColor={colors.ink3}
                      style={[styles.formInputMultiline, { color: colors.ink }]}
                      multiline
                    />
                    {work.type === 'image' && renderDescriptionBar()}
                  </AdaptCard>
                )}

                {limits.summaryMaxChars !== null && (
                  <AdaptCard
                    copy={copyOf(
                      'summary',
                      platform === 'wechat_mp'
                        ? t('mobile.adaptWechatSummaryLabel')
                        : t('mobile.adaptSummaryLabel'),
                    )}
                    label={
                      platform === 'wechat_mp'
                        ? t('mobile.adaptWechatSummaryLabel')
                        : t('mobile.adaptSummaryLabel')
                    }
                    counter={`${String(Array.from(variantSummary).length)} / ${String(limits.summaryMaxChars)}`}
                    counterBad={Array.from(variantSummary).length > limits.summaryMaxChars}
                  >
                    <TextInput
                      value={variantSummary}
                      key={inputEpoch.summary}
                      onChangeText={typeSummaryLive}
                      placeholder={t('mobile.adaptSummaryPlaceholder')}
                      placeholderTextColor={colors.ink3}
                      style={[styles.formInputMultiline, { color: colors.ink }]}
                      multiline
                    />
                    {renderAiBar('summary')}
                  </AdaptCard>
                )}

                {/* Tags */}
                <AdaptCard
                  copy={copyOf('tags', t('mobile.adaptTagsLabel'))}
                  label={t('mobile.adaptTagsLabel')}
                  counter={
                    limits.tagsMax !== null
                      ? `${String(variantTagsText.split(/[\s,，、#]+/u).filter((x) => x !== '').length)} / ${String(limits.tagsMax)}`
                      : undefined
                  }
                >
                  {!tagsEditing && variantTagsText.trim() !== '' ? (
                    <Pressable
                      onPress={() => {
                        setTagsEditing(true);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={t('mobile.adaptTagsLabel')}
                    >
                      <TagPills
                        tags={variantTagsText.split(/[\s,，、#]+/u).filter((x) => x !== '')}
                      />
                    </Pressable>
                  ) : (
                    <TextInput
                      value={variantTagsText}
                      key={inputEpoch.tags}
                      onChangeText={typeTagsLive}
                      onBlur={() => {
                        setTagsEditing(false);
                      }}
                      autoFocus={tagsEditing}
                      placeholder={t('mobile.adaptTagsPlaceholder')}
                      placeholderTextColor={colors.ink3}
                      style={[styles.formInput, { color: colors.ink }]}
                    />
                  )}
                  {renderAiBar('tags')}
                </AdaptCard>

                {/* Cover: a small thumbnail row, the AI pick inside the card */}
                <AdaptCard
                  label={t('mobile.adaptCoverTitle', { platform: platformLabel(platform) })}
                  counter={[
                    coverRatioLabel,
                    platformPreviewImages.length > 1
                      ? t('mobile.adaptImagesCount', { count: platformPreviewImages.length })
                      : '',
                  ]
                    .filter((x) => x !== '')
                    .join(' · ')}
                >
                  <View style={styles.coverRow}>
                    <Pressable
                      onPress={() => {
                        hapticLight();
                        if (coverShown && activeCoverUri !== null) {
                          openLightbox(
                            [
                              {
                                uri: activeCoverUri,
                                caption: t('mobile.adaptCoverTitle', {
                                  platform: platformLabel(platform),
                                }),
                              },
                            ],
                            0,
                          );
                        } else {
                          setCoverPickerPlatform(platform);
                          setCoverPickerOpen(true);
                        }
                      }}
                      accessibilityLabel={
                        coverShown
                          ? t('mobile.adaptCoverPreviewA11y')
                          : t('mobile.adaptCoverPickA11y')
                      }
                      style={[
                        styles.coverThumb,
                        coverThumbSize,
                        {
                          backgroundColor: colors.sunken,
                          borderColor: coverShown ? colors.ink : colors.line,
                          borderWidth: coverShown ? 1.5 : theme.hairline,
                        },
                      ]}
                    >
                      {frameCover !== null ? (
                        <VideoFrameCover
                          videoUrl={frameVideoUrl}
                          assetId={frameVideoId}
                          version="1"
                          seconds={frameCover.time_seconds}
                          crop={frameCover.crop}
                          waitForTap={frameRemote}
                          width={coverThumbSize.width}
                          height={coverThumbSize.height}
                        />
                      ) : coverShown && activeCoverUri !== null ? (
                        <Image
                          source={{ uri: activeCoverUri }}
                          style={styles.fullImg}
                          contentFit="cover"
                          transition={180}
                        />
                      ) : (
                        <View style={styles.coverEmptyInner}>
                          <SymbolIcon
                            name="photo.on.rectangle.angled"
                            size={22}
                            color={colors.ink3}
                          />
                        </View>
                      )}
                    </Pressable>
                    {platformPreviewImages
                      .filter((img) => img.uri !== activeCoverUri)
                      .slice(0, 5)
                      .map((img, idx) => (
                        <Pressable
                          key={`${img.uri}-${String(idx)}`}
                          onPress={() => {
                            hapticLight();
                            openLightbox(platformPreviewImages, platformPreviewImages.indexOf(img));
                          }}
                          style={[
                            styles.coverThumb,
                            coverThumbSize,
                            {
                              backgroundColor: colors.sunken,
                              borderColor: colors.line,
                              borderWidth: theme.hairline,
                            },
                          ]}
                        >
                          <Image
                            source={{ uri: img.uri }}
                            style={styles.fullImg}
                            contentFit="cover"
                            transition={150}
                          />
                        </Pressable>
                      ))}
                  </View>
                  {!coverShown && (
                    <Text style={[styles.descNote, { color: colors.ink3 }]}>
                      {af('coverUnset')}
                    </Text>
                  )}
                  <Pressable
                    onPress={() => {
                      hapticLight();
                      setCoverPickerPlatform(platform);
                      setCoverPickerOpen(true);
                    }}
                    accessibilityRole="button"
                    hitSlop={6}
                    style={styles.coverLink}
                  >
                    <Text style={[styles.coverLinkText, { color: colors.accent }]}>
                      {t('mobile.adaptCoverChangeBtn')}
                    </Text>
                  </Pressable>
                  {canCover ? (
                    renderAiBar('cover')
                  ) : (
                    <Text style={[styles.descNote, { color: colors.ink3 }]}>
                      {af('coverNeedImage')}
                    </Text>
                  )}
                </AdaptCard>

                <Pressable
                  onPress={() => void handleSaveVariant()}
                  disabled={variantSaving}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    {
                      backgroundColor: colors.sunken,
                      opacity: pressed || variantSaving ? 0.8 : 1,
                    },
                  ]}
                >
                  {variantSaving ? (
                    <ActivityIndicator size="small" color={colors.ink2} />
                  ) : (
                    <Text style={[styles.primaryBtnText, { color: colors.ink }]}>
                      {t('mobile.adaptSaveBtn', { platform: platformLabel(platform) })}
                    </Text>
                  )}
                </Pressable>

                {variantSavedBannerText !== null && (
                  <View style={[styles.okBanner, { backgroundColor: colors.okSoft }]}>
                    <SymbolIcon name="checkmark.circle.fill" size={15} color={colors.ok} />
                    <Text style={[styles.okBannerText, { color: colors.ok }]}>
                      {variantSavedBannerText}
                    </Text>
                  </View>
                )}
              </ScrollView>
              {renderAiBottom(false)}
            </View>
          )}

          {stage === 'publish' && (
            <View style={styles.adaptHost}>
              <ScrollView contentContainerStyle={[styles.scrollPane, styles.adaptScrollPane]}>
                {/* Platform row: icon, name, what is left */}
                <AdaptPlatformRow
                  items={platformStates.map((x) => ({
                    ...x,
                    label: platformLabel(x.platform),
                  }))}
                  selected={platform}
                  onSelect={(p) => {
                    hapticSelection();
                    setPlatform(p as typeof platform);
                  }}
                />

                {renderAiNotices()}

                <PublishCopyCard
                  rows={[
                    { key: 'title', label: t('mobile.adaptTitleLabel'), text: copies.title },
                    ...(hasSummary
                      ? [
                          {
                            key: 'summary',
                            label: workText
                              ? af('descLabel')
                              : platform === 'wechat_mp'
                                ? t('mobile.adaptWechatSummaryLabel')
                                : t('mobile.adaptSummaryLabel'),
                            text: copies.summary,
                          },
                        ]
                      : []),
                    { key: 'tags', label: t('mobile.adaptTagsLabel'), text: copies.tags },
                  ]}
                  all={copies.all}
                />

                {/* Publish check: every row is fixed in place; 「去修正」 still goes to the field */}
                <PublishChecklistCard
                  workId={work.id}
                  platform={platform}
                  workType={work.type}
                  separateRelayAccount={browserSite === 'wechat_mp' && activeVariant !== null}
                  refreshKey={checklistRefreshKey}
                  onJumpToAdapt={handleJumpToAdapt}
                  inPlace
                  fixRow={(item) => renderFixFor(item.id, item.level, item.placeholders)}
                  valueOf={(item) =>
                    item.id === 'title'
                      ? variantTitle.trim() || null
                      : item.id === 'summary'
                        ? variantSummary.trim() || null
                        : item.id === 'tags'
                          ? parseTags(variantTagsText)
                              .map((tag) => `#${tag}`)
                              .join(' ') || null
                          : null
                  }
                />

                {browserSite !== null && activeVariant !== null && (
                  <BrowserDraftCard
                    key={work.id + '/' + browserSite}
                    version={{
                      platform: browserSite,
                      workId: work.id,
                      workRevision: work.current_revision_id,
                      variantRevision: activeVariant.revision,
                    }}
                    title={variantTitle.trim() || titleDraft}
                    changed={dirty || unsavedPlatforms().includes(browserSite)}
                    blocked={
                      saving ||
                      variantSaving ||
                      sendingDraft ||
                      pendingOfflineDraft !== null ||
                      hasLocalOfflineDraft ||
                      aiFill.running ||
                      createAi.aiFill.running
                    }
                    prepare={async () => {
                      if (flushingDraftsRef.current) return null;
                      const sent = localTextRef.current;
                      if (dirty && autoSaveTimerRef.current !== null)
                        clearTimeout(autoSaveTimerRef.current);
                      const revision = dirty ? await saveWork(true) : work.current_revision_id;
                      if (!revision || !stillClean(localTextRef.current, sent)) return null;
                      if ((await flushDrafts([browserSite])) !== 'ok') return null;
                      const expected = savedVariant(browserSite);
                      if (!expected || unsavedPlatforms().includes(browserSite)) return null;
                      const view = await client.variants.get(work.id, browserSite);
                      if (
                        view.work_id !== work.id ||
                        view.platform !== browserSite ||
                        view.revision !== expected.revision ||
                        !stillClean(localTextRef.current, sent) ||
                        unsavedPlatforms().includes(browserSite)
                      )
                        return null;
                      return {
                        title: view.title,
                        images: view.images.length,
                        version: {
                          workId: work.id,
                          workRevision: revision,
                          platform: browserSite,
                          variantRevision: view.revision,
                        },
                      };
                    }}
                  />
                )}

                {/* Live Platform Preview */}
                {platform === 'wechat_mp' ? (
                  <>
                    <WechatPreviewWebView
                      title={activeVariant?.title ?? titleDraft}
                      markdown={fullMarkdown}
                      initialTheme={activeVariant?.layout_theme_effective ?? 'sujian'}
                      onSelectTheme={handleWechatThemeChange}
                      resolveImage={mediaBundle.resolveMarkdownImage}
                    />

                    {/* WeChat Draft Delivery Card */}
                    <View
                      style={[
                        styles.deliveryCard,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.line,
                          borderWidth: theme.hairline,
                        },
                      ]}
                    >
                      <View style={styles.deliveryHeader}>
                        <View style={styles.deliveryTitleWrap}>
                          <SymbolIcon name="paperplane.fill" size={16} color={colors.ok} />
                          <Text style={[styles.deliveryTitle, { color: colors.ink }]}>
                            {t('draftBrowser.wechatRelay')}
                          </Text>
                        </View>
                        <Text style={[styles.deliveryStatus, { color: colors.ink3 }]}>
                          {publishAccounts.length > 0
                            ? t('mobile.wechatLinkedAccount', {
                                name: publishAccounts[0]?.name ?? '',
                              })
                            : t('mobile.wechatNoAccount')}
                        </Text>
                      </View>

                      {!showWechatStepper && latestPub !== null && (
                        <Text
                          style={[
                            styles.deliveryMeta,
                            { color: colors.ink2, fontVariant: ['tabular-nums'] },
                          ]}
                        >
                          {t('mobile.wechatLastSent', {
                            status: latestPub.status,
                            time: formatRelativeTime(latestPub.updated_at),
                          })}
                        </Text>
                      )}

                      {showWechatStepper && (
                        <WechatUploadStepper
                          workId={work.id}
                          taskId={activeUploadTaskId}
                          initialPublication={latestPub}
                          onFinished={(finishedPub) => {
                            setPublications((prev) => [
                              finishedPub,
                              ...prev.filter((p) => p.id !== finishedPub.id),
                            ]);
                          }}
                          onRetrySend={() => {
                            void handleSendWechatDraft();
                          }}
                          onDismiss={() => {
                            setStepperDismissed(true);
                            setActiveTaskId(null);
                          }}
                        />
                      )}

                      <Pressable
                        onPress={() => void handleSendWechatDraft()}
                        disabled={sendingDraft}
                        style={({ pressed }) => [
                          styles.primaryBtn,
                          {
                            backgroundColor: colors.ok,
                            opacity: pressed || sendingDraft ? 0.8 : 1,
                          },
                        ]}
                      >
                        {sendingDraft ? (
                          <ActivityIndicator
                            size="small"
                            color={theme.isDark ? colors.bg : '#ffffff'}
                          />
                        ) : (
                          <Text
                            style={[
                              styles.primaryBtnText,
                              { color: theme.isDark ? colors.bg : '#ffffff' },
                            ]}
                          >
                            {t('mobile.wechatSendToDraftBtn')}
                          </Text>
                        )}
                      </Pressable>
                    </View>
                  </>
                ) : (
                  previewModel !== null && (
                    <View
                      style={[
                        styles.simCard,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.line,
                          borderWidth: theme.hairline,
                        },
                      ]}
                    >
                      <View style={styles.simHeader}>
                        <Text style={[styles.simPlatform, { color: colors.accent }]}>
                          {t('mobile.simPreviewTitle', { platform: platformLabel(platform) })}
                        </Text>
                        <Text
                          style={[
                            styles.simCount,
                            { color: colors.ink3, fontVariant: ['tabular-nums'] },
                          ]}
                        >
                          {previewModel.body.limit !== null
                            ? t('mobile.charCountWithLimit', {
                                count: previewModel.body.length,
                                limit: previewModel.body.limit,
                              })
                            : t('mobile.charCount', { count: previewModel.body.length })}
                        </Text>
                      </View>

                      <Text style={[styles.simTitle, { color: colors.ink }]}>
                        {previewModel.title.shown || t('mobile.untitledWork')}
                      </Text>

                      {frameCover !== null && platformPreviewImages.length === 0 && (
                        <VideoFrameCover
                          videoUrl={frameVideoUrl}
                          assetId={frameVideoId}
                          version="1"
                          seconds={frameCover.time_seconds}
                          crop={frameCover.crop}
                          waitForTap={frameRemote}
                          width={150}
                          height={200}
                        />
                      )}
                      {platformPreviewImages.length > 0 && (
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.simMediaRow}
                        >
                          {platformPreviewImages.map((img, idx) => (
                            <Pressable
                              key={`sim-${idx}`}
                              onPress={() => {
                                hapticLight();
                                openLightbox(platformPreviewImages, idx);
                              }}
                              style={[
                                styles.simMediaThumb,
                                {
                                  backgroundColor: colors.sunken,
                                  borderColor: colors.line,
                                  borderWidth: theme.hairline,
                                },
                              ]}
                            >
                              <Image
                                source={{ uri: img.uri }}
                                style={styles.fullImg}
                                contentFit="cover"
                                transition={150}
                              />
                            </Pressable>
                          ))}
                        </ScrollView>
                      )}

                      <Text style={[styles.simBody, { color: colors.ink2 }]}>
                        {previewModel.body.text || t('mobile.simEmptyBody')}
                      </Text>

                      {previewModel.tags.line !== '' && (
                        <Text style={[styles.simTags, { color: colors.accent }]}>
                          {previewModel.tags.line}
                        </Text>
                      )}
                    </View>
                  )
                )}
              </ScrollView>
              {renderAiBottom(true)}
            </View>
          )}
        </KeyboardAvoidingView>

        {/* AI Companion: right panel on iPad, bottom sheet modal on iPhone */}
        <AiCompanion
          workId={work.id}
          baseRevision={work.current_revision_id}
          bodyMarkdown={bodyDraft}
          mode={isPad ? 'panel' : 'sheet'}
          visible={aiOpen}
          onClose={() => {
            setAiOpen(false);
          }}
          onWorkMutated={() => {
            void loadWork();
          }}
        />
      </View>

      {/* Full-screen Image Lightbox */}
      <ImageLightboxModal
        visible={lightboxState.visible}
        items={lightboxState.items}
        initialIndex={lightboxState.initialIndex}
        onClose={() => {
          setLightboxState((prev) => ({ ...prev, visible: false }));
        }}
      />

      {/* Full-screen Video Player & Download Modal */}
      <VideoPlayerModal
        visible={videoPlayerState.visible}
        uri={videoPlayerState.uri}
        title={videoPlayerState.title}
        duration={videoPlayerState.duration}
        loading={videoPlayerState.loading}
        error={videoPlayerState.error}
        onClose={() => {
          videoReqSeqRef.current += 1;
          setVideoPlayerState((prev) => ({ ...prev, visible: false }));
        }}
      />

      {/* Insert Asset Modal (Mac Asset Library / iPhone Photo Album) */}
      <InsertAssetModal
        visible={insertModalOpen}
        workTitle={titleDraft}
        workId={work.id}
        appendToEnd={work.type === 'article' && work.storage_mode === 'managed'}
        onReload={
          dirty
            ? undefined
            : async () => {
                await loadWork(true);
              }
        }
        onClose={() => {
          setInsertModalOpen(false);
        }}
        onSelectAsset={handleInsertAsset}
      />

      {/* Revision History Sheet (QC-236) */}
      <RevisionHistorySheet
        visible={historyOpen}
        workId={work.id}
        currentRevisionId={work.current_revision_id}
        onClose={() => {
          setHistoryOpen(false);
        }}
        onRestored={handleRevisionRestored}
      />

      {/* Work Metadata & Trash Sheet (QC-238) */}
      <WorkMetaSheet
        visible={metaSheetOpen}
        work={work}
        onClose={() => {
          setMetaSheetOpen(false);
        }}
        onUpdated={handleMetaUpdated}
        onTrashed={handleWorkTrashed}
      />

      {/* Platform Cover Picker & AI Cover Studio (QC-237) */}
      <CoverPickerSheet
        visible={coverPickerOpen}
        onClose={() => {
          setCoverPickerOpen(false);
          setCoverPickerPlatform(null);
        }}
        workId={work.id}
        baseRevision={work.current_revision_id}
        workTitle={titleDraft || work.title}
        workSummary={effectiveCoverVariant?.summary ?? undefined}
        platform={effectiveCoverPlatform}
        currentCoverAssetId={effectiveCoverAssetId}
        mediaBundle={mediaBundle}
        onSelectCover={(assetId) => handleSelectVariantCover(assetId, effectiveCoverPlatform)}
        onInsertAsset={handleInsertAsset}
      />

      {/* AI Image Studio Modal for Illustrations (QC-237) */}
      {createAi.videoAsk !== null && (
        <VideoAskSheet
          visible
          sizeBytes={createAi.videoAsk.sizeBytes}
          seconds={createAi.videoAsk.seconds}
          costUsd={createAi.videoAsk.costUsd}
          provider={createAi.videoAsk.provider}
          onGo={createAi.confirmVideo}
          onCancel={createAi.cancelVideo}
        />
      )}
      {adaptVideoAsk !== null && (
        <VideoAskSheet
          visible
          sizeBytes={adaptVideoAsk.sizeBytes}
          seconds={adaptVideoAsk.seconds}
          costUsd={adaptVideoAsk.costUsd}
          provider={adaptVideoAsk.provider}
          onGo={confirmAdaptVideo}
          onCancel={cancelAdaptVideo}
        />
      )}
      <AiDocSheet
        visible={docSheetOpen}
        selectedChars={(() => {
          const sel = bodySelectionRef.current;
          return editorMode === 'source' && sel.end > sel.start
            ? writtenChars(bodyDraft.slice(sel.start, sel.end))
            : null;
        })()}
        totalChars={writtenChars(bodyDraft)}
        onClose={() => {
          setDocSheetOpen(false);
        }}
        onAction={(action, tone) => {
          createAi.rewrite(action, tone, docUseMemory ? 'normal' : 'off');
        }}
        onImage={() => {
          setAiImageStudioOpen(true);
        }}
        onAdapt={() => {
          setStage('adapt');
        }}
        memory={{
          items: createAi.workMemories.items,
          failed: createAi.workMemories.failed,
          offline: status !== 'online',
          checked: docUseMemory,
          onCheckedChange: setDocUseMemory,
          scopeLabel: createAi.workMemories.scopeLabel,
        }}
      />
      <AiFillSheet
        visible={createAi.consentOpen}
        platformLabel=""
        showScope={false}
        scope="one"
        onScope={() => undefined}
        items={[]}
        onToggle={() => undefined}
        material=""
        costUsd={undefined}
        status={createAi.aiSetup.status}
        needsConsent
        consentFailed={createAi.consentFailed}
        onAgree={createAi.agree}
        onStart={createAi.agree}
        onClose={createAi.closeConsent}
      />
      <AiImageStudioModal
        visible={aiImageStudioOpen}
        onClose={() => {
          setAiImageStudioOpen(false);
        }}
        workId={work.id}
        baseRevision={work.current_revision_id}
        workTitle={titleDraft || work.title}
        workSummary={activeVariant?.summary ?? undefined}
        initialPurpose="image"
        platform={platform}
        onInsertAsset={handleInsertAsset}
        onPickCover={(assetId) => handleSelectVariantCover(assetId, platform)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topChrome: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 10,
  },
  inlineHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingRight: 6,
  },
  backText: {
    fontSize: 15,
    fontWeight: '600',
  },
  inlineTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stageSegment: {
    flex: 1,
  },
  aiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    minHeight: 38,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  aiBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 10,
  },
  offlineBannerInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  offlineBannerText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  offlineBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  offlineActionBtn: {
    paddingHorizontal: 10,
    minHeight: 28,
    borderRadius: 999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineActionPrimaryText: {
    fontSize: 12,
    fontWeight: '700',
  },
  offlineActionSecondaryText: {
    fontSize: 12,
    fontWeight: '600',
  },
  offlinePillBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  workspaceRow: {
    flex: 1,
    flexDirection: 'row',
  },
  mainPane: {
    flex: 1,
  },
  editorContainer: {
    flex: 1,
  },
  editorScroll: {
    flex: 1,
  },
  editorContent: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 60,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  docMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  docTitleInput: {
    fontSize: 24,
    fontWeight: '700',
    lineHeight: 32,
    letterSpacing: -0.3,
    paddingVertical: 6,
  },
  titleRule: {
    marginVertical: 12,
  },
  docBodyInput: {
    fontSize: 16.5,
    lineHeight: 28,
    minHeight: 360,
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderCurve: 'continuous',
    padding: 2,
  },
  modePillBtn: {
    paddingHorizontal: 10,
    minHeight: 28,
    borderRadius: 999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modePillText: {
    fontSize: 12.5,
  },
  statusMeta: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
  },
  adaptMediaCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 14,
    gap: 12,
  },
  coverCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  coverCardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ratioChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  ratioChipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  coverStatusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  coverPreviewBox: {
    width: '100%',
    height: 152,
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  coverEmptyInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  coverEmptyText: {
    fontSize: 13,
    fontWeight: '500',
  },
  coverPickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  coverPickerBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  extraImagesWrap: {
    gap: 8,
    paddingTop: 2,
  },
  extraImagesLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  adaptMediaRow: {
    gap: 8,
  },
  adaptMediaThumb: {
    width: 72,
    height: 72,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  coverTag: {
    position: 'absolute',
    left: 6,
    top: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  coverTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  simMediaRow: {
    gap: 8,
  },
  simMediaThumb: {
    width: 148,
    height: 112,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  fullImg: {
    width: '100%',
    height: '100%',
  },
  savePill: {
    paddingHorizontal: 14,
    minHeight: 34,
    borderRadius: 999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  savePillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  adaptHost: { flex: 1 },
  formInputTitle: { fontSize: 17, fontWeight: '600', minHeight: 30 },
  descNote: { fontSize: 12.5, lineHeight: 18 },
  coverRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  coverThumb: { borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden' },
  coverLink: { alignSelf: 'flex-end', minHeight: 28, justifyContent: 'center' },
  coverLinkText: { fontSize: 13.5, fontWeight: '500' },
  adaptScrollPane: { paddingBottom: 24 },
  aiCoverBar: { marginTop: -8, paddingHorizontal: 4 },
  aiProgress: { fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  mediaTitleInput: { fontSize: 17, fontWeight: '600', paddingVertical: 4 },
  mediaDescInput: { fontSize: 15, lineHeight: 22, minHeight: 64, paddingVertical: 4 },
  aiError: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  aiErrorText: { flex: 1, fontSize: 13, lineHeight: 19 },
  aiErrorClose: { fontSize: 14, fontWeight: '600' },
  aiFloat: {
    position: 'absolute',
    right: 16,
    bottom: 24,
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  aiFloatText: { fontSize: 15, fontWeight: '600' },
  scrollPane: {
    padding: 16,
    paddingBottom: 40,
    gap: 16,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  platformTabs: {
    gap: 8,
  },
  platformChip: {
    paddingHorizontal: 15,
    minHeight: 36,
    borderRadius: 999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  platformChipText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  groupedForm: {
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  formRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  formLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  formLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  limitText: {
    fontSize: 12,
    fontWeight: '500',
  },
  formInput: {
    fontSize: 15.5,
    minHeight: 34,
    paddingVertical: 4,
  },
  formInputMultiline: {
    fontSize: 15,
    lineHeight: 22,
    minHeight: 84,
    textAlignVertical: 'top',
  },
  insetDivider: {
    marginLeft: 14,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  okBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  okBannerText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  deliveryCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 16,
    gap: 12,
  },
  deliveryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  deliveryTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deliveryTitle: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  deliveryStatus: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  deliveryMeta: {
    fontSize: 13,
  },
  simCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 16,
    gap: 10,
  },
  simHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  simPlatform: {
    fontSize: 13,
    fontWeight: '600',
  },
  simCount: {
    fontSize: 12,
  },
  simTitle: {
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 25,
  },
  simBody: {
    fontSize: 15,
    lineHeight: 23,
  },
  simTags: {
    fontSize: 13.5,
    fontWeight: '500',
  },
});
