import type { SemanticModelStatus } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import {
  attemptReasonKey,
  canFindSimilar,
  connectionKey,
  downloadPercent,
  lastAttempts,
  sourceName,
  failureKey,
  formatBytes,
  modelPhase,
  needsConsent,
  scorePercent,
} from '../src/renderer/semantic.js';
import { placeKey, type Place } from '../src/renderer/app-places.js';

/* QC-143 語意相近 and 找相似: the pure parts. */

const status = (patch: Partial<SemanticModelStatus>): SemanticModelStatus => ({
  state: 'not_downloaded',
  model: {
    id: 'm',
    name: 'Model',
    source_url: 'https://example.invalid/m',
    sources: [{ id: 'mirror', name: 'Mirror', url: 'https://example.invalid/m' }],
    license: 'Apache-2.0',
    license_url: 'https://example.invalid/license',
    bytes: 412_538_967,
    files: [],
    directory: '/tmp/models/m',
    dim: 4,
  },
  bytes_done: 0,
  bytes_total: 412_538_967,
  error: null,
  runtime_available: true,
  network: { proxy: { mode: 'direct', unsupported: null }, source: null, attempts: [] },
  ...patch,
});

describe('model phase', () => {
  it('follows the service, and says so when this build cannot run a model', () => {
    expect(modelPhase(status({}))).toBe('absent');
    expect(modelPhase(status({ state: 'paused' }))).toBe('paused');
    expect(modelPhase(status({ state: 'ready' }))).toBe('ready');
    expect(modelPhase(status({ state: 'ready', runtime_available: false }))).toBe('unsupported');
  });

  it('asks for consent only before a download (never mid-way or when ready)', () => {
    expect(needsConsent('absent')).toBe(true);
    expect(needsConsent('failed')).toBe(true);
    for (const p of ['downloading', 'paused', 'verifying', 'ready', 'unsupported'] as const) {
      expect(needsConsent(p)).toBe(false);
    }
  });
});

describe('numbers shown', () => {
  it('sizes in decimal MB and GB, as Finder shows them', () => {
    expect(formatBytes(412_538_967)).toBe('413 MB');
    expect(formatBytes(6_291_456)).toBe('6.3 MB');
    expect(formatBytes(1_520_000_000)).toBe('1.5 GB');
  });

  it('download progress as a whole percent, within 0–100', () => {
    expect(downloadPercent({ bytes_done: 182_000_000, bytes_total: 412_538_967 })).toBe(44);
    expect(downloadPercent({ bytes_done: 5, bytes_total: 0 })).toBe(0);
    expect(downloadPercent({ bytes_done: 500, bytes_total: 400 })).toBe(100);
  });

  it('similarity as a whole percent', () => {
    expect(scorePercent(0.8249)).toBe(82);
    expect(scorePercent(1.2)).toBe(100);
    expect(scorePercent(-0.1)).toBe(0);
  });

  it('names why a download failed, with a fallback', () => {
    expect(failureKey('checksum_mismatch')).toBe('assets.dlFailed_checksum_mismatch');
    expect(failureKey('source_rejected')).toBe('assets.dlFailed_source_rejected');
    expect(failureKey('something_new')).toBe('assets.dlFailedOther');
    expect(failureKey(undefined)).toBe('assets.dlFailedOther');
  });
});

describe('找相似', () => {
  it('compares pictures and videos only', () => {
    expect(canFindSimilar('image')).toBe(true);
    expect(canFindSimilar('video')).toBe(true);
    expect(canFindSimilar('audio')).toBe(false);
    expect(canFindSimilar('markdown')).toBe(false);
  });

  it('each reference asset is its own step in the history', () => {
    const a: Place = { kind: 'similar', id: 'a1', name: 'a.png' };
    const b: Place = { kind: 'similar', id: 'b1', name: 'b.png' };
    expect(placeKey(a)).not.toBe(placeKey(b));
    expect(placeKey(a)).not.toBe(placeKey({ kind: 'page', page: 'assets' }));
  });
});

/* QC-150: where the model comes from, how the service connects, and why each source failed. */
describe('sources and connection', () => {
  const two = (patch: Partial<SemanticModelStatus['network']>): SemanticModelStatus => {
    const base = status({});
    return {
      ...base,
      model: {
        ...base.model,
        sources: [
          { id: 'mirror', name: 'hf-mirror.com', url: 'https://hf-mirror.com/m' },
          { id: 'official', name: 'Hugging Face', url: 'https://huggingface.co/m' },
        ],
      },
      network: { ...base.network, ...patch },
    };
  };

  it('says how it connects, and that a PAC or SOCKS setting falls back to direct', () => {
    const net = (mode: 'direct' | 'system' | 'environment', unsupported: 'pac' | 'socks' | null) =>
      two({ proxy: { mode, unsupported } }).network;
    expect(connectionKey(net('direct', null))).toBe('assets.netDirect');
    expect(connectionKey(net('system', null))).toBe('assets.netSystem');
    expect(connectionKey(net('environment', null))).toBe('assets.netEnvironment');
    expect(connectionKey(net('direct', 'pac'))).toBe('assets.netUnsupportedPac');
    expect(connectionKey(net('direct', 'socks'))).toBe('assets.netUnsupportedSocks');
  });

  it('names a source by its id, from the service’s list', () => {
    expect(sourceName(two({}), 'official')).toBe('Hugging Face');
    expect(sourceName(status({}), 'official')).toBe('official');
  });

  it('keeps the last answer of each source, in the order they are tried', () => {
    const s = two({
      attempts: [
        { source: 'official', file: 'a', code: 'timeout', message: 'slow' },
        { source: 'mirror', file: 'a', code: 'unreachable', message: 'refused' },
        { source: 'mirror', file: 'b', code: 'bad_content_type', message: 'html' },
        { source: 'official', file: 'b', code: 'http_status', message: '503' },
      ],
    });
    expect(lastAttempts(s).map((x) => [x.name, x.attempt.code, x.attempt.file])).toEqual([
      ['hf-mirror.com', 'bad_content_type', 'b'],
      ['Hugging Face', 'http_status', 'b'],
    ]);
    expect(lastAttempts(two({}))).toEqual([]);
  });

  it('has words for every failure code', () => {
    const codes = [
      'unreachable',
      'timeout',
      'http_status',
      'bad_content_type',
      'size_mismatch',
      'redirect_rejected',
      'interrupted',
      'checksum_mismatch',
    ] as const;
    expect(new Set(codes.map(attemptReasonKey)).size).toBe(codes.length);
  });
});
