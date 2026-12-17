import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { af } from '../i18n/aiFill';
import { writeToClipboard } from '../lib/copyField';
import { hapticSuccess } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

const COPIED_MS = 1500;

export interface CopyButtonProps {
  /** What goes on the clipboard; '' turns the button off. */
  text: string;
  /** The words on the button. */
  label: string;
  /** What VoiceOver says, e.g. 「複製標題」. */
  accessibilityLabel: string;
  /** A filled, full-width button (複製全部) instead of the small one. */
  wide?: boolean;
}

/**
 * Copies `text`, then says 已複製 right where the finger was for a moment. A
 * failure says so; nothing is shown as copied that was not.
 */
export function CopyButton(props: CopyButtonProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const off = props.text === '';
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  // The text changed under a "copied" mark: it no longer says what is on the clipboard.
  useEffect(() => {
    setCopied(false);
  }, [props.text]);
  const press = useCallback(() => {
    void writeToClipboard(props.text, Clipboard.setStringAsync).then((result) => {
      if (result === 'copied') {
        hapticSuccess();
        setCopied(true);
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          setCopied(false);
        }, COPIED_MS);
      } else {
        Alert.alert(af('copyFailed'));
      }
    });
  }, [props.text]);
  const tint = copied ? colors.ok : props.wide === true ? colors.onAccent : colors.accent;
  return (
    <Pressable
      onPress={press}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: off }}
      accessibilityValue={copied ? { text: af('copyDone') } : {}}
      hitSlop={props.wide === true ? 0 : { top: 4, bottom: 4, left: 6, right: 6 }}
      style={({ pressed }) => [
        styles.btn,
        props.wide === true ? styles.wide : styles.small,
        {
          backgroundColor: props.wide === true && !copied ? colors.accent : colors.accentSoft,
          opacity: off ? 0.4 : pressed ? 0.7 : 1,
        },
      ]}
    >
      <SymbolIcon name={copied ? 'checkmark' : 'doc.on.doc'} size={14} color={tint} />
      <Text style={[styles.text, { color: tint }]}>{copied ? af('copyDone') : props.label}</Text>
    </Pressable>
  );
}

export interface PublishCopyRow {
  key: string;
  label: string;
  text: string;
}

/**
 * The publish page's copy card: each field with what it holds and 複製, and 複製全部 under
 * them, for pasting into the platform's own app.
 */
export function PublishCopyCard(props: {
  rows: readonly PublishCopyRow[];
  all: string;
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
      <Text style={[styles.cardTitle, { color: colors.ink3 }]}>{af('copyPublishTitle')}</Text>
      {props.rows.map((row) => (
        <View key={row.key} style={styles.row}>
          <View style={styles.rowBody}>
            <Text style={[styles.rowLabel, { color: colors.ink2 }]}>{row.label}</Text>
            <Text
              style={[styles.rowValue, { color: row.text === '' ? colors.ink3 : colors.ink }]}
              numberOfLines={1}
            >
              {row.text === '' ? af('copyEmpty') : row.text}
            </Text>
          </View>
          <CopyButton
            text={row.text}
            label={af('copyBtn')}
            accessibilityLabel={af('copyFieldLabel', { field: row.label })}
          />
        </View>
      ))}
      <CopyButton
        text={props.all}
        label={af('copyAll')}
        accessibilityLabel={af('copyAllLabel')}
        wide
      />
    </View>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
  },
  wide: { alignSelf: 'stretch', marginTop: 4 },
  // 36pt to look at; the hit slop makes the touch area 44pt
  small: { minHeight: 36, borderRadius: 18 },
  text: { fontSize: 14, fontWeight: '600' },
  card: { borderRadius: 18, padding: 16, gap: 4 },
  cardTitle: { fontSize: 13, fontWeight: '600', marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  rowBody: { flex: 1, gap: 2 },
  rowLabel: { fontSize: 13 },
  rowValue: { fontSize: 15 },
});
