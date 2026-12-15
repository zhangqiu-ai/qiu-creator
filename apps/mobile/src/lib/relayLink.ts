/**
 * This phone's side of connecting away from home: its certificate, what the network looks like,
 * and what to say about it. Without the native module or a certificate it does nothing.
 */
import type { CreatorHubRelayApi } from '@qiu-creator/api-client';
import type { EndpointRouter, RelayRoute } from './endpointRouter.ts';
import {
  enrollForRelay,
  RelayEnrollmentError,
  relayRenewalDue,
  renewRelayCertificate,
  type RelayInvitation,
} from './relayEnrollment.ts';
import type { RelayGateway } from './relayGateway.ts';
import type { RelayNative, RelayNetwork } from './relayNative.ts';
import {
  isFakeAddress,
  NoticeGate,
  relayNoticeOf,
  tailscaleUp,
  type RelayNotice,
} from './relayNotice.ts';
import type { StoredRelay } from './storage.ts';

const RENEW_RETRY_MS = 60 * 60 * 1000;
const NO_NETWORK: RelayNetwork = {
  vpnAddresses: [],
  networkId: null,
  handshakes: [],
  relayAddress: null,
};
const NOTHING_STORED: StoredRelay = { expiresAt: null, relayAddress: null, slowNotice: null };

/** `finding` the Mac on this network, `proving` this phone to it, `finishing` by opening the gateway. */
export type EnrollmentStep = 'finding' | 'proving' | 'finishing';
export type EnrollmentOutcome =
  | 'ok'
  | 'cancelled'
  | 'code_invalid'
  | 'away'
  | 'unpaired'
  | 'relay_off'
  | 'mac_not_proven'
  | 'mac_too_old'
  | 'failed';

export interface RelayLinkSnapshot {
  /** The native module is there, so this phone can enroll. */
  supported: boolean;
  enrolled: boolean;
  host: string | null;
  port: string | null;
  expiresAt: string | null;
  /** For the IP rule; null until a connection showed the real address. */
  relayAddress: string | null;
  network: RelayNetwork;
  notice: RelayNotice | null;
}

type RelayApi = Pick<CreatorHubRelayApi, 'ownCertificates' | 'enroll' | 'renew'>;

export interface RelayLinkOptions {
  native: RelayNative | null;
  gateway: RelayGateway;
  /** A client for the plain LAN address, with this phone's token. */
  api: (lanUrl: string, token: string) => RelayApi;
  storage: {
    load: () => Promise<StoredRelay>;
    save: (relay: StoredRelay | null) => Promise<void>;
  };
  now?: () => Date;
}

export function relayRoute(native: RelayNative | null, gateway: RelayGateway): RelayRoute {
  return {
    ensure: () => gateway.ensure(),
    tailscaleUp: async () => native !== null && tailscaleUp(await native.network()),
  };
}

function outcomeOf(err: unknown): EnrollmentOutcome {
  if (err instanceof RelayEnrollmentError) {
    if (err.problem === 'code_invalid' || err.problem === 'relay_off') return err.problem;
    if (err.problem === 'mac_not_proven') return err.problem;
    return 'failed';
  }
  const status = err instanceof Error && 'status' in err ? err.status : undefined;
  // A token that is not a paired phone's is refused too; pairing is the answer to both.
  if (status === 401 || status === 403) return 'unpaired';
  if (status === 404) return 'mac_too_old';
  return 'failed';
}

export class RelayLink {
  private readonly options: RelayLinkOptions;
  private readonly listeners = new Set<() => void>();
  private router: EndpointRouter | null = null;
  private online = false;
  private stored = NOTHING_STORED;
  private gate = new NoticeGate(null);
  private renewalTriedAt = Number.NEGATIVE_INFINITY;
  private value: RelayLinkSnapshot;

  constructor(options: RelayLinkOptions) {
    this.options = options;
    this.value = {
      supported: options.native !== null,
      enrolled: false,
      host: null,
      port: null,
      expiresAt: null,
      relayAddress: null,
      network: NO_NETWORK,
      notice: null,
    };
  }

  snapshot = (): RelayLinkSnapshot => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(next: Partial<RelayLinkSnapshot>): void {
    this.value = { ...this.value, ...next };
    for (const listener of this.listeners) listener();
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /** Reads the certificate and tells the router. False when the keychain could not be read yet. */
  async attach(router: EndpointRouter): Promise<boolean> {
    this.router = router;
    const { native, storage } = this.options;
    if (native === null) return true;
    try {
      const credential = await native.credential();
      if (credential === null) {
        if (this.value.enrolled) router.setRelayEnrolled(false);
        this.set({ enrolled: false, host: null, port: null, expiresAt: null, notice: null });
        return true;
      }
      this.stored = await storage.load();
      this.gate = new NoticeGate(this.stored.slowNotice);
      router.setRelayEnrolled(true);
      this.set({
        enrolled: true,
        host: credential.host,
        port: credential.port,
        expiresAt: this.stored.expiresAt,
        relayAddress: this.stored.relayAddress,
      });
      return true;
    } catch {
      return false;
    }
  }

  private async remember(next: Partial<StoredRelay>): Promise<void> {
    this.stored = { ...this.stored, ...next };
    await this.options.storage.save(this.stored).catch(() => undefined);
  }

  /** Looks at the network again and decides what to say. */
  async refresh(online = this.online): Promise<void> {
    this.online = online;
    const { native } = this.options;
    if (native === null || this.router === null || !this.value.enrolled) return;
    const network = await native.network().catch(() => this.value.network);
    const found = relayNoticeOf(this.router.getState(), online, network);
    const today = this.now().toDateString();
    const notice = this.gate.pass(found, network.networkId, today);
    const seen = network.relayAddress;
    const real = seen !== null && !isFakeAddress(seen) ? seen : this.stored.relayAddress;
    if (this.gate.key !== this.stored.slowNotice || real !== this.stored.relayAddress) {
      await this.remember({ slowNotice: this.gate.key, relayAddress: real });
    }
    this.set({ network, notice, relayAddress: real });
  }

  measure = async (): Promise<void> => {
    await this.options.native?.measure().catch(() => undefined);
    await this.refresh();
  };

  dismissNotice = (): void => {
    this.gate.dismiss();
    this.set({ notice: null });
  };

  async enroll(
    invitation: RelayInvitation,
    token: string,
    signal: AbortSignal,
    onStep: (step: EnrollmentStep) => void,
  ): Promise<EnrollmentOutcome> {
    const { native, gateway, api } = this.options;
    const { router } = this;
    if (native === null || router === null) return 'failed';
    if (token.trim() === '') return 'unpaired';
    try {
      onStep('finding');
      const lanUrl = await router.findLan();
      if (signal.aborted) return 'cancelled';
      if (lanUrl === null) return 'away';
      onStep('proving');
      const expiresAt = await enrollForRelay(api(lanUrl, token), native, invitation, signal);
      onStep('finishing');
      await this.remember({ expiresAt, relayAddress: null });
      await gateway.ensure();
      await this.attach(router);
      return 'ok';
    } catch (err) {
      return signal.aborted ? 'cancelled' : outcomeOf(err);
    }
  }

  /** Only at home, where the Mac accepts it; a failure is tried again an hour later. */
  async renewIfDue(lanUrl: string, token: string): Promise<void> {
    const { native, gateway, api } = this.options;
    const now = this.now();
    if (native === null || !this.value.enrolled) return;
    if (now.getTime() - this.renewalTriedAt < RENEW_RETRY_MS) return;
    this.renewalTriedAt = now.getTime();
    try {
      const credential = await native.credential();
      if (credential === null || !relayRenewalDue(credential.renewAfter, now)) return;
      const expiresAt = await renewRelayCertificate(api(lanUrl, token), native);
      await this.remember({ expiresAt });
      await gateway.ensure();
      this.set({ expiresAt });
    } catch {
      // The certificate in use still works; what is wrong with it shows when it doesn't.
    }
  }

  /** The certificate belongs to the pairing, so it goes when the pairing does. */
  async forget(): Promise<void> {
    const { native, gateway, storage } = this.options;
    if (native === null || this.router === null || !this.value.enrolled) return;
    await native.remove().catch(() => undefined);
    await storage.save(null).catch(() => undefined);
    this.stored = NOTHING_STORED;
    await gateway.ensure();
    await this.attach(this.router);
  }
}
