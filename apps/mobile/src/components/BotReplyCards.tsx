import type { BotCard, BotChange, BotTask, BotWork } from '@qiu-creator/contracts';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatWhen, t } from '../i18n';
import { br } from '../i18n/botReply';
import {
  cardsOf,
  confirmationPhase,
  didState,
  stepActions,
  type CardPlatformData,
  type CardWork,
  type DidAction,
} from '../lib/botCards';
import { workStatusLabel, workTypeLabel } from '../lib/format';
import { useTheme } from '../theme/theme';
import {
  ChoicesCard,
  ConfirmCard,
  DiffCard,
  DidCard,
  ListCard,
  StatsCard,
  WorksCard,
} from './BotCards';
import { PlatformSheet } from './PlatformSheet';
import { SymbolIcon } from './SymbolIcon';

const MISSING = {
  title: 'missingTitle',
  summary: 'missingSummary',
  tags: 'missingTags',
  cover: 'missingCover',
  body: 'missingBody',
  images: 'missingImages',
} as const;

const KIND = { article: 'article', image: 'image', video: 'video', mixed: 'image' } as const;

/** A work of a card as a row: its kind, project, and when it was published or last edited. */
export function cardWork(work: BotWork, show: 'published' | 'status'): CardWork {
  const note = [workTypeLabel(work.type), work.project?.name].filter(Boolean).join(' · ');
  const sub =
    show === 'published' && work.published_at !== null
      ? br('publishedAt', { x: formatWhen(work.published_at) })
      : workStatusLabel(work.status) + ' · ' + br('edited', { x: formatWhen(work.updated_at) });
  return {
    id: work.id,
    title: work.title === '' ? br('untitledWork') : work.title,
    kind: KIND[work.type],
    note,
    sub,
    cover: work.cover,
  };
}

function platformData(card: Extract<BotCard, { kind: 'platforms' }>): CardPlatformData[] {
  return card.platforms.map((p) => ({
    platform: p.platform,
    title: p.title,
    summary: p.summary ?? '',
    tags: p.tags,
    missing: p.missing.map((key) => br(MISSING[key])),
  }));
}

export interface BotCardHandlers {
  /** Open a work itself. */
  onOpenWork: (workId: string) => void;
  /** A choice was picked: the next message carries this work's id. */
  onPick: (workId: string, title: string) => void;
  onResolve: (confirmationId: string, approve: boolean) => void;
  onEditConfirmation: () => void;
  onUndo: (change: BotChange, redo: boolean) => void;
  onRetryChange: (change: BotChange) => void;
  onHistory: (workId: string) => void;
  /** 看改動 of a step that wrote text. */
  onViewChange: (workId: string, change: BotChange) => void;
  online: boolean;
}

/**
 * The cards under a reply, in order. A kind this app does not know shows nothing (the reply's
 * words stand). Tapping a work opens its platform data first when this reply has them, then the
 * work from there.
 */
export function BotReplyCards(props: {
  task: BotTask;
  handlers: BotCardHandlers;
}): React.JSX.Element | null {
  const cards = cardsOf(props.task);
  const { handlers } = props;
  const [panel, setPanel] = useState<{ work: CardWork; platforms: CardPlatformData[] } | null>(
    null,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const withPlatforms = (work: CardWork): void => {
    const card = cards.find((c) => c.kind === 'platforms' && c.work.id === work.id);
    if (card?.kind === 'platforms') setPanel({ work, platforms: platformData(card) });
    else handlers.onOpenWork(work.id);
  };
  if (cards.length === 0) return null;
  return (
    <View style={styles.stack}>
      {cards.map((card, index) => (
        <CardView
          key={String(index) + card.kind}
          card={card}
          task={props.task}
          handlers={handlers}
          picked={picked}
          onPicked={setPicked}
          onWork={withPlatforms}
        />
      ))}
      {panel !== null && (
        <PlatformSheet
          visible
          workTitle={panel.work.title}
          platforms={panel.platforms}
          onOpenWork={() => {
            const id = panel.work.id;
            setPanel(null);
            handlers.onOpenWork(id);
          }}
          onClose={() => {
            setPanel(null);
          }}
        />
      )}
    </View>
  );
}

function CardView(props: {
  card: BotCard;
  task: BotTask;
  handlers: BotCardHandlers;
  picked: string | null;
  onPicked: (id: string) => void;
  onWork: (work: CardWork) => void;
}): React.JSX.Element | null {
  const { card, handlers } = props;
  const { theme } = useTheme();
  switch (card.kind) {
    case 'works':
      return (
        <WorksCard works={card.items.map((w) => cardWork(w, card.show))} onPress={props.onWork} />
      );
    case 'choices':
      return (
        <ChoicesCard
          works={card.items.map((w) => cardWork(w, 'status'))}
          picked={props.picked}
          onPick={(work) => {
            props.onPicked(work.id);
            handlers.onPick(work.id, work.title);
          }}
        />
      );
    case 'platforms':
      return <WorksCard works={[cardWork(card.work, 'status')]} onPress={props.onWork} />;
    case 'stats':
      return <StatsCard items={card.rows.map((r) => ({ label: r.name, value: r.text }))} />;
    case 'groups':
      return (
        <ListCard
          rows={card.rows.map((r) => ({
            key: r.name,
            title: r.name,
            end: br('groupCount', { n: r.count }),
          }))}
        />
      );
    case 'dates':
      return (
        <ListCard
          rows={card.rows.map((r) => ({
            key: r.id,
            title: r.name,
            end: r.last_at === null ? '' : formatWhen(r.last_at),
          }))}
        />
      );
    case 'assets':
      return <ListCard rows={card.items.map((a) => ({ key: a.id, title: a.name }))} />;
    case 'reminders':
      return (
        <ListCard rows={card.items.map((r) => ({ key: r.id, title: r.title, sub: r.when }))} />
      );
    case 'memories':
      return <ListCard rows={card.items.map((m) => ({ key: m.id, title: m.content }))} />;
    case 'sources':
      return (
        <ListCard
          rows={card.items.map((s) => ({
            key: String(s.n),
            title: `[${String(s.n)}] ${s.title}`,
            sub: s.site,
          }))}
        />
      );
    case 'brief':
      return (
        <WorksCard works={card.works.map((w) => cardWork(w, 'status'))} onPress={props.onWork} />
      );
    case 'edit': {
      const work = cardWork(card.work, 'status');
      return (
        <DiffCard
          work={work}
          summary={
            br('charsChanged', { a: card.chars_before, b: card.chars_after }) +
            (card.truncated ? ' · ' + br('moreCut') : '')
          }
          parts={card.diff}
          onOpenWork={props.onWork}
        />
      );
    }
    case 'done':
      return (
        <DidCard
          work={card.work === null ? null : cardWork(card.work, 'status')}
          onOpenWork={props.onWork}
          rows={card.steps.map((step) => ({
            key: step.id,
            state: didState(step),
            name: step.label,
            note:
              step.state === 'undone'
                ? br('undone')
                : step.state === 'todo'
                  ? br('notYet')
                  : (step.note ?? ''),
            actions: stepActions(step),
          }))}
          onAct={(row, action: DidAction) => {
            const step = card.steps.find((s) => s.id === row.key);
            if (step === undefined) return;
            if (action === 'undo' || action === 'redo') handlers.onUndo(step, action === 'redo');
            else if (action === 'retry') handlers.onRetryChange(step);
            else if (action === 'history' && card.work !== null) handlers.onHistory(card.work.id);
            else if (action === 'view' && card.work !== null)
              handlers.onViewChange(card.work.id, step);
          }}
        />
      );
    case 'confirmation':
      return <ConfirmationView card={card} handlers={handlers} color={theme.colors} />;
    case 'unknown':
      return null;
  }
}

function ConfirmationView(props: {
  card: Extract<BotCard, { kind: 'confirmation' }>;
  handlers: BotCardHandlers;
  color: { ink: string; ink2: string; accent: string; surface: string; border: string };
}): React.JSX.Element | null {
  const { card, handlers, color } = props;
  const phase = confirmationPhase(card, Date.now());
  if (phase === 'replaced') return null;
  if (phase === 'pending' || phase === 'expired') {
    const rows = [
      ...(card.works.length > 0
        ? [
            {
              label: br('confirmObject'),
              value:
                card.works
                  .slice(0, 2)
                  .map((w) => w.title)
                  .join('、') + (card.works_total > 2 ? ' +' + String(card.works_total - 2) : ''),
            },
          ]
        : card.subject !== null
          ? [{ label: br('confirmObject'), value: card.subject }]
          : []),
      ...(card.when !== null ? [{ label: br('confirmWhen'), value: card.when }] : []),
      ...(card.effects.length > 0
        ? [{ label: br('confirmEffect'), value: card.effects.join('\n') }]
        : []),
      {
        label: br('confirmCost'),
        value: card.cost_max_usd === null ? br('free') : '$' + String(card.cost_max_usd),
      },
    ];
    return (
      <ConfirmCard
        head={card.question}
        what={card.subject ?? card.works[0]?.title ?? card.question}
        rows={rows}
        main={card.confirm_label}
        expired={phase === 'expired'}
        onMain={() => {
          if (handlers.online) handlers.onResolve(card.id, true);
        }}
        onEdit={handlers.onEditConfirmation}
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
  return (
    <View style={[styles.result, { borderColor: color.border, backgroundColor: color.surface }]}>
      <SymbolIcon
        name={phase === 'confirmed' ? 'checkmark.circle' : 'exclamationmark.circle'}
        size={16}
        color={color.ink2}
      />
      <Text style={[styles.resultText, { color: color.ink }]}>{text}</Text>
      {phase === 'confirmed' && card.change !== null && card.change.can_undo && (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            if (card.change !== null) handlers.onUndo(card.change, false);
          }}
        >
          <Text style={[styles.resultText, { color: color.accent, fontWeight: '600' }]}>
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
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 14,
  },
  resultText: { flex: 1, fontSize: 15, lineHeight: 21 },
});
