import { Image } from 'expo-image';
import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocale, t } from '../i18n';
import { rt } from '../i18n/relay';
import { awayPictures } from '../lib/awayMedia';
import { hapticLight } from '../lib/haptics';
import {
  fileNameOfPath,
  parseInlineSpans,
  parseMarkdownBlocks,
  type MarkdownBlock,
} from '../lib/markdown';
import type { ResolvedImageTarget } from '../lib/workMedia';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface VisualMarkdownViewProps {
  bodyContent: string;
  resolveImage: (src: string) => ResolvedImageTarget;
  onPressImage: (uri: string, caption: string) => void;
  onPressVideo: (uri: string, caption: string) => void;
  onRequestEdit: () => void;
}

export function VisualMarkdownView({
  bodyContent,
  resolveImage,
  onPressImage,
  onPressVideo,
  onRequestEdit,
}: VisualMarkdownViewProps): React.JSX.Element {
  useLocale();
  const { theme } = useTheme();
  const { colors } = theme;

  const [failedPreviews, setFailedPreviews] = useState<ReadonlySet<string>>(() => new Set());
  const blocks = useMemo(() => parseMarkdownBlocks(bodyContent), [bodyContent]);

  const renderInline = (text: string) => {
    const spans = parseInlineSpans(text);
    return spans.map((span, idx) => {
      switch (span.type) {
        case 'bold':
          return (
            <Text key={idx} style={styles.bold}>
              {span.text}
            </Text>
          );
        case 'italic':
          return (
            <Text key={idx} style={styles.italic}>
              {span.text}
            </Text>
          );
        case 'code':
          return (
            <Text
              key={idx}
              style={[styles.inlineCode, { backgroundColor: colors.sunken, color: colors.ink }]}
            >
              {` ${span.text} `}
            </Text>
          );
        case 'link':
          return (
            <Text key={idx} style={[styles.link, { color: colors.accent }]}>
              {span.text}
            </Text>
          );
        default:
          return <React.Fragment key={idx}>{span.text}</React.Fragment>;
      }
    });
  };

  if (blocks.length === 0) {
    return (
      <Pressable
        onPress={() => {
          hapticLight();
          onRequestEdit();
        }}
        style={[
          styles.emptyBox,
          {
            backgroundColor: colors.surface,
            borderColor: colors.line,
            borderWidth: theme.hairline,
          },
        ]}
      >
        <Text style={[styles.emptyTitle, { color: colors.ink3 }]}>
          {t('mobile.editorVisualEmptyTitle')}
        </Text>
        <Text style={[styles.emptyHint, { color: colors.accent }]}>
          {t('mobile.editorVisualEmptyHint')}
        </Text>
      </Pressable>
    );
  }

  const renderBlock = (block: MarkdownBlock, idx: number) => {
    switch (block.type) {
      case 'heading': {
        const headingStyle =
          block.level === 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3;
        return (
          <Pressable key={`h-${idx}`} onPress={onRequestEdit}>
            <Text style={[headingStyle, { color: colors.ink }]}>{renderInline(block.text)}</Text>
          </Pressable>
        );
      }

      case 'paragraph':
        return (
          <Pressable key={`p-${idx}`} onPress={onRequestEdit}>
            <Text style={[styles.paragraph, { color: colors.ink }]}>
              {renderInline(block.text)}
            </Text>
          </Pressable>
        );

      case 'blockquote':
        return (
          <Pressable
            key={`q-${idx}`}
            onPress={onRequestEdit}
            style={[
              styles.blockquote,
              {
                borderLeftColor: colors.accent,
                backgroundColor: colors.sunken,
              },
            ]}
          >
            <Text style={[styles.blockquoteText, { color: colors.ink2 }]}>
              {renderInline(block.text)}
            </Text>
          </Pressable>
        );

      case 'list':
        return (
          <Pressable key={`l-${idx}`} onPress={onRequestEdit} style={styles.list}>
            {block.items.map((item, itemIdx) => (
              <View key={itemIdx} style={styles.listRow}>
                <Text
                  style={[styles.listMarker, { color: colors.ink3, fontVariant: ['tabular-nums'] }]}
                >
                  {block.ordered ? `${itemIdx + 1}.` : '•'}
                </Text>
                <Text style={[styles.listText, { color: colors.ink }]}>{renderInline(item)}</Text>
              </View>
            ))}
          </Pressable>
        );

      case 'code':
        return (
          <Pressable
            key={`c-${idx}`}
            onPress={onRequestEdit}
            style={[
              styles.codeBlock,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
          >
            {block.language !== '' && (
              <Text style={[styles.codeLang, { color: colors.ink3 }]}>{block.language}</Text>
            )}
            <Text style={[styles.codeText, { color: colors.ink }]}>{block.code}</Text>
          </Pressable>
        );

      case 'rule':
        return (
          <View
            key={`r-${idx}`}
            style={[styles.rule, { backgroundColor: colors.line, height: theme.hairline }]}
          />
        );

      case 'image': {
        const resolved = resolveImage(block.src);
        const caption = block.alt || fileNameOfPath(block.src);
        const { videoUrl } = resolved;
        if (videoUrl !== undefined) {
          return (
            <Pressable
              key={`video-${idx}`}
              accessibilityRole="button"
              accessibilityLabel={`${rt('play')} ${caption}`}
              onPress={() => {
                hapticLight();
                onPressVideo(videoUrl, caption);
              }}
              style={({ pressed }) => [
                styles.missingCard,
                {
                  backgroundColor: colors.sunken,
                  borderColor: colors.line,
                  borderWidth: theme.hairline,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <SymbolIcon name="play.circle.fill" size={28} color={colors.ink2} />
              <View style={styles.missingBody}>
                <Text style={[styles.missingTitle, { color: colors.ink }]} numberOfLines={1}>
                  {caption}
                </Text>
                <Text style={[styles.missingPath, { color: colors.ink3 }]} numberOfLines={1}>
                  {fileNameOfPath(block.src)}
                </Text>
              </View>
            </Pressable>
          );
        }
        if (resolved.url !== null) {
          return (
            <Pressable
              key={`img-${idx}`}
              onPress={() => {
                hapticLight();
                if (resolved.url !== null) {
                  onPressImage(resolved.url, caption);
                }
              }}
              style={styles.figure}
            >
              <View
                style={[
                  styles.imageFrame,
                  {
                    backgroundColor: colors.sunken,
                    borderColor: colors.line,
                    borderWidth: theme.hairline,
                  },
                ]}
              >
                <Image
                  source={awayPictures.source(resolved.url)}
                  style={styles.inlineImage}
                  contentFit="cover"
                  transition={180}
                  onError={() => {
                    const failed = resolved.url;
                    if (failed === null || awayPictures.original(failed) === null) return;
                    setFailedPreviews((prev) => new Set(prev).add(failed));
                  }}
                />
                {failedPreviews.has(resolved.url) && (
                  <View pointerEvents="none" style={styles.noPreview}>
                    <Text style={[styles.missingTitle, { color: colors.ink2 }]}>
                      {rt('loadOriginal')}
                    </Text>
                  </View>
                )}
              </View>
              {block.alt !== '' && (
                <Text style={[styles.caption, { color: colors.ink3 }]}>{block.alt}</Text>
              )}
            </Pressable>
          );
        }

        return (
          <View
            key={`img-miss-${idx}`}
            style={[
              styles.missingCard,
              {
                backgroundColor: colors.sunken,
                borderColor: colors.line,
                borderWidth: theme.hairline,
              },
            ]}
          >
            <SymbolIcon
              name={
                resolved.missing ? 'exclamationmark.triangle.fill' : 'photo.on.rectangle.angled'
              }
              size={18}
              color={resolved.missing ? colors.warn : colors.ink3}
            />
            <View style={styles.missingBody}>
              <Text style={[styles.missingTitle, { color: colors.ink2 }]}>
                {resolved.missing ? t('mobile.editorImageMissing') : t('mobile.editorImageLoading')}
              </Text>
              <Text style={[styles.missingPath, { color: colors.ink3 }]} numberOfLines={1}>
                {block.src}
              </Text>
            </View>
          </View>
        );
      }
    }
  };

  return <View style={styles.container}>{blocks.map(renderBlock)}</View>;
}

const MONO_FONT = Platform.select({ ios: 'Menlo', default: 'monospace' });

const styles = StyleSheet.create({
  noPreview: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    gap: 14,
    paddingBottom: 24,
  },
  emptyBox: {
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingVertical: 32,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
  },
  emptyHint: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  h1: {
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 30,
    letterSpacing: -0.3,
    marginTop: 6,
  },
  h2: {
    fontSize: 19,
    fontWeight: '700',
    lineHeight: 27,
    letterSpacing: -0.2,
    marginTop: 4,
  },
  h3: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 24,
    marginTop: 2,
  },
  paragraph: {
    fontSize: 16.5,
    lineHeight: 28,
  },
  bold: {
    fontWeight: '700',
  },
  italic: {
    fontStyle: 'italic',
  },
  inlineCode: {
    fontFamily: MONO_FONT,
    fontSize: 14,
  },
  link: {
    textDecorationLine: 'underline',
  },
  blockquote: {
    borderLeftWidth: 3,
    borderRadius: 8,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  blockquoteText: {
    fontSize: 15.5,
    lineHeight: 25,
  },
  list: {
    gap: 6,
    paddingLeft: 4,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  listMarker: {
    width: 18,
    fontSize: 15.5,
    lineHeight: 26,
    fontWeight: '600',
  },
  listText: {
    flex: 1,
    fontSize: 16,
    lineHeight: 26,
  },
  codeBlock: {
    borderRadius: 12,
    borderCurve: 'continuous',
    padding: 12,
    gap: 6,
  },
  codeLang: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  codeText: {
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    lineHeight: 20,
  },
  rule: {
    marginVertical: 6,
  },
  figure: {
    gap: 6,
    marginVertical: 2,
  },
  imageFrame: {
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
    width: '100%',
    aspectRatio: 16 / 10,
  },
  inlineImage: {
    width: '100%',
    height: '100%',
  },
  caption: {
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  missingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  missingBody: {
    flex: 1,
    gap: 2,
  },
  missingTitle: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  missingPath: {
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
});
