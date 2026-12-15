import type { DeviceCertificate, PairedDevice, RelayStatus } from '@qiu-creator/contracts';
import { catalog, LOCALES, type Message } from '@qiu-creator/i18n';
import { describe, expect, it } from 'vitest';
import {
  canRegister,
  directRules,
  groupCode,
  newlyRegistered,
  qrArt,
  remoteDevices,
  remoteState,
  remoteTone,
} from '../src/renderer/remote-access.js';

const ON: RelayStatus = {
  enabled: true,
  state: 'listening',
  error: null,
  relay: { host: 'out.example.com', port: 7443 },
  local_port: 17420,
  ca_fingerprint: 'ab'.repeat(32),
  connections: 0,
  alerts: [],
  tunnel: 'connected',
  check: { checked_at: '2026-12-15T10:00:00.000Z', latency_ms: 45, result: 'ok' },
  relay_ip: '203.0.113.10',
  sleep: 'active',
};
const NOW = Date.parse('2026-12-15T10:00:00.000Z');

const cert = (patch: Partial<DeviceCertificate>): DeviceCertificate => ({
  id: 'cert_1',
  device_id: 'dev_1',
  serial: '01',
  fingerprint: '0'.repeat(64),
  status: 'active',
  created_at: '2026-12-15T09:00:00.000Z',
  expires_at: '2028-01-16T09:00:00.000Z',
  renew_after: '2027-02-13T09:00:00.000Z',
  last_used_at: null,
  revoked_at: null,
  connected: false,
  ...patch,
});
const phone: PairedDevice = {
  id: 'dev_1',
  name: 'iPhone 16 Pro',
  platform: 'ios',
  prefix: 'chd_abcd',
  created_at: '2026-12-06T10:00:00.000Z',
  last_used_at: null,
  revoked_at: null,
};

describe('外出連線 state (PT-20261215-001)', () => {
  it('says working only when the tunnel is up and the last check passed', () => {
    expect(remoteState(ON)).toBe('ok');
    expect(remoteState({ ...ON, tunnel: 'starting' })).toBe('starting');
    expect(remoteState({ ...ON, check: null })).toBe('starting');
    expect(remoteTone('starting')).toBeNull();
  });

  it('tells slow, unreachable and the two ways it can fail to start apart', () => {
    const check = { checked_at: '2026-12-15T10:00:00.000Z', latency_ms: 2300 };
    expect(remoteState({ ...ON, check: { ...check, result: 'slow' } })).toBe('slow');
    expect(remoteState({ ...ON, check: { ...check, result: 'failed' } })).toBe('unreachable');
    expect(remoteState({ ...ON, tunnel: 'disconnected' })).toBe('unreachable');
    expect(remoteState({ ...ON, state: 'error', error: 'listen_failed' })).toBe('start_failed');
    expect(remoteState({ ...ON, state: 'error', error: 'keys_unavailable' })).toBe(
      'keys_unavailable',
    );
  });

  it('a missing address or the service override wins over the switch', () => {
    const none = { ...ON, state: 'error', error: 'not_configured', relay: null } as const;
    expect(remoteState(none)).toBe('not_configured');
    expect(remoteState({ ...none, enabled: false, state: 'off', error: null })).toBe(
      'not_configured',
    );
    expect(remoteState({ ...ON, state: 'disabled' })).toBe('disabled');
  });

  it('a switch on its way shows at once, and no phone can be added meanwhile', () => {
    expect(remoteState({ ...ON, enabled: false, state: 'off' }, 'on')).toBe('starting');
    expect(remoteState(ON, 'off')).toBe('closing');
    expect(canRegister(ON, 'off')).toBe(false);
    expect(canRegister({ ...ON, tunnel: 'disconnected' }, null)).toBe(true);
    expect(canRegister({ ...ON, state: 'error', error: 'listen_failed' }, null)).toBe(false);
    expect(canRegister(null, null)).toBe(false);
  });
});

describe('外出連線 devices', () => {
  it('shows one row for a device being renewed, and revokes both certificates', () => {
    const rows = remoteDevices(
      [
        cert({ id: 'old', last_used_at: '2026-12-15T09:48:00.000Z' }),
        cert({
          id: 'new',
          status: 'pending',
          connected: true,
          expires_at: '2028-03-01T09:00:00.000Z',
        }),
        cert({ id: 'gone', status: 'superseded' }),
        cert({ id: 'cut', device_id: 'dev_2', status: 'revoked' }),
      ],
      [phone],
      NOW,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'iPhone 16 Pro',
      certificateIds: ['old', 'new'],
      inUse: true,
      lastUsedAt: '2026-12-15T09:48:00.000Z',
      expiresAt: '2028-03-01T09:00:00.000Z',
    });
  });

  it('counts the days left, and keeps an expired device with nothing to revoke', () => {
    const [soon] = remoteDevices([cert({ expires_at: '2027-01-07T09:00:00.000Z' })], [], NOW);
    expect(soon).toMatchObject({ daysLeft: 23, name: null });
    const [over] = remoteDevices(
      [cert({ status: 'expired', expires_at: '2026-12-01T09:00:00.000Z' })],
      [phone],
      NOW,
    );
    expect(over).toMatchObject({ daysLeft: 0, certificateIds: [] });
  });

  it('notices the certificate issued since the code was shown', () => {
    const before = new Set(['cert_1']);
    expect(newlyRegistered([cert({})], before)).toBeNull();
    expect(newlyRegistered([cert({ id: 'cert_2', status: 'revoked' })], before)).toBeNull();
    expect(newlyRegistered([cert({ id: 'cert_2', status: 'pending' })], before)?.id).toBe('cert_2');
  });
});

describe('外出連線 QR code, code and rules', () => {
  it('draws a square QR code with its three corner marks', () => {
    const { size, path } = qrArt('qiu-creator://relay?v=1&code=7K3MQX9T4HWAR2VE8NPC6JYDF5');
    expect((size - 17) % 4).toBe(0);
    expect(path.startsWith('M0 0h7v1h-7z')).toBe(true);
    expect(path).toContain(`M${String(size - 7)} 0h7v1h-7z`);
    expect(path).toContain(`M0 ${String(size - 1)}h7v1h-7z`);
  });

  it('groups the code in fours', () => {
    expect(groupCode('7K3MQX9T4HWAR2VE8NPC6JYDF5')).toBe('7K3M QX9T 4HWA R2VE 8NPC 6JYD F5');
  });

  it('gives the address rule only when the service knows the fixed address', () => {
    expect(directRules(ON)).toEqual([
      'DOMAIN,out.example.com,DIRECT',
      'IP-CIDR,203.0.113.10/32,DIRECT,no-resolve',
    ]);
    expect(directRules({ ...ON, relay_ip: null })).toHaveLength(1);
    expect(directRules({ ...ON, relay_ip: '2001:db8::10' })[1]).toBe(
      'IP-CIDR6,2001:db8::10/128,DIRECT,no-resolve',
    );
    expect(directRules({ ...ON, relay: null })).toEqual([]);
  });
});

it('the words never mention how it works inside, in any language', () => {
  const inside = /中轉|中转|憑證|凭证|证书|證書|隧道|frp|\brelay\b|certificate|tunnel/i;
  for (const locale of LOCALES) {
    const area = catalog.remoteAccess[locale] as Record<string, Message>;
    for (const [key, m] of Object.entries(area)) {
      const text = typeof m === 'string' ? m : `${m.one ?? ''}${m.other}`;
      expect(text, `${key} · ${locale}`).not.toMatch(inside);
    }
  }
});
