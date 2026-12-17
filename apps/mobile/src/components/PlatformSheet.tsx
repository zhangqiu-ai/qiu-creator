import { publishCopy } from '@qiu-creator/contracts';
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { br } from '../i18n/botReply';
import { platformLabel } from '../lib/format';
import { panelCopies, platformsWithContent, type CardPlatformData } from '../lib/botCards';
import { hapticSelection } from '../lib/haptics';
import { useTheme } from '../theme/theme';
import { CopyButton } from './CopyButton';
import { PlatformMark } from './PlatformMark';

/**
 * Tapping a work on a Bot card opens its platform data first: the title, description and tags
 * for each platform, each one copyable, so the author can take them to publish and still be in
 * the conversation. 「打開作品」 goes on to the work itself.
 */
export function PlatformSheet(props: {
  visible: boolean;
  workTitle: string;
  platforms: readonly CardPlatformData[];
  onOpenWork: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, hairline } = theme;
  const shown = platformsWithContent(props.platforms);
  const [picked, setPicked] = useState<string | null>(null);
  const current = shown.find((p) => p.platform === picked) ?? shown[0];
  const copies = current === undefined ? null : panelCopies(current, publishCopy);
  const fields = [
    { key: 'title', label: br('fieldTitle'), value: current?.title ?? '' },
    { key: 'summary', label: br('fieldSummary'), value: current?.summary ?? '' },
    { key: 'tags', label: br('fieldTags'), value: copies?.tags ?? '' },
  ] as const;
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View style={[styles.container, { backgroundColor: colors.surface }]}>
        <View style={styles.header}>
          <View style={styles.side} />
          <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>
            {props.workTitle}
          </Text>
          <View style={[styles.side, { alignItems: 'flex-end' }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={br('done')}
              hitSlop={8}
              onPress={props.onClose}
              style={({ pressed }) => ({
                opacity: pressed ? 0.55 : 1,
                minHeight: 44,
                justifyContent: 'center',
              })}
            >
              <Text style={[styles.done, { color: colors.accent }]}>{br('done')}</Text>
            </Pressable>
          </View>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.chips} accessibilityRole="tablist">
            {shown.map((p) => {
              const on = p.platform === current?.platform;
              return (
                <Pressable
                  key={p.platform}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    hapticSelection();
                    setPicked(p.platform);
                  }}
                  style={[styles.chip, { backgroundColor: on ? colors.ink : colors.fill }]}
                >
                  <PlatformMark platform={p.platform} size={20} />
                  <Text style={[styles.chipText, { color: on ? colors.surface : colors.ink }]}>
                    {platformLabel(p.platform)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {current !== undefined && (
            <Text style={[styles.status, { color: colors.ink2 }]}>
              {current.missing.length === 0
                ? br('allSet')
                : br('missing', { x: current.missing.join('、') })}
            </Text>
          )}
          {fields.map((field) => (
            <View
              key={field.key}
              style={[styles.field, { borderTopColor: colors.border, borderTopWidth: hairline }]}
            >
              <View style={styles.fieldHead}>
                <Text style={[styles.fieldLabel, { color: colors.ink2 }]}>{field.label}</Text>
                <CopyButton
                  text={copies?.[field.key] ?? ''}
                  label={br('copy')}
                  accessibilityLabel={br('copyField', { field: field.label })}
                />
              </View>
              <Text
                selectable
                style={[styles.value, { color: field.value === '' ? colors.ink3 : colors.ink }]}
              >
                {field.value === ''
                  ? br('panelEmpty')
                  : field.key === 'tags'
                    ? (copies?.tags ?? '')
                    : field.value}
              </Text>
            </View>
          ))}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            onPress={props.onOpenWork}
            style={({ pressed }) => [
              styles.footerBtn,
              { backgroundColor: colors.fill, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Text style={[styles.footerText, { color: colors.ink }]}>{br('openWork')}</Text>
          </Pressable>
          <View style={styles.footerBtnWide}>
            <CopyButton
              wide
              text={copies?.all ?? ''}
              label={br('copyAll')}
              accessibilityLabel={br('copyAll')}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 54 },
  side: { width: 68 },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  done: { fontSize: 17, fontWeight: '600' },
  body: { paddingHorizontal: 20, paddingBottom: 24, gap: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 2 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
  },
  chipText: { fontSize: 16, fontWeight: '500' },
  status: { fontSize: 13, marginBottom: 6 },
  field: { paddingTop: 12, paddingBottom: 14, gap: 6 },
  fieldHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  fieldLabel: { fontSize: 14 },
  value: { fontSize: 18, lineHeight: 28 },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 20,
    paddingBottom: 28,
    paddingTop: 8,
  },
  footerBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerBtnWide: { flex: 1.3 },
  footerText: { fontSize: 17, fontWeight: '600' },
});
