import { RELAY_APP_ID } from './relay-script.js';
import { PublishFailure, isOffline, wechatCode } from './errors.js';
import type { Fetch } from './cloudflare.js';

export interface RelayHealth {
  version: string;
  protocol: number;
}

interface RelayErrorBody {
  error?: { code?: unknown; wx_errcode?: unknown; wx_errmsg?: unknown; ip?: unknown };
}

/** Article fields the relay passes to draft/add and draft/update. */
export interface RelayArticle {
  title: string;
  author: string;
  digest: string;
  content: string;
  content_source_url: string;
  thumb_media_id: string;
  need_open_comment: boolean;
  only_fans_can_comment: boolean;
}

/**
 * Talks to the user's relay Worker (`services/wechat-relay`). The relay
 * token goes in the Authorization header only; nothing here is logged.
 */
export class RelayClient {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly fetchImpl: Fetch = (input, init) => fetch(input, init),
    private readonly timeoutMs = 60_000,
  ) {}

  /** Unauthenticated: proves it is this App's relay and which version runs. */
  async health(signal?: AbortSignal): Promise<RelayHealth> {
    const body = await this.request('GET', '/v1/health', undefined, signal);
    const { app, version, protocol } = body as {
      app?: unknown;
      version?: unknown;
      protocol?: unknown;
    };
    if (app !== RELAY_APP_ID || typeof version !== 'string' || typeof protocol !== 'number') {
      throw new PublishFailure(
        'relay_not_deployed',
        'no relay of this App answers at this address',
      );
    }
    return { version, protocol };
  }

  /** Mac → relay (token accepted) and relay → 公眾號 (access token issued). */
  async test(signal?: AbortSignal): Promise<RelayHealth> {
    const body = await this.request('POST', '/v1/test', undefined, signal);
    const { version, protocol } = body as { version?: unknown; protocol?: unknown };
    return {
      version: typeof version === 'string' ? version : '',
      protocol: typeof protocol === 'number' ? protocol : 0,
    };
  }

  async uploadImage(
    bytes: Buffer,
    fileName: string,
    mime: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const body = await this.request('POST', '/v1/images', { bytes, fileName, mime }, signal);
    const url = (body as { url?: unknown }).url;
    if (typeof url !== 'string' || url === '') {
      throw new PublishFailure('wechat_image_rejected', '公眾號 returned no image URL');
    }
    return url;
  }

  async uploadCover(
    bytes: Buffer,
    fileName: string,
    mime: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const body = await this.request('POST', '/v1/covers', { bytes, fileName, mime }, signal);
    const mediaId = (body as { media_id?: unknown }).media_id;
    if (typeof mediaId !== 'string' || mediaId === '') {
      throw new PublishFailure('wechat_cover_rejected', '公眾號 returned no cover media_id');
    }
    return mediaId;
  }

  /** Creates a draft, or rewrites `mediaId`'s; returns the draft's media_id. */
  async saveDraft(
    article: RelayArticle,
    mediaId: string | null,
    signal?: AbortSignal,
  ): Promise<string> {
    const payload = JSON.stringify(mediaId === null ? { article } : { media_id: mediaId, article });
    const body = await this.request('POST', '/v1/drafts', payload, signal);
    const id = (body as { media_id?: unknown }).media_id;
    if (typeof id !== 'string' || id === '') {
      throw new PublishFailure('wechat_error', '公眾號 returned no draft media_id');
    }
    return id;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body: string | RawImage | undefined,
    signal: AbortSignal | undefined,
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url.replace(/\/+$/, '')}${path}`, {
        method,
        headers: {
          ...(method === 'POST' ? { authorization: `Bearer ${this.token}` } : {}),
          ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
          ...(typeof body === 'object'
            ? { 'content-type': body.mime, 'x-file-name': encodeURIComponent(body.fileName) }
            : {}),
        },
        ...(body === undefined
          ? {}
          : { body: typeof body === 'string' ? body : new Uint8Array(body.bytes) }),
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
    } catch (err) {
      if (signal?.aborted === true) throw err;
      throw new PublishFailure(
        isOffline(err) ? 'network_unavailable' : 'relay_unreachable',
        'the relay did not answer',
      );
    }
    let parsed: unknown = null;
    try {
      parsed = await res.json();
    } catch {
      // workers.dev serves an HTML page when no Worker has this name.
    }
    if (res.ok && parsed !== null) return parsed;
    const err = (parsed as RelayErrorBody | null)?.error;
    const code = typeof err?.code === 'string' ? err.code : null;
    if (res.status === 401 || code === 'unauthorized') {
      throw new PublishFailure('relay_token_invalid', 'the relay refused its token');
    }
    if (code === 'not_found') {
      throw new PublishFailure(
        'relay_outdated',
        'the relay does not know this request; redeploy it',
      );
    }
    if (code === 'not_configured') {
      throw new PublishFailure('wechat_credentials_invalid', 'the relay has no AppID or AppSecret');
    }
    if (code === 'payload_too_large') {
      throw new PublishFailure('wechat_image_rejected', 'the image is too large for 公眾號');
    }
    if (code === 'wechat_error' && typeof err?.wx_errcode === 'number') {
      const errcode = err.wx_errcode;
      const errmsg = typeof err.wx_errmsg === 'string' ? err.wx_errmsg : null;
      const ip = typeof err.ip === 'string' ? err.ip : null;
      throw new PublishFailure(wechatCode(errcode), `公眾號 errcode ${String(errcode)}`, {
        errcode,
        errmsg,
        ip,
      });
    }
    if (code === 'wechat_unreachable') {
      throw new PublishFailure('wechat_error', 'the relay could not reach 公眾號');
    }
    if (parsed === null || res.status === 404) {
      throw new PublishFailure('relay_not_deployed', 'no relay answers at this address');
    }
    throw new PublishFailure('relay_unreachable', `the relay answered ${String(res.status)}`);
  }
}

/** An image as the raw request body (the relay does not parse multipart). */
interface RawImage {
  bytes: Buffer;
  fileName: string;
  mime: string;
}
