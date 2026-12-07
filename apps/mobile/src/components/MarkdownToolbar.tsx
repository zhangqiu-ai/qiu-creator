import React from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { hapticLight, hapticSelection } from '../lib/haptics';
import type { MarkdownFormatAction } from '../lib/markdownFormatting';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface MarkdownToolbarProps {
  onApplyFormat: (action: MarkdownFormatAction) => void;
  onInsertImage: () => void;
  onOpenAiImage: () => void;
  onDismissKeyboard?: () => void;
}

interface FormatItem {
  action: MarkdownFormatAction;
  label: string;
  accessibilityLabel: string;
  bold?: boolean;
}

const FORMAT_ITEMS: readonly FormatItem[] = [
  { action: 'h1', label: 'H1', accessibilityLabel: '一級標題', bold: true },
  { action: 'h2', label: 'H2', accessibilityLabel: '二級標題', bold: true },
  { action: 'bold', label: '粗體', accessibilityLabel: '粗體', bold: true },
  { action: 'quote', label: '引用', accessibilityLabel: '引用區塊' },
  { action: 'list', label: '清單', accessibilityLabel: '項目清單' },
];

export function MarkdownToolbar({
  onApplyFormat,
  onInsertImage,
  onOpenAiImage,
  onDismissKeyboard,
}: MarkdownToolbarProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, v2 } = theme;

  const handleDismiss = () => {
    hapticLight();
    if (onDismissKeyboard !== undefined) {
      onDismissKeyboard();
    } else {
      Keyboard.dismiss();
    }
  };

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.line,
          borderTopWidth: theme.hairline,
        },
      ]}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.scrollContent}
        style={styles.scroll}
      >
        {FORMAT_ITEMS.map((item) => (
          <Pressable
            key={item.action}
            onPress={() => {
              hapticSelection();
              onApplyFormat(item.action);
            }}
            accessibilityRole="button"
            accessibilityLabel={item.accessibilityLabel}
            style={({ pressed }) => [
              styles.chip,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
                opacity: pressed ? 0.72 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            <Text
              style={[
                styles.chipText,
                {
                  color: colors.ink,
                  fontWeight: item.bold ? '700' : '600',
                },
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        ))}

        <Pressable
          onPress={() => {
            hapticLight();
            onInsertImage();
          }}
          accessibilityRole="button"
          accessibilityLabel="插入圖片"
          style={({ pressed }) => [
            styles.chip,
            {
              backgroundColor: colors.accentSoft,
              borderColor: `${colors.accent}33`,
              borderWidth: theme.hairline,
              opacity: pressed ? 0.72 : 1,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            },
          ]}
        >
          <SymbolIcon name="photo.on.rectangle.angled" size={13} color={colors.accent} />
          <Text style={[styles.chipText, { color: colors.accent, fontWeight: '600' }]}>
            插入圖片
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            hapticLight();
            onOpenAiImage();
          }}
          accessibilityRole="button"
          accessibilityLabel="AI 配圖"
          style={({ pressed }) => [
            styles.chip,
            {
              backgroundColor: `${v2.accentAi}1A`,
              borderColor: `${v2.accentAi}40`,
              borderWidth: theme.hairline,
              opacity: pressed ? 0.72 : 1,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            },
          ]}
        >
          <SymbolIcon name="sparkles" size={13} color={v2.accentAi} weight="semibold" />
          <Text style={[styles.chipText, { color: v2.accentAi, fontWeight: '600' }]}>AI 配圖</Text>
        </Pressable>
      </ScrollView>

      <View style={[styles.divider, { backgroundColor: colors.line, width: theme.hairline }]} />

      <Pressable
        onPress={handleDismiss}
        accessibilityRole="button"
        accessibilityLabel="收起鍵盤"
        style={({ pressed }) => [
          styles.dismissBtn,
          {
            backgroundColor: colors.sunken,
            borderColor: colors.line,
            borderWidth: theme.hairline,
            opacity: pressed ? 0.72 : 1,
            transform: [{ scale: pressed ? 0.95 : 1 }],
          },
        ]}
      >
        <SymbolIcon
          name="keyboard.chevron.compact.down"
          size={16}
          color={colors.ink2}
          weight="medium"
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingRight: 10,
    gap: 8,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingLeft: 12,
    paddingRight: 4,
    gap: 6,
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 11,
    minHeight: 34,
    borderRadius: 9,
  },
  chipText: {
    fontSize: 13,
    letterSpacing: -0.1,
  },
  divider: {
    height: 22,
  },
  dismissBtn: {
    width: 36,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
