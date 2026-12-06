import {
  CreatePairCodeResponseSchema,
  ErrorResponseSchema,
  ListPairedDevicesResponseSchema,
  PairDeviceResponseSchema,
  PairedDeviceSchema,
  type CreatePairCodeResponse,
  type ListPairedDevicesResponse,
  type PairDeviceRequest,
  type PairDeviceResponse,
  type PairedDevice,
} from '@qiu-creator/contracts';
import { call, type Ctx } from './imports.js';
import { ApiError } from './index.js';

export interface CreatorHubDevicesApi {
  /** Generate a single-use 6-digit pairing code (owner token only, QC-230). */
  createPairCode(): Promise<CreatePairCodeResponse>;
  /** Exchange a 6-digit pairing code for a revocable device token (unauthenticated, QC-230). */
  pair(input: PairDeviceRequest): Promise<PairDeviceResponse>;
  /** List paired mobile devices (owner token only, QC-230). */
  list(): Promise<ListPairedDevicesResponse>;
  /** Revoke a paired mobile device token immediately (owner token only, QC-230). */
  revoke(id: string): Promise<PairedDevice>;
}

function safeJson(text: string): unknown {
  if (text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function createDevicesApi(ctx: Ctx): CreatorHubDevicesApi {
  return {
    createPairCode: () =>
      call(ctx, CreatePairCodeResponseSchema, 'POST', '/api/v1/devices/pair-code'),
    pair: async (input) => {
      const res = await ctx.doFetch(`${ctx.baseUrl}/api/v1/devices/pair`, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(input),
      });
      const json = safeJson(await res.text());
      if (!res.ok) {
        const parsed = ErrorResponseSchema.safeParse(json);
        const err = parsed.success ? parsed.data : null;
        throw new ApiError(res.status, err, err?.error.message ?? `HTTP ${res.status}`);
      }
      return PairDeviceResponseSchema.parse(json);
    },
    list: () => call(ctx, ListPairedDevicesResponseSchema, 'GET', '/api/v1/devices'),
    revoke: (id) =>
      call(ctx, PairedDeviceSchema, 'DELETE', `/api/v1/devices/${encodeURIComponent(id)}`),
  };
}
