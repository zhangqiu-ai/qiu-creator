import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { br } from '../i18n/botReply';
import { useTheme } from '../theme/theme';

/**
 * One line in the reply bubble that says what happened and offers the next move: 「這次沒能回答
 * 重試」 or 「已停止 重新問」. The technical side stays in the message menu (long press), never on
 * the line itself.
 */
export function BotReplyLine(props: {
  kind: 'failed' | 'stopped';
  /** The next move's label override (a stopped reply with something said says 繼續). */
  actionLabel?: string;
  onAction: () => void;
  actionDisabled?: boolean;
  /** The accessibility name of the action, naming the message it acts on. */
  actionA11y?: string;
  /** Sits under the reply text: keeps a gap above. */
  below?: boolean;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const label = props.actionLabel ?? (props.kind === 'failed' ? br('retry') : br('askAgain'));
  return (
    <View style={[styles.wrap, props.below === true && styles.below]}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  below: { marginTop: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  text: { fontSize: 16, lineHeight: 22 },
  action: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18 },
  detail: { fontSize: 12.5, lineHeight: 17 },
});
