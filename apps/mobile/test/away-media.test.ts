import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import './relay/workspace-sources.ts';
import type { CreatorHubClient } from '@qiu-creator/api-client';
import type { WorkDetail } from '@qiu-creator/contracts';
import {
  AWAY_LIMIT_BYTES,
  AwayLimitError,
  AwayPictures,
  awayPictures,
  isAwayLimit,
  mediaSize,
} from '../src/lib/awayMedia.ts';
import { EndpointRouter } from '../src/lib/endpointRouter.ts';
import {
  loadWorkMediaBundle,
  rewriteWorkMediaBundleOrigin,
  workMediaForRoute,
} from '../src/lib/workMedia.ts';

const LAN = 'http://192.168.1.10:7420';
const GATEWAY = `http://127.0.0.1:51000/_g/${'a'.repeat(64)}`;

void describe('previews on the relay', async () => {
  const refs = [
    {
      src: 'assets/a.jpg',
      path: 'assets/a.jpg',
      kind: 'image',
      status: 'resolved',
      asset_id: null,
      bytes: 4_200_000,
      mime_type: 'image/jpeg',
      url: '/media/v1/works/w/files/assets/a.jpg?sig=1',
      preview_url: '/media/v1/works/w/files/assets/a.jpg?sig=1&variant=preview',
      cache_key: 'work:w:abc',
    },
    {
      src: 'assets/old.jpg',
      path: 'assets/old.jpg',
      kind: 'image',
      status: 'resolved',
      asset_id: null,
      bytes: 10,
      mime_type: 'image/jpeg',
      url: '/media/v1/works/w/files/assets/old.jpg?sig=1',
    },
    {
      src: 'assets/film.mp4',
      path: 'assets/film.mp4',
      kind: 'video',
      status: 'resolved',
      asset_id: null,
      bytes: 60_000_000,
      mime_type: 'video/mp4',
      url: '/media/v1/works/w/files/assets/film.mp4?sig=1',
    },
  ];
  const workAssets = [
    { role: 'body', asset: { id: 'pic', kind: 'image', bytes: 3_000_000 } },
    { role: 'body', asset: { id: 'clip', kind: 'video', bytes: 9_000_000 } },
  ];

  function fakeMac({ old = false } = {}) {
    const variants: string[] = [];
    const client = {
      works: { media: () => Promise.resolve({ items: refs }) },
      workAssets: { list: () => Promise.resolve({ items: workAssets }) },
      media: {
        absoluteUrl: (url: string) => `${LAN}${url}`,
        signedAssetUrls: (input: { asset_ids: string[]; variant: string }) => {
          variants.push(input.variant);
          if (old && input.variant === 'preview') return Promise.reject(new Error('HTTP 400'));
          return Promise.resolve({
            items: input.asset_ids.map((id) => ({
              asset_id: id,
              url: `/media/v1/assets/${id}/${input.variant}?sig=${old ? 'old' : 'new'}`,
              cache_key: `asset:${id}:${input.variant}`,
            })),
          });
        },
      },
    } as unknown as CreatorHubClient;
    return { client, variants };
  }
  const work = { id: 'w', media: null, storage_mode: 'external' } as unknown as WorkDetail;

  await it('asks for nothing new and shows originals on a phone that is not enrolled', async () => {
    const { client, variants } = fakeMac();
    const bundle = await loadWorkMediaBundle(client, work, []);
    assert.deepEqual(variants, ['thumbnail', 'stream']);
    assert.equal(bundle.resolveMarkdownImage('assets/a.jpg').url, `${LAN}${refs[0]?.url ?? ''}`);
    assert.equal(awayPictures.original(`${LAN}${refs[0]?.preview_url ?? ''}`), null);
  });

  await it('shows previews in the text and the strip when away, originals at home', async () => {
    const { client, variants } = fakeMac();
    const bundle = await loadWorkMediaBundle(client, work, [], { previews: true });
    assert.deepEqual(variants, ['thumbnail', 'stream', 'preview']);

    const away = workMediaForRoute(bundle, true);
    const preview = away.resolveMarkdownImage('assets/a.jpg').url ?? '';
    assert.equal(preview, `${LAN}${refs[0]?.preview_url ?? ''}`);
    assert.deepEqual(awayPictures.original(preview), {
      url: `${LAN}${refs[0]?.url ?? ''}`,
      bytes: 4_200_000,
    });
    assert.deepEqual(awayPictures.source(preview), {
      uri: preview,
      cacheKey: 'work:w:abc:preview',
    });
    for (const asset of away.assets.filter((item) => item.path === 'assets/a.jpg')) {
      assert.equal(asset.thumbUrl, preview, 'the strip must not load the original either');
    }
    assert.match(away.assetFullUrls.pic ?? '', /\/pic\/preview/);
    assert.match(away.assetFullUrls.clip ?? '', /\/clip\/stream/, 'a video has no preview');

    const home = workMediaForRoute(away, false);
    assert.equal(home.resolveMarkdownImage('assets/a.jpg').url, `${LAN}${refs[0]?.url ?? ''}`);
    assert.match(home.assetFullUrls.pic ?? '', /\/pic\/stream/);
  });

  await it('falls back to today’s pictures with a Mac that has no previews', async () => {
    const { client } = fakeMac({ old: true });
    const away = workMediaForRoute(
      await loadWorkMediaBundle(client, work, [], { previews: true }),
      true,
    );
    assert.match(away.assetFullUrls.pic ?? '', /\/pic\/stream/);
    const target = away.resolveMarkdownImage('assets/old.jpg').url ?? '';
    assert.equal(target, `${LAN}${refs[1]?.url ?? ''}`);
    assert.equal(awayPictures.original(target), null);
  });

  await it('never draws a video in the text as a picture when away', async () => {
    const { client } = fakeMac();
    const bundle = await loadWorkMediaBundle(client, work, [], { previews: true });
    const film = `${LAN}${refs[2]?.url ?? ''}`;
    assert.deepEqual(workMediaForRoute(bundle, true).resolveMarkdownImage('assets/film.mp4'), {
      url: null,
      missing: false,
      videoUrl: film,
    });
    for (const same of [bundle, workMediaForRoute(bundle, false)]) {
      assert.deepEqual(same.resolveMarkdownImage('assets/film.mp4'), { url: film, missing: false });
    }
    const moved = workMediaForRoute(rewriteWorkMediaBundleOrigin(bundle, GATEWAY), true);
    assert.equal(
      moved.resolveMarkdownImage('assets/film.mp4').videoUrl,
      `${GATEWAY}${refs[2]?.url ?? ''}`,
    );
  });

  await it('finds a picture again after the address changed', () => {
    const pictures = new AwayPictures();
    pictures.add({ original: `${LAN}/media/v1/x?s=1`, preview: `${LAN}/media/v1/y?s=1`, bytes: 5 });
    assert.equal(pictures.show(`${GATEWAY}/media/v1/x?s=1`, true), `${LAN}/media/v1/y?s=1`);
    assert.equal(pictures.original(`${GATEWAY}/media/v1/y?s=1`)?.bytes, 5);
    assert.equal(pictures.show('https://example.com/a.png', true), 'https://example.com/a.png');
  });
});

void describe('nothing over 50 MB on the relay', async () => {
  function phone({ atHome }: { atHome: boolean }) {
    const sent: string[] = [];
    let home = atHome;
    const router = new EndpointRouter({
      lanUrl: LAN,
      lanTimeoutMs: 50,
      relay: { ensure: () => Promise.resolve(GATEWAY), tailscaleUp: () => Promise.resolve(false) },
      fetch: (input, init) => {
        if (input.startsWith(LAN) && !home) {
          return Promise.reject(new TypeError('Network request failed'));
        }
        if (input.endsWith('/health')) {
          return Promise.resolve(Response.json({ service: 'creatorhub-mac-server', version: '1' }));
        }
        sent.push(`${init?.method ?? 'GET'} ${input.startsWith(LAN) ? 'lan' : 'relay'}`);
        return Promise.resolve(
          init?.method === 'POST'
            ? new Response(null, {
                status: 201,
                headers: { location: '/api/v1/assets/uploads/tus/1' },
              })
            : new Response(null, { status: 204 }),
        );
      },
    });
    router.setRelayEnrolled(true);
    const create = (bytes: number) =>
      router.createFetch()(`${LAN}/api/v1/assets/uploads/tus`, {
        method: 'POST',
        headers: { 'upload-length': String(bytes) },
      });
    const part = () =>
      router.createFetch()(`${LAN}/api/v1/assets/uploads/tus/1`, {
        method: 'PATCH',
        headers: { 'upload-offset': '0' },
        body: 'x',
      });
    return {
      sent,
      router,
      create,
      part,
      leave: async () => {
        home = false;
        await router.resolveBestEndpoint();
      },
    };
  }

  await it('refuses the upload before anything is sent, and allows 50 MB', async () => {
    const { router, create, sent } = phone({ atHome: false });
    await router.resolveBestEndpoint();
    assert.equal(router.getState().activeRoute, 'relay');
    await assert.rejects(create(AWAY_LIMIT_BYTES + 1), AwayLimitError);
    assert.deepEqual(sent, []);
    assert.equal((await create(AWAY_LIMIT_BYTES)).status, 201);
    assert.deepEqual(sent, ['POST relay']);
  });

  await it('does not let a large upload follow the phone out of the house', async () => {
    const { create, part, leave, sent } = phone({ atHome: true });
    await create(AWAY_LIMIT_BYTES + 1);
    await part();
    assert.deepEqual(sent, ['POST lan', 'PATCH lan']);
    await leave();
    await assert.rejects(part(), AwayLimitError);
    assert.deepEqual(sent, ['POST lan', 'PATCH lan']);
  });

  await it('is recognized inside an interrupted upload', () => {
    assert.equal(isAwayLimit(new Error('interrupted', { cause: new AwayLimitError() })), true);
    assert.equal(isAwayLimit(new Error('Network request failed')), false);
  });

  await it('learns the size of a download from its headers only', async () => {
    const methods: string[] = [];
    const answer =
      (status: number, headers: Record<string, string>) => (_: string, init: RequestInit) => {
        methods.push(init.method ?? 'GET');
        return Promise.resolve(new Response(null, { status, headers }));
      };
    assert.equal(await mediaSize('u', answer(200, { 'content-length': '386000000' })), 386_000_000);
    assert.equal(await mediaSize('u', answer(200, {})), null);
    await assert.rejects(mediaSize('u', answer(403, {})));
    assert.deepEqual(methods, ['HEAD', 'HEAD', 'HEAD']);
  });
});
