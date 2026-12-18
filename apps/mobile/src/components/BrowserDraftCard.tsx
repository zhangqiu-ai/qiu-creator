import type { BrowserDraftJob } from '@qiu-creator/contracts';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import {
  activeDraft,
  restoreDraftStatus,
  needsReview,
  sameDraft,
  startConfirmedDraft,
  type DraftStatus,
  type DraftVersion,
} from '../lib/browserDraft';
import { ApiError } from '../lib/client';
import { createIdempotencyKey, platformLabel } from '../lib/format';
import { useSession } from '../state/session';
import { useTheme } from '../theme/theme';
import { AdaptCard } from './AdaptParts';

interface Props {
  version: DraftVersion;
  title: string;
  changed: boolean;
  blocked: boolean;
  prepare: () => Promise<{ version: DraftVersion; title: string; images: number } | null>;
}

function versionText(version: DraftVersion) {
  return t('draftBrowser.macVersion', {
    revision: version.workRevision.slice(-8),
    version: version.variantRevision,
  });
}

function jobMessage(job: BrowserDraftJob): string {
  if (activeDraft(job) && job.cancelRequested) return t('draftBrowser.macStopping');
  if (job.phase === 'error' && job.error) {
    return job.error === 'login' ? t('draftBrowser.macLogin') : t(`draftBrowser.${job.error}`);
  }
  return t(`draftBrowser.${job.phase}`);
}

type Notice = 'missing-image' | 'needSave' | 'revision' | 'busy' | 'macStopFailed' | 'macCheck';

// Mounted only for the selected work and platform. Returning to the card reads
// the Mac's latest job, and never restarts an interrupted operation.
export function BrowserDraftCard({ version, title, changed, blocked, prepare }: Props) {
  const { client, status } = useSession();
  const api = client.browserDrafts;
  const connected = status === 'online';
  const { colors } = useTheme().theme;
  const { platform, workId } = version;
  const lastReadId = useRef<string | null>(null);
  const uncertain = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<DraftStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const operation = useRef(0);
  const acting = useRef(false);
  const current = useRef<DraftVersion | null>(null);
  current.current = !connected || changed || blocked ? null : version;
  const job = snapshot?.job ?? null;
  const running = activeDraft(job);
  const previous = job !== null && (!sameDraft(job, version) || changed);
  const saved = job?.phase === 'saved' && !previous;
  const check = notice === 'macCheck' || (job !== null && needsReview(job) && job.id !== reviewed);

  useEffect(() => {
    const id = ++operation.current;
    acting.current = false;
    setPending(false);
    if (!connected) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      let next: DraftStatus | null = null;
      try {
        next = await api.latest(workId, platform);
        if (id !== operation.current) return;
        if (next.job && (next.job.platform !== platform || next.job.workId !== workId))
          throw Error('draft status mismatch');
        const status = next;
        lastReadId.current = status.job?.id ?? null;
        setSnapshot((previous) => restoreDraftStatus(previous, status));
        if (status.job && status.job.requestId === uncertain.current) {
          uncertain.current = null;
          setNotice(null);
        } else if (status.job && !activeDraft(status.job)) {
          setNotice((old) => (old === 'macStopFailed' ? null : old));
        }
        setFailed(false);
      } catch {
        if (id !== operation.current) return;
        setFailed(true);
      }
      if (id === operation.current)
        timer = setTimeout(() => void read(), next && activeDraft(next.job) ? 1500 : 10000);
    };
    void read();
    return () => {
      operation.current++;
      if (timer) clearTimeout(timer);
    };
  }, [api, connected, platform, workId, refresh]);

  const params = { platform: platformLabel(platform) };
  const label = t('draftBrowser.macTitle', params);
  const account = t('draftBrowser.macAccount', params);
  const limit = t(platform === 'wechat_mp' ? 'draftBrowser.coverHint' : 'draftBrowser.macOnly');
  const busy = pending || (connected && !snapshot && !failed);
  const disabled =
    !connected ||
    busy ||
    (running
      ? !!job?.cancelRequested
      : !failed && !!snapshot?.online && !check && (saved || blocked));

  const act = async () => {
    if (disabled || acting.current) return;
    if (!running && (failed || !snapshot?.online)) {
      setRefresh((n) => n + 1);
      return;
    }
    if (!running && check) {
      uncertain.current = null;
      setReviewed(job?.id ?? null);
      setNotice(null);
      return;
    }
    acting.current = true;
    const id = ++operation.current;
    const valid = () => operation.current === id;
    setPending(true);
    setNotice(null);
    let sent: string | null = null;
    try {
      if (running && job) {
        const stopped = await api.cancel(job.id);
        if (valid() && stopped.id === job.id)
          setSnapshot({ online: snapshot?.online ?? false, job: stopped });
        return;
      }
      const prepared = await prepare();
      if (!valid()) return;
      if (!prepared || !prepared.title.trim()) {
        setNotice('needSave');
        return;
      }
      if (platform === 'xiaohongshu' && !prepared.images) {
        setNotice('missing-image');
        return;
      }
      const details = [
        prepared.title,
        versionText(prepared.version),
        platform === 'xiaohongshu' ? t('draftBrowser.macImages', { count: prepared.images }) : '',
        account,
        limit,
      ]
        .filter(Boolean)
        .join('\n');
      const confirmed = await new Promise<boolean>((resolve) => {
        Alert.alert(label, details, [
          {
            text: t('common.cancel'),
            style: 'cancel',
            onPress: () => {
              resolve(false);
            },
          },
          {
            text: t('draftBrowser.macSend'),
            onPress: () => {
              resolve(true);
            },
          },
        ]);
      });
      if (!confirmed || !valid()) return;
      sent = createIdempotencyKey('mob-draft');
      const started = await startConfirmedDraft(
        api,
        { ...prepared.version, requestId: sent },
        lastReadId.current,
        () => (valid() ? current.current : null),
      );
      if (!valid()) return;
      if (!started) setNotice('revision');
      else setSnapshot({ online: true, job: started });
    } catch (err) {
      if (!valid()) return;
      if (running) setNotice('macStopFailed');
      else if (err instanceof ApiError && err.status === 409)
        setNotice(err.body?.error.details?.['error'] === 'busy' ? 'busy' : 'revision');
      else {
        uncertain.current = sent;
        setNotice(sent ? 'macCheck' : 'needSave');
      }
    } finally {
      if (valid()) {
        setPending(false);
        setRefresh((n) => n + 1);
      }
    }
  };

  const button = running
    ? 'macStop'
    : failed || snapshot?.online === false
      ? 'macCheckAgain'
      : check
        ? 'macReviewed'
        : saved
          ? 'saved'
          : 'macReview';
  const hint = !connected
    ? 'macPhoneOffline'
    : failed
      ? 'macStatusFailed'
      : !snapshot
        ? 'connecting'
        : !snapshot.online
          ? 'offline'
          : (notice ?? (check ? 'macCheck' : blocked ? 'needSave' : null));
  return (
    <AdaptCard label={label}>
      <View style={styles.content}>
        <Text style={[styles.title, { color: colors.ink }]} numberOfLines={2}>
          {title}
        </Text>
        <Text style={[styles.caption, { color: colors.ink2 }]}>
          {changed ? t('draftBrowser.macChanged') : versionText(version)}
        </Text>
        <Text style={[styles.caption, { color: colors.ink2 }]}>
          {account} {limit}
        </Text>
        {job && (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.status, { color: saved ? colors.ok : colors.ink }]}
          >
            {previous ? t('draftBrowser.macEarlier') + ' ' + versionText(job) + '\n' : ''}
            {jobMessage(job)}
          </Text>
        )}
        {hint && (
          <Text style={[styles.caption, { color: colors.ink2 }]}>{t(`draftBrowser.${hint}`)}</Text>
        )}
        {(!saved || failed) && (
          <Pressable
            onPress={() => void act()}
            accessibilityRole="button"
            accessibilityState={{ disabled, busy }}
            disabled={disabled}
            style={({ pressed }) => [
              styles.button,
              { backgroundColor: colors.ink, opacity: disabled || pressed ? 0.55 : 1 },
            ]}
          >
            {busy && <ActivityIndicator size="small" color={colors.surface} />}
            <Text style={[styles.buttonText, { color: colors.surface }]}>
              {t(`draftBrowser.${button}`)}
            </Text>
          </Pressable>
        )}
      </View>
    </AdaptCard>
  );
}

const styles = StyleSheet.create({
  content: { gap: 8 },
  title: { fontSize: 16, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 19 },
  status: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  button: {
    flexDirection: 'row',
    gap: 8,
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
});
