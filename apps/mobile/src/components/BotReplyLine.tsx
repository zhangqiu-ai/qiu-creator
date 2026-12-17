import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { br } from '../i18n/botReply';
import { useTheme } from '../theme/theme';

/**
 * One line in the reply bubble that says what happened and offers the next move: 「這次沒能回答
 * 重試」 or 「已停止 重新問」. What went wrong in technical terms stays behind 「查看技術細節」, so
 * the line itself never shows an error code.
 */
export function BotReplyLine(props: {
  kind: 'failed' | 'stopped';
  /** The next move's label override (a stopped reply with something said says 繼續). */
  actionLabel?: string;
  onAction: () => void;
  actionDisabled?: boolean;
  /** Technical lines (steps, codes); empty hides the disclosure. */
  details?: readonly string[];
  /** The accessibility name of the action, naming the message it acts on. */
  actionA11y?: string;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const [open, setOpen] = useState(false);
  const details = props.details ?? [];
  const label = props.actionLabel ?? (props.kind === 'failed' ? br('retry') : br('askAgain'));
  return (
    <View style={styles.wrap}>
      <View style={styles.line}>
        <Text
          accessibilityRole={props.kind === 'failed' ? 'alert' : 'text'}
          style={[styles.text, { color: props.kind === 'failed' ? colors.ink : colors.ink2 }]}
        >
          {props.kind === 'failed' ? br('failed') : br('stopped')}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.actionA11y ?? label}
          accessibilityState={{ disabled: props.actionDisabled === true }}
          disabled={props.actionDisabled === true}
          hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          onPress={props.onAction}
          style={({ pressed }) => ({
            minHeight: 32,
            justifyContent: 'center',
            opacity: props.actionDisabled === true ? 0.4 : pressed ? 0.6 : 1,
          })}
        >
          <Text style={[styles.action, { color: colors.accent }]}>{label}</Text>
        </Pressable>
      </View>
      {details.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={{ top: 8, bottom: 8 }}
          onPress={() => {
            setOpen((value) => !value);
          }}
        >
          <Text style={[styles.small, { color: colors.ink3 }]}>
            {open ? br('techHide') : br('techShow')}
          </Text>
        </Pressable>
      )}
      {open &&
        details.map((line, i) => (
          <Text key={String(i) + line} selectable style={[styles.detail, { color: colors.ink3 }]}>
            {line}
          </Text>
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  text: { fontSize: 16, lineHeight: 22 },
  action: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18 },
  detail: { fontSize: 12.5, lineHeight: 17 },
});
