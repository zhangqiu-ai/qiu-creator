/**
 * Getting and renewing this phone's certificate for the relay (docs/mobile-relay-plan.md 4.1).
 * Both run over the plain-HTTP LAN, so nothing the Mac answers is trusted until it is proven:
 * by the code from the Mac's screen the first time, by the pinned CA afterwards.
 */
import type { CreatorHubRelayApi } from '@qiu-creator/api-client';
import {
  relayCodeIdInput,
  relayEnrollMessage,
  relayEnrollResponseMessage,
  relayRenewMessage,
  type RelayLink,
} from '@qiu-creator/contracts';
import type { RelayNative } from './relayNative.ts';

export type RelayEnrollmentProblem = 'mac_not_proven' | 'not_enrolled';

export class RelayEnrollmentError extends Error {
  readonly problem: RelayEnrollmentProblem;

  constructor(problem: RelayEnrollmentProblem) {
    super(problem);
    this.name = 'RelayEnrollmentError';
    this.problem = problem;
  }
}

const NONCE_BYTES = 16;

/** First certificate, with the link from the Mac's QR code. */
export async function enrollForRelay(
  api: Pick<CreatorHubRelayApi, 'ownCertificates' | 'enroll'>,
  native: RelayNative,
  link: RelayLink,
): Promise<void> {
  const { device_id } = await api.ownCertificates();
  const { keyId, publicKey } = await native.createKey();
  const nonce = await native.randomBytes(NONCE_BYTES);
  const code_id = (await native.sha256Text(relayCodeIdInput(link.code))).slice(0, 16);
  const message = relayEnrollMessage({ device_id, code_id, nonce, public_key: publicKey });
  const issued = await api.enroll({
    code_id,
    nonce,
    public_key: publicKey,
    signature: await native.sign(keyId, message),
    mac: await native.hmac(link.code, message),
  });

  const expected = await native.hmac(
    link.code,
    relayEnrollResponseMessage({
      device_id,
      nonce,
      certificate_der: issued.certificate_der,
      ca_der: issued.ca_der,
      relay: issued.relay,
    }),
  );
  if (
    issued.mac !== expected ||
    (await native.sha256(issued.ca_der)) !== link.ca_fingerprint ||
    issued.relay.host !== link.relay.host ||
    issued.relay.port !== link.relay.port
  ) {
    throw new RelayEnrollmentError('mac_not_proven');
  }
  await native.install({
    keyId,
    certificateId: issued.certificate.id,
    renewAfter: issued.certificate.renew_after,
    host: issued.relay.host,
    port: issued.relay.port,
    certificateDer: issued.certificate_der,
    caDer: issued.ca_der,
  });
}

/**
 * A new key and certificate in place of the current one. The native side refuses a certificate
 * the pinned CA did not sign or that is for another key, and keeps the current one then.
 */
export async function renewRelayCertificate(
  api: Pick<CreatorHubRelayApi, 'ownCertificates' | 'renew'>,
  native: RelayNative,
): Promise<void> {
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
  await native.install({
    keyId,
    certificateId: issued.certificate.id,
    renewAfter: issued.certificate.renew_after,
    host: current.host,
    port: Number(current.port),
    certificateDer: issued.certificate_der,
    caDer: current.caDer,
  });
}

export function relayRenewalDue(renewAfter: string, now: Date = new Date()): boolean {
  return Date.parse(renewAfter) <= now.getTime();
}
