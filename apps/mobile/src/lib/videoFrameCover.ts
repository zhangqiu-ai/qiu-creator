/**
 * Pure logic for showing a video-frame cover on the phone (QC-274): which
 * thing to fetch, how to cut it the way the Mac cuts it, and whether a trip
 * over the network needs a tap first. The native frame grab lives in
 * `components/VideoFrameCover.tsx`.
 */

export interface CoverCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The picture placed inside a box so only the crop shows: the box shows the
 * normalised rectangle `crop` of the whole frame, the same one the Mac cuts.
 * No crop: the whole frame, centred and covering the box (as `cover` does).
 */
export function cropPlacement(
  crop: CoverCrop | undefined,
  box: { width: number; height: number },
  frame: { width: number; height: number },
): { width: number; height: number; left: number; top: number } {
  if (crop === undefined) {
    const scale = Math.max(box.width / frame.width, box.height / frame.height);
    const width = frame.width * scale;
    const height = frame.height * scale;
    return { width, height, left: (box.width - width) / 2, top: (box.height - height) / 2 };
  }
  // The crop covers crop.w of the frame's width: scale the frame so that is the box's width.
  const width = box.width / crop.w;
  const height = box.height / crop.h;
  return { width, height, left: -crop.x * width, top: -crop.y * height };
}

/** Key of a grabbed frame: a different video version, second or size is a different picture. */
export function frameKey(
  assetId: string,
  version: string,
  seconds: number,
  maxWidth: number,
): string {
  return `${assetId}:${version}:${seconds.toFixed(2)}:${String(maxWidth)}`;
}

export type FrameState =
  | { kind: 'idle' }
  | { kind: 'tap'; why: 'remote' }
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'failed'; reason: 'no_video' | 'offline' | 'unreadable' };

/**
 * Over a remote connection (shared, about 3 Mbps) nothing of a video is
 * fetched until the user taps; on the LAN or this machine it loads by itself.
 */
export function needsTapToLoad(connection: 'local' | 'lan' | 'remote'): boolean {
  return connection === 'remote';
}

/** Why a frame could not be shown, as a key the screen words (never a bare grey box). */
export function failureReason(
  error: unknown,
  hasVideo: boolean,
): 'no_video' | 'offline' | 'unreadable' {
  if (!hasVideo) return 'no_video';
  const text = error instanceof Error ? error.message.toLowerCase() : '';
  if (text.includes('network') || text.includes('offline') || text.includes('connection')) {
    return 'offline';
  }
  return 'unreadable';
}

/** One grab at a time: later ones wait, and a cancelled one is skipped. */
export class FrameQueue {
  private tail: Promise<void> = Promise.resolve();

  run<T>(task: () => Promise<T>, cancelled: () => boolean): Promise<T | null> {
    const next = this.tail.then(async () => (cancelled() ? null : task()));
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
