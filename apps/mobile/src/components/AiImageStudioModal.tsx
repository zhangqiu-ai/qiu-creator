import { imageResultOf } from '@qiu-creator/api-client';
import type {
  AiImageAspectRatio,
  AiImageCandidate,
  AiJobRecord,
  AssetRecord,
  Platform as CreatorPlatform,
} from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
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
import { t, useLocale } from '../i18n';
import { formatApiError } from '../lib/client';
import {
  AI_IMAGE_COUNT_OPTIONS,
  aspectRatioToNumber,
  buildDefaultCoverPrompt,
  coverAspectRatioLabel,
  defaultAspectRatioForPlatform,
  getAiImageStyleChips,
  isWechatCoverSafeArea,
  STUDIO_ASPECT_RATIO_PRESETS,
} from '../lib/coverHelpers';
import { createIdempotencyKey } from '../lib/format';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface AiImageStudioModalProps {
  visible: boolean;
  onClose: () => void;
  workId: string;
  baseRevision: string;
  /** Pre-filled work title when opened for cover generation. */
  workTitle?: string;
  /** Pre-filled work summary/excerpt when opened for cover generation. */
  workSummary?: string;
  /** Default generation purpose: `cover` or `image`. */
  initialPurpose?: 'cover' | 'image';
  /** Active platform context; sets default aspect ratio (`wechat_mp -> 3.35:1`, etc.). */
  platform?: CreatorPlatform;
  /** Explicit initial aspect ratio override (takes precedence over `platform`). */
  initialAspectRatio?: AiImageAspectRatio;
  /** Called when the user sets a generated candidate as cover. */
  onPickCover?: (assetId: string) => void | Promise<void>;
  /** Called when the user inserts a generated candidate into the body. */
  onInsertAsset?: (asset: AssetRecord) => void | Promise<void>;
}

interface ImageModelOption {
  id: string;
  isDefault: boolean;
}

const POLL_INTERVAL_MS = 1500;

export function AiImageStudioModal({
  visible,
  onClose,
  workId,
  baseRevision,
  workTitle,
  workSummary,
  initialPurpose = 'image',
  platform,
  initialAspectRatio,
  onPickCover,
  onInsertAsset,
}: AiImageStudioModalProps): React.JSX.Element {
  useLocale();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { client } = useSession();
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  const aiBtnFg = theme.isDark ? colors.bg : '#ffffff';

  const isCoverMode = initialPurpose === 'cover';
  const resolvedInitialRatio: AiImageAspectRatio =
    initialAspectRatio ?? (isCoverMode ? defaultAspectRatioForPlatform(platform) : '1:1');

  const styleChips = getAiImageStyleChips();

  const suggestedPrompt = isCoverMode
    ? buildDefaultCoverPrompt({ title: workTitle, summary: workSummary, platform })
    : '';

  const [aspectRatio, setAspectRatio] = useState<AiImageAspectRatio>(resolvedInitialRatio);
  const [prompt, setPrompt] = useState(suggestedPrompt);
  const [selectedStyleIndex, setSelectedStyleIndex] = useState<number | null>(null);
  const [count, setCount] = useState<1 | 2 | 4>(1);

  const [models, setModels] = useState<ImageModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<AiJobRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [candidates, setCandidates] = useState<AiImageCandidate[]>([]);
  const [resultRatio, setResultRatio] = useState<AiImageAspectRatio>(resolvedInitialRatio);
  const [resultJobId, setResultJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasVisibleRef = useRef(false);

  const stopTimers = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (elapsedTimerRef.current !== null) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  }, []);

  // Reset form defaults cleanly each time the modal opens
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setAspectRatio(resolvedInitialRatio);
      setPrompt(suggestedPrompt);
      setError(null);
      setApplyingKey(null);
    }
    if (!visible && wasVisibleRef.current) {
      stopTimers();
    }
    wasVisibleRef.current = visible;
  }, [visible, resolvedInitialRatio, suggestedPrompt, stopTimers]);

  // Cleanup timers on unmount
  useEffect(() => stopTimers, [stopTimers]);

  // Load ready New API image models + remembered preference
  const loadModels = useCallback(async () => {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const [modelsRes, prefsRes] = await Promise.all([
        client.ai.models('image'),
        client.ai.preferences().catch(() => null),
      ]);
      const newApiItems = modelsRes.items.filter((m) => m.provider === 'new-api');
      const imageItems = newApiItems.filter((m) => m.kind === 'image');
      const pool = imageItems.length > 0 ? imageItems : newApiItems;

      const options: ImageModelOption[] = pool.map((m) => ({
        id: m.model,
        isDefault: m.default,
      }));
      setModels(options);

      const remembered =
        prefsRes?.last_models.image?.provider === 'new-api'
          ? prefsRes.last_models.image.model
          : null;
      const picked =
        (remembered !== null && options.some((o) => o.id === remembered) ? remembered : null) ??
        options.find((o) => o.isDefault)?.id ??
        options[0]?.id ??
        '';
      setSelectedModel(picked);
    } catch (err) {
      setModelsError(formatApiError(err));
    } finally {
      setModelsLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (visible) {
      void loadModels();
    }
  }, [visible, loadModels]);

  const isGenerating =
    submitting || activeJob?.status === 'queued' || activeJob?.status === 'running';

  // Poll active image generation job until terminal state
  useEffect(() => {
    if (!visible) return;
    if (activeJob === null) return;
    if (activeJob.status !== 'queued' && activeJob.status !== 'running') {
      stopTimers();
      return;
    }

    const jobId = activeJob.id;
    let disposed = false;

    elapsedTimerRef.current = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    pollTimerRef.current = setInterval(() => {
      void client.ai
        .job(jobId)
        .then((next) => {
          if (disposed) return;
          setActiveJob(next);
          if (next.status === 'succeeded') {
            stopTimers();
            const parsed = imageResultOf(next);
            if (parsed !== null) {
              const live = parsed.candidates.filter((c) => !c.expired && c.discarded !== true);
              setCandidates(live);
              setResultRatio(parsed.aspect_ratio);
              setResultJobId(next.id);
              hapticSuccess();
            } else {
              setError(t('mobile.studioErrParseFailed'));
              hapticError();
            }
          } else if (next.status === 'failed') {
            stopTimers();
            setError(next.error ?? t('mobile.studioErrGenerateFailed'));
            hapticError();
          } else if (next.status === 'cancelled') {
            stopTimers();
            hapticLight();
          }
        })
        .catch(() => {
          // Transient poll failure; keep waiting until next tick or user cancels
        });
    }, POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      stopTimers();
    };
  }, [visible, activeJob, client, stopTimers]);

  const wechatSafeAreaActive = isWechatCoverSafeArea(aspectRatio, platform);
  const trimmedPrompt = prompt.trim();
  const canGenerate =
    !isGenerating && selectedModel !== '' && (isCoverMode || trimmedPrompt.length > 0);
  const selectedStyle = selectedStyleIndex !== null ? styleChips[selectedStyleIndex] : undefined;

  const handleGenerate = async () => {
    if (!canGenerate) return;
    hapticLight();
    setSubmitting(true);
    setError(null);
    setElapsedSec(0);

    try {
      const effectivePlatform: CreatorPlatform | undefined =
        aspectRatio === '3.35:1' || aspectRatio === '2.35:1' ? 'wechat_mp' : platform;

      const res = await client.ai.images.create(
        workId,
        {
          provider: 'new-api',
          model: selectedModel,
          purpose: isCoverMode ? 'cover' : 'image',
          prompt: trimmedPrompt !== '' ? trimmedPrompt : undefined,
          style: selectedStyle,
          aspect_ratio: aspectRatio,
          platform: effectivePlatform,
          n: count,
          source_revision: baseRevision,
        },
        { idempotencyKey: createIdempotencyKey('ai-img') },
      );

      setActiveJob(res.job);
      if (res.job.status === 'succeeded') {
        const parsed = imageResultOf(res.job);
        if (parsed !== null) {
          setCandidates(parsed.candidates.filter((c) => !c.expired && c.discarded !== true));
          setResultRatio(parsed.aspect_ratio);
          setResultJobId(res.job.id);
          hapticSuccess();
        }
      } else if (res.job.status === 'failed') {
        setError(res.job.error ?? t('mobile.studioErrGenerateFailed'));
        hapticError();
      }
    } catch (err) {
      hapticError();
      setError(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelJob = async () => {
    if (activeJob === null) return;
    hapticLight();
    try {
      const cancelled = await client.ai.stop(activeJob.id);
      stopTimers();
      setActiveJob(cancelled);
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const resolveCandidateAssetId = useCallback(
    async (candidate: AiImageCandidate): Promise<string> => {
      if (
        typeof candidate.asset_id === 'string' &&
        candidate.asset_id !== '' &&
        candidate.discarded !== true
      ) {
        return candidate.asset_id;
      }
      if (resultJobId === null) {
        throw new Error(t('mobile.studioErrMissingJobId'));
      }
      const kept = await client.ai.images.keep(workId, resultJobId, {
        index: candidate.index,
        base_revision: baseRevision,
        placement: { type: 'library' },
      });
      return kept.asset_id;
    },
    [client, workId, resultJobId, baseRevision],
  );

  const handleUseAsCover = async (candidate: AiImageCandidate) => {
    if (onPickCover === undefined || applyingKey !== null) return;
    const key = `cover-${candidate.index}`;
    setApplyingKey(key);
    hapticLight();
    try {
      const assetId = await resolveCandidateAssetId(candidate);
      await onPickCover(assetId);
      hapticSuccess();
      onClose();
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.studioErrSetCoverFailed'), formatApiError(err));
    } finally {
      setApplyingKey(null);
    }
  };

  const handleInsertToBody = async (candidate: AiImageCandidate) => {
    if (onInsertAsset === undefined || applyingKey !== null) return;
    const key = `insert-${candidate.index}`;
    setApplyingKey(key);
    hapticLight();
    try {
      const assetId = await resolveCandidateAssetId(candidate);
      const asset = await client.assets.get(assetId);
      await onInsertAsset(asset);
      hapticSuccess();
      onClose();
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.studioErrInsertFailed'), formatApiError(err));
    } finally {
      setApplyingKey(null);
    }
  };

  const handleDiscardCandidate = async (candidate: AiImageCandidate) => {
    if (resultJobId === null || applyingKey !== null) return;
    hapticLight();
    try {
      await client.ai.images.discard(workId, resultJobId, candidate.index);
      setCandidates((prev) => prev.filter((c) => c.index !== candidate.index));
    } catch (err) {
      hapticError();
      Alert.alert(t('mobile.studioErrRemoveFailed'), formatApiError(err));
    }
  };

  const isWideResult =
    resultRatio === '3.35:1' || resultRatio === '2.35:1' || resultRatio === '16:9';
  const gridColumns = candidates.length <= 1 || (isWideResult && width < 768) ? 1 : 2;
  const previewAspect = aspectRatioToNumber(resultRatio);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.root, { backgroundColor: colors.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Sheet Header */}
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.line,
              borderBottomWidth: theme.hairline,
            },
          ]}
        >
          <View style={styles.headerTitleWrap}>
            <View style={[styles.headerBadge, { backgroundColor: `${v2.accentAi}1E` }]}>
              <SymbolIcon name="sparkles" size={14} color={v2.accentAi} weight="semibold" />
            </View>
            <View>
              <Text style={[styles.headerTitle, { color: colors.ink }]}>
                {isCoverMode ? t('mobile.studioCoverTitle') : t('mobile.studioImageTitle')}
              </Text>
              <Text style={[styles.headerSubtitle, { color: colors.ink3 }]}>
                {coverAspectRatioLabel(aspectRatio)}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => {
              hapticLight();
              onClose();
            }}
            accessibilityLabel={t('common.close')}
            hitSlop={6}
            style={({ pressed }) => [
              styles.closeBtn,
              { backgroundColor: colors.sunken, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <SymbolIcon name="xmark" size={14} color={colors.ink2} weight="semibold" />
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(28, insets.bottom + 16) },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Section 1: Aspect Ratio Selector Cards */}
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: colors.ink2 }]}>
              {t('mobile.studioAspectSection')}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.ratioRow}
            >
              {STUDIO_ASPECT_RATIO_PRESETS.map((preset) => {
                const selected = preset.ratio === aspectRatio;
                const borderColor = selected ? v2.accentAi : colors.line;
                const cardBg = selected
                  ? theme.isDark
                    ? `${v2.accentAi}26`
                    : `${v2.accentAi}12`
                  : colors.surface;
                const iconStroke = selected ? v2.accentAi : colors.ink3;

                return (
                  <Pressable
                    key={preset.ratio}
                    onPress={() => {
                      if (!selected) {
                        hapticSelection();
                        setAspectRatio(preset.ratio);
                      }
                    }}
                    disabled={isGenerating}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.ratioCard,
                      {
                        backgroundColor: cardBg,
                        borderColor,
                        borderWidth: selected ? 1.5 : theme.hairline,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <View style={styles.ratioIconStage}>
                      <View
                        style={[
                          styles.ratioWireframe,
                          {
                            width: preset.iconWidth,
                            height: preset.iconHeight,
                            borderColor: iconStroke,
                            backgroundColor: selected ? `${v2.accentAi}1A` : 'transparent',
                          },
                        ]}
                      >
                        {preset.wechatSafeArea ? (
                          <View
                            style={[
                              styles.wechatDualDivider,
                              {
                                borderColor: iconStroke,
                              },
                            ]}
                          />
                        ) : null}
                      </View>
                    </View>
                    <Text
                      style={[styles.ratioNumber, { color: selected ? v2.accentAi : colors.ink }]}
                    >
                      {preset.ratio}
                    </Text>
                    <Text
                      style={[styles.ratioName, { color: selected ? colors.ink : colors.ink3 }]}
                      numberOfLines={1}
                    >
                      {preset.shortLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {wechatSafeAreaActive ? (
              <View
                style={[
                  styles.wechatBadgeCard,
                  {
                    backgroundColor: colors.okSoft,
                    borderColor: `${colors.ok}33`,
                    borderWidth: theme.hairline,
                  },
                ]}
              >
                <View style={styles.wechatBadgeHeader}>
                  <SymbolIcon
                    name="checkmark.circle.fill"
                    size={14}
                    color={colors.ok}
                    weight="semibold"
                  />
                  <Text style={[styles.wechatBadgeTitle, { color: colors.ok }]}>
                    {t('mobile.studioSafeAreaTitle')}
                  </Text>
                </View>
                <Text style={[styles.wechatBadgeDesc, { color: colors.ink2 }]}>
                  {t('mobile.studioSafeAreaDesc')}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Section 2: Prompt Input */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionLabel, { color: colors.ink2 }]}>
                {isCoverMode
                  ? t('mobile.studioPromptCoverLabel')
                  : t('mobile.studioPromptImageLabel')}
              </Text>
              {suggestedPrompt !== '' && prompt !== suggestedPrompt ? (
                <Pressable
                  onPress={() => {
                    hapticSelection();
                    setPrompt(suggestedPrompt);
                  }}
                  hitSlop={8}
                  style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                >
                  <Text style={[styles.resetLink, { color: v2.accentAi }]}>
                    {t('mobile.studioFillSummary')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <View
              style={[
                styles.promptBox,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <TextInput
                value={prompt}
                onChangeText={setPrompt}
                placeholder={
                  isCoverMode
                    ? t('mobile.studioPromptCoverPlaceholder')
                    : t('mobile.studioPromptImagePlaceholder')
                }
                placeholderTextColor={colors.ink3}
                multiline
                editable={!isGenerating}
                textAlignVertical="top"
                style={[styles.promptInput, { color: colors.ink }]}
              />
              {prompt.length > 0 && !isGenerating ? (
                <Pressable
                  onPress={() => {
                    hapticLight();
                    setPrompt('');
                  }}
                  accessibilityLabel={t('mobile.studioClearPromptA11y')}
                  hitSlop={10}
                  style={({ pressed }) => [
                    styles.clearPromptBtn,
                    { backgroundColor: colors.sunken, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <SymbolIcon name="xmark" size={11} color={colors.ink3} weight="semibold" />
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Section 3: Style Quick Chips */}
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: colors.ink2 }]}>
              {t('mobile.studioStyleSection')}
            </Text>
            <View style={styles.chipWrap}>
              {styleChips.map((styleName, idx) => {
                const selected = selectedStyleIndex === idx;
                return (
                  <Pressable
                    key={idx}
                    onPress={() => {
                      hapticSelection();
                      setSelectedStyleIndex((prev) => (prev === idx ? null : idx));
                    }}
                    disabled={isGenerating}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.chip,
                      {
                        backgroundColor: selected
                          ? theme.isDark
                            ? `${v2.accentAi}30`
                            : `${v2.accentAi}16`
                          : colors.surface,
                        borderColor: selected ? v2.accentAi : colors.line,
                        borderWidth: selected ? 1.25 : theme.hairline,
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {
                          color: selected ? v2.accentAi : colors.ink2,
                          fontWeight: selected ? '600' : '500',
                        },
                      ]}
                    >
                      {styleName}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Section 4: Count & Model Selector */}
          <View style={styles.controlsRow}>
            <View style={styles.countGroup}>
              <Text style={[styles.sectionLabel, { color: colors.ink2 }]}>
                {t('mobile.studioCountSection')}
              </Text>
              <View
                style={[
                  styles.countTrack,
                  {
                    backgroundColor: colors.sunken,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                  },
                ]}
              >
                {AI_IMAGE_COUNT_OPTIONS.map((n) => {
                  const selected = count === n;
                  return (
                    <Pressable
                      key={n}
                      onPress={() => {
                        if (!selected) {
                          hapticSelection();
                          setCount(n);
                        }
                      }}
                      disabled={isGenerating}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      style={[
                        styles.countItem,
                        selected && [
                          styles.countItemSelected,
                          {
                            backgroundColor: colors.surface,
                            shadowColor: '#000000',
                            shadowOpacity: theme.isDark ? 0.35 : 0.08,
                          },
                        ],
                      ]}
                    >
                      <Text
                        style={[
                          styles.countText,
                          {
                            color: selected ? colors.ink : colors.ink2,
                            fontWeight: selected ? '600' : '500',
                          },
                        ]}
                      >
                        {t('mobile.studioCountItem', { count: n })}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>

          {/* Model picker / unavailable warning */}
          {modelsLoading ? (
            <View style={styles.modelStatusRow}>
              <ActivityIndicator size="small" color={colors.ink3} />
              <Text style={[styles.modelStatusText, { color: colors.ink3 }]}>
                {t('mobile.studioLoadingModels')}
              </Text>
            </View>
          ) : modelsError !== null ? (
            <View
              style={[
                styles.noticeCard,
                { backgroundColor: colors.badSoft, borderColor: `${colors.bad}40` },
              ]}
            >
              <Text style={[styles.noticeText, { color: colors.bad }]}>{modelsError}</Text>
              <Pressable onPress={() => void loadModels()} hitSlop={8}>
                <Text style={[styles.noticeAction, { color: colors.bad }]}>
                  {t('common.retry')}
                </Text>
              </Pressable>
            </View>
          ) : models.length === 0 ? (
            <View
              style={[
                styles.noticeCard,
                { backgroundColor: colors.warnSoft, borderColor: `${colors.warn}40` },
              ]}
            >
              <SymbolIcon
                name="exclamationmark.triangle.fill"
                size={15}
                color={colors.warn}
                weight="semibold"
              />
              <Text style={[styles.noticeText, { color: colors.warn }]}>
                {t('mobile.studioNoModels')}
              </Text>
            </View>
          ) : (
            <View style={styles.section}>
              <Text style={[styles.sectionLabel, { color: colors.ink2 }]}>
                {t('mobile.studioModelSection')}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.modelRow}
              >
                {models.map((item) => {
                  const selected = item.id === selectedModel;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        if (!selected) {
                          hapticSelection();
                          setSelectedModel(item.id);
                        }
                      }}
                      disabled={isGenerating}
                      style={[
                        styles.modelPill,
                        {
                          backgroundColor: selected ? colors.accentSoft : colors.surface,
                          borderColor: selected ? colors.accent : colors.line,
                          borderWidth: selected ? 1.25 : theme.hairline,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.modelPillText,
                          {
                            color: selected ? colors.accent : colors.ink2,
                            fontWeight: selected ? '600' : '500',
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {item.id}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Primary Generate Button */}
          <Pressable
            onPress={() => void handleGenerate()}
            disabled={!canGenerate}
            style={({ pressed }) => [
              styles.generateBtn,
              {
                backgroundColor: canGenerate || isGenerating ? v2.accentAi : colors.sunken,
                opacity: isGenerating ? 0.78 : !canGenerate ? 0.65 : pressed ? 0.86 : 1,
              },
            ]}
          >
            {isGenerating ? (
              <ActivityIndicator size="small" color={aiBtnFg} />
            ) : (
              <SymbolIcon
                name="sparkles"
                size={16}
                color={canGenerate ? aiBtnFg : colors.ink3}
                weight="semibold"
              />
            )}
            <Text
              style={[
                styles.generateBtnText,
                { color: canGenerate || isGenerating ? aiBtnFg : colors.ink3 },
              ]}
            >
              {isGenerating
                ? t('mobile.studioGeneratingBtn')
                : isCoverMode
                  ? t('mobile.studioGenerateCoversBtn', { count })
                  : t('mobile.studioGenerateImagesBtn', { count })}
            </Text>
          </Pressable>

          {/* Active Generating Status Card (pre-allocated calm status block) */}
          {isGenerating ? (
            <View
              style={[
                styles.progressCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: `${v2.accentAi}40`,
                  borderWidth: 1,
                },
              ]}
            >
              <View style={styles.progressLeft}>
                <ActivityIndicator size="small" color={v2.accentAi} />
                <View style={styles.progressTextWrap}>
                  <Text style={[styles.progressTitle, { color: colors.ink }]}>
                    {activeJob?.status === 'queued'
                      ? t('mobile.studioQueued')
                      : t('mobile.studioDrawing')}
                  </Text>
                  <Text style={[styles.progressMeta, { color: colors.ink3 }]}>
                    {t('mobile.studioElapsed', {
                      seconds: elapsedSec,
                      ratio: coverAspectRatioLabel(aspectRatio),
                    })}
                  </Text>
                </View>
              </View>
              {activeJob !== null ? (
                <Pressable
                  onPress={() => void handleCancelJob()}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.cancelBtn,
                    {
                      backgroundColor: colors.sunken,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.cancelBtnText, { color: colors.ink2 }]}>
                    {t('mobile.studioStop')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {/* Error Banner */}
          {error !== null ? (
            <View
              style={[
                styles.noticeCard,
                { backgroundColor: colors.badSoft, borderColor: `${colors.bad}40` },
              ]}
            >
              <SymbolIcon
                name="exclamationmark.triangle.fill"
                size={15}
                color={colors.bad}
                weight="semibold"
              />
              <Text style={[styles.noticeText, { color: colors.bad }]}>{error}</Text>
            </View>
          ) : null}

          {/* Generated Candidates Grid */}
          {candidates.length > 0 ? (
            <View style={styles.resultsSection}>
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionLabel, { color: colors.ink2 }]}>
                  {t('mobile.studioResultsTitle', { count: candidates.length })}
                </Text>
                <Text style={[styles.resultHint, { color: colors.ink3 }]}>
                  {t('mobile.studioSyncedHint')}
                </Text>
              </View>
              <View
                style={[
                  styles.candidateGrid,
                  gridColumns === 2 ? styles.candidateGridTwo : undefined,
                ]}
              >
                {candidates.map((cand) => {
                  const imageUrl = cand.url !== null ? client.media.absoluteUrl(cand.url) : null;
                  const coverBusy = applyingKey === `cover-${cand.index}`;
                  const insertBusy = applyingKey === `insert-${cand.index}`;
                  const anyBusy = applyingKey !== null;

                  return (
                    <View
                      key={cand.index}
                      style={[
                        styles.candidateCard,
                        gridColumns === 2 ? styles.candidateCardHalf : undefined,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.line,
                          borderWidth: theme.hairline,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.candidateImageWrap,
                          {
                            aspectRatio: previewAspect,
                            backgroundColor: colors.sunken,
                          },
                        ]}
                      >
                        {imageUrl !== null ? (
                          <Image
                            source={{ uri: imageUrl }}
                            style={styles.candidateImage}
                            contentFit="cover"
                            transition={180}
                          />
                        ) : (
                          <View style={styles.candidateFallback}>
                            <SymbolIcon
                              name="photo.on.rectangle.angled"
                              size={24}
                              color={colors.ink3}
                            />
                          </View>
                        )}
                        {resultRatio === '3.35:1' ? (
                          <View pointerEvents="none" style={styles.candidateDualDivider} />
                        ) : null}
                        <View style={styles.dimBadge}>
                          <Text style={styles.dimBadgeText}>
                            {cand.width}×{cand.height}
                          </Text>
                        </View>
                        <Pressable
                          onPress={() => void handleDiscardCandidate(cand)}
                          disabled={anyBusy}
                          accessibilityLabel={t('mobile.studioRemoveCandidateA11y')}
                          hitSlop={9}
                          style={({ pressed }) => [
                            styles.discardBtn,
                            { opacity: pressed ? 0.72 : 1 },
                          ]}
                        >
                          <SymbolIcon name="trash" size={12} color="#ffffff" weight="semibold" />
                        </Pressable>
                      </View>

                      <View style={styles.candidateActions}>
                        {onPickCover !== undefined ? (
                          <Pressable
                            onPress={() => void handleUseAsCover(cand)}
                            disabled={anyBusy}
                            style={({ pressed }) => [
                              styles.candActionBtn,
                              {
                                backgroundColor: colors.accent,
                                opacity: anyBusy ? 0.6 : pressed ? 0.84 : 1,
                              },
                            ]}
                          >
                            {coverBusy ? (
                              <ActivityIndicator size="small" color={colors.onAccent} />
                            ) : (
                              <Text
                                style={[styles.candActionText, { color: colors.onAccent }]}
                                numberOfLines={1}
                              >
                                {t('mobile.studioSetAsCover')}
                              </Text>
                            )}
                          </Pressable>
                        ) : null}

                        {onInsertAsset !== undefined ? (
                          <Pressable
                            onPress={() => void handleInsertToBody(cand)}
                            disabled={anyBusy}
                            style={({ pressed }) => [
                              styles.candActionBtn,
                              {
                                backgroundColor:
                                  onPickCover !== undefined ? colors.sunken : colors.accent,
                                borderColor: colors.line,
                                borderWidth: onPickCover !== undefined ? theme.hairline : 0,
                                opacity: anyBusy ? 0.6 : pressed ? 0.84 : 1,
                              },
                            ]}
                          >
                            {insertBusy ? (
                              <ActivityIndicator
                                size="small"
                                color={onPickCover !== undefined ? colors.ink : colors.onAccent}
                              />
                            ) : (
                              <Text
                                style={[
                                  styles.candActionText,
                                  {
                                    color: onPickCover !== undefined ? colors.ink : colors.onAccent,
                                  },
                                ]}
                                numberOfLines={1}
                              >
                                {t('mobile.studioInsertIntoBody')}
                              </Text>
                            )}
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  headerSubtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 16,
  },
  section: {
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  resetLink: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  ratioRow: {
    gap: 8,
    paddingVertical: 2,
  },
  ratioCard: {
    width: 86,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    gap: 4,
  },
  ratioIconStage: {
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratioWireframe: {
    position: 'relative',
    borderWidth: 1.5,
    borderRadius: 3.5,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wechatDualDivider: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '70.15%',
    width: 0,
    borderLeftWidth: 1,
    borderStyle: 'dashed',
    opacity: 0.78,
  },
  ratioNumber: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  ratioName: {
    fontSize: 11,
    fontWeight: '500',
  },
  wechatBadgeCard: {
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 4,
  },
  wechatBadgeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wechatBadgeTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  wechatBadgeDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  promptBox: {
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 88,
    position: 'relative',
  },
  promptInput: {
    fontSize: 15,
    lineHeight: 21,
    minHeight: 68,
    paddingRight: 28,
  },
  clearPromptBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
  },
  chipText: {
    fontSize: 13,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  countGroup: {
    flex: 1,
    gap: 8,
  },
  countTrack: {
    flexDirection: 'row',
    borderRadius: 10,
    borderCurve: 'continuous',
    padding: 3,
    minHeight: 38,
  },
  countItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderCurve: 'continuous',
    minHeight: 32,
  },
  countItemSelected: {
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 1,
  },
  countText: {
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
  },
  modelStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  modelStatusText: {
    fontSize: 13,
  },
  modelRow: {
    gap: 8,
  },
  modelPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    maxWidth: 220,
  },
  modelPillText: {
    fontSize: 12.5,
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  noticeText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  noticeAction: {
    fontSize: 13,
    fontWeight: '700',
  },
  generateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  generateBtnText: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  progressCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  progressLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  progressTextWrap: {
    flex: 1,
    gap: 2,
  },
  progressTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  progressMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  cancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderCurve: 'continuous',
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  resultsSection: {
    gap: 10,
    marginTop: 4,
  },
  resultHint: {
    fontSize: 12,
  },
  candidateGrid: {
    gap: 12,
  },
  candidateGridTwo: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  candidateCard: {
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  candidateCardHalf: {
    width: '48.2%',
  },
  candidateImageWrap: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  candidateImage: {
    width: '100%',
    height: '100%',
  },
  candidateFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  candidateDualDivider: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '70.15%',
    width: 0,
    borderLeftWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.85)',
  },
  dimBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  dimBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  discardBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  candidateActions: {
    flexDirection: 'row',
    gap: 8,
    padding: 10,
  },
  candActionBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  candActionText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
