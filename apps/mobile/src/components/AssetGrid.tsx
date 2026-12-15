import type { AssetKind, AssetRecord } from '@qiu-creator/contracts';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { t, useLocale } from '../i18n';
import {
  affectsAssetGrid,
  assetUri,
  EMPTY_PAGE,
  loadWorkImages,
  mergeAssetPage,
  pickCopy,
  pictureState,
  pictureEvent,
  readLibraryPage,
  searchWorkImages,
  signImages,
} from '../lib/assetLibrary';
import { formatApiError } from '../lib/client';
import { useSession } from '../state/session';
import { useAwayMedia } from './useAwayMedia';
import { useTheme } from '../theme/theme';

interface GridOptions {
  kind?: AssetKind;
  query: string;
  workId?: string;
  limit: number;
}

export function useAssetGrid({ kind, query, workId, limit }: GridOptions) {
  const { client, status, lastEvent, reprobeEndpoints } = useSession();
  const [page, setPage] = useState(EMPTY_PAGE);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<'loading' | 'refreshing' | 'more' | 'idle'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [retryMore, setRetryMore] = useState(false);
  const request = useRef(0);
  const pending = useRef(false);
  const workImages = useRef<AssetRecord[] | null>(null);
  const current = useRef(EMPTY_PAGE);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 280);
    return () => {
      clearTimeout(timer);
    };
  }, [query]);

  const load = useCallback(
    async (mode: 'loading' | 'refreshing' | 'more') => {
      const previous = mode === 'more' ? current.current : EMPTY_PAGE;
      if (mode === 'more' && (pending.current || previous.nextOffset === null)) return;
      const seq = ++request.current;
      if (mode === 'loading') {
        current.current = EMPTY_PAGE;
        setPage(EMPTY_PAGE);
        setThumbUrls({});
      }
      setError(null);
      setRetryMore(mode === 'more');
      if (status === 'unconfigured') {
        setPhase('idle');
        setError(t('mobile.worksEmptyDisconnectedTitle'));
        return;
      }
      pending.current = true;
      setPhase(mode);
      try {
        if (status === 'offline') {
          if (mode !== 'loading') await reprobeEndpoints();
          if (seq === request.current) setError(t('mobile.connStatusOffline'));
          return;
        }
        let next;
        if (workId) {
          const images = workImages.current ?? (await loadWorkImages(client, workId));
          if (seq !== request.current) return;
          workImages.current = images;
          const offset = previous.nextOffset ?? 0;
          const filtered = searchWorkImages(images, debouncedQuery);
          next = mergeAssetPage(previous, {
            items: filtered.slice(offset, offset + limit),
            offset,
            total: filtered.length,
          });
        } else {
          next = await readLibraryPage(client.assets, previous, {
            kind,
            q: debouncedQuery || undefined,
            limit,
          });
          if (seq !== request.current) return;
        }
        const seen = new Set(previous.assets.map((a) => a.id));
        const ids = next.assets
          .filter((a) => a.kind === 'image' && !seen.has(a.id))
          .map((a) => a.id);
        const urls = await signImages(client.media, ids, 'thumbnail').catch(() => ({}));
        if (seq !== request.current) return;
        current.current = next;
        setPage(next);
        setThumbUrls((old) => (mode === 'more' ? { ...old, ...urls } : urls));
      } catch (err) {
        if (seq === request.current) setError(formatApiError(err));
      } finally {
        if (seq === request.current) {
          pending.current = false;
          setPhase('idle');
        }
      }
    },
    [client, debouncedQuery, kind, limit, reprobeEndpoints, status, workId],
  );

  useEffect(() => {
    workImages.current = null;
  }, [client, workId, status]);

  useEffect(() => {
    void load('loading');
    return () => {
      request.current += 1;
    };
  }, [load]);

  const previousEvent = useRef(lastEvent);
  useEffect(() => {
    if (!lastEvent || lastEvent === previousEvent.current) return;
    previousEvent.current = lastEvent;
    if (affectsAssetGrid(lastEvent, workId)) {
      workImages.current = null;
      void load('loading');
    }
  }, [lastEvent, load, workId]);

  const refresh = useCallback(() => {
    workImages.current = null;
    void load('refreshing');
  }, [load]);
  const more = () => void load('more');
  const hasMore = page.nextOffset !== null;
  return {
    ...page,
    removeTrashed: (id: string) => {
      const before = current.current;
      const index = before.assets.findIndex((asset) => asset.id === id);
      if (index >= 0) {
        current.current = {
          ...before,
          assets: before.assets.filter((asset) => asset.id !== id),
          semanticCount:
            before.semanticCount - Number(index >= before.assets.length - before.semanticCount),
        };
        setPage(current.current);
      }
      refresh();
    },
    thumbUrls,
    debouncedQuery,
    error,
    refresh,
    loading: phase === 'loading' || (phase === 'refreshing' && !page.assets.length),
    refreshing: phase === 'refreshing',
    onEndReached: hasMore && !error && phase === 'idle' ? more : undefined,
    footer:
      page.assets.length > 0 && (error || hasMore) ? (
        <AssetGridFooter
          error={error}
          loading={phase !== 'idle'}
          onPress={error && !retryMore ? refresh : more}
        />
      ) : undefined,
  };
}

function AssetGridFooter({
  error,
  loading,
  onPress,
}: {
  error: string | null;
  loading: boolean;
  onPress: () => void;
}) {
  const {
    theme: { colors },
  } = useTheme();
  const locale = useLocale();
  return (
    <Pressable
      accessibilityRole="button"
      style={styles.footer}
      disabled={loading}
      onPress={onPress}
    >
      {loading ? (
        <ActivityIndicator color={colors.ink2} />
      ) : (
        <>
          {error && <Text style={{ color: colors.ink2 }}>{error}</Text>}
          <Text style={{ color: colors.ink, fontWeight: '600' }}>
            {error
              ? t('common.retry')
              : pickCopy(locale, { zhHant: '載入更多', zhHans: '加载更多', en: 'Load more' })}
          </Text>
        </>
      )}
    </Pressable>
  );
}

interface PictureProps {
  assetId?: string;
  url?: string;
  preview?: boolean;
  label: string;
  onReady?: (ready: boolean) => void;
  size?: number;
  disabled?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}

export function AssetPicture(props: PictureProps) {
  const { activeServerUrl, endpointEpoch } = useSession();
  const uri = props.url && props.assetId ? assetUri(props.url, activeServerUrl) : props.url;
  return (
    <PictureAttempt
      key={props.assetId ? `${endpointEpoch}:${uri ?? props.assetId}` : uri}
      {...props}
      url={uri}
    />
  );
}

function PictureAttempt({
  assetId,
  url,
  preview,
  label,
  onReady,
  size,
  disabled,
  onPress,
  onLongPress,
}: PictureProps) {
  const { client, status, activeServerUrl, reprobeEndpoints } = useSession();
  const { away } = useAwayMedia();
  const {
    theme: { colors },
  } = useTheme();
  const locale = useLocale();
  const [attempt, setAttempt] = useState(0);
  const [state, dispatch] = useReducer(pictureEvent, url, (uri) =>
    preview && assetId ? { phase: 'signing' as const } : pictureState(uri),
  );
  const offline = Boolean(assetId) && (status === 'offline' || status === 'unconfigured');
  const ready = state.phase === 'ready';
  const failed = state.phase === 'failed' || state.phase === 'unavailable';
  const uri = 'uri' in state ? state.uri : undefined;

  useEffect(() => {
    onReady?.(ready && !offline);
  }, [ready, offline, onReady]);

  useEffect(() => {
    if (!assetId || (attempt === 0 && !preview)) return;
    if (offline) {
      dispatch({ type: 'signed' });
      return;
    }
    dispatch({ type: 'sign' });
    const request = new AbortController();
    const original = () => signImages(client.media, [assetId], preview ? 'stream' : 'thumbnail');
    const signed =
      preview && away // The Mac cannot make a preview of every picture; a retry asks for the thumbnail.
        ? signImages(client.media, [assetId], attempt === 0 ? 'preview' : 'thumbnail').catch(
            original,
          )
        : original();
    void signed
      .then((urls) => {
        if (request.signal.aborted) return;
        const next = urls[assetId];
        dispatch({ type: 'signed', uri: next ? assetUri(next, activeServerUrl) : undefined });
      })
      .catch(() => {
        if (!request.signal.aborted) dispatch({ type: 'signed' });
      });
    return () => {
      request.abort();
    };
  }, [activeServerUrl, assetId, attempt, away, client, preview, offline]);

  const reason = offline
    ? t('mobile.connStatusOffline')
    : state.phase === 'unavailable'
      ? pickCopy(locale, {
          zhHant: '無法取得圖片',
          zhHans: '无法获取图片',
          en: 'Image unavailable',
        })
      : t('mobile.assetsLoadImageFailed');
  const retry = failed && (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} · ${reason} · ${t('common.retry')}`}
      style={styles.retry}
      onPress={() => {
        if (offline) {
          void reprobeEndpoints().catch(() => undefined);
          return;
        }
        dispatch(assetId ? { type: 'sign' } : { type: 'signed', uri: url });
        setAttempt((n) => n + 1);
      }}
    >
      <Text style={[styles.message, { color: colors.ink, fontWeight: '600' }]}>
        {t('common.retry')}
      </Text>
    </Pressable>
  );
  const picture = failed ? (
    <Text numberOfLines={2} style={[styles.message, { color: colors.ink2 }]}>
      {reason}
    </Text>
  ) : (
    <>
      {uri && (
        <Image
          key={attempt}
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit={preview ? 'contain' : 'cover'}
          accessibilityLabel={label}
          onLoad={() => {
            dispatch({ type: 'loaded', uri });
          }}
          onError={() => {
            dispatch({ type: 'error', uri });
          }}
        />
      )}
      {!ready && <ActivityIndicator color={colors.ink2} />}
    </>
  );
  if (preview)
    return (
      <View style={styles.center}>
        {picture}
        {retry}
      </View>
    );
  return (
    <View style={[styles.tile, { width: size, height: size, backgroundColor: colors.fill }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={320}
        style={({ pressed }) => [styles.center, { opacity: pressed ? 0.75 : 1 }]}
      >
        {picture}
      </Pressable>
      {retry}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 4 },
  message: { fontSize: 12, textAlign: 'center' },
  footer: { minHeight: 44, alignItems: 'center', justifyContent: 'center', gap: 4 },
  retry: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  tile: { borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden' },
});
