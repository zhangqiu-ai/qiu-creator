import React, { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { br } from '../i18n/botReply';
import type { WaitLine } from '../lib/botWait';
import { useWaitLine } from '../lib/useWaitLine';
import { chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import { BotMascotAvatar } from './BotMascotAvatar';

const LINE_KEY = {
  thinking: 'thinking',
  still: 'waitStill',
  many: 'waitMany',
  long: 'waitLong',
} as const satisfies Record<WaitLine, 'thinking' | 'waitStill' | 'waitMany' | 'waitLong'>;

/**
 * Where the answer will appear, the Bot waits as itself: it breathes, looks around and blinks
 * (BotMascotAvatar, which holds still under Reduce Motion). Nothing counts and nothing spins.
 * The first eight seconds say nothing; then one short line.
 */
export function BotWaitBubble(props: {
  /** When the wait began, ms since epoch; the moment it appeared when not given. */
  since?: number;
  many?: boolean;
}): React.JSX.Element {
  const { theme } = useTheme();
  const chat = chatPalette(theme.isDark);
  const appeared = useRef(Date.now());
  const line = useWaitLine(props.since ?? appeared.current, props.many === true);
  const words = line === null ? null : br(LINE_KEY[line]);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={words ?? br('thinking')}
      style={[styles.bubble, { backgroundColor: chat.assistantBubble }]}
    >
      <BotMascotAvatar size={34} busy interactive={false} dimensional={false} />
      {words !== null && (
        <Text style={[styles.words, { color: theme.colors.ink2 }]} numberOfLines={2}>
          {words}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 24,
    borderCurve: 'continuous',
    maxWidth: '92%',
  },
  words: {
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
    paddingRight: 6,
  },
});
