import { Image } from 'expo-image';
import { createVideoPlayer, type VideoPlayer, type VideoThumbnail } from 'expo-video';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatBytes } from '../i18n';
import { af } from '../i18n/aiFill';
import { mediaSize } from '../lib/awayMedia';
import { nativeFetch } from '../lib/client';
import {
  cropPlacement,
  failureReason,
  frameKey,
  FrameQueue,
  type CoverCrop,
  type FrameState,
} from '../lib/videoFrameCover';
import { useTheme } from '../theme/theme';

const MAX_WIDTH = 720;
const READY_TIMEOUT_MS = 20000;

/** A frame can only be grabbed once the player has loaded the video. */
function untilReady(player: VideoPlayer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (player.status === 'readyToPlay') {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      sub.remove();
      reject(new Error('network timeout'));
    }, READY_TIMEOUT_MS);
    const sub = player.addListener('statusChange', ({ status, error }) => {
      if (status === 'readyToPlay') {
        clearTimeout(timer);
        sub.remove();
        resolve();
      } else if (status === 'error') {
        clearTimeout(timer);
        sub.remove();
        reject(new Error(error?.message ?? 'unreadable'));
      }
    });
  });
}
const cache = new Map<string, VideoThumbnail>();
const queue = new FrameQueue();

export interface VideoFrameCoverProps {
  /** Where the video can be read from (the Mac, with Range); null: it cannot. */
  videoUrl: string | null;
  assetId: string | null;
  /** Changes when the video file does, so an old frame is never shown. */
  version: string;
  seconds: number;
  crop?: CoverCrop | undefined;
  /** Remote connection: nothing is fetched until the user taps. */
  waitForTap: boolean;
  width: number;
  height: number;
}

/**
 * One frame of the video as the cover: the same one on the adapt card and the
 * publish preview. The frame is grabbed once, kept, and the player let go; only
 * one grab runs at a time and leaving the screen cancels a waiting one. A
 * failure says why instead of leaving a grey box (QC-274).
 */
export function VideoFrameCover(props: VideoFrameCoverProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors } = theme;
  const { videoUrl, assetId, version, seconds, crop, waitForTap, width, height } = props;
  const key = assetId === null ? null : frameKey(assetId, version, seconds, MAX_WIDTH);
  const [thumb, setThumb] = useState<VideoThumbnail | null>(
    key === null ? null : (cache.get(key) ?? null),
  );
  const [state, setState] = useState<FrameState>(
    thumb !== null
      ? { kind: 'ready' }
      : waitForTap
        ? { kind: 'tap', why: 'remote' }
        : { kind: 'idle' },
  );
  const [wanted, setWanted] = useState(!waitForTap);
  const [size, setSize] = useState<number | null>(null);

  useEffect(() => {
    if (!waitForTap || videoUrl === null || wanted) return;
    const abort = new AbortController();
    mediaSize(videoUrl, nativeFetch, abort.signal).then(setSize, () => {
      setSize(null);
    });
    return () => {
      abort.abort();
    };
  }, [waitForTap, videoUrl, wanted]);

  useEffect(() => {
    if (thumb !== null || !wanted) return;
    if (videoUrl === null || key === null) {
      setState({ kind: 'failed', reason: 'no_video' });
      return;
    }
    let cancelled = false;
    setState({ kind: 'loading' });
    void queue
      .run(
        async () => {
          const player = createVideoPlayer({ uri: videoUrl });
          try {
            await untilReady(player);
            const [first] = await player.generateThumbnailsAsync(seconds, { maxWidth: MAX_WIDTH });
            return first ?? null;
          } finally {
            player.release();
          }
        },
        () => cancelled,
      )
      .then((result) => {
        if (cancelled) return;
        if (result === null) {
          setState({ kind: 'failed', reason: 'unreadable' });
          return;
        }
        cache.set(key, result);
        setThumb(result);
        setState({ kind: 'ready' });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ kind: 'failed', reason: failureReason(err, true) });
      });
    return () => {
      cancelled = true;
    };
  }, [thumb, wanted, videoUrl, key, seconds]);

  const place =
    thumb !== null
      ? cropPlacement(crop, { width, height }, { width: thumb.width, height: thumb.height })
      : null;

  return (
    <View style={[styles.box, { width, height, backgroundColor: colors.sunken }]}>
      {thumb !== null && place !== null ? (
        <Image source={thumb} style={{ position: 'absolute', ...place }} contentFit="fill" />
      ) : state.kind === 'loading' ? (
        <ActivityIndicator color={colors.ink3} />
      ) : state.kind === 'tap' ? (
        <Pressable
          onPress={() => {
            setWanted(true);
          }}
          accessibilityRole="button"
          style={styles.note}
        >
          <Text style={[styles.noteText, { color: colors.accent }]}>{af('frameTap')}</Text>
          {size !== null && (
            <Text style={[styles.noteText, { color: colors.ink3 }]}>
              {af('frameSize', { size: formatBytes(size) })}
            </Text>
          )}
        </Pressable>
      ) : state.kind === 'failed' ? (
        <View style={styles.note}>
          <Text style={[styles.noteText, { color: colors.ink3 }]}>
            {state.reason === 'no_video'
              ? af('frameNoVideo')
              : state.reason === 'offline'
                ? af('frameOffline')
                : af('frameUnreadable')}
          </Text>
          {state.reason !== 'no_video' && (
            <Pressable
              onPress={() => {
                setThumb(null);
                setWanted(false);
                setTimeout(() => {
                  setWanted(true);
                }, 0);
              }}
              accessibilityRole="button"
            >
              <Text style={[styles.noteText, { color: colors.accent }]}>{af('retry')}</Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  note: { padding: 12, alignItems: 'center', gap: 6 },
  noteText: { fontSize: 13, textAlign: 'center' },
});
