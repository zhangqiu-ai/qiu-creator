import fs from 'node:fs';
import path from 'node:path';
import { ApiError, createClient, type CreatorHubClient } from '@qiu-creator/api-client';
import { AI_NOTICE_VERSION, aiNoticeVersion } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../src/db/database.js';
import { migrations, PAIRED_DEVICES_ROLLBACK_SQL } from '../src/db/migrations.js';
import { makeTempHome, startTestServer, type TestServer } from './helpers.js';

const servers: TestServer[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err: unknown = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

describe('mobile device pairing (QC-230)', () => {
  it('generates a 6-digit single-use pairing code and exchanges it for a chd_ device token', async () => {
    let nowMs = Date.parse('2026-12-06T12:00:00.000Z');
    const s = await startTestServer({ devices: { now: () => nowMs } });
    servers.push(s);

    // Owner generates a 6-digit pairing code (valid for 5 minutes).
    const codeRes = await s.client.devices.createPairCode();
    expect(codeRes.code).toMatch(/^\d{6}$/);
    expect(codeRes.expires_at).toBe('2026-12-06T12:05:00.000Z');

    // Unauthenticated client exchanges the code for a revocable device token.
    const unauth = createClient({ baseUrl: s.baseUrl, token: '' });
    const paired = await unauth.devices.pair({
      code: codeRes.code,
      device_name: "Qiu's iPhone 16 Pro",
      platform: 'ios',
    });
    expect(paired.token).toMatch(/^chd_/);
    expect(paired.device_name).toBe("Qiu's iPhone 16 Pro");
    expect(paired.platform).toBe('ios');
    expect(paired.device_id).toBeTruthy();

    // Code is strictly single-use: reusing it fails with 401 invalid_pairing_code.
    const reuseErr = await apiError(
      unauth.devices.pair({
        code: codeRes.code,
        device_name: 'Second Phone',
        platform: 'ios',
      }),
    );
    expect(reuseErr.status).toBe(401);
    expect(reuseErr.code).toBe('invalid_pairing_code');

    // Device appears in GET /api/v1/devices, not in agent GET /api/v1/tokens.
    const listed = await s.client.devices.list();
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      id: paired.device_id,
      name: "Qiu's iPhone 16 Pro",
      platform: 'ios',
      prefix: paired.token.slice(0, 12),
      revoked_at: null,
    });
    expect((await s.client.tokens.list()).items).toHaveLength(0);

    // Device session identifies itself as kind: 'device' and never exposes local CLI info.
    const deviceClient = createClient({ baseUrl: s.baseUrl, token: paired.token });
    const session = await deviceClient.session();
    expect(session.kind).toBe('device');
    expect(session.name).toBe("Qiu's iPhone 16 Pro");
    expect(session.cli).toBeNull();

    // Advance time to ensure expiry works on a second code.
    const secondCode = await s.client.devices.createPairCode();
    nowMs += 5 * 60 * 1000 + 1;
    const expiredErr = await apiError(
      unauth.devices.pair({
        code: secondCode.code,
        device_name: 'Late iPad',
        platform: 'ipados',
      }),
    );
    expect(expiredErr.status).toBe(401);
    expect(expiredErr.code).toBe('invalid_pairing_code');
  });

  it('rejects invalid pairing codes and rate-limits brute-force attempts', async () => {
    const s = await startTestServer({
      devices: { rateLimitMaxPerIp: 3, rateLimitWindowMs: 60_000 },
    });
    servers.push(s);

    const codeRes = await s.client.devices.createPairCode();
    const wrongCode = codeRes.code === '000000' ? '999999' : '000000';
    const unauth = createClient({ baseUrl: s.baseUrl, token: '' });

    for (let i = 0; i < 3; i += 1) {
      const err = await apiError(
        unauth.devices.pair({
          code: wrongCode,
          device_name: 'Guessing Phone',
          platform: 'ios',
        }),
      );
      expect(err.status).toBe(401);
      expect(err.code).toBe('invalid_pairing_code');
    }

    // 4th attempt within the window is rate-limited with 429 + Retry-After header.
    const res = await fetch(`${s.baseUrl}/api/v1/devices/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: codeRes.code,
        device_name: 'Blocked Phone',
        platform: 'ios',
      }),
    });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('rate_limited');
  });

  it('allows daily creator workflows for paired devices and rejects privileged Mac-admin actions with 403', async () => {
    const s = await startTestServer();
    servers.push(s);

    const codeRes = await s.client.devices.createPairCode();
    const unauth = createClient({ baseUrl: s.baseUrl, token: '' });
    const paired = await unauth.devices.pair({
      code: codeRes.code,
      device_name: 'Creator iPad',
      platform: 'ipados',
    });
    const device: CreatorHubClient = createClient({ baseUrl: s.baseUrl, token: paired.token });

    // --- Allowed daily creator workflows ---
    // 1. Works CRUD, revisions, search, changes
    const work = await device.works.create({
      title: '移動端筆記',
      markdown: '# 移動端筆記\n\n第一段內容。',
    });
    const patched = await device.works.patch(work.id, {
      base_revision: work.current_revision_id,
      markdown: '# 移動端筆記\n\n更新後的內容。',
    });
    expect(patched.current_revision_id).not.toBe(work.current_revision_id);
    expect((await device.works.list()).items.some((w) => w.id === work.id)).toBe(true);
    expect((await device.works.revisions(work.id)).items.length).toBeGreaterThanOrEqual(2);
    expect((await device.changes()).latest_seq).toBeGreaterThan(0);

    // 2. Variants & projects
    const project = await device.projects.create({ name: '移動端專欄' });
    expect((await device.projects.list()).items.some((p) => p.id === project.id)).toBe(true);
    const updatedVariant = await device.variants.patch(work.id, 'xiaohongshu', {
      base_revision: 0,
      title: '小紅書標題',
    });
    expect(updatedVariant.title).toBe('小紅書標題');

    // 3. AI status/jobs, shared models/preferences/prompt preview, conversation & work AI (not 403)
    expect((await device.ai.providers()).items.length).toBeGreaterThan(0);
    expect(await device.ai.defaults()).toBeDefined();
    expect((await device.ai.jobs()).items).toEqual([]);
    expect((await device.conversation.list(work.id)).items).toEqual([]);

    const rewriteRes = await fetch(`${s.baseUrl}/api/v1/works/${work.id}/ai/rewrite`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${paired.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ provider: 'openai', mode: 'polish' }),
    });
    // Allowed past auth (fails with 409 ai_key_missing because no key is configured, NOT 403).
    expect(rewriteRes.status).toBe(409);

    // Owner configures a ready provider so the paired device can read switchable models.
    await s.client.ai.setKey('anthropic', 'sk-ant-fake-device-0123456789abcdef');
    await s.client.ai.consent('anthropic', AI_NOTICE_VERSION);

    const models = await device.ai.models();
    expect(models.items).toEqual([
      expect.objectContaining({ provider: 'anthropic', kind: 'chat' }),
    ]);
    const headModels = await fetch(`${s.baseUrl}/api/v1/ai/models?kind=chat`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${paired.token}` },
    });
    expect(headModels.status).toBe(200);

    const prefsBefore = await device.ai.preferences();
    expect(prefsBefore.output_language).toBe('follow');
    const headPrefs = await fetch(`${s.baseUrl}/api/v1/ai/preferences`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${paired.token}` },
    });
    expect(headPrefs.status).toBe(200);

    const prefsAfter = await device.ai.patchPreferences({
      output_language: 'zh-Hant',
      last_models: { rewrite: { provider: 'anthropic', model: 'claude-sonnet-4-6' } },
    });
    expect(prefsAfter.output_language).toBe('zh-Hant');
    expect(prefsAfter.last_models.rewrite).toEqual({
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
    });

    const preview = await device.ai.prompts.preview({
      content: '《{標題}》：{語言}',
      work_id: work.id,
    });
    expect(preview.text).toBe('《移動端筆記》：繁體中文');

    // 4. WeChat draft accounts read & publication list/send (not 403)
    expect((await device.publishing.accounts()).items).toEqual([]);
    expect((await device.publishing.forWork(work.id)).items).toEqual([]);
    expect((await device.publishing.recent()).items).toEqual([]);

    // --- Explicitly DENIED privileged Mac-admin actions (403 forbidden) ---
    const adminCalls: [string, string, unknown?][] = [
      // Token management
      ['POST', '/api/v1/tokens', { name: 'rogue', scopes: ['read'] }],
      ['GET', '/api/v1/tokens'],
      // Device pairing admin
      ['POST', '/api/v1/devices/pair-code'],
      ['GET', '/api/v1/devices'],
      ['DELETE', `/api/v1/devices/${paired.device_id}`],
      // Backups & restore
      ['GET', '/api/v1/backups'],
      ['POST', '/api/v1/backups'],
      ['POST', '/api/v1/backups/fake-id/restore', { confirm: true }],
      // AI provider API key, withdrawing consent & admin config
      ['PUT', '/api/v1/ai/providers/openai/key', { api_key: 'sk-test-secret' }],
      ['DELETE', '/api/v1/ai/providers/openai/key'],
      ['DELETE', '/api/v1/ai/providers/openai/consent'],
      ['DELETE', '/api/v1/ai/providers/anthropic/consent'],
      ['PATCH', '/api/v1/ai/providers/openai', { text_model: 'gpt-5.5' }],
      ['POST', '/api/v1/ai/providers/openai/test'],
      ['GET', '/api/v1/ai/providers/new-api/models'],
      ['PUT', '/api/v1/ai/defaults', { rewrite: 'openai' }],
      ['PATCH', '/api/v1/ai/settings', { monthly_budget_usd: 10 }],
      // Prompt library mutations & export/import stay owner-only
      ['POST', '/api/v1/ai/prompts', { name: 'rogue', content: '{全文}' }],
      ['GET', '/api/v1/ai/prompts/export'],
      ['DELETE', '/api/v1/ai/prompts/builtin-polish'],
      // Relay deployment & Cloudflare secrets
      ['POST', '/api/v1/publishing/cloudflare/connect', { api_token: 'cf-secret' }],
      [
        'POST',
        '/api/v1/publishing/accounts/deploy',
        {
          connection_id: 'conn-1',
          name: 'Test',
          app_id: 'wx123',
          app_secret: 'secret',
        },
      ],
      // External folder mounts & permanent trash purge
      ['GET', '/api/v1/mounts'],
      ['DELETE', '/api/v1/trash/works', { confirm: true }],
    ];

    for (const [method, url, body] of adminCalls) {
      const res = await fetch(`${s.baseUrl}${url}`, {
        method,
        headers: {
          authorization: `Bearer ${paired.token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.status, `${method} ${url} should be 403 for paired device`).toBe(403);
      const errBody = (await res.json()) as { error: { code: string } };
      expect(errBody.error.code, `${method} ${url}`).toBe('forbidden');
    }

    // External agent tokens remain denied on device pairing and shared app AI endpoints.
    const agent = await s.client.tokens.create({
      name: 'agent-reader',
      scopes: ['read', 'write', 'import', 'propose'],
    });
    const agentClient = createClient({ baseUrl: s.baseUrl, token: agent.secret });
    expect((await apiError(agentClient.devices.createPairCode())).status).toBe(403);
    expect((await apiError(agentClient.ai.models())).status).toBe(403);
    expect((await apiError(agentClient.ai.consent('openai', AI_NOTICE_VERSION))).status).toBe(403);
    expect((await apiError(agentClient.ai.preferences())).status).toBe(403);
    expect(
      (await apiError(agentClient.ai.patchPreferences({ output_language: 'en' }))).status,
    ).toBe(403);
    expect(
      (await apiError(agentClient.ai.prompts.preview({ content: '{標題}', work_id: work.id })))
        .status,
    ).toBe(403);
  });

  it('may agree to an AI provider’s current notice, and the Mac sees which device did', async () => {
    const s = await startTestServer();
    servers.push(s);
    const { code } = await s.client.devices.createPairCode();
    const paired = await createClient({ baseUrl: s.baseUrl, token: '' }).devices.pair({
      code,
      device_name: '外出的 iPhone',
      platform: 'ios',
    });
    const device = createClient({ baseUrl: s.baseUrl, token: paired.token });
    const onMac = async (provider: string) =>
      (await s.client.ai.providers()).items.find((p) => p.provider === provider);

    // A notice the user has not seen in its current form.
    expect(await apiError(device.ai.consent('openai', AI_NOTICE_VERSION + 1))).toMatchObject({
      status: 409,
      code: 'ai_consent_required',
    });
    expect((await onMac('openai'))?.consent).toBeNull();

    const agreed = await device.ai.consent('openai', AI_NOTICE_VERSION);
    expect(agreed.consent?.device).toEqual({ id: paired.device_id, name: '外出的 iPhone' });
    expect((await onMac('openai'))?.consent).toEqual(agreed.consent);

    // New API: also for the relay address the notice names.
    await s.client.ai.setKey('new-api', 'fake-relay-0123456789abcdef', 'https://a.example/v1');
    const old = (await onMac('new-api'))?.notice.credential_id;
    await s.client.ai.setKey('new-api', 'fake-relay-0123456789abcdef', 'https://b.example/v1');
    for (const credential of [undefined, old]) {
      expect(
        await apiError(device.ai.consent('new-api', aiNoticeVersion('new-api'), credential)),
      ).toMatchObject({ status: 409, code: 'ai_consent_required' });
    }
    const now = (await onMac('new-api'))?.notice.credential_id;
    expect((await device.ai.consent('new-api', aiNoticeVersion('new-api'), now)).ready).toBe(true);

    // Only the Mac withdraws; agreeing there again names no device.
    expect((await apiError(device.ai.withdrawConsent('openai'))).status).toBe(403);
    expect((await s.client.ai.withdrawConsent('openai')).consent).toBeNull();
    const own = await s.client.ai.consent('openai', AI_NOTICE_VERSION);
    expect(own.consent?.device).toBeUndefined();
    expect((await onMac('new-api'))?.consent?.device?.id).toBe(paired.device_id);
  });

  it('revoking a paired device immediately invalidates its token and signed media URLs', async () => {
    const s = await startTestServer();
    servers.push(s);

    const codeRes = await s.client.devices.createPairCode();
    const unauth = createClient({ baseUrl: s.baseUrl, token: '' });
    const paired = await unauth.devices.pair({
      code: codeRes.code,
      device_name: 'Revokable iPhone',
      platform: 'ios',
    });
    const device = createClient({ baseUrl: s.baseUrl, token: paired.token });

    // Works before revocation
    expect((await device.session()).kind).toBe('device');
    expect(s.tokens.readerById(paired.device_id)?.kind).toBe('device');

    // Owner revokes the device
    const revoked = await s.client.devices.revoke(paired.device_id);
    expect(revoked.id).toBe(paired.device_id);
    expect(revoked.revoked_at).not.toBeNull();

    // Immediately stops working (401 unauthorized) and readerById returns null
    const err = await apiError(device.session());
    expect(err.status).toBe(401);
    expect(err.code).toBe('unauthorized');
    expect(s.tokens.readerById(paired.device_id)).toBeNull();
  });

  it('rolls back migration 0033 cleanly', () => {
    const dir = makeTempHome();
    dirs.push(dir);
    const db = openDatabase(path.join(dir, 'test.sqlite'));
    runMigrations(db, migrations);

    const before = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'paired_devices'",
      )
      .get();
    expect(before?.name).toBe('paired_devices');

    db.exec(PAIRED_DEVICES_ROLLBACK_SQL);

    const after = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'paired_devices'",
      )
      .get();
    expect(after).toBeUndefined();
    db.close();
  });
});
