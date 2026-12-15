import {
  CreateRelayCodeResponseSchema,
  DeviceCertificateSchema,
  DeviceIdParamsSchema,
  EnrollDeviceCertificateRequestSchema,
  EnrollDeviceCertificateResponseSchema,
  ErrorResponseSchema,
  ImportRelayTunnelRequestSchema,
  ListDeviceCertificatesResponseSchema,
  ListOwnCertificatesResponseSchema,
  PatchRelayRequestSchema,
  RelayStatusSchema,
  RenewDeviceCertificateRequestSchema,
  RenewDeviceCertificateResponseSchema,
  ResetRelayAuthorityRequestSchema,
} from '@qiu-creator/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ServiceError } from '../errors.js';
import type { App } from '../http/app-type.js';
import type { RelayService } from '../relay/relay-service.js';

const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
  409: ErrorResponseSchema,
};

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLoopback(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK.has(address);
}

/** `self` routes are about the calling device; other tokens have no device. */
function ownDevice(req: FastifyRequest): string {
  if (req.principal?.kind !== 'device') {
    throw new ServiceError(403, 'forbidden', 'only a paired device has certificates of its own');
  }
  return req.principal.id;
}

/**
 * Remote access through the user's relay (docs/mobile-relay-plan.md). All of
 * these answer on the LAN listener only; the relay's allowlist leaves them out.
 */
export function registerRelayRoutes(app: App, relay: RelayService): void {
  const { certificates } = relay;

  app.get(
    '/api/v1/relay',
    {
      schema: {
        description: 'Remote access setting, listener state and alerts (owner token only).',
        response: { 200: RelayStatusSchema, ...errorResponses },
      },
    },
    () => relay.status(),
  );

  app.patch(
    '/api/v1/relay',
    {
      schema: {
        description:
          'Turn remote access on or off, or set the relay address (owner token only). Off by default. Turning it off cuts every relay connection at once; turning it on needs an address (409 `relay_unavailable`).',
        body: PatchRelayRequestSchema,
        response: { 200: RelayStatusSchema, ...errorResponses },
      },
    },
    (req) => relay.update(req.body),
  );

  app.post(
    '/api/v1/relay/check',
    {
      schema: {
        description:
          'Check the way to the relay now, reconnecting the tunnel if needed (owner token only). 409 `relay_unavailable` while remote access is not running.',
        response: { 200: RelayStatusSchema, ...errorResponses },
      },
    },
    () => relay.check(),
  );

  app.put(
    '/api/v1/relay/tunnel',
    {
      schema: {
        description:
          'Store how this Mac reaches the relay (owner token, from this Mac only). The secrets go to the Keychain and are never returned. Does not turn remote access on.',
        body: ImportRelayTunnelRequestSchema,
        response: { 200: RelayStatusSchema, ...errorResponses },
      },
    },
    (req) => {
      // The LAN port is plain HTTP, so a private key must not cross the network to get here.
      if (!isLoopback(req.socket.remoteAddress)) {
        throw new ServiceError(403, 'forbidden', 'the tunnel can only be set up on this Mac');
      }
      return relay.importTunnel(req.body);
    },
  );

  app.post(
    '/api/v1/relay/authority/reset',
    {
      schema: {
        description:
          'Replace the private CA and revoke every device certificate (owner token only). All devices must enroll again on the home network.',
        body: ResetRelayAuthorityRequestSchema,
        response: { 200: RelayStatusSchema, ...errorResponses },
      },
    },
    () => relay.resetAuthority(),
  );

  app.post(
    '/api/v1/devices/certificate-codes',
    {
      schema: {
        description:
          'One-time code (5 minutes) and QR link that let a paired device enroll a certificate for remote access (owner token only). Ends the previous code. The link holds the secret code: show it, never log it.',
        response: { 201: CreateRelayCodeResponseSchema, ...errorResponses },
      },
    },
    async (_req, reply) => {
      const code = await relay.createCode();
      reply.code(201).header('cache-control', 'no-store');
      return code;
    },
  );

  app.delete(
    '/api/v1/devices/certificate-codes',
    {
      schema: {
        description: 'End the one-time code being shown, if any (owner token only).',
        response: { 204: z.null(), ...errorResponses },
      },
    },
    (_req, reply) => {
      certificates.dropCode();
      reply.code(204);
      return null;
    },
  );

  app.get(
    '/api/v1/devices/certificates',
    {
      schema: {
        description: 'Certificates of every device, newest first (owner token only).',
        response: { 200: ListDeviceCertificatesResponseSchema, ...errorResponses },
      },
    },
    () => ({ items: certificates.list() }),
  );

  app.delete(
    '/api/v1/devices/certificates/:id',
    {
      schema: {
        description:
          'Revoke one certificate and cut its connections at once (owner token only). The device stays paired on the home network.',
        params: DeviceIdParamsSchema,
        response: { 200: DeviceCertificateSchema, ...errorResponses },
      },
    },
    (req) => certificates.revoke(req.params.id),
  );

  app.get(
    '/api/v1/devices/self/certificates',
    {
      schema: {
        description: "The calling device's id and certificates (device token only).",
        response: { 200: ListOwnCertificatesResponseSchema, ...errorResponses },
      },
    },
    (req) => {
      const deviceId = ownDevice(req);
      return { device_id: deviceId, items: certificates.listForDevice(deviceId) };
    },
  );

  app.post(
    '/api/v1/devices/self/certificates',
    {
      schema: {
        description:
          'Enroll a key for remote access with a one-time code (device token only). 403 `invalid_relay_code`; 409 `relay_unavailable` while remote access is off.',
        body: EnrollDeviceCertificateRequestSchema,
        response: { 201: EnrollDeviceCertificateResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const result = await certificates.enroll(ownDevice(req), req.body, await relay.issuer());
      reply.code(201);
      return result;
    },
  );

  app.post(
    '/api/v1/devices/self/certificates/renew',
    {
      schema: {
        description:
          'Replace a usable certificate with one for a new key, signed by both keys (device token only). The old one ends when the new one is first used. 403 `relay_certificate_invalid`: enroll again.',
        body: RenewDeviceCertificateRequestSchema,
        response: { 201: RenewDeviceCertificateResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const result = await certificates.renew(ownDevice(req), req.body, await relay.issuer());
      reply.code(201);
      return result;
    },
  );
}
