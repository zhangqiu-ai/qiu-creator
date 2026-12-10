import {
  VideoUnderstandingResultSchema,
  type AiModelChoice,
  type AiOutputLanguage,
  type AssetRecord,
  type ConversationCommandName,
  type ConversationMessage,
  type ConversationTarget,
  type ConversationVariantField,
  type ConversationWriteResult,
  type Platform as CreatorPlatform,
  type WorkDetail,
  type WorkListItem,
} from '@qiu-creator/contracts';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parseMarkdownParagraphs } from '../components/AiCompanion';
import { AiImageStudioModal } from '../components/AiImageStudioModal';
import {
  AiModelPickerSheet,
  resolveModelBrand,
  type AiModelError,
  type AiModelItem,
} from '../components/AiModelPickerSheet';
import { InsertAssetModal } from '../components/InsertAssetModal';
import { LiquidGlassView } from '../components/LiquidGlassView';
import { SymbolIcon } from '../components/SymbolIcon';
import { formatWhen, t, useLocale } from '../i18n';
import { formatApiError } from '../lib/client';
import { createIdempotencyKey, PLATFORM_ORDER } from '../lib/format';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';

export interface AiBotScreenProps {
  /** Optional handler to open a work (used on iPad `PadSplitShell`). Defaults to `router.push`. */
  onOpenWork?: (workId: string) => void;
  /** Optional handler to jump to Mac Connection settings when disconnected. */
  onOpenConnect?: () => void;
  /** Extra bottom clearance when rendered above iPhone's floating NativeTabs bar. */
  floatingTabClearance?: number;
}

type ExtractPlatformStatus = 'pending' | 'running' | 'succeeded' | 'failed';

interface ExtractProgressState {
  running: boolean;
  platforms: Record<CreatorPlatform, ExtractPlatformStatus>;
  error: string | null;
}

const VARIANT_FIELDS: readonly ConversationVariantField[] = ['title', 'summary', 'tags'];

function platformShortName(platform: CreatorPlatform): string {
  switch (platform) {
    case 'xiaohongshu':
      return t('mobile.platformXiaohongshu');
    case 'wechat_mp':
      return t('mobile.platformWechatMpShort');
    case 'douyin':
      return t('mobile.platformDouyin');
    case 'wechat_channels':
      return t('mobile.platformWechatChannelsShort');
  }
}

function variantFieldName(field: ConversationVariantField): string {
  switch (field) {
    case 'title':
      return t('mobile.botFieldTitle');
    case 'summary':
      return t('mobile.botFieldSummary');
    case 'tags':
      return t('mobile.botFieldTags');
  }
}

function deriveTitleFromPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/^[\s#>*\-•]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '') return t('mobile.untitledArticle');
  const firstSentence = cleaned.split(/[。！？.!?\n]/)[0]?.trim() ?? cleaned;
  const candidate = firstSentence !== '' ? firstSentence : cleaned;
  return candidate.length > 36 ? `${candidate.slice(0, 36)}…` : candidate;
}

function formatVideoMarkdown(
  assetName: string,
  parsed: ReturnType<typeof VideoUnderstandingResultSchema.parse>,
): string {
  const lines: string[] = [];
  if (parsed.summary.trim() !== '') {
    lines.push(parsed.summary.trim(), '');
  }
  if (parsed.key_moments.length > 0) {
    lines.push('## Key Moments', '');
    for (const m of parsed.key_moments) {
      const mins = Math.floor(m.time_seconds / 60);
      const secs = Math.floor(m.time_seconds % 60);
      const stamp = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      lines.push(`- **${stamp} ${m.label}**: ${m.description}`);
    }
    lines.push('');
  }
  if (parsed.description_suggestions.length > 0) {
    lines.push('## Draft Notes', '');
    for (const desc of parsed.description_suggestions) {
      lines.push(desc, '');
    }
  }
  if (lines.length === 0) {
    lines.push(assetName);
  }
  return lines.join('\n').trim();
}

export function AiBotScreen({
  onOpenWork,
  onOpenConnect,
  floatingTabClearance = 84,
}: AiBotScreenProps): React.JSX.Element {
  useLocale();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { client, status, token, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors, v2, isDark, hairline } = theme;

  const isConnected = status === 'online' || (status === 'reconnecting' && token.trim() !== '');

  // Bound work & conversation state
  const [boundWork, setBoundWork] = useState<WorkDetail | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendingLabel, setSendingLabel] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<FlatList<ConversationMessage> | null>(null);

  // Target scope (Body full / Body paragraph / Platform variant field)
  const [selectedParagraphIdx, setSelectedParagraphIdx] = useState<number | null>(null);
  const [selectedVariantTarget, setSelectedVariantTarget] = useState<{
    platform: CreatorPlatform;
    field: ConversationVariantField;
  } | null>(null);
  const [scopePickerOpen, setScopePickerOpen] = useState(false);

  // Model & language preferences (synced with Mac)
  const [models, setModels] = useState<AiModelItem[]>([]);
  const [modelErrors, setModelErrors] = useState<AiModelError[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [selectedModel, setSelectedModel] = useState<AiModelChoice | null>(null);
  const [outputLanguage, setOutputLanguage] = useState<AiOutputLanguage>('follow');
  const [savingPref, setSavingPref] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);

  // Work picker & video picker modals
  const [workPickerOpen, setWorkPickerOpen] = useState(false);
  const [workSearch, setWorkSearch] = useState('');
  const [workList, setWorkList] = useState<WorkListItem[]>([]);
  const [workListLoading, setWorkListLoading] = useState(false);

  const [videoPickerOpen, setVideoPickerOpen] = useState(false);
  const [videoList, setVideoList] = useState<AssetRecord[]>([]);
  const [videoListLoading, setVideoListLoading] = useState(false);
  const [analyzingVideo, setAnalyzingVideo] = useState(false);

  // Sub-modals for AI Image Studio & Insert Asset
  const [imageStudioOpen, setImageStudioOpen] = useState(false);
  const [insertAssetOpen, setInsertAssetOpen] = useState(false);

  // 4-platform extraction state
  const [extractState, setExtractState] = useState<ExtractProgressState | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const paragraphs = useMemo(
    () => parseMarkdownParagraphs(boundWork?.markdown ?? ''),
    [boundWork?.markdown],
  );

  const activeParagraph = useMemo(() => {
    if (selectedParagraphIdx === null) return null;
    return paragraphs.find((p) => p.index === selectedParagraphIdx) ?? null;
  }, [paragraphs, selectedParagraphIdx]);

  useEffect(() => {
    if (selectedParagraphIdx !== null && activeParagraph === null) {
      setSelectedParagraphIdx(null);
    }
  }, [selectedParagraphIdx, activeParagraph]);

  const fetchModelsAndPreferences = useCallback(async () => {
    if (!isConnected) return;
    setModelsLoading(true);
    try {
      const [modelsRes, prefs] = await Promise.all([
        client.ai.models('chat'),
        client.ai.preferences(),
      ]);
      if (!mountedRef.current) return;
      setModels(modelsRes.items);
      setModelErrors(modelsRes.errors);
      setOutputLanguage(prefs.output_language);

      const remembered = prefs.last_models.rewrite ?? prefs.last_models.suggestions ?? null;
      if (remembered !== null) {
        setSelectedModel(remembered);
      } else {
        const def = modelsRes.items.find((i) => i.default) ?? modelsRes.items[0] ?? null;
        if (def !== null) {
          setSelectedModel({ provider: def.provider, model: def.model });
        }
      }
    } catch {
      // Non-fatal
    } finally {
      if (mountedRef.current) setModelsLoading(false);
    }
  }, [client, isConnected]);

  const refreshBoundWork = useCallback(
    async (workId: string) => {
      try {
        const detail = await client.works.get(workId);
        if (mountedRef.current) setBoundWork(detail);
      } catch {
        // Keep previous work snapshot if offline
      }
    },
    [client],
  );

  const fetchThread = useCallback(
    async (workId: string) => {
      setLoadingThread(true);
      try {
        const page = await client.conversation.list(workId, { limit: 60 });
        if (!mountedRef.current) return;
        setMessages(page.items);
        setError(null);
      } catch (err) {
        if (mountedRef.current) setError(formatApiError(err));
      } finally {
        if (mountedRef.current) setLoadingThread(false);
      }
    },
    [client],
  );

  useEffect(() => {
    void fetchModelsAndPreferences();
  }, [fetchModelsAndPreferences, changeEpoch]);

  useEffect(() => {
    if (boundWork === null || !isConnected) return;
    void fetchThread(boundWork.id);
    void refreshBoundWork(boundWork.id);
  }, [boundWork?.id, isConnected, changeEpoch, fetchThread, refreshBoundWork]);

  // 1.5s streaming poll fallback while any assistant message is still streaming
  useEffect(() => {
    if (boundWork === null || !isConnected) return;
    const hasStreaming = messages.some((m) => m.status === 'streaming');
    if (!hasStreaming) return;
    const workId = boundWork.id;
    const timer = setInterval(() => {
      void client.conversation
        .list(workId, { limit: 60 })
        .then((page) => {
          if (!mountedRef.current) return;
          setMessages(page.items);
          if (!page.items.some((m) => m.status === 'streaming')) {
            void refreshBoundWork(workId);
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      clearInterval(timer);
    };
  }, [boundWork, isConnected, messages, client, refreshBoundWork]);

  const handleSelectModel = async (choice: AiModelChoice) => {
    setSelectedModel(choice);
    setSavingPref(true);
    try {
      await client.ai.patchPreferences({
        last_models: { rewrite: choice, suggestions: choice },
      });
      hapticSuccess();
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setSavingPref(false);
    }
  };

  const handleSelectLanguage = async (lang: AiOutputLanguage) => {
    setOutputLanguage(lang);
    setSavingPref(true);
    try {
      await client.ai.patchPreferences({ output_language: lang });
      hapticSuccess();
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setSavingPref(false);
    }
  };

  const loadWorksForPicker = useCallback(
    async (query: string) => {
      setWorkListLoading(true);
      try {
        const res = await client.works.list({
          q: query.trim() !== '' ? query.trim() : undefined,
          limit: 40,
        });
        if (mountedRef.current) setWorkList(res.items);
      } catch (err) {
        if (mountedRef.current) setError(formatApiError(err));
      } finally {
        if (mountedRef.current) setWorkListLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    if (!workPickerOpen) return;
    const timer = setTimeout(() => {
      void loadWorksForPicker(workSearch);
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [workPickerOpen, workSearch, loadWorksForPicker]);

  const openVideoPicker = async () => {
    hapticLight();
    setVideoPickerOpen(true);
    setVideoListLoading(true);
    try {
      const res = await client.assets.list({ kind: 'video', limit: 30 });
      if (mountedRef.current) setVideoList(res.items);
    } catch (err) {
      if (mountedRef.current) setError(formatApiError(err));
    } finally {
      if (mountedRef.current) setVideoListLoading(false);
    }
  };

  const bindWorkById = async (workId: string) => {
    hapticSelection();
    setWorkPickerOpen(false);
    setSelectedParagraphIdx(null);
    setSelectedVariantTarget(null);
    setExtractState(null);
    setNotice(null);
    setError(null);
    try {
      const detail = await client.works.get(workId);
      if (!mountedRef.current) return;
      setBoundWork(detail);
      await fetchThread(workId);
    } catch (err) {
      hapticError();
      if (mountedRef.current) setError(formatApiError(err));
    }
  };

  const handleAnalyzeVideoToDraft = async (asset: AssetRecord) => {
    if (analyzingVideo) return;
    setVideoPickerOpen(false);
    setAnalyzingVideo(true);
    setSendingLabel(t('mobile.botAnalyzingVideo'));
    setError(null);
    hapticLight();

    const isMounted = (): boolean => mountedRef.current;
    try {
      const res = await client.ai.analyzeVideo(asset.id, { language: outputLanguage });
      let job = res.job;
      let attempts = 0;
      while (
        (job.status === 'queued' || job.status === 'running') &&
        attempts < 60 &&
        isMounted()
      ) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1500);
        });
        if (!isMounted()) return;
        job = await client.ai.job(job.id);
        attempts += 1;
      }

      if (!isMounted()) return;
      if (job.status !== 'succeeded') {
        hapticError();
        setError(
          t('mobile.botCallFailed', {
            reason: job.error_detail ?? t('mobile.botCallFailedFallback'),
          }),
        );
        return;
      }

      const parsed = VideoUnderstandingResultSchema.safeParse(job.result);
      const assetName = asset.original_name ?? '';
      const title =
        (parsed.success && parsed.data.title_suggestions[0]) ||
        assetName.replace(/\.[^.]+$/, '') ||
        t('mobile.untitledArticle');
      const markdown = parsed.success ? formatVideoMarkdown(assetName, parsed.data) : assetName;

      const created = await client.works.create({
        title,
        type: 'article',
        source: 'ios-app',
        markdown,
      });

      if (!isMounted()) return;
      hapticSuccess();
      setBoundWork(created);
      setMessages([]);
      setSelectedParagraphIdx(null);
      setSelectedVariantTarget(null);
      setNotice(t('mobile.botAutoCreatedWork', { title: created.title }));
    } catch (err) {
      hapticError();
      if (mountedRef.current) setError(formatApiError(err));
    } finally {
      if (mountedRef.current) {
        setAnalyzingVideo(false);
        setSendingLabel(null);
      }
    }
  };

  const buildTarget = (command?: ConversationCommandName): ConversationTarget => {
    if (command === 'check_publish') {
      return { kind: 'body', scope: 'full', label: t('mobile.botTargetFull') };
    }
    if (selectedVariantTarget !== null) {
      return {
        kind: 'variant',
        platform: selectedVariantTarget.platform,
        field: selectedVariantTarget.field,
      };
    }
    if (activeParagraph !== null) {
      return {
        kind: 'body',
        scope: 'range',
        range: { start: activeParagraph.start, end: activeParagraph.end },
        label: t('mobile.botTargetParagraph', { n: activeParagraph.index }),
      };
    }
    return { kind: 'body', scope: 'full', label: t('mobile.botTargetFull') };
  };

  const sendMessage = async (text: string, command?: ConversationCommandName) => {
    const cleanText = text.trim();
    if (cleanText === '' && command === undefined) return;
    if (!isConnected || sending) return;

    setSending(true);
    setError(null);
    hapticLight();

    try {
      let targetWork = boundWork;
      if (targetWork === null) {
        setSendingLabel(t('mobile.botDraftingNewWork'));
        const derivedTitle = deriveTitleFromPrompt(cleanText);
        targetWork = await client.works.create({
          title: derivedTitle,
          type: 'article',
          source: 'ios-app',
          markdown: '',
        });
        if (!mountedRef.current) return;
        setBoundWork(targetWork);
        setNotice(t('mobile.botAutoCreatedWork', { title: targetWork.title }));
      } else {
        setSendingLabel(t('mobile.botThinking'));
      }

      const response = await client.conversation.send(targetWork.id, {
        text: cleanText,
        target: buildTarget(command),
        command: command !== undefined ? { name: command } : undefined,
        base_revision: targetWork.current_revision_id,
        idempotency_key: createIdempotencyKey('aibot'),
        language: outputLanguage,
        provider: selectedModel?.provider,
        model: selectedModel?.model,
      });

      if (!mountedRef.current) return;
      setDraft('');
      setMessages((prev) => [...prev, response.author, response.assistant]);
      if (response.assistant.result !== null) {
        void refreshBoundWork(targetWork.id);
      }
      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: true });
      }, 120);
    } catch (err) {
      hapticError();
      if (mountedRef.current) setError(formatApiError(err));
    } finally {
      if (mountedRef.current) {
        setSending(false);
        setSendingLabel(null);
      }
    }
  };

  const handleExtractAllPlatforms = async () => {
    if (boundWork === null || extractState?.running) return;
    const activeChoice =
      selectedModel ??
      (models[0] !== undefined ? { provider: models[0].provider, model: models[0].model } : null);

    if (activeChoice === null) {
      hapticError();
      setError(t('mobile.botNoModelConfigured'));
      return;
    }

    hapticSelection();
    setError(null);
    const workId = boundWork.id;
    const initialMap: Record<CreatorPlatform, ExtractPlatformStatus> = {
      xiaohongshu: 'running',
      wechat_mp: 'running',
      douyin: 'running',
      wechat_channels: 'running',
    };
    setExtractState({ running: true, platforms: initialMap, error: null });

    const jobByPlatform = new Map<CreatorPlatform, string>();
    const nextStatuses: Record<CreatorPlatform, ExtractPlatformStatus> = { ...initialMap };

    const settled = await Promise.allSettled(
      PLATFORM_ORDER.map(async (platform) => {
        const res = await client.ai.extract(
          workId,
          {
            platform,
            provider: activeChoice.provider,
            model: activeChoice.model,
            language: outputLanguage,
          },
          { idempotencyKey: createIdempotencyKey(`ext-${platform}`) },
        );
        return { platform, jobId: res.job.id, status: res.job.status };
      }),
    );

    let firstErr: string | null = null;
    for (let i = 0; i < PLATFORM_ORDER.length; i += 1) {
      const platform = PLATFORM_ORDER[i];
      const item = settled[i];
      if (platform === undefined || item === undefined) continue;
      if (item.status === 'fulfilled') {
        if (item.value.status === 'succeeded') {
          nextStatuses[platform] = 'succeeded';
        } else if (item.value.status === 'failed' || item.value.status === 'cancelled') {
          nextStatuses[platform] = 'failed';
        } else {
          jobByPlatform.set(platform, item.value.jobId);
          nextStatuses[platform] = 'running';
        }
      } else {
        nextStatuses[platform] = 'failed';
        if (firstErr === null) firstErr = formatApiError(item.reason);
      }
    }

    const isMounted = (): boolean => mountedRef.current;
    if (!isMounted()) return;
    setExtractState({
      running: jobByPlatform.size > 0,
      platforms: { ...nextStatuses },
      error: firstErr,
    });

    let attempts = 0;
    while (jobByPlatform.size > 0 && attempts < 45 && isMounted()) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 1200);
      });
      if (!isMounted()) return;
      attempts += 1;

      const entries = Array.from(jobByPlatform.entries());
      await Promise.allSettled(
        entries.map(async ([platform, jobId]) => {
          const job = await client.ai.job(jobId);
          if (job.status === 'succeeded') {
            nextStatuses[platform] = 'succeeded';
            jobByPlatform.delete(platform);
          } else if (job.status === 'failed' || job.status === 'cancelled') {
            nextStatuses[platform] = 'failed';
            jobByPlatform.delete(platform);
          }
        }),
      );

      if (!isMounted()) return;
      setExtractState({
        running: jobByPlatform.size > 0,
        platforms: { ...nextStatuses },
        error: firstErr,
      });
    }

    if (!isMounted()) return;
    const anySucceeded = PLATFORM_ORDER.some((p) => nextStatuses[p] === 'succeeded');
    setExtractState({
      running: false,
      platforms: { ...nextStatuses },
      error: anySucceeded ? null : (firstErr ?? t('mobile.botExtractAllFailed')),
    });
    if (anySucceeded) {
      hapticSuccess();
      void refreshBoundWork(workId);
    } else {
      hapticError();
    }
  };

  const handleUndo = async (messageId: string, result: ConversationWriteResult) => {
    if (boundWork === null) return;
    setUndoingId(messageId);
    try {
      if (result.kind === 'body') {
        await client.works.restore(boundWork.id, result.before_revision, {
          base_revision: boundWork.current_revision_id,
        });
      } else {
        await client.variants.undo(boundWork.id, {
          changes: [
            {
              platform: result.platform,
              base_revision: result.kind === 'variant' ? result.revision : result.before_revision,
              ai_job_id: result.ai_job_id,
            },
          ],
        });
      }
      hapticSuccess();
      await refreshBoundWork(boundWork.id);
      await fetchThread(boundWork.id);
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.botUndoFailed'), formatApiError(err));
    } finally {
      if (mountedRef.current) setUndoingId(null);
    }
  };

  const handleInsertAssetIntoWork = async (asset: AssetRecord) => {
    if (boundWork === null) return;
    const alt =
      (asset.original_name ?? '').replace(/\.[^.]+$/, '') || t('mobile.defaultImageLabel');
    const insertion = `\n\n![${alt}](asset://${asset.id})\n`;
    const nextMarkdown = `${boundWork.markdown.trimEnd()}${insertion}`;
    const updated = await client.works.patch(
      boundWork.id,
      {
        base_revision: boundWork.current_revision_id,
        markdown: nextMarkdown,
      },
      { ifMatch: boundWork.current_revision_id },
    );
    if (mountedRef.current) {
      setBoundWork(updated);
      hapticSuccess();
    }
  };

  const handleClearChat = () => {
    if (boundWork === null) return;
    const workId = boundWork.id;
    Alert.alert(t('mobile.botClearTitle'), t('mobile.botClearMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mobile.botClearConfirm'),
        style: 'destructive',
        onPress: () => {
          void client.conversation
            .clear(workId)
            .then(() => {
              hapticSuccess();
              if (mountedRef.current) setMessages([]);
            })
            .catch((err: unknown) => {
              Alert.alert(t('mobile.botClearFailed'), formatApiError(err));
            });
        },
      },
    ]);
  };

  const openEditorForBoundWork = () => {
    if (boundWork === null) return;
    hapticLight();
    if (onOpenWork !== undefined) {
      onOpenWork(boundWork.id);
    } else {
      router.push(`/work/${boundWork.id}`);
    }
  };

  const handleGoConnect = () => {
    hapticLight();
    if (onOpenConnect !== undefined) {
      onOpenConnect();
    } else {
      router.navigate('/settings/connection');
    }
  };

  const activeTargetLabel =
    selectedVariantTarget !== null
      ? t('mobile.botTargetVariant', {
          platform: platformShortName(selectedVariantTarget.platform),
          field: variantFieldName(selectedVariantTarget.field),
        })
      : activeParagraph !== null
        ? t('mobile.botTargetParagraph', { n: activeParagraph.index })
        : t('mobile.botTargetFull');

  const activeBrand =
    selectedModel !== null ? resolveModelBrand(selectedModel.provider, selectedModel.model) : null;

  const composerPlaceholder =
    boundWork === null
      ? t('mobile.botPlaceholderUnbound')
      : activeParagraph !== null
        ? t('mobile.botPlaceholderParagraph', {
            label: t('mobile.botTargetParagraphShort', { n: activeParagraph.index }),
          })
        : t('mobile.botPlaceholderBound');

  const renderMessage = ({ item }: { item: ConversationMessage }) => {
    const isAuthor = item.role === 'author';
    const isStreaming = item.status === 'streaming';
    const isFailed = item.status === 'failed';
    const isConflict = item.status === 'conflict';

    const authorBg = isDark ? '#34343B' : v2.actionPrimary;
    const authorText = isDark ? '#F0F0F3' : v2.onActionPrimary;

    return (
      <View style={[styles.msgRow, isAuthor ? styles.msgRowRight : styles.msgRowLeft]}>
        <View
          style={[
            styles.bubble,
            isAuthor
              ? [styles.userBubble, { backgroundColor: authorBg }]
              : [
                  styles.aiBubble,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: hairline,
                  },
                ],
          ]}
        >
          {!isAuthor && (
            <View style={styles.assistantHeader}>
              <SymbolIcon name="sparkles" size={12} color={v2.accentAi} />
              <Text style={[styles.assistantLabel, { color: v2.accentAi }]} numberOfLines={1}>
                {t('mobile.botAssistantName')}
                {item.model !== null ? ` · ${item.model}` : ''}
              </Text>
              {isStreaming && <ActivityIndicator size="small" color={v2.accentAi} />}
            </View>
          )}

          {isAuthor && item.target.kind === 'body' && item.target.label !== undefined && (
            <View style={styles.authorTargetBadge}>
              <Text style={[styles.authorTargetText, { color: authorText }]}>
                {item.target.label}
              </Text>
            </View>
          )}

          {isAuthor && item.target.kind === 'variant' && (
            <View style={styles.authorTargetBadge}>
              <Text style={[styles.authorTargetText, { color: authorText }]}>
                {t('mobile.botTargetVariant', {
                  platform: platformShortName(item.target.platform),
                  field: variantFieldName(item.target.field),
                })}
              </Text>
            </View>
          )}

          {item.text !== '' && (
            <Text style={[styles.msgText, { color: isAuthor ? authorText : colors.ink }]}>
              {item.text}
            </Text>
          )}

          {isStreaming && item.text === '' && (
            <Text style={[styles.streamingHint, { color: colors.ink3 }]}>
              {t('mobile.botThinking')}
            </Text>
          )}

          {isFailed && (
            <Text style={[styles.statusNote, { color: colors.bad }]}>
              {t('mobile.botCallFailed', {
                reason: item.error_detail ?? item.error_code ?? t('mobile.botCallFailedFallback'),
              })}
            </Text>
          )}

          {isConflict && item.conflict !== null && (
            <View
              style={[
                styles.resultCard,
                {
                  backgroundColor: colors.warnSoft,
                  borderColor: colors.warn,
                  borderWidth: hairline,
                },
              ]}
            >
              <Text style={[styles.resultTitle, { color: colors.warn }]}>
                {t('mobile.botConflictNotApplied')}
              </Text>
              <Text style={[styles.resultSub, { color: colors.ink2 }]} numberOfLines={4}>
                {item.conflict.candidate}
              </Text>
            </View>
          )}

          {item.result !== null && (
            <View
              style={[
                styles.resultCard,
                {
                  backgroundColor: colors.okSoft,
                  borderColor: colors.ok,
                  borderWidth: hairline,
                },
              ]}
            >
              <View style={styles.resultTop}>
                <View style={styles.resultInfo}>
                  <SymbolIcon name="checkmark.circle.fill" size={14} color={colors.ok} />
                  <Text style={[styles.resultTitle, { color: colors.ok }]} numberOfLines={1}>
                    {item.result.kind === 'body'
                      ? t('mobile.botAppliedBody')
                      : t('mobile.botAppliedVariant')}
                  </Text>
                </View>

                {item.result.kind !== 'extract' && (
                  <Text
                    style={[
                      styles.resultChars,
                      { color: colors.ink2, fontVariant: ['tabular-nums'] },
                    ]}
                  >
                    {t('mobile.botCharDiff', {
                      before: item.result.before_chars,
                      after: item.result.after_chars,
                    })}
                  </Text>
                )}
              </View>

              {item.result.restorable && (
                <View style={[styles.resultActions, { borderTopColor: colors.line }]}>
                  <Pressable
                    onPress={openEditorForBoundWork}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.resultActionBtn,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <Text style={[styles.resultActionText, { color: colors.ink }]}>
                      {t('mobile.botOpenEditor')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      if (item.result !== null) {
                        void handleUndo(item.id, item.result);
                      }
                    }}
                    disabled={undoingId === item.id}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.resultActionBtn,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    {undoingId === item.id ? (
                      <ActivityIndicator size="small" color={colors.ok} />
                    ) : (
                      <Text style={[styles.resultActionText, { color: colors.ok }]}>
                        {t('mobile.botUndo')}
                      </Text>
                    )}
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    );
  };

  if (!isConnected) {
    return (
      <View style={[styles.root, styles.disconnectedWrap, { backgroundColor: colors.bg }]}>
        <View
          style={[
            styles.disconnectedCard,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              borderWidth: hairline,
            },
          ]}
        >
          <View style={[styles.disconnectedIcon, { backgroundColor: colors.sunken }]}>
            <SymbolIcon name="sparkles" size={24} color={v2.accentAi} />
          </View>
          <Text style={[styles.disconnectedTitle, { color: colors.ink }]}>
            {t('mobile.botNotConnectedTitle')}
          </Text>
          <Text style={[styles.disconnectedDesc, { color: colors.ink2 }]}>
            {t('mobile.botNotConnectedDesc')}
          </Text>
          <Pressable
            onPress={handleGoConnect}
            style={({ pressed }) => [
              styles.disconnectedCta,
              { backgroundColor: v2.actionPrimary, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={[styles.disconnectedCtaText, { color: v2.onActionPrimary }]}>
              {t('mobile.worksGoConnect')}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
    >
      {/* Top Floating Liquid Glass Context Bar */}
      <View style={styles.topContextWrap}>
        <LiquidGlassView
          variant="regular"
          radius={20}
          elevated={false}
          contentStyle={styles.topContextInner}
        >
          {boundWork === null ? (
            <View style={styles.contextRow}>
              <View style={styles.contextLeft}>
                <SymbolIcon name="sparkles" size={14} color={v2.accentAi} />
                <Text style={[styles.contextTitle, { color: colors.ink }]} numberOfLines={1}>
                  {t('mobile.botFreeCreation')}
                </Text>
              </View>
              <View style={styles.contextRight}>
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setWorkPickerOpen(true);
                  }}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.contextChip,
                    { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <SymbolIcon name="doc.text" size={12} color={colors.ink} />
                  <Text style={[styles.contextChipText, { color: colors.ink }]} numberOfLines={1}>
                    {t('mobile.botSelectWork')}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setModelSheetOpen(true);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.botModelBarA11y')}
                  style={({ pressed }) => [
                    styles.contextChip,
                    { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Text
                    style={[
                      styles.contextChipText,
                      {
                        color:
                          activeBrand !== null
                            ? isDark
                              ? activeBrand.darkColor
                              : activeBrand.color
                            : colors.ink2,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {selectedModel?.model ?? t('mobile.botDefaultModel')}
                  </Text>
                  <SymbolIcon name="chevron.down" size={10} color={colors.ink3} />
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.boundContextStack}>
              <View style={styles.contextRow}>
                <Pressable
                  onPress={openEditorForBoundWork}
                  hitSlop={6}
                  style={({ pressed }) => [styles.contextLeft, { opacity: pressed ? 0.72 : 1 }]}
                >
                  <SymbolIcon name="doc.text.fill" size={14} color={v2.accentAi} />
                  <Text style={[styles.contextTitle, { color: colors.ink }]} numberOfLines={1}>
                    {boundWork.title || t('mobile.untitledWork')}
                  </Text>
                  <Text
                    style={[
                      styles.contextMeta,
                      { color: colors.ink3, fontVariant: ['tabular-nums'] },
                    ]}
                    numberOfLines={1}
                  >
                    {t('mobile.charCount', { count: boundWork.markdown.length })}
                  </Text>
                </Pressable>
                <View style={styles.contextRight}>
                  <Pressable
                    onPress={() => {
                      hapticLight();
                      setWorkPickerOpen(true);
                    }}
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.contextChip,
                      { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                    ]}
                  >
                    <Text style={[styles.contextChipText, { color: colors.ink }]}>
                      {t('mobile.botSwitchWork')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={openEditorForBoundWork}
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.contextChip,
                      { backgroundColor: v2.actionPrimary, opacity: pressed ? 0.78 : 1 },
                    ]}
                  >
                    <Text style={[styles.contextChipText, { color: v2.onActionPrimary }]}>
                      {t('mobile.botOpenEditor')}
                    </Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.contextSubRow}>
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setScopePickerOpen(true);
                  }}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.contextChip,
                    { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <SymbolIcon name="scope" size={11} color={v2.accentAi} />
                  <Text style={[styles.contextChipText, { color: colors.ink }]} numberOfLines={1}>
                    {activeTargetLabel}
                  </Text>
                  <SymbolIcon name="chevron.down" size={9} color={colors.ink3} />
                </Pressable>

                <Pressable
                  onPress={() => {
                    hapticLight();
                    setModelSheetOpen(true);
                  }}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.botModelBarA11y')}
                  style={({ pressed }) => [
                    styles.contextChip,
                    { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Text
                    style={[
                      styles.contextChipText,
                      {
                        color:
                          activeBrand !== null
                            ? isDark
                              ? activeBrand.darkColor
                              : activeBrand.color
                            : colors.ink2,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {selectedModel?.model ?? t('mobile.botDefaultModel')}
                  </Text>
                  <SymbolIcon name="chevron.down" size={9} color={colors.ink3} />
                </Pressable>
              </View>
            </View>
          )}
        </LiquidGlassView>
      </View>

      {/* Notice / Error / Extraction Progress Banners */}
      {notice !== null && (
        <View style={[styles.banner, { backgroundColor: colors.okSoft }]}>
          <Text style={[styles.bannerText, { color: colors.ok }]} numberOfLines={2}>
            {notice}
          </Text>
        </View>
      )}

      {error !== null && (
        <View style={[styles.banner, { backgroundColor: colors.badSoft }]}>
          <Text style={[styles.bannerText, { color: colors.bad }]} numberOfLines={3}>
            {error}
          </Text>
        </View>
      )}

      {extractState !== null && (
        <View
          style={[
            styles.extractBanner,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              borderWidth: hairline,
            },
          ]}
        >
          <View style={styles.extractHeader}>
            <Text style={[styles.extractTitle, { color: colors.ink }]}>
              {extractState.running
                ? t('mobile.botExtractingAll')
                : extractState.error !== null
                  ? extractState.error
                  : t('mobile.botExtractedAllDone')}
            </Text>
            {!extractState.running && (
              <Pressable
                onPress={() => {
                  setExtractState(null);
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.botCloseExtractA11y')}
              >
                <SymbolIcon name="xmark" size={12} color={colors.ink3} />
              </Pressable>
            )}
          </View>
          <View style={styles.extractPills}>
            {PLATFORM_ORDER.map((platform) => {
              const st = extractState.platforms[platform];
              const color =
                st === 'succeeded' ? colors.ok : st === 'failed' ? colors.bad : v2.accentAi;
              return (
                <View
                  key={platform}
                  style={[styles.extractPill, { backgroundColor: colors.sunken }]}
                >
                  {st === 'running' ? (
                    <ActivityIndicator size="small" color={v2.accentAi} />
                  ) : (
                    <SymbolIcon
                      name={st === 'succeeded' ? 'checkmark.circle.fill' : 'exclamationmark.circle'}
                      size={11}
                      color={color}
                    />
                  )}
                  <Text style={[styles.extractPillText, { color: colors.ink }]}>
                    {platformShortName(platform)}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {/* Main Message Canvas (Clean bgApp, zero glass on reading cards) */}
      {boundWork === null ? (
        <ScrollView
          contentContainerStyle={styles.welcomeScroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.welcomeHeader}>
            <Text style={[styles.welcomeTitle, { color: colors.ink }]}>
              {t('mobile.botWelcomeUnboundTitle')}
            </Text>
            <Text style={[styles.welcomeLead, { color: colors.ink2 }]}>
              {t('mobile.botWelcomeUnboundLead')}
            </Text>
          </View>

          <View style={styles.starterList}>
            <Pressable
              onPress={() => {
                hapticSelection();
                setDraft(t('mobile.botCardDraftPrompt'));
              }}
              style={({ pressed }) => [
                styles.starterCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <View style={[styles.starterIcon, { backgroundColor: colors.sunken }]}>
                <SymbolIcon name="sparkles" size={18} color={v2.accentAi} />
              </View>
              <View style={styles.starterTextCol}>
                <Text style={[styles.starterTitle, { color: colors.ink }]}>
                  {t('mobile.botCardDraftTitle')}
                </Text>
                <Text style={[styles.starterDesc, { color: colors.ink2 }]}>
                  {t('mobile.botCardDraftDesc')}
                </Text>
              </View>
              <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
            </Pressable>

            <Pressable
              onPress={() => {
                hapticSelection();
                setWorkPickerOpen(true);
              }}
              style={({ pressed }) => [
                styles.starterCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <View style={[styles.starterIcon, { backgroundColor: colors.sunken }]}>
                <SymbolIcon name="doc.text" size={18} color={colors.ink} />
              </View>
              <View style={styles.starterTextCol}>
                <Text style={[styles.starterTitle, { color: colors.ink }]}>
                  {t('mobile.botSelectWork')}
                </Text>
                <Text style={[styles.starterDesc, { color: colors.ink2 }]}>
                  {t('mobile.botWelcomeBoundLead')}
                </Text>
              </View>
              <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
            </Pressable>

            <Pressable
              onPress={() => {
                void openVideoPicker();
              }}
              disabled={analyzingVideo}
              style={({ pressed }) => [
                styles.starterCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed || analyzingVideo ? 0.72 : 1,
                },
              ]}
            >
              <View style={[styles.starterIcon, { backgroundColor: colors.sunken }]}>
                {analyzingVideo ? (
                  <ActivityIndicator size="small" color={v2.accentAi} />
                ) : (
                  <SymbolIcon name="film" size={18} color={colors.ink} />
                )}
              </View>
              <View style={styles.starterTextCol}>
                <Text style={[styles.starterTitle, { color: colors.ink }]}>
                  {t('mobile.botCardVideoTitle')}
                </Text>
                <Text style={[styles.starterDesc, { color: colors.ink2 }]}>
                  {analyzingVideo ? t('mobile.botAnalyzingVideo') : t('mobile.botCardVideoDesc')}
                </Text>
              </View>
              <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
            </Pressable>
          </View>
        </ScrollView>
      ) : loadingThread && messages.length === 0 ? (
        <View style={styles.centerLoading}>
          <ActivityIndicator color={v2.accentAi} />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderMessage}
          contentContainerStyle={styles.messagesList}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <View style={styles.boundEmpty}>
              <Text style={[styles.welcomeTitle, { color: colors.ink }]}>
                {t('mobile.botWelcomeBoundTitle')}
              </Text>
              <Text style={[styles.welcomeLead, { color: colors.ink2 }]}>
                {t('mobile.botWelcomeBoundLead')}
              </Text>
            </View>
          }
        />
      )}

      {/* Quick Command Chips + Floating Liquid Glass Composer */}
      <View
        style={[
          styles.composerDock,
          { paddingBottom: Math.max(floatingTabClearance, insets.bottom + 12) },
        ]}
      >
        {boundWork !== null && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.quickChipsRow}
            keyboardShouldPersistTaps="handled"
          >
            <Pressable
              onPress={() => {
                void sendMessage(t('mobile.botPromptPolish'), 'polish');
              }}
              disabled={sending}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <SymbolIcon name="sparkles" size={11} color={v2.accentAi} />
              <Text style={[styles.quickChipText, { color: colors.ink }]}>
                {activeParagraph !== null
                  ? t('mobile.botChipPolishPara')
                  : t('mobile.botChipPolish')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void sendMessage(t('mobile.botPromptShorten'), 'shorten');
              }}
              disabled={sending}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text style={[styles.quickChipText, { color: colors.ink }]}>
                {t('mobile.botChipShorten')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void sendMessage(t('mobile.botPromptExpand'), 'expand');
              }}
              disabled={sending}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text style={[styles.quickChipText, { color: colors.ink }]}>
                {t('mobile.botChipExpand')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void handleExtractAllPlatforms();
              }}
              disabled={extractState?.running === true}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text style={[styles.quickChipText, { color: colors.ink }]}>
                {t('mobile.botChipExtractAll')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void sendMessage(t('mobile.botPromptPublishCheck'), 'check_publish');
              }}
              disabled={sending}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text style={[styles.quickChipText, { color: colors.ink }]}>
                {t('mobile.botChipPublishCheck')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticLight();
                setImageStudioOpen(true);
              }}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <SymbolIcon name="wand.and.stars" size={11} color={v2.accentAi} />
              <Text style={[styles.quickChipText, { color: colors.ink }]}>
                {t('mobile.botChipAiImage')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticLight();
                setInsertAssetOpen(true);
              }}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <SymbolIcon name="photo" size={11} color={colors.ink2} />
              <Text style={[styles.quickChipText, { color: colors.ink }]}>
                {t('mobile.botChipInsertAsset')}
              </Text>
            </Pressable>

            {messages.length > 0 && (
              <Pressable
                onPress={handleClearChat}
                style={({ pressed }) => [
                  styles.quickChip,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.line,
                    borderWidth: hairline,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={[styles.quickChipText, { color: colors.ink3 }]}>
                  {t('mobile.botChipClearChat')}
                </Text>
              </Pressable>
            )}
          </ScrollView>
        )}

        <LiquidGlassView
          variant="regular"
          radius={24}
          elevated
          style={styles.composerOuter}
          contentStyle={styles.composerInner}
        >
          <Pressable
            onPress={() => {
              hapticLight();
              if (boundWork !== null) {
                setInsertAssetOpen(true);
              } else {
                setWorkPickerOpen(true);
              }
            }}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={
              boundWork !== null ? t('mobile.botChipInsertAsset') : t('mobile.botSelectWork')
            }
            style={({ pressed }) => [
              styles.composerCircleBtn,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(36, 36, 41, 0.06)',
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <SymbolIcon name="plus" size={16} color={colors.ink} />
          </Pressable>

          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={sendingLabel ?? composerPlaceholder}
            placeholderTextColor={colors.ink3}
            multiline
            maxLength={4000}
            style={[styles.composerInput, { color: colors.ink }]}
          />

          <Pressable
            onPress={() => {
              void sendMessage(draft);
            }}
            disabled={sending || draft.trim() === ''}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.botSendA11y')}
            style={({ pressed }) => [
              styles.composerCircleBtn,
              {
                backgroundColor: draft.trim() !== '' && !sending ? v2.actionPrimary : colors.sunken,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            {sending ? (
              <ActivityIndicator size="small" color={colors.ink3} />
            ) : (
              <SymbolIcon
                name="arrow.up"
                size={16}
                color={draft.trim() !== '' ? v2.onActionPrimary : colors.ink3}
              />
            )}
          </Pressable>
        </LiquidGlassView>
      </View>

      {/* Work Picker Modal */}
      <Modal
        visible={workPickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setWorkPickerOpen(false);
        }}
      >
        <View style={[styles.sheetRoot, { backgroundColor: colors.bg }]}>
          <View
            style={[
              styles.sheetHeader,
              { borderBottomColor: colors.line, borderBottomWidth: hairline },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>
              {t('mobile.botPickWorkTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setWorkPickerOpen(false);
              }}
              hitSlop={8}
              style={[styles.sheetCloseBtn, { backgroundColor: colors.sunken }]}
            >
              <SymbolIcon name="xmark" size={13} color={colors.ink} />
            </Pressable>
          </View>

          <View style={styles.sheetSearchWrap}>
            <TextInput
              value={workSearch}
              onChangeText={setWorkSearch}
              placeholder={t('mobile.botPickWorkSearch')}
              placeholderTextColor={colors.ink3}
              clearButtonMode="while-editing"
              style={[
                styles.sheetSearchInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  color: colors.ink,
                },
              ]}
            />
          </View>

          {boundWork !== null && (
            <Pressable
              onPress={() => {
                hapticLight();
                setBoundWork(null);
                setMessages([]);
                setSelectedParagraphIdx(null);
                setSelectedVariantTarget(null);
                setWorkPickerOpen(false);
              }}
              style={({ pressed }) => [
                styles.detachRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <SymbolIcon name="sparkles" size={14} color={v2.accentAi} />
              <Text style={[styles.detachText, { color: colors.ink }]}>
                {t('mobile.botDetachWork')} ({t('mobile.botFreeCreation')})
              </Text>
            </Pressable>
          )}

          {workListLoading ? (
            <View style={styles.centerLoading}>
              <ActivityIndicator color={v2.accentAi} />
            </View>
          ) : (
            <FlatList
              data={workList}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.sheetList}
              ListEmptyComponent={
                <Text style={[styles.emptySheetText, { color: colors.ink3 }]}>
                  {t('mobile.botPickWorkEmpty')}
                </Text>
              }
              renderItem={({ item }) => {
                const selected = boundWork?.id === item.id;
                return (
                  <Pressable
                    onPress={() => {
                      void bindWorkById(item.id);
                    }}
                    style={({ pressed }) => [
                      styles.pickerRow,
                      {
                        backgroundColor: colors.surface,
                        borderColor: selected ? v2.accentAi : colors.line,
                        borderWidth: selected ? 1 : hairline,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <View style={styles.pickerRowText}>
                      <Text style={[styles.pickerTitle, { color: colors.ink }]} numberOfLines={1}>
                        {item.title || t('mobile.untitledWork')}
                      </Text>
                      <Text
                        style={[
                          styles.pickerMeta,
                          { color: colors.ink3, fontVariant: ['tabular-nums'] },
                        ]}
                        numberOfLines={1}
                      >
                        {formatWhen(item.updated_at)}
                      </Text>
                    </View>
                    {selected && (
                      <SymbolIcon name="checkmark.circle.fill" size={18} color={v2.accentAi} />
                    )}
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </Modal>

      {/* Video Picker Modal */}
      <Modal
        visible={videoPickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setVideoPickerOpen(false);
        }}
      >
        <View style={[styles.sheetRoot, { backgroundColor: colors.bg }]}>
          <View
            style={[
              styles.sheetHeader,
              { borderBottomColor: colors.line, borderBottomWidth: hairline },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>
              {t('mobile.botPickVideoTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setVideoPickerOpen(false);
              }}
              hitSlop={8}
              style={[styles.sheetCloseBtn, { backgroundColor: colors.sunken }]}
            >
              <SymbolIcon name="xmark" size={13} color={colors.ink} />
            </Pressable>
          </View>

          {videoListLoading ? (
            <View style={styles.centerLoading}>
              <ActivityIndicator color={v2.accentAi} />
            </View>
          ) : (
            <FlatList
              data={videoList}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.sheetList}
              ListEmptyComponent={
                <Text style={[styles.emptySheetText, { color: colors.ink3 }]}>
                  {t('mobile.botPickVideoEmpty')}
                </Text>
              }
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    void handleAnalyzeVideoToDraft(item);
                  }}
                  style={({ pressed }) => [
                    styles.pickerRow,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.line,
                      borderWidth: hairline,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <SymbolIcon name="film" size={18} color={v2.accentAi} />
                  <View style={styles.pickerRowText}>
                    <Text style={[styles.pickerTitle, { color: colors.ink }]} numberOfLines={1}>
                      {item.original_name || t('mobile.untitledAsset')}
                    </Text>
                    <Text
                      style={[
                        styles.pickerMeta,
                        { color: colors.ink3, fontVariant: ['tabular-nums'] },
                      ]}
                      numberOfLines={1}
                    >
                      {formatWhen(item.created_at)}
                    </Text>
                  </View>
                  <SymbolIcon name="chevron.right" size={13} color={colors.ink3} />
                </Pressable>
              )}
            />
          )}
        </View>
      </Modal>

      {/* Target Scope Picker Modal */}
      <Modal
        visible={scopePickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setScopePickerOpen(false);
        }}
      >
        <View style={[styles.sheetRoot, { backgroundColor: colors.bg }]}>
          <View
            style={[
              styles.sheetHeader,
              { borderBottomColor: colors.line, borderBottomWidth: hairline },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: colors.ink }]}>
              {t('mobile.botTargetDrawerTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setScopePickerOpen(false);
              }}
              hitSlop={8}
              style={[styles.sheetCloseBtn, { backgroundColor: colors.sunken }]}
            >
              <SymbolIcon name="xmark" size={13} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.sheetList}>
            <Pressable
              onPress={() => {
                hapticSelection();
                setSelectedParagraphIdx(null);
                setSelectedVariantTarget(null);
                setScopePickerOpen(false);
              }}
              style={[
                styles.pickerRow,
                {
                  backgroundColor: colors.surface,
                  borderColor:
                    selectedParagraphIdx === null && selectedVariantTarget === null
                      ? v2.accentAi
                      : colors.line,
                  borderWidth:
                    selectedParagraphIdx === null && selectedVariantTarget === null ? 1 : hairline,
                },
              ]}
            >
              <View style={styles.pickerRowText}>
                <Text style={[styles.pickerTitle, { color: colors.ink }]}>
                  {t('mobile.botTargetFull')}
                </Text>
                <Text style={[styles.pickerMeta, { color: colors.ink3 }]}>
                  {t('mobile.botTargetFullDesc')}
                </Text>
              </View>
            </Pressable>

            {paragraphs.map((p) => {
              const selected = selectedVariantTarget === null && selectedParagraphIdx === p.index;
              return (
                <Pressable
                  key={p.index}
                  onPress={() => {
                    hapticSelection();
                    setSelectedVariantTarget(null);
                    setSelectedParagraphIdx(p.index);
                    setScopePickerOpen(false);
                  }}
                  style={[
                    styles.pickerRow,
                    {
                      backgroundColor: colors.surface,
                      borderColor: selected ? v2.accentAi : colors.line,
                      borderWidth: selected ? 1 : hairline,
                    },
                  ]}
                >
                  <View style={styles.pickerRowText}>
                    <Text style={[styles.pickerTitle, { color: colors.ink }]}>
                      {t('mobile.botTargetParagraph', { n: p.index })}
                    </Text>
                    <Text style={[styles.pickerMeta, { color: colors.ink3 }]} numberOfLines={1}>
                      {p.preview}
                    </Text>
                  </View>
                </Pressable>
              );
            })}

            <Text style={[styles.scopeSectionLabel, { color: colors.ink3 }]}>
              {t('mobile.botTargetPlatformSection')}
            </Text>

            {PLATFORM_ORDER.map((platform) => (
              <View key={platform} style={styles.variantGroupRow}>
                {VARIANT_FIELDS.map((field) => {
                  const selected =
                    selectedVariantTarget !== null &&
                    selectedVariantTarget.platform === platform &&
                    selectedVariantTarget.field === field;
                  return (
                    <Pressable
                      key={`${platform}-${field}`}
                      onPress={() => {
                        hapticSelection();
                        setSelectedParagraphIdx(null);
                        setSelectedVariantTarget({ platform, field });
                        setScopePickerOpen(false);
                      }}
                      style={[
                        styles.variantChip,
                        {
                          backgroundColor: selected ? v2.actionPrimary : colors.surface,
                          borderColor: selected ? v2.actionPrimary : colors.line,
                          borderWidth: hairline,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.variantChipText,
                          { color: selected ? v2.onActionPrimary : colors.ink },
                        ]}
                        numberOfLines={1}
                      >
                        {t('mobile.botTargetVariant', {
                          platform: platformShortName(platform),
                          field: variantFieldName(field),
                        })}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>

      {/* Model & Output Language Sheet */}
      <AiModelPickerSheet
        visible={modelSheetOpen}
        onClose={() => {
          setModelSheetOpen(false);
        }}
        models={models}
        modelsLoading={modelsLoading}
        modelErrors={modelErrors}
        selectedModel={selectedModel}
        outputLanguage={outputLanguage}
        saving={savingPref}
        onSelectModel={(choice) => {
          void handleSelectModel(choice);
        }}
        onSelectLanguage={(lang) => {
          void handleSelectLanguage(lang);
        }}
        onRefreshModels={() => {
          void fetchModelsAndPreferences();
        }}
      />

      {/* AI Image Studio Modal (when bound to a work) */}
      {boundWork !== null && (
        <AiImageStudioModal
          visible={imageStudioOpen}
          onClose={() => {
            setImageStudioOpen(false);
          }}
          workId={boundWork.id}
          baseRevision={boundWork.current_revision_id}
          workTitle={boundWork.title}
          initialPurpose="image"
          onInsertAsset={async (asset) => {
            await handleInsertAssetIntoWork(asset);
            setImageStudioOpen(false);
          }}
        />
      )}

      {/* Insert Asset Modal (when bound to a work) */}
      {boundWork !== null && (
        <InsertAssetModal
          visible={insertAssetOpen}
          onClose={() => {
            setInsertAssetOpen(false);
          }}
          onSelectAsset={async (asset) => {
            await handleInsertAssetIntoWork(asset);
            setInsertAssetOpen(false);
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  disconnectedWrap: {
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  disconnectedCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 24,
    alignItems: 'center',
    gap: 10,
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
  },
  disconnectedIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  disconnectedTitle: {
    fontSize: 18,
    fontWeight: '600',
    textAlign: 'center',
  },
  disconnectedDesc: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  disconnectedCta: {
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disconnectedCtaText: {
    fontSize: 15,
    fontWeight: '600',
  },
  topContextWrap: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 6,
  },
  topContextInner: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  boundContextStack: {
    gap: 8,
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  contextSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  contextLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  contextRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  contextTitle: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
  },
  contextMeta: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  contextChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 9999,
    borderCurve: 'continuous',
    maxWidth: 165,
  },
  contextChipText: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  banner: {
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  bannerText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  extractBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
    gap: 8,
  },
  extractHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  extractTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  extractPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  extractPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 9999,
  },
  extractPillText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  welcomeScroll: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 24,
    gap: 20,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  welcomeHeader: {
    gap: 8,
  },
  welcomeTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  welcomeLead: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  starterList: {
    gap: 10,
  },
  starterCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    borderCurve: 'continuous',
    gap: 12,
  },
  starterIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  starterTextCol: {
    flex: 1,
    gap: 3,
  },
  starterTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  starterDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  centerLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messagesList: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    gap: 12,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  boundEmpty: {
    paddingTop: 24,
    gap: 8,
  },
  msgRow: {
    width: '100%',
  },
  msgRowRight: {
    alignItems: 'flex-end',
  },
  msgRowLeft: {
    alignItems: 'flex-start',
  },
  bubble: {
    maxWidth: '86%',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 8,
  },
  userBubble: {
    borderRadius: 18,
    borderBottomRightRadius: 6,
    borderCurve: 'continuous',
  },
  aiBubble: {
    borderRadius: 16,
    borderCurve: 'continuous',
    width: '92%',
  },
  assistantHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  assistantLabel: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  authorTargetBadge: {
    opacity: 0.78,
  },
  authorTargetText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  msgText: {
    fontSize: 15,
    lineHeight: 22,
  },
  streamingHint: {
    fontSize: 13.5,
    fontStyle: 'italic',
  },
  statusNote: {
    fontSize: 13,
    fontWeight: '500',
  },
  resultCard: {
    borderRadius: 12,
    borderCurve: 'continuous',
    padding: 10,
    gap: 8,
  },
  resultTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  resultInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  resultTitle: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  resultSub: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  resultChars: {
    fontSize: 12,
    fontWeight: '600',
  },
  resultActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 16,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  resultActionBtn: {
    paddingVertical: 2,
  },
  resultActionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  composerDock: {
    gap: 8,
    paddingTop: 4,
  },
  quickChipsRow: {
    paddingHorizontal: 16,
    gap: 8,
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 9999,
    borderCurve: 'continuous',
  },
  quickChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  composerOuter: {
    marginHorizontal: 16,
    maxWidth: 720,
    alignSelf: 'stretch',
  },
  composerInner: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: 6,
    gap: 8,
    minHeight: 48,
  },
  composerCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerInput: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    maxHeight: 120,
    paddingVertical: 7,
    paddingHorizontal: 4,
  },
  sheetRoot: {
    flex: 1,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    height: 54,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '600',
  },
  sheetCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetSearchWrap: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
  },
  sheetSearchInput: {
    height: 40,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    fontSize: 14.5,
  },
  detachRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 6,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  detachText: {
    fontSize: 14,
    fontWeight: '600',
  },
  sheetList: {
    padding: 16,
    gap: 8,
  },
  emptySheetText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 32,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  pickerRowText: {
    flex: 1,
    gap: 2,
  },
  pickerTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  pickerMeta: {
    fontSize: 12.5,
  },
  scopeSectionLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 12,
    marginBottom: 4,
    paddingHorizontal: 4,
  },
  variantGroupRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  variantChip: {
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 9999,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  variantChipText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
