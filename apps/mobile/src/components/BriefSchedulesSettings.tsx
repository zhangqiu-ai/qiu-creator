import type { BotBriefRuleId, BotBriefSettings, BotSchedule } from '@qiu-creator/contracts';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { t, useLocale } from '../i18n';
import { br } from '../i18n/botReply';
import {
  applyBriefMasterOptimistic,
  applyBriefRuleOptimistic,
  briefRuleSubtitle,
  briefRuleTitle,
  estimateScheduleUsd,
  formatScheduleUsd,
  isValidWallTime,
  scheduleCostLine,
  scheduleModelOptions,
  scheduleSubtitle,
  toggleWeekday,
  WEEKDAY_ORDER,
  weekdayLabel,
} from '../lib/briefSchedules';
import { hapticError, hapticLight, hapticSelection, hapticSuccess } from '../lib/haptics';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { InsetRow, InsetSection } from './InsetGroup';
import { Sheet } from './MemoryFields';

interface ScheduleDraft {
  id: string;
  days: number[];
  time: string;
  model: string;
}

export interface BriefSchedulesSettingsProps {
  onClose: () => void;
  onUpdated?: (brief: BotBriefSettings | null, schedules: BotSchedule[]) => void;
}

export function BriefSchedulesSettings({
  onClose,
  onUpdated,
}: BriefSchedulesSettingsProps): React.JSX.Element {
  const locale = useLocale();
  const { client } = useSession();
  const {
    theme: { colors, hairline },
  } = useTheme();

  const [brief, setBrief] = useState<BotBriefSettings | null>(null);
  const [schedules, setSchedules] = useState<BotSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [removed, setRemoved] = useState<BotSchedule | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [b, s] = await Promise.all([client.bot.getBrief(), client.bot.listSchedules()]);
      setBrief(b);
      setSchedules(s.items);
      onUpdated?.(b, s.items);
    } catch {
      setError(t('botReply.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [client, onUpdated]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleMaster = async (nextEnabled: boolean) => {
    if (brief === null || busy) return;
    hapticSelection();
    const prev = brief;
    const optimistic = applyBriefMasterOptimistic(brief, nextEnabled);
    setBrief(optimistic);
    setBusy(true);
    setError(null);
    try {
      const saved = await client.bot.patchBrief({ enabled: nextEnabled });
      setBrief(saved);
      onUpdated?.(saved, schedules);
      hapticSuccess();
    } catch {
      setBrief(prev);
      setError(t('botReply.briefSaveFailed'));
      hapticError();
    } finally {
      setBusy(false);
    }
  };

  const toggleRule = async (rule: BotBriefRuleId, nextEnabled: boolean) => {
    if (brief === null || busy) return;
    hapticSelection();
    const prev = brief;
    const optimistic = applyBriefRuleOptimistic(brief, rule, nextEnabled);
    setBrief(optimistic);
    setBusy(true);
    setError(null);
    try {
      const saved = await client.bot.patchBrief({
        rule,
        rule_enabled: nextEnabled,
        from: 'settings',
      });
      setBrief(saved);
      onUpdated?.(saved, schedules);
      hapticSuccess();
    } catch {
      setBrief(prev);
      setError(t('botReply.briefSaveFailed'));
      hapticError();
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async (item: BotSchedule) => {
    if (busy) return;
    hapticLight();
    const prev = schedules;
    const nextPaused = !item.paused;
    setSchedules((list) => list.map((x) => (x.id === item.id ? { ...x, paused: nextPaused } : x)));
    setBusy(true);
    setError(null);
    try {
      const updated = await client.bot.patchSchedule(item.id, { paused: nextPaused });
      const nextList = prev.map((x) => (x.id === updated.id ? updated : x));
      setSchedules(nextList);
      onUpdated?.(brief, nextList);
      hapticSuccess();
    } catch {
      setSchedules(prev);
      setError(t('botReply.briefSaveFailed'));
      hapticError();
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    if (draft === null || busy) return;
    const trimmedTime = draft.time.trim();
    if (!isValidWallTime(trimmedTime)) {
      setError(br('scheduleInvalidTime'));
      hapticError();
      return;
    }
    hapticLight();
    setBusy(true);
    setError(null);
    try {
      const updated = await client.bot.patchSchedule(draft.id, {
        days: draft.days,
        time: trimmedTime,
        model: draft.model,
      });
      setSchedules((list) => {
        const nextList = list.map((x) => (x.id === updated.id ? updated : x));
        onUpdated?.(brief, nextList);
        return nextList;
      });
      setDraft(null);
      hapticSuccess();
    } catch {
      setError(t('botReply.briefSaveFailed'));
      hapticError();
    } finally {
      setBusy(false);
    }
  };

  const deleteItem = async (item: BotSchedule) => {
    if (busy) return;
    hapticLight();
    const prev = schedules;
    const filtered = prev.filter((x) => x.id !== item.id);
    setSchedules(filtered);
    setBusy(true);
    setError(null);
    try {
      await client.bot.deleteSchedule(item.id);
      setRemoved(item);
      if (draft?.id === item.id) setDraft(null);
      onUpdated?.(brief, filtered);
      hapticSuccess();
    } catch {
      setSchedules(prev);
      setError(t('botReply.briefSaveFailed'));
      hapticError();
    } finally {
      setBusy(false);
    }
  };

  const undoDelete = async () => {
    if (removed === null || busy) return;
    hapticLight();
    setBusy(true);
    setError(null);
    try {
      const restored = await client.bot.restoreSchedule(removed.id);
      setSchedules((list) => {
        const nextList = [...list, restored];
        onUpdated?.(brief, nextList);
        return nextList;
      });
      setRemoved(null);
      hapticSuccess();
    } catch {
      setError(t('botReply.briefSaveFailed'));
      hapticError();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={t('botReply.briefTab')}
      onClose={onClose}
      busy={busy}
      error={error ?? undefined}
      refresh={() => {
        void load();
      }}
    >
      {loading && brief === null ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={colors.ink2} />
          <Text style={[styles.loadingText, { color: colors.ink2 }]}>{t('common.loading')}</Text>
        </View>
      ) : (
        <View style={styles.stack}>
          {brief !== null && (
            <>
              <InsetSection footer={t('botReply.briefHint')}>
                <InsetRow
                  title={t('botReply.briefTitle')}
                  isLast
                  right={
                    <Switch
                      accessibilityLabel={t('botReply.briefTitle')}
                      value={brief.enabled}
                      disabled={busy}
                      onValueChange={(value) => {
                        void toggleMaster(value);
                      }}
                    />
                  }
                />
              </InsetSection>

              <InsetSection
                title={t('botReply.briefKinds')}
                footer={!brief.enabled ? t('botReply.briefKindsOff') : undefined}
              >
                {brief.rules.map((rule, idx) => (
                  <InsetRow
                    key={rule.id}
                    title={briefRuleTitle(rule.id)}
                    subtitle={briefRuleSubtitle(rule)}
                    disabled={!brief.enabled}
                    isLast={idx === brief.rules.length - 1}
                    right={
                      <Switch
                        accessibilityLabel={briefRuleTitle(rule.id)}
                        value={rule.enabled}
                        disabled={busy || !brief.enabled}
                        onValueChange={(value) => {
                          void toggleRule(rule.id, value);
                        }}
                      />
                    }
                  />
                ))}
              </InsetSection>
            </>
          )}

          <InsetSection title={t('botReply.schedulesTitle')}>
            {removed !== null && (
              <View
                accessibilityLiveRegion="polite"
                style={[
                  styles.undoBanner,
                  schedules.length > 0 && {
                    borderBottomColor: colors.border,
                    borderBottomWidth: hairline,
                  },
                ]}
              >
                <Text style={[styles.undoText, { color: colors.ink }]}>
                  {t('botReply.scheduleRemoved', { name: removed.name })}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    void undoDelete();
                  }}
                  style={({ pressed }) => [
                    styles.pillBtn,
                    { backgroundColor: colors.fill, opacity: busy ? 0.45 : pressed ? 0.7 : 1 },
                  ]}
                >
                  <Text style={[styles.pillBtnText, { color: colors.accent }]}>{br('undo')}</Text>
                </Pressable>
              </View>
            )}

            {schedules.length === 0 && removed === null ? (
              <View style={styles.emptyBox}>
                <Text style={[styles.emptyTitle, { color: colors.ink }]}>
                  {t('botReply.schedulesEmpty')}
                </Text>
                <Text style={[styles.emptyHint, { color: colors.ink3 }]}>
                  {t('botReply.schedulesEmptyHint')}
                </Text>
              </View>
            ) : (
              schedules.map((item, idx) => {
                const isLast = idx === schedules.length - 1;
                const editing = draft?.id === item.id;
                if (editing) {
                  const estUsd = estimateScheduleUsd(draft.model);
                  const models = scheduleModelOptions(draft.model);
                  const timeValid = isValidWallTime(draft.time);
                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.scheduleCard,
                        !isLast && {
                          borderBottomColor: colors.border,
                          borderBottomWidth: hairline,
                        },
                      ]}
                    >
                      <Text style={[styles.scheduleTitle, { color: colors.ink }]}>{item.name}</Text>

                      <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                        {br('confirmWhen')}
                      </Text>
                      <View style={styles.dayRow}>
                        {WEEKDAY_ORDER.map((day) => {
                          const active = draft.days.includes(day);
                          return (
                            <Pressable
                              key={day}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() => {
                                hapticSelection();
                                setDraft({ ...draft, days: toggleWeekday(draft.days, day) });
                              }}
                              style={[
                                styles.dayChip,
                                {
                                  backgroundColor: active ? colors.ink : colors.fill,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.dayChipText,
                                  { color: active ? colors.surface : colors.ink },
                                ]}
                              >
                                {weekdayLabel(day)}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>

                      <TextInput
                        accessibilityLabel={br('confirmWhen')}
                        value={draft.time}
                        onChangeText={(text) => {
                          setDraft({ ...draft, time: text });
                        }}
                        placeholder="09:00"
                        placeholderTextColor={colors.ink3}
                        keyboardType="numbers-and-punctuation"
                        autoCorrect={false}
                        maxLength={5}
                        style={[
                          styles.timeInput,
                          {
                            color: colors.ink,
                            backgroundColor: colors.sunken,
                            borderColor: timeValid ? colors.border : colors.bad,
                          },
                        ]}
                      />

                      <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>
                        {t('botReply.scheduleModel')}
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.modelRow}
                      >
                        {models.map((m) => {
                          const active = draft.model === m;
                          return (
                            <Pressable
                              key={m}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() => {
                                hapticSelection();
                                setDraft({ ...draft, model: m });
                              }}
                              style={[
                                styles.modelChip,
                                {
                                  backgroundColor: active ? colors.ink : colors.fill,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.modelChipText,
                                  { color: active ? colors.surface : colors.ink },
                                ]}
                              >
                                {m}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>

                      <Text style={[styles.metaLine, { color: colors.ink3 }]}>
                        {t('botReply.scheduleSent')}：{item.data_scope} ·{' '}
                        {t('botReply.schedulePerRun', { amount: formatScheduleUsd(estUsd) })}
                      </Text>

                      <View style={styles.actionRow}>
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy || !timeValid}
                          onPress={() => {
                            void saveDraft();
                          }}
                          style={({ pressed }) => [
                            styles.pillBtn,
                            {
                              backgroundColor: colors.ink,
                              opacity: busy || !timeValid ? 0.45 : pressed ? 0.75 : 1,
                            },
                          ]}
                        >
                          <Text style={[styles.pillBtnText, { color: colors.surface }]}>
                            {t('botReply.scheduleApply')}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => {
                            setDraft(null);
                            setError(null);
                          }}
                          style={({ pressed }) => [
                            styles.pillBtn,
                            {
                              backgroundColor: colors.fill,
                              opacity: busy ? 0.45 : pressed ? 0.7 : 1,
                            },
                          ]}
                        >
                          <Text style={[styles.pillBtnText, { color: colors.ink }]}>
                            {t('common.cancel')}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                }

                return (
                  <View
                    key={item.id}
                    style={[
                      styles.scheduleCard,
                      item.paused && styles.dimmed,
                      !isLast && {
                        borderBottomColor: colors.border,
                        borderBottomWidth: hairline,
                      },
                    ]}
                  >
                    <Text style={[styles.scheduleTitle, { color: colors.ink }]}>{item.name}</Text>
                    <Text style={[styles.metaLine, { color: colors.ink2 }]}>
                      {scheduleSubtitle(item, locale)}
                    </Text>
                    <Text style={[styles.metaLine, { color: colors.ink3 }]}>
                      {scheduleCostLine(item)}
                    </Text>
                    <View style={styles.actionRow}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => {
                          hapticLight();
                          setDraft({
                            id: item.id,
                            days: [...item.days],
                            time: item.time,
                            model: item.model,
                          });
                        }}
                        style={({ pressed }) => [
                          styles.pillBtn,
                          {
                            backgroundColor: colors.fill,
                            opacity: busy ? 0.45 : pressed ? 0.7 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.pillBtnText, { color: colors.ink }]}>
                          {br('edit')}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => {
                          void togglePause(item);
                        }}
                        style={({ pressed }) => [
                          styles.pillBtn,
                          {
                            backgroundColor: colors.fill,
                            opacity: busy ? 0.45 : pressed ? 0.7 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.pillBtnText, { color: colors.ink }]}>
                          {t(item.paused ? 'botReply.scheduleResume' : 'botReply.schedulePause')}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => {
                          void deleteItem(item);
                        }}
                        style={({ pressed }) => [
                          styles.pillBtn,
                          {
                            backgroundColor: colors.fill,
                            opacity: busy ? 0.45 : pressed ? 0.7 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.pillBtnText, { color: colors.bad }]}>
                          {t('botReply.scheduleRemove')}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </InsetSection>
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  loadingBox: {
    paddingVertical: 32,
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 14,
  },
  stack: {
    gap: 22,
    paddingBottom: 24,
  },
  undoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  undoText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  emptyBox: {
    paddingHorizontal: 16,
    paddingVertical: 18,
    gap: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '500',
  },
  emptyHint: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  scheduleCard: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 6,
  },
  dimmed: {
    opacity: 0.65,
  },
  scheduleTitle: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 22,
  },
  metaLine: {
    fontSize: 13.5,
    lineHeight: 19,
    fontVariant: ['tabular-nums'],
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '500',
    marginTop: 4,
  },
  dayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  dayChip: {
    minWidth: 36,
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 17,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayChipText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  timeInput: {
    minHeight: 40,
    borderRadius: 10,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
    marginTop: 4,
  },
  modelRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 2,
  },
  modelChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modelChipText: {
    fontSize: 13,
    fontWeight: '500',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  pillBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
