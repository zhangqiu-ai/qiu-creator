import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { createClient } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { SlotPool } from '../src/relay/limits.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { BandwidthShaper, CHUNK_BYTES, type TrafficClass } from '../src/relay/shaper.js';
import { FakeAiServer } from './fake-ai.js';
import { mp4Bytes, pngBytes } from './fixtures.js';
import { startTestServer, type StartOptions, type TestServer } from './helpers.js';
import {
  connect,
  enableRelay,
  enroll,
  GATEWAY_PREFIX,
  open,
  pairDevice,
  proxyHeader,
  refused,
  relayPort,
  request,
  type Phone,
} from './support/relay.js';

const KB = 1024;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});

/**
 * Stands in for the ECS machine: everything, both directions and all
 * connections, leaves through one 3 Mbps first-in-first-out link.
 */
async function slowRelay(server: TestServer, bytesPerSecond = 375_000, delayMs = 20) {
  let freeAt = 0;
  let carried = 0;
  const sockets = new Set<net.Socket>();
  // One queue and one timer: separate timers may fire out of order.
  const link: { at: number; deliver: () => void }[] = [];
  let timer: NodeJS.Timeout | undefined;
  const run = (): void => {
    timer = undefined;
    while ((link[0]?.at ?? Infinity) <= performance.now()) link.shift()?.deliver();
    if (link[0] !== undefined) timer = setTimeout(run, link[0].at - performance.now());
  };
  const send = (deliver: () => void): void => {
    link.push({ at: Math.max(freeAt, performance.now()) + delayMs, deliver });
    timer ??= setTimeout(run, (link[0]?.at ?? 0) - performance.now());
  };
  const carry = (from: net.Socket, to: net.Socket): void => {
    let queued = 0;
    const resume = (): void => {
      if (queued <= 64 * KB && !to.writableNeedDrain) from.resume();
    };
    from.on('data', (chunk: Buffer) => {
      queued += chunk.length;
      if (queued > 64 * KB) from.pause();
      freeAt = Math.max(freeAt, performance.now()) + (chunk.length / bytesPerSecond) * 1000;
      send(() => {
        queued -= chunk.length;
        carried += chunk.length;
        // Like frpc, hold little itself: a full socket stops the other side.
        if (!to.destroyed && !to.write(chunk)) to.once('drain', resume);
        resume();
      });
    });
    from.on('error', () => undefined);
    // Closing takes its turn too: what was sent before it still arrives.
    from.on('close', () => {
      send(() => to.destroy());
    });
  };
  const listener = net.createServer((phone) => {
    const mac = net.connect(relayPort(server), '127.0.0.1');
    sockets.add(phone).add(mac);
    phone.setNoDelay(true);
    mac.setNoDelay(true);
    mac.write(proxyHeader());
    carry(phone, mac);
    carry(mac, phone);
  });
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    clearTimeout(timer);
    listener.close();
    for (const socket of sockets) socket.destroy();
  });
  const address = listener.address();
  return {
    port: address !== null && typeof address === 'object' ? address.port : 0,
    carried: () => carried,
  };
}

async function startWithPhone(options: StartOptions = {}) {
  const s = await startTestServer({
    ...options,
    relay: { secrets: new MemoryPublishSecretStore(), port: 0, ...options.relay },
  });
  cleanups.push(s.close);
  await enableRelay(s);
  return { s, phone: await enroll(s, await pairDevice(s)) };
}

/** A library video of `bytes`, sparse on disk, and a link the phone may open. */
async function bigVideo(s: TestServer, phone: Phone, bytes: number): Promise<string> {
  const { asset } = await s.client.assets.upload({ data: mp4Bytes(), filename: 'v.mp4' });
  fs.truncateSync(path.join(s.home, asset.path), bytes);
  const signed = await createClient({
    baseUrl: s.baseUrl,
    token: phone.token,
  }).media.signedAssetUrls({ asset_ids: [asset.id], variant: 'stream' });
  return signed.items[0]?.url ?? '';
}

/** The gateway's warm connection: requests one after another, timed to the first byte. */
async function warmConnection(s: TestServer, phone: Phone, port: number) {
  const socket = await connect(s, phone, { port, header: null });
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  agent.createConnection = () => socket;
  cleanups.push(() => {
    agent.destroy();
  });
  return (method: string, url: string, body?: object): Promise<{ status: number; ms: number }> =>
    new Promise((resolve, reject) => {
      const started = performance.now();
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        {
          agent,
          method,
          path: `${GATEWAY_PREFIX}${url}`,
          headers: {
            authorization: `Bearer ${phone.token}`,
            ...(payload === undefined
              ? {}
              : {
                  'content-type': 'application/json',
                  'content-length': String(Buffer.byteLength(payload)),
                }),
          },
        },
        (res) => {
          const ms = performance.now() - started;
          res.resume();
          res.once('end', () => {
            resolve({ status: res.statusCode ?? 0, ms });
          });
        },
      );
      req.once('error', reject);
      req.end(payload);
    });
}

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? NaN;

describe('a 3 Mbps relay during a 500 MB download', () => {
  it('Bot requests slow down by at most 300 ms and no heartbeat is missed', async () => {
    const fake = new FakeAiServer();
    await fake.start();
    cleanups.push(() => fake.stop());
    const heartbeatMs = 500;
    const { s, phone } = await startWithPhone({
      heartbeatMs,
      ai: { start: false, baseUrls: fake.baseUrls() },
    });
    await s.client.ai.setKey('openai', 'fake-relay-openai-key');
    await s.client.ai.consent('openai', AI_NOTICE_VERSION);
    const url = await bigVideo(s, phone, 500 * KB * KB);
    const relay = await slowRelay(s);
    const through = { port: relay.port, header: null };
    const call = await warmConnection(s, phone, relay.port);
    const send = async (): Promise<number> => {
      const res = await call('POST', '/api/v1/bot/tasks', {
        text: '請摘要，不要修改原稿',
        idempotency_key: randomUUID(),
        provider: 'openai',
      });
      expect(res.status).toBe(202);
      return res.ms;
    };

    const events = await open(s, phone, '/api/v1/events', through);
    const pings: number[] = [];
    let eventsClosed = false;
    events.on('error', () => undefined);
    events.once('close', () => (eventsClosed = true));
    events.on('data', (chunk: Buffer) => {
      if (chunk.includes(': ping')) pings.push(performance.now());
    });

    const idle: number[] = [];
    for (let i = 0; i < 8; i += 1) idle.push(await send());

    const video = await open(s, phone, url, { ...through, token: null });
    expect(video.headers['content-length']).toBe(String(500 * KB * KB));
    let received = 0;
    let videoClosed = false;
    video.on('error', () => undefined);
    video.once('close', () => (videoClosed = true));
    video.on('data', (chunk: Buffer) => (received += chunk.length));
    // Long enough for any queue in front of the slow link to fill up.
    await sleep(3_000);
    const before = received;
    const from = performance.now();
    const busy: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      busy.push(await send());
      await sleep(250);
    }
    const rate = (received - before) / ((performance.now() - from) / 1000);

    const added = Math.max(...busy) - median(idle);
    expect(added).toBeLessThanOrEqual(300);
    // Media goes on meanwhile, at the shared rate.
    expect(rate).toBeGreaterThan(120 * KB);
    expect(rate).toBeLessThan(210 * KB);
    const gaps = pings.slice(1).map((t, i) => t - (pings[i] ?? t));
    expect(gaps.length).toBeGreaterThan(8);
    expect(Math.max(...gaps)).toBeLessThan(heartbeatMs * 2);
    expect([eventsClosed, videoClosed]).toEqual([false, false]);
    video.destroy();
    events.destroy();
  }, 30_000);

  it('leaves the website its share when downloads take all they can', async () => {
    const { s, phone } = await startWithPhone();
    const url = await bigVideo(s, phone, 500 * KB * KB);
    const relay = await slowRelay(s);
    const through = { port: relay.port, header: null, token: null };
    const videos = [await open(s, phone, url, through), await open(s, phone, url, through)];
    for (const video of videos) {
      video.on('error', () => undefined);
      video.resume();
    }
    // Media starts at the lower rate, as after any interactive request.
    await sleep(3_000);
    const from = performance.now();
    const before = relay.carried();
    await sleep(3_000);
    const rate = (relay.carried() - before) / ((performance.now() - from) / 1000);
    expect(rate).toBeGreaterThan(250 * KB);
    // 290 KB/s plus TLS framing and timer jitter; frp starts to brake at 320.
    expect(rate).toBeLessThan(310 * KB);
    for (const video of videos) video.destroy();
  }, 20_000);
});

/** One tus upload in 1 MB pieces over its own connections, until `stopped`. */
async function uploadPieces(s: TestServer, phone: Phone, port: number, stopped: () => boolean) {
  const through = { port, header: null };
  const tus = { 'tus-resumable': '1.0.0' };
  const total = 64 * KB * KB;
  const created = await request(s, phone, '/api/v1/assets/uploads/tus', {
    ...through,
    method: 'POST',
    headers: { ...tus, 'upload-length': String(total) },
  });
  const url = created.headers.location ?? '';
  const piece = Buffer.alloc(KB * KB, '# a\n');
  for (let offset = 0; offset < total && !stopped(); offset += piece.length) {
    const res = await request(s, phone, url, {
      ...through,
      method: 'PATCH',
      headers: {
        ...tus,
        'upload-offset': String(offset),
        'content-type': 'application/offset+octet-stream',
      },
      body: piece,
    });
    expect(res.status).toBe(204);
  }
}

it('an upload and a download at the same time share the one limit', async () => {
  const { s, phone } = await startWithPhone();
  const url = await bigVideo(s, phone, 500 * KB * KB);
  // frp's hard cap, shared by both directions and all connections.
  const relay = await slowRelay(s, 320 * KB);
  const call = await warmConnection(s, phone, relay.port);
  const idle: number[] = [];
  for (let i = 0; i < 8; i += 1) idle.push((await call('GET', '/api/v1/bot/tasks')).ms);

  const video = await open(s, phone, url, { port: relay.port, header: null, token: null });
  video.on('error', () => undefined);
  let down = 0;
  video.on('data', (chunk: Buffer) => (down += chunk.length));
  let stop = false;
  const upload = uploadPieces(s, phone, relay.port, () => stop);
  const uploads = path.join(s.home, 'data', 'uploads');
  const up = (): number =>
    Math.max(
      0,
      ...fs.readdirSync(uploads).map((name) => fs.statSync(path.join(uploads, name)).size),
    );
  await sleep(4_000);
  const from = performance.now();
  const [downBefore, upBefore, carriedBefore] = [down, up(), relay.carried()];
  await sleep(8_000);
  const seconds = (performance.now() - from) / 1000;
  const rate = (before: number, after: number): number => (after - before) / seconds;
  // 290 KB/s plus TLS framing and timer jitter; the link itself could carry 320.
  expect(rate(carriedBefore, relay.carried())).toBeLessThan(310 * KB);
  expect(rate(downBefore, down)).toBeGreaterThan(60 * KB);
  expect(rate(upBefore, up())).toBeGreaterThan(60 * KB);

  const busy: number[] = [];
  for (let i = 0; i < 15; i += 1) {
    busy.push((await call('GET', '/api/v1/bot/tasks')).ms);
    await sleep(250);
  }
  // The median on purpose: the start of each piece comes in before the Mac can
  // slow the phone down, so single requests may take longer (docs/architecture.md).
  expect(median(busy) - median(idle)).toBeLessThanOrEqual(300);
  stop = true;
  video.destroy();
  await upload;
}, 40_000);

it('uploads take as long as the limit says, and waiting for it is not idling', async () => {
  const rate = 4_000 * KB;
  const { s, phone } = await startWithPhone({
    relay: {
      secrets: new MemoryPublishSecretStore(),
      port: 0,
      limits: { idleMs: 150 },
      shaping: { totalRate: rate, sharedMediaRate: rate },
    },
  });
  const body = mp4Bytes(6_000 * KB);
  const started = performance.now();
  const res = await request(s, phone, '/api/v1/assets/uploads?filename=a.mp4', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body,
  });
  expect(res.status).toBe(201);
  expect(performance.now() - started).toBeGreaterThan(1_400);
});

it('at most two media streams per device; the third waits its turn', async () => {
  const { s, phone } = await startWithPhone();
  const url = await bigVideo(s, phone, 20 * KB * KB);
  const streams = [
    await open(s, phone, url, { token: null }),
    await open(s, phone, url, { token: null }),
  ];
  for (const stream of streams) {
    stream.on('error', () => undefined);
    stream.resume();
  }
  let third: http.IncomingMessage | undefined;
  const waiting = open(s, phone, url, { token: null, headers: { range: 'bytes=0-9' } }).then(
    (res) => (third = res),
  );
  // Not stuck behind media: a thumbnail-sized answer and JSON.
  expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
  await sleep(200);
  expect(third).toBeUndefined();
  streams[0]?.destroy();
  expect((await waiting).statusCode).toBe(206);
  third?.resume();
  streams[1]?.destroy();
});

it('small pictures pass two running media streams; nothing else does by claiming to be small', async () => {
  const { s, phone } = await startWithPhone();
  const video = await bigVideo(s, phone, 20 * KB * KB);
  const work = await s.client.works.create({ title: '合成圖文', markdown: '![](assets/a.png)' });
  const dir = path.join(s.home, 'library/works', work.id, 'assets');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.png'), await pngBytes(900, 600));
  const client = createClient({ baseUrl: s.baseUrl, token: phone.token });
  const ref = (await client.works.media(work.id)).items[0];
  const original = ref?.url ?? '';

  const streams = [
    await open(s, phone, video, { token: null }),
    await open(s, phone, video, { token: null }),
  ];
  for (const stream of streams) {
    stream.on('error', () => undefined);
    stream.resume();
  }
  const small = await request(s, phone, ref?.small_url ?? '', { token: null });
  expect(small.status).toBe(200);
  expect(small.headers['content-type']).toBe('image/webp');

  const answered: string[] = [];
  const waiting = [
    ref?.preview_url ?? '',
    original,
    `${original}&variant=small&variant=preview`,
    `${video}&variant=small`,
  ].map(async (url) => {
    const res = await request(s, phone, url, { token: null, headers: { range: 'bytes=0-9' } });
    answered.push(url);
    return res.status;
  });
  await sleep(300);
  expect(answered).toEqual([]);
  for (const stream of streams) stream.destroy();
  expect(await Promise.all(waiting)).toEqual([200, 206, 400, 206]);

  // A picture that cannot be made small is an error, never the original.
  fs.writeFileSync(path.join(dir, 'a.png'), (await pngBytes(900, 600)).subarray(0, 60));
  const broken = (await client.works.media(work.id)).items[0];
  const failed = await request(s, phone, broken?.small_url ?? '', { token: null });
  expect(failed.status).toBe(404);
  expect(failed.headers['content-type']).toContain('application/json');
});

it('a handshake flood does not slow the LAN port down', async () => {
  const { s, phone } = await startWithPhone();
  const lan = async (): Promise<number> => {
    const started = performance.now();
    expect((await fetch(`${s.baseUrl}/health`)).status).toBe(200);
    return performance.now() - started;
  };
  const quiet: number[] = [];
  for (let i = 0; i < 40; i += 1) quiet.push(await lan());
  let flooding = true;
  let attempts = 0;
  const attackers = Array.from({ length: 30 }, async (_, i) => {
    while (flooding) {
      attempts += 1;
      const address = `198.51.${String(i)}.${String(attempts % 250)}`;
      await refused(s, { ca: phone.ca }, { address });
    }
  });
  const flooded: number[] = [];
  for (let i = 0; i < 60; i += 1) {
    flooded.push(await lan());
    await sleep(10);
  }
  flooding = false;
  await Promise.all(attackers);
  expect(attempts).toBeGreaterThan(200);
  // The attackers' own TLS work runs in this process too, so this overstates the cost.
  expect(median(flooded) - median(quiet)).toBeLessThan(100);
  expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
}, 20_000);

describe('shaper', () => {
  /** Bytes granted to one class in `ms`, taking pieces as fast as they are given. */
  async function take(shaper: BandwidthShaper, traffic: TrafficClass, ms: number) {
    const until_ = performance.now() + ms;
    let bytes = 0;
    while (performance.now() < until_) {
      await shaper.acquire(traffic, CHUNK_BYTES);
      bytes += CHUNK_BYTES;
    }
    return bytes / (ms / 1000);
  }

  it('gives media everything when it is alone and less next to interactive traffic', async () => {
    const shaper = new BandwidthShaper({
      totalRate: 3_000 * KB,
      sharedMediaRate: 2_000 * KB,
      quietMs: 100,
    });
    expect(shaper.mediaRate).toBe(3_000 * KB);
    const alone = await take(shaper, 'media', 500);
    expect(alone).toBeGreaterThan(2_400 * KB);
    expect(alone).toBeLessThan(3_300 * KB);
    const done = shaper.requestStarted();
    expect(shaper.mediaRate).toBe(2_000 * KB);
    const shared = await take(shaper, 'media', 500);
    expect(shared).toBeLessThan(2_300 * KB);
    done();
    done();
    expect(shaper.mediaRate).toBe(2_000 * KB);
    await sleep(120);
    expect(shaper.mediaRate).toBe(3_000 * KB);
    shaper.stop();
  });

  it('interactive traffic overtakes media that is already waiting', async () => {
    const shaper = new BandwidthShaper({ totalRate: 200 * KB, sharedMediaRate: 150 * KB });
    const order: string[] = [];
    const media = [1, 2, 3].map((n) =>
      shaper.acquire('media', CHUNK_BYTES).then(() => order.push(`m${String(n)}`)),
    );
    const quick = shaper.acquire('interactive', 100).then(() => order.push('i'));
    await Promise.all([...media, quick]);
    expect(order).toEqual(['m1', 'i', 'm2', 'm3']);
  });

  it('halves media while the relay is slow, down to a floor, and recovers step by step', () => {
    let now = 0;
    const shaper = new BandwidthShaper({}, () => now);
    const slow = (): void => {
      now += 2_000;
      for (let i = 0; i < 3; i += 1) shaper.report(600);
    };
    shaper.report(600);
    shaper.report(600);
    shaper.report(10);
    shaper.report(600);
    expect(shaper.mediaRate).toBe(290 * KB);
    slow();
    expect(shaper.mediaRate).toBe(145 * KB);
    slow();
    expect(shaper.mediaRate).toBe(72.5 * KB);
    slow();
    slow();
    expect(shaper.mediaRate).toBe(50 * KB);
    now += 5_000;
    expect(shaper.mediaRate).toBe(75 * KB);
    for (let i = 0; i < 20; i += 1) {
      now += 5_000;
      expect(shaper.mediaRate).toBeGreaterThan(0);
    }
    expect(shaper.mediaRate).toBe(290 * KB);
  });

  it('places are handed on in order, also past someone who gave up', async () => {
    const pool = new SlotPool(1);
    const never = new Promise<void>(() => undefined);
    expect(pool.tryTake('a')).toBe(true);
    expect(pool.tryTake('b')).toBe(true);
    let leave: () => void = () => undefined;
    const left = pool.take('a', new Promise<void>((resolve) => (leave = resolve)));
    const next = pool.take('a', never);
    leave();
    expect(await left).toBe(false);
    pool.release('a');
    expect(await next).toBe(true);
    expect(pool.tryTake('a')).toBe(false);
    pool.release('a');
    expect(pool.tryTake('a')).toBe(true);
  });
});
