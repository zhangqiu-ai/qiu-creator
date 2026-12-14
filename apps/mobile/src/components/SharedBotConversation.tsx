import type { AiModelChoice, AiOutputLanguage, BotTask } from '@qiu-creator/contracts';
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatDateTime, formatShortDate, formatWhen, t, useLocale, type Locale } from '../i18n';
import { botToolCopy } from '../lib/botToolCopy';
import { ApiError, formatApiError } from '../lib/client';
import { hapticLight, hapticSuccess } from '../lib/haptics';
import {
  activeTask,
  confirmationConflict,
  delivery,
  type SharedBotSession,
} from '../lib/sharedBot';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useTheme } from '../theme/theme';
import { BotToolCards } from './BotToolCards';
import { Sources } from './ChatMemoryControls';
import { ChatMarkdownText } from './ChatMarkdownText';
import { FLOATING_HEADER_HEIGHT, FloatingGlassButton } from './FloatingGlassButton';
import { tabClearance } from './LiquidGlassTabBar';
import { SymbolIcon } from './SymbolIcon';
import type { useChatViewport } from './useChatViewport';

type State = ReturnType<SharedBotSession['snapshot']>;

export interface SharedBotConversationProps {
  memory: import('../lib/homeChat').ChatMemory;
  bot: SharedBotSession;
  model: AiModelChoice | null;
  outputLanguage: AiOutputLanguage;
  state: State;
  viewport: ReturnType<typeof useChatViewport>;
  online: boolean;
  onOpen: (id: string) => void;
  onRetry: (task: BotTask) => void;
  onPrompt: (text: string) => void;
  /** Optional override for top content padding (defaults to clearing the floating hero header). */
  contentInsetTop?: number;
  /** Optional override for bottom content padding (defaults to clearing the composer + TabBar). */
  contentInsetBottom?: number;
  /** Optional bottom offset for the floating 36x36pt scroll-to-bottom glass button. */
  scrollButtonBottom?: number;
}

const USER_BUBBLE_DARK_BG = '#1E56A0';
const USER_BUBBLE_LIGHT_BG = '#242429';
const USER_BUBBLE_TEXT = '#FFFFFF';
const AI_BUBBLE_LIGHT_BG = '#FFFFFF';
const AI_BUBBLE_DARK_BG = '#17171A';
const AI_BUBBLE_LIGHT_BORDER = 'rgba(36, 36, 41, 0.08)';
const AI_BUBBLE_DARK_BORDER = 'rgba(255, 255, 255, 0.07)';
const TIME_SEPARATOR_LIGHT_COLOR = 'rgba(36, 36, 41, 0.44)';
const TIME_SEPARATOR_DARK_COLOR = 'rgba(255, 255, 255, 0.42)';
const SEEN_META_COLOR = '#8E8E93';
const SCROLL_TO_BOTTOM_THRESHOLD = 120;
const SCROLL_BUTTON_SIZE = 36;
export const TIME_SEPARATOR_GAP_MS = 15 * 60 * 1000;

function pickLocaleCopy(
  locale: Locale,
  copy: { zhHant: string; zhHans: string; en: string },
): string {
  if (locale === 'en') return copy.en;
  if (locale === 'zh-Hans') return copy.zhHans;
  return copy.zhHant;
}

function formatSentTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Show an understated centered timestamp separator before a conversation turn when it is
 * the first message, crosses a calendar day boundary, or follows a >15 minute pause.
 */
export function shouldShowTimeSeparator(currentIso: string, previousIso: string | null): boolean {
  const current = new Date(currentIso);
  if (Number.isNaN(current.getTime())) return false;
  if (previousIso === null) return true;
  const previous = new Date(previousIso);
  if (Number.isNaN(previous.getTime())) return true;
  if (!isSameCalendarDay(current, previous)) return true;
  return Math.abs(current.getTime() - previous.getTime()) > TIME_SEPARATOR_GAP_MS;
}

/**
 * Hermes-safe centered timestamp formatter: `HH:mm` for today, `<Yesterday> HH:mm` for
 * yesterday (via `@qiu-creator/i18n`'s `formatWhen`), and `<shortDate> HH:mm` for older dates.
 */
export function formatTimeSeparatorLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = formatSentTime(iso);
  if (isSameCalendarDay(date, now)) {
    return time;
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (isSameCalendarDay(date, yesterday)) {
    const dayLabel = formatWhen(iso, now);
    return dayLabel ? `${dayLabel} ${time}` : `${formatShortDate(date)} ${time}`;
  }
  const shortDate = formatShortDate(date);
  return shortDate ? `${shortDate} ${time}` : time;
}

function latestUserMetaLabel(task: BotTask, locale: Locale): string {
  const seen = task.status === 'succeeded' || task.reply !== '';
  const statusWord = seen
    ? pickLocaleCopy(locale, { zhHant: '已讀', zhHans: '已读', en: 'Seen' })
    : pickLocaleCopy(locale, { zhHant: '已傳送', zhHans: '已发送', en: 'Sent' });
  const stamp = formatSentTime(task.created_at);
  return stamp ? `${statusWord} · ${stamp}` : statusWord;
}

export function BotAction({
  label,
  onPress,
  disabled = false,
  context,
  destructive = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  context?: string;
  destructive?: boolean;
}) {
  const {
    theme: { colors },
  } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={context ? label + ' · ' + context : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, { opacity: disabled ? 0.48 : pressed ? 0.7 : 1 }]}
    >
      <Text style={[styles.actionText, { color: destructive ? colors.bad : colors.ink }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function BotNotices({
  feed,
  bot,
  connected,
  reconnect,
  onConnect,
}: {
  feed: State;
  bot: SharedBotSession;
  connected: boolean;
  reconnect: () => void;
  onConnect: () => void;
}) {
  const locale = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const request = feed.unconfirmed;
  const notice = !connected
    ? t('mobile.connStatusOffline')
    : request
      ? [
          t('bot.uncertain'),
          request.target ? request.target.title || t('mobile.untitledWork') : t('bot.none'),
          request.input.text,
        ].join(' · ')
      : feed.actionError === confirmationConflict
        ? botToolCopy[locale].changed
        : feed.actionError
          ? feed.actionError instanceof ApiError && feed.actionError.status === 409
            ? t('bot.changed')
            : formatApiError(feed.actionError)
          : feed.syncError
            ? formatApiError(feed.syncError)
            : null;
  if (!notice) return null;
  return (
    <View style={[styles.notice, { backgroundColor: colors.badSoft }]}>
      <Text
        accessibilityRole="alert"
        numberOfLines={3}
        style={[styles.meta, { color: colors.bad, flex: 1 }]}
      >
        {notice}
      </Text>
      {!connected ? (
        <>
          <BotAction label={t('common.retry')} onPress={reconnect} />
          <BotAction label={t('mobile.settingsMacRowTitle')} onPress={onConnect} />
        </>
      ) : request ? (
        <>
          <BotAction
            label={t('bot.resend')}
            onPress={() => void bot.send(request)}
            disabled={feed.sending || feed.unsupported}
          />
          <BotAction
            label={t('common.close')}
            onPress={bot.dismissDelivery}
            disabled={feed.sending}
          />
        </>
      ) : feed.actionError ? (
        <BotAction label={t('common.close')} onPress={bot.clearError} />
      ) : (
        <BotAction label={t('common.retry')} onPress={() => void bot.refresh()} />
      )}
    </View>
  );
}

const statusIcon = {
  waiting: 'clock',
  failed: 'exclamationmark.triangle',
  cancelled: 'stop.circle',
  succeeded: 'checkmark.circle',
} as const;

function TaskReply({
  task,
  isLatest,
  timeSeparator,
  bot,
  state,
  online,
  onOpen,
  onRetry,
  onPrompt,
}: Pick<
  SharedBotConversationProps,
  'bot' | 'state' | 'online' | 'onOpen' | 'onRetry' | 'onPrompt'
> & {
  task: BotTask;
  isLatest: boolean;
  timeSeparator: string | null;
}) {
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const {
    theme: { colors, isDark },
  } = useTheme();
  const pending = activeTask(task);
  const failed = task.status === 'failed';
  const workId = task.work_id;
  const title = task.work_title || t('mobile.untitledWork');
  const status = t(`bot.${task.status}`);
  const current = pending
    ? task.steps.find((step) => step.status === 'running' || step.status === 'waiting')
    : undefined;
  const confirming = task.status === 'waiting' && !!task.confirmation;
  const showStatus =
    !confirming && (task.status !== 'succeeded' || (!task.reply && !task.results?.length));
  const failedSteps = task.steps.filter((step) => step.status === 'failed');
  const hasDetails = task.created_at !== '' || task.steps.length > 0;
  const canRetry = failed && online && !state.sending && !state.unconfirmed;
  const muted = { color: colors.ink2 };
  const danger = { color: colors.bad };
  const userBubbleBg = isDark ? USER_BUBBLE_DARK_BG : USER_BUBBLE_LIGHT_BG;
  const aiBubbleBg = isDark ? AI_BUBBLE_DARK_BG : AI_BUBBLE_LIGHT_BG;
  const aiBubbleBorder = isDark ? AI_BUBBLE_DARK_BORDER : AI_BUBBLE_LIGHT_BORDER;
  const timeSeparatorColor = isDark ? TIME_SEPARATOR_DARK_COLOR : TIME_SEPARATOR_LIGHT_COLOR;
  const hasAiBubble =
    showStatus ||
    failedSteps.length > 0 ||
    task.reply !== '' ||
    Boolean(pending && task.next_run_at);

  const copyText = useCallback(async (content: string) => {
    try {
      if (await Clipboard.setStringAsync(content)) {
        hapticSuccess();
      } else {
        Alert.alert(t('common.unknownError'));
      }
    } catch {
      Alert.alert(t('common.unknownError'));
    }
  }, []);

  const openBubbleMenu = useCallback(
    (contentToCopy: string, allowDetails: boolean, allowRetry: boolean) => {
      hapticLight();

      const copyLabel = pickLocaleCopy(locale, {
        zhHant: '複製內容',
        zhHans: '复制内容',
        en: 'Copy',
      });
      const detailsLabel = expanded
        ? pickLocaleCopy(locale, {
            zhHant: '收起技術細節',
            zhHans: '收起技术细节',
            en: 'Hide technical details',
          })
        : pickLocaleCopy(locale, {
            zhHant: '查看技術細節',
            zhHans: '查看技术细节',
            en: 'View technical details',
          });
      const retryLabel = t('bot.retryTitle');
      const cancelLabel = t('common.cancel');

      type SheetAction = 'copy' | 'details' | 'retry' | 'cancel';
      const entries: Array<{ label: string; action: SheetAction }> = [];
      if (contentToCopy.trim() !== '') {
        entries.push({ label: copyLabel, action: 'copy' });
      }
      if (allowDetails && hasDetails) {
        entries.push({ label: detailsLabel, action: 'details' });
      }
      if (allowRetry && canRetry) {
        entries.push({ label: retryLabel, action: 'retry' });
      }
      entries.push({ label: cancelLabel, action: 'cancel' });

      const runAction = (action: SheetAction | undefined) => {
        if (action === 'copy') void copyText(contentToCopy);
        else if (action === 'details') setExpanded((value) => !value);
        else if (action === 'retry') onRetry(task);
      };

      if (Platform.OS === 'ios') {
        ActionSheetIOS.showActionSheetWithOptions(
          {
            options: entries.map((entry) => entry.label),
            cancelButtonIndex: entries.length - 1,
          },
          (index) => {
            runAction(entries[index]?.action);
          },
        );
        return;
      }

      Alert.alert(
        '',
        undefined,
        entries.map((entry) => ({
          text: entry.label,
          style: entry.action === 'cancel' ? 'cancel' : 'default',
          onPress: () => {
            runAction(entry.action);
          },
        })),
      );
    },
    [canRetry, copyText, expanded, hasDetails, locale, onRetry, task],
  );

  const isProactive = task.origin === 'proactive_reminder' || task.text.trim() === '';

  return (
    <View style={styles.turn}>
      {timeSeparator !== null && timeSeparator !== '' && (
        <Text style={[styles.timeSeparator, { color: timeSeparatorColor }]}>{timeSeparator}</Text>
      )}
      {/* Restrained User Bubble (omitted for proactive Bot-initiated messages) */}
      {!isProactive && (
        <View style={styles.userGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={task.text}
            accessibilityHint={pickLocaleCopy(locale, {
              zhHant: '長按以複製內容',
              zhHans: '长按以复制内容',
              en: 'Long press for message actions',
            })}
            delayLongPress={320}
            onLongPress={() => {
              openBubbleMenu(task.text, false, false);
            }}
            style={({ pressed }) => [
              styles.author,
              { backgroundColor: userBubbleBg },
              pressed && styles.bubblePressed,
            ]}
          >
            <Text selectable style={styles.userBody}>
              {task.text}
            </Text>
          </Pressable>
          {isLatest && (
            <Text style={styles.seenMeta} accessibilityLiveRegion="polite">
              {latestUserMetaLabel(task, locale)}
            </Text>
          )}
        </View>
      )}

      {/* Editorial Assistant Card & Attachments */}
      <View style={styles.aiGroup}>
        {hasAiBubble && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={task.reply || status}
            accessibilityHint={pickLocaleCopy(locale, {
              zhHant: '長按以複製內容或查看技術細節',
              zhHans: '长按以复制内容或查看技术细节',
              en: 'Long press to copy or view technical details',
            })}
            delayLongPress={320}
            onLongPress={() => {
              openBubbleMenu(task.reply, true, failed);
            }}
            style={({ pressed }) => [
              styles.aiBubble,
              {
                backgroundColor: aiBubbleBg,
                borderColor: aiBubbleBorder,
              },
              pressed && styles.bubblePressed,
            ]}
          >
            {showStatus && (
              <View style={styles.progress}>
                {task.status === 'running' || task.status === 'queued' ? (
                  <ActivityIndicator color={colors.ink2} size="small" />
                ) : (
                  <SymbolIcon
                    name={statusIcon[task.status]}
                    color={failed ? colors.bad : colors.ink2}
                    size={16}
                  />
                )}
                <Text
                  accessibilityLiveRegion="polite"
                  style={[styles.status, failed ? danger : muted]}
                >
                  {current ? current.label + ' · ' + status : status}
                </Text>
                {pending && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('ai.stop') + ' · ' + task.text}
                    accessibilityState={{ disabled: !online || state.cancelling !== null }}
                    disabled={!online || state.cancelling !== null}
                    onPress={() => void bot.cancel(task)}
                    style={({ pressed }) => [
                      styles.stopPill,
                      {
                        backgroundColor: colors.badSoft,
                        opacity: !online || state.cancelling !== null ? 0.45 : pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.stopPillText, { color: colors.bad }]}>{t('ai.stop')}</Text>
                  </Pressable>
                )}
              </View>
            )}
            {failedSteps.map((step, index) => (
              <Text
                key={step.label + String(index)}
                accessibilityRole="alert"
                style={[styles.warning, danger]}
              >
                {step.label + ' · ' + t('bot.failed') + (step.detail ? ' · ' + step.detail : '')}
              </Text>
            ))}
            {task.reply !== '' && (
              <View style={showStatus || failedSteps.length > 0 ? styles.replyGap : undefined}>
                <ChatMarkdownText text={task.reply} color={colors.ink} />
              </View>
            )}
            {pending && task.next_run_at && (
              <Text style={[styles.next, styles.meta, muted]}>
                {t('bot.next', { time: formatDateTime(new Date(task.next_run_at)) })}
              </Text>
            )}
          </Pressable>
        )}
        {(confirming || !!task.results?.length) && (
          <BotToolCards
            task={task}
            online={online}
            resolving={state.resolving}
            onResolve={(approve) => void bot.resolve(task, approve)}
            onChange={() => {
              onPrompt(bot.snapshot().draft || task.text);
            }}
            onOpen={onOpen}
          />
        )}
        <Sources uses={task.memory_used} />

        {failed && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('bot.retryTitle') + ' · ' + task.text}
            accessibilityState={{ disabled: !canRetry }}
            disabled={!canRetry}
            onPress={() => {
              onRetry(task);
            }}
            style={({ pressed }) => [
              styles.retryPill,
              {
                backgroundColor: aiBubbleBg,
                borderColor: colors.border,
                opacity: !canRetry ? 0.48 : pressed ? 0.72 : 1,
              },
            ]}
          >
            <SymbolIcon name="arrow.clockwise" size={14} color={colors.ink} />
            <Text style={[styles.retryPillText, { color: colors.ink }]}>{t('bot.retryTitle')}</Text>
          </Pressable>
        )}

        {workId && !task.results?.some((work) => work.id === workId) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('bot.openWork') + ' · ' + title}
            onPress={() => {
              onOpen(workId);
            }}
            style={({ pressed }) => [
              styles.work,
              {
                borderColor: colors.border,
                backgroundColor: aiBubbleBg,
                opacity: pressed ? 0.76 : 1,
              },
            ]}
          >
            <SymbolIcon name="doc.text" size={19} color={colors.ink} />
            <View style={styles.workName}>
              <Text numberOfLines={1} style={[styles.workTitle, { color: colors.ink }]}>
                {title}
              </Text>
              <Text style={[styles.meta, muted]}>{t('bot.openWork')}</Text>
            </View>
            <SymbolIcon name="chevron.right" size={13} color={colors.ink2} />
          </Pressable>
        )}

        {expanded && (
          <View
            style={[
              styles.details,
              {
                backgroundColor: aiBubbleBg,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.detailsHeader}>
              <Text style={[styles.meta, muted, styles.detailsSummary]}>
                {[
                  task.engine === 'loopx' ? 'LoopX' : t('bot.local'),
                  status,
                  formatDateTime(new Date(task.created_at)),
                ].join(' · ')}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('common.close')}
                hitSlop={8}
                onPress={() => {
                  setExpanded(false);
                }}
                style={({ pressed }) => [styles.detailsClose, pressed && styles.pressed]}
              >
                <SymbolIcon name="xmark" size={12} color={colors.ink2} />
              </Pressable>
            </View>
            {task.steps.map(
              (step, index) =>
                step.status !== 'failed' && (
                  <Text key={step.label + String(index)} style={[styles.meta, muted]}>
                    {t(`bot.${step.status}`) +
                      ' · ' +
                      step.label +
                      (step.detail ? ' — ' + step.detail : '')}
                  </Text>
                ),
            )}
          </View>
        )}
      </View>
    </View>
  );
}

export function SharedBotConversation({
  memory,
  bot,
  model,
  outputLanguage,
  state,
  viewport,
  online,
  onOpen,
  onRetry,
  onPrompt,
  contentInsetTop,
  contentInsetBottom,
  scrollButtonBottom,
}: SharedBotConversationProps) {
  useLocale();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const {
    theme: { colors, isDark },
  } = useTheme();

  const flatListRef = useRef<FlatList<BotTask> | null>(null);
  const attachListRef = useCallback(
    (node: FlatList<BotTask> | null) => {
      flatListRef.current = node;
      viewport.listRef(node);
    },
    [viewport],
  );

  const [showScrollDown, setShowScrollDown] = useState(false);
  const scrollButtonAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (state.tasks.length === 0) {
      setShowScrollDown(false);
    }
  }, [state.tasks.length]);

  useEffect(() => {
    if (reducedMotion) {
      scrollButtonAnim.setValue(showScrollDown ? 1 : 0);
      return;
    }
    const anim = Animated.spring(scrollButtonAnim, {
      toValue: showScrollDown ? 1 : 0,
      stiffness: 360,
      damping: 28,
      mass: 0.72,
      useNativeDriver: true,
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [reducedMotion, scrollButtonAnim, showScrollDown]);

  const updateScrollButton = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (state.tasks.length === 0) {
        setShowScrollDown(false);
        return;
      }
      const { contentSize, layoutMeasurement, contentOffset } = event.nativeEvent;
      const distance = contentSize.height - layoutMeasurement.height - contentOffset.y;
      setShowScrollDown(distance > SCROLL_TO_BOTTOM_THRESHOLD);
    },
    [state.tasks.length],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      viewport.listProps.onScroll(event);
      updateScrollButton(event);
    },
    [updateScrollButton, viewport.listProps],
  );

  const handleScrollEndDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      viewport.listProps.onScrollEndDrag(event);
      updateScrollButton(event);
    },
    [updateScrollButton, viewport.listProps],
  );

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      viewport.listProps.onMomentumScrollEnd(event);
      updateScrollButton(event);
    },
    [updateScrollButton, viewport.listProps],
  );

  const handleScrollToBottom = useCallback(() => {
    hapticLight();
    setShowScrollDown(false);
    delete bot.reading.offset;
    viewport.reset();
    if (flatListRef.current) {
      flatListRef.current.scrollToEnd({ animated: !reducedMotion });
    } else {
      viewport.scrollToBottom();
    }
  }, [bot, reducedMotion, viewport]);

  const prompts = [
    { text: t(state.target ? 'bot.watch' : 'bot.count'), immediate: true },
    { text: t(state.target ? 'bot.polish' : 'bot.create'), immediate: false },
  ];
  const canSend = online && !state.unsupported && !state.sending && !state.unconfirmed;
  const resolvedTopPadding = contentInsetTop ?? FLOATING_HEADER_HEIGHT + 16;
  const resolvedBottomPadding =
    contentInsetBottom ??
    (viewport.keyboardVisible ? 76 : Math.max(tabClearance(insets.bottom) + 74, 148));
  const resolvedScrollButtonBottom = scrollButtonBottom ?? 8;
  const pillSurface = isDark ? AI_BUBBLE_DARK_BG : AI_BUBBLE_LIGHT_BG;

  return (
    <View style={styles.container}>
      <FlatList<BotTask>
        ref={attachListRef}
        {...viewport.listProps}
        onScroll={handleScroll}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        data={state.tasks}
        keyExtractor={(item) => item.id}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
        style={styles.flatList}
        contentContainerStyle={[
          styles.list,
          {
            paddingTop: resolvedTopPadding,
            paddingBottom: resolvedBottomPadding,
          },
          !state.tasks.length && styles.empty,
        ]}
        ListHeaderComponent={
          state.hasMore ? (
            <View style={styles.olderWrap}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={state.loadingOlder ? t('common.loading') : t('bot.older')}
                accessibilityState={{ disabled: !online || state.loadingOlder }}
                disabled={!online || state.loadingOlder}
                onPress={() => void bot.older()}
                style={({ pressed }) => [
                  styles.olderPill,
                  {
                    backgroundColor: pillSurface,
                    borderColor: colors.border,
                    opacity: !online || state.loadingOlder ? 0.48 : pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={[styles.olderText, { color: colors.ink }]}>
                  {state.loadingOlder ? t('common.loading') : t('bot.older')}
                </Text>
              </Pressable>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          state.engine === null ? (
            state.syncError || state.unsupported || !online ? undefined : (
              <ActivityIndicator color={colors.ink2} accessibilityLabel={t('common.loading')} />
            )
          ) : (
            <View style={styles.welcome}>
              <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
                {t('mobile.sharedWelcome')}
              </Text>
              {!state.draft && (
                <View style={styles.prompts}>
                  {prompts.map(({ text, immediate }) => {
                    const disabled = immediate && !canSend;
                    return (
                      <Pressable
                        key={text}
                        accessibilityRole="button"
                        accessibilityLabel={text}
                        accessibilityHint={t(immediate ? 'bot.send' : 'common.edit')}
                        accessibilityState={{ disabled }}
                        disabled={disabled}
                        onPress={() => {
                          if (!immediate) {
                            onPrompt(text);
                            return;
                          }
                          viewport.scrollToBottom();
                          void bot.send(
                            delivery(text, state.target, model, outputLanguage, false, memory),
                          );
                        }}
                        style={({ pressed }) => [
                          styles.prompt,
                          {
                            borderColor: colors.border,
                            backgroundColor: pressed ? colors.fill : pillSurface,
                          },
                          disabled && styles.disabled,
                        ]}
                      >
                        <Text style={[styles.promptText, { color: colors.ink }]}>{text}</Text>
                        <SymbolIcon
                          name={immediate ? 'arrow.up.circle' : 'square.and.pencil'}
                          size={18}
                          color={colors.ink2}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          )
        }
        renderItem={({ item, index }) => {
          const previousTask = index > 0 ? state.tasks[index - 1] : undefined;
          const timeSeparator = shouldShowTimeSeparator(
            item.created_at,
            previousTask ? previousTask.created_at : null,
          )
            ? formatTimeSeparatorLabel(item.created_at)
            : null;
          return (
            <TaskReply
              task={item}
              isLatest={index === state.tasks.length - 1}
              timeSeparator={timeSeparator}
              bot={bot}
              state={state}
              online={online}
              onOpen={onOpen}
              onRetry={onRetry}
              onPrompt={onPrompt}
            />
          );
        }}
      />

      {/* Float the scroll-to-bottom button above the composer over the fading content stream. */}
      <Animated.View
        pointerEvents={showScrollDown ? 'box-none' : 'none'}
        accessibilityElementsHidden={!showScrollDown}
        importantForAccessibility={showScrollDown ? 'auto' : 'no-hide-descendants'}
        style={[
          styles.scrollDownWrap,
          {
            display: showScrollDown ? 'flex' : 'none',
            bottom: resolvedScrollButtonBottom,
            opacity: scrollButtonAnim,
            transform: [
              {
                scale: scrollButtonAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.84, 1],
                }),
              },
              {
                translateY: scrollButtonAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [8, 0],
                }),
              },
            ],
          },
        ]}
      >
        <FloatingGlassButton
          size={SCROLL_BUTTON_SIZE}
          testID="shared-bot-scroll-to-bottom"
          accessibilityLabel={t('mobile.botReturnLatest')}
          onPress={handleScrollToBottom}
        >
          <SymbolIcon name="arrow.down" size={16} weight="semibold" color={colors.ink} />
        </FloatingGlassButton>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
  },
  flatList: {
    flex: 1,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    borderCurve: 'continuous',
    marginHorizontal: 16,
  },
  list: {
    paddingHorizontal: 16,
    gap: 18,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  empty: { flexGrow: 1, justifyContent: 'center' },
  welcome: { alignItems: 'center', gap: 22 },
  heading: { fontSize: 22, fontWeight: '600', textAlign: 'center' },
  prompts: { alignItems: 'center', gap: 10, maxWidth: 420, width: '100%' },
  prompt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    maxWidth: '100%',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderCurve: 'continuous',
  },
  promptText: { fontSize: 16, lineHeight: 24, flexShrink: 1 },
  olderWrap: {
    alignItems: 'center',
    marginBottom: 4,
  },
  olderPill: {
    minHeight: 38,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  olderText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  turn: { gap: 12 },
  timeSeparator: {
    alignSelf: 'center',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 4,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  userGroup: {
    alignItems: 'flex-end',
  },
  author: {
    alignSelf: 'flex-end',
    maxWidth: '82%',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    borderCurve: 'continuous',
  },
  userBody: {
    fontSize: 16,
    lineHeight: 24,
    color: USER_BUBBLE_TEXT,
  },
  seenMeta: {
    marginTop: 4,
    paddingRight: 4,
    fontSize: 11,
    lineHeight: 14,
    color: SEEN_META_COLOR,
    fontVariant: ['tabular-nums'],
  },
  aiGroup: {
    alignItems: 'flex-start',
    gap: 8,
  },
  aiBubble: {
    alignSelf: 'flex-start',
    maxWidth: '86%',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  bubblePressed: {
    opacity: 0.86,
  },
  replyGap: {
    marginTop: 8,
  },
  progress: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  status: {
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '500',
  },
  stopPill: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 20,
    borderCurve: 'continuous',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stopPillText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  meta: { fontSize: 13, lineHeight: 19, fontVariant: ['tabular-nums'] },
  warning: { marginTop: 4, fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] },
  next: { marginTop: 8 },
  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  retryPillText: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  work: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    maxWidth: '86%',
    paddingVertical: 11,
    paddingHorizontal: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    borderCurve: 'continuous',
  },
  workName: { flex: 1, gap: 2 },
  workTitle: { fontSize: 15, fontWeight: '500', lineHeight: 22 },
  details: {
    maxWidth: '86%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  detailsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  detailsSummary: {
    flex: 1,
  },
  detailsClose: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.48 },
  action: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 1,
  },
  actionText: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  scrollDownWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 12,
  },
});
