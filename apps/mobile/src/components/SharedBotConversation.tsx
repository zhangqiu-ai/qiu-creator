import type { BotTask } from '@qiu-creator/contracts';
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { formatDateTime, t, useLocale } from '../i18n';
import { ApiError, formatApiError } from '../lib/client';
import { activeTask, delivery, type SharedBotSession } from '../lib/sharedBot';
import { useTheme } from '../theme/theme';
import { ChatMarkdownText } from './ChatMarkdownText';
import { SymbolIcon } from './SymbolIcon';
import type { useChatViewport } from './useChatViewport';

type State = ReturnType<SharedBotSession['snapshot']>;

interface Props {
  bot: SharedBotSession;
  state: State;
  viewport: ReturnType<typeof useChatViewport>;
  online: boolean;
  onOpen: (id: string) => void;
  onRetry: (task: BotTask) => void;
  onPrompt: (text: string) => void;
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
  useLocale();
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

function CopyReply({ task }: { task: BotTask }) {
  const [copied, setCopied] = useState(false);
  const {
    theme: { colors },
  } = useTheme();
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, 1600);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  const copy = async () => {
    try {
      if (await Clipboard.setStringAsync(task.reply)) setCopied(true);
      else Alert.alert(t('common.unknownError'));
    } catch {
      Alert.alert(t('common.unknownError'));
    }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(copied ? 'common.copied' : 'bot.copy') + ' · ' + task.text}
      accessibilityLiveRegion="polite"
      onPress={() => void copy()}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
    >
      <SymbolIcon name={copied ? 'checkmark' : 'doc.on.doc'} color={colors.ink2} size={16} />
    </Pressable>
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
  bot,
  state,
  online,
  onOpen,
  onRetry,
}: Pick<Props, 'bot' | 'state' | 'online' | 'onOpen' | 'onRetry'> & { task: BotTask }) {
  const [expanded, setExpanded] = useState(false);
  const {
    theme: { colors },
  } = useTheme();
  const pending = activeTask(task);
  const failed = task.status === 'failed';
  const workId = task.work_id;
  const title = task.work_title || t('mobile.untitledWork');
  const status = t(`bot.${task.status}`);
  const current = pending
    ? task.steps.find((step) => step.status === 'running' || step.status === 'waiting')
    : undefined;
  const showStatus = task.status !== 'succeeded' || !task.reply;
  const muted = { color: colors.ink2 };
  const danger = { color: colors.bad };

  return (
    <View style={styles.turn}>
      <View style={[styles.author, { backgroundColor: colors.fill }]}>
        <Text selectable style={[styles.body, { color: colors.ink }]}>
          {task.text}
        </Text>
      </View>
      <View>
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
            <Text accessibilityLiveRegion="polite" style={[styles.status, failed ? danger : muted]}>
              {current ? current.label + ' · ' + status : status}
            </Text>
            {pending && (
              <BotAction
                label={t('ai.stop')}
                context={task.text}
                destructive
                disabled={!online || state.cancelling !== null}
                onPress={() => void bot.cancel(task)}
              />
            )}
          </View>
        )}
        {task.steps.map(
          (step, index) =>
            step.status === 'failed' && (
              <Text
                key={step.label + String(index)}
                accessibilityRole="alert"
                style={[styles.warning, danger]}
              >
                {step.label + ' · ' + t('bot.failed') + (step.detail ? ' · ' + step.detail : '')}
              </Text>
            ),
        )}
        {task.reply !== '' && <ChatMarkdownText text={task.reply} />}
        {pending && task.next_run_at && (
          <Text style={[styles.next, styles.meta, muted]}>
            {t('bot.next', { time: formatDateTime(new Date(task.next_run_at)) })}
          </Text>
        )}
        {workId && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('bot.openWork') + ' · ' + title}
            onPress={() => {
              onOpen(workId);
            }}
            style={({ pressed }) => [
              styles.work,
              { borderColor: colors.border, backgroundColor: pressed ? colors.fill : undefined },
            ]}
          >
            <SymbolIcon name="doc.text" size={19} color={colors.ink} />
            <View style={styles.workName}>
              <Text style={[styles.workTitle, { color: colors.ink }]}>{title}</Text>
              <Text style={[styles.meta, muted]}>{t('bot.openWork')}</Text>
            </View>
            <SymbolIcon name="chevron.right" size={13} color={colors.ink2} />
          </Pressable>
        )}
        <View style={styles.actions}>
          {failed && (
            <BotAction
              label={t('bot.retryTitle')}
              context={task.text}
              disabled={!online || state.sending || !!state.unconfirmed}
              onPress={() => {
                onRetry(task);
              }}
            />
          )}
          {task.reply !== '' && <CopyReply task={task} />}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[t('common.technicalDetails'), status, task.text].join(' · ')}
            accessibilityState={{ expanded }}
            onPress={() => {
              setExpanded((value) => !value);
            }}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <SymbolIcon
              name={expanded ? 'chevron.up' : 'info.circle'}
              size={17}
              color={colors.ink2}
            />
          </Pressable>
        </View>
        {expanded && (
          <View style={[styles.details, { borderColor: colors.border }]}>
            <Text style={[styles.meta, muted]}>
              {[
                task.engine === 'loopx' ? 'LoopX' : t('bot.local'),
                status,
                formatDateTime(new Date(task.created_at)),
              ].join(' · ')}
            </Text>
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
  bot,
  state,
  viewport,
  online,
  onOpen,
  onRetry,
  onPrompt,
}: Props) {
  useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const prompts = [
    { text: t(state.target ? 'bot.watch' : 'bot.count'), immediate: true },
    { text: t(state.target ? 'bot.polish' : 'bot.create'), immediate: false },
  ];
  const canSend = online && !state.unsupported && !state.sending && !state.unconfirmed;
  return (
    <FlatList<BotTask>
      ref={viewport.listRef}
      {...viewport.listProps}
      data={state.tasks}
      keyExtractor={(item) => item.id}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
      contentContainerStyle={[styles.list, !state.tasks.length && styles.empty]}
      ListHeaderComponent={
        state.hasMore ? (
          <BotAction
            label={state.loadingOlder ? t('common.loading') : t('bot.older')}
            disabled={!online || state.loadingOlder}
            onPress={() => void bot.older()}
          />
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
                        // Counts and publishing checks run on the Mac without a model.
                        viewport.scrollToBottom();
                        void bot.send(delivery(text, state.target, null, 'follow', false));
                      }}
                      style={({ pressed }) => [
                        styles.prompt,
                        {
                          borderColor: colors.border,
                          backgroundColor: pressed ? colors.fill : undefined,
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
      renderItem={({ item }) => (
        <TaskReply
          task={item}
          bot={bot}
          state={state}
          online={online}
          onOpen={onOpen}
          onRetry={onRetry}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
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
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 8,
    gap: 20,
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
    paddingVertical: 9,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderCurve: 'continuous',
  },
  promptText: { fontSize: 15, lineHeight: 22, flexShrink: 1 },
  turn: { gap: 16 },
  author: {
    alignSelf: 'flex-end',
    maxWidth: '82%',
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 20,
    borderCurve: 'continuous',
  },
  body: { fontSize: 16, lineHeight: 23 },
  progress: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  status: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  meta: { fontSize: 13, lineHeight: 19, fontVariant: ['tabular-nums'] },
  warning: { marginBottom: 8, fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] },
  next: { marginTop: 8 },
  work: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    borderCurve: 'continuous',
  },
  workName: { flex: 1, gap: 2 },
  workTitle: { fontSize: 15, fontWeight: '500', lineHeight: 22 },
  details: { paddingLeft: 12, borderLeftWidth: 2, gap: 6 },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.48 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  action: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 1,
  },
  actionText: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
});
