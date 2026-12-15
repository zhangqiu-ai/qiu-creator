import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createClient } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SlotPool } from '../src/relay/limits.js';
import { MemoryPublishSecretStore } from '../src/publishing/secrets.js';
import { BandwidthShaper, CHUNK_BYTES, type TrafficClass } from '../src/relay/shaper.js';
import { FakeAiServer } from './fake-ai.js';
import { mp4Bytes, pngBytes } from './fixtures.js';
import { startTestServer, type StartOptions, type TestServer } from './helpers.js';
import {
  enableRelay,
  enroll,
  open,
  pairDevice,
  refused,
  request,
  type Phone,
} from './support/relay.js';
import { VirtualClock, VirtualRelay } from './support/virtual-relay.js';

const KB = 1024;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});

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

/** The relay on a clock of its own, over a link in memory. */
function virtually(
  s: TestServer,
  phone: Phone,
  link?: { bytesPerSecond?: number; delayMs?: number },
): { clock: VirtualClock; relay: VirtualRelay } {
  const clock = new VirtualClock();
  const relay = new VirtualRelay(s, phone, link);
  cleanups.push(() => {
    relay.close();
    s.relay.runtime.shaper.stop();
    clock.stop();
  });
  return { clock, relay };
}

/** Send one request, wait for all of the answer; `ms` is to its first byte. */
async function timed(
  clock: VirtualClock,
  response: Promise<http.IncomingMessage>,
): Promise<{ status: number; ms: number }> {
  const started = performance.now();
  const first = response.then((res) => ({ res, ms: performance.now() - started }));
  const { res, ms } = await clock.until(first);
  const ended = new Promise((resolve) => res.once('end', resolve));
  res.resume();
  await clock.until(ended);
  return { status: res.statusCode ?? 0, ms };
}

/** Counts what arrives on a live response. */
function counted(res: http.IncomingMessage): { bytes: number; closed: boolean } {
  const seen = { bytes: 0, closed: false };
  res.on('error', () => undefined);
  res.once('close', () => (seen.closed = true));
  res.on('data', (chunk: Buffer) => (seen.bytes += chunk.length));
  return seen;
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
    const { clock, relay } = virtually(s, phone);
    const agent = relay.warmConnection();
    const send = async (): Promise<number> => {
      const res = await timed(
        clock,
        relay.open('/api/v1/bot/tasks', {
          agent,
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: '請摘要，不要修改原稿',
            idempotency_key: randomUUID(),
            provider: 'openai',
          }),
        }),
      );
      expect(res.status).toBe(202);
      return res.ms;
    };

    const events = await clock.until(relay.open('/api/v1/events'));
    const stream = counted(events);
    const pings: number[] = [];
    events.on('data', (chunk: Buffer) => {
      if (chunk.includes(': ping')) pings.push(performance.now());
    });

    const idle: number[] = [];
    for (let i = 0; i < 8; i += 1) idle.push(await send());

    const response = await clock.until(relay.open(url, { token: null }));
    expect(response.headers['content-length']).toBe(String(500 * KB * KB));
    const video = counted(response);
    // Long enough for any queue in front of the slow link to fill up.
    await clock.advance(3_000);
    const before = video.bytes;
    const from = performance.now();
    const busy: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      busy.push(await send());
      await clock.advance(250);
    }
    const rate = (video.bytes - before) / ((performance.now() - from) / 1000);

    const added = Math.max(...busy) - median(idle);
    expect(added).toBeLessThanOrEqual(300);
    // Media goes on meanwhile, at the shared rate.
    expect(rate).toBeGreaterThan(120 * KB);
    expect(rate).toBeLessThan(210 * KB);
    const gaps = pings.slice(1).map((t, i) => t - (pings[i] ?? t));
    expect(gaps.length).toBeGreaterThan(8);
    expect(Math.max(...gaps)).toBeLessThan(heartbeatMs * 2);
    expect([stream.closed, video.closed]).toEqual([false, false]);
  }, 30_000);

  it('leaves the website its share when downloads take all they can', async () => {
    const { s, phone } = await startWithPhone();
    const url = await bigVideo(s, phone, 500 * KB * KB);
    const { clock, relay } = virtually(s, phone);
    for (let i = 0; i < 2; i += 1) counted(await clock.until(relay.open(url, { token: null })));
    // Media starts at the lower rate, as after any interactive request.
    await clock.advance(3_000);
    const before = relay.carried;
    await clock.advance(3_000);
    const rate = (relay.carried - before) / 3;
    expect(rate).toBeGreaterThan(250 * KB);
    // 290 KB/s, give or take the piece under way; frp starts to brake at 320.
    expect(rate).toBeLessThan(310 * KB);
  }, 30_000);
});

/** One tus upload in 1 MB pieces over its own connections, until `stopped`. */
async function uploadPieces(relay: VirtualRelay, stopped: () => boolean): Promise<void> {
  const tus = { 'tus-resumable': '1.0.0' };
  const total = 64 * KB * KB;
  const created = await relay.open('/api/v1/assets/uploads/tus', {
    method: 'POST',
    headers: { ...tus, 'upload-length': String(total) },
  });
  created.resume();
  const url = created.headers.location ?? '';
  const piece = Buffer.alloc(KB * KB, '# a\n');
  for (let offset = 0; offset < total && !stopped(); offset += piece.length) {
    const res = await relay.open(url, {
      method: 'PATCH',
      headers: {
        ...tus,
        'upload-offset': String(offset),
        'content-type': 'application/offset+octet-stream',
      },
      body: piece,
    });
    res.resume();
    expect(res.statusCode).toBe(204);
  }
}

it('an upload and a download at the same time share the one limit', async () => {
  const { s, phone } = await startWithPhone();
  const url = await bigVideo(s, phone, 500 * KB * KB);
  // frp's hard cap, shared by both directions and all connections.
  const { clock, relay } = virtually(s, phone, { bytesPerSecond: 320 * KB });
  const agent = relay.warmConnection();
  const call = async (): Promise<number> =>
    (await timed(clock, relay.open('/api/v1/bot/tasks', { agent }))).ms;
  const idle: number[] = [];
  for (let i = 0; i < 8; i += 1) idle.push(await call());

  const video = counted(await clock.until(relay.open(url, { token: null })));
  let stop = false;
  const upload = uploadPieces(relay, () => stop);
  const uploads = path.join(s.home, 'data', 'uploads');
  const up = (): number =>
    Math.max(
      0,
      ...fs.readdirSync(uploads).map((name) => fs.statSync(path.join(uploads, name)).size),
    );
  await clock.advance(4_000);
  const [downBefore, upBefore, carriedBefore] = [video.bytes, up(), relay.carried];
  await clock.advance(8_000);
  const rate = (before: number, after: number): number => (after - before) / 8;
  // 290 KB/s, give or take the piece under way; the link itself could carry 320.
  expect(rate(carriedBefore, relay.carried)).toBeLessThan(310 * KB);
  expect(rate(downBefore, video.bytes)).toBeGreaterThan(60 * KB);
  expect(rate(upBefore, up())).toBeGreaterThan(60 * KB);

  const busy: number[] = [];
  for (let i = 0; i < 15; i += 1) {
    busy.push(await call());
    await clock.advance(250);
  }
  // The median on purpose: the start of each piece comes in before the Mac can
  // slow the phone down, so single requests may take longer (docs/architecture.md).
  expect(median(busy) - median(idle)).toBeLessThanOrEqual(300);
  stop = true;
  await clock.until(upload);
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
  const { clock, relay } = virtually(s, phone, { bytesPerSecond: 100 * rate, delayMs: 0 });
  const { status, ms } = await timed(
    clock,
    relay.open('/api/v1/assets/uploads?filename=a.mp4', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body,
    }),
  );
  expect(status).toBe(201);
  expect(ms).toBeGreaterThan(1_400);
});

it('the limit holds on real connections, both directions together', async () => {
  const rate = 4_000 * KB;
  const { s, phone } = await startWithPhone({
    relay: {
      secrets: new MemoryPublishSecretStore(),
      port: 0,
      shaping: { totalRate: rate, sharedMediaRate: rate },
    },
  });
  const size = 3_000 * KB;
  const url = await bigVideo(s, phone, size);
  const started = performance.now();
  const [down, up] = await Promise.all([
    request(s, phone, url, { token: null }),
    request(s, phone, '/api/v1/assets/uploads?filename=a.mp4', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: mp4Bytes(size),
    }),
  ]);
  expect([down.status, down.body.length, up.status]).toEqual([200, size, 201]);
  // Real time, but only a lower limit: a busy machine can make this take longer, never shorter.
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
  // Processor time of this process, not time on the wall: it counts everything the request
  // had to wait for in here, the flood's work included, and nothing other programs take.
  const lan = async (): Promise<number> => {
    const started = process.cpuUsage();
    expect((await fetch(`${s.baseUrl}/health`)).status).toBe(200);
    const { user, system } = process.cpuUsage(started);
    return (user + system) / 1000;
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
  // As long as it takes to see both enough attempts and enough answers.
  while (flooded.length < 60 || attempts <= 200) {
    flooded.push(await lan());
    await sleep(10);
  }
  flooding = false;
  await Promise.all(attackers);
  // The attackers' own TLS work runs in this process too, so this overstates the cost.
  expect(median(flooded) - median(quiet)).toBeLessThan(100);
  expect((await request(s, phone, '/api/v1/session')).status).toBe(200);
}, 20_000);

describe('shaper', () => {
  function virtualClock(): VirtualClock {
    const clock = new VirtualClock();
    cleanups.push(() => {
      vi.unstubAllGlobals();
      clock.stop();
    });
    return clock;
  }

  /** Bytes per second granted to one class in `ms`, taking pieces as fast as they are given. */
  async function take(shaper: BandwidthShaper, traffic: TrafficClass, ms: number): Promise<number> {
    const taken = { bytes: 0, over: false };
    void (async () => {
      // The second condition ends this when a broken shaper never makes it wait.
      while (!taken.over && taken.bytes < 100 * KB * KB) {
        await shaper.acquire(traffic, CHUNK_BYTES);
        taken.bytes += CHUNK_BYTES;
      }
    })();
    // Only promises and timers here, no files or sockets to wait for.
    await vi.advanceTimersByTimeAsync(ms);
    taken.over = true;
    shaper.stop();
    return taken.bytes / (ms / 1000);
  }

  it('gives media everything when it is alone and less next to interactive traffic', async () => {
    const clock = virtualClock();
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
    await clock.advance(99);
    expect(shaper.mediaRate).toBe(2_000 * KB);
    await clock.advance(1);
    expect(shaper.mediaRate).toBe(3_000 * KB);
    shaper.stop();
  });

  it('makes up for late timers at the real rate, and never goes over it', async () => {
    for (const late of [0, 5, 10, 50]) {
      const clock = virtualClock();
      const onTime = globalThis.setTimeout;
      vi.stubGlobal('setTimeout', (run: () => void, ms: number) =>
        onTime(run, Math.ceil(ms) + late),
      );
      const rate = await take(new BandwidthShaper(), 'media', 10_000);
      // One piece may be under way at the end.
      expect(rate).toBeLessThanOrEqual(290 * KB + (2 * CHUNK_BYTES) / 10);
      if (late <= 10) expect(rate).toBeGreaterThan(285 * KB);
      vi.unstubAllGlobals();
      clock.stop();
    }
  });

  it('interactive traffic overtakes media that is already waiting', async () => {
    const clock = virtualClock();
    const shaper = new BandwidthShaper({ totalRate: 200 * KB, sharedMediaRate: 150 * KB });
    const order: string[] = [];
    const media = [1, 2, 3].map((n) =>
      shaper.acquire('media', CHUNK_BYTES).then(() => order.push(`m${String(n)}`)),
    );
    const quick = shaper.acquire('interactive', 100).then(() => order.push('i'));
    await clock.until(Promise.all([...media, quick]));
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
