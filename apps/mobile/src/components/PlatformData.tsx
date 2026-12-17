import { publishCopy } from '@qiu-creator/contracts';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getLocale } from '../i18n';
import { br } from '../i18n/botReply';
import { platformLabel } from '../lib/format';
import { panelCopies, type PanelMissing, type PanelPlatform } from '../lib/botCards';
import { hapticSelection } from '../lib/haptics';
import { useCardColors } from './BotCards';
import { CopyButton } from './CopyButton';
import { PlatformMark } from './PlatformMark';

const MISSING = {
  title: 'missingTitle',
  summary: 'missingSummary',
  tags: 'missingTags',
  cover: 'missingCover',
  body: 'missingBody',
  images: 'missingImages',
} as const satisfies Record<PanelMissing, string>;

/** What a platform still lacks, in words: 「還缺標題、封面」. */
export function missingText(missing: readonly PanelMissing[]): string {
  return br('missing', {
    x: missing.map((key) => br(MISSING[key])).join(getLocale() === 'en' ? ', ' : '、'),
  });
}

/** Which platform is shown, and what each of its fields copies. */
export function usePlatformView(list: readonly PanelPlatform[]) {
  const [picked, setPicked] = useState<string | null>(null);
  const current = list.find((p) => p.platform === picked) ?? list[0];
  const copies = current === undefined ? null : panelCopies(current, publishCopy);
  return { current, copies, setPicked };
}
export type PlatformView = ReturnType<typeof usePlatformView>;

/** The platform switch, what it still lacks, and title, description and tags, each copyable. */
export function PlatformFields(props: {
  list: readonly PanelPlatform[];
  view: PlatformView;
  /** Inset of the field lines from the edge (the sheet pads itself, a card does not). */
  inset?: number;
}): React.JSX.Element {
  const c = useCardColors();
  const { current, copies, setPicked } = props.view;
  const fields = [
    { key: 'title', label: br('fieldTitle'), value: current?.title ?? '' },
    { key: 'summary', label: br('fieldSummary'), value: current?.summary ?? '' },
    { key: 'tags', label: br('fieldTags'), value: copies?.tags ?? '' },
  ] as const;
  return (
    <>
      <View style={styles.chips} accessibilityRole="tablist">
        {props.list.map((p) => {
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
              style={[styles.chip, { backgroundColor: on ? c.ink : c.fill }]}
            >
              <PlatformMark platform={p.platform} size={20} />
              <Text style={[styles.chipText, { color: on ? c.surface : c.ink }]}>
                {platformLabel(p.platform)}
              </Text>
              {p.missing.length > 0 && <View style={[styles.dot, { backgroundColor: c.warn }]} />}
            </Pressable>
          );
        })}
      </View>
      {current !== undefined && (
        <Text style={[styles.status, { color: current.missing.length === 0 ? c.ink2 : c.warn }]}>
          {current.missing.length === 0 ? br('allSet') : missingText(current.missing)}
        </Text>
      )}
      {fields.map((field) => (
        <View
          key={field.key}
          style={[styles.field, { borderTopColor: c.line, borderTopWidth: c.hair }]}
        >
          <View style={styles.fieldHead}>
            <Text style={[styles.fieldLabel, { color: c.ink2 }]}>{field.label}</Text>
            <CopyButton
              text={copies?.[field.key] ?? ''}
              label={br('copy')}
              accessibilityLabel={br('copyField', { field: field.label })}
            />
          </View>
          <Text selectable style={[styles.value, { color: field.value === '' ? c.ink3 : c.ink }]}>
            {field.value === '' ? br('panelEmpty') : field.value}
          </Text>
        </View>
      ))}
    </>
  );
}

/** 「打開作品」 and 「複製全部」, the same height. */
export function PlatformActions(props: {
  view: PlatformView;
  onOpenWork: () => void;
  copyReady: boolean;
}): React.JSX.Element {
  const c = useCardColors();
  return (
    <View style={styles.footer}>
      <Pressable
        accessibilityRole="button"
        onPress={props.onOpenWork}
        style={({ pressed }) => [
          styles.footerBtn,
          { backgroundColor: c.fill, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Text style={[styles.footerText, { color: c.ink }]}>{br('openWork')}</Text>
      </Pressable>
      {props.copyReady && (
        <View style={styles.footerBtnWide}>
          <CopyButton
            wide
            dark
            tall
            text={props.view.copies?.all ?? ''}
            label={br('copyAll')}
            accessibilityLabel={br('copyAll')}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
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
  dot: { width: 6, height: 6, borderRadius: 3 },
  status: { fontSize: 13, marginBottom: 6 },
  field: { paddingTop: 12, paddingBottom: 14, gap: 6 },
  fieldHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  fieldLabel: { fontSize: 14 },
  value: { fontSize: 18, lineHeight: 28 },
  footer: { flexDirection: 'row', gap: 10, paddingTop: 10 },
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
