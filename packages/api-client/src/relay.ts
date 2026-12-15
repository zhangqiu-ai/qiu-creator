import {
  CreateRelayCodeResponseSchema,
  DeviceCertificateSchema,
  EnrollDeviceCertificateResponseSchema,
  ListDeviceCertificatesResponseSchema,
  ListOwnCertificatesResponseSchema,
  RelayStatusSchema,
  RenewDeviceCertificateResponseSchema,
  type CreateRelayCodeResponse,
  type DeviceCertificate,
  type EnrollDeviceCertificateRequest,
  type EnrollDeviceCertificateResponse,
  type ListDeviceCertificatesResponse,
  type ListOwnCertificatesResponse,
  type PatchRelayRequest,
  type RelayStatus,
  type RenewDeviceCertificateRequest,
  type RenewDeviceCertificateResponse,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';

/** None of these calls works through the relay itself; the phone must be on the LAN. */
export interface CreatorHubRelayApi {
  /** This device's id and certificates (device token). */
  ownCertificates(): Promise<ListOwnCertificatesResponse>;
  /** Get the first certificate with a one-time code shown on the Mac (device token). */
  enroll(input: EnrollDeviceCertificateRequest): Promise<EnrollDeviceCertificateResponse>;
  /** Replace a certificate that is still valid; no code needed (device token). */
  renew(input: RenewDeviceCertificateRequest): Promise<RenewDeviceCertificateResponse>;

  /** Relay settings and listener state (owner token). */
  status(): Promise<RelayStatus>;
  /** Turn the relay listener on or off, or change its address (owner token). */
  update(input: PatchRelayRequest): Promise<RelayStatus>;
  /** One-time code and QR link for enrolling a paired device (owner token). */
  createCode(): Promise<CreateRelayCodeResponse>;
  /** Certificates of every device (owner token). */
  listCertificates(): Promise<ListDeviceCertificatesResponse>;
  /** Revoke one certificate and cut its connections; the device stays paired (owner token). */
  revokeCertificate(id: string): Promise<DeviceCertificate>;
  /** New CA: every device must enroll again (owner token). */
  resetAuthority(): Promise<RelayStatus>;
}

export function createRelayApi(ctx: Ctx): CreatorHubRelayApi {
  const own = '/api/v1/devices/self/certificates';
  return {
    ownCertificates: () => call(ctx, ListOwnCertificatesResponseSchema, 'GET', own),
    enroll: (input) => call(ctx, EnrollDeviceCertificateResponseSchema, 'POST', own, input),
    renew: (input) =>
      call(ctx, RenewDeviceCertificateResponseSchema, 'POST', `${own}/renew`, input),
    status: () => call(ctx, RelayStatusSchema, 'GET', '/api/v1/relay'),
    update: (input) => call(ctx, RelayStatusSchema, 'PATCH', '/api/v1/relay', input),
    createCode: () =>
      call(ctx, CreateRelayCodeResponseSchema, 'POST', '/api/v1/devices/certificate-codes'),
    listCertificates: () =>
      call(ctx, ListDeviceCertificatesResponseSchema, 'GET', '/api/v1/devices/certificates'),
    revokeCertificate: (id) =>
      call(
        ctx,
        DeviceCertificateSchema,
        'DELETE',
        `/api/v1/devices/certificates/${encodeURIComponent(id)}`,
      ),
    resetAuthority: () =>
      call(ctx, RelayStatusSchema, 'POST', '/api/v1/relay/authority/reset', { confirm: true }),
  };
}
