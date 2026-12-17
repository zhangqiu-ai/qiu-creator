import { publishCopy } from '@qiu-creator/contracts';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { br } from '../i18n/botReply';
import { platformLabel } from '../lib/format';
import { panelCopies, type PanelMissing, type PanelPlatform } from '../lib/botCards';
import { hapticSelection } from '../lib/haptics';
import { useCardColors } from './BotCards';
import { CopyButton } from './CopyButton';
import { PlatformMark } from './PlatformMark';

export type PanelState =
  { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; platforms: readonly PanelPlatform[] };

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
  return br('missing', { x: missing.map((key) => br(MISSING[key])).join('、') });
}

/**
 * Tapping a work on a Bot card opens its platform data first, in a sheet as tall as its content:
 * every platform of the work, what it has and what it still lacks, each field copyable. 「打開作品」
 * goes on to the work itself. While it loads the frame is already there; a failure can be tried
 * again or skipped by opening the work.
 */
export function PlatformSheet(props: {
  workTitle: string;
  state: PanelState;
  onRetry: () => void;
  onOpenWork: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const c = useCardColors();
  const [picked, setPicked] = useState<string | null>(null);
  const list = props.state.kind === 'ready' ? props.state.platforms : [];
  const current = list.find((p) => p.platform === picked) ?? list[0];
  const copies = current === undefined ? null : panelCopies(current, publishCopy);
  const fields = [
    { key: 'title', label: br('fieldTitle'), value: current?.title ?? '' },
    { key: 'summary', label: br('fieldSummary'), value: current?.summary ?? '' },
    { key: 'tags', label: br('fieldTags'), value: copies?.tags ?? '' },
  ] as const;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={props.onClose}>
      <View style={styles.root}>
        <Pressable
          accessibilityLabel={br('done')}
          onPress={props.onClose}
          style={styles.backdrop}
        />
        <View style={[styles.sheet, { backgroundColor: c.surface }]}>
          <View style={styles.header}>
            <View style={styles.side} />
            <Text style={[styles.title, { color: c.ink }]} numberOfLines={1}>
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
                <Text style={[styles.done, { color: c.accent }]}>{br('done')}</Text>
              </Pressable>
            </View>
          </View>
          {props.state.kind === 'loading' && (
            <View style={styles.hold} accessibilityRole="progressbar">
              <ActivityIndicator color={c.ink2} />
            </View>
          )}
          {props.state.kind === 'error' && (
            <View style={styles.hold}>
              <Text style={[styles.status, { color: c.ink2 }]}>{br('panelFailed')}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={props.onRetry}
                style={[styles.holdBtn, { backgroundColor: c.fill }]}
              >
                <Text style={[styles.footerText, { color: c.ink }]}>{br('retry')}</Text>
              </Pressable>
            </View>
          )}
          {props.state.kind === 'ready' && (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.body}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.chips} accessibilityRole="tablist">
                {list.map((p) => {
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
                      {p.missing.length > 0 && (
                        <View style={[styles.dot, { backgroundColor: c.warn }]} />
                      )}
                    </Pressable>
                  );
                })}
              </View>
              {current !== undefined && (
                <Text
                  style={[styles.status, { color: current.missing.length === 0 ? c.ink2 : c.warn }]}
                >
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
                  <Text
                    selectable
                    style={[styles.value, { color: field.value === '' ? c.ink3 : c.ink }]}
                  >
                    {field.value === '' ? br('panelEmpty') : field.value}
                  </Text>
                </View>
              ))}
            </ScrollView>
          )}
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
            {props.state.kind === 'ready' && (
              <View style={styles.footerBtnWide}>
                <CopyButton
                  wide
                  dark
                  tall
                  text={copies?.all ?? ''}
                  label={br('copyAll')}
                  accessibilityLabel={br('copyAll')}
                />
              </View>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The dim sits behind the whole screen, the sheet's rounded corners included.
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.38)' },
  backdrop: StyleSheet.absoluteFill,
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 54 },
  side: { width: 68 },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  done: { fontSize: 17, fontWeight: '600' },
  scroll: { flexGrow: 0 },
  body: { paddingHorizontal: 20, paddingBottom: 8, gap: 6 },
  hold: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 12 },
  holdBtn: {
    minHeight: 44,
    paddingHorizontal: 22,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 20,
    paddingBottom: 28,
    paddingTop: 10,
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
