import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildRelayLink,
  RelayEndpointSchema,
  type CreateRelayCodeResponse,
  type PatchRelayRequest,
  type RelayEndpoint,
  type RelayStatus,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import type { Db } from '../db/database.js';
import { ServiceError } from '../errors.js';
import { KeychainPublishSecretStore, type PublishSecretStore } from '../publishing/secrets.js';
import type { KeyPairPem } from './authority.js';
import { DeviceCertificateService, type Issuer } from './certificates.js';
import type { RelayKeyStore } from './key-store.js';
import type { RelayLimits } from './limits.js';
import { RelayListener } from './listener.js';
import { RelayRuntime } from './runtime.js';
import type { ShapingOptions } from './shaper.js';

export const DEFAULT_RELAY_PORT = 7421;
const RELAY_KEYCHAIN_SERVICE = 'com.qiu-creator.creatorhub.relay';
/** `app_settings` key. Not secret: the address and the CA's fingerprint. */
export const RELAY_SETTING_KEY = 'relay';
const RENEW_CHECK_MS = 12 * 60 * 60 * 1000;

const RelaySettingsSchema = z.object({
  enabled: z.boolean(),
  relay: RelayEndpointSchema.nullable(),
  ca_fingerprint: z.string().nullable(),
});
type RelaySettings = z.infer<typeof RelaySettingsSchema>;
const OFF: RelaySettings = { enabled: false, relay: null, ca_fingerprint: null };

export interface RelayOptions {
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
  }

  /** Once the app is ready. Never throws: a broken relay must not stop the service. */
  start(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<void> {
    this.handler = handler;
    this.renewal = setInterval(() => {
      void this.serial(() => this.renewServerCertificate());
    }, RENEW_CHECK_MS);
    this.renewal.unref();
    return this.serial(() => this.apply());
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
      // Nothing runs the tunnel or keeps the Mac awake yet (stage 4), so do not claim it.
      tunnel: listening ? 'disconnected' : null,
      check: null,
      relay_ip: null,
      sleep: 'off',
      alerts: this.runtime.alerts,
    };
  }

  /** Needs the tunnel client, which arrives with stage 4 of the plan. */
  check(): never {
    throw unavailable('the tunnel to the relay is not set up');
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
    if (settings.relay === null) {
      this.error = 'not_configured';
      return;
    }
    let keys: { ca: KeyPairPem; server: KeyPairPem };
    try {
      keys = await this.keys(settings.relay);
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
    } catch {
      this.error = 'listen_failed';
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
    await listener?.close();
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private settings(): RelaySettings {
    const row = this.db
      .prepare<[string], { value: string }>('SELECT value FROM app_settings WHERE key = ?')
      .get(RELAY_SETTING_KEY);
    if (row === undefined) return OFF;
    try {
      return RelaySettingsSchema.parse(JSON.parse(row.value));
    } catch {
      return OFF;
    }
  }

  private save(settings: RelaySettings): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(RELAY_SETTING_KEY, JSON.stringify(settings), new Date(this.now()).toISOString());
  }
}

function unavailable(message: string): ServiceError {
  return new ServiceError(409, 'relay_unavailable', message);
}
