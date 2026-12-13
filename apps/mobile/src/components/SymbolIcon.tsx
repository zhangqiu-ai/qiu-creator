import { SymbolView, type SFSymbol } from 'expo-symbols';
import React from 'react';
import { Platform, Text, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';

const FALLBACK_GLYPHS: Readonly<Record<string, string>> = {
  house: '⌂',
  'house.fill': '⌂',
  'book.pages': '📖',
  'book.pages.fill': '📖',
  'circle.grid.2x2': '∷',
  'circle.grid.2x2.fill': '∷',
  'doc.text': '📄',
  'doc.text.fill': '📄',
  'photo.on.rectangle.angled': '🖼',
  'photo.fill.on.rectangle.fill': '🖼',
  laptopcomputer: '💻',
  plus: '+',
  magnifyingglass: '⌕',
  sparkles: '✦',
  'checkmark.circle.fill': '✓',
  'exclamationmark.triangle.fill': '!',
  'arrow.uturn.backward': '↩',
  'paperplane.fill': '➤',
  xmark: '✕',
  'chevron.left': '‹',
  'chevron.right': '›',
  folder: '▤',
  'tray.full': '▤',
  'arrow.up.circle.fill': '↑',
  'lock.shield.fill': '🔒',
  'sun.max': '☀',
  moon: '☾',
  'circle.lefthalf.filled': '◐',
  wifi: '◉',
  'arrow.clockwise': '↻',
  'video.fill': '▶',
  'square.and.arrow.up': '↑',
  trash: '⌫',
};

export interface SymbolIconProps {
  name: SFSymbol;
  size?: number;
  color: ColorValue;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  style?: StyleProp<ViewStyle>;
}

export function SymbolIcon({
  name,
  size = 18,
  color,
  weight = 'medium',
  style,
}: SymbolIconProps): React.JSX.Element {
  if (Platform.OS === 'ios') {
    return (
      <SymbolView
        name={name}
        size={size}
        tintColor={color}
        weight={weight}
        resizeMode="scaleAspectFit"
        style={style}
        fallback={
          <Text style={{ fontSize: size * 0.9, color, lineHeight: size * 1.1 }}>
            {FALLBACK_GLYPHS[name] ?? '•'}
          </Text>
        }
      />
    );
  }
  return (
    <Text style={{ fontSize: size * 0.9, color, lineHeight: size * 1.1 }}>
      {FALLBACK_GLYPHS[name] ?? '•'}
    </Text>
  );
}
