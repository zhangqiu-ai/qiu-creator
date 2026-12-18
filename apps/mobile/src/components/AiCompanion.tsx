import { af } from '../i18n/aiFill';
import { mt } from '../i18n/memory';
import { ChatMarkdownText } from './ChatMarkdownText';
import {
  commandWordsOf,
  followsEnd,
  isNearEnd,
  resultCardState,
  type CommandWords,
} from '../lib/companionView';
import { ChatMemoryControls, Sources, useChatMemory } from './ChatMemoryControls';
import type {
  AiModelChoice,
  AiOutputLanguage,
  BodyTarget,
  ConversationCommandName,
  ConversationMessage,
  ConversationWriteResult,
  Platform as CreatorPlatform,
} from '@qiu-creator/contracts';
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
import { t, useLocale, type MessageKey } from '../i18n';
import { formatApiError } from '../lib/client';
import { createIdempotencyKey, PLATFORM_ORDER, platformLabel } from '../lib/format';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import {
  AiModelPickerSheet,
  outputLanguageLabel,
  resolveModelBrand,
  type AiModelError,
  type AiModelItem,
} from './AiModelPickerSheet';
import { SymbolIcon } from './SymbolIcon';

export interface ParagraphSlice {
  index: number;
  label: string;
  preview: string;
  start: number;
  end: number;
}

/**
 * Split Markdown into non-empty paragraphs with exact UTF-16 offsets so
 * `{ kind: 'body', scope: 'range', range: { start, end } }` maps 1-to-1 to the server's Markdown.
 */
export function parseMarkdownParagraphs(markdown: string): ParagraphSlice[] {
  if (markdown.trim() === '') return [];
  const slices: ParagraphSlice[] = [];
  const regex = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;
  let match = regex.exec(markdown);
  let idx = 1;
  while (match !== null) {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (cleaned !== '' && end > start) {
      const preview = cleaned.length > 34 ? `${cleaned.slice(0, 34)}…` : cleaned;
      slices.push({
        index: idx,
        label: t('mobile.botTargetParagraphShort', { n: idx }),
        preview,
        start,
        end,
      });
      idx += 1;
    }
    match = regex.exec(markdown);
  }
  return slices;
}

export interface AiCompanionProps {
  workId: string;
  baseRevision: string;
  /** Optional current Markdown body for instant paragraph scope picking; fetched automatically when omitted. */
  bodyMarkdown?: string;
  /** `sheet` on iPhone (modal bottom sheet), `panel` on iPad (docked right column). */
  mode: 'sheet' | 'panel';
  visible: boolean;
  onClose: () => void;
  /** Called after AI directly rewrites the work, extracts publish data, or user clicks Undo. */
  onWorkMutated: () => void;
}

interface QuickStarter {
  labelKey: MessageKey;
  paragraphLabelKey?: MessageKey;
  command: ConversationCommandName;
  promptKey: MessageKey;
}

const QUICK_STARTERS: readonly QuickStarter[] = [
  {
    labelKey: 'mobile.botChipPolishFull',
    paragraphLabelKey: 'mobile.botChipPolishPara',
    command: 'polish',
    promptKey: 'mobile.botPromptPolish',
  },
  { labelKey: 'mobile.botChipShorten', command: 'shorten', promptKey: 'mobile.botPromptShorten' },
  { labelKey: 'mobile.botChipExpand', command: 'expand', promptKey: 'mobile.botPromptExpand' },
  {
    labelKey: 'mobile.botChipPublishCheck',
    command: 'check_publish',
    promptKey: 'mobile.botPromptPublishCheck',
  },
];

type ExtractPlatformStatus = 'pending' | 'running' | 'succeeded' | 'failed';

interface ExtractProgressState {
  running: boolean;
  platforms: Record<CreatorPlatform, ExtractPlatformStatus>;
  error: string | null;
}

export function AiCompanion({
  workId,
  baseRevision,
  bodyMarkdown,
  mode,
  visible,
  onClose,
  onWorkMutated,
}: AiCompanionProps): React.JSX.Element | null {
  const locale = useLocale();
  const memory = useChatMemory('companion:' + workId);
  const { client, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors, v2, isDark, hairline } = theme;

  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<FlatList<ConversationMessage> | null>(null);
  const [undoneIds, setUndoneIds] = useState<Record<string, true>>({});
  // Whether the list is at its end: a new reply scrolls there only then.
  const stickRef = useRef(true);
  // The author's finger is on the list (or it is still coasting from a drag).
  const draggingRef = useRef(false);
  const viewHeightRef = useRef(0);

  // Model & language preferences (synced with Mac)
  const [models, setModels] = useState<AiModelItem[]>([]);
  const [modelErrors, setModelErrors] = useState<AiModelError[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [selectedModel, setSelectedModel] = useState<AiModelChoice | null>(null);
  const [outputLanguage, setOutputLanguage] = useState<AiOutputLanguage>('follow');
  const [savingPref, setSavingPref] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);

  // Scope / paragraph targeting
  const [fetchedBody, setFetchedBody] = useState<string>('');
  const [selectedParagraphIdx, setSelectedParagraphIdx] = useState<number | null>(null);
  const [scopePickerOpen, setScopePickerOpen] = useState(false);

  // 4-platform publish data extraction state
  const [extractState, setExtractState] = useState<ExtractProgressState | null>(null);
  const extractAbortRef = useRef(false);

  const effectiveMarkdown = bodyMarkdown ?? fetchedBody;
  const paragraphs = useMemo(
    () => (locale.length > 0 ? parseMarkdownParagraphs(effectiveMarkdown) : []),
    [effectiveMarkdown, locale],
  );

  const activeParagraph = useMemo(() => {
    if (selectedParagraphIdx === null) return null;
    return paragraphs.find((p) => p.index === selectedParagraphIdx) ?? null;
  }, [paragraphs, selectedParagraphIdx]);

  // Reset paragraph selection if it no longer exists after a rewrite
  useEffect(() => {
    if (selectedParagraphIdx !== null && activeParagraph === null) {
      setSelectedParagraphIdx(null);
    }
  }, [selectedParagraphIdx, activeParagraph]);

  const fetchThread = useCallback(async () => {
    setLoading(true);
    try {
      const page = await client.conversation.list(workId, { limit: 60 });
      stickRef.current = true;
      setMessages(page.items);
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [client, workId]);

  const fetchModelsAndPreferences = useCallback(async () => {
    setModelsLoading(true);
    try {
      const [modelsRes, prefs] = await Promise.all([
        client.ai.models('chat'),
        client.ai.preferences(),
      ]);
      setModels(modelsRes.items);
      setModelErrors(modelsRes.errors);
      setOutputLanguage(prefs.output_language);

      const remembered = prefs.last_models.rewrite ?? prefs.last_models.suggestions ?? null;
      if (remembered !== null) {
        setSelectedModel(remembered);
      } else {
        const defaultItem =
          modelsRes.items.find((item) => item.default) ?? modelsRes.items[0] ?? null;
        if (defaultItem !== null) {
          setSelectedModel({ provider: defaultItem.provider, model: defaultItem.model });
        }
      }
    } catch {
      // Non-fatal: chat still works with server defaults
    } finally {
      setModelsLoading(false);
    }
  }, [client]);

  const fetchBodyIfNeeded = useCallback(async () => {
    if (bodyMarkdown !== undefined) return;
    try {
      const detail = await client.works.get(workId);
      setFetchedBody(detail.markdown);
    } catch {
      // Ignore; paragraph picker simply falls back to full document
    }
  }, [client, workId, bodyMarkdown]);

  useEffect(() => {
    if (!visible) return;
    void fetchThread();
    void fetchModelsAndPreferences();
    void fetchBodyIfNeeded();
  }, [visible, fetchThread, fetchModelsAndPreferences, fetchBodyIfNeeded, changeEpoch]);

  useEffect(() => {
    return () => {
      extractAbortRef.current = true;
    };
  }, []);

  // Poll while any assistant reply is still streaming so user sees live progress & result card
  useEffect(() => {
    if (!visible) return;
    const hasStreaming = messages.some((m) => m.status === 'streaming');
    if (!hasStreaming) return;
    const timer = setInterval(() => {
      void client.conversation
        .list(workId, { limit: 60 })
        .then((page) => {
          setMessages(page.items);
          const stillStreaming = page.items.some((m) => m.status === 'streaming');
          if (!stillStreaming) {
            const wrote = page.items.some((m) => m.result !== null);
            if (wrote) {
              onWorkMutated();
              void fetchBodyIfNeeded();
            }
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      clearInterval(timer);
    };
  }, [visible, messages, client, workId, onWorkMutated, fetchBodyIfNeeded]);

  const handleSelectModel = async (choice: AiModelChoice) => {
    setSelectedModel(choice);
    setSavingPref(true);
    try {
      await client.ai.patchPreferences({
        last_models: {
          rewrite: choice,
          suggestions: choice,
        },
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

  const buildTarget = (command?: ConversationCommandName): BodyTarget => {
    if (command === 'check_publish' || activeParagraph === null) {
      return { kind: 'body', scope: 'full', label: t('mobile.botTargetFull') };
    }
    return {
      kind: 'body',
      scope: 'range',
      range: { start: activeParagraph.start, end: activeParagraph.end },
      label: t('mobile.botTargetParagraph', { n: activeParagraph.index }),
    };
  };

  const sendMessage = async (text: string, command?: ConversationCommandName) => {
    const cleanText = text.trim();
    if (cleanText === '' && command === undefined) return;
    setSending(true);
    setError(null);
    hapticLight();
    try {
      const response = await client.conversation.send(workId, {
        ...memory.value,
        text: cleanText,
        target: buildTarget(command),
        command: command !== undefined ? { name: command } : undefined,
        base_revision: baseRevision,
        idempotency_key: createIdempotencyKey('conv'),
        language: outputLanguage,
        provider: selectedModel?.provider,
        model: selectedModel?.model,
      });
      setDraft('');
      stickRef.current = true;
      setMessages((prev) => [...prev, response.author, response.assistant]);
      if (response.assistant.result !== null) {
        onWorkMutated();
        void fetchBodyIfNeeded();
      }
      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: true });
      }, 120);
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setSending(false);
    }
  };

  const handleExtractAllPlatforms = async () => {
    if (extractState?.running) return;
    const activeChoice =
      selectedModel ??
      (models[0] !== undefined ? { provider: models[0].provider, model: models[0].model } : null);

    if (activeChoice === null) {
      hapticError();
      setError(t('mobile.botNoModelConfigured'));
      return;
    }

    extractAbortRef.current = false;
    const isAborted = (): boolean => extractAbortRef.current;
    hapticSelection();
    setError(null);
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
        if (firstErr === null) {
          firstErr = formatApiError(item.reason);
        }
      }
    }

    if (isAborted()) return;
    setExtractState({
      running: jobByPlatform.size > 0,
      platforms: { ...nextStatuses },
      error: firstErr,
    });

    // Poll remaining extract jobs until all finish (max 45 polls ~ 54s)
    let attempts = 0;
    while (jobByPlatform.size > 0 && attempts < 45 && !isAborted()) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 1200);
      });
      if (isAborted()) return;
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

      if (isAborted()) return;
      setExtractState({
        running: jobByPlatform.size > 0,
        platforms: { ...nextStatuses },
        error: firstErr,
      });
    }

    if (isAborted()) return;
    const anySucceeded = PLATFORM_ORDER.some((p) => nextStatuses[p] === 'succeeded');
    setExtractState({
      running: false,
      platforms: { ...nextStatuses },
      error: anySucceeded ? null : (firstErr ?? t('mobile.botExtractAllFailed')),
    });

    if (anySucceeded) {
      hapticSuccess();
      onWorkMutated();
    } else {
      hapticError();
    }
  };

  const handleUndo = async (messageId: string, result: ConversationWriteResult) => {
    setUndoingId(messageId);
    try {
      if (result.kind === 'body') {
        await client.works.restore(workId, result.before_revision, {
          base_revision: baseRevision,
        });
      } else {
        await client.variants.undo(workId, {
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
      setUndoneIds((prev) => ({ ...prev, [messageId]: true }));
      onWorkMutated();
      void fetchBodyIfNeeded();
      await fetchThread();
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.botUndoFailed'), formatApiError(err));
    } finally {
      setUndoingId(null);
    }
  };

  const handleClear = () => {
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
              memory.reset();
              setMessages([]);
            })
            .catch((err: unknown) => {
              Alert.alert(t('mobile.botClearFailed'), formatApiError(err));
            });
        },
      },
    ]);
  };

  const activeBrand =
    selectedModel !== null ? resolveModelBrand(selectedModel.provider, selectedModel.model) : null;

  const wordsFor = (words: CommandWords): string => {
    switch (words.kind) {
      case 'chip':
        return t(
          words.command === 'polish'
            ? 'mobile.botChipPolish'
            : words.command === 'shorten'
              ? 'mobile.botChipShorten'
              : words.command === 'expand'
                ? 'mobile.botChipExpand'
                : 'mobile.botChipPublishCheck',
        );
      case 'tone':
        return words.tone === '' ? af('cmdTone') : `${af('cmdTone')}：${words.tone}`;
      case 'prompt':
        return af('cmdPrompt');
      case 'extract': {
        if (words.fields.length === 0) return af('cmdFillAll');
        const names = words.fields
          .map((f) =>
            f === 'title'
              ? af('fieldTitle')
              : f === 'summary'
                ? words.summaryIsMp
                  ? af('fieldSummaryMp')
                  : af('fieldSummary')
                : f === 'tags'
                  ? af('fieldTags')
                  : af('fieldCover'),
          )
          .join('、');
        return af(words.optimize ? 'cmdOptimize' : 'cmdFill', { fields: names });
      }
    }
  };

  const renderMessage = ({ item }: { item: ConversationMessage }) => {
    const words = commandWordsOf(item);
    const cardState =
      item.result === null ? 'live' : resultCardState(item.result, undoneIds[item.id] === true);
    const cardLive = cardState === 'live';
    const isAuthor = item.role === 'author';
    const isStreaming = item.status === 'streaming';
    const isFailed = item.status === 'failed';
    const isConflict = item.status === 'conflict';

    return (
      <View style={[styles.msgRow, isAuthor ? styles.msgRowRight : styles.msgRowLeft]}>
        <View
          style={[
            styles.bubble,
            isAuthor
              ? { backgroundColor: colors.accent }
              : {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                },
          ]}
        >
          {!isAuthor && (
            <View style={styles.assistantHeader}>
              <SymbolIcon name="sparkles" size={12} color={v2.accentAi} />
              <Text style={[styles.assistantLabel, { color: v2.accentAi }]}>
                {t('mobile.botAssistantName')}
                {item.model !== null ? ` · ${item.model}` : ''}
              </Text>
              {isStreaming && <ActivityIndicator size="small" color={v2.accentAi} />}
            </View>
          )}

          {isAuthor && item.target.kind === 'body' && item.target.label !== undefined && (
            <View
              style={[
                styles.authorTargetBadge,
                {
                  backgroundColor: isDark ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.18)',
                },
              ]}
            >
              <Text style={[styles.authorTargetText, { color: colors.onAccent }]}>
                {item.target.label}
              </Text>
            </View>
          )}

          {words !== null && (
            <Text style={[styles.msgText, { color: colors.onAccent }]}>{wordsFor(words)}</Text>
          )}
          {item.text !== '' &&
            (isAuthor ? (
              <Text style={[styles.msgText, { color: colors.onAccent }]}>{item.text}</Text>
            ) : (
              <ChatMarkdownText text={item.text} color={colors.ink} />
            ))}

          {!isAuthor && (
            <Sources
              uses={item.memory_used}
              sent={item.memory_sent}
              omitted={item.memory_omitted}
            />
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
                { backgroundColor: colors.warnSoft, borderColor: colors.warn },
              ]}
            >
              <Text style={[styles.resultTitle, { color: colors.warn }]}>
                {item.conflict.references !== undefined
                  ? af('refConflictWhy')
                  : t('mobile.botConflictNotApplied')}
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
                  backgroundColor: cardLive ? colors.okSoft : colors.sunken,
                  borderColor: cardLive ? colors.ok : colors.line,
                  borderWidth: hairline,
                },
              ]}
            >
              <View style={styles.resultTop}>
                <View style={styles.resultInfo}>
                  <SymbolIcon
                    name={cardLive ? 'checkmark.circle.fill' : 'arrow.uturn.backward.circle'}
                    size={14}
                    color={cardLive ? colors.ok : colors.ink2}
                  />
                  <Text style={[styles.resultTitle, { color: cardLive ? colors.ok : colors.ink2 }]}>
                    {cardState === 'undone'
                      ? item.result.kind === 'body'
                        ? af('chatUndone')
                        : af('chatUndoneField')
                      : cardState === 'stale'
                        ? af('chatStale')
                        : item.result.kind === 'body'
                          ? t('mobile.botAppliedBody')
                          : t('mobile.botAppliedVariant')}
                  </Text>
                </View>
                {item.result.kind !== 'extract' && (
                  <Text
                    style={[
                      styles.diffCount,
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
              {cardState === 'live' && (
                <Pressable
                  onPress={() => {
                    if (item.result !== null) {
                      void handleUndo(item.id, item.result);
                    }
                  }}
                  disabled={undoingId === item.id}
                  style={({ pressed }) => [
                    styles.undoBtn,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.line,
                      borderWidth: hairline,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  {undoingId === item.id ? (
                    <ActivityIndicator size="small" color={colors.ink} />
                  ) : (
                    <>
                      <SymbolIcon name="arrow.uturn.backward" size={13} color={colors.ink} />
                      <Text style={[styles.undoText, { color: colors.ink }]}>
                        {t('mobile.botUndo')}
                      </Text>
                    </>
                  )}
                </Pressable>
              )}
            </View>
          )}
        </View>
      </View>
    );
  };

  const content = (
    <KeyboardAvoidingView
      style={[
        styles.container,
        {
          backgroundColor: colors.bg,
          borderLeftColor: mode === 'panel' ? colors.line : 'transparent',
          borderLeftWidth: mode === 'panel' ? hairline : 0,
        },
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={mode === 'sheet' ? 12 : 90}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.surface,
            borderBottomColor: colors.line,
            borderBottomWidth: hairline,
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <SymbolIcon name="sparkles" size={17} color={v2.accentAi} />
          <View style={styles.headerTitleWrap}>
            <Text style={[styles.headerTitle, { color: colors.ink }]}>
              {t('mobile.botCompanionTitle')}
            </Text>
            <Text style={[styles.headerSub, { color: colors.ink3 }]}>
              {t('mobile.botCompanionSubtitle')}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          {messages.length > 0 && (
            <Pressable
              onPress={handleClear}
              style={styles.iconBtn}
              hitSlop={4}
              accessibilityLabel={t('mobile.botChipClearChat')}
            >
              <SymbolIcon name="trash" size={16} color={colors.ink3} />
            </Pressable>
          )}
          <Pressable
            onPress={onClose}
            style={styles.iconBtn}
            hitSlop={4}
            accessibilityLabel={t('mobile.botCloseA11y')}
          >
            <SymbolIcon name="xmark" size={16} color={colors.ink2} />
          </Pressable>
        </View>
      </View>

      {/* Model & Output Language Bar */}
      <View
        style={[
          styles.prefBar,
          {
            backgroundColor: colors.surface,
            borderBottomColor: colors.line,
            borderBottomWidth: hairline,
          },
        ]}
      >
        <Pressable
          onPress={() => {
            hapticSelection();
            setModelSheetOpen(true);
          }}
          accessibilityLabel={t('mobile.botModelBarA11y') + ' · ' + mt('chatMemory')}
          hitSlop={6}
          style={({ pressed }) => [
            styles.modelPill,
            {
              backgroundColor: colors.bg,
              borderColor: colors.line,
              borderWidth: hairline,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          {activeBrand !== null ? (
            <View
              style={[
                styles.miniBrandDot,
                { backgroundColor: isDark ? activeBrand.darkSoftBg : activeBrand.softBg },
              ]}
            >
              <Text
                style={[
                  styles.miniBrandText,
                  { color: isDark ? activeBrand.darkColor : activeBrand.color },
                ]}
              >
                {activeBrand.badgeText}
              </Text>
            </View>
          ) : (
            <SymbolIcon name="cpu" size={13} color={v2.accentAi} />
          )}
          <Text style={[styles.modelPillName, { color: colors.ink }]} numberOfLines={1}>
            {selectedModel !== null ? selectedModel.model : t('mobile.botDefaultModel')}
          </Text>
          <View style={[styles.langDivider, { backgroundColor: colors.line }]} />
          <Text style={[styles.langPillText, { color: colors.ink2 }]}>
            {outputLanguageLabel(outputLanguage, true)}
          </Text>
          <SymbolIcon name="chevron.down" size={11} color={colors.ink3} />
        </Pressable>

        {savingPref && <ActivityIndicator size="small" color={v2.accentAi} />}
      </View>

      {/* Live 4-Platform Extract Status Banner */}
      {extractState !== null && (
        <View
          style={[
            styles.extractBanner,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.line,
              borderBottomWidth: hairline,
            },
          ]}
        >
          <View style={styles.extractHeader}>
            <View style={styles.extractTitleRow}>
              {extractState.running ? (
                <ActivityIndicator size="small" color={v2.accentAi} />
              ) : (
                <SymbolIcon
                  name={
                    extractState.error !== null
                      ? 'exclamationmark.triangle.fill'
                      : 'checkmark.circle.fill'
                  }
                  size={15}
                  color={extractState.error !== null ? colors.bad : colors.ok}
                />
              )}
              <Text style={[styles.extractTitle, { color: colors.ink }]}>
                {extractState.running
                  ? t('mobile.botExtractingAll')
                  : t('mobile.botExtractedAllDone')}
              </Text>
            </View>
            {!extractState.running && (
              <Pressable
                onPress={() => {
                  setExtractState(null);
                }}
                hitSlop={10}
                accessibilityLabel={t('mobile.botCloseExtractA11y')}
              >
                <SymbolIcon name="xmark" size={13} color={colors.ink3} />
              </Pressable>
            )}
          </View>
          <View style={styles.extractPillsRow}>
            {PLATFORM_ORDER.map((platform) => {
              const st = extractState.platforms[platform];
              const pillBg =
                st === 'succeeded'
                  ? colors.okSoft
                  : st === 'failed'
                    ? colors.badSoft
                    : colors.sunken;
              const pillColor =
                st === 'succeeded' ? colors.ok : st === 'failed' ? colors.bad : colors.ink2;
              return (
                <View key={platform} style={[styles.extractPill, { backgroundColor: pillBg }]}>
                  {st === 'running' ? (
                    <ActivityIndicator size="small" color={v2.accentAi} />
                  ) : (
                    <SymbolIcon
                      name={st === 'succeeded' ? 'checkmark.circle.fill' : 'xmark.circle.fill'}
                      size={12}
                      color={pillColor}
                    />
                  )}
                  <Text style={[styles.extractPillText, { color: pillColor }]}>
                    {platformLabel(platform)}
                  </Text>
                </View>
              );
            })}
          </View>
          {extractState.error !== null && (
            <Text style={[styles.extractError, { color: colors.bad }]}>{extractState.error}</Text>
          )}
        </View>
      )}

      {/* Conversation List */}
      {loading && messages.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={v2.accentAi} />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderMessage}
          contentContainerStyle={styles.listContent}
          onLayout={(e) => {
            viewHeightRef.current = e.nativeEvent.layout.height;
          }}
          onScrollBeginDrag={() => {
            draggingRef.current = true;
          }}
          onScroll={(e) => {
            const { contentOffset, contentSize } = e.nativeEvent;
            stickRef.current = followsEnd(
              stickRef.current,
              draggingRef.current,
              isNearEnd(contentOffset.y, viewHeightRef.current, contentSize.height),
            );
          }}
          onMomentumScrollEnd={() => {
            draggingRef.current = false;
          }}
          onScrollEndDrag={(e) => {
            // No coasting after a slow drag: this is where it stops.
            const { contentOffset, contentSize, velocity } = e.nativeEvent;
            stickRef.current = isNearEnd(
              contentOffset.y,
              viewHeightRef.current,
              contentSize.height,
            );
            if (velocity === undefined || (velocity.y === 0 && velocity.x === 0))
              draggingRef.current = false;
          }}
          scrollEventThrottle={32}
          // Long answers are measured as they scroll in; keep asking for the end until they settle.
          onContentSizeChange={() => {
            if (!stickRef.current) return;
            listRef.current?.scrollToEnd({ animated: false });
            setTimeout(() => {
              if (stickRef.current) listRef.current?.scrollToEnd({ animated: false });
            }, 60);
          }}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <View style={[styles.emptyIcon, { backgroundColor: colors.sunken }]}>
                <SymbolIcon name="sparkles" size={22} color={v2.accentAi} />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.ink }]}>
                {t('mobile.botWelcomeBoundTitle')}
              </Text>
              <Text style={[styles.emptySub, { color: colors.ink2 }]}>
                {t('mobile.botWelcomeBoundLead')}
              </Text>
            </View>
          }
        />
      )}

      {error !== null && (
        <View style={[styles.errorBar, { backgroundColor: colors.badSoft }]}>
          <Text style={[styles.errorText, { color: colors.bad }]} numberOfLines={2}>
            {error}
          </Text>
        </View>
      )}

      {/* Expandable Paragraph Scope Drawer */}
      {scopePickerOpen && (
        <View
          style={[
            styles.scopeDrawer,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.line,
              borderTopWidth: hairline,
            },
          ]}
        >
          <View style={styles.scopeDrawerHeader}>
            <Text style={[styles.scopeDrawerTitle, { color: colors.ink }]}>
              {t('mobile.botTargetDrawerTitle')}
            </Text>
            <Pressable
              onPress={() => {
                setScopePickerOpen(false);
              }}
              hitSlop={10}
              accessibilityLabel={t('common.close')}
            >
              <SymbolIcon name="xmark" size={14} color={colors.ink3} />
            </Pressable>
          </View>
          <ScrollView style={styles.scopeList} contentContainerStyle={styles.scopeListContent}>
            <Pressable
              onPress={() => {
                hapticSelection();
                setSelectedParagraphIdx(null);
                setScopePickerOpen(false);
              }}
              style={[
                styles.scopeOption,
                {
                  backgroundColor: selectedParagraphIdx === null ? colors.accentSoft : colors.bg,
                  borderColor: selectedParagraphIdx === null ? colors.accent : colors.line,
                  borderWidth: selectedParagraphIdx === null ? 1 : hairline,
                },
              ]}
            >
              <View style={styles.scopeOptionTextWrap}>
                <Text
                  style={[
                    styles.scopeOptionLabel,
                    { color: selectedParagraphIdx === null ? colors.accent : colors.ink },
                  ]}
                >
                  {t('mobile.botTargetFullShort')}
                </Text>
                <Text style={[styles.scopeOptionPreview, { color: colors.ink3 }]}>
                  {t('mobile.botTargetFullDesc')}
                </Text>
              </View>
              {selectedParagraphIdx === null && (
                <SymbolIcon name="checkmark.circle.fill" size={16} color={colors.accent} />
              )}
            </Pressable>

            {paragraphs.length === 0 ? (
              <Text style={[styles.scopeEmptyText, { color: colors.ink3 }]}>
                {t('mobile.botTargetNoParagraphs')}
              </Text>
            ) : (
              paragraphs.map((slice) => {
                const active = selectedParagraphIdx === slice.index;
                return (
                  <Pressable
                    key={slice.index}
                    onPress={() => {
                      hapticSelection();
                      setSelectedParagraphIdx(slice.index);
                      setScopePickerOpen(false);
                    }}
                    style={[
                      styles.scopeOption,
                      {
                        backgroundColor: active ? colors.accentSoft : colors.bg,
                        borderColor: active ? colors.accent : colors.line,
                        borderWidth: active ? 1 : hairline,
                      },
                    ]}
                  >
                    <View style={styles.scopeOptionTextWrap}>
                      <Text
                        style={[
                          styles.scopeOptionLabel,
                          { color: active ? colors.accent : colors.ink },
                        ]}
                      >
                        {slice.label}
                      </Text>
                      <Text
                        style={[styles.scopeOptionPreview, { color: colors.ink2 }]}
                        numberOfLines={1}
                      >
                        {slice.preview}
                      </Text>
                    </View>
                    {active && (
                      <SymbolIcon name="checkmark.circle.fill" size={16} color={colors.accent} />
                    )}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      )}

      {/* Composer Area */}
      <View
        style={[
          styles.composerArea,
          {
            backgroundColor: colors.surface,
            borderTopColor: colors.line,
            borderTopWidth: hairline,
          },
        ]}
      >
        {/* Target Scope Bar */}
        <View style={styles.scopeRow}>
          <Pressable
            onPress={() => {
              hapticSelection();
              setScopePickerOpen((prev) => !prev);
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.scopeChip,
              {
                backgroundColor: activeParagraph !== null ? colors.accentSoft : colors.sunken,
                borderColor: activeParagraph !== null ? colors.accent : colors.line,
                borderWidth: hairline,
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            <SymbolIcon
              name="text.alignleft"
              size={12}
              color={activeParagraph !== null ? colors.accent : colors.ink2}
            />
            <Text
              style={[
                styles.scopeChipText,
                { color: activeParagraph !== null ? colors.accent : colors.ink2 },
              ]}
              numberOfLines={1}
            >
              {activeParagraph !== null
                ? t('mobile.botTargetWithPreview', {
                    label: activeParagraph.label,
                    preview: activeParagraph.preview,
                  })
                : t('mobile.botTargetPrefix', { label: t('mobile.botTargetFullShort') })}
            </Text>
            <SymbolIcon
              name={scopePickerOpen ? 'chevron.down' : 'chevron.up'}
              size={11}
              color={activeParagraph !== null ? colors.accent : colors.ink3}
            />
          </Pressable>
          {activeParagraph !== null && (
            <Pressable
              onPress={() => {
                hapticLight();
                setSelectedParagraphIdx(null);
              }}
              hitSlop={10}
              accessibilityLabel={t('mobile.botTargetResetFullA11y')}
              style={styles.clearScopeBtn}
            >
              <SymbolIcon name="xmark" size={12} color={colors.ink3} />
            </Pressable>
          )}
        </View>

        {/* Quick Starters + Extract All Platforms */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.starterRow}
        >
          <Pressable
            disabled={sending || extractState?.running === true}
            onPress={() => {
              void handleExtractAllPlatforms();
            }}
            hitSlop={4}
            style={({ pressed }) => [
              styles.starterChip,
              {
                backgroundColor: colors.accentSoft,
                borderColor: colors.accent,
                borderWidth: hairline,
                opacity: pressed || extractState?.running === true ? 0.65 : 1,
              },
            ]}
          >
            <SymbolIcon name="wand.and.stars" size={12} color={colors.accent} />
            <Text style={[styles.starterText, { color: colors.accent, fontWeight: '600' }]}>
              {t('mobile.botChipExtractAll')}
            </Text>
          </Pressable>

          {QUICK_STARTERS.map((starter) => {
            const label =
              activeParagraph !== null && starter.paragraphLabelKey !== undefined
                ? t(starter.paragraphLabelKey)
                : t(starter.labelKey);
            return (
              <Pressable
                key={starter.command}
                disabled={sending}
                onPress={() => {
                  hapticSelection();
                  void sendMessage(t(starter.promptKey), starter.command);
                }}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.starterChip,
                  {
                    backgroundColor: colors.sunken,
                    borderColor: colors.line,
                    borderWidth: hairline,
                    opacity: pressed ? 0.65 : 1,
                  },
                ]}
              >
                <Text style={[styles.starterText, { color: colors.ink2 }]}>{label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Message Input */}
        <View
          style={[
            styles.inputRow,
            {
              backgroundColor: colors.bg,
              borderColor: colors.line,
              borderWidth: hairline,
            },
          ]}
        >
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={
              activeParagraph !== null
                ? t('mobile.botPlaceholderParagraph', { label: activeParagraph.label })
                : t('mobile.botPlaceholderBound')
            }
            placeholderTextColor={colors.ink3}
            style={[styles.input, { color: colors.ink }]}
            multiline
            maxLength={2000}
          />
          <Pressable
            onPress={() => void sendMessage(draft)}
            disabled={sending || draft.trim() === ''}
            accessibilityLabel={t('mobile.botSendA11y')}
            hitSlop={4}
            style={({ pressed }) => [
              styles.sendBtn,
              {
                backgroundColor: draft.trim() === '' || sending ? colors.sunken : colors.accent,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            {sending ? (
              <ActivityIndicator size="small" color={colors.ink3} />
            ) : (
              <SymbolIcon
                name="arrow.up.circle.fill"
                size={22}
                color={draft.trim() === '' ? colors.ink3 : colors.onAccent}
              />
            )}
          </Pressable>
        </View>
      </View>

      {/* Model & Output Language Picker Sheet */}
      <AiModelPickerSheet
        children={<ChatMemoryControls memory={memory} workId={workId} />}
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
    </KeyboardAvoidingView>
  );

  if (mode === 'panel') {
    if (!visible) return null;
    return <View style={styles.panelWrapper}>{content}</View>;
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  panelWrapper: {
    width: 360,
    flexShrink: 0,
  },
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  headerSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prefBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
  },
  modelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    maxWidth: '92%',
  },
  miniBrandDot: {
    minWidth: 20,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 5,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniBrandText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  modelPillName: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  langDivider: {
    width: 1,
    height: 12,
  },
  langPillText: {
    fontSize: 12,
    fontWeight: '500',
  },
  extractBanner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  extractHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  extractTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  extractTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  extractPillsRow: {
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
    borderRadius: 999,
  },
  extractPillText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  extractError: {
    fontSize: 12,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    padding: 16,
    gap: 12,
    flexGrow: 1,
  },
  emptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    paddingHorizontal: 20,
    gap: 8,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  msgRow: {
    flexDirection: 'row',
  },
  msgRowRight: {
    justifyContent: 'flex-end',
  },
  msgRowLeft: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '88%',
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 6,
  },
  assistantHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  assistantLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  authorTargetBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  authorTargetText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  msgText: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  streamingHint: {
    fontSize: 13,
    fontStyle: 'italic',
  },
  statusNote: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  resultCard: {
    borderRadius: 12,
    borderCurve: 'continuous',
    padding: 10,
    gap: 8,
    marginTop: 2,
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
  },
  resultTitle: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  resultSub: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  diffCount: {
    fontSize: 12,
    fontWeight: '500',
  },
  undoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
  },
  undoText: {
    fontSize: 13,
    fontWeight: '600',
  },
  errorBar: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  scopeDrawer: {
    maxHeight: 210,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 8,
  },
  scopeDrawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  scopeDrawerTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  scopeList: {
    maxHeight: 165,
  },
  scopeListContent: {
    gap: 6,
    paddingBottom: 6,
  },
  scopeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 12,
    borderCurve: 'continuous',
    gap: 8,
  },
  scopeOptionTextWrap: {
    flex: 1,
    gap: 2,
  },
  scopeOptionLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  scopeOptionPreview: {
    fontSize: 11.5,
  },
  scopeEmptyText: {
    fontSize: 12.5,
    textAlign: 'center',
    paddingVertical: 12,
  },
  composerArea: {
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 18,
    gap: 8,
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scopeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    flexShrink: 1,
  },
  scopeChipText: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  clearScopeBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 8,
  },
  starterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  starterText: {
    fontSize: 12,
    fontWeight: '500',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
  },
  input: {
    flex: 1,
    fontSize: 14.5,
    maxHeight: 100,
    paddingVertical: 6,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
