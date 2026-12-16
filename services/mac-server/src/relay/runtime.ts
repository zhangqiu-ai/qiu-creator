import type { RelayAlert } from '@qiu-creator/contracts';
import type { DeviceCertificateService, UsableCertificate } from './certificates.js';
import {
  DEFAULT_RELAY_LIMITS,
  FailureGuard,
  SlotPool,
  WindowCounter,
  type RelayLimits,
} from './limits.js';
import { BandwidthShaper, type ShapingOptions } from './shaper.js';

const MAX_ALERTS = 20;

/** Counters shared by the relay listener and its request gate. Turning the relay off keeps them. */
export class RelayRuntime {
  readonly limits: RelayLimits;
  readonly shaper: BandwidthShaper;
  readonly requests: WindowCounter;
  readonly mediaRequests: WindowCounter;
  readonly eventStreams: SlotPool;
  readonly mediaStreams: SlotPool;
  /** By certificate id: wrong tokens. */
  readonly tokenGuard: FailureGuard;
  /** By network address: connections that never showed a usable certificate. */
  readonly tlsGuard: FailureGuard;
  readonly connectionRate: WindowCounter;
  /** A phone's request passed the checks of its certificate and its token. */
  onPhoneUsed: () => void = () => undefined;
  private readonly alerts_: RelayAlert[] = [];

  constructor(
    readonly certificates: DeviceCertificateService,
    private readonly now: () => number,
    limits: Partial<RelayLimits> = {},
    shaping: Partial<ShapingOptions> = {},
  ) {
    this.limits = { ...DEFAULT_RELAY_LIMITS, ...limits };
    this.shaper = new BandwidthShaper(shaping);
    this.requests = new WindowCounter(60_000, now);
    this.mediaRequests = new WindowCounter(60_000, now);
    this.connectionRate = new WindowCounter(60_000, now);
    this.eventStreams = new SlotPool(this.limits.eventStreamsPerDevice);
    this.mediaStreams = new SlotPool(this.limits.mediaStreamsPerDevice);
    this.tokenGuard = new FailureGuard(
      this.limits.tokenFailures,
      this.limits.tokenFailureWindowMs,
      this.limits.tokenLockMs,
      now,
    );
    this.tlsGuard = new FailureGuard(
      this.limits.tlsFailures,
      this.limits.tlsFailureWindowMs,
      this.limits.tlsBanMs,
      now,
    );
  }

  /** Newest first. */
  get alerts(): RelayAlert[] {
    return [...this.alerts_];
  }

  tokenFailed(certificate: UsableCertificate): void {
    if (this.tokenGuard.fail(certificate.id)) this.alert('device_locked', certificate.deviceId);
  }

  tlsFailed(addressKey: string): void {
    if (this.tlsGuard.fail(addressKey)) this.alert('tls_failures', null);
  }

  private alert(kind: RelayAlert['kind'], deviceId: string | null): void {
    this.alerts_.unshift({ kind, at: new Date(this.now()).toISOString(), device_id: deviceId });
    this.alerts_.length = Math.min(this.alerts_.length, MAX_ALERTS);
  }
}
