import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/theme';
import { af } from '../i18n/aiFill';
import { CopyButton } from './CopyButton';
import { PlatformMark } from './PlatformMark';
import { SymbolIcon } from './SymbolIcon';

export interface AdaptPlatformItem {
  platform: string;
  label: string;
  /** 差 N 項 / 標題超 N 字 / 已填好. */
  status: string;
  /** Something is left to fill: the status is shown as a to-do, not as done. */
  todo: boolean;
}

/** The platform row of the adapt page: icon, name and what is left, equal widths. */
export function AdaptPlatformRow(props: {
  items: readonly AdaptPlatformItem[];
  selected: string;
  onSelect: (platform: string) => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  return (
    <View style={styles.platRow} accessibilityRole="tablist">
      {props.items.map((item) => {
        const on = item.platform === props.selected;
        return (
          <Pressable
            key={item.platform}
            onPress={() => {
              props.onSelect(item.platform);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${item.label}，${item.status}`}
            style={[
              styles.plat,
              {
                backgroundColor: colors.surface,
                borderColor: on ? colors.ink : colors.line,
                borderWidth: on ? 1.5 : StyleSheet.hairlineWidth,
              },
            ]}
          >
            <PlatformMark platform={item.platform} size={24} />
            <Text style={[styles.platName, { color: colors.ink }]} numberOfLines={1}>
              {item.label}
            </Text>
            <Text
              style={[
                styles.platStatus,
                { color: item.todo ? v2.statusWarning : v2.statusSuccess },
              ]}
              numberOfLines={2}
            >
              {item.status}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One field's card: its name, the count at the top right, then the field and its AI button. */
export function AdaptCard(props: {
  label: string;
  counter?: string | undefined;
  counterBad?: boolean | undefined;
  /** 複製 on the card: what it puts on the clipboard and what VoiceOver calls it. */
  copy?: { text: string; read?: () => string; accessibilityLabel: string } | undefined;
  children: React.ReactNode;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: theme.hairline },
      ]}
    >
      <View style={styles.cardHead}>
        <Text style={[styles.cardLabel, { color: colors.ink3 }]}>{props.label}</Text>
        <View style={styles.cardHeadEnd}>
          {props.counter !== undefined && props.counter !== '' && (
            <Text
              style={[
                styles.counter,
                { color: props.counterBad === true ? colors.warn : colors.ink3 },
              ]}
            >
              {props.counter}
            </Text>
          )}
          {props.copy !== undefined && (
            <CopyButton
              text={props.copy.text}
              read={props.copy.read}
              label={af('copyBtn')}
              accessibilityLabel={props.copy.accessibilityLabel}
            />
          )}
        </View>
      </View>
      {props.children}
    </View>
  );
}

/** Tags as # pills. */
export function TagPills(props: { tags: readonly string[] }): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  return (
    <View style={styles.pills}>
      {props.tags.map((tag, i) => (
        <View key={`${tag}-${String(i)}`} style={[styles.pill, { backgroundColor: colors.sunken }]}>
          <Text style={[styles.pillText, { color: colors.ink }]}>#{tag}</Text>
        </View>
      ))}
    </View>
  );
}

/** The full-width 「AI 補齊 N 項」 bar at the bottom: AI purple on the page, never over the content. */
export function AdaptBottomBar(props: {
  label: string;
  disabled: boolean;
  bottomInset: number;
  onPress: () => void;
  /** A run is in progress: the bar says so (spinner, no tap) instead of a line in the page. */
  busyLabel?: string | undefined;
  /** While busy: 「停止」 at the bar's end (absent until the run has something to cancel). */
  onStop?: (() => void) | undefined;
  stopLabel?: string | undefined;
  /** `stopping`: the stop request is out; `failed`: it did not get through (press again). */
  stopState?: 'idle' | 'stopping' | 'failed' | undefined;
  stoppingLabel?: string | undefined;
  stopFailedLabel?: string | undefined;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;
  return (
    <View
      style={[
        styles.bottom,
        {
          backgroundColor: colors.bg,
          borderTopColor: colors.line,
          paddingBottom: Math.max(props.bottomInset, 12),
        },
      ]}
    >
      <Pressable
        onPress={props.onPress}
        disabled={props.disabled}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.bottomBtn,
          {
            backgroundColor: colors.surface,
            borderColor: v2.accentAi,
            opacity: pressed || (props.disabled && props.busyLabel === undefined) ? 0.5 : 1,
          },
        ]}
      >
        {props.busyLabel !== undefined ? (
          <ActivityIndicator size="small" color={v2.accentAi} />
        ) : (
          <SymbolIcon name="sparkles" size={16} color={v2.accentAi} weight="semibold" />
        )}
        <Text style={[styles.bottomText, { color: v2.accentAi }]} numberOfLines={2}>
          {props.stopState === 'failed' ? props.stopFailedLabel : (props.busyLabel ?? props.label)}
        </Text>
        {props.busyLabel !== undefined && props.onStop !== undefined && (
          <Pressable
            onPress={props.stopState === 'stopping' ? undefined : props.onStop}
            accessibilityRole="button"
            hitSlop={10}
            style={styles.stopBtn}
          >
            <Text style={[styles.bottomText, { color: colors.accent }]}>
              {props.stopState === 'stopping' ? props.stoppingLabel : props.stopLabel}
            </Text>
          </Pressable>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  cardHeadEnd: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stopBtn: { marginLeft: 'auto', paddingLeft: 12 },
  platRow: { flexDirection: 'row', gap: 8 },
  plat: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  platName: { fontSize: 14, fontWeight: '600', marginTop: 3 },
  platStatus: { fontSize: 11.5, lineHeight: 15, textAlign: 'center' },
  card: { borderRadius: 16, borderCurve: 'continuous', padding: 16, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  cardLabel: { fontSize: 13 },
  counter: { fontSize: 13, fontVariant: ['tabular-nums'] },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 12, minHeight: 32, borderRadius: 16, justifyContent: 'center' },
  pillText: { fontSize: 14.5 },
  bottom: { paddingHorizontal: 16, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  bottomBtn: {
    minHeight: 50,
    borderRadius: 25,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
  },
  bottomText: { fontSize: 16, fontWeight: '600', flexShrink: 1, textAlign: 'center' },
});
