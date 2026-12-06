import { z } from 'zod';
import { IdSchema, TimestampSchema } from './entities.js';

/** Mobile platforms that may pair with the Mac server (QC-230). */
export const DevicePlatformSchema = z.enum(['ios', 'ipados']);
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;

/** 6-digit one-time pairing code issued by the Mac owner (QC-230). */
export const PairingCodeSchema = z.string().regex(/^\d{6}$/, 'pairing code must be 6 digits');

/** `POST /api/v1/devices/pair-code` (owner only): single-use 6-digit code + expiry. */
export const CreatePairCodeResponseSchema = z.object({
  code: PairingCodeSchema,
  expires_at: TimestampSchema,
});
export type CreatePairCodeResponse = z.infer<typeof CreatePairCodeResponseSchema>;

/** `POST /api/v1/devices/pair` (unauthenticated, rate-limited): exchange code for a device token. */
export const PairDeviceRequestSchema = z.object({
  code: PairingCodeSchema,
  device_name: z.string().trim().min(1).max(100),
  platform: DevicePlatformSchema,
});
export type PairDeviceRequest = z.input<typeof PairDeviceRequestSchema>;

export const PairDeviceResponseSchema = z.object({
  /** Revocable `chd_...` bearer token. Returned once, at pairing time. */
  token: z.string(),
  device_id: IdSchema,
  device_name: z.string(),
  platform: DevicePlatformSchema,
  created_at: TimestampSchema,
});
export type PairDeviceResponse = z.infer<typeof PairDeviceResponseSchema>;

/** A paired mobile device stored on the Mac (QC-230). */
export const PairedDeviceSchema = z.object({
  id: IdSchema,
  name: z.string(),
  platform: DevicePlatformSchema,
  /** First characters of the device token, for recognizing it; the secret is never shown again. */
  prefix: z.string(),
  created_at: TimestampSchema,
  last_used_at: TimestampSchema.nullable(),
  revoked_at: TimestampSchema.nullable(),
});
export type PairedDevice = z.infer<typeof PairedDeviceSchema>;

export const ListPairedDevicesResponseSchema = z.object({
  items: z.array(PairedDeviceSchema),
});
export type ListPairedDevicesResponse = z.infer<typeof ListPairedDevicesResponseSchema>;

export const DeviceIdParamsSchema = z.object({ id: IdSchema });
