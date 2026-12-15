import {
  CreatePairCodeResponseSchema,
  DeviceIdParamsSchema,
  ErrorResponseSchema,
  ListPairedDevicesResponseSchema,
  PairDeviceRequestSchema,
  PairDeviceResponseSchema,
  PairedDeviceSchema,
} from '@qiu-creator/contracts';
import type { DevicePairingService } from '../auth/device-pairing-service.js';
import { ServiceError } from '../errors.js';
import type { App } from '../http/app-type.js';
import type { DeviceCertificateService } from '../relay/certificates.js';

const errorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
};

/**
 * Mobile device pairing and revocation routes (QC-230).
 *
 * - `POST /api/v1/devices/pair-code`, `GET /api/v1/devices`, `DELETE /api/v1/devices/:id`
 *   are owner-only (neither agents nor paired devices may call them).
 * - `POST /api/v1/devices/pair` is unauthenticated, rate-limited, and consumes a
 *   single-use 6-digit pairing code to mint a revocable `chd_...` device token.
 */
export function registerDeviceRoutes(
  app: App,
  devices: DevicePairingService,
  certificates: DeviceCertificateService,
): void {
  app.post(
    '/api/v1/devices/pair-code',
    {
      schema: {
        description:
          'Generate a short-lived (5 min), single-use 6-digit pairing code for pairing an iPhone or iPad (owner token only, QC-230).',
        response: { 201: CreatePairCodeResponseSchema, ...errorResponses },
      },
    },
    (_req, reply) => {
      reply.code(201);
      return devices.createPairCode();
    },
  );

  app.post(
    '/api/v1/devices/pair',
    {
      schema: {
        description:
          'Exchange a single-use 6-digit pairing code for a revocable mobile device token (`chd_...`). Unauthenticated and rate-limited (QC-230).',
        security: [],
        body: PairDeviceRequestSchema,
        response: {
          201: PairDeviceResponseSchema,
          429: ErrorResponseSchema,
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      try {
        const result = devices.pair(req.body, req.ip);
        reply.code(201);
        return result;
      } catch (err) {
        if (err instanceof ServiceError && err.statusCode === 429) {
          const retryAfter = err.details?.['retry_after_seconds'];
          if (typeof retryAfter === 'number') {
            reply.header('retry-after', String(retryAfter));
          }
        }
        throw err;
      }
    },
  );

  app.get(
    '/api/v1/devices',
    {
      schema: {
        description: 'List paired mobile devices (owner token only, QC-230).',
        response: { 200: ListPairedDevicesResponseSchema, ...errorResponses },
      },
    },
    () => ({ items: devices.listDevices() }),
  );

  app.delete(
    '/api/v1/devices/:id',
    {
      schema: {
        description: 'Revoke a paired mobile device token immediately (owner token only, QC-230).',
        params: DeviceIdParamsSchema,
        response: { 200: PairedDeviceSchema, ...errorResponses },
      },
    },
    (req) => {
      const device = devices.revokeDevice(req.params.id);
      // Remote access ends with the pairing, open connections included.
      certificates.revokeDevice(device.id);
      return device;
    },
  );
}
