import { RELAY_SCRIPT, RELAY_VERSION } from '@qiu-creator/wechat-relay/script';
import { RELAY_APP, RELAY_PROTOCOL } from '@qiu-creator/wechat-relay';

/** The relay this App ships (QC-137), deployed as-is into the user's Cloudflare account. */
export const RELAY_APP_ID = RELAY_APP;
export const SHIPPED_RELAY = {
  script: RELAY_SCRIPT,
  version: RELAY_VERSION,
  protocol: RELAY_PROTOCOL,
} as const;
