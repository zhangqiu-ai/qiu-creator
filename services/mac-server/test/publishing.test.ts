import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApiError, createClient } from '@qiu-creator/api-client';
import type { Publication, PublishAccount, PublishFigure } from '@qiu-creator/contracts';
import { resetTokenCache } from '@qiu-creator/wechat-relay';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { migrations, PUBLISHING_ROLLBACK_SQL } from '../src/db/migrations.js';
import { prepareImage } from '../src/publishing/images.js';
import { MemoryPublishSecretStore, secretKeys } from '../src/publishing/secrets.js';
import { pngBytes } from './fixtures.js';
import {
  APP_ID,
  APP_SECRET,
  CF_TOKEN,
  createPublishingFakes,
  FAKE_SHIPPED,
  type FakeCloudflare,
  type FakeWechat,
  type PublishingFakes,
} from './fake-publishing.js';
import { makeTempHome, startTestServer, type TestServer } from './helpers.js';

/**
 * QC-137: 公眾號草稿箱直傳 end to end, with a fake Cloudflare API, the real
 * relay Worker code behind a fake workers.dev, and a fake 公眾號 API. Nothing
 * reaches the network; temporary CREATORHUB_HOME.
 */

const SHIPPED = FAKE_SHIPPED;
let fakes: PublishingFakes;
let cf: FakeCloudflare;
let wx: FakeWechat;
const router = (input: string | URL | Request, init?: RequestInit): Promise<Response> =>
  fakes.fetch(input, init);

const servers: TestServer[] = [];
const dirs: string[] = [];
let secrets: MemoryPublishSecretStore;

beforeEach(() => {
  fakes = createPublishingFakes();
  cf = fakes.cf;
  wx = fakes.wx;
  secrets = fakes.secrets;
  vi.stubGlobal('fetch', fakes.fetch);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start(extra: { bodyImageMaxBytes?: number } = {}): Promise<TestServer> {
  const s = await startTestServer({
    jobs: { start: false },
    publishing: { ...fakes.options, ...extra },
  });
  servers.push(s);
  return s;
}

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

/** JSON of a response body must never carry a secret. */
function noSecrets(value: unknown): void {
  const text = JSON.stringify(value);
  for (const secret of [APP_SECRET, CF_TOKEN, ...secrets.values.values()]) {
    if (secret.includes('workers.dev')) continue;
    expect(text).not.toContain(secret);
  }
}

async function deployed(s: TestServer): Promise<PublishAccount> {
  const conn = await s.client.publishing.connect({ api_token: CF_TOKEN });
  const res = await s.client.publishing.deploy({
    connection_id: conn.id,
    app_id: APP_ID,
    app_secret: APP_SECRET,
  });
  return res.account;
}

async function imageAsset(s: TestServer, bytes: Buffer, name = 'a.png'): Promise<string> {
  return (await s.client.assets.upload({ filename: name, data: bytes })).asset.id;
}

/** An article with two images and a formula, and a cover; returns ids. */
async function article(s: TestServer, images: Buffer[] = []) {
  const work = await s.client.works.create({
    title: '京都散步',
    markdown: '# 京都散步\n\n第一段。\n',
  });
  const srcs: string[] = [];
  const pics =
    images.length > 0
      ? images
      : [await pngBytes(300, 200, '#aa3300'), await pngBytes(200, 300, '#0033aa')];
  for (const [i, bytes] of pics.entries()) {
    const asset = await imageAsset(s, bytes, `p${String(i)}.png`);
    srcs.push((await s.client.works.attachMedia(work.id, asset)).src);
  }
  const fresh = await s.client.works.get(work.id);
  const markdown = `# 京都散步\n\n第一段。\n\n${srcs.map((src) => `![圖](${src})`).join('\n\n')}\n\n$$\nE=mc^2\n$$\n`;
  const updated = await s.client.works.patch(work.id, {
    base_revision: fresh.current_revision_id,
    markdown,
  });
  const cover = await imageAsset(s, await pngBytes(900, 383, '#226644'), 'cover.png');
  const figure: PublishFigure = {
    kind: 'math',
    source: 'E=mc^2',
    png_base64: (await pngBytes(120, 30, '#000000')).toString('base64'),
    width: 120,
    height: 30,
  };
  return { work: updated, cover, figure };
}

const FIELDS = {
  title: '京都散步',
  author: '秋',
  digest: '',
  content_source_url: '',
  need_open_comment: true,
  only_fans_can_comment: false,
};

async function send(
  s: TestServer,
  account: PublishAccount,
  a: Awaited<ReturnType<typeof article>>,
  action: 'create' | 'update' = 'create',
): Promise<Publication> {
  const created = await s.client.publishing.send(a.work.id, {
    account_id: account.id,
    base_revision: (await s.client.works.get(a.work.id)).current_revision_id,
    action,
    fields: FIELDS,
    cover_asset_id: a.cover,
    figures: [a.figure],
  });
  await s.publications.idle();
  return s.client.publishing.publication(created.id);
}

describe('connect Cloudflare (QC-137)', () => {
  it('keeps the token in the Keychain only, masked everywhere; one account or a choice', async () => {
    const s = await start();
    const conn = await s.client.publishing.connect({ api_token: CF_TOKEN });
    expect(conn).toMatchObject({
      account_id: 'acc1',
      account_name: '秋割',
      token_masked: '••••0001',
      workers_subdomain: 'zq',
    });
    expect(await secrets.get(secretKeys.cloudflareToken(conn.id))).toBe(CF_TOKEN);
    const list = await s.client.publishing.accounts();
    expect(list.connections).toHaveLength(1);
    expect(list.relay).toEqual({ version: SHIPPED.version, protocol: 1 });
    noSecrets(list);

    cf.accounts.push({ id: 'acc2', name: '另一個' });
    const choice = await apiError(s.client.publishing.connect({ api_token: CF_TOKEN }));
    expect(choice.status).toBe(409);
    expect(choice.code).toBe('cloudflare_account_choice');
    expect(choice.body?.error.details).toMatchObject({
      accounts: [{ id: 'acc1' }, { id: 'acc2' }],
    });
    const second = await s.client.publishing.connect({ api_token: CF_TOKEN, account_id: 'acc2' });
    expect(second.account_id).toBe('acc2');
  });

  it('says when the token is invalid or lacks Workers access', async () => {
    const s = await start();
    const bad = await apiError(s.client.publishing.connect({ api_token: 'nope' }));
    expect(bad).toMatchObject({ status: 502, code: 'cloudflare_token_invalid' });
    expect(bad.body?.error.details).toMatchObject({ error: { segment: 'mac_cloudflare' } });
    cf.tokens.set('weak', new Set());
    const weak = await apiError(s.client.publishing.connect({ api_token: 'weak' }));
    expect(weak).toMatchObject({ status: 502, code: 'cloudflare_permission' });
    expect(secrets.values.size).toBe(0);
  });
});

describe('deploy the relay (QC-137)', () => {
  it('uploads the shipped Worker with its secrets, enables workers.dev and checks it answers', async () => {
    const s = await start();
    const conn = await s.client.publishing.connect({ api_token: CF_TOKEN });
    const res = await s.client.publishing.deploy({
      connection_id: conn.id,
      app_id: APP_ID,
      app_secret: APP_SECRET,
      name: '秋割有聲',
    });
    expect(res.steps).toEqual([
      'check_token',
      'check_name',
      'upload_script',
      'enable_workers_dev',
      'check_relay',
    ]);
    expect(res.renamed_from).toBeNull();
    expect(res.account).toMatchObject({
      name: '秋割有聲',
      app_id_masked: 'wx01••••cdef',
      relay: {
        script_name: 'qc-wechat-relay',
        url_masked: 'https://qc-wechat-relay.••••.workers.dev',
        version: SHIPPED.version,
        outdated: false,
        protocol_ok: true,
      },
    });
    const worker = cf.scripts.get('qc-wechat-relay');
    expect(worker?.script).toBe(SHIPPED.script);
    expect(worker?.plain).toEqual({
      RELAY_APP: 'qiu-creator-wechat-relay',
      RELAY_VERSION: SHIPPED.version,
    });
    expect(Object.keys(worker?.secrets ?? {}).sort()).toEqual([
      'RELAY_TOKEN',
      'WX_APPID',
      'WX_APPSECRET',
    ]);
    expect(worker?.secrets['WX_APPSECRET']).toBe(APP_SECRET);
    // The relay token is in the Keychain; the AppSecret is nowhere on the Mac.
    const relayId = res.account.relay?.id ?? '';
    expect(await secrets.get(secretKeys.relayToken(relayId))).toBe(worker?.secrets['RELAY_TOKEN']);
    expect(await secrets.get(secretKeys.relayUrl(relayId))).toBe(
      'https://qc-wechat-relay.zq.workers.dev',
    );
    expect([...secrets.values.values()]).not.toContain(APP_SECRET);
    s.db.pragma('wal_checkpoint(TRUNCATE)');
    for (const f of fs.readdirSync(s.home).filter((n) => n.startsWith('db.sqlite'))) {
      expect(fs.readFileSync(path.join(s.home, f)).includes(APP_SECRET)).toBe(false);
    }
    noSecrets(res);
    noSecrets(await s.client.publishing.accounts());

    // 測試連線: both parts.
    const test = await s.client.publishing.test(res.account.id);
    expect(test).toMatchObject({ relay_ok: true, wechat_ok: true, error: null });
    expect((await s.client.publishing.accounts()).items[0]?.last_test?.wechat_ok).toBe(true);
  });

  it('never replaces a Worker of the same name it did not deploy, unless told to', async () => {
    const s = await start();
    cf.scripts.set('qc-wechat-relay', {
      plain: { OTHER: 'poptext' },
      secrets: { API_TOKEN: 'x' },
      script: 'theirs',
      workersDev: true,
    });
    const conn = await s.client.publishing.connect({ api_token: CF_TOKEN });
    // Known before the AppSecret is asked for.
    expect(await s.client.publishing.checkName(conn.id)).toEqual({
      script_name: 'qc-wechat-relay',
      status: 'foreign',
      suggested: 'qc-wechat-relay-2',
    });
    expect((await s.client.publishing.checkName(conn.id, 'mine')).status).toBe('free');
    const res = await s.client.publishing.deploy({
      connection_id: conn.id,
      app_id: APP_ID,
      app_secret: APP_SECRET,
    });
    expect(res.renamed_from).toBe('qc-wechat-relay');
    expect(res.account.relay?.script_name).toBe('qc-wechat-relay-2');
    expect(cf.scripts.get('qc-wechat-relay')?.script).toBe('theirs');
    // Theirs, confirmed by the user as their own: replaced.
    const again = await s.client.publishing.deploy({
      connection_id: conn.id,
      app_id: 'wx00000000000000ff',
      app_secret: APP_SECRET,
      overwrite_foreign: true,
    });
    expect(again.account.relay?.script_name).toBe('qc-wechat-relay');
    expect(cf.scripts.get('qc-wechat-relay')?.script).toBe(SHIPPED.script);
  });

  it('fails clearly without edit permission or a workers.dev subdomain', async () => {
    const s = await start();
    cf.tokens.set('readonly', new Set(['read'] as const));
    const conn = await s.client.publishing.connect({ api_token: 'readonly' });
    const denied = await apiError(
      s.client.publishing.deploy({
        connection_id: conn.id,
        app_id: APP_ID,
        app_secret: APP_SECRET,
      }),
    );
    expect(denied).toMatchObject({ status: 502, code: 'cloudflare_permission' });
    // It says where it stopped: names were checked, the upload was refused.
    expect(denied.body?.error.details).toMatchObject({
      step: 'upload_script',
      done: ['check_token', 'check_name'],
    });
    cf.subdomain = null;
    const nosub = await apiError(
      s.client.publishing.deploy({
        connection_id: conn.id,
        app_id: APP_ID,
        app_secret: APP_SECRET,
      }),
    );
    expect(nosub.code).toBe('cloudflare_no_subdomain');
    expect(cf.scripts.size).toBe(0);
    const badId = await apiError(
      s.client.publishing.deploy({
        connection_id: conn.id,
        app_id: 'not-an-appid',
        app_secret: 'x',
      }),
    );
    expect(badId.status).toBe(400);
  });

  it('marks an old relay out of date and redeploys it keeping its secrets', async () => {
    const s = await start();
    const account = await deployed(s);
    const worker = cf.scripts.get('qc-wechat-relay');
    if (worker === undefined) throw new Error('no worker');
    s.db.prepare("UPDATE publish_relays SET version = '0.0.1+old000000000'").run();
    worker.plain['RELAY_VERSION'] = '0.0.1+old000000000';
    expect((await s.client.publishing.accounts()).items[0]?.relay?.outdated).toBe(true);
    const before = { ...worker.secrets };
    const res = await s.client.publishing.redeploy(account.id);
    expect(res.account.relay).toMatchObject({ version: SHIPPED.version, outdated: false });
    expect(cf.scripts.get('qc-wechat-relay')?.secrets).toEqual(before);
  });

  it('replaces the AppSecret and the relay token; the old relay token stops working at once', async () => {
    const s = await start();
    const account = await deployed(s);
    const relayId = account.relay?.id ?? '';
    const oldToken = (await secrets.get(secretKeys.relayToken(relayId))) ?? '';
    await s.client.publishing.rotateRelayToken(account.id);
    const newToken = (await secrets.get(secretKeys.relayToken(relayId))) ?? '';
    expect(newToken).not.toBe(oldToken);
    const url = 'https://qc-wechat-relay.zq.workers.dev/v1/test';
    expect(
      (await router(url, { method: 'POST', headers: { authorization: `Bearer ${oldToken}` } }))
        .status,
    ).toBe(401);
    expect((await s.client.publishing.test(account.id)).relay_ok).toBe(true);

    wx.appSecret = 'the-new-secret';
    resetTokenCache();
    const wrong = await s.client.publishing.test(account.id);
    expect(wrong).toMatchObject({
      relay_ok: true,
      wechat_ok: false,
      error: { code: 'wechat_credentials_invalid', segment: 'relay_wechat', wx_errcode: 40125 },
    });
    await s.client.publishing.replaceAppSecret(account.id, { app_secret: 'the-new-secret' });
    expect(cf.scripts.get('qc-wechat-relay')?.secrets['WX_APPSECRET']).toBe('the-new-secret');
    expect((await s.client.publishing.test(account.id)).wechat_ok).toBe(true);
  });

  it('tells which part failed: IP allowlist (with the IP), relay token, no answer, offline', async () => {
    const s = await start();
    const account = await deployed(s);
    resetTokenCache();
    wx.fail.set('/cgi-bin/stable_token', [40164]);
    expect(await s.client.publishing.test(account.id)).toMatchObject({
      relay_ok: true,
      wechat_ok: false,
      error: { code: 'wechat_ip_not_whitelisted', wx_errcode: 40164, ip: '203.0.113.24' },
    });
    await secrets.set(secretKeys.relayToken(account.relay?.id ?? ''), 'tampered');
    expect((await s.client.publishing.test(account.id)).error).toMatchObject({
      code: 'relay_token_invalid',
      segment: 'mac_relay',
    });
    fakes.network('refused');
    expect((await s.client.publishing.test(account.id)).error?.code).toBe('relay_unreachable');
    fakes.network('offline');
    expect((await s.client.publishing.test(account.id)).error?.code).toBe('network_unavailable');
  });

  it('disconnects, deleting the Worker only when asked', async () => {
    const s = await start();
    const account = await deployed(s);
    await s.client.publishing.disconnect(account.id, { deleteWorker: false });
    expect(cf.scripts.has('qc-wechat-relay')).toBe(true);
    expect(secrets.values.size).toBe(0);
    expect(await s.client.publishing.accounts()).toMatchObject({ items: [], connections: [] });
    const again = await deployed(s);
    await s.client.publishing.disconnect(again.id, { deleteWorker: true });
    expect(cf.scripts.has('qc-wechat-relay')).toBe(false);
  });

  it('is the owner’s alone: agent tokens get 403 on every publishing route', async () => {
    const s = await start();
    const t = s.tokens.create({ name: 'agent', scopes: ['read', 'import', 'write', 'propose'] });
    const agent = createClient({ baseUrl: s.baseUrl, token: t.secret });
    expect((await apiError(agent.publishing.accounts())).status).toBe(403);
    expect((await apiError(agent.publishing.connect({ api_token: CF_TOKEN }))).status).toBe(403);
    const work = await s.client.works.create({ title: 'x' });
    expect((await apiError(agent.publishing.forWork(work.id))).status).toBe(403);
  });
});

describe('send to the 公眾號 draft box (QC-137)', () => {
  it('lays out, uploads pictures and cover, creates the draft; a second send updates it reusing everything', async () => {
    const s = await start();
    const account = await deployed(s);
    const a = await article(s);
    const done = await send(s, account, a);
    expect(done).toMatchObject({
      status: 'succeeded',
      step: 'draft',
      media_id: 'DRAFT1',
      theme: 'sujian',
      relay_version: SHIPPED.version,
      images_reused: 0,
      error: null,
    });
    expect(done.images.map((i) => [i.n, i.kind, i.status])).toEqual([
      [1, 'image', 'uploaded'],
      [2, 'image', 'uploaded'],
      [3, 'math', 'uploaded'],
    ]);
    expect(wx.uploads.map((u) => u.path)).toEqual([
      '/cgi-bin/media/uploadimg',
      '/cgi-bin/media/uploadimg',
      '/cgi-bin/media/uploadimg',
      '/cgi-bin/material/add_material',
    ]);
    const sent = (wx.drafts[0]?.body['articles'] as Record<string, unknown>[])[0] ?? {};
    expect(sent).toMatchObject({
      title: '京都散步',
      author: '秋',
      thumb_media_id: 'THUMB4',
      need_open_comment: 1,
    });
    const content = String(sent['content']);
    expect(content).toContain('http://mmbiz.qpic.cn/img/1');
    expect(content).toContain('http://mmbiz.qpic.cn/img/3');
    expect(content).not.toContain('qc-publish.invalid');
    expect(content).not.toContain('<style');

    const second = await send(s, account, a, 'update');
    expect(second).toMatchObject({
      status: 'succeeded',
      action: 'update',
      target_media_id: 'DRAFT1',
      media_id: 'DRAFT1',
      images_reused: 3,
    });
    expect(wx.uploads).toHaveLength(4);
    expect(wx.drafts[1]).toMatchObject({ op: 'update', body: { media_id: 'DRAFT1', index: 0 } });

    expect((await s.client.publishing.recent()).items.map((p) => p.id)).toEqual([
      second.id,
      done.id,
    ]);
    const records = await s.client.publishing.forWork(a.work.id);
    expect(records.items.map((p) => p.id)).toEqual([second.id, done.id]);
    expect(records.summary).toMatchObject({
      count: 2,
      changed_since: false,
      drafts: [{ account_id: account.id, media_id: 'DRAFT1' }],
    });
    const fresh = await s.client.works.get(a.work.id);
    await s.client.works.patch(a.work.id, {
      base_revision: fresh.current_revision_id,
      title: '改了',
    });
    const [summary] = (await s.client.publishing.summaries([a.work.id])).items;
    expect(summary?.changed_since).toBe(true);
    const events = s.feed.since(0).filter((e) => e.action === 'publication.changed');
    expect(events.at(-1)?.data).toMatchObject({ publication_id: second.id, status: 'succeeded' });
    noSecrets(records);
  });

  it('a draft that is gone fails clearly; a new one can be created', async () => {
    const s = await start();
    const account = await deployed(s);
    const a = await article(s);
    await send(s, account, a);
    wx.fail.set('/cgi-bin/draft/update', [40007]);
    const gone = await send(s, account, a, 'update');
    expect(gone).toMatchObject({
      status: 'failed',
      error: { code: 'wechat_draft_missing', segment: 'relay_wechat', wx_errcode: 40007 },
    });
    const fresh = await send(s, account, a, 'create');
    expect(fresh).toMatchObject({ status: 'succeeded', media_id: 'DRAFT2' });
  });

  it('waits on failed pictures: retry, or skip leaving a placeholder', async () => {
    const s = await start();
    const account = await deployed(s);
    const a = await article(s);
    wx.fail.set('/cgi-bin/media/uploadimg', [40005]);
    const waiting = await send(s, account, a);
    expect(waiting).toMatchObject({
      status: 'needs_action',
      needs: 'images_failed',
      step: 'images',
      error: { code: 'images_partial_failed' },
    });
    expect(waiting.images.map((i) => i.status)).toEqual(['failed', 'uploaded', 'uploaded']);
    expect(waiting.images[0]?.error).toMatchObject({
      code: 'wechat_image_rejected',
      wx_errcode: 40005,
    });
    await s.client.publishing.resolve(waiting.id, { decision: 'retry' });
    await s.publications.idle();
    expect(await s.client.publishing.publication(waiting.id)).toMatchObject({
      status: 'succeeded',
    });

    wx.fail.set('/cgi-bin/media/uploadimg', [40009]);
    const b = await article(s, [await pngBytes(310, 200, '#123456')]);
    const again = await send(s, account, b);
    expect(again.status).toBe('needs_action');
    await s.client.publishing.resolve(again.id, { decision: 'skip' });
    await s.publications.idle();
    const skipped = await s.client.publishing.publication(again.id);
    expect(skipped.status).toBe('succeeded');
    expect(skipped.images[0]?.status).toBe('skipped');
    const content = String(
      ((wx.drafts.at(-1)?.body['articles'] as Record<string, unknown>[])[0] ?? {})['content'],
    );
    expect(content).toContain('【');
    expect(content).not.toContain('qc-publish.invalid');
  });

  it('shrinks pictures over the limit (original untouched) and asks before sending one at poor quality', async () => {
    const noise = await sharp(randomBytes(300 * 300 * 3), {
      raw: { width: 300, height: 300, channels: 3 },
    })
      .png()
      .toBuffer();
    // A limit between its size at quality 40 and at 60: it only fits below the quality floor.
    const at = async (quality: number) =>
      (
        await sharp(noise)
          .flatten({ background: '#ffffff' })
          .jpeg({ quality, mozjpeg: true })
          .toBuffer()
      ).length;
    const limit = Math.floor(((await at(40)) + (await at(60))) / 2);
    const s = await start({ bodyImageMaxBytes: limit });
    const account = await deployed(s);
    const a = await article(s, [noise]);
    const waiting = await send(s, account, a);
    expect(waiting).toMatchObject({
      status: 'needs_action',
      needs: 'image_quality',
      error: { code: 'image_quality_too_low' },
    });
    await s.client.publishing.resolve(waiting.id, { decision: 'accept_quality' });
    await s.publications.idle();
    const done = await s.client.publishing.publication(waiting.id);
    expect(done.status).toBe('succeeded');
    expect(done.images[0]).toMatchObject({
      status: 'uploaded',
      compressed: true,
      original_bytes: noise.length,
    });
    expect(done.images[0]?.sent_bytes ?? Infinity).toBeLessThanOrEqual(limit);
    // The figure went first; the shrunk picture after the decision, as JPEG within the limit.
    const shrunk = wx.uploads.find((u) => u.type === 'image/jpeg');
    expect(shrunk?.bytes ?? Infinity).toBeLessThanOrEqual(limit);
    // The work's own file is untouched.
    const dir = path.join(s.home, 'library', 'works', a.work.id, 'assets');
    expect(fs.readdirSync(dir).some((f) => fs.readFileSync(path.join(dir, f)).equals(noise))).toBe(
      true,
    );
  });

  it('can be cancelled while uploading; no draft is made', async () => {
    const s = await start();
    const account = await deployed(s);
    const a = await article(s);
    let release = (): void => undefined;
    wx.gate = new Promise<void>((r) => {
      release = r;
    });
    const created = await s.client.publishing.send(a.work.id, {
      account_id: account.id,
      base_revision: a.work.current_revision_id,
      action: 'create',
      fields: FIELDS,
      cover_asset_id: a.cover,
      figures: [a.figure],
    });
    await vi.waitFor(() => {
      expect(
        s.db
          .prepare<[string], { step: string }>('SELECT step FROM publications WHERE id = ?')
          .get(created.id)?.step,
      ).toBe('images');
    });
    const cancelled = await s.client.publishing.cancel(created.id);
    expect(cancelled.status).toBe('cancelled');
    release();
    await s.publications.idle();
    expect((await s.client.publishing.publication(created.id)).status).toBe('cancelled');
    expect(wx.drafts).toEqual([]);
    expect((await apiError(s.client.publishing.cancel(created.id))).status).toBe(409);
  });

  it('stops on errors that are not about one picture, with stable codes', async () => {
    const s = await start();
    const account = await deployed(s);
    const a = await article(s);
    for (const [errcode, code] of [
      [45009, 'wechat_quota_exceeded'],
      [48001, 'wechat_api_unauthorized'],
    ] as const) {
      wx.fail.set('/cgi-bin/draft/add', [errcode]);
      const failed = await send(s, account, a);
      expect(failed).toMatchObject({
        status: 'failed',
        step: 'draft',
        error: { code, wx_errcode: errcode },
      });
    }
    await secrets.set(secretKeys.relayToken(account.relay?.id ?? ''), 'tampered');
    expect((await send(s, account, a)).error?.code).toBe('relay_token_invalid');
  });

  it('refuses before sending: stale revision, missing cover, nothing to update, no relay', async () => {
    const s = await start();
    const account = await deployed(s);
    const a = await article(s);
    const base = {
      account_id: account.id,
      base_revision: a.work.current_revision_id,
      action: 'create' as const,
      fields: FIELDS,
      cover_asset_id: a.cover,
    };
    const fresh = await s.client.works.get(a.work.id);
    await s.client.works.patch(a.work.id, {
      base_revision: fresh.current_revision_id,
      title: '新',
    });
    expect((await apiError(s.client.publishing.send(a.work.id, base))).status).toBe(409);
    const current = (await s.client.works.get(a.work.id)).current_revision_id;
    const noCover = await apiError(
      s.client.publishing.send(a.work.id, {
        ...base,
        base_revision: current,
        cover_asset_id: '00000000-0000-4000-8000-000000000000',
      }),
    );
    expect(noCover).toMatchObject({ status: 400, code: 'cover_missing' });
    // What the publish check blocks on is refused here too.
    const gap = await apiError(
      s.client.publishing.send(a.work.id, {
        ...base,
        base_revision: current,
        fields: { ...base.fields, title: '番茄【待补充：哪一年】' },
      }),
    );
    expect(gap).toMatchObject({
      status: 400,
      code: 'validation_error',
      body: { error: { details: { field: 'title', placeholders: 1 } } },
    });
    const noDraft = await apiError(
      s.client.publishing.send(a.work.id, { ...base, base_revision: current, action: 'update' }),
    );
    expect(noDraft.status).toBe(400);
    await s.client.publishing.disconnect(account.id, { deleteWorker: false });
    const gone = await apiError(
      s.client.publishing.send(a.work.id, { ...base, base_revision: current }),
    );
    expect(gone.status).toBe(404);
    expect(wx.drafts).toEqual([]);
  });

  it('takes only real PNGs of this revision’s own formulas and diagrams, each once', async () => {
    const s = await start();
    const account = await deployed(s);
    const a = await article(s);
    const base = {
      account_id: account.id,
      base_revision: a.work.current_revision_id,
      action: 'create' as const,
      fields: FIELDS,
      cover_asset_id: a.cover,
    };
    const refused = async (figures: (typeof a.figure)[], index: number) => {
      const err = await apiError(s.client.publishing.send(a.work.id, { ...base, figures }));
      expect(err).toMatchObject({ status: 400, code: 'validation_error' });
      expect(err.body?.error.details).toMatchObject({ field: 'figures', index });
    };
    await refused([{ ...a.figure, png_base64: Buffer.from('GIF89a').toString('base64') }], 0);
    await refused([a.figure, a.figure], 1);
    // Not in the article, or the right source under another kind: it cannot stand in for anything.
    await refused([{ ...a.figure, source: 'x^2' }], 0);
    await refused([{ ...a.figure, kind: 'diagram' }], 0);
    expect(s.db.prepare<[], { n: number }>('SELECT count(*) AS n FROM publications').get()?.n).toBe(
      0,
    );
  });

  it('reports pictures it cannot find, and figures the App did not send', async () => {
    const s = await start();
    const account = await deployed(s);
    const work = await s.client.works.create({
      title: '缺圖',
      markdown: '# 缺圖\n\n![x](assets/nope.png)\n\n$$a+b$$\n',
    });
    const cover = await imageAsset(s, await pngBytes(900, 383), 'c.png');
    const created = await s.client.publishing.send(work.id, {
      account_id: account.id,
      base_revision: work.current_revision_id,
      action: 'create',
      fields: FIELDS,
      cover_asset_id: cover,
    });
    await s.publications.idle();
    const waiting = await s.client.publishing.publication(created.id);
    expect(waiting.status).toBe('needs_action');
    expect(waiting.images.map((i) => i.error?.code)).toEqual(['image_missing', 'figure_missing']);
  });
});

describe('發布檢查 sees the draft account (QC-161 G3)', () => {
  it('names a deployed account for the owner, not for agents', async () => {
    const s = await start();
    const { work } = await article(s);
    const before = await s.client.variants.checklist(work.id, 'wechat_mp');
    expect(before.items.find((i) => i.id === 'account')).toMatchObject({
      level: 'blocking',
      code: 'no_account',
    });
    const account = await deployed(s);
    const after = await s.client.variants.checklist(work.id, 'wechat_mp');
    expect(after.items.find((i) => i.id === 'account')).toMatchObject({
      level: 'ok',
      code: 'account_ready',
      name: account.name,
    });
    expect(after.actions[0]?.blocked_by).not.toContain('account');
    const t = s.tokens.create({ name: 'reader', scopes: ['read'] });
    const bot = createClient({ baseUrl: s.baseUrl, token: t.secret });
    const seen = await bot.variants.checklist(work.id, 'wechat_mp');
    expect(seen.items.find((i) => i.id === 'account')).toMatchObject({
      code: 'account_ready',
      name: null,
    });
    expect(JSON.stringify(seen)).not.toContain(account.name);
  });
});

describe('image preparation (QC-137)', () => {
  it('keeps small JPG/PNG, converts other formats, and shrinks large ones', async () => {
    const png = await pngBytes(100, 100);
    expect(await prepareImage(png, 'a.png', 1024 * 1024)).toMatchObject({
      mime: 'image/png',
      compressed: false,
      poor: false,
    });
    const webp = await sharp(png).webp().toBuffer();
    expect(await prepareImage(webp, 'a.webp', 1024 * 1024)).toMatchObject({
      mime: 'image/jpeg',
      name: 'a.jpg',
      compressed: true,
    });
    const big = await sharp({
      create: { width: 2400, height: 1600, channels: 3, background: '#88aa22' },
    })
      .png({ compressionLevel: 0 })
      .toBuffer();
    expect(big.length).toBeGreaterThan(1024 * 1024);
    const shrunk = await prepareImage(big, 'big.png', 1024 * 1024);
    expect(shrunk).toMatchObject({ mime: 'image/jpeg', compressed: true, poor: false });
    expect(shrunk.bytes.length).toBeLessThanOrEqual(1024 * 1024);
  });
});

describe('migration 0026 rollback', () => {
  it('drops the publishing tables and re-applies', () => {
    const home = makeTempHome();
    dirs.push(home);
    const upTo = migrations.filter((m) => m.id <= '0026');
    const db = openDatabase(path.join(home, 'db.sqlite'), upTo);
    try {
      const now = '2026-11-29T00:00:00.000Z';
      db.prepare(
        `INSERT INTO publish_connections (id, provider, account_id, account_name, token_hint, created_at, updated_at)
         VALUES ('c1', 'cloudflare', 'a', 'A', '••••', ?, ?)`,
      ).run(now, now);
      expect(() =>
        db
          .prepare(
            `INSERT INTO publish_connections (id, provider, account_id, account_name, token_hint, created_at, updated_at)
           VALUES ('c2', 'aws', 'a', 'A', '••••', ?, ?)`,
          )
          .run(now, now),
      ).toThrow(/CHECK/);
      db.exec(PUBLISHING_ROLLBACK_SQL);
      const tables = db
        .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((t) => t.name);
      for (const t of [
        'publish_connections',
        'publish_relays',
        'publish_accounts',
        'publications',
        'publish_image_cache',
      ]) {
        expect(tables).not.toContain(t);
      }
      expect(runMigrations(db, upTo)).toEqual(['0026']);
    } finally {
      db.close();
    }
  });
});
