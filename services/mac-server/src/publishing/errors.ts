import {
  PUBLISH_ERROR_SEGMENT,
  type PublishError,
  type PublishErrorCode,
} from '@qiu-creator/contracts';
import { ServiceError } from '../errors.js';

/** What went wrong on the way, with 公眾號's own code when it answered with one. */
export class PublishFailure extends Error {
  constructor(
    readonly code: PublishErrorCode,
    message: string,
    readonly wx: { errcode: number | null; errmsg: string | null; ip: string | null } = {
      errcode: null,
      errmsg: null,
      ip: null,
    },
    /** Extra details for the HTTP error body (never secrets). */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'PublishFailure';
  }

  toError(at: Date = new Date()): PublishError {
    return {
      code: this.code,
      segment: PUBLISH_ERROR_SEGMENT[this.code],
      wx_errcode: this.wx.errcode,
      wx_errmsg: this.wx.errmsg,
      ip: this.wx.ip,
      at: at.toISOString(),
    };
  }

  /** As an HTTP error: 409 for name and choice questions, 502 for the far side, else 400. */
  toServiceError(): ServiceError {
    const status =
      this.code === 'cloudflare_account_choice' || this.code === 'relay_name_taken'
        ? 409
        : PUBLISH_ERROR_SEGMENT[this.code] === 'mac'
          ? 400
          : 502;
    return new ServiceError(status, this.code, this.message, {
      ...this.details,
      error: this.toError(),
    });
  }
}

/** 公眾號 errcodes → stable codes (PT-20261129-002 v17; NOT_VERIFIED against the real API). */
export function wechatCode(errcode: number): PublishErrorCode {
  switch (errcode) {
    case 40001:
    case 40013:
    case 40125:
    case 41002:
    case 41004:
      return 'wechat_credentials_invalid';
    case 40164:
    case 61004:
      return 'wechat_ip_not_whitelisted';
    case 48001:
    case 50001:
      return 'wechat_api_unauthorized';
    case 45009:
    case 45011:
      return 'wechat_quota_exceeded';
    case 40004:
    case 40005:
    case 40006:
    case 40009:
    case 40113:
      return 'wechat_image_rejected';
    case 40007:
      return 'wechat_draft_missing';
    default:
      return 'wechat_error';
  }
}

/** Node's network errors that mean this Mac is offline (vs. the far side not answering). */
const OFFLINE = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH']);

export function isOffline(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && typeof e === 'object' && e !== null; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && OFFLINE.has(code)) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
