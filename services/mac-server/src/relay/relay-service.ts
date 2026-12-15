import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LookupFunction } from 'node:net';
import {
  buildRelayLink,
  RelayEndpointSchema,
  type CreateRelayCodeResponse,
  type ImportRelayTunnelRequest,
  type PatchRelayRequest,
  type RelayCheck,
  type RelayEndpoint,
  type RelayStatus,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import type { Db } from '../db/database.js';
import { ServiceError } from '../errors.js';
import { PmsetPowerMonitor, type PowerMonitor } from '../power/power-source.js';
import { defaultWakeLocks, type WakeLockProvider } from '../power/sleep-guard.js';
import { KeychainPublishSecretStore, type PublishSecretStore } from '../publishing/secrets.js';
import type { KeyPairPem } from './authority.js';
import { RelayAwake } from './awake.js';
import { DeviceCertificateService, type Issuer } from './certificates.js';
import type { RelayKeyStore } from './key-store.js';
import type { RelayLimits } from './limits.js';
import { RelayListener } from './listener.js';
import { RelayRuntime } from './runtime.js';
import type { SelfCheckIdentity } from './self-check.js';
import type { ShapingOptions } from './shaper.js';
import {
  checkTunnelImport,
  TunnelSecretsSchema,
  TunnelSettingsSchema,
  type TunnelSecrets,
  type TunnelSettings,
} from './tunnel-config.js';
import { RelayTunnelClient, resolveFrpcBinary, type TunnelTiming } from './tunnel.js';

export const DEFAULT_RELAY_PORT = 7421;
const RELAY_KEYCHAIN_SERVICE = 'com.qiu-creator.creatorhub.relay';
/** `app_settings` key. Not secret: the address and the CA's fingerprint. */
export const RELAY_SETTING_KEY = 'relay';
/** `app_settings` key: the relay's address for the tunnel client. Its secrets are in the Keychain. */
const TUNNEL_SETTING_KEY = 'relay_tunnel';
const TUNNEL_SECRET_KEY = 'tunnel';
const RENEW_CHECK_MS = 12 * 60 * 60 * 1000;
const SELF_CHECK_MS = 5 * 60 * 1000;
/** How long `check()` gives a lost tunnel to come back before it looks. */
const RECONNECT_WAIT_MS = 10_000;
const POWER_POLL_MS = 30_000;

const RelaySettingsSchema = z.object({
  enabled: z.boolean(),
  relay: RelayEndpointSchema.nullable(),
  ca_fingerprint: z.string().nullable(),
});
type RelaySettings = z.infer<typeof RelaySettingsSchema>;
const OFF: RelaySettings = { enabled: false, relay: null, ca_fingerprint: null };

export interface RelayTunnelOptions {
  /** Holds frpc's files while it runs; outside the data folder. */
  runDir: string;
  /** Default: `bin/frpc` beside the server. */
  binary?: string;
  timing?: Partial<TunnelTiming>;
  /** Name lookup of the self-check (tests). */
  lookup?: LookupFunction;
  power?: PowerMonitor;
  wakeLocks?: WakeLockProvider;
  log?: (message: string) => void;
}

export interface RelayOptions {
  /**
   * The tunnel to the relay, its check and keeping the Mac awake. Without
   * it only the listener runs and something else has to connect to it (tests).
   */
  tunnel?: RelayTunnelOptions | null;
  /** CA and server keys; defaults to the macOS Keychain (refused under the test runner). */
  secrets?: PublishSecretStore;
  /** `CREATORHUB_RELAY=off`: never listen, whatever the setting says. */
  disabled?: boolean;
  /** Port on 127.0.0.1 for the tunnel client (default 7421, `CREATORHUB_RELAY_PORT`). */
  port?: number;
  now?: () => number;
  limits?: Partial<RelayLimits>;
  shaping?: Partial<ShapingOptions>;
}

/** `CREATORHUB_RELAY` and `CREATORHUB_RELAY_PORT`. */
export function relayOptionsFromEnv(env: NodeJS.ProcessEnv): { disabled: boolean; port: number } {
  const raw = env['CREATORHUB_RELAY_PORT'];
  const port = raw === undefined || raw === '' ? DEFAULT_RELAY_PORT : Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`CREATORHUB_RELAY_PORT must be an integer 0-65535, got ${JSON.stringify(raw)}`);
  }
  return { disabled: env['CREATORHUB_RELAY']?.trim().toLowerCase() === 'off', port };
}

/**
 * Remote access through the user's relay (docs/mobile-relay-plan.md): the
 * setting, the keys and the listener. Off until the owner turns it on.
 */
export class RelayService {
  readonly certificates: DeviceCertificateService;
  readonly runtime: RelayRuntime;
  private readonly secrets: PublishSecretStore;
  private readonly now: () => number;
  private readonly disabled: boolean;
  private readonly port: number;
  private listener: RelayListener | null = null;
  private localPort: number | null = null;
  private error: RelayStatus['error'] = null;
  private handler: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;
  private renewal: NodeJS.Timeout | undefined;
  private readonly tunnel: RelayTunnelClient | null = null;
  private readonly awake: RelayAwake | null = null;
  private readonly lookup: LookupFunction | undefined;
  private identity: SelfCheckIdentity | null = null;
  private lastCheck: RelayCheck | null = null;
  private checking: Promise<void> | null = null;
  private checkTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  /** Setting changes, resets and renewals run one at a time. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly db: Db,
    options: RelayOptions,
  ) {
    const env = relayOptionsFromEnv(process.env);
    this.now = options.now ?? Date.now;
    this.disabled = options.disabled ?? env.disabled;
    this.port = options.port ?? env.port;
    this.secrets = options.secrets ?? new KeychainPublishSecretStore(RELAY_KEYCHAIN_SERVICE);
    this.certificates = new DeviceCertificateService(
      db,
      this.now,
      (id) => this.listener?.isConnected(id) ?? false,
    );
    this.runtime = new RelayRuntime(this.certificates, this.now, options.limits, options.shaping);
    this.certificates.onWithdrawn((ids) => this.listener?.disconnect(ids));
    const { tunnel } = options;
    if (tunnel === undefined || tunnel === null) return;
    this.lookup = tunnel.lookup;
    this.tunnel = new RelayTunnelClient(
      tunnel.binary ?? resolveFrpcBinary(),
      tunnel.runDir,
      {
        connected: () => void this.runCheck(),
        networkChanged: () => void this.runCheck(),
        ...(tunnel.log === undefined ? {} : { log: tunnel.log }),
      },
      tunnel.timing,
    );
    this.awake = new RelayAwake(
      tunnel.wakeLocks ?? defaultWakeLocks(),
      tunnel.power ?? new PmsetPowerMonitor(undefined, POWER_POLL_MS),
    );
  }

  /** Once the app is ready. Never throws: a broken relay must not stop the service. */
  start(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<void> {
    this.handler = handler;
    this.renewal = setInterval(() => {
      void this.serial(() => this.renewServerCertificate());
    }, RENEW_CHECK_MS);
    this.renewal.unref();
    return this.serial(async () => {
      // Also while remote access is off: a service that died may have left one running.
      await this.tunnel?.removeLeftovers();
      await this.apply();
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.renewal);
    // Cut connections now, not after a key is read or a certificate issued.
    const closing = this.closeListener();
    await this.chain;
    await closing;
    await this.closeListener();
  }

  status(): RelayStatus {
    const settings = this.settings();
    const listening = this.listener !== null;
    return {
      enabled: settings.enabled,
      state: this.disabled
        ? 'disabled'
        : listening
          ? 'listening'
          : settings.enabled && this.error !== null
            ? 'error'
            : 'off',
      error: !this.disabled && settings.enabled && !listening ? this.error : null,
      relay: settings.relay,
      local_port: this.localPort,
      ca_fingerprint: settings.ca_fingerprint,
      connections: this.listener?.connections ?? 0,
      tunnel: listening ? (this.tunnel?.state ?? 'disconnected') : null,
      check: this.lastCheck,
      relay_ip: this.tunnelSettings()?.server_ip ?? null,
      sleep: this.awake?.state ?? 'off',
      alerts: this.runtime.alerts,
    };
  }

  /** Check now. A lost tunnel is started again first and gets a moment to connect. */
  async check(): Promise<RelayStatus> {
    const { tunnel, listener } = this;
    if (tunnel === null || listener === null) {
      throw unavailable('the tunnel to the relay is not set up');
    }
    if (tunnel.state === 'disconnected') tunnel.reconnect();
    const until = Date.now() + RECONNECT_WAIT_MS;
    while (tunnel.state !== 'connected' && this.listener === listener && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // One that started before this request may have seen the tunnel down.
    await this.checking;
    await this.runCheck(true);
    return this.status();
  }

  /**
   * Store how this Mac reaches the relay: secrets in the Keychain, the rest in
   * the settings. Does not turn remote access on.
   */
  async importTunnel(input: ImportRelayTunnelRequest): Promise<RelayStatus> {
    const { server, secrets } = checkTunnelImport(input, this.now());
    const relay = RelayEndpointSchema.parse(input.relay);
    await this.serial(async () => {
      const text = JSON.stringify(secrets);
      try {
        await this.secrets.set(TUNNEL_SECRET_KEY, text);
      } catch {
        throw unavailable('the tunnel secrets could not be stored in the Keychain');
      }
      if ((await this.secrets.get(TUNNEL_SECRET_KEY)) !== text) {
        throw unavailable('the tunnel secrets could not be stored in the Keychain');
      }
      const before = this.settings();
      if (JSON.stringify(before.relay) !== JSON.stringify(relay)) this.certificates.dropCode();
      this.save({ ...before, relay });
      this.write(TUNNEL_SETTING_KEY, server);
      await this.closeListener();
      await this.apply();
    });
    return this.status();
  }

  async update(patch: PatchRelayRequest): Promise<RelayStatus> {
    const before = this.settings();
    const relay = patch.relay === undefined ? before.relay : RelayEndpointSchema.parse(patch.relay);
    const enabled = patch.enabled ?? before.enabled;
    if (enabled && relay === null) throw unavailable('set the relay address first');
    this.save({ ...before, enabled, relay });
    const moved = JSON.stringify(relay) !== JSON.stringify(before.relay);
    if (moved) this.certificates.dropCode();
    // Off means off at once, even while an earlier change is still being applied.
    if (!enabled) await this.closeListener();
    await this.serial(async () => {
      if (moved) await this.closeListener();
      await this.apply();
    });
    return this.status();
  }

  /** A new CA. Every certificate ends and every device enrolls again. */
  async resetAuthority(): Promise<RelayStatus> {
    this.certificates.revokeAll();
    await this.closeListener();
    const stored = await this.serial(async () => {
      let ok = true;
      try {
        const keys = await this.keyStore();
        await this.rememberAuthority(await keys.createAuthority());
      } catch {
        ok = false;
      }
      // Enrolled with the old CA while this was waiting its turn.
      this.certificates.revokeAll();
      await this.apply();
      return ok;
    });
    if (!stored) throw unavailable('the relay keys could not be stored in the Keychain');
    return this.status();
  }

  async createCode(): Promise<CreateRelayCodeResponse> {
    const { relay } = await this.issuer();
    const { ca_fingerprint } = this.settings();
    if (ca_fingerprint === null) throw unavailable('the relay keys are not readable');
    const { code, expires_at } = this.certificates.createCode();
    return {
      code,
      expires_at,
      ca_fingerprint,
      relay,
      link: buildRelayLink({ code, ca_fingerprint, relay }),
    };
  }

  /** What enrollment and renewal sign with. 409 while the relay is off or its keys are missing. */
  async issuer(): Promise<Issuer> {
    const { enabled, relay } = this.settings();
    if (!enabled || relay === null || this.disabled) throw unavailable('remote access is off');
    const { derOf, issueDeviceCertificate } = await import('./authority.js');
    let ca: KeyPairPem;
    try {
      // In turn with the other key changes, so two callers cannot both create the CA.
      ca = await this.serial(() => this.authority());
    } catch {
      throw unavailable('the relay keys are not readable');
    }
    return {
      ca,
      caDer: derOf(ca.cert),
      relay,
      issue: (publicKey, deviceId) => issueDeviceCertificate(ca, publicKey, deviceId, this.now()),
    };
  }

  private async apply(): Promise<void> {
    const settings = this.settings();
    if (this.stopped || this.disabled || !settings.enabled) {
      await this.closeListener();
      this.error = null;
      return;
    }
    if (this.listener !== null || this.handler === null) return;
    const server = this.tunnelSettings();
    if (settings.relay === null || (this.tunnel !== null && server === null)) {
      this.error = 'not_configured';
      return;
    }
    let keys: { ca: KeyPairPem; server: KeyPairPem };
    let secrets: TunnelSecrets | null;
    try {
      keys = await this.keys(settings.relay);
      secrets = this.tunnel === null ? null : await this.tunnelSecrets();
    } catch {
      this.error = 'keys_unavailable';
      return;
    }
    const listener = new RelayListener(this.runtime, keys, this.handler);
    try {
      const port = await listener.listen(this.port);
      // Turned off while the keys were being read.
      if (this.isStopped() || !this.settings().enabled) {
        await listener.close();
        return;
      }
      this.localPort = port;
      this.listener = listener;
      this.error = null;
      if (server === null || secrets === null) return;
      await this.useIdentity(listener, keys.ca);
      // Turned off meanwhile: that already closed this listener.
      if (this.listener !== listener) return;
      this.tunnel?.start({ server, secrets, localPort: port, remotePort: settings.relay.port });
      this.awake?.start();
      this.checkTimer = setInterval(() => void this.runCheck(), SELF_CHECK_MS);
      this.checkTimer.unref();
    } catch {
      this.error = 'listen_failed';
    }
  }

  private async useIdentity(listener: RelayListener, ca: KeyPairPem): Promise<void> {
    const { selfCheckIdentity } = await import('./self-check.js');
    const identity = await selfCheckIdentity(ca, this.now());
    listener.selfCheck = identity.fingerprint;
    this.identity = identity;
  }

  /** One at a time. Skipped during a large transfer, whose queue would look like a slow relay. */
  private runCheck(always = false): Promise<void> {
    this.checking ??= this.checkOnce(always)
      // A check that cannot run must not stop the service; the last result stays.
      .catch(() => undefined)
      .finally(() => {
        this.checking = null;
      });
    return this.checking;
  }

  private async checkOnce(always: boolean): Promise<void> {
    const { listener, identity } = this;
    const { relay } = this.settings();
    if (listener === null || identity === null || relay === null) return;
    const connected = this.tunnel?.state === 'connected';
    if (connected && !always && this.runtime.shaper.mediaActive) return;
    const { checkRelay } = await import('./self-check.js');
    const result = connected
      ? await checkRelay(relay, identity, this.lookup)
      : ({ latency_ms: null, result: 'failed' } as const);
    if (this.listener !== listener) return;
    this.lastCheck = { checked_at: new Date(this.now()).toISOString(), ...result };
  }

  private async tunnelSecrets(): Promise<TunnelSecrets> {
    const raw = await this.secrets.get(TUNNEL_SECRET_KEY);
    try {
      return TunnelSecretsSchema.parse(JSON.parse(raw ?? ''));
    } catch {
      // Never put the stored text in an error: it holds a private key.
      throw new Error('the tunnel secrets are not readable');
    }
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  private async renewServerCertificate(): Promise<void> {
    const { relay } = this.settings();
    if (this.listener === null || relay === null) return;
    try {
      const keys = await this.keys(relay);
      this.listener.useKeys(keys);
      if (this.tunnel !== null) await this.useIdentity(this.listener, keys.ca);
    } catch {
      // The Keychain is locked: the current certificate is still good; try again later.
    }
  }

  private async keys(relay: RelayEndpoint): Promise<{ ca: KeyPairPem; server: KeyPairPem }> {
    const ca = await this.authority();
    const server = await (await this.keyStore()).server(ca, relay.host);
    return { ca, server };
  }

  /** The Keychain decides which CA is current; a restored database may remember an older one. */
  private async authority(): Promise<KeyPairPem> {
    const keys = await this.keyStore();
    const ca = await keys.authority(this.settings().ca_fingerprint);
    await this.rememberAuthority(ca);
    return ca;
  }

  private async rememberAuthority(ca: KeyPairPem): Promise<void> {
    const { fingerprintOf } = await import('./authority.js');
    const ca_fingerprint = fingerprintOf(ca.cert);
    const settings = this.settings();
    if (settings.ca_fingerprint !== ca_fingerprint) this.save({ ...settings, ca_fingerprint });
  }

  /** Loaded on first use: the X.509 library is not needed while the relay is off. */
  private async keyStore(): Promise<RelayKeyStore> {
    const { RelayKeyStore: Store } = await import('./key-store.js');
    return new Store(this.secrets, this.now);
  }

  private async closeListener(): Promise<void> {
    const listener = this.listener;
    this.listener = null;
    this.localPort = null;
    this.identity = null;
    this.lastCheck = null;
    clearInterval(this.checkTimer);
    this.awake?.stop();
    await Promise.all([listener?.close(), this.tunnel?.stop()]);
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private settings(): RelaySettings {
    return this.read(RELAY_SETTING_KEY, RelaySettingsSchema) ?? OFF;
  }

  private tunnelSettings(): TunnelSettings | null {
    return this.read(TUNNEL_SETTING_KEY, TunnelSettingsSchema);
  }

  private read<T>(key: string, schema: z.ZodType<T>): T | null {
    const row = this.db
      .prepare<[string], { value: string }>('SELECT value FROM app_settings WHERE key = ?')
      .get(key);
    if (row === undefined) return null;
    try {
      return schema.parse(JSON.parse(row.value));
    } catch {
      return null;
    }
  }

  private save(settings: RelaySettings): void {
    this.write(RELAY_SETTING_KEY, settings);
  }

  private write(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), new Date(this.now()).toISOString());
  }
}

function unavailable(message: string): ServiceError {
  return new ServiceError(409, 'relay_unavailable', message);
}
