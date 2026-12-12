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
import { activeTask, type SharedBotSession } from '../lib/sharedBot';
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
      <Text style={[styles.actionText, { color: destructive ? colors.bad : colors.accent }]}>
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
    <BotAction
      label={t(copied ? 'common.copied' : 'bot.copy')}
      context={task.text}
      onPress={() => void copy()}
    />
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
    theme: { colors, v2 },
  } = useTheme();
  const prompts = state.target
    ? [t('bot.polish'), t('bot.watch')]
    : [t('bot.count'), t('bot.create')];
  const engine = (value: BotTask['engine']) => (value === 'loopx' ? 'LoopX' : t('bot.local'));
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
            <ActivityIndicator color={v2.accentAi} />
          )
        ) : (
          <View style={styles.welcome}>
            <SymbolIcon name="sparkles" color={v2.accentAi} size={28} />
            <Text style={[styles.heading, { color: colors.ink }]}>
              {t('mobile.botWelcomeUnboundTitle')}
            </Text>
            <Text style={[styles.meta, { color: colors.ink2 }]}>
              {'Mac · ' + engine(state.engine)}
            </Text>
            {!state.draft &&
              prompts.map((text) => (
                <View key={text} style={[styles.prompt, { backgroundColor: colors.surface }]}>
                  <BotAction
                    label={text}
                    onPress={() => {
                      onPrompt(text);
                    }}
                  />
                </View>
              ))}
          </View>
        )
      }
      renderItem={({ item }) => {
        const workId = item.work_id;
        const title = item.work_title || t('mobile.untitledWork');
        const pending = activeTask(item);
        return (
          <View style={styles.turn}>
            <View style={[styles.author, { backgroundColor: v2.actionPrimary }]}>
              <Text selectable style={[styles.body, { color: v2.onActionPrimary }]}>
                {item.text}
              </Text>
            </View>
            <View style={[styles.reply, { backgroundColor: colors.surface }]}>
              <Text
                accessibilityLiveRegion="polite"
                style={[
                  styles.status,
                  { color: item.status === 'failed' ? colors.bad : v2.accentAi },
                ]}
              >
                {engine(item.engine) +
                  ' · ' +
                  t(`bot.${item.status}`) +
                  ' · ' +
                  formatDateTime(new Date(item.created_at))}
              </Text>
              {item.steps.map((step, index) => (
                <Text
                  key={step.label + String(index)}
                  style={[
                    styles.meta,
                    { color: step.status === 'failed' ? colors.bad : colors.ink2 },
                  ]}
                >
                  {t(`bot.${step.status}`) +
                    ' · ' +
                    step.label +
                    (step.detail ? ' — ' + step.detail : '')}
                </Text>
              ))}
              {item.reply !== '' && <ChatMarkdownText text={item.reply} />}
              {pending && item.next_run_at && (
                <Text style={[styles.meta, { color: colors.ink2 }]}>
                  {t('bot.next', { time: formatDateTime(new Date(item.next_run_at)) })}
                </Text>
              )}
              {workId && (
                <BotAction
                  label={t('bot.openWork') + ' · ' + title}
                  onPress={() => {
                    onOpen(workId);
                  }}
                />
              )}
              <View style={styles.actions}>
                {pending && (
                  <BotAction
                    label={t('ai.stop')}
                    context={item.text}
                    destructive
                    disabled={!online || state.cancelling !== null}
                    onPress={() => void bot.cancel(item)}
                  />
                )}
                {item.status === 'failed' && (
                  <BotAction
                    label={t('bot.retryTitle')}
                    context={item.text}
                    disabled={!online || state.sending || !!state.unconfirmed}
                    onPress={() => {
                      onRetry(item);
                    }}
                  />
                )}
                {item.reply !== '' && <CopyReply task={item} />}
              </View>
            </View>
          </View>
        );
      }}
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
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 16,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  empty: { flexGrow: 1, justifyContent: 'center' },
  welcome: { alignItems: 'center', gap: 12 },
  heading: { fontSize: 20, fontWeight: '600', textAlign: 'center' },
  prompt: { paddingHorizontal: 12, maxWidth: 420, borderRadius: 16, borderCurve: 'continuous' },
  turn: { gap: 12 },
  author: {
    alignSelf: 'flex-end',
    maxWidth: '86%',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    borderBottomRightRadius: 8,
    borderCurve: 'continuous',
  },
  body: { fontSize: 15, lineHeight: 22 },
  reply: {
    alignSelf: 'flex-start',
    maxWidth: '96%',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
    borderRadius: 16,
    borderCurve: 'continuous',
  },
  status: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  meta: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  action: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 1,
  },
  actionText: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
});
