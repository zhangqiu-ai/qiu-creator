import React, { createContext, useContext, useMemo } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
} from 'react-native';
import {
  parseInlineSpans,
  parseMarkdownBlocks,
  type InlineSpan,
  type MarkdownBlock,
} from '../lib/markdown';
import { useTheme } from '../theme/theme';

export interface ChatMarkdownTextProps {
  text: string;
  /** Override base text color (defaults to `colors.ink`). */
  color?: string;
  /** Body size in points (15 by default; the conversation pages use 19). Headings follow it. */
  size?: number;
}

const BODY_SIZE = 15;

/**
 * A reply's `[n]` marks become small round numbers that open source n. Only a reply that has
 * sources provides this; everywhere else `[1]` stays plain text.
 */
export const CiteContext = createContext<((n: number) => void) | null>(null);

function CitedText(props: { text: string; size: number }): React.JSX.Element {
  const cite = useContext(CiteContext);
  const { theme } = useTheme();
  if (cite === null) return <>{props.text}</>;
  const parts = props.text.split(/(\[\d{1,2}\])/);
  const dot = Math.round(props.size * 1.15);
  return (
    <>
      {parts.map((part, i) => {
        const m = /^\[(\d{1,2})\]$/.exec(part);
        if (m === null) return <React.Fragment key={i}>{part}</React.Fragment>;
        const n = Number(m[1]);
        return (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={String(n)}
            hitSlop={8}
            onPress={() => {
              cite(n);
            }}
          >
            <View
              style={[
                styles.cite,
                {
                  width: dot,
                  height: dot,
                  borderRadius: dot / 2,
                  backgroundColor: theme.isDark ? 'rgba(255,255,255,0.16)' : 'rgba(60,60,67,0.14)',
                },
              ]}
            >
              <Text
                style={{
                  fontSize: Math.round(props.size * 0.7),
                  fontWeight: '600',
                  color: theme.colors.ink2,
                }}
              >
                {n}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </>
  );
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  default: 'monospace',
});

function renderInlineSpans(
  spans: readonly InlineSpan[],
  baseStyle: TextStyle,
  codeStyle: TextStyle,
  linkColor: string,
): React.ReactNode {
  return spans.map((span, idx) => {
    switch (span.type) {
      case 'bold':
        return (
          <Text key={idx} style={[baseStyle, styles.bold]}>
            {span.text}
          </Text>
        );
      case 'italic':
        return (
          <Text key={idx} style={[baseStyle, styles.italic]}>
            {span.text}
          </Text>
        );
      case 'code':
        return (
          <Text key={idx} style={codeStyle}>
            {` ${span.text} `}
          </Text>
        );
      case 'link':
        return (
          <Text
            key={idx}
            style={[baseStyle, { color: linkColor, textDecorationLine: 'underline' }]}
          >
            {span.text}
          </Text>
        );
      case 'text':
        return <CitedText key={idx} text={span.text} size={baseStyle.fontSize ?? BODY_SIZE} />;
    }
  });
}

/**
 * Lightweight native Markdown renderer tailored for AI Assistant chat bubbles.
 * Supports headings, bold, italic, inline code pills, bullet & numbered lists,
 * blockquotes, and fenced code blocks without any external runtime dependencies.
 */
export function ChatMarkdownText({ text, color, size }: ChatMarkdownTextProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, isDark, hairline } = theme;
  const baseColor = color ?? colors.ink;

  const blocks = useMemo<MarkdownBlock[]>(() => parseMarkdownBlocks(text), [text]);

  const inlineCodeStyle = useMemo<TextStyle>(
    () => ({
      fontFamily: MONO_FONT,
      fontSize: 13.5,
      color: baseColor,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(60, 60, 67, 0.08)',
    }),
    [baseColor, isDark],
  );

  const scale = (size ?? BODY_SIZE) / BODY_SIZE;
  const sized = (style: TextStyle): TextStyle =>
    scale === 1
      ? style
      : {
          ...style,
          fontSize: (style.fontSize ?? BODY_SIZE) * scale,
          lineHeight: Math.round((style.lineHeight ?? 22) * scale),
        };
  const baseTextStyle = useMemo<TextStyle>(
    () => ({
      ...styles.bodyText,
      ...(scale === 1 ? null : { fontSize: BODY_SIZE * scale, lineHeight: Math.round(22 * scale) }),
      color: baseColor,
    }),
    [baseColor, scale],
  );

  if (blocks.length === 0) {
    return <Text style={baseTextStyle}>{text}</Text>;
  }

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => {
        const isFirst = index === 0;
        switch (block.type) {
          case 'heading': {
            const headingStyle: TextStyle =
              block.level === 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3;
            const combinedHeading: TextStyle = { ...sized(headingStyle), color: baseColor };
            return (
              <Text key={index} style={[combinedHeading, !isFirst && styles.headingTopGap]}>
                {renderInlineSpans(
                  parseInlineSpans(block.text),
                  combinedHeading,
                  inlineCodeStyle,
                  colors.accent,
                )}
              </Text>
            );
          }

          case 'paragraph':
            return (
              <Text key={index} style={baseTextStyle}>
                {renderInlineSpans(
                  parseInlineSpans(block.text),
                  baseTextStyle,
                  inlineCodeStyle,
                  colors.accent,
                )}
              </Text>
            );

          case 'list':
            return (
              <View key={index} style={styles.list}>
                {block.items.map((itemText, itemIdx) => (
                  <View key={itemIdx} style={styles.listRow}>
                    <Text
                      style={[
                        sized(styles.listMarker),
                        { color: colors.ink2, fontVariant: ['tabular-nums'] },
                      ]}
                    >
                      {block.ordered ? `${String(itemIdx + 1)}.` : '•'}
                    </Text>
                    <Text style={[baseTextStyle, styles.listItemText]}>
                      {renderInlineSpans(
                        parseInlineSpans(itemText),
                        baseTextStyle,
                        inlineCodeStyle,
                        colors.accent,
                      )}
                    </Text>
                  </View>
                ))}
              </View>
            );

          case 'blockquote':
            return (
              <View
                key={index}
                style={[
                  styles.blockquote,
                  {
                    borderLeftColor: colors.accent,
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.04)'
                      : 'rgba(60, 60, 67, 0.04)',
                  },
                ]}
              >
                <Text style={[styles.blockquoteText, { color: colors.ink2 }]}>
                  {renderInlineSpans(
                    parseInlineSpans(block.text),
                    { ...styles.blockquoteText, color: colors.ink2 },
                    inlineCodeStyle,
                    colors.accent,
                  )}
                </Text>
              </View>
            );

          case 'code':
            return (
              <View
                key={index}
                style={[
                  styles.codeBlock,
                  {
                    backgroundColor: colors.sunken,
                    borderColor: colors.line,
                    borderWidth: hairline,
                  },
                ]}
              >
                {block.language !== '' && (
                  <Text style={[styles.codeLang, { color: colors.ink3 }]}>{block.language}</Text>
                )}
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <Text style={[styles.codeText, { color: baseColor }]}>{block.code}</Text>
                </ScrollView>
              </View>
            );

          case 'rule':
            return (
              <View
                key={index}
                style={[styles.rule, { backgroundColor: colors.line, height: hairline }]}
              />
            );

          case 'image':
            return (
              <Text key={index} style={[styles.imageFallback, { color: colors.ink2 }]}>
                {block.alt !== '' ? `[${block.alt}]` : '[Image]'}
              </Text>
            );
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  cite: { alignItems: 'center', justifyContent: 'center', marginHorizontal: 2 },
  root: {
    gap: 8,
  },
  bodyText: {
    fontSize: 15,
    lineHeight: 22,
  },
  bold: {
    fontWeight: '600',
  },
  italic: {
    fontStyle: 'italic',
  },
  headingTopGap: {
    marginTop: 4,
  },
  h1: {
    fontSize: 17.5,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  h2: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  h3: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
  },
  list: {
    gap: 5,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  listMarker: {
    minWidth: 16,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
    textAlign: 'right',
  },
  // Not flex: 1: in a bubble that sizes to its text, that measures the rows too short.
  listItemText: {
    flexShrink: 1,
  },
  blockquote: {
    borderLeftWidth: 2.5,
    borderRadius: 6,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  blockquoteText: {
    fontSize: 14,
    lineHeight: 20,
  },
  codeBlock: {
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 4,
  },
  codeLang: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  codeText: {
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    lineHeight: 18,
  },
  rule: {
    marginVertical: 4,
  },
  imageFallback: {
    fontSize: 13.5,
    fontStyle: 'italic',
  },
});
