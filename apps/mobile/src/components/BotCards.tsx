import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { br } from '../i18n/botReply';
import {
  WORKS_CARD_LIMIT,
  visibleWorks,
  type CardWork,
  type DidAction,
  type DidState,
} from '../lib/botCards';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

const KIND_ICON = {
  article: 'doc.text',
  image: 'photo.on.rectangle.angled',
  video: 'video.fill',
} as const;

function useCardColors() {
  const { theme } = useTheme();
  return { ...theme.colors, hairline: theme.hairline };
}

/** One work as a row: its kind's mark, the title, a line under it, and a chevron. */
export function WorkRow(props: {
  work: CardWork;
  onPress: (work: CardWork) => void;
  last?: boolean;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.work.title + ' · ' + props.work.note}
      onPress={() => {
        props.onPress(props.work);
      }}
      style={({ pressed }) => [
        styles.row,
        { opacity: pressed ? 0.7 : 1 },
        props.last === true ? null : { borderBottomColor: c.border, borderBottomWidth: c.hairline },
      ]}
    >
      <View style={[styles.cover, { backgroundColor: c.fill }]}>
        <SymbolIcon name={KIND_ICON[props.work.kind]} size={18} color={c.ink2} />
      </View>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[styles.rowTitle, { color: c.ink }]}>
          {props.work.title}
        </Text>
        <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
          {props.work.note}
        </Text>
        {props.work.sub !== '' && (
          <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink3 }]}>
            {props.work.sub}
          </Text>
        )}
      </View>
      <SymbolIcon name="chevron.right" size={13} color={c.ink3} />
    </Pressable>
  );
}

/** A list of works, or one work: a few rows, the rest behind 「看全部 n 件」. */
export function WorksCard(props: {
  works: readonly CardWork[];
  onPress: (work: CardWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  const [expanded, setExpanded] = useState(false);
  const { shown } = visibleWorks(props.works, expanded);
  return (
    <View style={[styles.card, { borderColor: c.border, backgroundColor: c.surface }]}>
      {shown.map((work, i) => (
        <WorkRow
          key={work.id}
          work={work}
          onPress={props.onPress}
          last={i === shown.length - 1 && props.works.length <= WORKS_CARD_LIMIT}
        />
      ))}
      {props.works.length > WORKS_CARD_LIMIT && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => {
            setExpanded((v) => !v);
          }}
          style={styles.more}
        >
          <Text style={[styles.moreText, { color: c.accent }]}>
            {expanded ? br('showLess') : br('seeAll', { n: props.works.length })}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** A few figures in a row, each from a tool result. */
export function StatsCard(props: {
  items: readonly { label: string; value: string }[];
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View
      accessible
      accessibilityLabel={props.items.map((i) => i.label + ' ' + i.value).join('，')}
      style={[styles.card, styles.stats, { borderColor: c.border, backgroundColor: c.surface }]}
    >
      {props.items.map((item) => (
        <View key={item.label} style={styles.stat}>
          <Text style={[styles.statValue, { color: c.ink }]}>{item.value}</Text>
          <Text style={[styles.statLabel, { color: c.ink2 }]}>{item.label}</Text>
        </View>
      ))}
    </View>
  );
}

const DID_ICON = {
  ok: 'checkmark',
  undone: 'arrow.uturn.backward',
  fail: 'exclamationmark.circle',
  todo: 'circle.dashed',
} as const satisfies Record<DidState, string>;

export interface DidRow {
  key: string;
  state: DidState;
  name: string;
  note: string;
  actions: readonly DidAction[];
}

/** What was done, one line each; every line can be viewed, undone or retried on its own. */
export function DidCard(props: {
  work: CardWork | null;
  rows: readonly DidRow[];
  onOpenWork: (work: CardWork) => void;
  onAct: (row: DidRow, action: DidAction) => void;
}): React.JSX.Element {
  const c = useCardColors();
  const label = {
    view: br('seeChanges'),
    undo: br('undo'),
    redo: br('redo'),
    retry: br('retry'),
    history: br('openHistory'),
  } as const;
  return (
    <View style={[styles.card, { borderColor: c.border, backgroundColor: c.surface }]}>
      {props.work !== null && <WorkRow work={props.work} onPress={props.onOpenWork} />}
      {props.rows.map((row, i) => (
        <View
          key={row.key}
          style={[
            styles.did,
            i === props.rows.length - 1
              ? null
              : { borderBottomColor: c.border, borderBottomWidth: c.hairline },
          ]}
        >
          <SymbolIcon
            name={DID_ICON[row.state]}
            size={15}
            color={row.state === 'fail' ? c.bad : c.ink2}
          />
          <View style={styles.didText}>
            <Text style={[styles.didName, { color: c.ink }]}>{row.name}</Text>
            <Text style={[styles.rowNote, { color: row.state === 'fail' ? c.bad : c.ink2 }]}>
              {row.note}
            </Text>
            <View style={styles.didActs}>
              {row.actions.map((action) => (
                <Pressable
                  key={action}
                  accessibilityRole="button"
                  accessibilityLabel={label[action] + ' · ' + row.name}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 10 }}
                  onPress={() => {
                    props.onAct(row, action);
                  }}
                  style={styles.didAct}
                >
                  <Text
                    style={[styles.didActText, { color: action === 'undo' ? c.ink2 : c.accent }]}
                  >
                    {label[action]}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

/** Everything that asks first: what it is about, what it does, what it costs. */
export function ConfirmCard(props: {
  head: string;
  what: string;
  rows: readonly { label: string; value: string }[];
  main: string;
  expired?: boolean;
  onMain: () => void;
  onEdit: () => void;
  onSkip: () => void;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View
      accessibilityLabel={props.head}
      style={[styles.card, styles.ask, { borderColor: c.border, backgroundColor: c.surface }]}
    >
      <View style={styles.askHead}>
        <SymbolIcon
          name={props.expired === true ? 'exclamationmark.circle' : 'questionmark.circle'}
          size={16}
          color={c.ink2}
        />
        <Text style={[styles.rowNote, { color: c.ink2 }]}>
          {props.expired === true ? br('expired') : props.head}
        </Text>
      </View>
      <Text style={[styles.askWhat, { color: c.ink }]}>{props.what}</Text>
      {props.expired !== true &&
        props.rows.map((row) => (
          <View key={row.label} style={styles.askRow}>
            <Text style={[styles.askLabel, { color: c.ink2 }]}>{row.label}</Text>
            <Text style={[styles.askValue, { color: c.ink }]}>{row.value}</Text>
          </View>
        ))}
      {props.expired !== true && (
        <View style={styles.askFoot}>
          <Pressable
            accessibilityRole="button"
            onPress={props.onMain}
            style={[styles.askMain, { backgroundColor: c.ink }]}
          >
            <Text style={[styles.askMainText, { color: c.surface }]}>{props.main}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={props.onEdit}
            style={[styles.askSide, { backgroundColor: c.fill }]}
          >
            <Text style={[styles.askSideText, { color: c.ink }]}>{br('edit')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={props.onSkip}
            style={[styles.askSide, { backgroundColor: c.fill }]}
          >
            <Text style={[styles.askSideText, { color: c.ink2 }]}>{br('notNow')}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** A choice between works: one tap picks, and the picked one keeps its check. */
export function ChoicesCard(props: {
  works: readonly CardWork[];
  picked: string | null;
  onPick: (work: CardWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View
      accessibilityRole="radiogroup"
      style={[styles.card, { borderColor: c.border, backgroundColor: c.surface }]}
    >
      {props.works.map((work, i) => (
        <View
          key={work.id}
          style={{ opacity: props.picked !== null && props.picked !== work.id ? 0.5 : 1 }}
        >
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{
              selected: props.picked === work.id,
              disabled: props.picked !== null,
            }}
            disabled={props.picked !== null}
            onPress={() => {
              props.onPick(work);
            }}
            style={[
              styles.row,
              i === props.works.length - 1
                ? null
                : { borderBottomColor: c.border, borderBottomWidth: c.hairline },
            ]}
          >
            <View style={[styles.cover, { backgroundColor: c.fill }]}>
              <SymbolIcon name={KIND_ICON[work.kind]} size={18} color={c.ink2} />
            </View>
            <View style={styles.rowText}>
              <Text numberOfLines={1} style={[styles.rowTitle, { color: c.ink }]}>
                {work.title}
              </Text>
              <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
                {work.note}
              </Text>
            </View>
            {props.picked === work.id && <SymbolIcon name="checkmark" size={16} color={c.accent} />}
          </Pressable>
        </View>
      ))}
    </View>
  );
}

/** Plain rows: a name, a line under it, and something at the end (groups, dates, assets, …). */
export function ListCard(props: {
  rows: readonly { key: string; title: string; sub?: string; end?: string; onPress?: () => void }[];
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View style={[styles.card, { borderColor: c.border, backgroundColor: c.surface }]}>
      {props.rows.map((row, i) => (
        <Pressable
          key={row.key}
          accessibilityRole={row.onPress === undefined ? 'text' : 'button'}
          disabled={row.onPress === undefined}
          onPress={row.onPress}
          style={[
            styles.row,
            { minHeight: 52 },
            i === props.rows.length - 1
              ? null
              : { borderBottomColor: c.border, borderBottomWidth: c.hairline },
          ]}
        >
          <View style={styles.rowText}>
            <Text numberOfLines={2} style={[styles.rowTitle, { color: c.ink }]}>
              {row.title}
            </Text>
            {row.sub !== undefined && row.sub !== '' && (
              <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
                {row.sub}
              </Text>
            )}
          </View>
          {row.end !== undefined && (
            <Text style={[styles.rowNote, { color: c.ink2 }]}>{row.end}</Text>
          )}
          {row.onPress !== undefined && (
            <SymbolIcon name="chevron.right" size={13} color={c.ink3} />
          )}
        </Pressable>
      ))}
    </View>
  );
}

/** The changed passages of one work: what stayed, what went (struck), what came (marked). */
export function DiffCard(props: {
  work: CardWork;
  summary: string;
  parts: readonly { op: 'same' | 'removed' | 'added'; text: string }[];
  onOpenWork: (work: CardWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View style={[styles.card, { borderColor: c.border, backgroundColor: c.surface }]}>
      <WorkRow work={props.work} onPress={props.onOpenWork} />
      <Text style={[styles.rowNote, { paddingHorizontal: 16, paddingTop: 8, color: c.ink2 }]}>
        {props.summary}
      </Text>
      <Text style={{ padding: 16, paddingTop: 6, fontSize: 15, lineHeight: 22, color: c.ink }}>
        {props.parts.map((part, i) => (
          <Text
            key={String(i)}
            style={
              part.op === 'removed'
                ? { color: c.bad, textDecorationLine: 'line-through' }
                : part.op === 'added'
                  ? { color: c.ok, fontWeight: '600' }
                  : undefined
            }
          >
            {part.text}
          </Text>
        ))}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, padding: 12 },
  cover: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 16, fontWeight: '600', lineHeight: 21 },
  rowNote: { fontSize: 13, lineHeight: 18 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 15, fontWeight: '500' },
  stats: { flexDirection: 'row', padding: 14, gap: 12 },
  stat: { flex: 1, gap: 2 },
  statValue: { fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 13 },
  did: { flexDirection: 'row', gap: 12, padding: 12, paddingLeft: 16 },
  didText: { flex: 1, gap: 2 },
  didName: { fontSize: 16, fontWeight: '600' },
  didActs: { flexDirection: 'row', gap: 18, marginTop: 4 },
  didAct: { minHeight: 28, justifyContent: 'center' },
  didActText: { fontSize: 15, fontWeight: '600' },
  ask: { padding: 16, gap: 8 },
  askHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  askWhat: { fontSize: 17, fontWeight: '600', lineHeight: 23 },
  askRow: { flexDirection: 'row', gap: 12 },
  askLabel: { width: 44, fontSize: 15 },
  askValue: { flex: 1, fontSize: 15, lineHeight: 21 },
  askFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  askMain: {
    flex: 1.3,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  askMainText: { fontSize: 16, fontWeight: '600' },
  askSide: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 8,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  askSideText: { fontSize: 15 },
});
