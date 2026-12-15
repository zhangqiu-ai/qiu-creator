/**
 * Getting and renewing this phone's certificate for the relay (docs/mobile-relay-plan.md 4.1).
 * Both run over the plain-HTTP LAN, so nothing the Mac answers is trusted until it is proven:
 * by the code from the Mac's screen the first time, by the pinned CA afterwards.
 * Codes and links are secrets: no error here carries one.
 */
import type { CreatorHubRelayApi } from '@qiu-creator/api-client';
import {
  normalizeRelayCode,
  parseRelayLink,
  RelayCodeSchema,
  relayCodeIdInput,
  relayEnrollMessage,
  relayEnrollResponseMessage,
  relayRenewMessage,
  type RelayLink,
} from '@qiu-creator/contracts';
import type { RelayNative } from './relayNative.ts';

/**
 * None of these means the phone lost its pairing with the Mac.
 * `code_invalid`: wrong, used or expired. `enroll_again`: the current certificate is no longer
 * good. `relay_off`: remote access is off on the Mac. `mac_not_proven`: the answer did not come
 * from the Mac that showed the code.
 */
export type RelayEnrollmentProblem =
  'code_invalid' | 'enroll_again' | 'relay_off' | 'mac_not_proven' | 'not_enrolled';

export class RelayEnrollmentError extends Error {
  readonly problem: RelayEnrollmentProblem;

  constructor(problem: RelayEnrollmentProblem) {
    super(problem);
    this.name = 'RelayEnrollmentError';
    this.problem = problem;
  }
}

/** `expected` is what the QR code says about the Mac; null when only the code was typed. */
export interface RelayInvitation {
  code: string;
  expected: Pick<RelayLink, 'ca_fingerprint' | 'relay'> | null;
}

const NONCE_BYTES = 16;
/** By the error code of the Mac's answer. */
const PROBLEMS = new Map<unknown, RelayEnrollmentProblem>([
  ['invalid_relay_code', 'code_invalid'],
  ['relay_certificate_invalid', 'enroll_again'],
  ['relay_unavailable', 'relay_off'],
]);

/** A scanned link or a typed code; null when it is neither. */
export function readRelayInvitation(text: string): RelayInvitation | null {
  const link = parseRelayLink(text.trim());
  if (link !== null) {
    return {
      code: link.code,
      expected: { ca_fingerprint: link.ca_fingerprint, relay: link.relay },
    };
  }
  const code = RelayCodeSchema.safeParse(normalizeRelayCode(text));
  return code.success ? { code: code.data, expected: null } : null;
}

let last: Promise<unknown> = Promise.resolve();

/**
 * One at a time, because a failed attempt deletes every key that is not in use. The new key of a
 * failed attempt never stays behind.
 */
function attempt<T>(native: RelayNative, run: () => Promise<T>): Promise<T> {
  const result = last.then(async () => {
    try {
      return await run();
    } catch (err) {
      await native.discardUnused().catch(() => undefined);
      const problem = err instanceof Error && 'code' in err ? PROBLEMS.get(err.code) : undefined;
      throw problem === undefined ? err : new RelayEnrollmentError(problem);
    }
  });
  last = result.catch(() => undefined);
  return result;
}

/** Resolves to when the certificate expires. Nothing is stored once `signal` has aborted. */
export function enrollForRelay(
  api: Pick<CreatorHubRelayApi, 'ownCertificates' | 'enroll'>,
  native: RelayNative,
  { code, expected }: RelayInvitation,
  signal?: AbortSignal,
): Promise<string> {
  return attempt(native, async () => {
    const { device_id } = await api.ownCertificates();
    const { keyId, publicKey } = await native.createKey();
    const nonce = await native.randomBytes(NONCE_BYTES);
    const code_id = (await native.sha256Text(relayCodeIdInput(code))).slice(0, 16);
    const message = relayEnrollMessage({ device_id, code_id, nonce, public_key: publicKey });
    const issued = await api.enroll({
      code_id,
      nonce,
      public_key: publicKey,
      signature: await native.sign(keyId, message),
      mac: await native.hmac(code, message),
    });

    const proof = await native.hmac(
      code,
      relayEnrollResponseMessage({
        device_id,
        nonce,
        certificate_der: issued.certificate_der,
        ca_der: issued.ca_der,
        relay: issued.relay,
      }),
    );
    if (issued.mac !== proof) throw new RelayEnrollmentError('mac_not_proven');
    if (
      expected !== null &&
      ((await native.sha256(issued.ca_der)) !== expected.ca_fingerprint ||
        issued.relay.host !== expected.relay.host ||
        issued.relay.port !== expected.relay.port)
    ) {
      throw new RelayEnrollmentError('mac_not_proven');
    }
    if (signal?.aborted === true) throw new Error('cancelled');
    await native.install({
      keyId,
      certificateId: issued.certificate.id,
      renewAfter: issued.certificate.renew_after,
      host: issued.relay.host,
      port: issued.relay.port,
      certificateDer: issued.certificate_der,
      caDer: issued.ca_der,
    });
    return issued.certificate.expires_at;
  });
}

/** A new key and certificate, used first from now on; see `installRenewal` for the old one. */
export function renewRelayCertificate(
  api: Pick<CreatorHubRelayApi, 'ownCertificates' | 'renew'>,
  native: RelayNative,
): Promise<string> {
  return attempt(native, async () => {
    const current = await native.credential();
    if (current === null) throw new RelayEnrollmentError('not_enrolled');
    const { device_id } = await api.ownCertificates();
    const { keyId, publicKey } = await native.createKey();
    const nonce = await native.randomBytes(NONCE_BYTES);
    const message = relayRenewMessage({
      device_id,
      certificate_id: current.certificateId,
      nonce,
      public_key: publicKey,
    });
    const issued = await api.renew({
      certificate_id: current.certificateId,
      nonce,
      public_key: publicKey,
      signature: await native.sign(keyId, message),
      current_signature: await native.sign(current.keyId, message),
    });
    await native.installRenewal({
      keyId,
      certificateId: issued.certificate.id,
      renewAfter: issued.certificate.renew_after,
      certificateDer: issued.certificate_der,
    });
    return issued.certificate.expires_at;
  });
}

export function relayRenewalDue(renewAfter: string, now: Date = new Date()): boolean {
  return Date.parse(renewAfter) <= now.getTime();
}
