import type {
  Publication,
  PublicationImage,
  PublicationStep,
  PublishError,
  PublishErrorCode,
} from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useLocale, t, type MessageKey } from '../i18n';
import { formatApiError } from '../lib/client';
import { formatBytes } from '../lib/format';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

const WECHAT_GREEN = '#07C160';
const WECHAT_GREEN_LIGHT = '#2DD881';

const STEP_ORDER: readonly PublicationStep[] = ['render', 'images', 'cover', 'draft'];

export type StepVisualState = 'waiting' | 'running' | 'done' | 'paused' | 'failed';

export interface WechatUploadStepperProps {
  workId: string;
  /** Specific publication task ID to track; when omitted, tracks the latest task for `workId`. */
  taskId?: string | null;
  /** Optional initial publication snapshot for instant first-frame render. */
  initialPublication?: Publication | null;
  /** Fired once when a tracked task transitions into a terminal state. */
  onFinished?: (publication: Publication) => void;
  /** Called when user taps Retry on a failed send. */
  onRetrySend?: () => void;
  /** Called when user dismisses a finished or failed stepper card. */
  onDismiss?: () => void;
}

const STEP_TITLE_KEYS: Readonly<Record<PublicationStep, MessageKey>> = {
  render: 'mobile.wechatStepRender',
  images: 'mobile.wechatStepImages',
  cover: 'mobile.wechatStepCover',
  draft: 'mobile.wechatStepDraft',
};

const ERROR_MESSAGE_KEYS: Readonly<Partial<Record<PublishErrorCode, MessageKey>>> = {
  relay_not_deployed: 'errors.relay_not_deployed',
  relay_outdated: 'errors.relay_outdated',
  relay_token_invalid: 'errors.relay_token_invalid',
  relay_unreachable: 'errors.relay_unreachable',
  network_unavailable: 'errors.network_unavailable',
  wechat_credentials_invalid: 'errors.wechat_credentials_invalid',
  wechat_ip_not_whitelisted: 'errors.wechat_ip_not_whitelisted',
  wechat_api_unauthorized: 'errors.wechat_api_unauthorized',
  wechat_quota_exceeded: 'errors.wechat_quota_exceeded',
  wechat_image_rejected: 'errors.wechat_image_rejected',
  wechat_cover_rejected: 'errors.wechat_cover_rejected',
  wechat_draft_missing: 'errors.wechat_draft_missing',
  wechat_error: 'errors.wechat_error',
  image_missing: 'errors.image_missing',
  image_unsupported: 'errors.image_unsupported',
  image_quality_too_low: 'errors.image_quality_too_low',
  figure_missing: 'errors.figure_missing',
  cover_missing: 'errors.cover_missing',
  images_partial_failed: 'errors.images_partial_failed',
};

export function deriveStepStates(
  pub: Publication,
): Readonly<Record<PublicationStep, StepVisualState>> {
  const at = STEP_ORDER.indexOf(pub.step);
  const succeeded = pub.status === 'succeeded';
  const paused = pub.status === 'needs_action';
  const failed = pub.status === 'failed' || pub.status === 'cancelled';
  const running = pub.status === 'running' || pub.status === 'queued';

  const result: Record<PublicationStep, StepVisualState> = {
    render: 'waiting',
    images: 'waiting',
    cover: 'waiting',
    draft: 'waiting',
  };

  for (let i = 0; i < STEP_ORDER.length; i += 1) {
    const step = STEP_ORDER[i];
    if (step === undefined) continue;
    if (succeeded || i < at) {
      result[step] = 'done';
    } else if (i === at) {
      result[step] = paused ? 'paused' : failed ? 'failed' : running ? 'running' : 'waiting';
    } else {
      result[step] = 'waiting';
    }
  }

  if (paused) {
    result.images = 'paused';
  }
  return result;
}

function isTerminal(status: Publication['status']): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

function formatErrorTitle(err: PublishError): string {
  const key = ERROR_MESSAGE_KEYS[err.code];
  if (key !== undefined) return t(key);
  return t('mobile.wechatGenericCodeErr', { code: err.code });
}

function describeImageStatus(img: PublicationImage, isUploading: boolean): string {
  if (img.status === 'uploaded') {
    if (img.compressed && img.original_bytes !== null && img.sent_bytes !== null) {
      return t('mobile.wechatImgCompressed', {
        from: formatBytes(img.original_bytes),
        to: formatBytes(img.sent_bytes),
      });
    }
    return t('mobile.wechatStatusDone');
  }
  if (img.status === 'reused') return t('mobile.wechatImgReused');
  if (img.status === 'skipped') return t('mobile.wechatImgSkipped');
  if (img.status === 'failed') return t('mobile.wechatStatusFailed');
  if (isUploading) return t('mobile.wechatImgUploading');
  return t('mobile.wechatStatusWaiting');
}

/** Rotating WeChat-green arc badge for the active running step. */
function RotatingArcBadge(): React.JSX.Element {
  const angle = useSharedValue(0);

  useEffect(() => {
    angle.value = withRepeat(withTiming(360, { duration: 900, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(angle);
    };
  }, [angle]);

  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${String(angle.value)}deg` }],
  }));

  return (
    <View style={styles.arcWrap}>
      <Animated.View style={[styles.arcRing, spinStyle]} />
      <View style={styles.arcCoreDot} />
    </View>
  );
}

/** Pop-in WeChat-green checkmark badge for completed stages. */
function CompletedCheckBadge(): React.JSX.Element {
  const scale = useSharedValue(0.6);

  useEffect(() => {
    scale.value = withSpring(1, { damping: 14, stiffness: 240 });
  }, [scale]);

  const popStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={[styles.doneBadge, popStyle]}>
      <SymbolIcon name="checkmark" size={12} color="#FFFFFF" weight="bold" />
    </Animated.View>
  );
}

/** Live pulsing green dot next to running status. */
function PulsingDot(): React.JSX.Element {
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, { duration: 950, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(pulse);
    };
  }, [pulse]);

  const dotStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + pulse.value * 0.55,
    transform: [{ scale: 0.82 + pulse.value * 0.3 }],
  }));

  return <Animated.View style={[styles.pulsingDot, dotStyle]} />;
}

/** Ambient shimmer sweep moving across the active stage row (QC-224). */
function ActiveShimmerSweep({ isDark }: { isDark: boolean }): React.JSX.Element {
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(-1);

  useEffect(() => {
    if (width <= 0) return;
    progress.value = -1;
    progress.value = withRepeat(
      withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [width, progress]);

  const shimmerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * Math.max(width, 200) }],
  }));

  const handleLayout = (e: LayoutChangeEvent) => {
    setWidth(e.nativeEvent.layout.width);
  };

  return (
    <View pointerEvents="none" onLayout={handleLayout} style={StyleSheet.absoluteFill}>
      <Animated.View
        style={[
          styles.shimmerBeam,
          {
            backgroundColor: isDark ? 'rgba(7, 193, 96, 0.14)' : 'rgba(7, 193, 96, 0.09)',
          },
          shimmerStyle,
        ]}
      />
    </View>
  );
}

/** Animated WeChat-green progress bar for Stage 2 (images). */
function AnimatedImagesBar({
  done,
  total,
  running,
  isDark,
}: {
  done: number;
  total: number;
  running: boolean;
  isDark: boolean;
}): React.JSX.Element {
  const [trackWidth, setTrackWidth] = useState(0);
  const ratio = useSharedValue(total > 0 ? done / total : 0);
  const sheen = useSharedValue(-1);

  useEffect(() => {
    const target = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
    ratio.value = withTiming(target, {
      duration: 320,
      easing: Easing.out(Easing.cubic),
    });
  }, [done, total, ratio]);

  useEffect(() => {
    if (!running) {
      cancelAnimation(sheen);
      sheen.value = -1;
      return;
    }
    sheen.value = withRepeat(
      withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(sheen);
    };
  }, [running, sheen]);

  const fillStyle = useAnimatedStyle(() => ({
    width: Math.max(ratio.value * trackWidth, running && total > 0 ? 14 : 0),
  }));

  const sheenStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: sheen.value * Math.max(trackWidth, 120) }],
  }));

  return (
    <View
      onLayout={(e) => {
        setTrackWidth(e.nativeEvent.layout.width);
      }}
      style={[
        styles.barTrack,
        {
          backgroundColor: isDark ? 'rgba(7, 193, 96, 0.18)' : 'rgba(7, 193, 96, 0.14)',
        },
      ]}
    >
      <Animated.View style={[styles.barFill, fillStyle]}>
        {running && <Animated.View style={[styles.barSheen, sheenStyle]} />}
      </Animated.View>
    </View>
  );
}

export function WechatUploadStepper({
  workId,
  taskId,
  initialPublication,
  onFinished,
  onRetrySend,
  onDismiss,
}: WechatUploadStepperProps): React.JSX.Element | null {
  useLocale();
  const { client, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors, isDark, hairline } = theme;

  const [publication, setPublication] = useState<Publication | null>(initialPublication ?? null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const finishedNotifiedRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialPublication !== undefined && initialPublication !== null) {
      setPublication(initialPublication);
    }
  }, [initialPublication]);

  const fetchLatest = useCallback(async () => {
    try {
      let next: Publication | null = null;
      if (taskId !== undefined && taskId !== null && taskId !== '') {
        next = await client.publishing.publication(taskId);
      } else {
        const res = await client.publishing.forWork(workId);
        next = res.items[0] ?? res.summary.last ?? null;
      }
      if (next !== null) {
        setPublication(next);
        if (
          isTerminal(next.status) &&
          finishedNotifiedRef.current !== `${next.id}:${next.status}`
        ) {
          finishedNotifiedRef.current = `${next.id}:${next.status}`;
          if (next.status === 'succeeded') {
            hapticSuccess();
          } else if (next.status === 'failed') {
            hapticError();
          }
          onFinished?.(next);
        }
      }
    } catch {
      // Keep last known snapshot during transient polling failures
    }
  }, [client, workId, taskId, onFinished]);

  useEffect(() => {
    void fetchLatest();
  }, [fetchLatest, changeEpoch]);

  const activePolling =
    publication !== null && (publication.status === 'queued' || publication.status === 'running');

  useEffect(() => {
    if (!activePolling) return;
    const timer = setInterval(() => {
      void fetchLatest();
    }, 1200);
    return () => {
      clearInterval(timer);
    };
  }, [activePolling, fetchLatest]);

  const stepStates = useMemo(
    () => (publication !== null ? deriveStepStates(publication) : null),
    [publication],
  );

  if (publication === null || stepStates === null) {
    return null;
  }

  const imageTotal = publication.images.length;
  const imageDone = publication.images.filter(
    (im) => im.status === 'uploaded' || im.status === 'reused' || im.status === 'skipped',
  ).length;
  const firstPendingN = publication.images.find((im) => im.status === 'pending')?.n ?? null;

  const isRunning = publication.status === 'queued' || publication.status === 'running';
  const isPaused = publication.status === 'needs_action';
  const isFailed = publication.status === 'failed';
  const isSucceeded = publication.status === 'succeeded';
  const isCancelled = publication.status === 'cancelled';

  const handleResolve = async (decision: 'retry' | 'skip' | 'accept_quality') => {
    setActionBusy(true);
    setActionError(null);
    hapticLight();
    try {
      const updated = await client.publishing.resolve(publication.id, { decision });
      setPublication(updated);
    } catch (err) {
      hapticError();
      setActionError(formatApiError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancel = async () => {
    setActionBusy(true);
    setActionError(null);
    hapticLight();
    try {
      const updated = await client.publishing.cancel(publication.id);
      setPublication(updated);
    } catch (err) {
      hapticError();
      setActionError(formatApiError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const mediaTail = publication.media_id !== null ? publication.media_id.slice(-4) : null;
  const badBtnFg = isDark ? colors.bg : '#FFFFFF';

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: isSucceeded
            ? 'rgba(7, 193, 96, 0.45)'
            : isFailed
              ? colors.bad
              : isPaused
                ? colors.warn
                : colors.line,
          borderWidth: isSucceeded || isFailed || isPaused ? 1 : hairline,
        },
      ]}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View
            style={[
              styles.wxBadge,
              {
                backgroundColor: isDark ? 'rgba(7, 193, 96, 0.18)' : 'rgba(7, 193, 96, 0.12)',
              },
            ]}
          >
            <SymbolIcon name="paperplane.fill" size={13} color={WECHAT_GREEN} />
          </View>
          <View style={styles.headerTextWrap}>
            <Text style={[styles.headerTitle, { color: colors.ink }]} numberOfLines={1}>
              {publication.action === 'update'
                ? t('mobile.wechatHeaderUpdate')
                : t('mobile.wechatHeaderCreate')}
            </Text>
            <Text style={[styles.headerSub, { color: colors.ink3 }]} numberOfLines={1}>
              {publication.account_name}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          {isRunning && (
            <Pressable
              onPress={() => void handleCancel()}
              disabled={actionBusy}
              hitSlop={8}
              style={({ pressed }) => [
                styles.cancelBtn,
                {
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed || actionBusy ? 0.6 : 1,
                },
              ]}
            >
              <Text style={[styles.cancelBtnText, { color: colors.ink2 }]}>
                {t('common.cancel')}
              </Text>
            </Pressable>
          )}
          {!isRunning && onDismiss !== undefined && (
            <Pressable
              onPress={onDismiss}
              hitSlop={8}
              accessibilityLabel={t('mobile.wechatCollapseA11y')}
              style={({ pressed }) => [styles.dismissBtn, { opacity: pressed ? 0.6 : 1 }]}
            >
              <SymbolIcon name="xmark" size={14} color={colors.ink3} />
            </Pressable>
          )}
        </View>
      </View>

      {/* 4-Stage Stepper */}
      <View style={styles.stepsList}>
        {STEP_ORDER.map((step, index) => {
          const st = stepStates[step];
          const isStepRunning = st === 'running';
          const isStepDone = st === 'done';
          const isStepWaiting = st === 'waiting';
          const isStepFailed = st === 'failed';
          const isStepPaused = st === 'paused';

          const stepTitle =
            step === 'draft' && publication.action === 'update'
              ? t('mobile.wechatStepUpdateDraft')
              : step === 'draft' && isPaused
                ? t('mobile.wechatStatusPaused')
                : t(STEP_TITLE_KEYS[step]);

          const stepStatusText =
            step === 'images' && imageTotal > 0 && !isStepWaiting
              ? `${String(imageDone)}/${String(imageTotal)}`
              : isStepDone
                ? t('mobile.wechatStatusDone')
                : isStepRunning
                  ? t('mobile.wechatStatusRunning')
                  : isStepPaused
                    ? t('mobile.wechatStatusAttention')
                    : isStepFailed
                      ? t('mobile.wechatStatusFailed')
                      : t('mobile.wechatStatusWaiting');

          return (
            <View
              key={step}
              style={[
                styles.stepBox,
                {
                  borderColor: isStepRunning
                    ? 'rgba(7, 193, 96, 0.55)'
                    : isStepDone
                      ? 'rgba(7, 193, 96, 0.28)'
                      : isStepFailed
                        ? colors.bad
                        : isStepPaused
                          ? colors.warn
                          : colors.line,
                  borderWidth: isStepRunning ? 1.2 : hairline,
                  backgroundColor: isStepRunning
                    ? isDark
                      ? 'rgba(7, 193, 96, 0.10)'
                      : 'rgba(7, 193, 96, 0.05)'
                    : colors.bg,
                  opacity: isStepWaiting ? 0.65 : 1,
                },
              ]}
            >
              {isStepRunning && <ActiveShimmerSweep isDark={isDark} />}

              <View style={styles.stepRow}>
                {/* Stage Badge */}
                {isStepDone ? (
                  <CompletedCheckBadge />
                ) : isStepRunning ? (
                  <RotatingArcBadge />
                ) : isStepFailed ? (
                  <View style={[styles.numBadge, { backgroundColor: colors.badSoft }]}>
                    <Text style={[styles.numBadgeText, { color: colors.bad }]}>!</Text>
                  </View>
                ) : isStepPaused ? (
                  <View style={[styles.numBadge, { backgroundColor: colors.warnSoft }]}>
                    <Text style={[styles.numBadgeText, { color: colors.warn }]}>!</Text>
                  </View>
                ) : (
                  <View style={[styles.numBadge, { backgroundColor: colors.sunken }]}>
                    <Text style={[styles.numBadgeText, { color: colors.ink3 }]}>
                      {String(index + 1)}
                    </Text>
                  </View>
                )}

                {/* Stage Title */}
                <Text
                  style={[
                    styles.stepLabel,
                    {
                      color: isStepRunning ? colors.ink : isStepDone ? colors.ink : colors.ink2,
                      fontWeight: isStepRunning ? '600' : '500',
                    },
                  ]}
                >
                  {stepTitle}
                </Text>

                {/* Stage Status */}
                <View style={styles.stepStateWrap}>
                  {isStepRunning && <PulsingDot />}
                  <Text
                    style={[
                      styles.stepStateText,
                      {
                        color:
                          isStepRunning || isStepDone
                            ? WECHAT_GREEN
                            : isStepFailed
                              ? colors.bad
                              : isStepPaused
                                ? colors.warn
                                : colors.ink3,
                      },
                    ]}
                  >
                    {stepStatusText}
                  </Text>
                </View>
              </View>

              {/* Stage 2: Animated Progress Bar + Per-Image Status */}
              {step === 'images' && imageTotal > 0 && !isStepWaiting && (
                <View style={styles.imagesSection}>
                  <AnimatedImagesBar
                    done={imageDone}
                    total={imageTotal}
                    running={isStepRunning}
                    isDark={isDark}
                  />
                  <View style={styles.imagesList}>
                    {publication.images.map((im) => {
                      const uploadingThis =
                        isStepRunning && im.status === 'pending' && im.n === firstPendingN;
                      return (
                        <View key={im.n} style={styles.imageRow}>
                          <Text
                            style={[styles.imageName, { color: colors.ink2 }]}
                            numberOfLines={1}
                          >
                            {im.n}. {im.label}
                          </Text>
                          <Text
                            style={[
                              styles.imageStatus,
                              {
                                color:
                                  im.status === 'uploaded' || im.status === 'reused'
                                    ? WECHAT_GREEN
                                    : im.status === 'failed'
                                      ? colors.bad
                                      : uploadingThis
                                        ? WECHAT_GREEN
                                        : colors.ink3,
                              },
                            ]}
                          >
                            {describeImageStatus(im, uploadingThis)}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>
          );
        })}
      </View>

      {/* Needs Action (Paused) Card */}
      {isPaused && (
        <View
          style={[
            styles.feedbackCard,
            {
              backgroundColor: colors.warnSoft,
              borderColor: colors.warn,
              borderWidth: hairline,
            },
          ]}
        >
          <View style={styles.feedbackHeader}>
            <SymbolIcon name="exclamationmark.triangle.fill" size={14} color={colors.warn} />
            <Text style={[styles.feedbackTitle, { color: colors.warn }]}>
              {publication.needs === 'image_quality'
                ? t('mobile.wechatWarnLowQuality')
                : t('mobile.wechatWarnPartialFailed')}
            </Text>
          </View>
          {publication.error !== null && (
            <Text style={[styles.feedbackDetail, { color: colors.ink2 }]}>
              {formatErrorTitle(publication.error)}
            </Text>
          )}
          <View style={styles.actionRow}>
            {publication.needs === 'image_quality' ? (
              <Pressable
                onPress={() => void handleResolve('accept_quality')}
                disabled={actionBusy}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.primaryActionBtn,
                  { backgroundColor: WECHAT_GREEN, opacity: pressed || actionBusy ? 0.7 : 1 },
                ]}
              >
                {actionBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryActionText}>{t('mobile.wechatUploadAnywayBtn')}</Text>
                )}
              </Pressable>
            ) : (
              <Pressable
                onPress={() => void handleResolve('retry')}
                disabled={actionBusy}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.primaryActionBtn,
                  { backgroundColor: WECHAT_GREEN, opacity: pressed || actionBusy ? 0.7 : 1 },
                ]}
              >
                {actionBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryActionText}>{t('mobile.wechatRetryImagesBtn')}</Text>
                )}
              </Pressable>
            )}
            <Pressable
              onPress={() => void handleResolve('skip')}
              disabled={actionBusy}
              hitSlop={4}
              style={({ pressed }) => [
                styles.secondaryActionBtn,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.line,
                  borderWidth: hairline,
                  opacity: pressed || actionBusy ? 0.7 : 1,
                },
              ]}
            >
              <Text style={[styles.secondaryActionText, { color: colors.ink }]}>
                {t('mobile.wechatSkipContinueBtn')}
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Failed Card */}
      {isFailed && (
        <View
          style={[
            styles.feedbackCard,
            {
              backgroundColor: colors.badSoft,
              borderColor: colors.bad,
              borderWidth: hairline,
            },
          ]}
        >
          <View style={styles.feedbackHeader}>
            <SymbolIcon name="exclamationmark.triangle.fill" size={14} color={colors.bad} />
            <Text style={[styles.feedbackTitle, { color: colors.bad }]}>
              {publication.error !== null
                ? formatErrorTitle(publication.error)
                : t('mobile.wechatFailedTitle')}
            </Text>
          </View>
          {publication.error !== null && (
            <Text style={[styles.feedbackDetail, { color: colors.ink2 }]}>
              {[
                publication.error.wx_errcode !== null
                  ? `errcode ${String(publication.error.wx_errcode)}`
                  : null,
                publication.error.ip !== null
                  ? t('mobile.wechatExitIp', { ip: publication.error.ip })
                  : null,
                publication.error.wx_errmsg,
              ]
                .filter((s): s is string => s !== null && s !== '')
                .join(' · ') || publication.error.code}
            </Text>
          )}
          {onRetrySend !== undefined && (
            <View style={styles.actionRow}>
              <Pressable
                onPress={() => {
                  hapticLight();
                  onRetrySend();
                }}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.primaryActionBtn,
                  { backgroundColor: colors.bad, opacity: pressed ? 0.75 : 1 },
                ]}
              >
                <SymbolIcon name="arrow.clockwise" size={13} color={badBtnFg} />
                <Text style={[styles.primaryActionText, { color: badBtnFg }]}>
                  {t('mobile.wechatResendBtn')}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {/* Cancelled Note */}
      {isCancelled && (
        <View style={[styles.feedbackCard, { backgroundColor: colors.sunken }]}>
          <Text style={[styles.feedbackDetail, { color: colors.ink2 }]}>
            {t('mobile.wechatCancelledNote')}
          </Text>
        </View>
      )}

      {/* Succeeded Banner */}
      {isSucceeded && (
        <View
          style={[
            styles.successFooter,
            {
              backgroundColor: isDark ? 'rgba(7, 193, 96, 0.14)' : 'rgba(7, 193, 96, 0.09)',
            },
          ]}
        >
          <SymbolIcon name="checkmark.circle.fill" size={16} color={WECHAT_GREEN} />
          <Text style={[styles.successText, { color: WECHAT_GREEN }]}>
            {t('mobile.wechatSuccessSent', { account: publication.account_name })}
            {mediaTail !== null ? ` (#${mediaTail})` : ''}
          </Text>
        </View>
      )}

      {actionError !== null && (
        <Text style={[styles.inlineError, { color: colors.bad }]}>{actionError}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderCurve: 'continuous',
    padding: 14,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  wxBadge: {
    width: 30,
    height: 30,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  headerSub: {
    fontSize: 12,
    marginTop: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cancelBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderCurve: 'continuous',
  },
  cancelBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  dismissBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepsList: {
    gap: 8,
  },
  stepBox: {
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 10,
    overflow: 'hidden',
    gap: 8,
  },
  shimmerBeam: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 90,
    transform: [{ skewX: '-18deg' }],
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  numBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  doneBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: WECHAT_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arcWrap: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arcRing: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: 'rgba(7, 193, 96, 0.2)',
    borderTopColor: WECHAT_GREEN,
    borderRightColor: WECHAT_GREEN_LIGHT,
  },
  arcCoreDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: WECHAT_GREEN,
  },
  stepLabel: {
    flex: 1,
    fontSize: 13.5,
  },
  stepStateWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pulsingDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: WECHAT_GREEN,
  },
  stepStateText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  imagesSection: {
    gap: 8,
    paddingLeft: 32,
  },
  barTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  barFill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: WECHAT_GREEN,
    overflow: 'hidden',
  },
  barSheen: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 48,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
  },
  imagesList: {
    gap: 5,
  },
  imageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  imageName: {
    flex: 1,
    fontSize: 12,
  },
  imageStatus: {
    fontSize: 11.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  feedbackCard: {
    borderRadius: 12,
    borderCurve: 'continuous',
    padding: 12,
    gap: 8,
  },
  feedbackHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  feedbackTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  feedbackDetail: {
    fontSize: 12,
    lineHeight: 17,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  secondaryActionBtn: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
    borderCurve: 'continuous',
  },
  secondaryActionText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  successFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  successText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  inlineError: {
    fontSize: 12,
  },
});
