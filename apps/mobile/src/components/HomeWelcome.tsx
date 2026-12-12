import React, { useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatWhen, t, useLocale } from '../i18n';
import { hapticLight } from '../lib/haptics';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useTheme } from '../theme/theme';
import { SymbolIcon, type SymbolIconProps } from './SymbolIcon';

type Suggestion = {
  icon: SymbolIconProps['name'];
  tone: string;
  title: string;
  note: string;
  act: () => void;
};
interface Props {
  recent: { title: string; date: string; preview: string } | null;
  resume: () => void;
  count: () => void;
  create: () => void;
  pick: () => void;
  video: () => void;
  busy: boolean;
}

export function HomeWelcome({ recent, resume, count, create, pick, video, busy }: Props) {
  useLocale();
  const {
    theme: { colors, isDark },
  } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const reduced = useReducedMotion();
  const fill = isDark ? '#1c1c1e' : '#f3f3f5';
  const items: Suggestion[] = [
    {
      icon: 'square.and.pencil',
      tone: isDark ? '#b79afa' : '#7850bf',
      title: t('mobile.botCardDraftTitle'),
      note: t('mobile.botDraftHint'),
      act: create,
    },
    {
      icon: 'books.vertical.fill',
      tone: isDark ? '#68c4ff' : '#137cac',
      title: t('mobile.botAskCount'),
      note: t('mobile.botCountQuery'),
      act: count,
    },
    {
      icon: 'doc.text.fill',
      tone: isDark ? '#58dab7' : '#008368',
      title: t('mobile.botSelectWork'),
      note: t('mobile.homeEditNote'),
      act: pick,
    },
    {
      icon: 'film',
      tone: isDark ? '#ffae5b' : '#b8550b',
      title: t('mobile.botCardVideoTitle'),
      note: t('mobile.botCardVideoDesc'),
      act: video,
    },
  ];
  if (recent)
    items.unshift({
      icon: 'doc.text.fill',
      tone: isDark ? '#68c4ff' : '#137cac',
      title: recent.title || t('mobile.untitledWork'),
      note: t('mobile.botResume') + ' · ' + (recent.preview || formatWhen(recent.date)),
      act: resume,
    });
  const toggle = () => {
    hapticLight();
    if (!reduced) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((v) => !v);
  };
  return (
    <View style={styles.welcome}>
      <View style={styles.hero}>
        <Text style={[styles.title, { color: colors.ink }]}>{t('mobile.homeGreeting')}</Text>
        <Text style={[styles.title, { color: colors.ink2 }]}>{t('mobile.homeWelcome')}</Text>
      </View>
      {!expanded && (
        <View
          pointerEvents="none"
          style={[styles.stack, { backgroundColor: isDark ? '#121214' : '#eaeaee' }]}
        />
      )}
      {(expanded ? items : items.slice(0, 1)).map((item) => (
        <Pressable
          key={item.title + item.note}
          accessibilityRole="button"
          accessibilityLabel={
            expanded
              ? item.title
              : recent
                ? t('mobile.homeSuggestions') + ' · ' + item.title
                : t('mobile.homeSuggestions')
          }
          accessibilityHint={expanded || recent ? item.note : t('mobile.homeWays')}
          accessibilityState={{ expanded, disabled: busy }}
          disabled={busy}
          onPress={expanded ? item.act : toggle}
          style={({ pressed }) => [styles.card, { backgroundColor: pressed ? colors.fill : fill }]}
        >
          <SymbolIcon name={item.icon} color={item.tone} size={25} />
          <View style={styles.caption}>
            <Text style={[styles.head, { color: colors.ink }]} numberOfLines={expanded ? 2 : 1}>
              {expanded || recent ? item.title : t('mobile.homeSuggestions')}
            </Text>
            <Text style={[styles.note, { color: colors.ink2 }]} numberOfLines={expanded ? 2 : 1}>
              {expanded || recent ? item.note : t('mobile.homeWays')}
            </Text>
          </View>
          <SymbolIcon
            name={expanded ? 'chevron.right' : 'chevron.down'}
            color={colors.ink3}
            size={12}
          />
        </Pressable>
      ))}
      {expanded && (
        <Pressable accessibilityRole="button" onPress={toggle} style={styles.close}>
          <Text style={{ color: colors.ink2, fontSize: 15 }}>{t('mobile.homeCollapse')}</Text>
        </Pressable>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  welcome: { width: '100%', alignItems: 'center', gap: 10 },
  hero: { gap: 3, marginBottom: 12 },
  title: { fontSize: 20, lineHeight: 26, letterSpacing: -0.4, textAlign: 'center' },
  stack: { position: 'absolute', left: 10, right: 10, bottom: -8, borderRadius: 20, height: 44 },
  card: {
    minHeight: 70,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 23,
    borderCurve: 'continuous',
    flexDirection: 'row',
    gap: 13,
    alignItems: 'center',
    width: '100%',
  },
  caption: { flex: 1, gap: 4 },
  head: { fontSize: 16, fontWeight: '600', letterSpacing: -0.15 },
  note: { fontSize: 14.5, lineHeight: 19 },
  close: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
});
