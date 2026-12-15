/** What pictures, videos and transfers cost while the phone reaches the Mac over the relay. */

/** Nothing larger goes over the relay: an interrupted transfer would start over. */
export const AWAY_LIMIT_BYTES = 50_000_000;
/** About what one phone gets of the shared 3 Mbps, as in the approved prototype. */
const AWAY_BYTES_PER_SECOND = 300_000;
const MAX_PICTURES = 5000;

/** The transfer has to wait until the phone is at home; see `formatApiError`. */
export class AwayLimitError extends Error {
  constructor() {
    super('too large for the relay');
    this.name = 'AwayLimitError';
  }
}

export function isAwayLimit(err: unknown): boolean {
  return (
    err instanceof AwayLimitError || (err instanceof Error && err.cause instanceof AwayLimitError)
  );
}

export function awaySeconds(bytes: number): number {
  return Math.max(1, Math.round(bytes / AWAY_BYTES_PER_SECOND));
}

interface PicturePair {
  original: string;
  preview: string;
  bytes: number | null;
  cacheKey: string | null;
}

export interface OriginalPicture {
  url: string;
  bytes: number | null;
}

/** The same file under any route: what follows the server's address. */
const pathOf = (url: string): string => {
  const at = url.indexOf('/media/v1/');
  return at === -1 ? url : url.slice(at);
};

/**
 * Which preview belongs to which original. The rest of the app passes originals around as
 * before; a picture without a preview (an older Mac) simply stays the original.
 */
export class AwayPictures {
  private readonly byUrl = new Map<string, PicturePair>();

  add(pair: {
    original: string | null | undefined;
    preview: string | null | undefined;
    bytes?: number | null;
    cacheKey?: string | null;
  }): void {
    if (!pair.original || !pair.preview) return;
    const entry: PicturePair = {
      original: pair.original,
      preview: pair.preview,
      bytes: pair.bytes ?? null,
      cacheKey: pair.cacheKey ?? null,
    };
    for (const url of [pair.original, pair.preview]) {
      this.byUrl.delete(pathOf(url));
      this.byUrl.set(pathOf(url), entry);
    }
    for (const oldest of this.byUrl.keys()) {
      if (this.byUrl.size <= MAX_PICTURES) break;
      this.byUrl.delete(oldest);
    }
  }

  /** The URL to show on this route, for an original or a preview. */
  show(url: string, away: boolean): string {
    const pair = this.byUrl.get(pathOf(url));
    if (pair === undefined) return url;
    return away ? pair.preview : pair.original;
  }

  /** The original behind a preview; null when `url` is not a preview. */
  original(url: string): OriginalPicture | null {
    const pair = this.byUrl.get(pathOf(url));
    if (pair === undefined || pathOf(pair.preview) !== pathOf(url)) return null;
    return { url: pair.original, bytes: pair.bytes };
  }

  /**
   * An image source. A preview is cached by its content: its URL changes with every signature
   * and every time the gateway opens.
   */
  source(url: string): { uri: string; cacheKey?: string } {
    const pair = this.byUrl.get(pathOf(url));
    return pair !== undefined && pair.cacheKey !== null && this.original(url) !== null
      ? { uri: url, cacheKey: pair.cacheKey }
      : { uri: url };
  }
}

export const awayPictures = new AwayPictures();

/** Size of a signed media file, without fetching it. Null when the server does not say. */
export async function mediaSize(
  url: string,
  fetchHead: (url: string, init: { method: 'HEAD'; signal?: AbortSignal }) => Promise<Response>,
  signal?: AbortSignal,
): Promise<number | null> {
  const res = await fetchHead(url, { method: 'HEAD', signal });
  if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
  const size = Number(res.headers.get('content-length') ?? Number.NaN);
  return Number.isSafeInteger(size) && size > 0 ? size : null;
}
