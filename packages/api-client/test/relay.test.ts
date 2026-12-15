import { expect, it } from 'vitest';
import { createClient } from '../src/index.js';

it('relay calls use the documented methods and paths', async () => {
  const calls: string[] = [];
  const { relay } = createClient({
    baseUrl: 'http://127.0.0.1:1',
    token: 't',
    fetch: (url, init) => {
      const body = typeof init?.body === 'string' ? ` ${init.body}` : '';
      calls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}${body}`);
      return Promise.resolve(
        new Response(JSON.stringify({ error: { code: 'forbidden', message: 'no' } }), {
          status: 403,
        }),
      );
    },
  });
  const key = { nonce: 'n', public_key: 'p', signature: 's' };
  for (const run of [
    () => relay.ownCertificates(),
    () => relay.enroll({ ...key, code_id: 'c', mac: 'm' }),
    () => relay.renew({ ...key, certificate_id: 'c', current_signature: 'o' }),
    () => relay.status(),
    () => relay.update({ enabled: true }),
    () => relay.check(),
    () => relay.createCode(),
    () => relay.cancelCode(),
    () => relay.listCertificates(),
    () => relay.revokeCertificate('a/b'),
    () => relay.resetAuthority(),
  ]) {
    await expect(run()).rejects.toMatchObject({ status: 403 });
  }
  expect(calls).toEqual([
    'GET /api/v1/devices/self/certificates',
    'POST /api/v1/devices/self/certificates {"nonce":"n","public_key":"p","signature":"s","code_id":"c","mac":"m"}',
    'POST /api/v1/devices/self/certificates/renew {"nonce":"n","public_key":"p","signature":"s","certificate_id":"c","current_signature":"o"}',
    'GET /api/v1/relay',
    'PATCH /api/v1/relay {"enabled":true}',
    'POST /api/v1/relay/check',
    'POST /api/v1/devices/certificate-codes',
    'DELETE /api/v1/devices/certificate-codes',
    'GET /api/v1/devices/certificates',
    'DELETE /api/v1/devices/certificates/a%2Fb',
    'POST /api/v1/relay/authority/reset {"confirm":true}',
  ]);
});
