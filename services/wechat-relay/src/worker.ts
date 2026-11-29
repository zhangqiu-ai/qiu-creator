/**
 * 公眾號 relay (QC-137, PT-20261129-002): a small Cloudflare Worker the App
 * deploys into the user's own Cloudflare account. The Mac lays the article
 * out and sends it here; this Worker holds the 公眾號 AppID and AppSecret as
 * secrets, gets an access token and calls the official API. It only creates
 * or updates drafts; it never publishes.
 *
 * Rules (checked by the tests):
 * - Every route but `GET /v1/health` needs `Authorization: Bearer <RELAY_TOKEN>`;
 *   replacing the secret makes the old token fail at once.
 * - No route returns the access token, the AppID or the AppSecret.
 * - No CORS: no `Access-Control-*` headers are ever sent, and requests that
 *   come from a web page (an `Origin` header) are refused.
 * - 公眾號 errors keep their `errcode` and `errmsg`; for 40164 the caller IP
 *   in the message is returned as `ip` (for the IP allowlist).
 *
 * Self-contained on purpose: no imports, so `scripts/bundle.ts` can ship it as
 * one module and the deployed code is exactly what is reviewed here.
 */

/** Marks a Worker as this App's relay (also a plain-text binding, see deploy). */
export const RELAY_APP = 'qiu-creator-wechat-relay';
/** Bump when a route changes in a way an older App or relay cannot handle. */
export const RELAY_PROTOCOL = 1;
/** Replaced at bundle time with `<app version>+<script hash>`. */
declare const __RELAY_VERSION__: string | undefined;
const VERSION = typeof __RELAY_VERSION__ === 'string' ? __RELAY_VERSION__ : 'dev';

const WECHAT = 'https://api.weixin.qq.com';
/** Body images: 公眾號 takes JPG/PNG up to 1 MB (documented; NOT_VERIFIED). */
export const BODY_IMAGE_MAX_BYTES = 1024 * 1024;
/** Permanent image material (cover): up to 10 MB (documented; NOT_VERIFIED). */
export const COVER_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const JSON_MAX_BYTES = 2 * 1024 * 1024;

export interface RelayEnv {
  WX_APPID?: string;
  WX_APPSECRET?: string;
  RELAY_TOKEN?: string;
  /** Tests only: where the 公眾號 API is. */
  WX_API_BASE?: string;
}

interface CachedToken {
  key: string;
  token: string;
  expiresAt: number;
}

/** Per isolate; refreshed on expiry or when 公眾號 says it is no longer valid. */
let cached: CachedToken | null = null;

/** Tests: forget the cached access token. */
export function resetTokenCache(): void {
  cached = null;
}

type ErrorCode =
  | 'unauthorized'
  | 'forbidden_origin'
  | 'not_found'
  | 'method_not_allowed'
  | 'bad_request'
  | 'payload_too_large'
  | 'not_configured'
  | 'wechat_unreachable'
  | 'wechat_error';

interface WechatAnswer {
  errcode?: number;
  errmsg?: string;
  [key: string]: unknown;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

function fail(
  status: number,
  code: ErrorCode,
  extra: { wx_errcode?: number; wx_errmsg?: string; ip?: string | null } = {},
): Response {
  return json({ error: { code, ...extra } }, status);
}

/** The first IPv4 (or else IPv6) address in a 40164 message: `invalid ip 1.2.3.4 ipv6 …`. */
export function callerIp(message: string): string | null {
  const v4 = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/.exec(message)?.[1];
  if (v4 !== undefined) return v4;
  const v6 = /\bip(?:v6)?\s+([0-9a-f:]{3,})/i.exec(message)?.[1];
  return v6 ?? null;
}

/** Constant time for equal lengths, so the token cannot be guessed byte by byte. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function authorized(request: Request, env: RelayEnv): boolean {
  const expected = env.RELAY_TOKEN ?? '';
  const header = request.headers.get('authorization') ?? '';
  const presented = /^Bearer\s+(\S+)$/i.exec(header)?.[1] ?? '';
  return expected !== '' && presented !== '' && sameSecret(presented, expected);
}

class WechatFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    readonly wxErrcode?: number,
    readonly wxErrmsg?: string,
  ) {
    super(code);
  }
}

function base(env: RelayEnv): string {
  return (env.WX_API_BASE ?? WECHAT).replace(/\/+$/, '');
}

async function callWechat(url: string, init: RequestInit): Promise<WechatAnswer> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new WechatFailure(502, 'wechat_unreachable');
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new WechatFailure(502, 'wechat_unreachable');
  }
  if (typeof body !== 'object' || body === null) throw new WechatFailure(502, 'wechat_unreachable');
  const answer = body as WechatAnswer;
  if (typeof answer.errcode === 'number' && answer.errcode !== 0) {
    throw new WechatFailure(502, 'wechat_error', answer.errcode, answer.errmsg ?? '');
  }
  return answer;
}

async function accessToken(env: RelayEnv, fresh = false): Promise<string> {
  const appid = env.WX_APPID ?? '';
  const secret = env.WX_APPSECRET ?? '';
  if (appid === '' || secret === '') throw new WechatFailure(500, 'not_configured');
  // Keyed by the credentials, so a replaced AppSecret never reuses an old token.
  const key = `${appid}:${secret.length}:${secret.slice(-4)}`;
  if (!fresh && cached !== null && cached.key === key && cached.expiresAt > Date.now()) {
    return cached.token;
  }
  const answer = await callWechat(`${base(env)}/cgi-bin/stable_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credential', appid, secret, force_refresh: false }),
  });
  const token = typeof answer['access_token'] === 'string' ? answer['access_token'] : '';
  const ttl = typeof answer['expires_in'] === 'number' ? answer['expires_in'] : 7200;
  if (token === '') throw new WechatFailure(502, 'wechat_unreachable');
  // Five minutes early, so a token never expires mid-request.
  cached = { key, token, expiresAt: Date.now() + Math.max(60, ttl - 300) * 1000 };
  return token;
}

/** Codes 公眾號 uses for an access token that is no longer valid: get a new one, once. */
const STALE_TOKEN = new Set([40001, 40014, 42001]);

async function withToken(
  env: RelayEnv,
  call: (token: string) => Promise<WechatAnswer>,
): Promise<WechatAnswer> {
  try {
    return await call(await accessToken(env));
  } catch (err) {
    if (
      err instanceof WechatFailure &&
      err.wxErrcode !== undefined &&
      STALE_TOKEN.has(err.wxErrcode)
    ) {
      return call(await accessToken(env, true));
    }
    throw err;
  }
}

/**
 * An image sent as the raw request body (`content-type: image/jpeg` or
 * `image/png`, file name in `x-file-name`). Raw rather than multipart, so the
 * relay never parses form data.
 */
async function readImage(request: Request, max: number): Promise<File | Response> {
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > max) return fail(413, 'payload_too_large');
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
  if (type !== 'image/jpeg' && type !== 'image/png') return fail(400, 'bad_request');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0) return fail(400, 'bad_request');
  if (bytes.byteLength > max) return fail(413, 'payload_too_large');
  const raw = request.headers.get('x-file-name') ?? '';
  let name = type === 'image/png' ? 'image.png' : 'image.jpg';
  try {
    const decoded = decodeURIComponent(raw).replace(/[^\p{L}\p{N}._-]/gu, '');
    if (decoded !== '') name = decoded;
  } catch {
    // Keep the default name.
  }
  return new File([new Uint8Array(bytes)], name, { type });
}

async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > JSON_MAX_BYTES) return fail(413, 'payload_too_large');
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, 'bad_request');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return fail(400, 'bad_request');
  }
  return body as Record<string, unknown>;
}

function upload(file: File): FormData {
  const form = new FormData();
  form.set('media', file, file.name);
  return form;
}

/** Only the fields a draft article takes; anything else the Mac sends is dropped. */
const ARTICLE_FIELDS = [
  'title',
  'author',
  'digest',
  'content',
  'content_source_url',
  'thumb_media_id',
  'need_open_comment',
  'only_fans_can_comment',
] as const;

function article(input: unknown): Record<string, unknown> | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const src = input as Record<string, unknown>;
  if (typeof src['title'] !== 'string' || typeof src['content'] !== 'string') return null;
  if (typeof src['thumb_media_id'] !== 'string') return null;
  const out: Record<string, unknown> = { article_type: 'news' };
  for (const k of ARTICLE_FIELDS) {
    const v = src[k];
    if (v === undefined) continue;
    if (k === 'need_open_comment' || k === 'only_fans_can_comment') out[k] = v === true ? 1 : 0;
    else if (typeof v === 'string') out[k] = v;
  }
  return out;
}

async function route(request: Request, env: RelayEnv, path: string): Promise<Response> {
  const token = (call: (t: string) => Promise<WechatAnswer>) => withToken(env, call);
  switch (path) {
    case '/v1/test': {
      await accessToken(env, true);
      return json({ ok: true, version: VERSION, protocol: RELAY_PROTOCOL });
    }
    case '/v1/images': {
      const file = await readImage(request, BODY_IMAGE_MAX_BYTES);
      if (file instanceof Response) return file;
      const answer = await token((t) =>
        callWechat(`${base(env)}/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(t)}`, {
          method: 'POST',
          body: upload(file),
        }),
      );
      return json({ url: typeof answer['url'] === 'string' ? answer['url'] : '' });
    }
    case '/v1/covers': {
      const file = await readImage(request, COVER_IMAGE_MAX_BYTES);
      if (file instanceof Response) return file;
      const answer = await token((t) =>
        callWechat(
          `${base(env)}/cgi-bin/material/add_material?type=image&access_token=${encodeURIComponent(t)}`,
          { method: 'POST', body: upload(file) },
        ),
      );
      return json({
        media_id: typeof answer['media_id'] === 'string' ? answer['media_id'] : '',
        url: typeof answer['url'] === 'string' ? answer['url'] : '',
      });
    }
    case '/v1/drafts': {
      const body = await readJson(request);
      if (body instanceof Response) return body;
      const a = article(body['article']);
      if (a === null) return fail(400, 'bad_request');
      const mediaId = body['media_id'];
      if (mediaId === undefined) {
        const answer = await token((t) =>
          callWechat(`${base(env)}/cgi-bin/draft/add?access_token=${encodeURIComponent(t)}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ articles: [a] }),
          }),
        );
        return json({ media_id: typeof answer['media_id'] === 'string' ? answer['media_id'] : '' });
      }
      if (typeof mediaId !== 'string' || mediaId === '') return fail(400, 'bad_request');
      await token((t) =>
        callWechat(`${base(env)}/cgi-bin/draft/update?access_token=${encodeURIComponent(t)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ media_id: mediaId, index: 0, articles: a }),
        }),
      );
      return json({ media_id: mediaId });
    }
    default:
      return fail(404, 'not_found');
  }
}

export async function handle(request: Request, env: RelayEnv): Promise<Response> {
  const url = new URL(request.url);
  // Browsers send Origin on cross-site requests: this relay is not for web pages.
  if (request.headers.has('origin')) return fail(403, 'forbidden_origin');
  if (url.pathname === '/v1/health') {
    if (request.method !== 'GET') return fail(405, 'method_not_allowed');
    return json({ app: RELAY_APP, version: VERSION, protocol: RELAY_PROTOCOL });
  }
  if (request.method !== 'POST') return fail(405, 'method_not_allowed');
  if (!authorized(request, env)) return fail(401, 'unauthorized');
  try {
    return await route(request, env, url.pathname);
  } catch (err) {
    if (err instanceof WechatFailure) {
      if (err.wxErrcode === undefined) return fail(err.status, err.code);
      const msg = err.wxErrmsg ?? '';
      return fail(err.status, err.code, {
        wx_errcode: err.wxErrcode,
        wx_errmsg: msg,
        ...(err.wxErrcode === 40164 ? { ip: callerIp(msg) } : {}),
      });
    }
    return fail(500, 'wechat_unreachable');
  }
}

export default {
  fetch: (request: Request, env: RelayEnv): Promise<Response> => handle(request, env),
};
