import * as Linking from 'expo-linking';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionSheetIOS, Alert, Platform } from 'react-native';
import { t } from '../i18n';
import { AWAY_LIMIT_BYTES, AwayLimitError, mediaSize } from '../lib/awayMedia';
import { formatApiError, nativeFetch } from '../lib/client';
import { hapticError, hapticLight, hapticSuccess } from '../lib/haptics';
import { saveMediaToPhotos, shareMediaFile, type MediaDownloadKind } from '../lib/mediaDownload';
import { expoMediaDownloadAdapter } from '../lib/mediaDownloadNative';

import { useAwayMedia } from './useAwayMedia';

export type MediaDownloadStatus = 'idle' | 'downloading' | 'done';
export type MediaDownloadDoneTarget = 'photos' | 'share' | null;

export interface MediaDownloadTarget {
  /** Resolves the signed remote URL (or local file URI) to download. */
  resolveUrl: () => Promise<string | null>;
  kind: MediaDownloadKind;
  title?: string | null;
  contentType?: string | null;
}

export interface UseMediaDownloadActionResult {
  status: MediaDownloadStatus;
  progressPercent: number | null;
  doneTarget: MediaDownloadDoneTarget;
  trigger: (target: MediaDownloadTarget) => void;
  reset: () => void;
}

export function useMediaDownloadAction(): UseMediaDownloadActionResult {
  const [status, setStatus] = useState<MediaDownloadStatus>('idle');
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [doneTarget, setDoneTarget] = useState<MediaDownloadDoneTarget>(null);

  const { away } = useAwayMedia();
  const awayRef = useRef(away);
  useEffect(() => {
    awayRef.current = away;
  }, [away]);

  const reset = useCallback(() => {
    setStatus('idle');
    setProgressPercent(null);
    setDoneTarget(null);
  }, []);

  useEffect(() => {
    if (status !== 'done') return;
    const timer = setTimeout(() => {
      setStatus('idle');
      setDoneTarget(null);
    }, 2400);
    return () => {
      clearTimeout(timer);
    };
  }, [status]);

  const runSave = useCallback(
    async (destination: 'photos' | 'share', target: MediaDownloadTarget) => {
      setStatus('downloading');
      setProgressPercent(null);
      setDoneTarget(null);

      const failTitle =
        target.kind === 'video'
          ? t('mobile.mediaDownloadFailedTitle')
          : t('mobile.mediaDownloadImageFailedTitle');

      let resolvedUrl: string | null;
      try {
        resolvedUrl = await target.resolveUrl();
      } catch (err) {
        hapticError();
        setStatus('idle');
        setProgressPercent(null);
        Alert.alert(failTitle, err instanceof Error ? err.message : String(err));
        return;
      }

      if (resolvedUrl === null || resolvedUrl.trim() === '') {
        hapticError();
        setStatus('idle');
        setProgressPercent(null);
        Alert.alert(failTitle, 'Media URL unavailable');
        return;
      }

      const onProgress = (fraction: number) => {
        const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
        setProgressPercent(pct);
      };

      if (awayRef.current) {
        try {
          const size = await mediaSize(resolvedUrl, nativeFetch);
          if (size === null || size > AWAY_LIMIT_BYTES) throw new AwayLimitError();
        } catch (err) {
          hapticError();
          setStatus('idle');
          Alert.alert(failTitle, formatApiError(err));
          return;
        }
      }

      if (destination === 'photos') {
        const result = await saveMediaToPhotos(resolvedUrl, {
          kind: target.kind,
          title: target.title,
          contentType: target.contentType,
          onProgress,
          adapter: expoMediaDownloadAdapter,
        });

        setProgressPercent(null);
        if (result.ok) {
          hapticSuccess();
          setDoneTarget('photos');
          setStatus('done');
        } else if (result.reason === 'permission_denied') {
          hapticError();
          setStatus('idle');
          Alert.alert(
            t('mobile.mediaPhotosPermissionTitle'),
            t('mobile.mediaPhotosPermissionDesc'),
            [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('mobile.mediaOpenSettings'),
                onPress: () => {
                  void Linking.openSettings();
                },
              },
            ],
          );
        } else {
          hapticError();
          setStatus('idle');
          Alert.alert(failTitle, result.message);
        }
        return;
      }

      const result = await shareMediaFile(resolvedUrl, {
        kind: target.kind,
        title: target.title,
        contentType: target.contentType,
        onProgress,
        adapter: expoMediaDownloadAdapter,
      });

      setProgressPercent(null);
      if (result.ok) {
        hapticSuccess();
        setDoneTarget('share');
        setStatus('done');
      } else {
        hapticError();
        setStatus('idle');
        Alert.alert(failTitle, result.message);
      }
    },
    [],
  );

  const trigger = useCallback(
    (target: MediaDownloadTarget) => {
      if (status === 'downloading') return;
      hapticLight();

      const photosLabel = t('mobile.mediaSaveSheetSaveToPhotos');
      const filesLabel = t('mobile.mediaSaveSheetSaveToFilesOrShare');
      const cancelLabel = t('common.cancel');

      if (Platform.OS === 'ios') {
        ActionSheetIOS.showActionSheetWithOptions(
          {
            options: [photosLabel, filesLabel, cancelLabel],
            cancelButtonIndex: 2,
          },
          (buttonIndex) => {
            if (buttonIndex === 0) {
              void runSave('photos', target);
            } else if (buttonIndex === 1) {
              void runSave('share', target);
            }
          },
        );
      } else {
        Alert.alert(t('mobile.mediaSaveToPhone'), undefined, [
          {
            text: photosLabel,
            onPress: () => {
              void runSave('photos', target);
            },
          },
          {
            text: filesLabel,
            onPress: () => {
              void runSave('share', target);
            },
          },
          { text: cancelLabel, style: 'cancel' },
        ]);
      }
    },
    [runSave, status],
  );

  return {
    status,
    progressPercent,
    doneTarget,
    trigger,
    reset,
  };
}
