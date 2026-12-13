import { spawn } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { connect } from 'node:http2';
import { z } from 'zod';

export interface Device {
  token: string;
  environment: 'sandbox' | 'production';
}
export type WarnLogger = (message: string, details?: Record<string, unknown>) => void;
export type Delivery = { id: string; valid: () => boolean } & (
  | { channel: 'mac'; message: string }
  | { channel: 'mobile'; device: Device; ruleId?: string; title?: string; message?: string }
);
export type Result =
  'accepted' | 'transient' | 'invalid_device' | 'rejected' | 'unconfigured' | 'cancelled';
export type Sender = (delivery: Delivery, warn?: WarnLogger) => Promise<Result>;

const credentials = z.object({
  teamId: z.string().regex(/^[A-Z0-9]{10}$/),
  keyId: z.string().regex(/^[A-Z0-9]{10}$/),
  topic: z.string().regex(/^[a-zA-Z0-9.-]{1,255}$/),
  privateKey: z.string().min(1),
});
type Credentials = z.infer<typeof credentials>;

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function providerToken(config: Credentials, issued: number) {
  const header = encode({ alg: 'ES256', kid: config.keyId });
  const claims = encode({ iss: config.teamId, iat: issued });
  const input = header + '.' + claims;
  const key = createPrivateKey(config.privateKey);
  if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('invalid APNs key');
  return (
    input +
    '.' +
    sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  );
}

// Only the short-lived bearer is cached. The signing key stays in the operator's
// Keychain entry and is never exposed by the management API or subprocess argv.
const cache = new Map<string, { issued: number; bearer: string; topic: string }>();
async function authorization(environment: Device['environment'], warn?: WarnLogger) {
  const issued = Math.floor(Date.now() / 1000);
  const prior = cache.get(environment);
  if (prior && issued >= prior.issued && issued - prior.issued < 3000) return prior;
  let raw: string | null;
  try {
    const { Entry } = await import('@napi-rs/keyring');
    raw = new Entry('com.qiu-creator.creatorhub.apns', environment).getPassword();
  } catch (err) {
    warn?.('APNs Keychain lookup failed', {
      environment,
      error: err instanceof Error ? err.name : 'keyring_error',
    });
    return null;
  }
  if (!raw) {
    warn?.('APNs Keychain credentials not configured', {
      service: 'com.qiu-creator.creatorhub.apns',
      environment,
    });
    return null;
  }
  try {
    const config = credentials.parse(JSON.parse(raw));
    const auth = { issued, bearer: providerToken(config, issued), topic: config.topic };
    cache.set(environment, auth);
    return auth;
  } catch {
    warn?.('APNs Keychain credentials failed validation', { environment });
    return null;
  }
}

export function pushRequest(
  id: string,
  device: Device,
  topic: string,
  bearer: string,
  alert?: { title?: string; body?: string; ruleId?: string },
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const title = alert?.title?.trim() || '秋哥創作台';
  const body = alert?.body?.trim() || '有新的創作提醒，請開啟 App 查看。';
  const collapseId = alert?.ruleId ? `qc-reminder-${alert.ruleId}` : id;
  return {
    origin:
      device.environment === 'sandbox'
        ? 'https://api.sandbox.push.apple.com'
        : 'https://api.push.apple.com',
    headers: {
      ':method': 'POST',
      ':path': '/3/device/' + device.token,
      authorization: 'bearer ' + bearer,
      'apns-topic': topic,
      'apns-push-type': 'alert',
      'apns-id': id,
      'apns-collapse-id': collapseId,
      'apns-priority': '10',
      'apns-expiration': String(nowSeconds + 3600),
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      aps: {
        alert: { title, body },
        sound: 'default',
      },
      notification_id: id,
      ...(alert?.ruleId ? { reminder_rule_id: alert.ruleId } : {}),
    }),
  };
}

export function responseResult(status: number, reason?: string): Result {
  if (status === 200) return 'accepted';
  if (status === 410 || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic')
    return 'invalid_device';
  if (status === 429 || status >= 500 || reason === 'ExpiredProviderToken') return 'transient';
  return 'rejected';
}

async function push(
  delivery: Extract<Delivery, { channel: 'mobile' }>,
  warn?: WarnLogger,
): Promise<Result> {
  const { device, id, ruleId, title, message } = delivery;
  const auth = await authorization(device.environment, warn);
  if (!auth) return 'unconfigured';
  const payload = pushRequest(id, device, auth.topic, auth.bearer, {
    title,
    body: message,
    ruleId,
  });
  return sendRequest(payload, delivery.valid, device.environment, warn);
}

/** The production caller derives the endpoint solely from the environment enum. */
export function sendRequest(
  payload: ReturnType<typeof pushRequest>,
  valid: () => boolean,
  environment: Device['environment'],
  warn?: WarnLogger,
): Promise<Result> {
  if (!valid()) return Promise.resolve('cancelled');
  return new Promise<Result>((resolve) => {
    const session = connect(payload.origin);
    let settled = false;
    const finish = (result: Result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      session.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => {
      warn?.('APNs HTTP/2 request timed out', { environment });
      finish('transient');
    }, 10_000);
    session.on('error', (err: NodeJS.ErrnoException) => {
      warn?.('APNs HTTP/2 session error', { environment, code: err.code ?? 'http2_error' });
      finish('transient');
    });
    session.once('close', () => {
      finish('transient');
    });
    session.once('connect', () => {
      try {
        if (!valid()) {
          finish('cancelled');
          return;
        }
        const request = session.request(payload.headers);
        let status = 0;
        let text = '';
        request.on('response', (headers) => {
          status = headers[':status'] ?? 0;
        });
        request.on('error', (err: NodeJS.ErrnoException) => {
          warn?.('APNs HTTP/2 stream error', { environment, code: err.code ?? 'stream_error' });
          finish('transient');
        });
        request.setEncoding('utf8');
        request.on('data', (chunk: string) => {
          if (text.length < 4096) text += chunk;
        });
        request.on('end', () => {
          let reason: string | undefined;
          try {
            reason = (JSON.parse(text) as { reason?: string }).reason;
          } catch {
            /* Empty on success. */
          }
          if (reason === 'ExpiredProviderToken') cache.delete(environment);
          if (status !== 200) {
            warn?.('APNs push not accepted', { environment, status, reason: reason ?? null });
          }
          finish(status ? responseResult(status, reason) : 'transient');
        });
        request.end(payload.body);
      } catch {
        finish('transient');
      }
    });
  });
}

/** Send source on stdin so the notification body is never in a process listing. */
export function macScript(message: string) {
  return `const app = Application.currentApplication();
app.includeStandardAdditions = true;
app.displayNotification(${JSON.stringify(message)}, {withTitle: "秋哥創作台"});`;
}

function mac(message: string): Promise<Result> {
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-'], {
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 10_000,
    });
    child.on('error', () => {
      resolve('transient');
    });
    child.stdin.on('error', () => {
      resolve('transient');
    });
    child.once('close', (code) => {
      resolve(code === 0 ? 'accepted' : 'transient');
    });
    child.stdin.end(macScript(message));
  });
}

export const sendNative: Sender = async (delivery, warn) => {
  if (
    process.platform !== 'darwin' ||
    process.env['VITEST'] !== undefined ||
    process.env['NODE_ENV'] === 'test' ||
    process.env['TEST_WORKER_INDEX'] !== undefined ||
    process.env['QC_E2E_MOTION'] !== undefined ||
    process.env['CREATORHUB_E2E_PROFILE'] !== undefined
  )
    return 'unconfigured';
  if (!delivery.valid()) return 'cancelled';
  return delivery.channel === 'mac' ? mac(delivery.message) : push(delivery, warn);
};
