import type { AiModelChoice, AiOutputLanguage, BotTask } from '@qiu-creator/contracts';
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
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
  removalNoticeText,
  type SharedBotSession,
} from '../lib/sharedBot';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useTheme } from '../theme/theme';
import { br } from '../i18n/botReply';
import { previousVisibleIndex, turnHasContent } from '../lib/botThread';
import { BotReplyLine } from './BotReplyLine';
import { useCardColors } from './BotCards';
import { NextChips } from './BotCards';
import { BotReplyCards } from './BotReplyCards';
import { BotToolCards } from './BotToolCards';
import { cardsOf, failureShownOnCard, usesLegacyBlocks, wholeRetryOffered } from '../lib/botCards';
import { missedScheduleIdOf } from '../lib/briefSchedules';
import { BotWaitBubble } from './BotWaitBubble';
import { TypewriterText } from './TypewriterText';
import { Sources } from './ChatMemoryControls';
import { CHAT_METRICS, chatPalette } from '../theme/chatPalette';
import type { CleanupPart } from '../lib/botCleanupStore';
import { CiteContext, ChatMarkdownText } from './ChatMarkdownText';
import { CleanupBubble } from './CleanupBubble';
import { MessageMenu, type MessageMenuEntry } from './MessageMenu';
import { SelectTextSheet } from './SelectTextSheet';
import type { MenuRect } from '../lib/messageMenuLayout';
import { FLOATING_HEADER_HEIGHT, FloatingGlassButton } from './FloatingGlassButton';
import { tabClearance } from './LiquidGlassTabBar';
import { SymbolIcon } from './SymbolIcon';
import type { BotCleanupApi, ViewHandle } from './useBotCleanup';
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
  /** A work was picked on a choices card: the next message goes to it. */
  onPickWork?: (workId: string) => void;
  /** Say something as a new message (a suggested next question). */
  onSend?: (text: string) => void;
  /** Optional override for top content padding (defaults to clearing the floating hero header). */
  contentInsetTop?: number;
  /** The Bot cleaning up messages (recall, delete); without it the menu offers neither. */
  cleanup?: BotCleanupApi;
  /** Optional override for bottom content padding (defaults to clearing the composer + TabBar). */
  contentInsetBottom?: number;
  /** Optional bottom offset for the floating 36x36pt scroll-to-bottom glass button. */
  scrollButtonBottom?: number;
}

const SCROLL_TO_BOTTOM_THRESHOLD = 120;
const TURN_GAP = 12;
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

/** A kept-changes hint goes away on its own after this long. */
const KEPT_NOTICE_MS = 5000;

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
  const removal = feed.removalNotice;
  useEffect(() => {
    if (removal?.kind !== 'kept') return;
    const timer = setTimeout(bot.dismissRemovalNotice, KEPT_NOTICE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [bot, removal]);
  if (connected && !request && !feed.actionError && removal) {
    const kept = removal.kind === 'kept';
    return (
      <View style={[styles.notice, { backgroundColor: kept ? colors.sunken : colors.badSoft }]}>
        <Text
          accessibilityRole={kept ? 'text' : 'alert'}
          accessibilityLiveRegion="polite"
          numberOfLines={3}
          style={[styles.meta, { color: kept ? colors.ink2 : colors.bad, flex: 1 }]}
        >
          {removalNoticeText(removal)}
        </Text>
        <BotAction label={t('common.close')} onPress={bot.dismissRemovalNotice} />
      </View>
    );
  }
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
  timeSeparator,
  bot,
  state,
  online,
  onOpen,
  onRetry,
  onPrompt,
  onPickWork,
  onSend,
  cleanup,
  reducedMotion,
}: Pick<
  SharedBotConversationProps,
  | 'bot'
  | 'state'
  | 'online'
  | 'onOpen'
  | 'onRetry'
  | 'onPrompt'
  | 'onPickWork'
  | 'onSend'
  | 'cleanup'
> & {
  reducedMotion: boolean;
  task: BotTask;
  timeSeparator: string | null;
}) {
  const locale = useLocale();
  const cardColors = useCardColors();
  const [expanded, setExpanded] = useState(false);
  const {
    theme: { colors, isDark },
  } = useTheme();
  const pending = activeTask(task);
  const failedOnCard = failureShownOnCard(task);
  const failed = task.status === 'failed' && !failedOnCard;
  const stopped = task.status === 'cancelled';
  const workId = task.work_id;
  const title = task.work_title || t('mobile.untitledWork');
  const status = t(`bot.${task.status}`);
  const current = pending
    ? task.steps.find((step) => step.status === 'running' || step.status === 'waiting')
    : undefined;
  const confirming = task.status === 'waiting' && !!task.confirmation;
  // Once words are coming nothing else says it is working: the words are the sign.
  const showStatus =
    !confirming &&
    !failedOnCard &&
    (task.status !== 'succeeded' || (!task.reply && !task.results?.length)) &&
    !(pending && task.reply !== '');
  const failedSteps = task.steps.filter((step) => step.status === 'failed');
  const hasDetails = task.created_at !== '' || task.steps.length > 0;
  const inPlace = task.retry?.can_retry === true;
  const missedScheduleId = missedScheduleIdOf(task);
  const canRetry =
    failed && online && !state.sending && !state.unconfirmed && (task.retry?.can_retry ?? true);
  // A service that answers in place retries the same turn; an older one sends the message again.
  const retryNow = (mode: 'retry' | 'continue' = 'retry') => {
    if (!inPlace) {
      onRetry(task);
      return;
    }
    if (task.retry?.target_changed === true) {
      Alert.alert(br('workChangedTitle'), br('workChangedBody'), [
        { text: t('common.cancel') },
        {
          text: br('useLatest'),
          onPress: () => {
            void bot.retry(task, { mode, useLatest: true });
          },
        },
      ]);
      return;
    }
    void bot.retry(task, { mode });
  };
  // What was said stays; the stop notice and the way to go on sit where the reading ends.
  const stoppedBelow = stopped && task.reply !== '';
  const cutShort = stopped && typeof task.cut_at === 'number' && task.reply !== '';
  const muted = { color: colors.ink2 };
  const danger = { color: colors.bad };
  const chat = chatPalette(isDark);
  const userBubbleBg = chat.authorBubble;
  const aiBubbleBg = chat.assistantBubble;
  const timeSeparatorColor = chat.timestamp;
  const replyDeleted = Boolean(task.reply_deleted_at);
  const waitSince = Number.isNaN(Date.parse(task.created_at)) ? null : Date.parse(task.created_at);
  // Nothing to read yet: the Bot's own face waits where the answer will appear.
  const waiting =
    pending && !confirming && task.reply === '' && ['running', 'queued'].includes(task.status);
  // Only a reply that was waited for appears word by word; history is simply there.
  // Cards come after the words: the prototype lets the text finish, then the cards settle in.
  const [typed, setTyped] = useState(false);
  const sawWaiting = useRef(false);
  if (waiting) sawWaiting.current = true;
  const cardsReady = typed || task.reply === '' || !sawWaiting.current;
  // A `[n]` in the words was tapped: the sources card opens and marks that one.
  const [cite, setCite] = useState<{ n: number; tick: number } | null>(null);
  const hasSources = cardsOf(task).some((card) => card.kind === 'sources');
  const onCite = useCallback((n: number) => {
    setCite((prev) => ({ n, tick: (prev?.tick ?? 0) + 1 }));
  }, []);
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

  const textRef = useRef<ViewHandle | null>(null);
  const replyRef = useRef<ViewHandle | null>(null);
  const [menu, setMenu] = useState<{
    part: CleanupPart;
    rect: MenuRect;
    open: boolean;
    /** The message in the list is hidden behind the menu (only while the overlay is up). */
    held: boolean;
  } | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  // What to do once the menu has folded away and the bubble is back (the Bot's cleanup
  // performance films the bubble, so it must not catch it lifted).
  const afterMenu = useRef<(() => void) | null>(null);

  /** What a message offers, for the menu and for VoiceOver's actions. */
  const actionsFor = useCallback(
    (part: CleanupPart) => {
      const content = part === 'text' ? task.text : task.reply;
      const items: Array<{
        key: string;
        label: string;
        icon: MessageMenuEntry['icon'];
        destructive?: boolean;
        run: () => void;
      }> = [];
      if (content.trim() !== '') {
        items.push({
          key: 'copy',
          label: pickLocaleCopy(locale, { zhHant: '複製', zhHans: '复制', en: 'Copy' }),
          icon: 'doc.on.doc',
          run: () => void copyText(content),
        });
        items.push({
          key: 'select',
          label: pickLocaleCopy(locale, {
            zhHant: '選取文字',
            zhHans: '选择文字',
            en: 'Select text',
          }),
          icon: 'text.cursor',
          run: () => {
            setSelecting(content);
          },
        });
      }
      if (part === 'reply' && hasDetails) {
        items.push({
          key: 'details',
          label: expanded
            ? pickLocaleCopy(locale, {
                zhHant: '收起技術細節',
                zhHans: '收起技术细节',
                en: 'Hide technical details',
              })
            : pickLocaleCopy(locale, {
                zhHant: '查看技術細節',
                zhHans: '查看技术细节',
                en: 'View technical details',
              }),
          icon: 'info.circle',
          run: () => {
            setExpanded((value) => !value);
          },
        });
      }
      if (part === 'reply' && canRetry) {
        items.push({
          key: 'retry',
          label: t('bot.retryTitle'),
          icon: 'arrow.clockwise',
          run: () => {
            onRetry(task);
          },
        });
      }
      if (cleanup !== undefined) {
        items.push({
          key: 'cleanup',
          label: t(part === 'text' ? 'mobile.botRecall' : 'mobile.botDeleteReply'),
          icon: part === 'text' ? 'arrow.uturn.backward' : 'trash',
          destructive: true,
          run: () => {
            cleanup.request(task.id, part);
          },
        });
      }
      return items;
    },
    [canRetry, cleanup, copyText, expanded, hasDetails, locale, onRetry, task],
  );

  const openBubbleMenu = useCallback(
    (part: CleanupPart) => {
      const view = part === 'text' ? textRef.current : replyRef.current;
      if (view === null) return;
      hapticLight();
      view.measureInWindow((x, y, w, h) => {
        if (w <= 0 || h <= 0) return;
        if (Platform.OS === 'ios') {
          setMenu({ part, rect: { x, y, w, h }, open: true, held: false });
          return;
        }
        Alert.alert(
          '',
          undefined,
          actionsFor(part).map((item) => ({ text: item.label, onPress: item.run })),
        );
      });
    },
    [actionsFor],
  );

  const closeMenu = useCallback((then?: () => void) => {
    afterMenu.current = then ?? null;
    setMenu((current) => (current === null ? null : { ...current, open: false }));
  }, []);
  const menuHold = useCallback((held: boolean) => {
    setMenu((current) => (current === null ? null : { ...current, held }));
  }, []);
  /** While the menu holds a message, its place in the list stays but the bubble is the menu's. */
  const hiddenWhileMenu = (part: CleanupPart) =>
    menu !== null && menu.part === part && menu.held ? styles.heldByMenu : null;
  const menuClosed = useCallback(() => {
    const part = menu?.part;
    setMenu(null);
    const then = afterMenu.current;
    afterMenu.current = null;
    const view = part === 'text' ? textRef.current : replyRef.current;
    if (then !== null) {
      setTimeout(then, 60);
    } else if (view !== null) {
      // VoiceOver goes back to the message it came from.
      AccessibilityInfo.sendAccessibilityEvent(view, 'focus');
    }
  }, [menu?.part]);

  const a11yActions = (part: CleanupPart) => ({
    accessibilityActions: actionsFor(part).map((item) => ({ name: item.key, label: item.label })),
    onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
      actionsFor(part)
        .find((item) => item.key === event.nativeEvent.actionName)
        ?.run();
    },
  });

  const isProactive = task.origin === 'proactive_reminder' || task.text.trim() === '';

  return (
    <View style={styles.turn}>
      {timeSeparator !== null && timeSeparator !== '' && (
        <Text style={[styles.timeSeparator, { color: timeSeparatorColor }]}>{timeSeparator}</Text>
      )}
      {/* Restrained User Bubble (omitted for proactive Bot-initiated messages) */}
      {!isProactive && (
        <CleanupBubble
          api={cleanup}
          taskId={task.id}
          part="text"
          gap={{ edge: 'bottom', size: TURN_GAP }}
          reducedMotion={reducedMotion}
        >
          {(bubbleRef) => (
            <View style={styles.userGroup}>
              <Pressable
                ref={(view) => {
                  textRef.current = view;
                  bubbleRef(view);
                }}
                collapsable={false}
                accessibilityRole="button"
                {...a11yActions('text')}
                accessibilityLabel={task.text}
                accessibilityHint={pickLocaleCopy(locale, {
                  zhHant: '長按以複製內容',
                  zhHans: '长按以复制内容',
                  en: 'Long press for message actions',
                })}
                delayLongPress={320}
                onLongPress={() => {
                  openBubbleMenu('text');
                }}
                style={({ pressed }) => [
                  styles.author,
                  { backgroundColor: userBubbleBg },
                  pressed && styles.bubblePressed,
                  hiddenWhileMenu('text'),
                ]}
              >
                {/* Not selectable: iOS would show its own Copy bubble over the message menu. */}
                <Text style={[styles.userBody, { color: chat.authorText }]}>{task.text}</Text>
              </Pressable>
            </View>
          )}
        </CleanupBubble>
      )}
      {/* What was added while it worked: part of the same request, so it sits under the message. */}
      {task.joined?.map((more) => (
        <View
          key={more.at + more.text}
          style={[styles.author, styles.joined, { backgroundColor: userBubbleBg }]}
        >
          <Text style={[styles.userBody, { color: chat.authorText }]}>{more.text}</Text>
        </View>
      ))}

      {/* Editorial Assistant Card & Attachments */}
      {/* A deleted reply takes its whole side of the turn with it (cards, sources, work link). */}
      {!replyDeleted && (
        <View style={styles.aiGroup}>
          {hasAiBubble && waiting && (
            <BotWaitBubble {...(waitSince === null ? {} : { since: waitSince })} />
          )}
          {hasAiBubble && !waiting && (
            <CleanupBubble
              api={cleanup}
              taskId={task.id}
              part="reply"
              gap={isProactive ? null : { edge: 'top', size: TURN_GAP }}
              reducedMotion={reducedMotion}
            >
              {(bubbleRef) => (
                <Pressable
                  ref={(view) => {
                    replyRef.current = view;
                    bubbleRef(view);
                  }}
                  collapsable={false}
                  accessibilityRole="button"
                  {...a11yActions('reply')}
                  accessibilityLabel={task.reply || status}
                  accessibilityHint={pickLocaleCopy(locale, {
                    zhHant: '長按以複製內容或查看技術細節',
                    zhHans: '长按以复制内容或查看技术细节',
                    en: 'Long press to copy or view technical details',
                  })}
                  delayLongPress={320}
                  onLongPress={() => {
                    openBubbleMenu('reply');
                  }}
                  style={({ pressed }) => [
                    styles.aiBubble,
                    { backgroundColor: aiBubbleBg },
                    pressed && styles.bubblePressed,
                    hiddenWhileMenu('reply'),
                  ]}
                >
                  {showStatus && !failed && !stopped && (
                    <View style={styles.progress}>
                      {task.status === 'running' || task.status === 'queued' ? (
                        <ActivityIndicator color={colors.ink2} size="small" />
                      ) : (
                        <SymbolIcon name={statusIcon[task.status]} color={colors.ink2} size={16} />
                      )}
                      <Text accessibilityLiveRegion="polite" style={[styles.status, muted]}>
                        {current ? current.label + ' · ' + status : status}
                      </Text>
                    </View>
                  )}
                  {(failed || (stopped && !stoppedBelow)) && (
                    <BotReplyLine
                      kind={failed ? 'failed' : 'stopped'}
                      actionLabel={
                        failed && missedScheduleId !== undefined
                          ? t('botReply.scheduleRunNow')
                          : cutShort
                            ? br('resume')
                            : undefined
                      }
                      actionDisabled={
                        failed
                          ? missedScheduleId !== undefined
                            ? !online || state.sending || Boolean(state.unconfirmed)
                            : !canRetry
                          : !online || state.sending
                      }
                      actionA11y={
                        failed && missedScheduleId !== undefined
                          ? t('botReply.scheduleRunNow')
                          : (failed ? t('bot.retryTitle') : br('askAgain')) + ' · ' + task.text
                      }
                      onAction={() => {
                        if (failed && missedScheduleId !== undefined) {
                          void bot.runSchedule(missedScheduleId);
                        } else if (failed) retryNow();
                        else if (cutShort) retryNow('continue');
                        else if (inPlace) retryNow();
                        else onPrompt(task.text);
                      }}
                    />
                  )}
                  {task.reply !== '' && (
                    <View
                      style={showStatus || failedSteps.length > 0 ? styles.replyGap : undefined}
                    >
                      <CiteContext.Provider value={hasSources && cardsReady ? onCite : null}>
                        <TypewriterText
                          text={task.reply}
                          color={chat.assistantText}
                          size={CHAT_METRICS.bodySize}
                          settled={!sawWaiting.current}
                          onCompleteChange={setTyped}
                        />
                      </CiteContext.Provider>
                    </View>
                  )}
                  {stopped && stoppedBelow && (
                    <BotReplyLine
                      kind="stopped"
                      below
                      actionLabel={cutShort ? br('resume') : undefined}
                      actionDisabled={failed ? !canRetry : !online || state.sending}
                      actionA11y={
                        (failed ? t('bot.retryTitle') : br('askAgain')) + ' · ' + task.text
                      }
                      onAction={() => {
                        if (failed) retryNow();
                        else if (cutShort) retryNow('continue');
                        else if (inPlace) retryNow();
                        else onPrompt(task.text);
                      }}
                    />
                  )}
                  {pending && task.next_run_at && (
                    <Text style={[styles.next, styles.meta, muted]}>
                      {t('bot.next', { time: formatDateTime(new Date(task.next_run_at)) })}
                    </Text>
                  )}
                </Pressable>
              )}
            </CleanupBubble>
          )}
          {!usesLegacyBlocks(task) && cardsReady && (
            <BotReplyCards
              task={task}
              cite={cite}
              wholeRetry={wholeRetryOffered(task)}
              handlers={{
                onOpenWork: onOpen,
                onPick: (id) => {
                  onPickWork?.(id);
                },
                onResolve: (id, approve, scheduleOverride) => {
                  void bot.resolveCard(task, id, approve, scheduleOverride);
                },
                onEditConfirmation: () => {
                  onPrompt(bot.snapshot().draft || task.text);
                },
                onUndo: (change, redo) => {
                  void bot.undo(task, change, redo);
                },
                onRetryChange: (change) => {
                  void bot.retry(task, { changeId: change.id });
                },
                online,
              }}
            />
          )}
          {usesLegacyBlocks(task) && (confirming || !!task.results?.length) && (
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
          <Sources uses={task.memory_used} sent={task.memory_sent} omitted={task.memory_omitted} />
          {task.status === 'succeeded' &&
            cardsReady &&
            onSend !== undefined &&
            (task.next?.length ?? 0) > 0 &&
            bot.snapshot().tasks.at(-1)?.id === task.id && (
              <NextChips items={task.next ?? []} onPick={onSend} />
            )}

          {usesLegacyBlocks(task) &&
            workId &&
            !task.results?.some((work) => work.id === workId) && (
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
              {task.steps.map((step, index) => (
                <Text
                  key={step.label + String(index)}
                  style={[
                    styles.meta,
                    {
                      color:
                        step.status === 'failed'
                          ? cardColors.warn
                          : step.status === 'succeeded'
                            ? cardColors.good
                            : colors.ink2,
                    },
                  ]}
                >
                  {(step.status === 'succeeded' ? '✓ ' : '') +
                    t(`bot.${step.status}`) +
                    ' · ' +
                    step.label +
                    (step.detail ? ' — ' + step.detail : '')}
                </Text>
              ))}
            </View>
          )}
        </View>
      )}
      {menu !== null && (
        <MessageMenu
          open={menu.open}
          bubble={menu.rect}
          side={menu.part === 'text' ? 'right' : 'left'}
          title={pickLocaleCopy(locale, {
            zhHant: '訊息選項',
            zhHans: '消息选项',
            en: 'Message actions',
          })}
          bubbleColor={menu.part === 'text' ? userBubbleBg : aiBubbleBg}
          bubbleStyle={[
            menu.part === 'text' ? styles.author : styles.aiBubble,
            { backgroundColor: menu.part === 'text' ? userBubbleBg : aiBubbleBg },
          ]}
          entries={actionsFor(menu.part).map((item) => ({
            key: item.key,
            label: item.label,
            icon: item.icon,
            destructive: item.destructive,
            onPress: () => {
              closeMenu(item.run);
            },
          }))}
          onDismiss={() => {
            closeMenu();
          }}
          onClosed={menuClosed}
          onHold={menuHold}
        >
          {menu.part === 'text' ? (
            <Text style={[styles.userBody, { color: chat.authorText }]}>{task.text}</Text>
          ) : task.reply !== '' ? (
            <ChatMarkdownText
              text={task.reply}
              color={chat.assistantText}
              size={CHAT_METRICS.bodySize}
            />
          ) : (
            <Text style={[styles.status, failed ? danger : muted]}>{status}</Text>
          )}
        </MessageMenu>
      )}
      <SelectTextSheet
        text={selecting}
        title={pickLocaleCopy(locale, {
          zhHant: '選取文字',
          zhHans: '选择文字',
          en: 'Select text',
        })}
        onClose={() => {
          setSelecting(null);
        }}
      />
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
  onPickWork,
  onSend,
  contentInsetTop,
  contentInsetBottom,
  scrollButtonBottom,
  cleanup,
}: SharedBotConversationProps) {
  useLocale();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const {
    theme: { colors, isDark },
  } = useTheme();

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
    // Fades in and grows from 0.9 (and back) in 200 ms.
    const anim = Animated.timing(scrollButtonAnim, {
      toValue: showScrollDown ? 1 : 0,
      duration: 200,
      easing: Easing.bezier(0.215, 0.61, 0.355, 1),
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
    viewport.scrollToEnd(!reducedMotion);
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
  const pillSurface = chatPalette(isDark).assistantBubble;

  return (
    <View style={styles.container}>
      <FlatList<BotTask>
        ref={viewport.listRef}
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
          const previousIndex = previousVisibleIndex(state.tasks, index);
          const previousTask = previousIndex >= 0 ? state.tasks[previousIndex] : undefined;
          const timeSeparator =
            turnHasContent(item) &&
            shouldShowTimeSeparator(item.created_at, previousTask ? previousTask.created_at : null)
              ? formatTimeSeparatorLabel(item.created_at)
              : null;
          return (
            <TaskReply
              task={item}
              timeSeparator={timeSeparator}
              bot={bot}
              state={state}
              online={online}
              onOpen={onOpen}
              onRetry={onRetry}
              onPrompt={onPrompt}
              onPickWork={onPickWork}
              onSend={onSend}
              cleanup={cleanup}
              reducedMotion={reducedMotion}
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
            bottom: resolvedScrollButtonBottom,
            opacity: scrollButtonAnim,
            transform: [
              {
                scale: scrollButtonAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.9, 1],
                }),
              },
            ],
          },
        ]}
      >
        <FloatingGlassButton
          size={CHAT_METRICS.returnToLatest}
          testID="shared-bot-scroll-to-bottom"
          accessibilityLabel={t('mobile.botReturnLatest')}
          onPress={handleScrollToBottom}
        >
          <SymbolIcon name="arrow.down" size={18} weight="semibold" color={colors.ink} />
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
  turn: { gap: TURN_GAP },
  timeSeparator: {
    alignSelf: 'center',
    textAlign: 'center',
    marginTop: 12,
    marginBottom: 12,
    fontSize: CHAT_METRICS.timestampSize,
    lineHeight: 20,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
  },
  userGroup: {
    alignItems: 'flex-end',
  },
  author: {
    alignSelf: 'flex-end',
    maxWidth: CHAT_METRICS.bubbleMaxWidth,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: CHAT_METRICS.bubbleRadius,
    borderCurve: 'continuous',
  },
  joined: { marginTop: 4 },
  userBody: {
    fontSize: CHAT_METRICS.bodySize,
    lineHeight: CHAT_METRICS.bodyLineHeight,
  },
  aiGroup: {
    alignItems: 'flex-start',
    gap: 8,
  },
  aiBubble: {
    alignSelf: 'flex-start',
    maxWidth: CHAT_METRICS.bubbleMaxWidth,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: CHAT_METRICS.bubbleRadius,
    borderCurve: 'continuous',
  },
  heldByMenu: { opacity: 0 },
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
