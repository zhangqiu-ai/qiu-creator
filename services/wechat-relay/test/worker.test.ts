import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate, GENERATED_FILE } from '../scripts/bundle-lib.js';
import { RELAY_SCRIPT, RELAY_VERSION } from '../src/generated/script.js';
import {
  BODY_IMAGE_MAX_BYTES,
  callerIp,
  handle,
  RELAY_APP,
  RELAY_PROTOCOL,
  resetTokenCache,
  type RelayEnv,
} from '../src/worker.js';

/** QC-137: the relay Worker against a fake 公眾號 API (no network). */

const ENV: RelayEnv = {
  WX_APPID: 'wx0123456789abcdef',
  WX_APPSECRET: 'secret-0123456789',
  RELAY_TOKEN: 'relay-token-abcdef',
  WX_API_BASE: 'https://wechat.test',
};

interface Seen {
  path: string;
  query: URLSearchParams;
  body: unknown;
  form: FormData | null;
}

/** A scripted 公眾號: each path answers with the next queued reply, else a default. */
class FakeWechat {
  readonly seen: Seen[] = [];
  readonly replies = new Map<string, unknown[]>();
  tokens = 0;

  reply(path: string, ...answers: unknown[]): void {
    this.replies.set(path, [...(this.replies.get(path) ?? []), ...answers]);
  }

  readonly fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    try {
      return Promise.resolve(this.answer(input, init));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  };

  private answer(input: string | URL | Request, init?: RequestInit): Response {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    );
    let body: unknown = null;
    let form: FormData | null = null;
    if (init?.body instanceof FormData) form = init.body;
    else if (typeof init?.body === 'string') body = JSON.parse(init.body) as unknown;
    this.seen.push({ path: url.pathname, query: url.searchParams, body, form });
    const queued = this.replies.get(url.pathname)?.shift();
    if (queued instanceof Error) throw queued;
    if (queued !== undefined) return Response.json(queued);
    switch (url.pathname) {
      case '/cgi-bin/stable_token':
        this.tokens += 1;
        return Response.json({ access_token: `AT${String(this.tokens)}`, expires_in: 7200 });
      case '/cgi-bin/media/uploadimg':
        return Response.json({ url: 'http://mmbiz.qpic.cn/img/1' });
      case '/cgi-bin/material/add_material':
        return Response.json({ media_id: 'THUMB1', url: 'http://mmbiz.qpic.cn/thumb/1' });
      case '/cgi-bin/draft/add':
        return Response.json({ media_id: 'DRAFT1' });
      case '/cgi-bin/draft/update':
        return Response.json({ errcode: 0, errmsg: 'ok' });
      default:
        return Response.json({ errcode: 404, errmsg: 'no such api' });
    }
  }
}

let wx: FakeWechat;
beforeEach(() => {
  resetTokenCache();
  wx = new FakeWechat();
  vi.stubGlobal('fetch', wx.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const req = (
  path: string,
  init: {
    method?: string;
    token?: string | null;
    body?: string | Uint8Array;
    headers?: Record<string, string>;
  } = {},
): Request =>
  new Request(`https://relay.example.workers.dev${path}`, {
    method: init.method ?? 'POST',
    headers: {
      ...(init.token === null
        ? {}
        : { authorization: `Bearer ${init.token ?? ENV.RELAY_TOKEN ?? ''}` }),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: init.body }),
  });

/** A raw image body (the relay takes the bytes, not multipart). */
const image = (
  bytes = 10,
  type = 'image/png',
): { body: Uint8Array; headers: Record<string, string> } => ({
  body: new Uint8Array(bytes),
  headers: { 'content-type': type, 'x-file-name': encodeURIComponent('京都 a.png') },
});

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

const article = {
  title: '標題',
  author: '秋',
  digest: '摘要',
  content: '<p>正文</p>',
  thumb_media_id: 'THUMB1',
  need_open_comment: true,
  only_fans_can_comment: false,
  content_source_url: 'https://example.com',
};

describe('wechat relay (QC-137)', () => {
  it('health is open and names the app and version, nothing else', async () => {
    const res = await handle(req('/v1/health', { method: 'GET', token: null }), ENV);
    expect(res.status).toBe(200);
    expect(await body(res)).toEqual({
      app: RELAY_APP,
      version: 'dev',
      protocol: RELAY_PROTOCOL,
    });
    expect(wx.seen).toEqual([]);
  });

  it('needs the relay token on every other route; a replaced token fails at once', async () => {
    for (const token of [null, 'wrong', `${ENV.RELAY_TOKEN ?? ''}x`]) {
      const res = await handle(req('/v1/test', { token }), ENV);
      expect(res.status).toBe(401);
      expect(await body(res)).toEqual({ error: { code: 'unauthorized' } });
    }
    expect((await handle(req('/v1/test'), ENV)).status).toBe(200);
    // RELAY_TOKEN replaced (a new deployment's env): the old one is refused.
    const rotated = { ...ENV, RELAY_TOKEN: 'relay-token-new' };
    expect((await handle(req('/v1/test'), rotated)).status).toBe(401);
    expect((await handle(req('/v1/test', { token: 'relay-token-new' }), rotated)).status).toBe(200);
    // An unset secret never matches an empty token.
    expect((await handle(req('/v1/test', { token: '' }), { ...ENV, RELAY_TOKEN: '' })).status).toBe(
      401,
    );
  });

  it('refuses web pages (Origin) and never sends CORS headers', async () => {
    const res = await handle(req('/v1/test', { headers: { origin: 'https://evil.example' } }), ENV);
    expect(res.status).toBe(403);
    const pre = await handle(
      req('/v1/test', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }),
      ENV,
    );
    expect(pre.status).toBe(403);
    const ok = await handle(req('/v1/test'), ENV);
    for (const r of [res, pre, ok]) {
      expect([...r.headers.keys()].filter((k) => k.startsWith('access-control'))).toEqual([]);
    }
    expect((await handle(req('/v1/test', { method: 'GET' }), ENV)).status).toBe(405);
  });

  it('test gets a fresh access token and never returns it', async () => {
    const res = await handle(req('/v1/test'), ENV);
    const answer = await body(res);
    expect(answer).toEqual({ ok: true, version: 'dev', protocol: RELAY_PROTOCOL });
    expect(JSON.stringify(answer)).not.toContain('AT1');
    expect(wx.seen[0]?.body).toEqual({
      grant_type: 'client_credential',
      appid: ENV.WX_APPID,
      secret: ENV.WX_APPSECRET,
      force_refresh: false,
    });
  });

  it('uploads body images and covers, caching the access token', async () => {
    const img = await handle(req('/v1/images', image()), ENV);
    expect(await body(img)).toEqual({ url: 'http://mmbiz.qpic.cn/img/1' });
    const cover = await handle(req('/v1/covers', image()), ENV);
    expect(await body(cover)).toEqual({ media_id: 'THUMB1', url: 'http://mmbiz.qpic.cn/thumb/1' });
    expect(wx.tokens).toBe(1);
    const upload = wx.seen.find((s) => s.path === '/cgi-bin/media/uploadimg');
    expect(upload?.query.get('access_token')).toBe('AT1');
    const media = upload?.form?.get('media');
    expect(media).toBeInstanceOf(File);
    expect((media as File).name).toBe('京都a.png');
    expect((media as File).type).toBe('image/png');
    expect(
      wx.seen.find((s) => s.path === '/cgi-bin/material/add_material')?.query.get('type'),
    ).toBe('image');
  });

  it('refuses a body image over 1 MB and a request without a file', async () => {
    const big = await handle(req('/v1/images', image(BODY_IMAGE_MAX_BYTES + 1)), ENV);
    expect(big.status).toBe(413);
    const none = await handle(req('/v1/images', image(0)), ENV);
    expect(none.status).toBe(400);
    const gif = await handle(req('/v1/images', image(10, 'image/gif')), ENV);
    expect(gif.status).toBe(400);
    expect(wx.seen).toEqual([]);
  });

  it('creates a draft, then updates it; only article fields go through', async () => {
    const created = await handle(
      req('/v1/drafts', { body: JSON.stringify({ article: { ...article, extra: 'x' } }) }),
      ENV,
    );
    expect(await body(created)).toEqual({ media_id: 'DRAFT1' });
    expect(wx.seen.at(-1)?.body).toEqual({
      articles: [
        { ...article, article_type: 'news', need_open_comment: 1, only_fans_can_comment: 0 },
      ],
    });
    const updated = await handle(
      req('/v1/drafts', { body: JSON.stringify({ media_id: 'DRAFT1', article }) }),
      ENV,
    );
    expect(await body(updated)).toEqual({ media_id: 'DRAFT1' });
    expect(wx.seen.at(-1)).toMatchObject({
      path: '/cgi-bin/draft/update',
      body: { media_id: 'DRAFT1', index: 0 },
    });
    const bad = await handle(
      req('/v1/drafts', { body: JSON.stringify({ article: { title: 'x' } }) }),
      ENV,
    );
    expect(bad.status).toBe(400);
  });

  it('keeps 公眾號 errcodes and errmsg, and reads the caller IP of 40164', async () => {
    const msg = 'invalid ip 203.0.113.24 ipv6 ::ffff:203.0.113.24, not in whitelist rid: 6789';
    wx.reply('/cgi-bin/stable_token', { errcode: 40164, errmsg: msg });
    const res = await handle(req('/v1/test'), ENV);
    expect(res.status).toBe(502);
    expect(await body(res)).toEqual({
      error: { code: 'wechat_error', wx_errcode: 40164, wx_errmsg: msg, ip: '203.0.113.24' },
    });
    for (const errcode of [40125, 48001, 45009]) {
      wx.reply('/cgi-bin/stable_token', { errcode, errmsg: `e${String(errcode)}` });
      expect(await body(await handle(req('/v1/test'), ENV))).toEqual({
        error: { code: 'wechat_error', wx_errcode: errcode, wx_errmsg: `e${String(errcode)}` },
      });
    }
  });

  it('gets a new access token once when 公眾號 says it expired', async () => {
    await handle(req('/v1/images', image()), ENV);
    wx.reply('/cgi-bin/media/uploadimg', { errcode: 42001, errmsg: 'access_token expired' });
    const res = await handle(req('/v1/images', image()), ENV);
    expect(res.status).toBe(200);
    expect(wx.tokens).toBe(2);
  });

  it('says the 公眾號 API is unreachable without leaking anything; unknown routes are 404', async () => {
    wx.reply('/cgi-bin/stable_token', new Error('network down'));
    const res = await handle(req('/v1/test'), ENV);
    expect(res.status).toBe(502);
    expect(await body(res)).toEqual({ error: { code: 'wechat_unreachable' } });
    expect((await handle(req('/v1/token'), ENV)).status).toBe(404);
    const unset = await handle(req('/v1/test'), { ...ENV, WX_APPSECRET: '' });
    expect(await body(unset)).toEqual({ error: { code: 'not_configured' } });
  });

  it('parses caller IPs', () => {
    expect(callerIp('invalid ip 1.2.3.4, not in whitelist')).toBe('1.2.3.4');
    expect(callerIp('invalid ip 2001:db8::1 not in whitelist')).toBe('2001:db8::1');
    expect(callerIp('no address here')).toBeNull();
  });
});

describe('bundled relay', () => {
  it('is up to date with src/worker.ts (run the bundle script after editing it)', async () => {
    expect(fs.readFileSync(GENERATED_FILE, 'utf8')).toBe(await generate());
  });

  it('is one self-contained module carrying its version', () => {
    expect(RELAY_VERSION).toMatch(/^\d+\.\d+\.\d+\+[0-9a-f]{12}$/);
    expect(RELAY_SCRIPT).toContain(JSON.stringify(RELAY_VERSION));
    expect(RELAY_SCRIPT).not.toMatch(/\bimport\b[^(]/);
    expect(RELAY_SCRIPT).toContain('export {');
  });
});
