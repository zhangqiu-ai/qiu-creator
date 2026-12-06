import type { PairedDevice } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import {
  activeDeviceCount,
  devicePlatformLabel,
  formatCountdown,
  formatPairingCode,
  remainingPairingSeconds,
  sortPairedDevices,
} from '../src/renderer/mobile-pairing.js';

function makeDevice(overrides: Partial<PairedDevice>): PairedDevice {
  return {
    id: 'dev_1',
    name: 'iPhone 16 Pro',
    platform: 'ios',
    prefix: 'chd_abcd',
    created_at: '2026-12-06T10:00:00.000Z',
    last_used_at: null,
    revoked_at: null,
    ...overrides,
  };
}

describe('mobile pairing helpers (QC-232)', () => {
  it('formats 6-digit pairing codes as two 3-digit groups', () => {
    expect(formatPairingCode('482915')).toBe('482 915');
    expect(formatPairingCode('000001')).toBe('000 001');
    expect(formatPairingCode('1234')).toBe('1234');
  });

  it('computes remaining seconds clamped at zero and formats MM:SS countdown', () => {
    const now = Date.parse('2026-12-06T10:00:00.000Z');
    expect(remainingPairingSeconds('2026-12-06T10:05:00.000Z', now)).toBe(300);
    expect(remainingPairingSeconds('2026-12-06T10:00:00.200Z', now)).toBe(1);
    expect(remainingPairingSeconds('2026-12-06T09:59:59.000Z', now)).toBe(0);
    expect(remainingPairingSeconds('not-a-date', now)).toBe(0);

    expect(formatCountdown(300)).toBe('05:00');
    expect(formatCountdown(299)).toBe('04:59');
    expect(formatCountdown(5)).toBe('00:05');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(-10)).toBe('00:00');
  });

  it('maps platform identifiers to iPhone and iPad labels', () => {
    expect(devicePlatformLabel('ios')).toBe('iPhone');
    expect(devicePlatformLabel('ipados')).toBe('iPad');
  });

  it('sorts active devices ahead of revoked ones and counts active devices', () => {
    const revoked = makeDevice({
      id: 'dev_revoked',
      name: 'Old iPad',
      platform: 'ipados',
      created_at: '2026-12-06T12:00:00.000Z',
      revoked_at: '2026-12-06T12:30:00.000Z',
    });
    const olderActive = makeDevice({
      id: 'dev_old',
      name: 'iPhone',
      created_at: '2026-12-06T09:00:00.000Z',
      last_used_at: '2026-12-06T11:00:00.000Z',
    });
    const newerActive = makeDevice({
      id: 'dev_new',
      name: 'iPad Pro',
      platform: 'ipados',
      created_at: '2026-12-06T11:30:00.000Z',
      last_used_at: null,
    });

    const sorted = sortPairedDevices([revoked, olderActive, newerActive]);
    expect(sorted.map((d) => d.id)).toEqual(['dev_new', 'dev_old', 'dev_revoked']);
    expect(activeDeviceCount(sorted)).toBe(2);
    expect(activeDeviceCount(null)).toBe(0);
  });
});
