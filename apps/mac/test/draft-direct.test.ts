import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftDirect } from '../src/main/draft-direct.js';

const { run, interfaces } = vi.hoisted(() => ({
  run: vi.fn<(command: string, args: string[]) => string>(),
  interfaces: vi.fn<() => Record<string, { address: string }[]>>(),
}));
vi.mock('node:child_process', () => ({
  execFile: (
    file: string,
    args: string[],
    _options: unknown,
    cb: (error: Error | null, output: string) => void,
  ) => {
    try {
      cb(null, run(file, args));
    } catch {
      cb(new Error('unavailable'), '');
    }
  },
}));
vi.mock('node:os', () => ({ networkInterfaces: interfaces }));
vi.mock('node:timers/promises', () => ({ setTimeout: () => Promise.resolve() }));

const origin = 'https://creator.example.org';
const media = 'https://images.example.org';
const appPath =
  '/Applications/Shadowrocket.app/Contents/PlugIns/MacPacketTunnel.appex/Contents/MacOS/MacPacketTunnel';
const publicIp = '8.8.8.8';
const ipv6 = '2001:4860:4860::8888';
const row = (port: number, remote: string, device = 'en0') =>
  `tcp4 10.0.0.3:${port}<->${remote}:443,${device},Established,`;
function harness() {
  const state = {
    device: 'en0',
    addresses: [publicIp],
    proxy: 'DIRECT',
    path: appPath,
    pid: '123',
    gateway: '10.0.0.1',
    snapshot: '',
    route6: '',
    beforeConnect: () => {},
    newRow: () => row(51000, publicIp),
  };
  interfaces.mockReturnValue({
    en0: [{ address: '10.0.0.3' }],
    utun4: [{ address: '198.18.0.1' }],
  });
  run.mockImplementation((command, args) => {
    switch (command) {
      case '/sbin/route':
        return (
          'gateway: ' +
          state.gateway +
          '\ninterface: ' +
          ((args.includes('-inet6') && state.route6) || state.device)
        );
      case '/usr/bin/pgrep':
        return state.pid;
      case '/bin/ps':
        return state.path;
      case '/usr/bin/nettop':
        return state.snapshot;
      default:
        throw Error('unexpected command');
    }
  });
  const session = {
    setProxy: vi.fn(async () => {}),
    closeAllConnections: vi.fn(async () => {}),
    resolveProxy: vi.fn(() => Promise.resolve(state.proxy)),
    resolveHost: vi.fn(() =>
      Promise.resolve({
        endpoints: state.addresses.map((address) => ({ address, family: 'unspec' as const })),
      }),
    ),
    preconnect: vi.fn(),
  };
  const probe = {
    isPersistent: vi.fn(() => false),
    setProxy: vi.fn(async () => {}),
    closeAllConnections: vi.fn(async () => {}),
    resolveProxy: vi.fn(() => Promise.resolve('DIRECT')),
    resolveHost: vi.fn(() =>
      Promise.resolve({
        endpoints: state.addresses.map((address) => ({ address, family: 'unspec' as const })),
      }),
    ),
    preconnect: vi.fn(() => {
      state.beforeConnect();
      state.snapshot += '\n' + state.newRow();
    }),
  };
  const guard = new DraftDirect(session, probe);
  return { state, session, guard, probe };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

describe('DraftDirect', () => {
  it('rejects until prepared, sets direct first and empties pooled connections before checking the host', async () => {
    const { guard, session, probe } = harness();
    expect(await guard.permits(origin)).toBe(false);
    await guard.prepare(origin);
    expect(session.setProxy).toHaveBeenCalledWith({ mode: 'direct' });
    expect(session.setProxy).toHaveBeenCalledBefore(session.closeAllConnections);
    expect(session.closeAllConnections).toHaveBeenCalledBefore(session.resolveProxy);
    expect(await guard.permits(media + '/img?token=redacted')).toBe(true);
    expect(session.resolveProxy).toHaveBeenLastCalledWith(media);
    expect(session.resolveHost).toHaveBeenLastCalledWith('images.example.org');
    expect(await guard.permits('wss://ws.example.org/updates')).toBe(true);
    expect(session.preconnect).not.toHaveBeenCalled();
    expect(probe.preconnect).not.toHaveBeenCalled();
    expect(run.mock.calls.every(([cmd]) => cmd === '/sbin/route')).toBe(true);
  });
  it('never admits a non-direct result or falls back after a failed recheck', async () => {
    const { guard, state, session, probe } = harness();
    await guard.prepare(origin);
    expect(probe.preconnect).not.toHaveBeenCalled();
    state.proxy = 'PROXY 127.0.0.1:1082; DIRECT';
    expect(await guard.permits(origin)).toBe(false);
    await expect(guard.prepare(origin)).rejects.toThrow('draft_direct_proxy');
    state.proxy = 'DIRECT';
    expect(await guard.permits(origin)).toBe(false);
    session.closeAllConnections.mockRejectedValueOnce(Error('pool failure'));
    await expect(guard.prepare(origin)).rejects.toThrow('draft_direct_setup');
    await guard.prepare(origin);
    expect(await guard.permits(origin)).toBe(true);
  });
  it('rejects credentials, insecure schemes, literals and unexpected ports before DNS', async () => {
    const { guard, session } = harness();
    await guard.prepare(origin);
    for (const bad of [
      'http://a.example.org',
      'file:///tmp/test',
      'ws://a.example.org',
      'https://127.0.0.1',
      'https://[::1]',
      'https://a.example.org:7420',
      'https://u@a.example.org',
      'https://user:pass@a.example.org',
      'https://foo.local',
      'about:blank',
      'x',
    ]) {
      expect(await guard.permits(bad)).toBe(false);
    }
    expect(session.resolveHost).toHaveBeenCalledTimes(1);
  });
  it('blocks a single private DNS result, missing results, DNS and route errors', async () => {
    const { guard, state, session, probe } = harness();
    await guard.prepare(origin);
    for (const blocked of [
      '127.0.0.1',
      '100.64.1.1',
      '10.0.0.1',
      '::ffff:7f00:1',
      '192.168.1.1',
      'fe80::1',
      'fc00::1',
      '198.18.0.1',
      'invalid',
    ]) {
      state.addresses = [publicIp, blocked];
      expect(await guard.permits(media)).toBe(false);
    }
    state.addresses = [];
    expect(await guard.permits(media)).toBe(false);
    session.resolveHost.mockRejectedValueOnce(Error('unreachable'));
    expect(await guard.permits(media)).toBe(false);
    state.addresses = [publicIp];
    run.mockImplementationOnce(() => {
      throw Error('cannot read routes');
    });
    expect(await guard.permits(media)).toBe(false);
    expect(session.preconnect).not.toHaveBeenCalled();
    expect(probe.preconnect).not.toHaveBeenCalled();
  });
  it('checks all DNS routes, refusing mixed/unknown interfaces and unidentified tunnels', async () => {
    const { guard, state, session, probe } = harness();
    vi.useFakeTimers({ toFake: ['Date'] });
    state.addresses = [publicIp, ipv6];
    await guard.prepare(origin);
    vi.setSystemTime(Date.now() + 1100);
    state.route6 = 'utun4';
    expect(await guard.permits(origin)).toBe(false);
    vi.setSystemTime(Date.now() + 1100);
    state.route6 = 'lo0';
    expect(await guard.permits(origin)).toBe(false);
    vi.setSystemTime(Date.now() + 1100);
    state.route6 = state.device = 'utun4';
    state.path = '/Applications/Another.app/Contents/MacOS/MacPacketTunnel';
    expect(await guard.permits(origin)).toBe(false);
    vi.setSystemTime(Date.now() + 1100);
    state.path = appPath;
    state.pid = '123\n456';
    expect(await guard.permits(origin)).toBe(false);
    expect(session.preconnect).not.toHaveBeenCalled();
    expect(probe.preconnect).not.toHaveBeenCalled();
  });
  it('requires a new established physical connection to the correct IP and port for each origin', async () => {
    const { guard, state, session, probe } = harness();
    state.device = 'utun4';
    state.snapshot = row(49000, publicIp);
    await guard.prepare(origin);
    expect(session.preconnect).not.toHaveBeenCalled();
    expect(probe.preconnect).toHaveBeenCalledWith({ url: origin, numSockets: 1 });
    state.newRow = () =>
      [
        row(49000, publicIp),
        row(51010, '8.8.4.4'),
        row(51011, publicIp, 'utun4'),
        row(51012, publicIp).replace('443', '80'),
        row(51013, publicIp).replace('Established', 'SynSent'),
      ].join('\n');
    expect(await Promise.all([guard.permits(media), guard.permits(media + '/b')])).toEqual([
      false,
      false,
    ]);
    expect(probe.preconnect).toHaveBeenCalledTimes(2);
    expect(await guard.permits(media)).toBe(false);
    expect(probe.preconnect).toHaveBeenCalledTimes(2);
    state.newRow = () => row(52000, publicIp);
    await guard.prepare(origin);
    expect(probe.preconnect).toHaveBeenCalledTimes(3);
  });
  it('only refreshes a separate empty pool at exactly 120s while the login page remains warm', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { guard, session, probe, state } = harness();
    state.device = 'utun4';
    state.newRow = () => row(54000 + probe.closeAllConnections.mock.calls.length, publicIp);
    await guard.prepare(origin);
    vi.setSystemTime(Date.now() + 119_999);
    expect(await guard.permits(origin + '/qr')).toBe(true);
    expect(probe.preconnect).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    expect(await guard.permits(origin + '/qr')).toBe(true);
    expect(session.preconnect).not.toHaveBeenCalled();
    expect(session.setProxy).toHaveBeenCalledTimes(1);
    expect(session.closeAllConnections).toHaveBeenCalledTimes(1);
    expect(probe.setProxy).toHaveBeenCalledTimes(2);
    expect(probe.setProxy).toHaveBeenLastCalledWith({ mode: 'direct' });
    expect(probe.closeAllConnections).toHaveBeenCalledTimes(2);
    expect(probe.preconnect).toHaveBeenCalledTimes(2);
    for (const i of [0, 1]) {
      const close = probe.closeAllConnections.mock.invocationCallOrder[i];
      const open = probe.preconnect.mock.invocationCallOrder[i];
      if (close === undefined || open === undefined) throw Error('Missing probe calls');
      expect(probe.setProxy.mock.invocationCallOrder[i]).toBeLessThan(close);
      expect(close).toBeLessThan(open);
    }
    state.proxy = 'PROXY 127.0.0.1:1082';
    expect(await guard.permits(origin + '/qr')).toBe(false);
  });
  it('refuses persistent or shared probe sessions', () => {
    const { session, probe } = harness();
    expect(() => new DraftDirect(probe, probe)).toThrow('draft_direct_probe');
    probe.isPersistent.mockReturnValue(true);
    expect(() => new DraftDirect(session, probe)).toThrow('draft_direct_probe');
  });
  it('rejects a proxied probe, failure to empty the pool, private or disjoint probe DNS and unrelated physical peers', async () => {
    const { state, probe, guard } = harness();
    state.device = 'utun4';
    probe.resolveProxy.mockResolvedValueOnce('PROXY 127.0.0.1:1082');
    await expect(guard.prepare(origin)).rejects.toThrow('draft_direct_proxy');
    probe.closeAllConnections.mockRejectedValueOnce(Error('pool failed'));
    await expect(guard.prepare(origin)).rejects.toThrow('pool failed');
    for (const address of ['10.0.0.1', '8.8.4.4']) {
      probe.resolveHost.mockResolvedValueOnce({ endpoints: [{ address, family: 'unspec' }] });
      await expect(guard.prepare(origin)).rejects.toThrow('draft_direct_address');
    }
    expect(probe.preconnect).not.toHaveBeenCalled();
    state.addresses = [publicIp, '8.8.4.4'];
    probe.resolveHost.mockResolvedValueOnce({
      endpoints: [{ address: '8.8.4.4', family: 'unspec' }],
    });
    await expect(guard.prepare(origin)).rejects.toThrow('draft_direct_unconfirmed');
    expect(await guard.permits(origin)).toBe(false);
  });
  it('rejects a business proxy change during a successful sample', async () => {
    const { state, guard } = harness();
    state.device = 'utun4';
    state.beforeConnect = () => {
      state.proxy = 'PROXY 127.0.0.1:1082';
    };
    await expect(guard.prepare(origin)).rejects.toThrow('draft_direct_proxy');
    expect(await guard.permits(origin)).toBe(false);
  });
  it('recognizes IPv6 nettop rows and normalizes equivalent address notation', async () => {
    const { state, guard } = harness();
    state.device = 'utun4';
    state.addresses = [ipv6];
    state.newRow = () =>
      'tcp6 [fe80::1].51000<->[2001:4860:4860:0:0:0:0:8888].443,en0,Established,';
    await guard.prepare(origin);
    expect(await guard.permits(origin)).toBe(true);
  });
  it('invalidates previous tunnel evidence on address, process, gateway, network or time changes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { guard, state, session, probe } = harness();
    state.device = 'utun4';
    let port = 52000;
    state.newRow = () => row(port++, state.addresses[0] ?? '');
    await guard.prepare(origin);
    expect(await guard.permits(origin + '/another')).toBe(true);
    expect(probe.preconnect).toHaveBeenCalledTimes(1);
    state.addresses = ['8.8.4.4'];
    expect(await guard.permits(origin)).toBe(true);
    vi.setSystemTime(Date.now() + 1100);
    state.pid = '234';
    expect(await guard.permits(origin)).toBe(true);
    vi.setSystemTime(Date.now() + 1100);
    state.gateway = '10.0.0.2';
    expect(await guard.permits(origin)).toBe(true);
    interfaces.mockReturnValue({
      en0: [{ address: '10.0.0.4' }],
      utun4: [{ address: '198.18.0.1' }],
    });
    expect(await guard.permits(origin)).toBe(false);
    expect(await guard.permits(media)).toBe(false);
    expect(guard.active()).toBe(false);
    expect(session.closeAllConnections).toHaveBeenCalledTimes(2);
    await guard.prepare(origin);
    expect(session.closeAllConnections).toHaveBeenCalledTimes(3);
    expect(await guard.permits(origin)).toBe(true);
    vi.setSystemTime(Date.now() + 121000);
    expect(await guard.permits(origin)).toBe(true);
    expect(probe.preconnect).toHaveBeenCalledTimes(6);
  });
  it('shares route checks across a burst, but revalidates DNS and checks changed routes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { guard, state, session, probe } = harness();
    state.device = 'utun4';
    await guard.prepare(origin);
    run.mockClear();
    expect(session.preconnect).not.toHaveBeenCalled();
    for (let i = 0; i < 30; i++) expect(await guard.permits(origin + '/' + String(i))).toBe(true);
    expect(run).not.toHaveBeenCalled();
    state.addresses = ['192.168.0.1'];
    expect(await guard.permits(origin)).toBe(false);
    state.addresses = [publicIp];
    vi.setSystemTime(Date.now() + 1100);
    expect(await guard.permits(origin)).toBe(true);
    expect(run.mock.calls.map(([cmd]) => cmd)).toContain('/sbin/route');
    expect(run.mock.calls.map(([cmd]) => cmd)).not.toContain('/usr/bin/nettop');
    expect(probe.preconnect).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1100);
    state.device = 'lo0';
    expect(await guard.permits(origin)).toBe(false);
  });
  it('cannot admit a sample when the route changes or disposal occurs during preconnect', async () => {
    const { guard, state } = harness();
    vi.useFakeTimers({ toFake: ['Date'] });
    await guard.prepare(origin);
    vi.setSystemTime(Date.now() + 1100);
    state.device = 'utun4';
    state.beforeConnect = () => {
      state.device = 'en0';
    };
    expect(await guard.permits(media)).toBe(false);
    state.device = 'utun4';
    state.beforeConnect = () => {
      guard.dispose();
    };
    expect(await guard.permits(origin)).toBe(false);
    expect(await guard.permits(origin)).toBe(false);
    await expect(guard.prepare(origin)).rejects.toThrow('draft_direct_closed');
  });
});
