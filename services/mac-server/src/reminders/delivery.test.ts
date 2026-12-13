import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { createServer } from 'node:http2';
import { once } from 'node:events';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import {
  macScript,
  providerToken,
  pushRequest,
  responseResult,
  sendNative,
  sendRequest,
} from './delivery.js';

it('signs provider JWTs as ES256 P1363 using an ephemeral fixture', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwt = providerToken(
    {
      privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      keyId: 'AAAAAAAAAA',
      teamId: 'BBBBBBBBBB',
      topic: 'test.bundle',
    },
    123,
  );
  const [header, claims, sig] = jwt.split('.');
  if (!header || !claims || !sig) throw new Error('missing fields');
  expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
    alg: 'ES256',
    kid: 'AAAAAAAAAA',
  });
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
    iss: 'BBBBBBBBBB',
    iat: 123,
  });
  expect(
    verify(
      'sha256',
      Buffer.from(header + '.' + claims),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig, 'base64url'),
    ),
  ).toBe(true);
});

it('sends audible APNs alerts with 1-hour retry expiration, custom reminder copy, and safe warnings', async () => {
  const id = randomUUID();
  const device = { token: '11'.repeat(32), environment: 'sandbox' as const };
  const request = pushRequest(id, device, 'test.bundle', 'fixture', undefined, 1_700_000_000);
  expect(request.origin).toBe('https://api.sandbox.push.apple.com');
  expect(request.headers).toMatchObject({
    ':method': 'POST',
    ':path': '/3/device/' + device.token,
    'apns-collapse-id': id,
    'apns-topic': 'test.bundle',
    'apns-push-type': 'alert',
    'apns-expiration': String(1_700_000_000 + 3600),
  });
  expect(JSON.parse(request.body)).toEqual({
    aps: {
      alert: { title: '秋哥創作台', body: '有新的創作提醒，請開啟 App 查看。' },
      sound: 'default',
    },
    notification_id: id,
  });
  const ruleId = randomUUID();
  const custom = pushRequest(
    id,
    device,
    'test.bundle',
    'fixture',
    {
      title: '练习写作',
      body: '到点啦～之前约好这个时候提醒你「练习写作」，现在方便开始吗？',
      ruleId,
    },
    1_700_000_000,
  );
  expect(custom.headers['apns-collapse-id']).toBe(`qc-reminder-${ruleId}`);
  expect(JSON.parse(custom.body)).toEqual({
    aps: {
      alert: {
        title: '练习写作',
        body: '到点啦～之前约好这个时候提醒你「练习写作」，现在方便开始吗？',
      },
      sound: 'default',
    },
    notification_id: id,
    reminder_rule_id: ruleId,
  });
  expect(responseResult(200)).toBe('accepted');
  expect(responseResult(410)).toBe('invalid_device');
  expect(responseResult(400, 'BadDeviceToken')).toBe('invalid_device');
  expect(responseResult(429)).toBe('transient');
  expect(responseResult(503)).toBe('transient');
  expect(responseResult(403)).toBe('rejected');
  expect(await sendNative({ channel: 'mobile', device, id, valid: () => true })).toBe(
    'unconfigured',
  );
});

it('quotes the Mac message as data without executing its contents', () => {
  const body = '"); throw new Error("untrusted"); //\n "text" \\';
  const messages: string[] = [];
  runInNewContext(macScript(body), {
    Application: {
      currentApplication: () => ({ displayNotification: (text: string) => messages.push(text) }),
    },
  });
  expect(messages).toEqual([body]);
});

it('hands off through HTTP/2 only after revalidation and logs safe warnings on rejection', async () => {
  const provider = createServer();
  const received: string[] = [];
  let nextStatus = 200;
  provider.on('stream', (stream, headers) => {
    let payload = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      payload += chunk;
    });
    stream.on('end', () => {
      received.push(String(headers[':path']) + ' ' + payload);
      stream.respond({ ':status': nextStatus });
      stream.end(nextStatus === 200 ? undefined : JSON.stringify({ reason: 'Forbidden' }));
    });
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  try {
    const addr = provider.address();
    if (!addr || typeof addr === 'string') throw new Error('missing fixture address');
    const device = { token: '00'.repeat(32), environment: 'sandbox' as const };
    const req = pushRequest(randomUUID(), device, 'test.bundle', 'fixture');
    req.origin = 'http://127.0.0.1:' + String(addr.port);
    let checks = 0;
    expect(await sendRequest(req, () => ++checks === 1, device.environment)).toBe('cancelled');
    expect(received).toEqual([]);
    expect(await sendRequest(req, () => true, device.environment)).toBe('accepted');
    expect(received).toEqual(['/3/device/' + device.token + ' ' + req.body]);

    nextStatus = 403;
    const warnings: Array<{ message: string; details?: Record<string, unknown> }> = [];
    expect(
      await sendRequest(
        req,
        () => true,
        device.environment,
        (message, details) => {
          warnings.push({ message, details });
        },
      ),
    ).toBe('rejected');
    expect(warnings).toEqual([
      {
        message: 'APNs push not accepted',
        details: { environment: 'sandbox', status: 403, reason: 'Forbidden' },
      },
    ]);
    expect(JSON.stringify(warnings)).not.toContain(device.token);
  } finally {
    provider.close();
    await once(provider, 'close');
  }
});
