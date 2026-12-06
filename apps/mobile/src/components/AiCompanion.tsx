import type {
  ConversationCommandName,
  ConversationMessage,
  ConversationWriteResult,
} from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { formatApiError } from '../lib/client';
import { createIdempotencyKey } from '../lib/format';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface AiCompanionProps {
  workId: string;
  baseRevision: string;
  /** `sheet` on iPhone (modal bottom sheet), `panel` on iPad (docked right column). */
  mode: 'sheet' | 'panel';
  visible: boolean;
  onClose: () => void;
  /** Called after AI directly rewrites the work or user clicks Undo so the editor reloads. */
  onWorkMutated: () => void;
}

interface QuickStarter {
  label: string;
  command: ConversationCommandName;
  prompt: string;
}

const QUICK_STARTERS: readonly QuickStarter[] = [
  { label: '潤色全文', command: 'polish', prompt: '請潤色全文，讓語氣更自然流暢' },
  { label: '精簡字數', command: 'shorten', prompt: '請精簡贅詞，保留核心觀點' },
  { label: '擴寫細節', command: 'expand', prompt: '請補充具體細節與舉例' },
  { label: '發布檢查', command: 'check_publish', prompt: '檢查各平台發布規範' },
];

export function AiCompanion({
  workId,
  baseRevision,
  mode,
  visible,
  onClose,
  onWorkMutated,
}: AiCompanionProps): React.JSX.Element | null {
  const { client, changeEpoch } = useSession();
  const { theme } = useTheme();
  const { colors, v2 } = theme;

  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<FlatList<ConversationMessage> | null>(null);

  const fetchThread = useCallback(async () => {
    setLoading(true);
    try {
      const page = await client.conversation.list(workId, { limit: 60 });
      setMessages(page.items);
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [client, workId]);

  useEffect(() => {
    if (!visible) return;
    void fetchThread();
  }, [visible, fetchThread, changeEpoch]);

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
            if (wrote) onWorkMutated();
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      clearInterval(timer);
    };
  }, [visible, messages, client, workId, onWorkMutated]);

  const sendMessage = async (text: string, command?: ConversationCommandName) => {
    const cleanText = text.trim();
    if (cleanText === '' && command === undefined) return;
    setSending(true);
    setError(null);
    hapticLight();
    try {
      const response = await client.conversation.send(workId, {
        text: cleanText,
        target: { kind: 'body', scope: 'full', label: '原稿 · 全文' },
        command: command !== undefined ? { name: command } : undefined,
        base_revision: baseRevision,
        idempotency_key: createIdempotencyKey('conv'),
      });
      setDraft('');
      setMessages((prev) => [...prev, response.author, response.assistant]);
      if (response.assistant.result !== null) {
        onWorkMutated();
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
      onWorkMutated();
      await fetchThread();
    } catch (err) {
      hapticError();
      Alert.alert('復原失敗', formatApiError(err));
    } finally {
      setUndoingId(null);
    }
  };

  const handleClear = () => {
    Alert.alert('清除對話紀錄', '只會清除頁間對話，不會改動作品原稿。', [
      { text: '取消', style: 'cancel' },
      {
        text: '清除',
        style: 'destructive',
        onPress: () => {
          void client.conversation
            .clear(workId)
            .then(() => {
              hapticSuccess();
              setMessages([]);
            })
            .catch((err: unknown) => {
              Alert.alert('清除失敗', formatApiError(err));
            });
        },
      },
    ]);
  };

  const renderMessage = ({ item }: { item: ConversationMessage }) => {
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
                  borderWidth: theme.hairline,
                },
          ]}
        >
          {!isAuthor && (
            <View style={styles.assistantHeader}>
              <SymbolIcon name="sparkles" size={12} color={v2.accentAi} />
              <Text style={[styles.assistantLabel, { color: v2.accentAi }]}>
                頁間{item.model !== null ? ` · ${item.model}` : ''}
              </Text>
              {isStreaming && <ActivityIndicator size="small" color={v2.accentAi} />}
            </View>
          )}

          {item.text !== '' && (
            <Text style={[styles.msgText, { color: isAuthor ? colors.onAccent : colors.ink }]}>
              {item.text}
            </Text>
          )}

          {isStreaming && item.text === '' && (
            <Text style={[styles.streamingHint, { color: colors.ink3 }]}>
              正在閱讀原稿並構思回覆…
            </Text>
          )}

          {isFailed && (
            <Text style={[styles.statusNote, { color: colors.bad }]}>
              AI 呼叫失敗：{item.error_detail ?? item.error_code ?? '請檢查 Mac 端 AI 金鑰設定'}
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
                正文已於改寫期間變更，未覆蓋原稿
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
                  borderWidth: theme.hairline,
                },
              ]}
            >
              <View style={styles.resultTop}>
                <View style={styles.resultInfo}>
                  <SymbolIcon name="checkmark.circle.fill" size={14} color={colors.ok} />
                  <Text style={[styles.resultTitle, { color: colors.ok }]}>
                    已直接寫入{item.result.kind === 'body' ? '原稿' : '平台欄位'}
                  </Text>
                </View>
                {item.result.kind !== 'extract' && (
                  <Text
                    style={[
                      styles.diffCount,
                      { color: colors.ink2, fontVariant: ['tabular-nums'] },
                    ]}
                  >
                    {item.result.before_chars} → {item.result.after_chars} 字
                  </Text>
                )}
              </View>
              {item.result.restorable && (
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
                      borderWidth: theme.hairline,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  {undoingId === item.id ? (
                    <ActivityIndicator size="small" color={colors.ink} />
                  ) : (
                    <>
                      <SymbolIcon name="arrow.uturn.backward" size={13} color={colors.ink} />
                      <Text style={[styles.undoText, { color: colors.ink }]}>一鍵復原</Text>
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
          borderLeftWidth: mode === 'panel' ? theme.hairline : 0,
        },
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={mode === 'sheet' ? 12 : 90}
    >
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
        <View style={styles.headerLeft}>
          <SymbolIcon name="sparkles" size={17} color={v2.accentAi} />
          <View>
            <Text style={[styles.headerTitle, { color: colors.ink }]}>頁間 AI 助手</Text>
            <Text style={[styles.headerSub, { color: colors.ink3 }]}>
              改寫直接寫入原稿 · 隨時可一鍵復原
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          {messages.length > 0 && (
            <Pressable onPress={handleClear} style={styles.iconBtn} accessibilityLabel="清除對話">
              <SymbolIcon name="trash" size={16} color={colors.ink3} />
            </Pressable>
          )}
          <Pressable onPress={onClose} style={styles.iconBtn} accessibilityLabel="關閉 AI 助手">
            <SymbolIcon name="xmark" size={16} color={colors.ink2} />
          </Pressable>
        </View>
      </View>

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
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <View style={[styles.emptyIcon, { backgroundColor: colors.sunken }]}>
                <SymbolIcon name="sparkles" size={22} color={v2.accentAi} />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.ink }]}>
                需要幫這篇原稿做些什麼？
              </Text>
              <Text style={[styles.emptySub, { color: colors.ink2 }]}>
                選一個快捷指令，或直接輸入你的改寫要求。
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

      {/* Prompt starters inspired by qiuge-design Juice card */}
      <View
        style={[
          styles.composerArea,
          {
            backgroundColor: colors.surface,
            borderTopColor: colors.line,
            borderTopWidth: theme.hairline,
          },
        ]}
      >
        <View style={styles.starterRow}>
          {QUICK_STARTERS.map((starter) => (
            <Pressable
              key={starter.command}
              disabled={sending}
              onPress={() => {
                hapticSelection();
                void sendMessage(starter.prompt, starter.command);
              }}
              style={({ pressed }) => [
                styles.starterChip,
                {
                  backgroundColor: colors.sunken,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}
            >
              <Text style={[styles.starterText, { color: colors.ink2 }]}>{starter.label}</Text>
            </Pressable>
          ))}
        </View>

        <View
          style={[
            styles.inputRow,
            {
              backgroundColor: colors.bg,
              borderColor: colors.line,
              borderWidth: theme.hairline,
            },
          ]}
        >
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="告訴頁間想怎麼改寫或討論…"
            placeholderTextColor={colors.ink3}
            style={[styles.input, { color: colors.ink }]}
            multiline
            maxLength={2000}
          />
          <Pressable
            onPress={() => void sendMessage(draft)}
            disabled={sending || draft.trim() === ''}
            accessibilityLabel="送出訊息"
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
    paddingVertical: 12,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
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
    borderRadius: 14,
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
    borderRadius: 10,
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
    borderRadius: 8,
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
  composerArea: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 18,
    gap: 8,
  },
  starterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  starterChip: {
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
    borderRadius: 14,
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
