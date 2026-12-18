import { execFile } from 'node:child_process';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import type { Session } from 'electron';
import { isBlockedAddress } from '../../../../services/mac-server/src/net/ip-policy.js';

type Partition = Pick<
  Session,
  'setProxy' | 'closeAllConnections' | 'resolveProxy' | 'resolveHost' | 'preconnect'
>;
type Probe = Partition & Pick<Session, 'isPersistent'>;
type Evidence = { fingerprint: string; expires: number; allowed: boolean };

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { encoding: 'utf8', timeout: 2500, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(new Error('draft_direct_unavailable'));
        else resolve(stdout.trim());
      },
    );
  });
}

function target(raw: string): URL {
  const url = new URL(raw);
  if (
    !['https:', 'wss:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname.includes('.') ||
    isIP(url.hostname) ||
    url.hostname.endsWith('.local')
  ) {
    throw new Error('draft_direct_origin');
  }
  return new URL(url.origin);
}

function canonical(address: string): string {
  return isIP(address) === 6
    ? new URL('https://[' + address + ']/').hostname.slice(1, -1)
    : address;
}

async function publicAddresses(partition: Partition, hostname: string): Promise<string[]> {
  const { endpoints } = await partition.resolveHost(hostname);
  const addresses = [...new Set(endpoints.map(({ address }) => canonical(address)))].sort();
  if (
    !addresses.length ||
    addresses.length > 32 ||
    addresses.some((ip) => !isIP(ip) || isBlockedAddress(ip))
  )
    throw new Error('draft_direct_address');
  return addresses;
}

function network(): string {
  return Object.entries(networkInterfaces())
    .filter(([name]) => /^(en|utun)\d+$/.test(name))
    .flatMap(([name, addresses]) => addresses?.map(({ address }) => name + '=' + address) ?? [])
    .sort()
    .join('|');
}

async function route(address: string) {
  const result = await run('/sbin/route', [
    '-n',
    'get',
    isIP(address) === 6 ? '-inet6' : '-inet',
    address,
  ]);
  const device = /\binterface:\s*(\S+)/.exec(result)?.[1];
  if (!device || !/^(en|utun)\d+$/.test(device)) throw new Error('draft_direct_route');
  return { address, device, gateway: /\bgateway:\s*(\S+)/.exec(result)?.[1] };
}

async function tunnelPid(): Promise<string> {
  const pid = await run('/usr/bin/pgrep', ['-x', 'MacPacketTunnel']);
  if (!/^\d+$/.test(pid)) throw new Error('draft_direct_tunnel');
  const executable = await run('/bin/ps', ['-ww', '-p', pid, '-o', 'comm=']);
  if (
    !executable.endsWith(
      '/Shadowrocket.app/Contents/PlugIns/MacPacketTunnel.appex/Contents/MacOS/MacPacketTunnel',
    )
  )
    throw new Error('draft_direct_tunnel');
  return pid;
}

// Only retain the tunnel's live TCP rows to this origin's resolved HTTPS endpoints.
async function connections(pid: string, addresses: string[], baseline = false) {
  const snapshot = await run('/usr/bin/nettop', [
    '-n',
    '-L1',
    '-x',
    '-m',
    'tcp',
    '-p',
    pid,
    '-J',
    'interface,state',
  ]);
  const rows = new Set<string>();
  for (const line of snapshot.split('\n')) {
    const [key, device, state] = line.split(',');
    if (
      !key?.startsWith('tcp') ||
      !device ||
      !/^en\d+$/.test(device) ||
      (!baseline && state !== 'Established')
    )
      continue;
    const peer = /<->\[?([\da-fA-F.:]+?)\]?[:.]443$/.exec(key)?.[1];
    if (peer && isIP(peer) && addresses.includes(canonical(peer))) rows.add(key);
  }
  return rows;
}

/**
 * Per-partition admission checks. DIRECT bypasses Chromium proxies but macOS
 * can still route via a packet tunnel. A fresh matching physical connection is
 * evidence for this origin at sampling time, not proof of every later packet.
 * The caller owns site navigation policy and the session's webRequest handler.
 */
export class DraftDirect {
  private generation = 0;
  private preparedNetwork = '';
  private disposed = false;
  private readonly pending = new Map<string, Promise<void>>();
  private readonly evidence = new Map<string, Evidence>();
  private readonly recent = new Map<string, Evidence>();
  private probing = Promise.resolve();

  constructor(
    private readonly session: Partition,
    private readonly probe: Probe,
  ) {
    if (probe === session || probe.isPersistent()) throw new Error('draft_direct_probe');
  }

  async prepare(origin: string): Promise<void> {
    if (this.disposed) throw new Error('draft_direct_closed');
    this.reset();
    const generation = this.generation;
    const url = target(origin);
    try {
      await this.session.setProxy({ mode: 'direct' });
      this.assertCurrent(generation);
      await this.session.closeAllConnections();
      this.assertCurrent(generation);
    } catch {
      throw new Error('draft_direct_setup');
    }
    const state = network();
    await this.verify(url, generation, state);
    this.assertCurrent(generation);
    if (state !== network()) throw new Error('draft_direct_changed');
    this.preparedNetwork = state;
  }

  active(): boolean {
    if (!this.preparedNetwork) return false;
    if (this.preparedNetwork === network()) return true;
    this.reset();
    void this.session.closeAllConnections().catch(() => undefined);
    return false;
  }

  async permits(raw: string): Promise<boolean> {
    if (!this.preparedNetwork) return false;
    try {
      const generation = this.generation;
      const url = target(raw);
      if (!this.active()) return false;
      let task = this.pending.get(url.origin);
      if (!task) {
        task = this.verify(url, generation, this.preparedNetwork).finally(() => {
          if (this.generation === generation) this.pending.delete(url.origin);
        });
        this.pending.set(url.origin, task);
      }
      await task;
      return generation === this.generation && this.active();
    } catch {
      return false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
    void this.session.closeAllConnections().catch(() => undefined);
    void this.probe.closeAllConnections().catch(() => undefined);
  }

  private reset(): void {
    this.preparedNetwork = '';
    this.generation++;
    this.evidence.clear();
    this.recent.clear();
    this.pending.clear();
  }

  private assertCurrent(generation: number): void {
    if (this.generation !== generation || this.disposed) throw new Error('draft_direct_closed');
  }

  private async verify(url: URL, generation: number, state: string): Promise<void> {
    const { origin, hostname } = url;
    if (!state || (await this.session.resolveProxy(origin)) !== 'DIRECT')
      throw new Error('draft_direct_proxy');
    const addresses = await publicAddresses(this.session, hostname);
    this.assertCurrent(generation);
    // Reuse a burst's OS checks only while Electron still resolves the same
    // public addresses, DIRECT policy and local interfaces. Route-only changes
    // without an interface change are rechecked on the next request after 1s.
    const signature = JSON.stringify([addresses, state]);
    const last = this.recent.get(origin);
    if (state !== network()) throw new Error('draft_direct_changed');
    if (last?.fingerprint === signature && last.expires > Date.now()) {
      if (!last.allowed) throw new Error('draft_direct_unconfirmed');
      return;
    }
    this.recent.delete(origin);
    let allowed = false;
    try {
      await this.verifyRoutes(url, addresses, state, generation);
      this.assertCurrent(generation);
      if (state !== network()) throw new Error('draft_direct_changed');
      allowed = true;
    } finally {
      if (generation === this.generation) {
        const expires = Math.min(Date.now() + 1000, this.evidence.get(origin)?.expires ?? Infinity);
        this.recent.set(origin, { fingerprint: signature, allowed, expires });
      }
    }
  }

  private async verifyRoutes(
    { origin, hostname }: URL,
    addresses: string[],
    state: string,
    generation: number,
  ): Promise<void> {
    const paths = await Promise.all(addresses.map(route));
    this.assertCurrent(generation);
    if (state !== network()) throw new Error('draft_direct_changed');
    if (paths.every((path) => path.device.startsWith('en'))) {
      this.evidence.delete(origin);
      return;
    }
    if (new Set(paths.map((p) => p.device)).size !== 1) throw new Error('draft_direct_route');

    const pid = await tunnelPid();
    this.assertCurrent(generation);
    const fingerprint = JSON.stringify([pid, paths, state]);
    const cached = this.evidence.get(origin);
    if (cached?.fingerprint === fingerprint && cached.expires > Date.now()) {
      if (!cached.allowed) throw new Error('draft_direct_unconfirmed');
      return;
    }
    // Serialize tunnel samples so two CDN names sharing an IP cannot
    // simultaneously claim the same new row. Never send account data.
    const sample = this.probing.then(async () => {
      this.assertCurrent(generation);
      // Warm login / upload sockets cannot prove a new path. Only recycle the
      // site's dedicated, empty memory partition; never disrupt the live tab.
      const probeOrigin = 'https://' + hostname;
      await this.probe.setProxy({ mode: 'direct' });
      this.assertCurrent(generation);
      await this.probe.closeAllConnections();
      this.assertCurrent(generation);
      if ((await this.probe.resolveProxy(probeOrigin)) !== 'DIRECT')
        throw new Error('draft_direct_proxy');
      const peers = (await publicAddresses(this.probe, hostname)).filter((ip) =>
        addresses.includes(ip),
      );
      if (!peers.length) throw new Error('draft_direct_address');
      const before = await connections(pid, peers, true);
      this.assertCurrent(generation);
      if (state !== network()) throw new Error('draft_direct_changed');
      this.probe.preconnect({ url: probeOrigin, numSockets: 1 });
      for (const ms of [180, 450, 900]) {
        await delay(ms);
        this.assertCurrent(generation);
        const after = await connections(pid, peers);
        if ([...after].some((key) => !before.has(key))) {
          // The operating partition must still be DIRECT and resolve the
          // same destinations when the queued probe completes.
          if ((await this.session.resolveProxy(origin)) !== 'DIRECT')
            throw new Error('draft_direct_proxy');
          const observed = await publicAddresses(this.session, hostname);
          const current = await Promise.all(observed.map(route));
          if (JSON.stringify([await tunnelPid(), current, network()]) !== fingerprint)
            throw new Error('draft_direct_changed');
          return;
        }
      }
      throw new Error('draft_direct_unconfirmed');
    });
    this.probing = sample.catch(() => undefined);
    let allowed = false;
    try {
      await sample;
      this.assertCurrent(generation);
      allowed = true;
    } finally {
      if (generation === this.generation)
        this.evidence.set(origin, {
          fingerprint,
          allowed,
          expires: Date.now() + (allowed ? 120_000 : 10_000),
        });
    }
  }
}
