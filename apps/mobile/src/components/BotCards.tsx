import type { BotCardOf, BotChange, BotWork } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { Linking, PixelRatio, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getLocale } from '../i18n';
import { br } from '../i18n/botReply';
import { changeParts, visibleWorks, type DidAction, type DidState } from '../lib/botCards';
import { workStatusLabel, workTypeLabel } from '../lib/format';
import { whenClock, whenDays } from '../lib/whenClock';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';
import { useWorkCover } from './useWorkCover';

/** The look of a card: the prototype's lines, fills and signal colours, light and dark. */
export function useCardColors() {
  const { theme } = useTheme();
  const dark = theme.isDark;
  return {
    ...theme.colors,
    line: dark ? 'rgba(255,255,255,0.13)' : 'rgba(60,60,67,0.16)',
    surface: dark ? '#161618' : '#ffffff',
    fill: dark ? '#2a2a2d' : '#efeff2',
    warn: dark ? '#e5b66d' : '#85580f',
    good: dark ? '#64c89b' : '#1a6e4f',
    hair: 0.5,
  };
}

const KIND_ICON = {
  article: 'doc.text',
  image: 'photo.on.rectangle.angled',
  video: 'video.fill',
  mixed: 'photo.on.rectangle.angled',
} as const;

export function Card(props: { children: React.ReactNode; label?: string }): React.JSX.Element {
  const c = useCardColors();
  return (
    <View
      accessibilityLabel={props.label}
      style={[styles.card, { borderColor: c.line, backgroundColor: c.surface }]}
    >
      {props.children}
    </View>
  );
}

/** A work's picture (or its kind's mark while it has none or is loading). */
export function WorkCover(props: {
  work: Pick<BotWork, 'id' | 'type' | 'cover'>;
  wide?: boolean;
}): React.JSX.Element {
  const c = useCardColors();
  const source = useWorkCover(props.work.id, props.work.cover?.version);
  const [failed, setFailed] = useState(false);
  return (
    <View
      style={[props.wide === true ? styles.coverWide : styles.cover, { backgroundColor: c.fill }]}
    >
      {source === null || failed ? (
        <SymbolIcon
          name={KIND_ICON[props.work.type]}
          size={props.wide === true ? 26 : 18}
          color={c.ink3}
        />
      ) : (
        <Image
          accessibilityIgnoresInvertColors
          source={source}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
          onError={() => {
            setFailed(true);
          }}
        />
      )}
    </View>
  );
}

/** A time as a card says it: today or yesterday or the date, then the time of day. */
const clock = (iso: string): string => whenClock(iso, getLocale());

/** The two lines under a work's title: kind and project, then when it was published or edited. */
export function workLines(work: BotWork, show: 'published' | 'status'): [string, string] {
  const first = [workTypeLabel(work.type), work.project?.name].filter(Boolean).join(' · ');
  const second =
    show === 'published' && work.published_at !== null
      ? br('publishedAt', { x: clock(work.published_at) })
      : workStatusLabel(work.status) + ' · ' + br('edited', { x: clock(work.updated_at) });
  return [first, second];
}

/** One work as a row: picture, title (two lines at most), two quiet lines, a chevron. */
export function WorkRow(props: {
  work: BotWork;
  show: 'published' | 'status';
  onPress: (work: BotWork) => void;
  last?: boolean;
  end?: React.ReactNode;
}): React.JSX.Element {
  const c = useCardColors();
  const [kind, when] = workLines(props.work, props.show);
  const title = props.work.title === '' ? br('untitledWork') : props.work.title;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, kind, when].join(' · ')}
      onPress={() => {
        props.onPress(props.work);
      }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? 'rgba(120,120,128,0.08)' : 'transparent' },
        props.last === true ? null : { borderBottomColor: c.line, borderBottomWidth: c.hair },
      ]}
    >
      <WorkCover work={props.work} />
      <View style={styles.rowText}>
        <Text numberOfLines={2} style={[styles.rowTitle, { color: c.ink }]}>
          {title}
        </Text>
        <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
          {kind}
        </Text>
        <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
          {when}
        </Text>
      </View>
      {props.end ?? <SymbolIcon name="chevron.right" size={13} color={c.ink3} />}
    </Pressable>
  );
}

/** One work, shown large: a wide picture over its title and lines. */
function BigWork(props: {
  work: BotWork;
  show: 'published' | 'status';
  onPress: (work: BotWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  const [kind, when] = workLines(props.work, props.show);
  const title = props.work.title === '' ? br('untitledWork') : props.work.title;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, kind, when].join(' · ')}
      onPress={() => {
        props.onPress(props.work);
      }}
    >
      <WorkCover work={props.work} wide />
      <View style={[styles.row, { minHeight: 0 }]}>
        <View style={styles.rowText}>
          <Text numberOfLines={2} style={[styles.rowTitle, { color: c.ink }]}>
            {title}
          </Text>
          <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
            {kind}
          </Text>
          <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
            {when}
          </Text>
        </View>
        <SymbolIcon name="chevron.right" size={13} color={c.ink3} />
      </View>
    </Pressable>
  );
}

/** A list of works: one large, else the first five, the rest behind 「看全部 n 件」. */
export function WorksCard(props: {
  works: readonly BotWork[];
  total: number;
  show: 'published' | 'status';
  onPress: (work: BotWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  const [expanded, setExpanded] = useState(false);
  const { shown, canExpand } = visibleWorks(props.works, expanded);
  const only = props.works[0];
  if (props.works.length === 1 && props.total <= 1 && only !== undefined && only.cover !== null)
    return (
      <Card>
        <BigWork work={only} show={props.show} onPress={props.onPress} />
      </Card>
    );
  return (
    <Card>
      {shown.map((work, i) => (
        <WorkRow
          key={work.id}
          work={work}
          show={props.show}
          onPress={props.onPress}
          last={i === shown.length - 1 && !canExpand}
        />
      ))}
      {canExpand && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => {
            setExpanded((v) => !v);
          }}
          style={[styles.more, { borderTopColor: c.line, borderTopWidth: c.hair }]}
        >
          <Text style={[styles.moreText, { color: c.accent }]}>
            {expanded
              ? br('showLess')
              : br('seeAll', { n: Math.max(props.total, props.works.length) })}
          </Text>
        </Pressable>
      )}
    </Card>
  );
}

/** A few figures in a row, each from a tool result. */
export function StatsCard(props: { card: BotCardOf<'stats'> }): React.JSX.Element {
  const c = useCardColors();
  return (
    <View
      accessible
      accessibilityLabel={props.card.rows.map((r) => r.name + ' ' + r.text).join('，')}
      style={[styles.card, styles.stats, { borderColor: c.line, backgroundColor: c.surface }]}
    >
      {props.card.rows.map((row) => (
        <View key={row.name} style={styles.stat}>
          <Text style={[styles.statValue, { color: c.ink }]}>{row.text}</Text>
          <Text style={[styles.statLabel, { color: c.ink2 }]}>{row.name}</Text>
        </View>
      ))}
    </View>
  );
}

/** Groups: a name, a bar as long as its share, and how many. */
export function GroupsCard(props: {
  card: BotCardOf<'groups'>;
  onRow: (title: string, workIds: readonly string[]) => void;
}): React.JSX.Element {
  const c = useCardColors();
  const rows = props.card.rows.filter((r) => r.count > 0);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <Card>
      {rows.map((row, i) => (
        <Pressable
          key={row.name + String(i)}
          accessibilityRole="button"
          accessibilityLabel={row.name + ' ' + br('groupCount', { n: row.count })}
          disabled={row.work_ids.length === 0}
          onPress={() => {
            props.onRow(row.name, row.work_ids);
          }}
          style={[
            styles.plain,
            i === rows.length - 1 ? null : { borderBottomColor: c.line, borderBottomWidth: c.hair },
          ]}
        >
          <Text numberOfLines={1} style={[styles.groupName, { color: c.ink }]}>
            {row.name}
          </Text>
          <View style={[styles.bar, { backgroundColor: c.fill }]}>
            <View
              style={[
                styles.barFill,
                { backgroundColor: c.accent, width: `${(row.count / max) * 100}%` },
              ]}
            />
          </View>
          <Text style={[styles.count, { color: c.ink2 }]}>{row.count}</Text>
          {row.work_ids.length > 0 && <SymbolIcon name="chevron.right" size={13} color={c.ink3} />}
        </Pressable>
      ))}
    </Card>
  );
}

/** Projects with when they were last touched. */
export function DatesCard(props: {
  card: BotCardOf<'dates'>;
  onRow: (title: string, workIds: readonly string[]) => void;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <Card>
      {props.card.rows.map((row, i) => (
        <Pressable
          key={row.id}
          accessibilityRole="button"
          disabled={row.work_ids.length === 0}
          onPress={() => {
            props.onRow(row.name, row.work_ids);
          }}
          style={[
            styles.plain,
            i === props.card.rows.length - 1
              ? null
              : { borderBottomColor: c.line, borderBottomWidth: c.hair },
          ]}
        >
          <Text numberOfLines={2} style={[styles.groupName, styles.flex, { color: c.ink }]}>
            {row.name}
          </Text>
          <Text style={[styles.rowNote, { color: c.ink2 }]}>
            {row.last_at === null ? '' : whenDays(row.last_at, getLocale())}
          </Text>
          {row.work_ids.length > 0 && <SymbolIcon name="chevron.right" size={13} color={c.ink3} />}
        </Pressable>
      ))}
    </Card>
  );
}

/** Plain rows of a name, an optional line under it and something at the end. */
export function ListCard(props: {
  icon?: React.ComponentProps<typeof SymbolIcon>['name'];
  rows: readonly { key: string; title: string; sub?: string; end?: string }[];
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <Card>
      {props.rows.map((row, i) => (
        <View
          key={row.key}
          accessible
          style={[
            styles.plain,
            i === props.rows.length - 1
              ? null
              : { borderBottomColor: c.line, borderBottomWidth: c.hair },
          ]}
        >
          {props.icon !== undefined && <SymbolIcon name={props.icon} size={15} color={c.ink3} />}
          <View style={styles.rowText}>
            <Text numberOfLines={3} style={[styles.groupName, { color: c.ink }]}>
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
        </View>
      ))}
    </Card>
  );
}

/** Where the answer came from: one line that opens the list, each source opens its page. */
export function SourcesCard(props: {
  card: BotCardOf<'sources'>;
  /** A `[n]` in the reply was tapped: open the list and mark source n. */
  focus?: { n: number; tick: number } | null;
}): React.JSX.Element {
  const c = useCardColors();
  const [open, setOpen] = useState(false);
  const focus = props.focus ?? null;
  useEffect(() => {
    if (focus !== null) setOpen(true);
  }, [focus]);
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          setOpen((v) => !v);
        }}
        style={styles.plain}
      >
        <SymbolIcon name="link" size={15} color={c.ink2} />
        <Text style={[styles.groupName, styles.flex, { color: c.ink }]}>
          {br('sources')} {props.card.items.length}
        </Text>
        <Text numberOfLines={1} style={[styles.rowNote, styles.sites, { color: c.ink2 }]}>
          {[...new Set(props.card.items.map((s) => s.site))].join('、')}
        </Text>
        <SymbolIcon name={open ? 'chevron.up' : 'chevron.down'} size={13} color={c.ink3} />
      </Pressable>
      {open &&
        props.card.items.map((item) => (
          <Pressable
            key={item.n}
            accessibilityRole="link"
            accessibilityLabel={item.title + ' · ' + item.site}
            accessibilityState={{ selected: focus?.n === item.n }}
            onPress={() => {
              void Linking.openURL(item.url);
            }}
            style={[
              styles.plain,
              { borderTopColor: c.line, borderTopWidth: c.hair },
              focus?.n === item.n ? { backgroundColor: c.fill } : null,
            ]}
          >
            <Text
              style={[
                styles.num,
                { color: c.ink2, backgroundColor: focus?.n === item.n ? c.surface : c.fill },
              ]}
            >
              {item.n}
            </Text>
            <View style={styles.rowText}>
              <Text numberOfLines={2} style={[styles.groupName, { color: c.ink }]}>
                {item.title}
              </Text>
              <Text numberOfLines={1} style={[styles.rowNote, { color: c.ink2 }]}>
                {item.site} · {br('readAt', { x: clock(item.read_at) })}
              </Text>
            </View>
            <SymbolIcon name="arrow.up.right" size={13} color={c.ink3} />
          </Pressable>
        ))}
    </Card>
  );
}

const DID_ICON = {
  ok: 'checkmark',
  undone: 'arrow.uturn.backward',
  fail: 'exclamationmark.triangle',
  todo: 'circle.dashed',
} as const satisfies Record<DidState, string>;

export interface DidRow {
  key: string;
  state: DidState;
  name: string;
  note: string;
  actions: readonly DidAction[];
  change: BotChange;
}

/** What was done, one line each; every line can be viewed, undone or retried on its own. */
export function DidCard(props: {
  work: BotWork | null;
  rows: readonly DidRow[];
  onOpenWork: (work: BotWork) => void;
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
  const tint = (state: DidState): string =>
    state === 'ok' ? c.good : state === 'fail' ? c.warn : c.ink3;
  return (
    <Card>
      {props.work !== null && (
        <WorkRow work={props.work} show="status" onPress={props.onOpenWork} />
      )}
      {props.rows.map((row, i) => (
        <View
          key={row.key}
          style={[
            styles.did,
            i === props.rows.length - 1
              ? null
              : { borderBottomColor: c.line, borderBottomWidth: c.hair },
          ]}
        >
          <SymbolIcon name={DID_ICON[row.state]} size={15} color={tint(row.state)} />
          <View style={styles.didText}>
            <Text style={[styles.didName, { color: c.ink }]}>{row.name}</Text>
            {row.note !== '' && (
              <Text style={[styles.rowNote, { color: row.state === 'fail' ? c.warn : c.ink2 }]}>
                {row.note}
              </Text>
            )}
            {row.actions.length > 0 && (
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
            )}
          </View>
        </View>
      ))}
    </Card>
  );
}

const ASK_ICON = {
  reminder: 'bell',
  memory: 'sparkles',
  batch: 'tag',
  trash: 'trash',
  wechat_draft: 'square.and.arrow.up',
  generate_image: 'photo',
  scheduled_work: 'clock',
  other: 'square.and.pencil',
} as const;

/** Everything that asks first: what it is about, what it does, what it costs. */
/** The places a text changes, old above new; a long list scrolls inside the card. */
function ChangeList(props: {
  changes: readonly string[];
  notes: readonly string[];
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View>
      <ScrollView
        nestedScrollEnabled
        style={styles.changeScroll}
        contentContainerStyle={styles.changeList}
        showsVerticalScrollIndicator
      >
        {props.changes.map((line, i) => {
          const [before = '', after] = line.split('\n→');
          const parts = changeParts(line);
          if (parts !== null) {
            return (
              <View
                key={String(i) + line}
                accessible
                style={[styles.changeItem, { backgroundColor: c.fill }]}
              >
                <Text style={[styles.changeNew, { color: c.ink2 }]}>
                  {parts.map((part, k) => (
                    <Text
                      key={String(k)}
                      style={
                        part.op === 'removed'
                          ? { color: c.warn, textDecorationLine: 'line-through' }
                          : part.op === 'added'
                            ? { color: c.good, fontWeight: '600' }
                            : { color: c.ink2 }
                      }
                    >
                      {part.text}
                    </Text>
                  ))}
                </Text>
              </View>
            );
          }
          return (
            <View
              key={String(i) + line}
              accessible
              style={[styles.changeItem, { backgroundColor: c.fill }]}
            >
              <Text style={[styles.changeOld, { color: c.ink2 }]}>{before}</Text>
              {after !== undefined && (
                <Text style={[styles.changeNew, { color: c.ink }]}>{'→' + after}</Text>
              )}
            </View>
          );
        })}
      </ScrollView>
      {props.notes.map((note) => (
        <Text key={note} style={[styles.changeNote, { color: c.ink2 }]}>
          {note}
        </Text>
      ))}
    </View>
  );
}

export function ConfirmCard(props: {
  action: keyof typeof ASK_ICON;
  head: string;
  what: string;
  rows: readonly { label: string; value: string; strikePrefix?: string }[];
  /** Optional inline editor rendered in place of `rows` (e.g. scheduled_work inline edit). */
  editor?: React.ReactNode;
  /** Places a text changes, `「old」\n→「new」` each; may be long, so they scroll. */
  changes?: readonly string[];
  /** Plain lines after the places: 「另外還有 3 處沒有列出」. */
  notes?: readonly string[];
  main: string;
  mainDisabled?: boolean;
  expired?: boolean;
  /** The second button when it is not 更改 (an applied change: 打開作品). */
  editLabel?: string;
  /** Already done: the head says so, the details stay, and only change / take back remain. */
  done?: boolean;
  skipLabel?: string;
  onMain: () => void;
  onEdit: () => void;
  onSkip?: () => void;
}): React.JSX.Element {
  const c = useCardColors();
  const expired = props.expired === true;
  const stack = PixelRatio.getFontScale() > 1.4;
  return (
    <View
      accessibilityLabel={props.head}
      style={[styles.card, styles.ask, { borderColor: c.line, backgroundColor: c.surface }]}
    >
      <View style={styles.askHead}>
        <SymbolIcon
          name={
            expired
              ? 'exclamationmark.circle'
              : props.done === true
                ? 'checkmark.circle'
                : ASK_ICON[props.action]
          }
          size={16}
          color={c.ink2}
        />
        <Text style={[styles.askHeadText, { color: c.ink2 }]}>
          {expired ? br('expired') : props.head}
        </Text>
      </View>
      <Text style={[styles.askWhat, { color: c.ink }]}>{props.what}</Text>
      {!expired && props.editor !== undefined
        ? props.editor
        : !expired &&
          props.rows.map((row) => (
            <View key={row.label} style={styles.askRow}>
              <Text style={[styles.askLabel, { color: c.ink2 }]}>{row.label}</Text>
              <Text style={[styles.askValue, { color: c.ink }]}>
                {row.strikePrefix !== undefined && row.strikePrefix !== '' && (
                  <Text style={{ color: c.ink3, textDecorationLine: 'line-through' }}>
                    {row.strikePrefix}{' '}
                  </Text>
                )}
                {row.value}
              </Text>
            </View>
          ))}
      {!expired && props.changes !== undefined && props.changes.length > 0 && (
        <ChangeList changes={props.changes} notes={props.notes ?? []} />
      )}
      {!expired && (
        <View style={[styles.askFoot, stack && styles.askFootStack]}>
          {props.done !== true && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: props.mainDisabled === true }}
              disabled={props.mainDisabled}
              onPress={props.onMain}
              style={[
                styles.askBtn,
                styles.askMain,
                stack && styles.askBtnStack,
                { backgroundColor: c.ink, opacity: props.mainDisabled === true ? 0.45 : 1 },
              ]}
            >
              <Text style={[styles.askBtnText, { color: c.surface }]}>{props.main}</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={props.onEdit}
            style={[styles.askBtn, stack && styles.askBtnStack, { backgroundColor: c.fill }]}
          >
            <Text style={[styles.askBtnText, { color: c.ink }]}>
              {props.editLabel ?? br('edit')}
            </Text>
          </Pressable>
          {props.onSkip !== undefined && (
            <Pressable
              accessibilityRole="button"
              onPress={props.onSkip}
              style={[styles.askBtn, stack && styles.askBtnStack, { backgroundColor: c.fill }]}
            >
              <Text style={[styles.askBtnText, { color: c.ink }]}>
                {props.skipLabel ?? br('notNow')}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/** A choice between works: one tap picks, and the picked one keeps its check. */
export function ChoicesCard(props: {
  works: readonly BotWork[];
  picked: string | null;
  onPick: (work: BotWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View
      accessibilityRole="radiogroup"
      style={[styles.card, { borderColor: c.line, backgroundColor: c.surface }]}
    >
      {props.works.map((work, i) => (
        <View
          key={work.id}
          style={{ opacity: props.picked !== null && props.picked !== work.id ? 0.5 : 1 }}
        >
          <WorkRow
            work={work}
            show="status"
            last={i === props.works.length - 1}
            onPress={(w) => {
              if (props.picked === null) props.onPick(w);
            }}
            end={
              props.picked === work.id ? (
                <SymbolIcon name="checkmark" size={16} color={c.accent} />
              ) : (
                <View style={{ width: 13 }} />
              )
            }
          />
        </View>
      ))}
    </View>
  );
}

/** The changed passages of one work: what stayed, what went (struck), what came (marked). */
export function DiffBlock(props: {
  parts: readonly { op: 'same' | 'removed' | 'added'; text: string }[];
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <Text
      selectable
      style={{ padding: 16, paddingTop: 8, fontSize: 15, lineHeight: 23, color: c.ink }}
    >
      {props.parts.map((part, i) => (
        <Text
          key={String(i)}
          style={
            part.op === 'removed'
              ? { color: c.warn, textDecorationLine: 'line-through' }
              : part.op === 'added'
                ? { color: c.good, fontWeight: '600' }
                : { color: c.ink2 }
          }
        >
          {part.text}
        </Text>
      ))}
    </Text>
  );
}

export function DiffCard(props: {
  work: BotWork;
  summary: string;
  parts: readonly { op: 'same' | 'removed' | 'added'; text: string }[];
  /** 撤銷 or 重做 while it works, else the work's history. */
  actions: readonly DidAction[];
  onAct: (action: DidAction) => void;
  onOpenWork: (work: BotWork) => void;
}): React.JSX.Element {
  const c = useCardColors();
  const label = { undo: br('undo'), redo: br('redo'), history: br('openHistory') } as const;
  return (
    <Card>
      <WorkRow work={props.work} show="status" onPress={props.onOpenWork} last />
      <Text style={[styles.rowNote, { paddingHorizontal: 16, paddingTop: 10, color: c.ink2 }]}>
        {props.summary}
      </Text>
      <DiffBlock parts={props.parts} />
      <View style={[styles.cardBtns, { borderTopColor: c.line, borderTopWidth: c.hair }]}>
        {props.actions.map((action) =>
          action === 'undo' || action === 'redo' || action === 'history' ? (
            <PillButton
              key={action}
              label={label[action]}
              onPress={() => {
                props.onAct(action);
              }}
            />
          ) : null,
        )}
        <PillButton
          label={br('openWork')}
          onPress={() => {
            props.onOpenWork(props.work);
          }}
        />
      </View>
    </Card>
  );
}

/** The prototype's quiet gray button of a card. */
export function PillButton(props: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: c.fill, opacity: props.disabled === true ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[styles.pillText, { color: c.ink }]}>{props.label}</Text>
    </Pressable>
  );
}

/** One work as a card of its own: picture, title, lines (the platforms card, the edit card). */
export function WorkCard(props: {
  work: BotWork;
  show: 'published' | 'status';
  onPress: (work: BotWork) => void;
}): React.JSX.Element {
  return (
    <Card>
      <WorkRow work={props.work} show={props.show} onPress={props.onPress} last />
    </Card>
  );
}

/**
 * A brief the Mac wrote by its own rules: the works it is about, each with what can be done
 * from here (標為已發布, then 撤銷).
 */
export function BriefCard(props: {
  works: readonly BotWork[];
  canMark: boolean;
  marked: Readonly<Record<string, string>>;
  busy: string | null;
  onPress: (work: BotWork) => void;
  onMark: (work: BotWork) => void;
  onUnmark: (work: BotWork) => void;
  canMute?: boolean;
  muted?: boolean;
  muteBusy?: boolean;
  muteLabel?: string;
  mutedText?: string;
  settingsLabel?: string;
  onMute?: () => void;
  onUnmute?: () => void;
  onOpenSettings?: () => void;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <Card>
      {props.works.map((work, i) => {
        const done = work.id in props.marked;
        const shown: BotWork = done
          ? { ...work, status: 'published', published_at: props.marked[work.id] ?? work.updated_at }
          : work;
        return (
          <View
            key={work.id}
            style={
              i === props.works.length - 1
                ? null
                : { borderBottomColor: c.line, borderBottomWidth: c.hair }
            }
          >
            <WorkRow
              work={shown}
              show={done ? 'published' : 'status'}
              onPress={props.onPress}
              last
            />
            {props.canMark && (
              <View style={styles.briefAct}>
                <PillButton
                  label={done ? br('undo') : br('markPublished')}
                  disabled={props.busy === work.id}
                  onPress={() => {
                    if (done) props.onUnmark(work);
                    else props.onMark(work);
                  }}
                />
              </View>
            )}
          </View>
        );
      })}
      {props.canMute === true && (
        <View style={[styles.briefFoot, { borderTopColor: c.line, borderTopWidth: c.hair }]}>
          {props.muted !== true ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: props.muteBusy === true }}
              disabled={props.muteBusy}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 10 }}
              onPress={props.onMute}
              style={({ pressed }) => [
                styles.briefFootBtn,
                { opacity: props.muteBusy === true ? 0.45 : pressed ? 0.6 : 1 },
              ]}
            >
              <Text style={[styles.briefFootQuiet, { color: c.ink2 }]}>
                {props.muteLabel ?? br('mute')}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.briefMutedRow}>
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.briefMutedText, { color: c.ink2 }]}
              >
                {props.mutedText}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: props.muteBusy === true }}
                disabled={props.muteBusy}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                onPress={props.onUnmute}
                style={({ pressed }) => [
                  styles.briefFootBtn,
                  { opacity: props.muteBusy === true ? 0.45 : pressed ? 0.6 : 1 },
                ]}
              >
                <Text style={[styles.briefFootAct, { color: c.accent }]}>{br('undo')}</Text>
              </Pressable>
              {props.onOpenSettings !== undefined && (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={props.onOpenSettings}
                  style={({ pressed }) => [styles.briefFootBtn, { opacity: pressed ? 0.6 : 1 }]}
                >
                  <Text style={[styles.briefFootQuiet, { color: c.ink2 }]}>
                    {props.settingsLabel}
                  </Text>
                </Pressable>
              )}
            </View>
          )}
        </View>
      )}
    </Card>
  );
}

/** What to say next: up to three, tapping one sends it. */
export function NextChips(props: {
  items: readonly string[];
  onPick: (text: string) => void;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View style={styles.next}>
      {props.items.map((text) => (
        <Pressable
          key={text}
          accessibilityRole="button"
          onPress={() => {
            props.onPick(text);
          }}
          style={({ pressed }) => [
            styles.nextChip,
            { borderColor: c.line, opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <Text style={[styles.nextText, { color: c.ink }]}>{text}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: {
    alignSelf: 'stretch',
    borderWidth: 0.5,
    borderRadius: 20,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, padding: 12 },
  cover: {
    width: 64,
    height: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  coverWide: {
    width: '100%',
    aspectRatio: 16 / 9,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 16, fontWeight: '500', lineHeight: 22 },
  rowNote: { fontSize: 13, lineHeight: 18 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 15, fontWeight: '500' },
  plain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  groupName: { fontSize: 15, lineHeight: 21 },
  bar: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  count: { minWidth: 36, textAlign: 'right', fontSize: 15, fontVariant: ['tabular-nums'] },
  sites: { flexShrink: 1, maxWidth: '40%' },
  num: {
    width: 22,
    height: 22,
    borderRadius: 11,
    overflow: 'hidden',
    textAlign: 'center',
    lineHeight: 22,
    fontSize: 12,
  },
  stats: { flexDirection: 'row', padding: 14, gap: 12 },
  stat: { flex: 1, gap: 2 },
  statValue: { fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 13 },
  cardBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 12, paddingLeft: 16 },
  pill: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: { fontSize: 15, fontWeight: '600' },
  briefAct: { flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 12 },
  briefFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  briefMutedRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 14,
  },
  briefMutedText: { fontSize: 14, lineHeight: 20 },
  briefFootBtn: { minHeight: 28, justifyContent: 'center' },
  briefFootAct: { fontSize: 14, fontWeight: '600' },
  briefFootQuiet: { fontSize: 14, fontWeight: '500' },
  did: { flexDirection: 'row', gap: 12, padding: 12, paddingLeft: 16 },
  didText: { flex: 1, gap: 2 },
  didName: { fontSize: 16, fontWeight: '500' },
  didActs: { flexDirection: 'row', gap: 18, marginTop: 4 },
  didAct: { minHeight: 28, justifyContent: 'center' },
  didActText: { fontSize: 15, fontWeight: '600' },
  ask: { padding: 16, gap: 6 },
  askHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  askHeadText: { fontSize: 15 },
  askWhat: { fontSize: 17, fontWeight: '600', lineHeight: 23 },
  askRow: { flexDirection: 'row', gap: 12 },
  changeScroll: { maxHeight: 280, marginTop: 4 },
  changeList: { gap: 8 },
  changeItem: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  changeOld: { fontSize: 14, lineHeight: 20 },
  changeNew: { fontSize: 15, lineHeight: 21, fontWeight: '500' },
  changeNote: { fontSize: 13, lineHeight: 18, marginTop: 6 },
  askLabel: { minWidth: 36, fontSize: 15 },
  askValue: { flex: 1, fontSize: 15, lineHeight: 21 },
  askFoot: { flexDirection: 'row', alignItems: 'stretch', gap: 8, marginTop: 8 },
  // Large accessibility text cannot fit three buttons in a row: stack them full width.
  askFootStack: { flexDirection: 'column' },
  askBtnStack: { flex: 0, flexGrow: 0, paddingVertical: 10 },
  askBtn: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  askMain: { flex: 1.4 },
  askBtnText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  next: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  nextChip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderWidth: 0.5,
    borderRadius: 20,
    justifyContent: 'center',
  },
  nextText: { fontSize: 15 },
});
