import { Skia, type SkImage } from '@shopify/react-native-skia';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, type View } from 'react-native';
import { t } from '../i18n';
import { landingSpot, type CleanupKind, type CleanupRect } from '../lib/botCleanupMotion';
import {
  cleanupKey,
  createCleanupQueue,
  createCleanupStore,
  type CleanupPart,
  type CleanupStore,
} from '../lib/botCleanupStore';
import type { SharedBotSession } from '../lib/sharedBot';
import { CHAT_METRICS } from '../theme/chatPalette';
import {
  BotCleanupOverlay,
  type BotCleanupOverlayHandle,
  type CleanupPerformance,
} from './BotCleanupOverlay';

export type ViewHandle = React.ComponentRef<typeof View>;

/** What a message row needs: the states to show, and how to register and clean up a bubble. */
export interface BotCleanupApi {
  store: CleanupStore;
  register(key: string, view: ViewHandle | null): void;
  request(taskId: string, part: CleanupPart): void;
}

interface Job {
  key: string;
  taskId: string;
  part: CleanupPart;
  kind: CleanupKind;
  side: 'left' | 'right';
}

interface Options {
  /** Removes the message on the Mac and shows the turn as it is afterwards. */
  bot: SharedBotSession;
  reducedMotion: boolean;
  isDark: boolean;
  /** The header Bot, where the cleaning Bot jumps from and back to. */
  headerRef: React.RefObject<ViewHandle | null>;
  /** The overlay's frame: the whole screen. */
  stageRef: React.RefObject<ViewHandle | null>;
  /** The part of the screen where messages show (below the header, above the composer). */
  visibleArea: () => CleanupRect;
}

/** More waiting than this, and the rest fade out together instead of each getting a show. */
const MERGE_AFTER = 2;
/** A fading bubble is gone and its space closed after this long (see CleanupBubble). */
const FADE_MS = 480;

function measure(view: ViewHandle | null): Promise<CleanupRect | null> {
  return new Promise((resolve) => {
    if (view === null) {
      resolve(null);
      return;
    }
    view.measureInWindow((x, y, w, h) => {
      resolve(w > 0 && h > 0 ? { x, y, w, h } : null);
    });
  });
}

async function snapshot(view: ViewHandle): Promise<SkImage | null> {
  const tag = findNodeHandle(view);
  if (tag === undefined || tag === 0) return null;
  try {
    return await Skia.Image.MakeImageFromViewTag(tag);
  } catch {
    return null;
  }
}

function announce(kind: CleanupKind): void {
  AccessibilityInfo.announceForAccessibility(
    t(kind === 'blow' ? 'mobile.botRecalled' : 'mobile.botDeleted'),
  );
}

/**
 * The Bot cleaning up messages (mobile-bot-cleanup): one at a time through a queue, each with
 * its own performance on the overlay; under Reduce Motion the message fades and the gap closes.
 */
export function useBotCleanup({
  bot,
  reducedMotion,
  isDark,
  headerRef,
  stageRef,
  visibleArea,
}: Options): {
  api: BotCleanupApi;
  overlay: React.JSX.Element;
  botAway: boolean;
} {
  const store = useMemo(createCleanupStore, []);
  const views = useRef(new Map<string, ViewHandle>());
  const overlayRef = useRef<BotCleanupOverlayHandle>(null);
  const [botAway, setBotAway] = useState(false);
  const options = useRef({ reducedMotion, visibleArea });
  options.current = { reducedMotion, visibleArea };
  const resting = useRef<{ x: number; y: number } | null>(null);
  const requested = useRef(new Set<string>());

  /** Fades the bubble out in place, then lets the turn show what the Mac has now. */
  const fade = useCallback(
    (taskId: string, part: CleanupPart) => {
      const key = cleanupKey(taskId, part);
      if (!views.current.has(key)) {
        bot.release(taskId, part);
        return Promise.resolve();
      }
      store.set(key, 'fading');
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          bot.release(taskId, part);
          resolve();
        }, FADE_MS);
      });
    },
    [bot, store],
  );

  const queue = useMemo(() => {
    const play = async (job: Job): Promise<void> => {
      const stage = await measure(stageRef.current);
      const target = await measure(views.current.get(job.key) ?? null);
      const view = views.current.get(job.key) ?? null;
      if (options.current.reducedMotion || stage === null || target === null || view === null) {
        announce(job.kind);
        await fade(job.taskId, job.part);
        return;
      }
      if (queue.size > MERGE_AFTER + 1) {
        // Too many at once: the ones after this fade out together while the Bot does this one.
        for (let extra = queue.take(); extra !== undefined; extra = queue.take())
          void fade(extra.taskId, extra.part);
      }
      const image = await snapshot(view);
      const header = await measure(headerRef.current);
      const handle = overlayRef.current;
      if (image === null || header === null || handle === null) {
        announce(job.kind);
        await fade(job.taskId, job.part);
        return;
      }
      const others: CleanupRect[] = [];
      for (const [key, other] of views.current) {
        if (key === job.key) continue;
        const rect = await measure(other);
        if (rect !== null) others.push({ ...rect, x: rect.x - stage.x, y: rect.y - stage.y });
      }
      const local = { ...target, x: target.x - stage.x, y: target.y - stage.y };
      const area = options.current.visibleArea();
      const size = CHAT_METRICS.heroAvatar;
      const corner = landingSpot(local, job.side, size, area, others);
      const home = {
        x: header.x - stage.x + header.w / 2,
        y: header.y - stage.y + header.h / 2,
      };
      const performance: CleanupPerformance = {
        kind: job.kind,
        image,
        rect: local,
        side: job.side,
        from: resting.current ?? home,
        spot: { x: corner.x + size / 2, y: corner.y + size / 2 },
        home,
        returnHome: !queue.hasNext(),
        onStart: () => {
          store.set(job.key, 'hidden');
          setBotAway(true);
        },
        onReflow: () => {
          store.set(job.key, 'collapsing');
          announce(job.kind);
        },
      };
      await handle.play(performance);
      image.dispose();
      bot.release(job.taskId, job.part);
      if (performance.returnHome) {
        resting.current = null;
        setBotAway(false);
      } else {
        resting.current = performance.spot;
      }
    };
    return createCleanupQueue<Job>(play);
  }, [bot, fade, headerRef, stageRef, store]);

  // Removed on another device: it fades out and the space closes, without the Bot.
  useEffect(
    () =>
      bot.onRemoved(({ taskId, part }) => {
        const key = cleanupKey(taskId, part);
        if (requested.current.has(key)) return;
        requested.current.add(key);
        void fade(taskId, part);
      }),
    [bot, fade],
  );

  const api = useMemo<BotCleanupApi>(
    () => ({
      store,
      register(key, view) {
        if (view === null) views.current.delete(key);
        else views.current.set(key, view);
      },
      request(taskId, part) {
        const key = cleanupKey(taskId, part);
        if (requested.current.has(key)) return;
        requested.current.add(key);
        const kind: CleanupKind = part === 'text' ? 'blow' : 'burn';
        // The Bot only performs once the Mac has removed the message; on failure it stays put.
        void bot.remove(taskId, part).then((result) => {
          if (result === null) {
            requested.current.delete(key);
            return;
          }
          if (result.already) {
            announce(kind);
            void fade(taskId, part);
            return;
          }
          // Recalling a turn still in progress takes its unfinished reply with it.
          const reply = cleanupKey(taskId, 'reply');
          if (result.cancelled && part === 'text' && views.current.has(reply))
            store.set(reply, 'fading');
          queue.push({ key, taskId, part, kind, side: part === 'text' ? 'left' : 'right' });
        });
      },
    }),
    [bot, fade, queue, store],
  );

  return {
    api,
    overlay: <BotCleanupOverlay ref={overlayRef} isDark={isDark} />,
    botAway,
  };
}
