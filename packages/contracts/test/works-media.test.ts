import { describe, expect, it } from 'vitest';
import {
  MEDIA_VARIANTS,
  MediaRefSchema,
  MediaVariantSchema,
  SignedAssetUrlsRequestSchema,
  SignedAssetUrlsResponseSchema,
} from '../src/index.js';

const id = '00000000-0000-4000-8000-000000000001';

describe('media variants (docs/mobile-relay-plan.md 8.4)', () => {
  it('asks for a small or preview picture; the original stays the default', () => {
    expect(SignedAssetUrlsRequestSchema.parse({ asset_ids: [id] }).variant).toBe('stream');
    for (const variant of ['stream', 'thumbnail', 'small', 'preview'] as const) {
      expect(SignedAssetUrlsRequestSchema.parse({ asset_ids: [id], variant }).variant).toBe(
        variant,
      );
    }
    expect(
      SignedAssetUrlsRequestSchema.safeParse({ asset_ids: [id], variant: 'huge' }).success,
    ).toBe(false);
    expect(Object.keys(MEDIA_VARIANTS)).toEqual(MediaVariantSchema.options);
  });

  it('still reads the answers of a server without variants or cache keys', () => {
    const item = { asset_id: id, url: '/media/v1/x' };
    const expires_at = '2026-12-15T10:00:00.000Z';
    expect(SignedAssetUrlsResponseSchema.parse({ items: [item], expires_at }).items).toEqual([
      item,
    ]);
    const ref = {
      src: 'assets/a.png',
      status: 'resolved',
      path: 'assets/a.png',
      asset_id: null,
      kind: 'image',
      mime_type: 'image/png',
      bytes: 10,
      url: '/media/v1/x',
    };
    expect(MediaRefSchema.parse(ref)).toEqual(ref);
    const full = { ...ref, small_url: '/s', preview_url: '/p', cache_key: 'file:a:b' };
    expect(MediaRefSchema.parse(full)).toEqual(full);
  });
});
