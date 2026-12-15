import { z } from 'zod';
import { IdSchema, TimestampSchema } from './entities.js';

/**
 * Reaching the Mac through the user's public relay (docs/mobile-relay-plan.md).
 *
 * Everything that issues or renews a device certificate is served on the LAN
 * listener only; none of these routes is reachable through the relay.
 *
 * Binary values are standard base64 with padding. Public keys are P-256 in
 * uncompressed X9.63 form (65 bytes, what `SecKeyCopyExternalRepresentation`
 * returns). Signatures are ECDSA-SHA256 in DER form
 * (`ecdsaSignatureMessageX962SHA256`). MACs are HMAC-SHA256.
 */
const Base64Schema = z
  .string()
  .regex(/^(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);
const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** 65 bytes in base64: 88 characters starting with the 0x04 point marker. */
export const DevicePublicKeySchema = z
  .string()
  .regex(/^B[A-Za-z0-9+/]{86}=$/, 'expected an uncompressed P-256 point in base64');
const SignatureSchema = Base64Schema.max(128);
const MacSchema = z.string().regex(/^[A-Za-z0-9+/]{43}=$/, 'expected 32 bytes in base64');
/** 16 random bytes or more, chosen by the phone. */
const NonceSchema = Base64Schema.min(24).max(64);

/** A DNS name for the relay; an IP address would not match the server certificate. */
export const RelayHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/,
    'expected a host name such as m.example.com',
  );
export const RelayPortSchema = z.number().int().min(1).max(65_535);

export const RelayEndpointSchema = z.object({ host: RelayHostSchema, port: RelayPortSchema });
export type RelayEndpoint = z.infer<typeof RelayEndpointSchema>;

/** One-time enrollment code: 26 Crockford base32 characters (130 random bits). */
export const RelayCodeSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);

/**
 * Canonical form of a typed code: upper case, separators removed, and the
 * look-alikes I, L and O read as 1, 1 and 0. The UTF-8 bytes of the result are
 * the HMAC key.
 */
export function normalizeRelayCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
}

/**
 * `pending`: issued, not used through the relay yet. `active`: the one in use.
 * `superseded`: replaced by a newer one that has been used.
 */
export const DeviceCertificateStatusSchema = z.enum([
  'pending',
  'active',
  'superseded',
  'revoked',
  'expired',
]);
export type DeviceCertificateStatus = z.infer<typeof DeviceCertificateStatusSchema>;

export const DeviceCertificateSchema = z.object({
  id: IdSchema,
  device_id: IdSchema,
  /** Certificate serial number, lower-case hex. */
  serial: z.string(),
  /** SHA-256 of the DER certificate, lower-case hex. */
  fingerprint: Sha256HexSchema,
  status: DeviceCertificateStatusSchema,
  created_at: TimestampSchema,
  expires_at: TimestampSchema,
  /** From this moment the phone should renew the next time it is on the LAN. */
  renew_after: TimestampSchema,
  last_used_at: TimestampSchema.nullable(),
  revoked_at: TimestampSchema.nullable(),
  /** A connection through the relay is open with this certificate right now. */
  connected: z.boolean(),
});
export type DeviceCertificate = z.infer<typeof DeviceCertificateSchema>;

export const ListDeviceCertificatesResponseSchema = z.object({
  items: z.array(DeviceCertificateSchema),
});
export type ListDeviceCertificatesResponse = z.infer<typeof ListDeviceCertificatesResponseSchema>;

/**
 * `GET /api/v1/devices/self/certificates` (the phone's own device token).
 * `device_id` goes into the messages the phone signs; phones paired before the
 * relay existed never stored it.
 */
export const ListOwnCertificatesResponseSchema = z.object({
  device_id: IdSchema,
  items: z.array(DeviceCertificateSchema),
});
export type ListOwnCertificatesResponse = z.infer<typeof ListOwnCertificatesResponseSchema>;

/** `POST /api/v1/devices/certificate-codes` (owner): what the Mac shows as a QR code. */
export const CreateRelayCodeResponseSchema = z.object({
  code: RelayCodeSchema,
  expires_at: TimestampSchema,
  /** SHA-256 of the DER CA certificate, lower-case hex. */
  ca_fingerprint: Sha256HexSchema,
  relay: RelayEndpointSchema,
  /** Deep link for the QR code; see `buildRelayLink`. */
  link: z.string(),
});
export type CreateRelayCodeResponse = z.infer<typeof CreateRelayCodeResponseSchema>;

/** `POST /api/v1/devices/self/certificates` (the phone's own device token). */
export const EnrollDeviceCertificateRequestSchema = z.object({
  /** `relayCodeIdInput(code)` hashed with SHA-256, first 16 hex characters. Not secret. */
  code_id: z.string().regex(/^[0-9a-f]{16}$/),
  nonce: NonceSchema,
  public_key: DevicePublicKeySchema,
  /** Signature by the new key over `relayEnrollMessage`. */
  signature: SignatureSchema,
  /** HMAC with the code over the same message. */
  mac: MacSchema,
});
export type EnrollDeviceCertificateRequest = z.infer<typeof EnrollDeviceCertificateRequestSchema>;

export const EnrollDeviceCertificateResponseSchema = z.object({
  certificate: DeviceCertificateSchema,
  /** DER, base64. */
  certificate_der: Base64Schema,
  /** DER, base64. The only authority the phone may trust for the relay. */
  ca_der: Base64Schema,
  relay: RelayEndpointSchema,
  /** HMAC with the code over `relayEnrollResponseMessage`. Check it before storing anything. */
  mac: MacSchema,
});
export type EnrollDeviceCertificateResponse = z.infer<typeof EnrollDeviceCertificateResponseSchema>;

/** `POST /api/v1/devices/self/certificates/renew` (the phone's own device token). */
export const RenewDeviceCertificateRequestSchema = z.object({
  /** The certificate being replaced. */
  certificate_id: IdSchema,
  nonce: NonceSchema,
  public_key: DevicePublicKeySchema,
  /** Signature by the new key over `relayRenewMessage`. */
  signature: SignatureSchema,
  /** Signature by the replaced certificate's key over the same message. */
  current_signature: SignatureSchema,
});
export type RenewDeviceCertificateRequest = z.infer<typeof RenewDeviceCertificateRequestSchema>;

/**
 * No MAC: the phone already pins the CA, so it must check that the certificate
 * was issued by that CA for the key it just created.
 */
export const RenewDeviceCertificateResponseSchema = z.object({
  certificate: DeviceCertificateSchema,
  certificate_der: Base64Schema,
});
export type RenewDeviceCertificateResponse = z.infer<typeof RenewDeviceCertificateResponseSchema>;

/** Hash with SHA-256 and keep the first 16 hex characters to get `code_id`. */
export function relayCodeIdInput(code: string): string {
  return `qiu-creator/relay-code-id/v1\n${code}`;
}

export function relayEnrollMessage(input: {
  device_id: string;
  code_id: string;
  nonce: string;
  public_key: string;
}): string {
  return [
    'qiu-creator/relay-enroll/v1',
    input.device_id,
    input.code_id,
    input.nonce,
    input.public_key,
  ].join('\n');
}

export function relayEnrollResponseMessage(input: {
  device_id: string;
  nonce: string;
  certificate_der: string;
  ca_der: string;
  relay: RelayEndpoint;
}): string {
  return [
    'qiu-creator/relay-enroll-response/v1',
    input.device_id,
    input.nonce,
    input.certificate_der,
    input.ca_der,
    input.relay.host,
    String(input.relay.port),
  ].join('\n');
}

export function relayRenewMessage(input: {
  device_id: string;
  certificate_id: string;
  nonce: string;
  public_key: string;
}): string {
  return [
    'qiu-creator/relay-renew/v1',
    input.device_id,
    input.certificate_id,
    input.nonce,
    input.public_key,
  ].join('\n');
}

/** What the QR code carries. The code is a secret: never log the link. */
export const RelayLinkSchema = z.object({
  code: RelayCodeSchema,
  ca_fingerprint: Sha256HexSchema,
  relay: RelayEndpointSchema,
});
export type RelayLink = z.infer<typeof RelayLinkSchema>;

const RELAY_LINK_PREFIX = 'qiu-creator://relay?';

export function buildRelayLink(link: RelayLink): string {
  return `${RELAY_LINK_PREFIX}v=1&code=${link.code}&ca=${link.ca_fingerprint}&host=${link.relay.host}&port=${String(link.relay.port)}`;
}

/** `null` for anything that is not a complete version 1 link. */
export function parseRelayLink(raw: string): RelayLink | null {
  if (!raw.startsWith(RELAY_LINK_PREFIX)) return null;
  // Parsed by hand: React Native's URL does not support custom schemes fully.
  const fields = new Map<string, string>();
  for (const pair of raw.slice(RELAY_LINK_PREFIX.length).split('&')) {
    const at = pair.indexOf('=');
    const name = pair.slice(0, Math.max(at, 0));
    if (at <= 0 || fields.has(name)) return null;
    fields.set(name, pair.slice(at + 1));
  }
  if (fields.get('v') !== '1') return null;
  const port = fields.get('port') ?? '';
  const parsed = RelayLinkSchema.safeParse({
    code: fields.get('code'),
    ca_fingerprint: fields.get('ca'),
    relay: { host: fields.get('host'), port: /^\d{1,5}$/.test(port) ? Number(port) : null },
  });
  return parsed.success ? parsed.data : null;
}

/**
 * `off`: not enabled. `disabled`: `CREATORHUB_RELAY=off` overrides the setting.
 * `listening`: the local listener is up (says nothing about the tunnel).
 */
export const RelayStateSchema = z.enum(['off', 'disabled', 'listening', 'error']);
export type RelayState = z.infer<typeof RelayStateSchema>;

/** Something the owner should look at; kept in memory, newest first. */
export const RelayAlertSchema = z.object({
  kind: z.enum(['tls_failures', 'device_locked']),
  at: TimestampSchema,
  device_id: IdSchema.nullable(),
});
export type RelayAlert = z.infer<typeof RelayAlertSchema>;

/**
 * The tunnel from this Mac to the relay. `starting` covers the first attempt
 * only; after that a lost tunnel is `disconnected` while it keeps retrying.
 */
export const RelayTunnelSchema = z.enum(['starting', 'connected', 'disconnected']);
export type RelayTunnel = z.infer<typeof RelayTunnelSchema>;

/**
 * The Mac's last check of the way to the relay and back. The server judges:
 * `slow` means it works but probably goes through a proxy, so the direct rules
 * are worth checking; `failed` means nothing came back.
 */
export const RelayCheckSchema = z.object({
  checked_at: TimestampSchema,
  latency_ms: z.number().int().min(0).nullable(),
  result: z.enum(['ok', 'slow', 'failed']),
});
export type RelayCheck = z.infer<typeof RelayCheckSchema>;

/**
 * Keeping the Mac awake for remote access: `active` on mains power,
 * `on_battery` when it may sleep as usual, `off` when nothing holds it awake.
 * Says nothing about the separate guard for running tasks.
 */
export const RelaySleepSchema = z.enum(['active', 'on_battery', 'off']);
export type RelaySleep = z.infer<typeof RelaySleepSchema>;

/** `GET /api/v1/relay` (owner). */
export const RelayStatusSchema = z.object({
  enabled: z.boolean(),
  state: RelayStateSchema,
  /** Why `state` is `error`. */
  error: z.enum(['not_configured', 'keys_unavailable', 'listen_failed']).nullable(),
  relay: RelayEndpointSchema.nullable(),
  /** `127.0.0.1` port the tunnel client forwards to; null while not listening. */
  local_port: z.number().int().nullable(),
  ca_fingerprint: Sha256HexSchema.nullable(),
  connections: z.number().int().min(0),
  /** null unless `state` is `listening`. Only `connected` means phones can get through. */
  tunnel: RelayTunnelSchema.nullable(),
  /** null until the first check since the service started. */
  check: RelayCheckSchema.nullable(),
  /** The fixed address the tunnel connects to, for the user's IP rule; null while unknown. */
  relay_ip: z.union([z.ipv4(), z.ipv6()]).nullable(),
  sleep: RelaySleepSchema,
  alerts: z.array(RelayAlertSchema),
});
export type RelayStatus = z.infer<typeof RelayStatusSchema>;

/** `PATCH /api/v1/relay` (owner). Turning it on needs a relay address. */
export const PatchRelayRequestSchema = z
  .object({ enabled: z.boolean(), relay: RelayEndpointSchema })
  .partial()
  .strict()
  .refine((v) => v.enabled !== undefined || v.relay !== undefined, 'nothing to change');
export type PatchRelayRequest = z.input<typeof PatchRelayRequestSchema>;

const TunnelPemSchema = z.string().min(1).max(16_384);

/**
 * `PUT /api/v1/relay/tunnel` (owner token, loopback callers only): what the
 * installer knows about the relay. Returns `RelayStatus`. Holds secrets: never
 * log it. It only stores them and does not turn remote access on.
 */
export const ImportRelayTunnelRequestSchema = z
  .object({
    /** What phones connect to. */
    relay: RelayEndpointSchema,
    /** What the tunnel connects to: an address, so a proxy's fake DNS answer cannot get in. */
    server_ip: z.union([z.ipv4(), z.ipv6()]),
    server_port: RelayPortSchema,
    /** Visible ASCII only: it is written into the tunnel's configuration. */
    token: z
      .string()
      .min(16)
      .max(512)
      .regex(/^[\x21-\x7e]+$/, 'the token may only hold visible ASCII characters'),
    ca_cert: TunnelPemSchema,
    client_cert: TunnelPemSchema,
    client_key: TunnelPemSchema,
  })
  .strict();
export type ImportRelayTunnelRequest = z.infer<typeof ImportRelayTunnelRequestSchema>;

/**
 * `POST /api/v1/relay/authority/reset` (owner): a new CA. Every phone loses
 * relay access and must enroll again at home.
 */
export const ResetRelayAuthorityRequestSchema = z.object({ confirm: z.literal(true) }).strict();
export type ResetRelayAuthorityRequest = z.infer<typeof ResetRelayAuthorityRequestSchema>;
