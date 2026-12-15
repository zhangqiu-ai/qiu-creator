import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { chatPalette } from '../theme/chatPalette';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

/**
 * A message's whole text in a sheet, selectable freely: the system's handles and its Copy
 * bubble do the rest (the bubble in the chat is not selectable, so its long press is the menu).
 */
export function SelectTextSheet({
  text,
  title,
  onClose,
}: {
  text: string | null;
  title: string;
  onClose: () => void;
}): React.JSX.Element {
  const {
    theme: { isDark, colors },
  } = useTheme();
  const insets = useSafeAreaInsets();
  const chat = chatPalette(isDark);
  return (
    <Modal
      visible={text !== null}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.page, { backgroundColor: colors.bg }]}>
        <View style={styles.bar}>
          <Text accessibilityRole="header" style={[styles.title, { color: chat.assistantText }]}>
            {title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            hitSlop={10}
            onPress={onClose}
            style={styles.close}
          >
            <SymbolIcon name="xmark" size={16} color={chat.icon} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 24 }}>
          <Text selectable style={[styles.body, { color: chat.assistantText }]}>
            {text ?? ''}
          </Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  title: { fontSize: 17, fontWeight: '600' },
  close: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: 17, lineHeight: 26 },
});
