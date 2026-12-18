import type {
  BotBriefRuleId,
  BotCard,
  BotChange,
  BotResolve,
  BotTask,
  BotWork,
} from '@qiu-creator/contracts';
import React, { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { getLocale, t } from '../i18n';
import { br, withOnce } from '../i18n/botReply';
import {
  briefRuleTitle,
  buildScheduleConfirmRows,
  estimateScheduleUsd,
  formatScheduleUsd,
  isBriefRuleId,
  isValidWallTime,
  scheduleModelOptions,
  toggleWeekday,
  WEEKDAY_ORDER,
  weekdayLabel,
} from '../lib/briefSchedules';
import { hapticSelection } from '../lib/haptics';
import { splitFrontMatter } from '../lib/markdown';
import {
  cardsOf,
  confirmationPhase,
  didState,
  editActions,
  parseChanges,
  panelFromCard,
  panelFromViews,
  stepActions,
  type DidAction,
} from '../lib/botCards';
import { useSession } from '../state/session';
import { useCardColors } from './BotCards';
import {
  BriefCard,
  ChoicesCard,
  ConfirmCard,
  DatesCard,
  DiffCard,
  DidCard,
  GroupsCard,
  ListCard,
  SourcesCard,
  StatsCard,
  WorksCard,
} from './BotCards';
import { AssetsCard, PlatformCard } from './BotMediaCards';
import { BriefSchedulesSettings } from './BriefSchedulesSettings';
import { PlatformSheet, type PanelState } from './PlatformSheet';
import { SymbolIcon } from './SymbolIcon';
import { WorkChangeSheet } from './WorkChangeSheet';
import { WorkHistorySheet } from './WorkHistorySheet';
import { WorksListSheet } from './WorksListSheet';

export interface BotCardHandlers {
  /** Open a work itself. */
  onOpenWork: (workId: string) => void;
  /** A choice was picked: the next message carries this work's id. */
  onPick: (workId: string, title: string) => void;
  onResolve: (
    confirmationId: string,
    approve: boolean,
    scheduleOverride?: BotResolve['schedule_override'],
  ) => void;
  onEditConfirmation: () => void;
  onUndo: (change: BotChange, redo: boolean) => void;
  onRetryChange: (change: BotChange) => void;
  online: boolean;
}

type Sheet =
  | { kind: 'panel'; work: BotWork }
  | { kind: 'change'; work: BotWork; change: BotChange }
  | { kind: 'list'; title: string; workIds: readonly string[] }
  | { kind: 'history'; workId: string };

/**
 * The cards under a reply, in order. A kind this app does not know shows nothing (the reply's
 * words stand). Tapping a work always opens its platform data first (from the reply's own
 * `platforms` card when it has one, else read from the Mac), and the work from there.
 */
export function BotReplyCards(props: {
  task: BotTask;
  handlers: BotCardHandlers;
  /** The `[n]` of the reply that was tapped last. */
  cite?: { n: number; tick: number } | null;
  /** The bubble offers the whole reply again: a failed step then has no button of its own. */
  wholeRetry?: boolean;
}): React.JSX.Element | null {
  const cards = cardsOf(props.task);
  const { handlers } = props;
  const { client } = useSession();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [panel, setPanel] = useState<PanelState>({ kind: 'loading' });
  const [picked, setPicked] = useState<string | null>(null);
  // Works marked published from a brief here, with when; and the one being written now.
  const [marked, setMarked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [mutedRules, setMutedRules] = useState<Record<string, boolean>>({});
  const [muteBusy, setMuteBusy] = useState<string | null>(null);
  const [briefSettingsOpen, setBriefSettingsOpen] = useState(false);
  const setBriefRuleEnabled = useCallback(
    async (rule: BotBriefRuleId, enabled: boolean) => {
      setMuteBusy(rule);
      try {
        await client.bot.patchBrief({ rule, rule_enabled: enabled, from: 'chat' });
        setMutedRules((prev) => ({ ...prev, [rule]: !enabled }));
      } catch {
        Alert.alert(t('botReply.briefSaveFailed'));
      } finally {
        setMuteBusy(null);
      }
    },
    [client],
  );
  const setStatus = useCallback(
    async (work: BotWork, status: BotWork['status']): Promise<boolean> => {
      setBusy(work.id);
      try {
        const detail = await client.works.get(work.id);
        await client.works.patch(work.id, { base_revision: detail.current_revision_id, status });
        return true;
      } catch {
        Alert.alert(br('confirmFailed'));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [client],
  );
  const mark = useCallback(
    async (work: BotWork) => {
      if (await setStatus(work, 'published')) {
        setMarked((m) => ({ ...m, [work.id]: new Date().toISOString() }));
      }
    },
    [setStatus],
  );
  const unmark = useCallback(
    async (work: BotWork) => {
      if (await setStatus(work, work.status)) {
        setMarked((m) => Object.fromEntries(Object.entries(m).filter(([id]) => id !== work.id)));
      }
    },
    [setStatus],
  );
  const load = useCallback(
    async (work: BotWork) => {
      const own = cards.find((c) => c.kind === 'platforms' && c.work.id === work.id);
      if (own?.kind === 'platforms') {
        setPanel({ kind: 'ready', platforms: panelFromCard(own) });
        return;
      }
      setPanel({ kind: 'loading' });
      try {
        const [detail, views] = await Promise.all([
          client.works.get(work.id),
          client.variants.list(work.id),
        ]);
        setPanel({
          kind: 'ready',
          platforms: panelFromViews({
            workType: detail.type,
            description: splitFrontMatter(detail.markdown).bodyContent,
            views: views.items,
          }),
        });
      } catch {
        setPanel({ kind: 'error' });
      }
    },
    [cards, client],
  );
  const openPanel = useCallback(
    (work: BotWork) => {
      setSheet({ kind: 'panel', work });
      void load(work);
    },
    [load],
  );
  const close = useCallback(() => {
    setSheet(null);
  }, []);
  if (cards.length === 0) return null;
  const changeWorkIds = new Set<string>();
  for (const card of cards) {
    if (card.kind === 'edit') changeWorkIds.add(card.work.id);
    else if (card.kind === 'done' && card.work !== null) changeWorkIds.add(card.work.id);
  }
  return (
    <View style={styles.stack}>
      {cards.map((card, index) => (
        <CardView
          key={String(index) + card.kind}
          card={card}
          task={props.task}
          handlers={handlers}
          cite={props.cite ?? null}
          picked={picked}
          onPicked={setPicked}
          onWork={openPanel}
          onChange={(work, change) => {
            setSheet({ kind: 'change', work, change });
          }}
          onHistory={(workId) => {
            setSheet({ kind: 'history', workId });
          }}
          onList={(title, workIds) => {
            setSheet({ kind: 'list', title, workIds });
          }}
          marked={marked}
          busy={busy}
          onMark={(work) => void mark(work)}
          onUnmark={(work) => void unmark(work)}
          mutedRules={mutedRules}
          muteBusy={muteBusy}
          onSetRuleEnabled={(rule, enabled) => void setBriefRuleEnabled(rule, enabled)}
          onOpenBriefSettings={() => {
            setBriefSettingsOpen(true);
          }}
          changeWorkIds={changeWorkIds}
          wholeRetry={props.wholeRetry === true}
        />
      ))}
      {briefSettingsOpen && (
        <BriefSchedulesSettings
          onClose={() => {
            setBriefSettingsOpen(false);
          }}
        />
      )}
      {sheet?.kind === 'panel' && (
        <PlatformSheet
          workTitle={sheet.work.title === '' ? br('untitledWork') : sheet.work.title}
          state={panel}
          onRetry={() => void load(sheet.work)}
          onOpenWork={() => {
            const id = sheet.work.id;
            setSheet(null);
            handlers.onOpenWork(id);
          }}
          onClose={close}
        />
      )}
      {sheet?.kind === 'change' &&
        sheet.change.from_revision !== null &&
        sheet.change.to_revision !== null && (
          <WorkChangeSheet
            workId={sheet.work.id}
            workTitle={sheet.work.title === '' ? br('untitledWork') : sheet.work.title}
            fromRevision={sheet.change.from_revision}
            toRevision={sheet.change.to_revision}
            onOpenWork={() => {
              const id = sheet.work.id;
              setSheet(null);
              handlers.onOpenWork(id);
            }}
            onClose={close}
          />
        )}
      {sheet?.kind === 'list' && (
        <WorksListSheet
          title={sheet.title}
          workIds={sheet.workIds}
          onPick={(work) => {
            setSheet(null);
            openPanel(work);
          }}
          onClose={close}
        />
      )}
      {sheet?.kind === 'history' && <WorkHistorySheet workId={sheet.workId} onClose={close} />}
    </View>
  );
}

function CardView(props: {
  card: BotCard;
  task: BotTask;
  handlers: BotCardHandlers;
  cite: { n: number; tick: number } | null;
  picked: string | null;
  onPicked: (id: string) => void;
  onWork: (work: BotWork) => void;
  onChange: (work: BotWork, change: BotChange) => void;
  onHistory: (workId: string) => void;
  onList: (title: string, workIds: readonly string[]) => void;
  marked: Readonly<Record<string, string>>;
  busy: string | null;
  onMark: (work: BotWork) => void;
  onUnmark: (work: BotWork) => void;
  mutedRules: Readonly<Record<string, boolean>>;
  muteBusy: string | null;
  onSetRuleEnabled: (rule: BotBriefRuleId, enabled: boolean) => void;
  onOpenBriefSettings: () => void;
  /** Works whose change (applied, undone or failed) is a card of this reply. */
  changeWorkIds: ReadonlySet<string>;
  wholeRetry: boolean;
}): React.JSX.Element | null {
  const { card, handlers } = props;
  switch (card.kind) {
    case 'works':
      return (
        <WorksCard works={card.items} total={card.total} show={card.show} onPress={props.onWork} />
      );
    case 'choices':
      return (
        <ChoicesCard
          works={card.items}
          picked={props.picked}
          onPick={(work) => {
            props.onPicked(work.id);
            handlers.onPick(work.id, work.title);
          }}
        />
      );
    case 'platforms':
      return (
        <PlatformCard
          card={card}
          onOpenWork={(work) => {
            handlers.onOpenWork(work.id);
          }}
        />
      );
    case 'stats':
      return <StatsCard card={card} />;
    case 'groups':
      return <GroupsCard card={card} onRow={props.onList} />;
    case 'dates':
      return <DatesCard card={card} onRow={props.onList} />;
    case 'assets':
      return <AssetsCard card={card} />;
    case 'reminders':
      return (
        <ListCard
          icon="bell"
          rows={card.items.map((r) => ({
            key: r.id,
            title: r.title,
            sub: withOnce(r.when, r.once),
          }))}
        />
      );
    case 'memories':
      return (
        <ListCard icon="sparkles" rows={card.items.map((m) => ({ key: m.id, title: m.content }))} />
      );
    case 'sources':
      return <SourcesCard card={card} focus={props.cite} />;
    case 'brief': {
      const ruleId = isBriefRuleId(card.rule) ? card.rule : null;
      return (
        <BriefCard
          works={card.works}
          canMark={card.action === 'mark_published'}
          marked={props.marked}
          busy={props.busy}
          onPress={props.onWork}
          onMark={props.onMark}
          onUnmark={props.onUnmark}
          canMute={card.can_mute && ruleId !== null}
          muted={ruleId !== null && props.mutedRules[ruleId] === true}
          muteBusy={ruleId !== null && props.muteBusy === ruleId}
          muteLabel={t('botReply.briefMute')}
          mutedText={
            ruleId !== null ? t('botReply.briefMuted', { rule: briefRuleTitle(ruleId) }) : undefined
          }
          settingsLabel={t('botReply.briefSettings')}
          onMute={
            ruleId !== null
              ? () => {
                  props.onSetRuleEnabled(ruleId, false);
                }
              : undefined
          }
          onUnmute={
            ruleId !== null
              ? () => {
                  props.onSetRuleEnabled(ruleId, true);
                }
              : undefined
          }
          onOpenSettings={props.onOpenBriefSettings}
        />
      );
    }
    case 'edit':
      return (
        <DiffCard
          work={card.work}
          summary={
            br('charsChanged', { a: card.chars_before, b: card.chars_after }) +
            (card.truncated ? ' · ' + br('moreCut') : '') +
            (card.change.state === 'undone' ? ' · ' + br('undone') : '')
          }
          parts={card.diff}
          actions={editActions(card.change)}
          onAct={(action) => {
            if (action === 'undo' || action === 'redo')
              handlers.onUndo(card.change, action === 'redo');
            else if (action === 'history') props.onHistory(card.work.id);
          }}
          onOpenWork={(work) => {
            handlers.onOpenWork(work.id);
          }}
        />
      );
    case 'done':
      return (
        <DidCard
          work={card.work}
          onOpenWork={props.onWork}
          rows={card.steps.map((step) => ({
            key: step.id,
            state: didState(step),
            name: step.label,
            // What the service says comes first; the local words stand in when it says nothing.
            note:
              step.note ??
              (step.state === 'undone' ? br('undone') : step.state === 'todo' ? br('notYet') : ''),
            actions: stepActions(step).filter((a) => !(props.wholeRetry && a === 'retry')),
            change: step,
          }))}
          onAct={(row, action: DidAction) => {
            const step = row.change;
            if (action === 'undo' || action === 'redo') handlers.onUndo(step, action === 'redo');
            else if (action === 'retry') handlers.onRetryChange(step);
            else if (action === 'history' && card.work !== null) props.onHistory(card.work.id);
            else if (action === 'view' && card.work !== null) props.onChange(card.work, step);
          }}
        />
      );
    case 'confirmation':
      return (
        <ConfirmationView
          card={card}
          handlers={handlers}
          hasChangeCard={props.changeWorkIds.has(card.works[0]?.id ?? '')}
        />
      );
    case 'unknown':
      return null;
  }
}

function ConfirmationView(props: {
  card: Extract<BotCard, { kind: 'confirmation' }>;
  handlers: BotCardHandlers;
  /** The reply already carries the change (or its failure) of this work as its own card. */
  hasChangeCard: boolean;
}): React.JSX.Element | null {
  const { card, handlers } = props;
  const c = useCardColors();
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [schedDraft, setSchedDraft] = useState(() =>
    card.schedule === undefined
      ? null
      : {
          days: [...card.schedule.days],
          time: card.schedule.time,
          model: card.schedule.model,
        },
  );
  const phase = confirmationPhase(card, Date.now());
  if (phase === 'replaced') return null;
  const isScheduledWork = card.action === 'scheduled_work' && card.schedule !== undefined;
  // A change to a work: the places read 「old」→「new」, one block each, under the work's title.
  const parsed =
    card.action === 'other' && card.subject !== null && card.works.length > 0
      ? parseChanges(card.subject)
      : null;
  const changes = parsed?.places ?? [];
  const notes = parsed?.notes ?? [];
  const plainEffects = card.effects;
  const rows: readonly { label: string; value: string; strikePrefix?: string }[] = isScheduledWork
    ? buildScheduleConfirmRows(card, getLocale())
    : [
        ...(parsed !== null
          ? []
          : card.works.length > 0
            ? [
                {
                  label: br('confirmObject'),
                  value:
                    card.works
                      .slice(0, 2)
                      .map((w) => w.title)
                      .join('、') +
                    (card.works_total > 2 ? ' +' + String(card.works_total - 2) : ''),
                },
              ]
            : card.subject !== null
              ? [{ label: br('confirmObject'), value: card.subject }]
              : []),
        ...(card.when !== null
          ? [{ label: br('confirmWhen'), value: withOnce(card.when, card.once) }]
          : []),
        ...(plainEffects.length > 0
          ? [{ label: br('confirmEffect'), value: plainEffects.join('\n') }]
          : []),
        // A change to a work costs nothing; the row is for what does cost.
        ...(parsed !== null && card.cost_max_usd === null
          ? []
          : [
              {
                label: br('confirmCost'),
                value: card.cost_max_usd === null ? br('free') : '$' + String(card.cost_max_usd),
              },
            ]),
      ];
  const what =
    parsed !== null
      ? card.works
          .slice(0, 2)
          .map((w) => w.title)
          .join('、') + (card.works_total > 2 ? ' +' + String(card.works_total - 2) : '')
      : (card.subject ?? card.works[0]?.title ?? card.question);
  if (phase === 'pending' || phase === 'expired') {
    const draftTimeValid = schedDraft === null ? true : isValidWallTime(schedDraft.time);
    const scheduleEditor =
      phase === 'pending' &&
      isScheduledWork &&
      editingSchedule &&
      schedDraft !== null &&
      card.schedule !== undefined ? (
        <View style={styles.schedEditor}>
          <Text style={[styles.schedLabel, { color: c.ink2 }]}>{br('confirmWhen')}</Text>
          <View style={styles.dayRow}>
            {WEEKDAY_ORDER.map((day) => {
              const active = schedDraft.days.includes(day);
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    hapticSelection();
                    setSchedDraft({ ...schedDraft, days: toggleWeekday(schedDraft.days, day) });
                  }}
                  style={[styles.dayChip, { backgroundColor: active ? c.ink : c.fill }]}
                >
                  <Text style={[styles.dayChipText, { color: active ? c.surface : c.ink }]}>
                    {weekdayLabel(day)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            accessibilityLabel={br('confirmWhen')}
            value={schedDraft.time}
            onChangeText={(text) => {
              setSchedDraft({ ...schedDraft, time: text });
            }}
            placeholder="09:00"
            placeholderTextColor={c.ink3}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
            maxLength={5}
            style={[
              styles.timeInput,
              {
                color: c.ink,
                backgroundColor: c.fill,
                borderColor: draftTimeValid ? c.line : c.bad,
              },
            ]}
          />
          <Text style={[styles.schedLabel, { color: c.ink2 }]}>{t('botReply.scheduleModel')}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.modelRow}
          >
            {scheduleModelOptions(card.schedule.model).map((m) => {
              const active = schedDraft.model === m;
              return (
                <Pressable
                  key={m}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    hapticSelection();
                    setSchedDraft({ ...schedDraft, model: m });
                  }}
                  style={[styles.modelChip, { backgroundColor: active ? c.ink : c.fill }]}
                >
                  <Text style={[styles.modelChipText, { color: active ? c.surface : c.ink }]}>
                    {m}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={styles.schedPreviewRow}>
            <Text style={[styles.schedPreviewLabel, { color: c.ink2 }]}>
              {t('botReply.scheduleSent')}
            </Text>
            <Text style={[styles.schedPreviewVal, { color: c.ink }]}>
              {card.schedule.data_scope}
            </Text>
          </View>
          <View style={styles.schedPreviewRow}>
            <Text style={[styles.schedPreviewLabel, { color: c.ink2 }]}>{br('confirmCost')}</Text>
            <Text style={[styles.schedPreviewVal, { color: c.ink }]}>
              {t('botReply.schedulePerRun', {
                amount: formatScheduleUsd(estimateScheduleUsd(schedDraft.model)),
              })}
            </Text>
          </View>
        </View>
      ) : undefined;
    return (
      <ConfirmCard
        action={card.action}
        head={card.question}
        what={what}
        rows={isScheduledWork ? rows : rows.filter((row) => row.value !== what)}
        editor={scheduleEditor}
        changes={changes}
        notes={notes}
        main={editingSchedule ? t('botReply.scheduleApply') : card.confirm_label}
        mainDisabled={editingSchedule && !draftTimeValid}
        editLabel={
          isScheduledWork ? (editingSchedule ? t('common.cancel') : br('edit')) : undefined
        }
        expired={phase === 'expired'}
        onMain={() => {
          if (!handlers.online) return;
          if (editingSchedule && schedDraft !== null) {
            if (!draftTimeValid) return;
            handlers.onResolve(card.id, true, {
              days: schedDraft.days,
              time: schedDraft.time.trim(),
              model: schedDraft.model,
            });
          } else {
            handlers.onResolve(card.id, true);
          }
        }}
        onEdit={() => {
          if (isScheduledWork) {
            setEditingSchedule((v) => !v);
          } else {
            handlers.onEditConfirmation();
          }
        }}
        onSkip={() => {
          if (handlers.online) handlers.onResolve(card.id, false);
        }}
      />
    );
  }
  const text =
    phase === 'confirmed'
      ? (card.outcome ?? t('common.done'))
      : phase === 'cancelled'
        ? br('skipped')
        : (card.outcome ?? br('confirmFailed'));
  const done = phase === 'confirmed';
  // The change card (with take back and its own failure) says it all: no second line about it.
  if (parsed !== null && props.hasChangeCard && (done || phase === 'failed')) return null;
  // What was set stays readable: the same card, marked done, with change and take back.
  // A change to a work puts its own card (with 撤銷) in the reply: this one keeps only the result.
  if (
    done &&
    (parsed === null ? card.subject !== null || card.works.length > 0 : card.change !== null)
  ) {
    const undo = card.change?.can_undo === true ? card.change : null;
    return (
      <ConfirmCard
        action={card.action}
        head={text}
        what={what}
        rows={rows.filter((row) => row.value !== what)}
        changes={changes}
        notes={notes}
        main={card.confirm_label}
        done
        skipLabel={
          card.action === 'reminder'
            ? br('cancelReminder')
            : undo?.state === 'undone'
              ? br('redo')
              : br('undo')
        }
        editLabel={parsed !== null ? br('openWork') : undefined}
        onMain={() => undefined}
        onEdit={() => {
          const first = card.works[0];
          if (parsed !== null && first !== undefined) handlers.onOpenWork(first.id);
          else handlers.onEditConfirmation();
        }}
        onSkip={
          undo === null
            ? undefined
            : () => {
                if (handlers.online) handlers.onUndo(undo, undo.state === 'undone');
              }
        }
      />
    );
  }
  return (
    <View style={[styles.result, { borderColor: c.line, backgroundColor: c.surface }]}>
      <SymbolIcon
        name={
          done ? 'checkmark.circle' : phase === 'failed' ? 'exclamationmark.circle' : 'minus.circle'
        }
        size={16}
        color={done ? c.good : c.ink2}
      />
      <Text style={[styles.resultText, { color: done ? c.good : c.ink2 }]}>
        {parsed !== null ? what + ' · ' + text : text}
      </Text>
      {done && card.change?.can_undo === true && (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            if (card.change !== null) handlers.onUndo(card.change, false);
          }}
        >
          <Text style={[styles.resultText, { color: c.accent, fontWeight: '600' }]}>
            {br('undo')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10, alignSelf: 'stretch' },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 0.5,
    borderRadius: 20,
    padding: 14,
  },
  resultText: { flex: 1, fontSize: 15, lineHeight: 21 },
  schedEditor: { gap: 8, marginTop: 4 },
  schedLabel: { fontSize: 13, fontWeight: '500' },
  dayRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  dayChip: {
    minWidth: 34,
    minHeight: 32,
    paddingHorizontal: 9,
    borderRadius: 16,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayChipText: { fontSize: 13, fontWeight: '600' },
  timeInput: {
    minHeight: 38,
    borderRadius: 10,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  modelRow: { flexDirection: 'row', gap: 6 },
  modelChip: {
    minHeight: 32,
    paddingHorizontal: 11,
    borderRadius: 16,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modelChipText: { fontSize: 13, fontWeight: '500' },
  schedPreviewRow: { flexDirection: 'row', gap: 12 },
  schedPreviewLabel: { minWidth: 36, fontSize: 14 },
  schedPreviewVal: { flex: 1, fontSize: 14, lineHeight: 20, fontVariant: ['tabular-nums'] },
});
