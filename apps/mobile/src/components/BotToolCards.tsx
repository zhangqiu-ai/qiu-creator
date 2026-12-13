import type { BotTask } from '@qiu-creator/contracts';
import React, { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { t, useLocale } from '../i18n';
import { botToolCopy } from '../lib/botToolCopy';
import { workTypeLabel } from '../lib/format';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

interface Props {
  task: BotTask;
  online: boolean;
  resolving: string | null;
  onResolve: (approve: boolean) => void;
  onChange: () => void;
  onOpen: (id: string) => void;
}

const icons = {
  article: 'doc.text',
  image: 'photo.on.rectangle.angled',
  video: 'video.fill',
  mixed: 'square.stack',
} as const;

function useExpired(expiresAt: string | undefined) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expiresAt) return;
    const deadline = Date.parse(expiresAt);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      if (deadline > time) timer = setTimeout(check, Math.min(deadline - time, 2_147_483_647));
    };
    check();
    const listener = AppState.addEventListener('change', check);
    return () => {
      clearTimeout(timer);
      listener.remove();
    };
  }, [expiresAt]);
  return !!expiresAt && !(Date.parse(expiresAt) > now);
}

export function BotToolCards({ task, online, resolving, onResolve, onChange, onOpen }: Props) {
  const copy = botToolCopy[useLocale()];
  const {
    theme: { colors },
  } = useTheme();
  const confirmation = task.status === 'waiting' ? task.confirmation : undefined;
  const expired = useExpired(confirmation?.expires_at);
  const busy = resolving === task.id;
  const disabled = !online || resolving !== null || expired;
  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }];
  const ink = { color: colors.ink };
  const muted = { color: colors.ink2 };

  return (
    <>
      {confirmation && (
        <View style={[card, styles.preview]}>
          <View style={styles.row}>
            <SymbolIcon
              name={confirmation.kind === 'memory' ? 'brain' : 'bell'}
              size={18}
              color={colors.ink}
            />
            <Text accessibilityRole="header" style={[styles.heading, ink]}>
              {copy[confirmation.kind]}
            </Text>
          </View>
          <Text selectable style={[styles.summary, ink]}>
            {confirmation.summary}
          </Text>
          {expired ? (
            <Text accessibilityLiveRegion="polite" style={[styles.meta, muted]}>
              {copy.expired}
            </Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled, busy }}
              disabled={disabled}
              onPress={() => {
                onResolve(true);
              }}
              style={({ pressed }) => [
                styles.button,
                { backgroundColor: colors.ink },
                (pressed || disabled) && styles.dim,
              ]}
            >
              <Text style={[styles.label, { color: colors.surface }]}>
                {busy ? copy.resolving : copy.confirm}
              </Text>
            </Pressable>
          )}
          <View style={styles.row}>
            {!expired && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => {
                  onResolve(false);
                }}
                style={({ pressed }) => [
                  styles.button,
                  styles.grow,
                  (pressed || disabled) && styles.dim,
                ]}
              >
                <Text style={[styles.label, muted]}>{copy.cancel}</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={onChange}
              style={({ pressed }) => [styles.button, styles.grow, (pressed || busy) && styles.dim]}
            >
              <Text style={[styles.label, ink]}>{copy.change}</Text>
            </Pressable>
          </View>
        </View>
      )}
      {!!task.results?.length && (
        <View style={card}>
          <Text accessibilityRole="header" style={[styles.heading, styles.listTitle, ink]}>
            {copy.results} · {task.results.length}
          </Text>
          {task.results.map((work) => {
            const title = work.title.trim() || t('mobile.untitledWork');
            const type = workTypeLabel(work.type);
            return (
              <Pressable
                key={work.id}
                accessibilityRole="button"
                accessibilityLabel={[t('bot.openWork'), title, type].join(' · ')}
                onPress={() => {
                  onOpen(work.id);
                }}
                style={({ pressed }) => [
                  styles.row,
                  styles.work,
                  { borderTopColor: colors.border },
                  pressed && { backgroundColor: colors.fill },
                ]}
              >
                <SymbolIcon name={icons[work.type]} size={18} color={colors.ink2} />
                <View style={styles.grow}>
                  <Text numberOfLines={2} style={[styles.summary, ink]}>
                    {title}
                  </Text>
                  <Text style={[styles.meta, muted]}>{type}</Text>
                </View>
                <SymbolIcon name="chevron.right" size={13} color={colors.ink2} />
              </Pressable>
            );
          })}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    maxWidth: 440,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  preview: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4, gap: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  heading: { fontSize: 16, fontWeight: '600', flexShrink: 1, fontVariant: ['tabular-nums'] },
  summary: { fontSize: 16, lineHeight: 23, fontVariant: ['tabular-nums'] },
  meta: { fontSize: 13, lineHeight: 19 },
  label: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  button: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  dim: { opacity: 0.5 },
  grow: { flex: 1 },
  listTitle: { paddingHorizontal: 16, paddingVertical: 12 },
  work: {
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
